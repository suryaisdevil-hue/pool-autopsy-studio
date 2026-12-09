import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOLDER_CONCENTRATION_NOTE,
  LARGEST_WALLET_NOTE,
  VERDICT_DISCLAIMER_LINE,
  computeConcentrationFlag,
  computeConfidence,
  computeRiskAnalysis,
  computeVerdict,
  formatShareSummary,
  isNonEoaHolderLabel,
} from './scoring';

const NOW = new Date('2026-12-02T12:00:00Z');

test('computeVerdict enforces exact Lower risk / Elevated risk / High risk thresholds', () => {
  assert.equal(computeVerdict(0), 'Lower risk');
  assert.equal(computeVerdict(34), 'Lower risk');
  assert.equal(computeVerdict(35), 'Elevated risk');
  assert.equal(computeVerdict(64), 'Elevated risk');
  assert.equal(computeVerdict(65), 'High risk');
  assert.equal(computeVerdict(100), 'High risk');
});

test('computeConfidence returns High, Medium, or Low based on available core signals', () => {
  assert.equal(computeConfidence(7, 7), 'High');
  assert.equal(computeConfidence(6, 7), 'High');
  assert.equal(computeConfidence(5, 7), 'Medium');
  assert.equal(computeConfidence(4, 7), 'Medium');
  assert.equal(computeConfidence(3, 7), 'Low');
  assert.equal(computeConfidence(0, 7), 'Low');
});

test('well-established token with revoked authorities and high liquidity scores Lower risk with High confidence', () => {
  const result = computeRiskAnalysis({
    address: 'So11111111111111111111111111111111111111112',
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'Wrapped SOL',
          symbol: 'SOL',
          coingecko_coin_id: 'wrapped-solana',
          mint_authority: 'no',
          freeze_authority: 'no',
          gt_score: 89.6,
          gt_verified: true,
          websites: ['https://solana.com'],
          twitter_handle: 'solana',
          holders: { count: 4_000_000, distribution_percentage: { top_10: '22.5' } },
        },
      },
    },
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '10.0', label: 'Wallet 1' },
            { rank: 2, percentage: '8.5', label: 'Wallet 2' },
          ],
        },
      },
    },
    topTraders: {
      data: {
        attributes: {
          traders: [{ address: 'abc', realized_pnl_usd: '12000', total_buy_count: 5, total_sell_count: 3 }],
        },
      },
    },
    topPools: {
      data: [
        {
          attributes: {
            address: 'pool1',
            name: 'SOL / USDC',
            reserve_in_usd: '50000000',
            base_token_price_usd: '150.25',
            volume_usd: { h24: '25000000' },
            price_change_percentage: { h24: '2.5' },
            pool_created_at: '2024-01-01T00:00:00Z',
          },
        },
      ],
    },
    poolOhlcv: {
      data: {
        attributes: {
          ohlcv_list: [
            [1700000000, 148, 152, 147, 150, 1000],
            [1700003600, 150, 153, 149, 151, 1200],
          ],
        },
      },
    },
    news: [
      {
        title: 'Solana ecosystem update',
        url: 'https://www.coingecko.com/en/news/solana-update',
        source_name: 'CoinGecko',
        posted_at: '2026-12-01T10:00:00Z',
      },
    ],
  });

  assert.equal(result.verdict, 'Lower risk');
  assert.equal(result.score, 0);
  assert.equal(result.confidence, 'High');
  assert.equal(result.availableCoreSignals, 8);
  assert.equal(result.totalCoreSignals, 8);
  assert.equal(result.token.isEstablishedAsset, true);
  assert.equal(result.news.length, 1);
  assert.equal(result.traders.available, true);
  assert.equal(result.rules.every((r) => r.sourceEndpoint.length > 0), true);
  const top10Rule = result.rules.find((r) => r.id === 'top10_concentration');
  assert.equal(top10Rule?.note, HOLDER_CONCENTRATION_NOTE);
  const largestWalletRule = result.rules.find((r) => r.id === 'largest_single_wallet');
  assert.equal(largestWalletRule?.points, 0);
  assert.equal(largestWalletRule?.note, LARGEST_WALLET_NOTE);
  const poolAgeRule = result.rules.find((r) => r.id === 'pool_age');
  assert.equal(poolAgeRule?.signal, 'Oldest pool age (top 20 by volume)');
});

