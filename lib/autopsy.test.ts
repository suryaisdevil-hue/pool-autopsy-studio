import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchPoolHistory,
  fetchTokenOverview,
  findEarliestDiscoverablePool,
  parsePoolOhlcvHistory,
  parseTokenPoolsOverview,
} from './autopsy';
import { clearCoinGeckoCache } from './coingecko';

const NOW = new Date('2026-12-02T12:00:00Z');

test('parseTokenPoolsOverview parses all pools for a token with poolAddress, DEX, poolCreatedAt, liquidityUsd, and volume24hUsd', () => {
  const tokenAddr = 'So11111111111111111111111111111111111111112';
  const payload = {
    data: [
      {
        id: 'solana_PoolOne11111111111111111111111111111111',
        type: 'pool',
        attributes: {
          address: 'PoolOne11111111111111111111111111111111',
          name: 'SOL / USDC',
          pool_created_at: '2024-05-10T08:00:00Z',
          reserve_in_usd: '18500000.50',
          volume_usd: { h24: '74200000.00' },
          base_token_price_usd: '148.25',
          quote_token_price_usd: '1.00',
          price_change_percentage: { h24: '3.4' },
        },
        relationships: {
          dex: { data: { id: 'raydium-clmm', type: 'dex' } },
          base_token: { data: { id: `solana_${tokenAddr}`, type: 'token' } },
          quote_token: {
            data: {
              id: 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
              type: 'token',
            },
          },
        },
      },
      {
        id: 'solana_PoolTwo22222222222222222222222222222222',
        type: 'pool',
        attributes: {
          address: 'PoolTwo22222222222222222222222222222222',
          name: 'SOL / USDT',
          pool_created_at: '2023-11-15T14:30:00Z',
          reserve_in_usd: '6200000.00',
          volume_usd: { h24: '19800000.00' },
          base_token_price_usd: '148.20',
          quote_token_price_usd: '1.00',
          price_change_percentage: { h24: '3.2' },
        },
        relationships: {
          dex: { data: { id: 'orca', type: 'dex' } },
          base_token: { data: { id: `solana_${tokenAddr}`, type: 'token' } },
          quote_token: {
            data: {
              id: 'solana_Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
              type: 'token',
            },
          },
        },
      },
    ],
    included: [
      {
        id: 'raydium-clmm',
        type: 'dex',
        attributes: { name: 'Raydium (CLMM)' },
      },
      {
        id: 'orca',
        type: 'dex',
        attributes: { name: 'Orca' },
      },
    ],
  };

  const pools = parseTokenPoolsOverview(payload, tokenAddr);
  assert.equal(pools.length, 2);

  assert.equal(pools[0].poolAddress, 'PoolOne11111111111111111111111111111111');
  assert.equal(pools[0].dexName, 'Raydium (CLMM)');
  assert.equal(pools[0].poolCreatedAt, '2024-05-10T08:00:00Z');
  assert.equal(pools[0].liquidityUsd, 18500000.5);
  assert.equal(pools[0].volume24hUsd, 74200000);

  assert.equal(pools[1].poolAddress, 'PoolTwo22222222222222222222222222222222');
  assert.equal(pools[1].dexName, 'Orca');
  assert.equal(pools[1].poolCreatedAt, '2023-11-15T14:30:00Z');

  const earliest = findEarliestDiscoverablePool(pools);
  assert.ok(earliest);
  assert.equal(earliest.poolAddress, 'PoolTwo22222222222222222222222222222222');
  assert.equal(earliest.poolCreatedAt, '2023-11-15T14:30:00Z');
});

test('parsePoolOhlcvHistory sorts candles oldest-to-newest and builds a clear coverageNote', () => {
  const poolAddr = 'PoolOne11111111111111111111111111111111';
  const payload = {
    data: {
      id: 'ohlcv-1',
      type: 'ohlcv_request_response',
      attributes: {
        ohlcv_list: [
          [1764633600, 145.0, 152.0, 144.0, 150.5, 45000000], // newer: 2025-12-02
          [1764547200, 140.0, 146.0, 139.0, 145.0, 38000000], // older: 2025-12-01
        ],
      },
    },
    meta: {
      base: {
        name: 'Wrapped SOL',
        symbol: 'SOL',
        address: 'So11111111111111111111111111111111111111112',
      },
      quote: {
        name: 'USD Coin',
        symbol: 'USDC',
        address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      },
    },
  };

  const history = parsePoolOhlcvHistory(
    payload,
    poolAddr,
    'day',
    '2023-11-15T14:30:00Z',
    NOW,
  );

  assert.equal(history.candleCount, 2);
  assert.equal(history.candles[0].timestamp, 1764547200);
  assert.equal(history.candles[1].timestamp, 1764633600);
  assert.equal(history.candles[1].close, 150.5);
  assert.equal(history.candles[1].volumeUsd, 45000000);
  assert.match(history.coverageNote, /CoinGecko daily OHLCV data for this pool goes back to 2025-12-01/);
  assert.match(
    history.coverageNote,
    /This pool is older than the data returned: created on 2023-11-15/,
  );
});

