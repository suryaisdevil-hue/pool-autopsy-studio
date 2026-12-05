import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchDiscoverPools, parseDiscoverPoolsList } from './discover';
import { clearCoinGeckoCache } from './coingecko';

const NOW = new Date('2026-12-02T12:00:00Z');

test('parseDiscoverPoolsList extracts baseTokenAddress (not pool address), token name, symbol, liquidity, volume, age, and 24h change up to 10 items', () => {
  const baseAddr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const poolAddr = 'Pool1111111111111111111111111111111111111111';

  const payload = {
    data: [
      {
        id: `solana_${poolAddr}`,
        type: 'pool',
        attributes: {
          address: poolAddr,
          name: 'BONK / SOL',
          reserve_in_usd: '1250000.50',
          volume_usd: { h24: '890000.25' },
          price_change_percentage: { h24: '14.75' },
          pool_created_at: '2026-12-01T12:00:00Z', // 24 hours ago
        },
        relationships: {
          base_token: {
            data: {
              id: `solana_${baseAddr}`,
              type: 'token',
            },
          },
          quote_token: {
            data: {
              id: 'solana_So11111111111111111111111111111111111111112',
              type: 'token',
            },
          },
        },
      },
    ],
    included: [
      {
        id: `solana_${baseAddr}`,
        type: 'token',
        attributes: {
          address: baseAddr,
          name: 'Bonk',
          symbol: 'BONK',
        },
      },
    ],
  };

  const items = parseDiscoverPoolsList(payload, NOW, 10);
  assert.equal(items.length, 1);
  assert.equal(items[0].poolAddress, poolAddr);
  assert.equal(items[0].baseTokenAddress, baseAddr);
  assert.notEqual(items[0].baseTokenAddress, items[0].poolAddress);
  assert.equal(items[0].tokenName, 'Bonk');
  assert.equal(items[0].symbol, 'BONK');
  assert.equal(items[0].liquidityUsd, 1250000.5);
  assert.equal(items[0].volume24hUsd, 890000.25);
  assert.equal(items[0].priceChange24hPct, 14.75);
  assert.equal(items[0].poolAgeLabel, '24.0 hours');
});

test('parseDiscoverPoolsList falls back to relationship ID and pool name when included array is omitted, and caps at 10 items', () => {
  const baseAddr = 'So11111111111111111111111111111111111111112';
  const data = Array.from({ length: 15 }).map((_, idx) => ({
    id: `solana_PoolAddr${idx}111111111111111111111111111111`,
    type: 'pool',
    attributes: {
      address: `PoolAddr${idx}111111111111111111111111111111`,
      name: `TOKEN${idx} / USDC`,
      reserve_in_usd: '50000',
      volume_usd: { h24: '12000' },
      price_change_percentage: { h24: '-3.2' },
      pool_created_at: '2026-11-01T12:00:00Z',
    },
    relationships: {
      base_token: {
        data: {
          id: `solana_${baseAddr}`,
          type: 'token',
        },
      },
    },
  }));

  const items = parseDiscoverPoolsList({ data }, NOW, 10);
  assert.equal(items.length, 10);
  assert.equal(items[0].baseTokenAddress, baseAddr);
  assert.equal(items[0].symbol, 'TOKEN0');
  assert.equal(items[0].tokenName, 'TOKEN0');
});

test('fetchDiscoverPools returns 503 when COINGECKO_API_KEY is missing and caches responses for 60s when present', async () => {
  clearCoinGeckoCache();

  const missingKeyRes = await fetchDiscoverPools({ env: {} });
  assert.equal(missingKeyRes.ok, false);
  if (!missingKeyRes.ok) {
    assert.equal(missingKeyRes.status, 503);
  }

  let fetchCalls = 0;
  const baseAddr = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const mockFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        data: [
          {
            id: 'solana_PoolAbc11111111111111111111111111111111',
            attributes: {
              address: 'PoolAbc11111111111111111111111111111111',
              name: 'USDC / SOL',
              reserve_in_usd: '90000',
              volume_usd: { h24: '45000' },
              price_change_percentage: { h24: '0.05' },
              pool_created_at: '2026-12-02T06:00:00Z',
            },
            relationships: {
              base_token: { data: { id: `solana_${baseAddr}` } },
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const first = await fetchDiscoverPools({
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, nowImpl: () => 1000 },
    now: NOW,
  });
  assert.equal(first.ok, true);
  assert.equal(fetchCalls, 2); // new_pools + trending_pools

  const second = await fetchDiscoverPools({
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, nowImpl: () => 30_000 },
    now: NOW,
  });
  assert.equal(second.ok, true);
  assert.equal(fetchCalls, 2); // served from 60-second cache
});
