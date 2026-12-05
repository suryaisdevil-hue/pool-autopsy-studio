import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignConstellationRing,
  computeConcentrationForHolders,
  computeHoldersAnalytics,
  fetchTokenHolders,
  shortenSolanaAddress,
} from './holders';
import { fetchTokenOverview } from './autopsy';
import { clearCoinGeckoCache } from './coingecko';

const NOW = new Date('2026-12-04T00:00:00Z');

test('assignConstellationRing maps rank 1 to center, 2-10 to ring1, 11-30 to ring2, and 31+ to outer', () => {
  assert.equal(assignConstellationRing(1), 'center');
  assert.equal(assignConstellationRing(2), 'ring1');
  assert.equal(assignConstellationRing(10), 'ring1');
  assert.equal(assignConstellationRing(11), 'ring2');
  assert.equal(assignConstellationRing(30), 'ring2');
  assert.equal(assignConstellationRing(31), 'outer');
  assert.equal(assignConstellationRing(40), 'outer');
  assert.equal(
    shortenSolanaAddress('u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w'),
    'u6PJ8D…Xq2w',
  );
});

test('computeHoldersAnalytics computes top 1, 5, 10, 20, all other holders, labeled pool/exchange count, and largest holder summary', () => {
  const tokenAddr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

  // Generate 35 holders:
  // Rank 1: 15.0% ($3,000,000) - labeled "Raydium Authority Pool"
  // Ranks 2..5 (4 holders): 4.0% each = 16.0% (Top 5 = 31.0%) - Rank 2 labeled "Binance Hot Wallet Exchange"
  // Ranks 6..10 (5 holders): 2.0% each = 10.0% (Top 10 = 41.0%)
  // Ranks 11..20 (10 holders): 1.0% each = 10.0% (Top 20 = 51.0%)
  // Ranks 21..35 (15 holders): 0.5% each = 7.5% (Total returned 35 holders = 58.5%, All other holders = 41.5%)
  const holders = Array.from({ length: 35 }, (_, idx) => {
    const rank = idx + 1;
    let pct = 0.5;
    let val = 100_000;
    let label: string | null = `Wallet ${rank}`;

    if (rank === 1) {
      pct = 15.0;
      val = 3_000_000;
      label = 'Raydium Authority Pool';
    } else if (rank <= 5) {
      pct = 4.0;
      val = 800_000;
      if (rank === 2) {
        label = 'Binance Exchange Vault';
      }
    } else if (rank <= 10) {
      pct = 2.0;
      val = 400_000;
    } else if (rank <= 20) {
      pct = 1.0;
      val = 200_000;
      label = null;
    }

    return {
      rank,
      address: `HolderAddr${String(rank).padStart(2, '0')}1111111111111111111111111111`,
      label,
      amount: String(pct * 1_000_000),
      percentage: String(pct),
      value: String(val),
      explorer_url: `https://solscan.io/account/HolderAddr${rank}`,
    };
  });

  const topHoldersPayload = {
    data: {
      id: `solana_${tokenAddr}`,
      type: 'top_holder',
      attributes: {
        last_updated_at: '2026-12-03T23:50:00Z',
        holders,
      },
    },
  };

  const tokenInfoPayload = {
    data: {
      id: `solana_${tokenAddr}`,
      type: 'token',
      attributes: {
        name: 'Bonk',
        symbol: 'BONK',
        holders: {
          count: 842190,
        },
      },
    },
  };

  const result = computeHoldersAnalytics(
    tokenAddr,
    topHoldersPayload,
    tokenInfoPayload,
    NOW,
  );

  assert.equal(result.status, 'ok');
  assert.equal(result.totalHoldersCount, 842190);
  assert.equal(result.holders.length, 35);
  assert.ok(result.concentration);
  assert.equal(result.concentration.top1Pct, 15);
  assert.equal(result.concentration.top5Pct, 31);
  assert.equal(result.concentration.top10Pct, 41);
  assert.equal(result.concentration.top20Pct, 51);
  assert.equal(result.concentration.returnedTopHoldersPct, 58.5);
  assert.equal(result.concentration.allOtherHoldersPct, 41.5);
  assert.equal(result.concentration.outsideTop20Pct, 49);

  // Labeled pool/exchange accounts: Rank 1 (15%) and Rank 2 (4%) = 2 accounts (19% of supply)
  assert.equal(result.hasPoolOrExchangeLabels, true);
  assert.equal(result.labeledPoolOrExchangeCount, 2);
  assert.equal(result.labeledPoolOrExchangePct, 19);

  // Largest holder
  assert.ok(result.largestHolder);
  assert.equal(result.largestHolder.rank, 1);
  assert.equal(result.largestHolder.percentage, 15);
  assert.equal(result.largestHolder.valueUsd, 3_000_000);

  // Ring assignments
  assert.equal(result.holders[0].ring, 'center');
  assert.equal(result.holders[1].ring, 'ring1');
  assert.equal(result.holders[9].ring, 'ring1');
  assert.equal(result.holders[10].ring, 'ring2');
  assert.equal(result.holders[29].ring, 'ring2');
  assert.equal(result.holders[30].ring, 'outer');
  assert.equal(result.holders[34].ring, 'outer');
});

