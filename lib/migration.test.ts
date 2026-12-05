import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMigrationAnalytics,
  DEFAULT_VISIBLE_MIGRATION_EVENTS,
  fetchTokenMigrationMap,
  getVisibleMigrationEvents,
  mapWithConcurrency,
  MAX_CONCURRENT_OHLCV_REQUESTS,
  MAX_MIGRATION_POOLS,
  selectTopPoolsByVolume,
  type MigrationEvent,
  type MigrationPoolSeries,
} from './migration';
import { clearCoinGeckoCache } from './coingecko';
import type { PoolOverviewItem } from './autopsy';

const NOW = new Date('2026-12-02T12:00:00Z');
const POOL_RAYDIUM = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';
const POOL_ORCA = '7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm';

test('mapWithConcurrency bounds active worker count to the specified limit', async () => {
  const items = [1, 2, 3, 4, 5, 6];
  let active = 0;
  let maxObservedActive = 0;

  const results = await mapWithConcurrency(
    items,
    MAX_CONCURRENT_OHLCV_REQUESTS,
    async (item) => {
      active += 1;
      if (active > maxObservedActive) {
        maxObservedActive = active;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return item * 10;
    },
  );

  assert.deepEqual(results, [10, 20, 30, 40, 50, 60]);
  assert.ok(
    maxObservedActive <= MAX_CONCURRENT_OHLCV_REQUESTS,
    `Expected max concurrency <= ${MAX_CONCURRENT_OHLCV_REQUESTS}, got ${maxObservedActive}`,
  );
});

test('selectTopPoolsByVolume picks up to 6 pools sorted descending by 24h volume', () => {
  const pools: PoolOverviewItem[] = Array.from({ length: 8 }, (_, idx) => ({
    poolAddress: `PoolAddr${idx + 1}`,
    poolName: `SOL / TOKEN${idx + 1}`,
    dexId: 'raydium',
    dexName: 'Raydium',
    poolCreatedAt: '2026-01-01T00:00:00Z',
    liquidityUsd: 100_000,
    volume24hUsd: (idx + 1) * 50_000,
    baseTokenAddress: 'So11111111111111111111111111111111111111112',
    quoteTokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    baseTokenPriceUsd: 150,
    priceChange24hPct: 1.5,
  }));

  const selected = selectTopPoolsByVolume(pools, MAX_MIGRATION_POOLS);
  assert.equal(selected.length, 6);
  assert.equal(selected[0].volume24hUsd, 400_000);
  assert.equal(selected[5].volume24hUsd, 150_000);
});

test('computeMigrationAnalytics treats days before earliest candle as unknown (no data), missing days after earliest candle as zero volume, computes daily shares among the pools that have data that day, and detects sustained leadership changes on days with at least 2 pools with data and >= $1,000 total volume', () => {
  const tokenAddr = 'So11111111111111111111111111111111111111112';

  // Build 18 consecutive days from 2026-08-01 to 2026-08-18:
  // - Aug 01..Aug 04: Raydium has candles ($1,000,000/day), Orca has NO candles yet (earliest candle is Aug 05).
  //   -> On Aug 01..Aug 04, Orca is "no data" (hasData: false, volumeUsd: null, sharePct: null),
  //      poolsWithDataCount is 1 (Raydium has 100% share among the 1 pool with data that day),
  //      and these 1-pool days do NOT count toward the >=2 pools leadership-change run.
  // - Aug 05..Aug 11 (7 days with 2 pools with data): Raydium has $1,000,000/day; Orca's earliest candle is Aug 05 ($250,000),
  //   Orca has NO trade on Aug 06 (omitted by CoinGecko -> treated as 0 volume after earliest candle!),
  //   and $250,000 on Aug 07..Aug 11. Raydium leads for 7 consecutive days with >= 2 pools with data (>= 5 days).
  // - Aug 12..Aug 18 (7 days with 2 pools with data): Raydium drops to $50,000/day (7d avg on Aug 18 = $50k < 10% of $1M peak),
  //   while Orca rises to $950,000/day for 7 consecutive days (triggering a sustained leader change on 2026-08-12).
  const dates = Array.from({ length: 18 }, (_, i) => {
    const day = String(i + 1).padStart(2, '0');
    return `2026-08-${day}`;
  });

  const raydiumSeries = dates.map((date, idx) => ({
    date,
    timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
    volumeUsd: idx < 11 ? 1_000_000 : 50_000,
  }));

  // Orca starts on 2026-08-05 (idx 4) and omits 2026-08-06 (idx 5) to test missing day after earliest candle = 0 volume
  const orcaSeries = dates
    .slice(4)
    .filter((date) => date !== '2026-08-06')
    .map((date) => {
      const fullIdx = dates.indexOf(date);
      return {
        date,
        timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
        volumeUsd: fullIdx < 11 ? 250_000 : 950_000,
      };
    });

  const pools: MigrationPoolSeries[] = [
    {
      poolAddress: POOL_RAYDIUM,
      poolName: 'SOL / USDC',
      dexId: 'raydium',
      dexName: 'Raydium',
      createdAt: '2026-08-01T00:00:00Z',
      createdDate: '2026-08-01',
      dataFromDate: '2026-08-01',
      liquidityUsd: 5_000_000,
      volume24hUsd: 50_000,
      status: 'ok',
      dailySeries: raydiumSeries,
    },
    {
      poolAddress: POOL_ORCA,
      poolName: 'SOL / USDC',
      dexId: 'orca',
      dexName: 'Orca',
      createdAt: '2026-08-05T00:00:00Z',
      createdDate: '2026-08-05',
      dataFromDate: '2026-08-05',
      liquidityUsd: 8_000_000,
      volume24hUsd: 950_000,
      status: 'ok',
      dailySeries: orcaSeries,
    },
  ];

  const result = computeMigrationAnalytics(tokenAddr, pools, NOW);

  // a) Days before Orca's earliest candle (Aug 01..Aug 04):
  // - Orca is "no data" (unknown, volumeUsd: null, sharePct: null)
  // - Raydium has data, so poolsWithDataCount === 1 and Raydium's share among pools with data that day is 100%
  const aug01 = result.days.find((d) => d.date === '2026-08-01');
  assert.ok(aug01);
  assert.equal(aug01.allPoolsHaveData, false);
  assert.equal(aug01.hasAnyPoolData, true);
  assert.equal(aug01.poolsWithDataCount, 1);
  assert.equal(aug01.leaderPoolAddress, POOL_RAYDIUM);
  const aug01Raydium = aug01.pools.find((p) => p.poolAddress === POOL_RAYDIUM);
  const aug01Orca = aug01.pools.find((p) => p.poolAddress === POOL_ORCA);
  assert.equal(aug01Raydium?.hasData, true);
  assert.equal(aug01Raydium?.volumeUsd, 1_000_000);
  assert.equal(aug01Raydium?.sharePct, 100);
  assert.equal(aug01Orca?.hasData, false);
  assert.equal(aug01Orca?.volumeUsd, null);
  assert.equal(aug01Orca?.sharePct, null);

  // b) On Aug 05 (Orca's earliest candle), both pools have data (poolsWithDataCount === 2) -> shares are 80% / 20%
  const aug05 = result.days.find((d) => d.date === '2026-08-05');
  assert.ok(aug05);
  assert.equal(aug05.allPoolsHaveData, true);
  assert.equal(aug05.poolsWithDataCount, 2);
  assert.equal(aug05.totalVolumeUsd, 1_250_000);
  assert.equal(
    aug05.pools.find((p) => p.poolAddress === POOL_RAYDIUM)?.sharePct,
    80,
  );
  assert.equal(
    aug05.pools.find((p) => p.poolAddress === POOL_ORCA)?.sharePct,
    20,
  );

  // c) On Aug 06 (omitted by CoinGecko after Orca's earliest candle), Orca is treated as 0 volume (hasData: true, volumeUsd: 0)
  const aug06 = result.days.find((d) => d.date === '2026-08-06');
  assert.ok(aug06);
  assert.equal(aug06.allPoolsHaveData, true);
  assert.equal(aug06.poolsWithDataCount, 2);
  const aug06Orca = aug06.pools.find((p) => p.poolAddress === POOL_ORCA);
  assert.equal(aug06Orca?.hasData, true);
  assert.equal(aug06Orca?.volumeUsd, 0);
  assert.equal(aug06Orca?.sharePct, 0);

  // d) On Aug 12, Orca starts its 5+ consecutive day leadership run (on days with >= 2 pools with data)
  const aug12 = result.days.find((d) => d.date === '2026-08-12');
  assert.ok(aug12);
  assert.equal(aug12.leaderPoolAddress, POOL_ORCA);
  assert.equal(
    aug12.pools.find((p) => p.poolAddress === POOL_RAYDIUM)?.sharePct,
    5,
  );
  assert.equal(
    aug12.pools.find((p) => p.poolAddress === POOL_ORCA)?.sharePct,
    95,
  );

  // e) New pool events on creation dates within the tracked window
  const newPoolEvents = result.events.filter((e) => e.type === 'new_pool');
  assert.equal(newPoolEvents.length, 2);
  assert.equal(newPoolEvents[0].date, '2026-08-01');
  assert.match(
    newPoolEvents[0].description,
    /New pool SOL \/ USDC on Raydium \(…YQo2\) launched on 1 Aug 2026/,
  );
  assert.equal(newPoolEvents[1].date, '2026-08-05');
  assert.equal(newPoolEvents[1].poolAddress, POOL_ORCA);
  assert.match(
    newPoolEvents[1].description,
    /New pool SOL \/ USDC on Orca \(…UJnm\) launched on 5 Aug 2026/,
  );

  // f) Sustained leader change on 2026-08-12 (first day of Orca's 7-day run after Raydium's 7-day run on days with >=2 pools with data)
  const leaderEvents = result.events.filter((e) => e.type === 'leader_change');
  assert.equal(leaderEvents.length, 1);
  assert.equal(leaderEvents[0].date, '2026-08-12');
  assert.equal(result.hasSustainedLeaderChange, true);
  assert.match(
    leaderEvents[0].description,
    /^Volume leadership moved from SOL \/ USDC on Raydium \(…YQo2\) to SOL \/ USDC on Orca \(…UJnm\) on 12 Aug 2026/,
  );

  // g) "volume dried up" marker when Raydium's 7d avg falls below 10% of its $1,000,000 peak
  const driedUpEvents = result.events.filter(
    (e) => e.type === 'volume_dried_up',
  );
  assert.equal(driedUpEvents.length, 1);
  assert.equal(driedUpEvents[0].date, '2026-08-18');
  assert.equal(driedUpEvents[0].poolAddress, POOL_RAYDIUM);
  assert.match(
    driedUpEvents[0].description,
    /Volume dried up in SOL \/ USDC on Raydium \(…YQo2\) on 18 Aug 2026/,
  );
  assert.doesNotMatch(driedUpEvents[0].description, /drained|rugged/i);
});

test('fetchTokenMigrationMap passes token=<tokenAddress> when inspected token is quote token, marks failed pool unavailable, and caches for 5 minutes', async () => {
  clearCoinGeckoCache();
  const inspectedToken = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // USDC as quote token
  const baseSol = 'So11111111111111111111111111111111111111112';
  const requestedUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    requestedUrls.push(url);

    if (url.includes('/pools?')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: `solana_${POOL_RAYDIUM}`,
              attributes: {
                address: POOL_RAYDIUM,
                name: 'SOL / USDC',
                pool_created_at: '2026-08-01T00:00:00Z',
                reserve_in_usd: '12000000',
                volume_usd: { h24: '45000000' },
                base_token_price_usd: '150.00',
              },
              relationships: {
                dex: { data: { id: 'raydium' } },
                base_token: { data: { id: `solana_${baseSol}` } },
                quote_token: { data: { id: `solana_${inspectedToken}` } },
              },
            },
            {
              id: `solana_${POOL_ORCA}`,
              attributes: {
                address: POOL_ORCA,
                name: 'USDC / USDT',
                pool_created_at: '2026-08-02T00:00:00Z',
                reserve_in_usd: '8000000',
                volume_usd: { h24: '20000000' },
                base_token_price_usd: '1.00',
              },
              relationships: {
                dex: { data: { id: 'orca' } },
                base_token: { data: { id: `solana_${inspectedToken}` } },
                quote_token: {
                  data: {
                    id: 'solana_Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
                  },
                },
              },
            },
          ],
          included: [
            { id: 'raydium', type: 'dex', attributes: { name: 'Raydium' } },
            { id: 'orca', type: 'dex', attributes: { name: 'Orca' } },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.includes(POOL_RAYDIUM)) {
      return new Response(
        JSON.stringify({
          data: {
            id: 'ohlcv-raydium',
            type: 'ohlcv_request_response',
            attributes: {
              ohlcv_list: [
                [1754006400, 1.0, 1.0, 1.0, 1.0, 25000000], // 2025-08-01
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    // Simulate failure on the second pool
    return new Response(JSON.stringify({ error: 'Upstream timeout' }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });
  };

  const r1 = await fetchTokenMigrationMap(inspectedToken, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: {
      fetchImpl: mockFetch,
      retryOn429: false,
      nowImpl: () => 1_000,
    },
    now: NOW,
  });

  assert.equal(r1.ok, true);
  if (r1.ok) {
    assert.equal(r1.data.pools.length, 2);
    const raydiumPool = r1.data.pools.find(
      (p) => p.poolAddress === POOL_RAYDIUM,
    );
    const orcaPool = r1.data.pools.find((p) => p.poolAddress === POOL_ORCA);
    assert.equal(raydiumPool?.status, 'ok');
    assert.equal(orcaPool?.status, 'unavailable');
  }

  // Verify token=<inspectedToken> was passed for POOL_RAYDIUM where USDC is the quote token
  const raydiumOhlcvUrl = requestedUrls.find((u) => u.includes(POOL_RAYDIUM));
  assert.ok(raydiumOhlcvUrl);
  assert.match(raydiumOhlcvUrl, new RegExp(`token=${inspectedToken}`));

  // Verify token parameter was NOT passed for POOL_ORCA where USDC is the base token
  const orcaOhlcvUrl = requestedUrls.find((u) => u.includes(POOL_ORCA));
  assert.ok(orcaOhlcvUrl);
  assert.doesNotMatch(orcaOhlcvUrl, /token=/);

  // Verify 5-minute cache hit for successful responses at t = 240_000ms (4 minutes later)
  const countBeforeCacheCheck = requestedUrls.length;
  await fetchTokenMigrationMap(inspectedToken, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: {
      fetchImpl: mockFetch,
      retryOn429: false,
      nowImpl: () => 240_000,
    },
    now: NOW,
  });

  // Pools list and Raydium OHLCV should both come from the 5-minute cache; only the failed Orca OHLCV is retried
  assert.equal(requestedUrls.length, countBeforeCacheCheck + 1);
});

test('computeMigrationAnalytics requires 5 consecutive days at >= $1,000 total volume for sustained leadership change, reports one event on the first day of the 5-day run, and ignores short flip-flops', () => {
  const tokenAddr = 'So11111111111111111111111111111111111111112';
  // Dates 2026-06-01 .. 2026-06-15 (15 days):
  // - Jun 01..Jun 05 (5 consecutive days): Meteora leads ($50,000 vs $10,000 Raydium) -> establishes initial sustained leader (Meteora)
  // - Jun 06..Jun 07 (2 days): Raydium leads ($60,000 vs $40,000), then Jun 08..Jun 09: Meteora leads again -> 2-day flip-flop MUST BE IGNORED
  // - Jun 10..Jun 14 (5 consecutive days): Raydium leads ($90,000 vs $10,000 Meteora) -> sustained leader change reported on first day of run (2026-06-10 / "10 Jun 2026")
  // - Jun 15: low volume day ($400 Meteora, $500 Raydium => total $900 < $1,000) -> ignored
  const dates = Array.from({ length: 15 }, (_, idx) => {
    const day = String(idx + 1).padStart(2, '0');
    return `2026-06-${day}`;
  });

  const meteoraVols = [
    50_000, 50_000, 50_000, 50_000, 50_000, // Jun 01..05 (5d run)
    40_000, 40_000, // Jun 06..07
    70_000, 70_000, // Jun 08..09
    10_000, 10_000, 10_000, 10_000, 10_000, // Jun 10..14
    400, // Jun 15 (<$1,000 total)
  ];
  const raydiumVols = [
    10_000, 10_000, 10_000, 10_000, 10_000, // Jun 01..05
    60_000, 60_000, // Jun 06..07 (only 2d run -> ignored)
    20_000, 20_000, // Jun 08..09
    90_000, 90_000, 90_000, 90_000, 90_000, // Jun 10..14 (5d run -> sustained leader change on 2026-06-10!)
    500, // Jun 15 (<$1,000 total)
  ];

  const pools: MigrationPoolSeries[] = [
    {
      poolAddress: POOL_ORCA,
      poolName: 'ACT/SOL',
      dexId: 'meteora',
      dexName: 'Meteora',
      createdAt: '2026-06-01T00:00:00Z',
      createdDate: '2026-06-01',
      liquidityUsd: 1_000_000,
      volume24hUsd: 10_000,
      status: 'ok',
      dailySeries: dates.map((date, idx) => ({
        date,
        timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
        volumeUsd: meteoraVols[idx],
      })),
    },
    {
      poolAddress: POOL_RAYDIUM,
      poolName: 'ACT/SOL',
      dexId: 'raydium',
      dexName: 'Raydium',
      createdAt: '2026-06-01T00:00:00Z',
      createdDate: '2026-06-01',
      liquidityUsd: 1_000_000,
      volume24hUsd: 90_000,
      status: 'ok',
      dailySeries: dates.map((date, idx) => ({
        date,
        timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
        volumeUsd: raydiumVols[idx],
      })),
    },
  ];

  const res = computeMigrationAnalytics(tokenAddr, pools, NOW);
  const leaderChanges = res.events.filter((e) => e.type === 'leader_change');
  assert.equal(leaderChanges.length, 1);
  assert.equal(leaderChanges[0].date, '2026-06-10');
  assert.match(
    leaderChanges[0].description,
    /^Volume leadership moved from ACT\/SOL on Meteora \(…UJnm\) to ACT\/SOL on Raydium \(…YQo2\) on 10 Jun 2026/,
  );

  // Verify 12 most recent events slicing
  const eighteenEvents: MigrationEvent[] = Array.from({ length: 18 }, (_, i) => ({
    id: `ev-${i + 1}`,
    type: 'leader_change',
    date: `2026-09-${String(i + 1).padStart(2, '0')}`,
    timestamp: 1_760_000_000 + i * 86_400,
    poolAddress: POOL_ORCA,
    poolName: 'SOL / USDC',
    dexName: 'Orca',
    description: `Event ${i + 1}`,
  }));

  const defaultVisible = getVisibleMigrationEvents(eighteenEvents, false);
  assert.equal(defaultVisible.length, DEFAULT_VISIBLE_MIGRATION_EVENTS);
  assert.equal(defaultVisible[0].id, 'ev-7');
  assert.equal(defaultVisible[11].id, 'ev-18');

  const allVisible = getVisibleMigrationEvents(eighteenEvents, true);
  assert.equal(allVisible.length, 18);
});

test('computeMigrationAnalytics ignores volume_dried_up for pools < $5,000 peak, requires >= 5% 7-day average share after creation for new-pool key moments, and limits keyMoments to up to 5 events always including every sustained leadership change', () => {
  const tokenAddr = 'So11111111111111111111111111111111111111112';
  const dates = Array.from({ length: 14 }, (_, idx) => {
    const day = String(idx + 1).padStart(2, '0');
    return `2026-10-${day}`;
  });

  // Pool A (major pool, peak daily volume $100,000 >= $5,000) leads days 1..7 and dries up on Oct 14
  // Pool B (tiny pool, peak daily volume $3,000 < $5,000) drops >90% on Oct 14 -> volume_dried_up MUST BE IGNORED
  // Pool C (major new pool on Oct 08, leads days 8..14 for 7 consecutive days >= 5 days) -> sustained leader change on Oct 08 + new pool with >5% 7d share
  // Pool D (new pool on Oct 02 with $6,000 peak volume on Oct 02 against $200,000 total, 0 on days 3..8 => 7d avg share < 5%) -> excluded from keyMoments
  const poolA: MigrationPoolSeries = {
    poolAddress: POOL_RAYDIUM,
    poolName: 'SOL / USDC',
    dexId: 'raydium',
    dexName: 'Raydium',
    createdAt: '2026-10-01T00:00:00Z',
    createdDate: '2026-10-01',
    liquidityUsd: 500_000,
    volume24hUsd: 2_000,
    status: 'ok',
    dailySeries: dates.map((date, idx) => ({
      date,
      timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
      volumeUsd: idx < 7 ? 200_000 : 1_000,
    })),
  };

  const poolB: MigrationPoolSeries = {
    poolAddress: POOL_ORCA,
    poolName: 'SOL / USDT',
    dexId: 'orca',
    dexName: 'Orca',
    createdAt: '2026-10-01T00:00:00Z',
    createdDate: '2026-10-01',
    liquidityUsd: 15_000,
    volume24hUsd: 50,
    status: 'ok',
    dailySeries: dates.map((date, idx) => ({
      date,
      timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
      volumeUsd: idx < 7 ? 3_000 : 20, // Peak is $3,000 (< $5,000)
    })),
  };

  const poolCAddr = 'MeteoraPool33333333333333333333333333333333';
  const poolC: MigrationPoolSeries = {
    poolAddress: poolCAddr,
    poolName: 'SOL / USDC',
    dexId: 'meteora',
    dexName: 'Meteora',
    createdAt: '2026-10-08T00:00:00Z',
    createdDate: '2026-10-08',
    liquidityUsd: 800_000,
    volume24hUsd: 200_000,
    status: 'ok',
    dailySeries: dates.map((date, idx) => ({
      date,
      timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
      volumeUsd: idx < 7 ? 0 : 200_000, // Leads Oct 08..14 (7 consecutive days >= 5)
    })),
  };

  const poolDAddr = 'LowSharePool4444444444444444444444444444444';
  const poolD: MigrationPoolSeries = {
    poolAddress: poolDAddr,
    poolName: 'SOL / BONK',
    dexId: 'pumpswap',
    dexName: 'PumpSwap',
    createdAt: '2026-10-02T00:00:00Z',
    createdDate: '2026-10-02',
    liquidityUsd: 40_000,
    volume24hUsd: 6_000,
    status: 'ok',
    dailySeries: dates.map((date, idx) => ({
      date,
      timestamp: Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000),
      volumeUsd: idx >= 1 ? 6_000 : 0, // Steady $6,000/day (>= $5,000 peak, never dries up, ~2.9% 7d avg share < 5%)
    })),
  };

  const res = computeMigrationAnalytics(tokenAddr, [poolA, poolB, poolC, poolD], NOW);

  // 1. Only poolA (>= $5K peak) dried up; poolB (< $5K peak) must be ignored
  const driedUpEvents = res.events.filter((e) => e.type === 'volume_dried_up');
  assert.equal(driedUpEvents.length, 1);
  assert.equal(driedUpEvents[0].poolAddress, POOL_RAYDIUM);

  // 2. Pool D's new_pool event has 7-day average share < 5% (0.41%), so it must NOT be in keyMoments
  const poolDNewEvent = res.events.find(
    (e) => e.type === 'new_pool' && e.poolAddress === poolDAddr,
  );
  assert.ok(poolDNewEvent);
  assert.ok((poolDNewEvent.shareAfter7dPct ?? 0) < 5);
  assert.equal(
    res.keyMoments.some((km) => km.poolAddress === poolDAddr),
    false,
    'New pool with <5% 7-day average share after creation must be excluded from keyMoments',
  );

  // 3. keyMoments has at most 5 events, sorted in date order, and includes the sustained leadership change on Oct 08
  assert.ok(res.keyMoments.length > 0 && res.keyMoments.length <= 5);
  assert.equal(
    res.keyMoments.some((km) => km.type === 'leader_change' && km.date === '2026-10-08'),
    true,
    'Expected sustained leadership change to always be included in keyMoments',
  );
  for (let i = 0; i < res.keyMoments.length; i += 1) {
    const km = res.keyMoments[i];
    assert.ok(km.type === 'new_pool' || km.type === 'leader_change');
    assert.notEqual(km.poolAddress, POOL_ORCA, 'Pool with <$5K peak volume must be excluded from keyMoments');
    if (i > 0) {
      assert.ok(
        km.timestamp >= res.keyMoments[i - 1].timestamp,
        'Expected keyMoments to be sorted in date order',
      );
    }
  }
});