test('established asset (>100k holders, gt_score > 80, pool age > 1 year) treats active mint/freeze as 0 pts and adds centralized issuer controls rule', () => {
  const usdcAddr = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const result = computeRiskAnalysis({
    address: usdcAddr,
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'USD Coin',
          symbol: 'USDC',
          mint_authority: 'yes',
          freeze_authority: 'yes',
          gt_score: 88.5,
          holders: { count: 9_600_000, distribution_percentage: { top_10: '18.0' } },
        },
      },
    },
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '10.0', label: 'Wallet 1' },
            { rank: 2, percentage: '8.0', label: 'Wallet 2' },
          ],
        },
      },
    },
    topTraders: null,
    topPools: {
      data: [
        {
          attributes: {
            address: 'pool_usdc',
            name: 'SOL / USDC',
            reserve_in_usd: '40000000',
            quote_token_price_usd: '1.00',
            volume_usd: { h24: '95000000' },
            price_change_percentage: { h24: '0.01' },
            pool_created_at: '2024-06-01T00:00:00Z', // > 1 year before NOW
          },
          relationships: {
            base_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } },
            quote_token: { data: { id: `solana_${usdcAddr}` } },
          },
        },
      ],
    },
    poolOhlcv: {
      data: {
        attributes: {
          ohlcv_list: [[1700000000, 1.0, 1.001, 0.999, 1.0, 100000]],
        },
      },
    },
    news: null,
  });

  assert.equal(result.token.isEstablishedAsset, true);
  assert.equal(result.verdict, 'Lower risk');
  assert.equal(result.score, 0);

  const mintRule = result.rules.find((r) => r.id === 'mint_authority');
  const freezeRule = result.rules.find((r) => r.id === 'freeze_authority');
  const centralizedRule = result.rules.find((r) => r.id === 'centralized_issuer_controls');

  assert.equal(mintRule?.points, 0);
  assert.equal(freezeRule?.points, 0);
  assert.ok(centralizedRule, 'Expected centralized_issuer_controls rule to be present');
  assert.equal(centralizedRule?.signal, 'Centralized issuer controls (e.g. stablecoin)');
  assert.equal(centralizedRule?.points, 0);
  assert.match(centralizedRule?.explanation ?? '', /> 100,000.*GeckoTerminal score.*> 80.*pool age.*> 1 year/i);
});