test('fetchTokenOverview marks failed signals as unavailable and still returns available data', async () => {
  clearCoinGeckoCache();
  const tokenAddr = 'So11111111111111111111111111111111111111112';

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/pools')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'solana_PoolOne11111111111111111111111111111111',
              attributes: {
                address: 'PoolOne11111111111111111111111111111111',
                name: 'SOL / USDC',
                pool_created_at: '2024-01-01T00:00:00Z',
                reserve_in_usd: '10000000',
                volume_usd: { h24: '25000000' },
                base_token_price_usd: '150.00',
              },
              relationships: {
                dex: { data: { id: 'raydium' } },
                base_token: { data: { id: `solana_${tokenAddr}` } },
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    // Simulate 404/unavailable on other signals
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  };

  const outcome = await fetchTokenOverview(tokenAddr, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, retryOn429: false },
    now: NOW,
  });

  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.data.pools.length, 1);
    assert.equal(outcome.data.signals.pools, 'ok');
    assert.equal(outcome.data.signals.tokenInfo, 'unavailable');
    assert.equal(outcome.data.signals.topHolders, 'unavailable');
    assert.equal(outcome.data.quickVerdict.rules.some((r) => r.status === 'unavailable'), true);
  }
});

test('fetchPoolHistory validates pool address, caches hourly OHLCV for 60s, and paginates daily OHLCV backward via before_timestamp with 5-minute caching', async () => {
  clearCoinGeckoCache();
  const invalid = await fetchPoolHistory('not-a-solana-address', 'day', {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.equal(invalid.status, 400);
  }

  let calls = 0;
  const poolAddr = '7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm';
  const mockFetch: typeof fetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        data: {
          id: 'ohlcv',
          type: 'ohlcv_request_response',
          attributes: {
            ohlcv_list: [[1764633600, 1.0, 1.1, 0.9, 1.05, 12000]],
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const r1 = await fetchPoolHistory(poolAddr, 'hour', {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, nowImpl: () => 1_000 },
    now: NOW,
  });
  assert.equal(r1.ok, true);
  assert.equal(calls, 1);

  const r2 = await fetchPoolHistory(poolAddr, 'hour', {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, nowImpl: () => 25_000 },
    now: NOW,
  });
  assert.equal(r2.ok, true);
  assert.equal(calls, 1);

  // Test daily OHLCV backward pagination via before_timestamp until reaching poolCreatedAt
  clearCoinGeckoCache();
  const seenDailyUrls: string[] = [];
  const page1OldestTs = Math.floor(Date.parse('2026-06-01T00:00:00Z') / 1000);
  const page2OldestTs = Math.floor(Date.parse('2026-01-01T00:00:00Z') / 1000);

  const paginatedMockFetch: typeof fetch = async (input) => {
    const url = String(input);
    seenDailyUrls.push(url);
    if (!url.includes('before_timestamp=')) {
      return new Response(
        JSON.stringify({
          data: {
            id: 'ohlcv-page-1',
            type: 'ohlcv_request_response',
            attributes: {
              ohlcv_list: [
                [page1OldestTs + 86_400, 1.1, 1.2, 1.0, 1.15, 25_000],
                [page1OldestTs, 1.0, 1.1, 0.9, 1.05, 20_000],
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        data: {
          id: 'ohlcv-page-2',
          type: 'ohlcv_request_response',
          attributes: {
            ohlcv_list: [[page2OldestTs, 0.8, 0.9, 0.7, 0.85, 15_000]],
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const dailyRes = await fetchPoolHistory(poolAddr, 'day', {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    poolCreatedAt: '2026-01-15T00:00:00Z',
    fetchOptions: { fetchImpl: paginatedMockFetch, nowImpl: () => 10_000 },
    now: NOW,
  });

  assert.equal(dailyRes.ok, true);
  assert.equal(seenDailyUrls.length, 2);
  assert.match(seenDailyUrls[0], /limit=1000/);
  assert.match(seenDailyUrls[1], new RegExp(`before_timestamp=${page1OldestTs - 1}`));
  if (dailyRes.ok) {
    assert.equal(dailyRes.data.candleCount, 3);
    assert.equal(dailyRes.data.candles[0].timestamp, page2OldestTs);
  }
});

test('shouldDefaultLogScale defaults to true only when maxPrice > 20 * minPrice and computeChartPriceY scales prices logarithmically when enabled', async () => {
  const { shouldDefaultLogScale, computeChartPriceY } = await import('./autopsy');

  // Exactly 20x or below -> false
  assert.equal(shouldDefaultLogScale(1.0, 5.0), false);
  assert.equal(shouldDefaultLogScale(1.0, 20.0), false);
  assert.equal(shouldDefaultLogScale(0, 100.0), false);

  // Strictly more than 20x -> true
  assert.equal(shouldDefaultLogScale(1.0, 20.01), true);
  assert.equal(shouldDefaultLogScale(0.00001, 0.0005), true);

  // For min=1, max=100, price=10 is the geometric midpoint (50% of height in log scale, ~9.09% from bottom in linear scale)
  const padTop = 20;
  const priceHeight = 100;
  const yLogMid = computeChartPriceY(10, 1, 100, padTop, priceHeight, true);
  const yLinearMid = computeChartPriceY(10, 1, 100, padTop, priceHeight, false);

  assert.equal(Number(yLogMid.toFixed(2)), 70.0); // padTop(20) + 100 - 0.5 * 100 = 70
  assert.equal(Number(yLinearMid.toFixed(2)), 110.91); // padTop(20) + 100 - (9/99)*100 = 110.91
  assert.equal(computeChartPriceY(1, 1, 100, padTop, priceHeight, true), 120);
  assert.equal(computeChartPriceY(100, 1, 100, padTop, priceHeight, true), 20);
});