test('fetchTokenHolders reuses cached overview data within 60s and returns status unavailable when top_holders fails', async () => {
  clearCoinGeckoCache();
  const tokenAddr = 'So11111111111111111111111111111111111111112';
  let topHoldersCalls = 0;
  let tokenInfoCalls = 0;

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/top_holders')) {
      topHoldersCalls += 1;
      assert.match(url, /holders=40/);
      return new Response(
        JSON.stringify({
          data: {
            id: `solana_${tokenAddr}`,
            type: 'top_holder',
            attributes: {
              last_updated_at: '2026-12-03T23:55:00Z',
              holders: [
                {
                  rank: 1,
                  address: 'u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w',
                  label: 'Wallet 1',
                  amount: '1000000',
                  percentage: '12.5',
                  value: '2500000',
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.includes('/info')) {
      tokenInfoCalls += 1;
      return new Response(
        JSON.stringify({
          data: {
            id: `solana_${tokenAddr}`,
            type: 'token',
            attributes: {
              name: 'Wrapped SOL',
              symbol: 'SOL',
              holders: { count: 1250000 },
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  // First call fetchTokenOverview at t = 1_000ms
  const overviewRes = await fetchTokenOverview(tokenAddr, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, nowImpl: () => 1_000 },
    now: NOW,
  });
  assert.equal(overviewRes.ok, true);
  assert.equal(topHoldersCalls, 1);
  assert.equal(tokenInfoCalls, 1);

  // Next call fetchTokenHolders at t = 20_000ms (within 60s cache window)
  const holdersRes = await fetchTokenHolders(tokenAddr, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockFetch, nowImpl: () => 20_000 },
    now: NOW,
  });
  assert.equal(holdersRes.ok, true);
  if (holdersRes.ok) {
    assert.equal(holdersRes.data.status, 'ok');
    assert.equal(holdersRes.data.totalHoldersCount, 1250000);
    assert.equal(holdersRes.data.holders.length, 1);
  }
  // Verify zero additional upstream calls were made for top_holders or info
  assert.equal(topHoldersCalls, 1);
  assert.equal(tokenInfoCalls, 1);

  // Verify failure returns status: 'unavailable'
  clearCoinGeckoCache();
  const failingFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });

  const failedHolders = await fetchTokenHolders(tokenAddr, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: failingFetch, retryOn429: false },
    now: NOW,
  });
  assert.equal(failedHolders.ok, true);
  if (failedHolders.ok) {
    assert.equal(failedHolders.data.status, 'unavailable');
    assert.equal(failedHolders.data.signals.topHolders, 'unavailable');
  }
});

test('computeConcentrationForHolders recomputes Top 1/5/10/20 percentages when excludeLabeled is true and lists excluded accounts', () => {
  const tokenAddr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const holders = [
    {
      rank: 1,
      address: 'PoolAddr111111111111111111111111111111111111',
      label: 'Raydium Authority Pool',
      amount: '20000000',
      percentage: '20.0',
      value: '2000000',
    },
    {
      rank: 2,
      address: 'ExchAddr222222222222222222222222222222222222',
      label: 'Binance Hot Wallet Exchange',
      amount: '10000000',
      percentage: '10.0',
      value: '1000000',
    },
    {
      rank: 3,
      address: 'WalletAddr3333333333333333333333333333333333',
      label: 'Wallet 3',
      amount: '5000000',
      percentage: '5.0',
      value: '500000',
    },
    {
      rank: 4,
      address: 'WalletAddr4444444444444444444444444444444444',
      label: null,
      amount: '3000000',
      percentage: '3.0',
      value: '300000',
    },
  ];

  const analytics = computeHoldersAnalytics(
    tokenAddr,
    { data: { attributes: { holders } } },
    { data: { attributes: { name: 'Bonk', symbol: 'BONK', holders: { count: 1000 } } } },
    NOW,
  );

  // Default (excludeLabeled = false): Top 1 is 20%, Top 5 is 38%
  const allResult = computeConcentrationForHolders(analytics.holders, false);
  assert.ok(allResult.concentration);
  assert.equal(allResult.concentration.top1Pct, 20);
  assert.equal(allResult.concentration.top5Pct, 38);
  assert.equal(allResult.excludedHolders.length, 0);

  // When excludeLabeled = true: Rank 1 (20%) and Rank 2 (10%) are excluded.
  // Remaining unlabeled wallets are Rank 3 (5%) and Rank 4 (3%) -> Top 1 is 5%, Top 5 is 8%
  const excludedResult = computeConcentrationForHolders(analytics.holders, true);
  assert.ok(excludedResult.concentration);
  assert.equal(excludedResult.concentration.top1Pct, 5);
  assert.equal(excludedResult.concentration.top5Pct, 8);
  assert.equal(excludedResult.excludedHolders.length, 2);
  assert.equal(excludedResult.excludedHolders[0].rank, 1);
  assert.equal(excludedResult.excludedHolders[1].rank, 2);
});