test('holder concentration excludes accounts labeled as pools/vaults/exchanges/programs, and halves points with visible note when no such labels exist', () => {
  assert.equal(isNonEoaHolderLabel('Raydium Authority V4', null), true);
  assert.equal(isNonEoaHolderLabel('Binance Hot Wallet', null), true);
  assert.equal(isNonEoaHolderLabel('Vault Reserve', null), true);
  assert.equal(isNonEoaHolderLabel('Wallet 1', null), false);
  assert.equal(isNonEoaHolderLabel(null, 'program'), true);

  // Case A: Labeled pool/exchange accounts are excluded
  const labeledResult = computeRiskAnalysis({
    address: 'LabeledToken11111111111111111111111111111111',
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'LabeledToken',
          symbol: 'LBL',
          mint_authority: 'no',
          freeze_authority: 'no',
          gt_score: 78,
        },
      },
    },
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '35.0', label: 'Raydium Liquidity Pool' },
            { rank: 2, percentage: '20.0', label: 'Binance Exchange Vault' },
            { rank: 3, percentage: '12.0', label: 'Wallet 3' },
            { rank: 4, percentage: '10.0', label: 'Wallet 4' },
          ],
        },
      },
    },
    topTraders: null,
    topPools: null,
    poolOhlcv: null,
    news: null,
  });

  const labeledHolderRule = labeledResult.rules.find((r) => r.id === 'top10_concentration');
  assert.equal(labeledResult.token.top10ConcentrationPct, 22);
  assert.equal(labeledHolderRule?.points, 0);
  assert.equal(labeledHolderRule?.note, undefined);
  assert.match(labeledHolderRule?.explanation ?? '', /Excluded 2 labeled pool\/vault\/exchange\/program accounts/i);

  // Case B: No pool/exchange labels -> keep 65% concentration, halve points (12 -> 6), and attach visible note
  const unlabeledResult = computeRiskAnalysis({
    address: 'UnlabeledToken111111111111111111111111111111',
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'UnlabeledToken',
          symbol: 'ULBL',
          mint_authority: 'no',
          freeze_authority: 'no',
          gt_score: 78,
        },
      },
    },
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '40.0', label: 'Wallet 1' },
            { rank: 2, percentage: '25.0', label: 'Wallet 2' },
          ],
        },
      },
    },
    topTraders: null,
    topPools: null,
    poolOhlcv: null,
    news: null,
  });

  const unlabeledHolderRule = unlabeledResult.rules.find((r) => r.id === 'top10_concentration');
  assert.equal(unlabeledResult.token.top10ConcentrationPct, 65);
  assert.equal(unlabeledHolderRule?.points, 6);
  assert.equal(unlabeledHolderRule?.note, 'Top holders may include pool or exchange accounts');

  // Verify Largest single wallet rule thresholds (+5 for 15-25%, +10 for 25-40%, +15 for 40%+) and pool/exchange exclusion
  const labeledLargestRule = labeledResult.rules.find((r) => r.id === 'largest_single_wallet');
  // Ranks 1 (35% Raydium Pool) and 2 (20% Binance Vault) excluded; largest non-labeled wallet is Rank 3 (12.0%) -> +0 pts
  assert.equal(labeledLargestRule?.points, 0);
  assert.equal(labeledLargestRule?.note, LARGEST_WALLET_NOTE);

  const unlabeledLargestRule = unlabeledResult.rules.find((r) => r.id === 'largest_single_wallet');
  // Rank 1 is 40.0% unlabeled -> +15 pts
  assert.equal(unlabeledLargestRule?.points, 15);
  assert.equal(unlabeledLargestRule?.note, LARGEST_WALLET_NOTE);

  const tier15to25 = computeRiskAnalysis({
    address: 'Tier15Token111111111111111111111111111111111',
    now: NOW,
    tokenInfo: null,
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '45.0', label: 'Raydium Liquidity Pool' },
            { rank: 2, percentage: '18.5', label: 'Wallet 2' },
          ],
        },
      },
    },
    topTraders: null,
    topPools: null,
    poolOhlcv: null,
    news: null,
  });
  assert.equal(
    tier15to25.rules.find((r) => r.id === 'largest_single_wallet')?.points,
    5,
  );

  const tier25to40 = computeRiskAnalysis({
    address: 'Tier25Token111111111111111111111111111111111',
    now: NOW,
    tokenInfo: null,
    topHolders: {
      data: {
        attributes: {
          holders: [{ rank: 1, percentage: '28.0', label: 'Wallet 1' }],
        },
      },
    },
    topTraders: null,
    topPools: null,
    poolOhlcv: null,
    news: null,
  });
  assert.equal(
    tier25to40.rules.find((r) => r.id === 'largest_single_wallet')?.points,
    10,
  );
});

test('high-risk token with active mint/freeze, thin liquidity, brand new pool, and extreme swing scores High risk', () => {
  const result = computeRiskAnalysis({
    address: 'HighRiskToken1111111111111111111111111111111',
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'ExitCoin',
          symbol: 'EXIT',
          mint_authority: 'yes',
          freeze_authority: 'yes',
          gt_score: 21.4,
        },
      },
    },
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '55.0' },
            { rank: 2, percentage: '32.0' },
          ],
        },
      },
    },
    topTraders: null,
    topPools: {
      data: [
        {
          attributes: {
            address: 'pool_exit',
            name: 'EXIT / SOL',
            reserve_in_usd: '4200',
            token_price_usd: '0.0004',
            volume_usd: { h24: '9000' },
            price_change_percentage: { h24: '-78.5' },
            pool_created_at: '2026-12-02T09:00:00Z', // 3 hours old
          },
        },
      ],
    },
    poolOhlcv: {
      data: {
        attributes: {
          ohlcv_list: [
            [1700000000, 0.001, 0.0025, 0.0003, 0.0004, 500],
          ],
        },
      },
    },
    news: null,
  });

  assert.equal(result.verdict, 'High risk');
  assert.equal(result.score, 100);
  assert.equal(result.traders.available, false);
  const tradersRule = result.rules.find((r) => r.id === 'top_traders');
  assert.equal(tradersRule?.status, 'unavailable');
  assert.equal(tradersRule?.points, 0);
});

