import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignConstellationRing,
  buildExceedsModelRangeSentence,
  computeConcentrationForHolders,
  computeHoldersAnalytics,
  computeWalletSellImpactEstimate,
  EXCEEDS_MODEL_RANGE_TEXT,
  extractTopPoolSummary,
  fetchTokenHolders,
  fetchTokenHoldersChart,
  formatDepthTestPriceChangePct,
  formatHolderWalletLabel,
  formatPnlHoldersCountDiagnostic,
  formatPnlRejectedDiagnostic,
  HOLDERS_CHART_CACHE_TTL_MS,
  HOLDERS_HISTORY_UNAVAILABLE_TEXT,
  isWrappedNativeOrStablecoinToken,
  LIQUIDITY_DEPTH_TEST_DESCRIPTION,
  LIQUIDITY_DEPTH_TEST_TITLE,
  normalizeCoinGeckoHolderLabel,
  normalizeHoldersChartDays,
  parseHoldersChartPayload,
  PNL_NO_VALUE_FOR_WALLET_TEXT,
  SELL_ESTIMATE_NOTE_TEXT,
  shortenSolanaAddress,
  WALLET_INTENT_DISCLAIMER_TEXT,
} from './holders';
import { fetchTokenOverview } from './autopsy';
import { containsForbiddenAutopsyWords } from './forensicAutopsy';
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