test('missing signals are gracefully marked unavailable with Low confidence', () => {
  const result = computeRiskAnalysis({
    address: 'MissingToken11111111111111111111111111111111',
    now: NOW,
    tokenInfo: null,
    topHolders: null,
    topTraders: null,
    topPools: null,
    poolOhlcv: null,
    news: null,
  });

  assert.equal(result.verdict, 'Elevated risk');
  assert.equal(result.confidence, 'Low');
  assert.equal(result.availableCoreSignals, 0);
  assert.equal(result.score >= 35 && result.score <= 64, true);
  assert.equal(result.rules.some((r) => r.rawValue === 'Unavailable'), true);
});

test('selectPrimaryPool prefers highest-volume pool and reads quote_token_price_usd when token is quote', () => {
  const tokenAddr = 'QuoteToken1111111111111111111111111111111111';
  const result = computeRiskAnalysis({
    address: tokenAddr,
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'Unverified Quote Token',
          symbol: 'UQT',
          mint_authority: 'yes',
          freeze_authority: 'yes',
          gt_score: 72,
        },
      },
    },
    topHolders: { data: { attributes: { holders: [{ rank: 1, percentage: '20' }] } } },
    topTraders: null,
    topPools: {
      data: [
        {
          attributes: {
            address: 'spam_pool',
            name: 'RIVER / UQT',
            reserve_in_usd: '7000000000',
            volume_usd: { h24: '500000' },
            base_token_price_usd: '0.76',
            quote_token_price_usd: '1.00',
            pool_created_at: '2026-12-02T08:00:00Z',
          },
          relationships: {
            base_token: { data: { id: 'solana_other' } },
            quote_token: { data: { id: `solana_${tokenAddr}` } },
          },
        },
        {
          attributes: {
            address: 'real_sol_uqt',
            name: 'SOL / UQT',
            reserve_in_usd: '85000000',
            volume_usd: { h24: '120000000' },
            base_token_price_usd: '145.50',
            quote_token_price_usd: '0.9998',
            pool_created_at: '2024-03-01T00:00:00Z',
          },
          relationships: {
            base_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } },
            quote_token: { data: { id: `solana_${tokenAddr}` } },
          },
        },
      ],
    },
    poolOhlcv: null,
    news: null,
  });

  assert.equal(result.token.poolAddress, 'real_sol_uqt');
  assert.equal(result.token.priceUsd, 0.9998);
  assert.equal(result.verdict, 'Elevated risk');
});

test('formatShareSummary includes token name, verdict, score, disclaimer line, top 3 reasons, and required footer', () => {
  const analysis = computeRiskAnalysis({
    address: 'So11111111111111111111111111111111111111112',
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'Wrapped SOL',
          symbol: 'SOL',
          mint_authority: 'no',
          freeze_authority: 'no',
          gt_score: 89.6,
          holders: { count: 4_000_000 },
        },
      },
    },
    topHolders: { data: { attributes: { holders: [{ rank: 1, percentage: '15.0' }] } } },
    topTraders: null,
    topPools: null,
    poolOhlcv: null,
    news: null,
  });

  const summary = formatShareSummary(analysis, [
    'Reason one from data.',
    'Reason two from data.',
    'Reason three from data.',
    'Reason four ignored.',
  ]);

  assert.match(summary, /Wrapped SOL \(SOL\)/);
  assert.match(summary, /Verdict: Lower risk \(Risk Score: \d+\/100 · Confidence: (High|Medium|Low)\)/);
  assert.equal(summary.includes(VERDICT_DISCLAIMER_LINE), true);
  assert.match(summary, /1\. Reason one from data\./);
  assert.match(summary, /2\. Reason two from data\./);
  assert.match(summary, /3\. Reason three from data\./);
  assert.equal(summary.includes('Reason four ignored.'), false);
  assert.equal(summary.endsWith('Checked with Pool Autopsy Studio. Data by CoinGecko API.'), true);
});

test('verdict floor rule raises Lower risk score to Elevated risk when recent price swing is at max points, top pool liquidity is under $50K, or oldest pool is under 7 days old while keeping numeric score unchanged and using exit risk wording', () => {
  const baseSafeInputs = {
    address: 'FloorTest11111111111111111111111111111111111',
    now: NOW,
    tokenInfo: {
      data: {
        attributes: {
          name: 'Floor Test Token',
          symbol: 'FLR',
          mint_authority: 'no',
          freeze_authority: 'no',
          gt_score: 82.0,
          holders: { count: 25_000, distribution_percentage: { top_10: '15.0' } },
        },
      },
    },
    topHolders: {
      data: {
        attributes: {
          holders: [
            { rank: 1, percentage: '8.0', label: 'Wallet 1' },
            { rank: 2, percentage: '7.0', label: 'Wallet 2' },
          ],
        },
      },
    },
    topTraders: null,
    poolOhlcv: {
      data: {
        attributes: {
          ohlcv_list: [[1700000000, 1.0, 1.02, 0.99, 1.01, 50_000]],
        },
      },
    },
    news: null,
  };

  // 1. Trigger 1: Recent price swing at max points (15/15), liquidity $500K, pool age 90 days -> score = 15, verdict = Elevated risk
  const maxSwingRes = computeRiskAnalysis({
    ...baseSafeInputs,
    topPools: {
      data: [
        {
          attributes: {
            address: 'pool_swing',
            name: 'FLR / SOL',
            reserve_in_usd: '500000',
            base_token_price_usd: '1.65',
            volume_usd: { h24: '400000' },
            price_change_percentage: { h24: '65.0' }, // >= 50% -> 15/15 max points
            pool_created_at: '2026-09-01T00:00:00Z',
          },
        },
      ],
    },
  });
  assert.equal(maxSwingRes.score, 15);
  assert.equal(maxSwingRes.verdict, 'Elevated risk');
  assert.equal(
    maxSwingRes.verdictFloorReason,
    'Verdict raised to Elevated risk because: Recent price swing (+65.0% max rise within a rolling 24h window (low to high): $1.00 on 1 Dec 12:00 to $1.65 on 2 Dec 12:00 UTC / +1.0% flagged candle change (open to close), 1h candle on 14 Nov 22:13 UTC: $1.00 to $1.01).',
  );
  assert.ok(
    maxSwingRes.verdictFloorReason?.includes(
      'max rise within a rolling 24h window (low to high)',
    ),
  );
  assert.ok(
    maxSwingRes.verdictFloorReason?.includes(
      'flagged candle change (open to close)',
    ),
  );
  assert.match(
    formatShareSummary(maxSwingRes),
    /Verdict raised to Elevated risk because: Recent price swing/,
  );

  // 2. Trigger 2: Top pool liquidity under $50K ($24.5K -> 12 pts), normal swing, pool age 90 days -> score = 12, verdict = Elevated risk
  const lowLiqRes = computeRiskAnalysis({
    ...baseSafeInputs,
    topPools: {
      data: [
        {
          attributes: {
            address: 'pool_low_liq',
            name: 'FLR / SOL',
            reserve_in_usd: '24500',
            base_token_price_usd: '1.01',
            volume_usd: { h24: '15000' },
            price_change_percentage: { h24: '1.5' },
            pool_created_at: '2026-09-01T00:00:00Z',
          },
        },
      ],
    },
  });
  assert.equal(lowLiqRes.score, 12);
  assert.equal(lowLiqRes.verdict, 'Elevated risk');
  assert.equal(
    lowLiqRes.verdictFloorReason,
    'Verdict raised to Elevated risk because: Top pool liquidity ($24.5K).',
  );
  const liqRule = lowLiqRes.rules.find((r) => r.id === 'pool_liquidity');
  assert.equal(
    liqRule?.explanation,
    'Low liquidity ($10K–$50K) increases slippage and exit risk.',
  );

  // 3. Trigger 3: Oldest pool under 7 days old (3 days old -> 10 pts), liquidity $500K, normal swing -> score = 10, verdict = Elevated risk
  const youngPoolRes = computeRiskAnalysis({
    ...baseSafeInputs,
    topPools: {
      data: [
        {
          attributes: {
            address: 'pool_young',
            name: 'FLR / SOL',
            reserve_in_usd: '500000',
            base_token_price_usd: '1.01',
            volume_usd: { h24: '150000' },
            price_change_percentage: { h24: '1.5' },
            pool_created_at: '2026-11-29T12:00:00Z', // exactly 3 days before NOW
          },
        },
      ],
    },
  });
  assert.equal(youngPoolRes.score, 10);
  assert.equal(youngPoolRes.verdict, 'Elevated risk');
  assert.equal(
    youngPoolRes.verdictFloorReason,
    'Verdict raised to Elevated risk because: Oldest pool age (top 20 by volume) (3 days).',
  );

  // Verify no rule explanation or share summary uses forbidden words (rug, scam, fraud, insider, collapse)
  for (const res of [maxSwingRes, lowLiqRes, youngPoolRes]) {
    for (const rule of res.rules) {
      assert.doesNotMatch(rule.explanation, /\b(rug|scam|fraud|insider|collapse)\b/i);
    }
    assert.doesNotMatch(formatShareSummary(res), /\b(rug|scam|fraud|insider|collapse)\b/i);
  }
});