test('computeWalletSellImpactEstimate uses combined liquidity L across all returned pools (up to 20), flags V > 2L as "Not meaningful: exceeds model range" with the exact required sentence, floors price change at "below -99%", and returns Labeled account for labeled pool/exchange accounts', () => {
  // Verify section title and description constants and no forbidden words
  assert.equal(
    LIQUIDITY_DEPTH_TEST_TITLE,
    'Liquidity depth test (hypothetical, not a prediction)',
  );
  assert.equal(
    LIQUIDITY_DEPTH_TEST_DESCRIPTION,
    "Shows how deep the token's pools are relative to this holding. It does not mean this wallet plans to sell. An unlabeled large account may be a program, pool vault or custody account.",
  );
  assert.equal(
    containsForbiddenAutopsyWords(
      `${LIQUIDITY_DEPTH_TEST_TITLE} ${LIQUIDITY_DEPTH_TEST_DESCRIPTION} ${SELL_ESTIMATE_NOTE_TEXT}`,
    ),
    false,
  );

  // Verify formatDepthTestPriceChangePct never displays -100% or numbers below -99%
  assert.equal(formatDepthTestPriceChangePct(-75), '-75.00%');
  assert.equal(formatDepthTestPriceChangePct(-99), '-99.00%');
  assert.equal(formatDepthTestPriceChangePct(-99.01), 'below -99%');
  assert.equal(formatDepthTestPriceChangePct(-99.95), 'below -99%');
  assert.equal(formatDepthTestPriceChangePct(-100), 'below -99%');

  // Verify extractTopPoolSummary sums reserve_in_usd across multiple pools (up to 20)
  const poolsSummary = extractTopPoolSummary(
    {
      data: [
        {
          id: 'solana_pool_1',
          type: 'pool',
          attributes: {
            address: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
            name: 'BONK / SOL',
            reserve_in_usd: '250000',
            volume_usd: { h24: '500000' },
            base_token_price_usd: '0.00002',
          },
          relationships: {
            base_token: { data: { id: 'solana_DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', type: 'token' } },
            dex: { data: { id: 'raydium', type: 'dex' } },
          },
        },
        {
          id: 'solana_pool_2',
          type: 'pool',
          attributes: {
            address: 'Pool2222222222222222222222222222222222222222',
            name: 'BONK / USDC',
            reserve_in_usd: '150000',
            volume_usd: { h24: '300000' },
            base_token_price_usd: '0.00002',
          },
          relationships: {
            base_token: { data: { id: 'solana_DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', type: 'token' } },
            dex: { data: { id: 'orca', type: 'dex' } },
          },
        },
      ],
    },
    'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  );

  assert.ok(poolsSummary);
  assert.equal(poolsSummary.poolsCount, 2);
  assert.equal(poolsSummary.combinedLiquidityUsd, 400_000); // 250k + 150k = 400k
  assert.equal(poolsSummary.combinedVolume24hUsd, 800_000); // 500k + 300k = 800k
  assert.equal(poolsSummary.liquidityUsd, 250_000); // Top pool alone

  // Unlabeled wallet holding $200,000 (= 0.5x combined L of $400,000 across 2 pools, 25% of combined 24h volume)
  // At 100%: V = $200,000, R = L/2 = $200,000 => price change = (200k / 400k)^2 - 1 = 0.25 - 1 = -75.0%
  // Proceeds = R * V/(R+V) = 200k * (200k / 400k) = $100,000
  const impact = computeWalletSellImpactEstimate({
    holdingValueUsd: 200_000,
    isPoolOrExchangeLabeled: false,
    topPool: poolsSummary,
  });

  assert.equal(impact.status, 'ok');
  assert.equal(impact.statusLabel, null);
  assert.equal(impact.poolsCount, 2);
  assert.equal(impact.combinedLiquidityUsd, 400_000);
  assert.equal(impact.combinedVolume24hUsd, 800_000);
  assert.equal(impact.tokenReserveUsd, 200_000);
  assert.equal(impact.holdingToLiquidityMultiple, 0.5);
  assert.equal(
    impact.holdingToLiquidityText,
    "This wallet's holding equals 0.5 times the combined liquidity of the token's top pools",
  );
  assert.equal(impact.holdingToVolume24hPct, 25);
  assert.equal(
    impact.holdingToVolume24hText,
    'equals 25% of 24h volume across those pools',
  );
  assert.equal(impact.exceedsModelRange, false);
  assert.equal(impact.exceedsModelRangeSentence, null);
  assert.equal(impact.note, SELL_ESTIMATE_NOTE_TEXT);
  assert.equal(impact.rows.length, 4);

  const row10 = impact.rows.find((r) => r.percentageSold === 10)!;
  const row25 = impact.rows.find((r) => r.percentageSold === 25)!;
  const row50 = impact.rows.find((r) => r.percentageSold === 50)!;
  const row100 = impact.rows.find((r) => r.percentageSold === 100)!;

  // 10%: V = 20,000 => (200/220)^2 - 1 = -17.36%
  assert.equal(row10.valueSoldUsd, 20_000);
  assert.equal(row10.exceedsModelRange, false);
  assert.equal(row10.estimatedPriceChangePct, -17.36);
  assert.equal(row10.estimatedPriceChangeDisplay, '-17.36%');
  assert.equal(row10.estimatedProceedsUsd, 18181.82);

  // 25%: V = 50,000 => (200/250)^2 - 1 = -36.0%
  assert.equal(row25.valueSoldUsd, 50_000);
  assert.equal(row25.exceedsModelRange, false);
  assert.equal(row25.estimatedPriceChangePct, -36);
  assert.equal(row25.estimatedPriceChangeDisplay, '-36.00%');
  assert.equal(row25.estimatedProceedsUsd, 40_000);

  // 50%: V = 100,000 => (200/300)^2 - 1 = -55.56%
  assert.equal(row50.valueSoldUsd, 100_000);
  assert.equal(row50.exceedsModelRange, false);
  assert.equal(row50.estimatedPriceChangePct, -55.56);
  assert.equal(row50.estimatedPriceChangeDisplay, '-55.56%');
  assert.equal(row50.estimatedProceedsUsd, 66666.67);

  // 100%: V = 200,000 => (200/400)^2 - 1 = -75.0%
  assert.equal(row100.valueSoldUsd, 200_000);
  assert.equal(row100.exceedsModelRange, false);
  assert.equal(row100.estimatedPriceChangePct, -75);
  assert.equal(row100.estimatedPriceChangeDisplay, '-75.00%');
  assert.equal(row100.estimatedProceedsUsd, 100_000);

  // Now test holding that exceeds 2 * L (e.g. holding = $1,600,000 = 4.0 * L where L = $400,000):
  // - 10% ($160k <= 800k) and 25% ($400k <= 800k) and 50% ($800k <= 800k) are within V <= 2L
  // - 100% ($1,600,000 > $800,000 = 2L) exceeds model range -> shows "Not meaningful: exceeds model range"
  //   and sets exceedsModelRangeSentence = "This holding is 4.0 times the combined liquidity of the token's top pools; a pool-based estimate cannot describe a real sale of this size."
  const oversizedImpact = computeWalletSellImpactEstimate({
    holdingValueUsd: 1_600_000,
    isPoolOrExchangeLabeled: false,
    topPool: poolsSummary,
  });
  assert.equal(oversizedImpact.exceedsModelRange, true);
  assert.equal(
    oversizedImpact.exceedsModelRangeSentence,
    buildExceedsModelRangeSentence(4.0),
  );
  assert.equal(
    oversizedImpact.exceedsModelRangeSentence,
    "This holding is 4.0 times the combined liquidity of the token's top pools; a pool-based estimate cannot describe a real sale of this size.",
  );
  const overRow50 = oversizedImpact.rows.find((r) => r.percentageSold === 50)!;
  const overRow100 = oversizedImpact.rows.find((r) => r.percentageSold === 100)!;
  assert.equal(overRow50.exceedsModelRange, false);
  assert.equal(overRow100.exceedsModelRange, true);
  assert.equal(overRow100.notMeaningfulText, EXCEEDS_MODEL_RANGE_TEXT);
  assert.equal(overRow100.estimatedPriceChangeDisplay, EXCEEDS_MODEL_RANGE_TEXT);
  assert.equal(overRow100.estimatedPriceChangePct, null);
  assert.equal(overRow100.estimatedProceedsUsd, null);

  // Labeled pool/exchange/program account: do NOT show estimate; show "Labeled account"
  const labeledImpact = computeWalletSellImpactEstimate({
    holdingValueUsd: 2_000_000,
    isPoolOrExchangeLabeled: true,
    topPool: poolsSummary,
  });
  assert.equal(labeledImpact.status, 'labeled_account');
  assert.equal(labeledImpact.statusLabel, 'Labeled account');
  assert.equal(labeledImpact.rows.length, 0);
});

test('computeHoldersAnalytics and fetchTokenHolders populate Wallet Profile with include_pnl_details=true, fall back to holders=40 when rejected by plan, match top_traders, handle wrapped native/stablecoin tokens gracefully, and never invent 0 for missing fields', async () => {
  clearCoinGeckoCache();
  const tokenAddr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const wallet1Addr = 'Wal1111111111111111111111111111111111111111';
  const wallet2Addr = 'Wal2222222222222222222222222222222222222222';

  // Verify wrapped native and stablecoin helper
  assert.equal(
    isWrappedNativeOrStablecoinToken('So11111111111111111111111111111111111111112', 'SOL'),
    true,
  );
  assert.equal(
    isWrappedNativeOrStablecoinToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC'),
    true,
  );
  assert.equal(isWrappedNativeOrStablecoinToken(tokenAddr, 'BONK'), false);

  // Case 1: top_holders returns include_pnl_details=true fields for wallet1, null fields for wallet2,
  // and top_traders matches wallet1 with average_sell_price_usd, total_buy_usd, total_sell_usd.
  const analytics = computeHoldersAnalytics(
    tokenAddr,
    {
      data: {
        attributes: {
          last_updated_at: '2026-12-03T23:55:00Z',
          holders: [
            {
              rank: 1,
              address: wallet1Addr,
              label: null,
              amount: '10000000',
              percentage: '5.5',
              value: '250000',
              explorer_url: `https://solscan.io/account/${wallet1Addr}`,
              average_buy_price_usd: '0.000010',
              total_buy_count: 14,
              total_sell_count: 3,
              realized_pnl_usd: '45000.50',
              realized_pnl_percentage: '180.0',
              unrealized_pnl_usd: '150000.00',
              unrealized_pnl_percentage: '150.0',
            },
            {
              rank: 2,
              address: wallet2Addr,
              label: null,
              amount: '4000000',
              percentage: '2.2',
              value: '100000',
              // Missing PnL fields must remain null (never 0)
              average_buy_price_usd: null,
              total_buy_count: null,
              total_sell_count: null,
              realized_pnl_usd: null,
              realized_pnl_percentage: null,
              unrealized_pnl_usd: null,
              unrealized_pnl_percentage: null,
            },
          ],
        },
      },
    },
    {
      data: {
        attributes: {
          name: 'Bonk',
          symbol: 'BONK',
          price_usd: '0.000025',
          holders: { count: 500000 },
        },
      },
    },
    NOW,
    undefined,
    {
      pnlDetailsRejectedByPlan: false,
      topPoolsPayload: {
        data: [
          {
            id: 'solana_58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
            type: 'pool',
            attributes: {
              address: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
              name: 'BONK / SOL',
              reserve_in_usd: '500000',
              volume_usd: { h24: '1000000' },
              base_token_price_usd: '0.000025',
            },
            relationships: {
              base_token: { data: { id: `solana_${tokenAddr}`, type: 'token' } },
              dex: { data: { id: 'raydium', type: 'dex' } },
            },
          },
        ],
      },
      topTradersPayload: {
        data: {
          attributes: {
            traders: [
              {
                address: wallet1Addr,
                address_label: 'Active Trader',
                average_buy_price_usd: '0.000010',
                average_sell_price_usd: '0.000030',
                total_buy_count: 14,
                total_sell_count: 3,
                total_buy_usd: '125000.00',
                total_sell_usd: '62000.00',
                realized_pnl_usd: '45000.50',
                unrealized_pnl_usd: '150000.00',
              },
            ],
          },
        },
      },
    },
  );

  const p1 = analytics.holders[0].profile;
  assert.equal(p1.rank, 1);
  assert.equal(p1.address, wallet1Addr);
  assert.equal(p1.pnl.averageBuyPriceUsd, 0.00001);
  assert.equal(p1.pnl.currentPriceUsd, 0.000025);
  // Current price $0.000025 vs average buy price $0.000010 = +150.0%
  assert.equal(p1.pnl.buyVsCurrentPricePctDiff, 150);
  assert.equal(p1.pnl.totalBuyCount, 14);
  assert.equal(p1.pnl.totalSellCount, 3);
  assert.equal(p1.pnl.realizedPnlUsd, 45000.5);
  assert.equal(p1.pnl.realizedPnlPct, 180);
  assert.equal(p1.pnl.unrealizedPnlUsd, 150000);
  assert.equal(p1.pnl.unrealizedPnlPct, 150);
  assert.equal(p1.topTrader.matched, true);
  assert.equal(p1.topTrader.averageSellPriceUsd, 0.00003);
  assert.equal(p1.topTrader.totalBuyUsd, 125000);
  assert.equal(p1.topTrader.totalSellUsd, 62000);
  assert.equal(p1.intentLine, WALLET_INTENT_DISCLAIMER_TEXT);
  assert.equal(
    p1.observedSignals.sellsVsBuysText,
    'Sells versus buys: 3 sell count vs 14 buy count (source: CoinGecko top_holders (include_pnl_details=true)).',
  );
  assert.equal(
    p1.observedSignals.realizedPnlText,
    'Realized PnL is positive (source: CoinGecko top_holders (include_pnl_details=true)).',
  );
  assert.equal(
    p1.observedSignals.unrealizedPnlText,
    'Unrealized PnL is positive (source: CoinGecko top_holders (include_pnl_details=true)).',
  );
  assert.equal(
    containsForbiddenAutopsyWords(
      [
        p1.intentLine,
        p1.observedSignals.sellsVsBuysText,
        p1.observedSignals.realizedPnlText,
        p1.observedSignals.unrealizedPnlText,
      ].join(' '),
    ),
    false,
  );

  // Verify wallet label helpers strip synthetic "1" / "Wallet 3" labels and show "Unlabeled wallet" or CoinGecko's own label text only
  assert.equal(normalizeCoinGeckoHolderLabel(null), null);
  assert.equal(normalizeCoinGeckoHolderLabel('1'), null);
  assert.equal(normalizeCoinGeckoHolderLabel('Wallet 3'), null);
  assert.equal(normalizeCoinGeckoHolderLabel('Raydium Authority Pool'), 'Raydium Authority Pool');
  assert.equal(formatHolderWalletLabel(null), 'Unlabeled wallet');
  assert.equal(formatHolderWalletLabel('1'), 'Unlabeled wallet');
  assert.equal(formatHolderWalletLabel('Wallet 3'), 'Unlabeled wallet');
  assert.equal(formatHolderWalletLabel('Raydium Authority Pool'), 'Raydium Authority Pool');

  // Verify exact PnL diagnostic messages for Case 1 (1 of 40 holders has PnL fields):
  // - analytics.pnlDetailsNote === "CoinGecko returned PnL fields for 1 of 40 holders"
  // - p1 (has PnL fields): p1.pnl.statusText === "CoinGecko returned PnL fields for 1 of 40 holders"
  // - p2 (no PnL fields): p2.pnl.statusText === "CoinGecko returned no PnL value for this wallet"
  assert.equal(
    analytics.pnlDetailsNote,
    formatPnlHoldersCountDiagnostic(1, 40),
  );
  assert.equal(
    analytics.pnlDetailsNote,
    'CoinGecko returned PnL fields for 1 of 40 holders',
  );
  assert.equal(
    p1.pnl.statusText,
    'CoinGecko returned PnL fields for 1 of 40 holders',
  );
  const p2 = analytics.holders[1].profile;
  assert.equal(p2.pnl.statusText, PNL_NO_VALUE_FOR_WALLET_TEXT);
  assert.equal(
    p2.pnl.statusText,
    'CoinGecko returned no PnL value for this wallet',
  );

  // Verify missing/null fields on wallet 2 are strictly null (never 0)
  assert.equal(p2.pnl.averageBuyPriceUsd, null);
  assert.equal(p2.pnl.buyVsCurrentPricePctDiff, null);
  assert.equal(p2.pnl.totalBuyCount, null);
  assert.equal(p2.pnl.totalSellCount, null);
  assert.equal(p2.pnl.realizedPnlUsd, null);
  assert.equal(p2.pnl.realizedPnlPct, null);
  assert.equal(p2.pnl.unrealizedPnlUsd, null);
  assert.equal(p2.pnl.unrealizedPnlPct, null);
  assert.equal(p2.topTrader.matched, false);
  assert.equal(p2.topTrader.averageSellPriceUsd, null);
  assert.equal(p2.topTrader.totalBuyUsd, null);
  assert.equal(p2.topTrader.totalSellUsd, null);
  assert.equal(p2.observedSignals.sellsVsBuysText, 'Sells versus buys: Unavailable');
  assert.equal(p2.observedSignals.realizedPnlText, 'Realized PnL: Unavailable');
  assert.equal(p2.observedSignals.unrealizedPnlText, 'Unrealized PnL: Unavailable');

  // Case 2: Plan rejects include_pnl_details=true (HTTP 403) -> fetchTokenHolders falls back to holders=40 without include_pnl_details and sets exact rejected diagnostic
  const seenTopHoldersUrls: string[] = [];
  const planFallbackFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/top_holders')) {
      seenTopHoldersUrls.push(url);
      if (url.includes('include_pnl_details=true')) {
        return new Response(
          JSON.stringify({ status: { error_code: 403, error_message: 'Plan does not support include_pnl_details' } }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              holders: [
                {
                  rank: 1,
                  address: wallet1Addr,
                  label: null,
                  amount: '10000000',
                  percentage: '5.5',
                  value: '250000',
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.includes('/info')) {
      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              name: 'Bonk',
              symbol: 'BONK',
              price_usd: '0.000025',
              holders: { count: 500000 },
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

  const fallbackRes = await fetchTokenHolders(tokenAddr, {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: planFallbackFetch },
    now: NOW,
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(seenTopHoldersUrls.length, 2);
  assert.ok(seenTopHoldersUrls[0].includes('include_pnl_details=true'));
  assert.ok(!seenTopHoldersUrls[1].includes('include_pnl_details=true'));
  if (fallbackRes.ok) {
    assert.equal(fallbackRes.data.pnlDetailsStatus, 'rejected_by_plan');
    assert.equal(fallbackRes.data.pnlRequestHttpStatus, 403);
    assert.equal(
      fallbackRes.data.pnlDetailsNote,
      formatPnlRejectedDiagnostic(403),
    );
    assert.equal(
      fallbackRes.data.holders[0].profile.pnl.statusText,
      'The PnL request was rejected (HTTP 403); PnL is unavailable for this plan.',
    );
  }
});

test('parseHoldersChartPayload and fetchTokenHoldersChart support 7, 30 and max days, cache for 5 minutes, and return "Holder history unavailable" when unavailable', async () => {
  clearCoinGeckoCache();
  const tokenAddr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

  assert.equal(HOLDERS_CHART_CACHE_TTL_MS, 300_000);
  assert.equal(normalizeHoldersChartDays('7'), '7');
  assert.equal(normalizeHoldersChartDays('30'), '30');
  assert.equal(normalizeHoldersChartDays('max'), 'max');
  assert.equal(normalizeHoldersChartDays('invalid'), '30');

  // Parse tuple list from CoinGecko holders_chart
  const parsedChart = parseHoldersChartPayload(
    tokenAddr,
    '7',
    {
      data: {
        id: 'bonk_holders_chart',
        type: 'token_holders_chart',
        attributes: {
          token_holders_list: [
            ['2026-12-01T00:00:00.000Z', '740000'],
            ['2026-12-04T00:00:00.000Z', '745500'],
            ['2026-12-07T00:00:00.000Z', '754800'],
          ],
        },
      },
    },
    NOW,
  );

  assert.equal(parsedChart.status, 'ok');
  assert.equal(parsedChart.days, '7');
  assert.equal(parsedChart.source, 'CoinGecko holders_chart (days=7)');
  assert.equal(parsedChart.points.length, 3);
  assert.equal(parsedChart.earliestHolders, 740000);
  assert.equal(parsedChart.latestHolders, 754800);
  assert.equal(parsedChart.minHolders, 740000);
  assert.equal(parsedChart.maxHolders, 754800);
  assert.equal(parsedChart.netChangeHolders, 14800);
  assert.equal(parsedChart.netChangePct, 2);

  // Unavailable fallback when payload is null or empty
  const unavailableChart = parseHoldersChartPayload(tokenAddr, 'max', null, NOW);
  assert.equal(unavailableChart.status, 'unavailable');
  assert.equal(unavailableChart.message, HOLDERS_HISTORY_UNAVAILABLE_TEXT);
  assert.equal(unavailableChart.message, 'Holder history unavailable');

  // Verify fetchTokenHoldersChart 5-minute cache and query param forwarding
  let callCount = 0;
  const mockChartFetch: typeof fetch = async (input) => {
    callCount += 1;
    const url = String(input);
    assert.ok(url.includes(`/onchain/networks/solana/tokens/${tokenAddr}/holders_chart?days=30`));
    return new Response(
      JSON.stringify({
        data: {
          attributes: {
            token_holders_list: [
              [1764547200, 700000],
              [1765152000, 714000],
            ],
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const res1 = await fetchTokenHoldersChart(tokenAddr, '30', {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockChartFetch },
    now: NOW,
  });
  const res2 = await fetchTokenHoldersChart(tokenAddr, '30', {
    env: { COINGECKO_API_KEY: 'test_pro_key' },
    fetchOptions: { fetchImpl: mockChartFetch },
    now: NOW,
  });

  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(callCount, 1); // Second call served from 5-minute server cache
  if (res1.ok) {
    assert.equal(res1.data.status, 'ok');
    assert.equal(res1.data.points.length, 2);
    assert.equal(res1.data.netChangeHolders, 14000);
  }
});