test('computeConcentrationFlag flags when largest non-labeled wallet >= 25% or top 5 >= 60% without changing score', () => {
  // 1. Labeled pool at 45%, non-labeled wallets all < 25% and top 5 < 60% -> not flagged
  const notFlagged = computeConcentrationFlag({
    data: {
      attributes: {
        holders: [
          { rank: 1, percentage: '45.0', label: 'Raydium Authority V4 Pool' },
          { rank: 2, percentage: '14.0', label: 'Wallet #2' },
          { rank: 3, percentage: '12.0', label: 'Wallet #3' },
          { rank: 4, percentage: '10.0', label: 'Wallet #4' },
          { rank: 5, percentage: '8.0', label: 'Wallet #5' },
          { rank: 6, percentage: '6.0', label: 'Wallet #6' },
        ],
      },
    },
  });
  assert.equal(notFlagged.flagged, false);
  assert.equal(notFlagged.largestWalletPct, 14);
  assert.equal(notFlagged.top5Pct, 50);

  // 2. Largest non-labeled wallet holds 26% (>= 25%), even though top 5 is 42% (< 60%) -> flagged
  const flaggedByLargest = computeConcentrationFlag({
    data: {
      attributes: {
        holders: [
          { rank: 1, percentage: '35.0', label: 'Binance Hot Wallet Exchange' },
          { rank: 2, percentage: '26.5', label: 'Wallet #2' },
          { rank: 3, percentage: '5.5', label: 'Wallet #3' },
          { rank: 4, percentage: '4.0', label: 'Wallet #4' },
          { rank: 5, percentage: '3.0', label: 'Wallet #5' },
          { rank: 6, percentage: '3.0', label: 'Wallet #6' },
        ],
      },
    },
  });
  assert.equal(flaggedByLargest.flagged, true);
  assert.equal(flaggedByLargest.largestWalletPct, 26.5);
  assert.equal(flaggedByLargest.top5Pct, 42);
  assert.equal(
    flaggedByLargest.sentence,
    'Largest non-labeled wallet holds 26.50% of supply and the top 5 non-labeled wallets hold 42.00% of supply.',
  );
  assert.equal(flaggedByLargest.note, LARGEST_WALLET_NOTE);

  // 3. Largest non-labeled wallet is 14% (< 25%), but top 5 non-labeled wallets hold 62% (>= 60%) -> flagged
  const flaggedByTop5 = computeConcentrationFlag({
    data: {
      attributes: {
        holders: [
          { rank: 1, percentage: '14.0', label: 'Wallet #1' },
          { rank: 2, percentage: '13.0', label: 'Wallet #2' },
          { rank: 3, percentage: '12.5', label: 'Wallet #3' },
          { rank: 4, percentage: '11.5', label: 'Wallet #4' },
          { rank: 5, percentage: '11.0', label: 'Wallet #5' },
        ],
      },
    },
  });
  assert.equal(flaggedByTop5.flagged, true);
  assert.equal(flaggedByTop5.largestWalletPct, 14);
  assert.equal(flaggedByTop5.top5Pct, 62);
  assert.match(flaggedByTop5.sentence ?? '', /14\.00%.*62\.00%/);
  assert.equal(flaggedByTop5.note, LARGEST_WALLET_NOTE);
});

