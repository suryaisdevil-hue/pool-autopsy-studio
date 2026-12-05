import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEventEvidenceChecklist,
  buildRuleBasedAutopsySummary,
  computeAutopsyHistoryDays,
  computePatternAndStatus,
  containsForbiddenAutopsyWords,
  detectAutopsyEventsFromCandles,
  fetchTokenAutopsy,
  formatAutopsyPriceUsd,
  formatAutopsyUtcDateTime,
  formatEarliestKnownPoolAge,
  generateGeminiAutopsySummary,
  MAX_AUTOPSY_EVENTS_PER_TYPE,
  sanitizeSummaryDatesAndPrices,
} from './forensicAutopsy';
import type { OhlcvCandlePoint, PoolOverviewItem } from './autopsy';
import type { MigrationEvent } from './migration';
import { clearCoinGeckoCache } from './coingecko';

const HOUR = 3600;
const DAY = 86400;
const BASE_TS = 1_760_000_000; // fixed epoch seconds

test('formatAutopsyUtcDateTime formats timestamps as "3 Dec 18:00 UTC" and formatAutopsyPriceUsd avoids scientific notation and long raw decimals', () => {
  assert.equal(
    formatAutopsyUtcDateTime('2026-12-03T18:00:00Z'),
    '3 Dec 18:00 UTC',
  );
  assert.equal(
    formatAutopsyUtcDateTime(Date.parse('2026-09-22T05:28:00Z') / 1000),
    '22 Sep 05:28 UTC',
  );

  // Prices across magnitudes: readable decimals, never scientific notation like $2.144e-6
  assert.equal(formatAutopsyPriceUsd(142.35), '$142.35');
  assert.equal(formatAutopsyPriceUsd(0.0452), '$0.0452');
  assert.equal(formatAutopsyPriceUsd(0.00000214398), '$0.00000214');
  assert.ok(!formatAutopsyPriceUsd(0.00000214398).includes('e-'));

  const sanitized = sanitizeSummaryDatesAndPrices(
    'On 2026-12-03T18:00:00Z price moved from $2.144e-6 to $3.05e-6.',
  );
  assert.ok(sanitized.includes('3 Dec 18:00 UTC'));
  assert.ok(sanitized.includes('$0.00000214'));
  assert.ok(!sanitized.includes('e-6'));
});

test('detectAutopsyEventsFromCandles detects hourly crash (>=30% drop from 24h peak), daily crash (>=40% drop), pump (>=50% in 24h), volume spike (>=5x trailing median), and volume dried up (<10% of 7d peak with >=14 daily candles)', () => {
  const hourlyCandles: OhlcvCandlePoint[] = Array.from({ length: 40 }, (_, idx) => {
    const timestamp = BASE_TS + idx * HOUR;
    let open = 1.0;
    let high = 1.02;
    let low = 0.98;
    let close = 1.0;
    let volumeUsd = 10_000;

    if (idx === 18) {
      open = 1.05;
      high = 1.65;
      low = 1.02;
      close = 1.6;
      volumeUsd = 250_000;
    } else if (idx > 18 && idx < 30) {
      open = 1.5;
      high = 1.55;
      low = 1.45;
      close = 1.5;
      volumeUsd = 10_000;
    } else if (idx === 30) {
      open = 1.48;
      high = 1.5;
      low = 0.95;
      close = 0.96;
      volumeUsd = 25_000;
    }

    return {
      timestamp,
      isoDate: new Date(timestamp * 1000).toISOString(),
      open,
      high,
      low,
      close,
      volumeUsd,
    };
  });

  // 20 daily candles (>= 14 days so volume_dried_up is allowed)
  const dailyCandles: OhlcvCandlePoint[] = Array.from({ length: 20 }, (_, idx) => {
    const timestamp = BASE_TS - (25 - idx) * DAY;
    let open = 1.0;
    let high = 1.05;
    let low = 0.95;
    let close = 1.0;
    let volumeUsd = 500_000;

    if (idx === 8) {
      open = 1.0;
      high = 1.02;
      low = 0.48;
      close = 0.5;
      volumeUsd = 600_000;
    } else if (idx >= 10) {
      open = 0.5;
      high = 0.52;
      low = 0.48;
      close = 0.5;
      volumeUsd = 10_000;
    }

    return {
      timestamp,
      isoDate: new Date(timestamp * 1000).toISOString(),
      open,
      high,
      low,
      close,
      volumeUsd,
    };
  });

  const events = detectAutopsyEventsFromCandles(dailyCandles, hourlyCandles);

  assert.ok(events.length > 0 && events.length <= 5);
  const types = new Set(events.map((e) => e.type));
  assert.equal(types.has('crash'), true, 'Expected crash event to be detected');
  assert.equal(types.has('pump'), true, 'Expected pump event to be detected');
  assert.equal(types.has('volume_spike'), true, 'Expected volume_spike event to be detected');
  assert.equal(types.has('volume_dried_up'), true, 'Expected volume_dried_up event to be detected');

  // With fewer than 14 daily candles (e.g. 12 daily candles), volume_dried_up must NOT be emitted
  const shortDailyEvents = detectAutopsyEventsFromCandles(dailyCandles.slice(0, 12), []);
  assert.equal(
    shortDailyEvents.some((e) => e.type === 'volume_dried_up'),
    false,
    'Expected no volume_dried_up event when dailyCandles.length < 14',
  );

  // Verify at most 2 events of the same type are returned in the top 5 list even when 6 distinct volume spikes occur
  const manySpikeCandles: OhlcvCandlePoint[] = Array.from({ length: 30 }, (_, idx) => {
    const timestamp = BASE_TS + idx * DAY;
    const isSpikeDay = idx === 5 || idx === 9 || idx === 13 || idx === 17 || idx === 21 || idx === 25;
    return {
      timestamp,
      isoDate: new Date(timestamp * 1000).toISOString(),
      open: 1.0,
      high: 1.05,
      low: 0.95,
      close: 1.02,
      volumeUsd: isSpikeDay ? 150_000 : 10_000,
    };
  });
  const cappedEvents = detectAutopsyEventsFromCandles(manySpikeCandles, []);
  const spikeCount = cappedEvents.filter((e) => e.type === 'volume_spike').length;
  assert.equal(
    spikeCount,
    MAX_AUTOPSY_EVENTS_PER_TYPE,
    'Expected at most 2 events of the same type in the top 5 list',
  );
  assert.equal(formatEarliestKnownPoolAge(180), '180 days old');
  assert.equal(formatEarliestKnownPoolAge(0.5), '12 hours old');
});

test('buildEventEvidenceChecklist checks ±48h and marks "New pools created (±48h)" as "Not informative" with expected note when earliest pool is under 3 days old', () => {
  const eventTs = BASE_TS;
  const oldEarliestPool: PoolOverviewItem = {
    poolAddress: 'OldPool000000000000000000000000000000000000',
    poolName: 'TOKEN / USDC',
    dexId: 'orca',
    dexName: 'Orca',
    poolCreatedAt: new Date((eventTs - 30 * DAY) * 1000).toISOString(), // 30 days old
    liquidityUsd: 500_000,
    volume24hUsd: 800_000,
    priceUsd: 1.2,
    priceChange24hPct: 0,
    baseTokenAddress: 'TokenMint1111111111111111111111111111111111',
    quoteTokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  };
  const recentPoolWithin48h: PoolOverviewItem = {
    poolAddress: 'PoolNew111111111111111111111111111111111111',
    poolName: 'TOKEN / SOL',
    dexId: 'raydium',
    dexName: 'Raydium',
    poolCreatedAt: new Date((eventTs - 12 * HOUR) * 1000).toISOString(), // 12h before event
    liquidityUsd: 120_000,
    volume24hUsd: 450_000,
    priceUsd: 1.2,
    priceChange24hPct: 0,
    baseTokenAddress: 'TokenMint1111111111111111111111111111111111',
    quoteTokenAddress: 'So11111111111111111111111111111111111111112',
  };

  const migrationEvents: MigrationEvent[] = [
    {
      id: 'leader-1',
      type: 'leader_change',
      timestamp: eventTs - 24 * HOUR,
      isoDate: '2026-10-08',
      poolAddress: 'PoolNew111111111111111111111111111111111111',
      poolName: 'TOKEN / SOL',
      dexName: 'Orca',
      previousLeaderPoolAddress: 'OldPool111111111111111111111111111111111111',
      previousLeaderPoolName: 'TOKEN / SOL',
      previousLeaderDexName: 'Raydium',
      description: 'Volume leadership moved from Raydium to Orca on 2026-10-08.',
    },
  ];

  // Case 1: Token's earliest pool is 30 days old (>= 3 days) -> "New pools created (±48h)" is "Found"
  const establishedChecklist = buildEventEvidenceChecklist(
    eventTs,
    [oldEarliestPool, recentPoolWithin48h],
    'ok',
    migrationEvents,
    'ok',
    [],
    'unavailable',
    undefined,
    { nowMs: eventTs * 1000 },
  );
  assert.equal(establishedChecklist[0].label, 'New pools created (±48h)');
  assert.equal(establishedChecklist[0].status, 'Found');
  assert.equal(establishedChecklist[1].status, 'Found');
  assert.equal(establishedChecklist[2].status, 'Unavailable');

  // Case 2: Token's earliest pool is only 0.5 days old (< 3 days) -> status is "Not informative" with required note
  const veryNewTokenChecklist = buildEventEvidenceChecklist(
    eventTs,
    [recentPoolWithin48h],
    'ok',
    [],
    'ok',
    [],
    'ok',
    undefined,
    { nowMs: eventTs * 1000 },
  );
  assert.equal(veryNewTokenChecklist[0].label, 'New pools created (±48h)');
  assert.equal(veryNewTokenChecklist[0].status, 'Not informative');
  assert.match(
    veryNewTokenChecklist[0].detail,
    /Token is very new, so new pools are expected/,
  );
});

test('computePatternAndStatus classifies Sharp pump then collapse (within 7d), Volume spikes price range-bound (<=2x), Gradual decline (>=30% fall without sharp spike), Stable, and computes Rising (>=150%), Declining (<=50%), Steady, Dried up (<10% peak), and Too early to tell (<14d) without contradicting statusTriggerText', () => {
  // 1. Not enough data (< 5 candles) -> status is "Too early to tell"
  const emptyRes = computePatternAndStatus([], [], []);
  assert.equal(emptyRes.patternLabel, 'Not enough data');
  assert.equal(emptyRes.poolStatus, 'Too early to tell');
  assert.match(emptyRes.patternTriggerText, /at least 5 required/);
  assert.equal(computeAutopsyHistoryDays([], []), 0);

  // 2. 10 days of daily candles (< 14 days) -> status MUST be "Too early to tell"
  const tenDayCandles: OhlcvCandlePoint[] = Array.from({ length: 10 }, (_, idx) => ({
    timestamp: BASE_TS + idx * DAY,
    isoDate: new Date((BASE_TS + idx * DAY) * 1000).toISOString(),
    open: 1.0,
    high: 1.05,
    low: 0.95,
    close: 1.0,
    volumeUsd: idx < 5 ? 500_000 : 1_000,
  }));
  const tenDayRes = computePatternAndStatus(tenDayCandles, [], []);
  assert.equal(tenDayRes.poolStatus, 'Too early to tell');
  assert.equal(computeAutopsyHistoryDays(tenDayCandles, []), 10);

  // 3. "Sharp pump then collapse": price rises >=50% within 24h AND falls >=40% from that peak within 7 days
  // With steady volume ($100,000/day => last 7d avg is 100.0% of previous 30d avg), status is "Steady" (never contradicting the 100.0% volume numbers!)
  const sampleDaily14: OhlcvCandlePoint[] = Array.from({ length: 14 }, (_, idx) => ({
    timestamp: BASE_TS + idx * DAY,
    isoDate: new Date((BASE_TS + idx * DAY) * 1000).toISOString(),
    open: 1.0,
    high: 1.1,
    low: 0.9,
    close: 1.0,
    volumeUsd: 100_000,
  }));

  const pumpAndCrashWithin7d = computePatternAndStatus(sampleDaily14, [], [
    {
      type: 'pump',
      timeframe: 'hour',
      timestamp: BASE_TS + DAY,
      isoDate: '2026-10-02',
      priceBefore: 1.0,
      priceAfter: 1.8,
      pctChange: 80,
      volumeMultiple: 4,
      severityScore: 75,
      title: 'Pump (+80.0%)',
    },
    {
      type: 'crash',
      timeframe: 'hour',
      timestamp: BASE_TS + 3 * DAY, // 2 days after pump (<= 7 days)
      isoDate: '2026-10-04',
      priceBefore: 1.8,
      priceAfter: 0.9,
      pctChange: -50,
      volumeMultiple: 3,
      severityScore: 85,
      title: 'Crash (-50.0%)',
    },
  ]);
  assert.equal(pumpAndCrashWithin7d.patternLabel, 'Sharp pump then collapse');
  assert.equal(pumpAndCrashWithin7d.poolStatus, 'Steady');
  assert.match(pumpAndCrashWithin7d.patternTriggerText, /\+80\.0%.*-50\.0%/);
  assert.match(pumpAndCrashWithin7d.statusTriggerText, /100\.0% of the previous 30-day average/);

  // If the crash happens 10 days after the pump (> 7 days), it must NOT be "Sharp pump then collapse"
  const pumpAndLateCrash = computePatternAndStatus(sampleDaily14, [], [
    {
      type: 'pump',
      timeframe: 'hour',
      timestamp: BASE_TS + DAY,
      isoDate: '2026-10-02',
      priceBefore: 1.0,
      priceAfter: 1.8,
      pctChange: 80,
      volumeMultiple: 4,
      severityScore: 75,
      title: 'Pump (+80.0%)',
    },
    {
      type: 'crash',
      timeframe: 'hour',
      timestamp: BASE_TS + 12 * DAY, // 11 days after pump (> 7 days)
      isoDate: '2026-10-13',
      priceBefore: 1.8,
      priceAfter: 0.9,
      pctChange: -50,
      volumeMultiple: 3,
      severityScore: 85,
      title: 'Crash (-50.0%)',
    },
  ]);
  assert.notEqual(pumpAndLateCrash.patternLabel, 'Sharp pump then collapse');

  // 4. "Volume spikes, price range-bound": volume spikes exist and price stays within a 2x range over the window
  const rangeBoundSpikeCandles: OhlcvCandlePoint[] = Array.from({ length: 16 }, (_, idx) => ({
    timestamp: BASE_TS + idx * DAY,
    isoDate: new Date((BASE_TS + idx * DAY) * 1000).toISOString(),
    open: 1.0,
    high: 1.3,
    low: 0.9,
    close: idx % 2 === 0 ? 1.0 : 1.4, // 1.4x range (<= 2.0x)
    volumeUsd: idx === 10 ? 900_000 : 100_000, // 9x volume spike on day 10 (inside last 7 days => last 7d avg is 214.3% of previous days => "Rising")
  }));
  const rangeBoundEvents = detectAutopsyEventsFromCandles(rangeBoundSpikeCandles, []);
  const rangeBoundRes = computePatternAndStatus(
    rangeBoundSpikeCandles,
    [],
    rangeBoundEvents,
  );
  assert.equal(rangeBoundRes.patternLabel, 'Volume spikes, price range-bound');
  assert.equal(rangeBoundRes.poolStatus, 'Rising');
  assert.match(rangeBoundRes.patternTriggerText, /9\.0x median.*1\.40x/);
  assert.match(rangeBoundRes.statusTriggerText, /214\.3% of the previous 30-day average/);

  // 5. "Gradual decline" with declining volume (<= 50% of previous 30d avg, >= 10% of peak):
  const gradualDeclineCandles: OhlcvCandlePoint[] = Array.from({ length: 20 }, (_, idx) => {
    const close = Number((1.0 - idx * 0.025).toFixed(3)); // 1.00 -> 0.525 (-47.5% decline, no spikes)
    return {
      timestamp: BASE_TS + idx * DAY,
      isoDate: new Date((BASE_TS + idx * DAY) * 1000).toISOString(),
      open: close + 0.01,
      high: close + 0.01,
      low: close,
      close,
      volumeUsd: idx < 13 ? 100_000 : 40_000, // Last 7d avg = $40k vs prev avg = $100k -> 40.0% (<=50% => "Declining")
    };
  });
  const gradualRes = computePatternAndStatus(gradualDeclineCandles, [], []);
  assert.equal(gradualRes.patternLabel, 'Gradual decline');
  assert.equal(gradualRes.poolStatus, 'Declining');
  assert.match(gradualRes.patternTriggerText, /-47\.5%.*<50%/);
  assert.match(gradualRes.statusTriggerText, /40\.0% of the previous 30-day average/);

  // 6. 16 days of daily candles where volume dries up (<10% of 7d peak) and price is flat -> pattern "Stable", status "Dried up"
  const driedUpCandles16: OhlcvCandlePoint[] = Array.from({ length: 16 }, (_, idx) => ({
    timestamp: BASE_TS + idx * DAY,
    isoDate: new Date((BASE_TS + idx * DAY) * 1000).toISOString(),
    open: 1.0,
    high: 1.05,
    low: 0.95,
    close: 1.0,
    volumeUsd: idx < 8 ? 500_000 : 5_000,
  }));
  const driedRes = computePatternAndStatus(driedUpCandles16, [], []);
  assert.equal(driedRes.patternLabel, 'Stable');
  assert.equal(driedRes.poolStatus, 'Dried up');
  assert.match(
    driedRes.statusTriggerText,
    /Last 7-day average volume is 1\.0% of peak 7-day average/,
  );
  assert.match(
    tenDayRes.statusTriggerText,
    /at least 14 days required/,
  );
});

test('containsForbiddenAutopsyWords blocks prohibited words and buildRuleBasedAutopsySummary formats times as "3 Dec 18:00 UTC" and readable prices', async () => {
  assert.equal(containsForbiddenAutopsyWords('This looks like a rug pull.'), true);
  assert.equal(containsForbiddenAutopsyWords('Possible scam or fraud detected.'), true);
  assert.equal(containsForbiddenAutopsyWords('An insider wallet sold tokens.'), true);

  const eventTs = Math.floor(Date.parse('2026-12-03T18:00:00Z') / 1000);
  const ruleText = buildRuleBasedAutopsySummary({
    poolName: 'BONK / SOL',
    dexName: 'Raydium',
    patternLabel: 'Sharp pump then collapse',
    poolStatus: 'Declining',
    events: [
      {
        id: 'ev1',
        type: 'volume_spike',
        timeframe: 'hour',
        timestamp: eventTs,
        isoDate: '2026-12-03T18:00:00.000Z',
        priceBefore: 0.0000021439,
        priceAfter: 0.000002305,
        pctChange: 7.5,
        volumeMultiple: 12.4,
        severityScore: 88,
        title: 'Volume spike',
        evidenceChecklist: [],
        zoomWindow: {
          timeframe: 'hour',
          eventTimestamp: eventTs,
          windowStartTimestamp: eventTs - 3600,
          windowEndTimestamp: eventTs + 3600,
          candles: [],
        },
      },
    ],
  });

  assert.equal(containsForbiddenAutopsyWords(ruleText), false);
  assert.ok(ruleText.includes('3 Dec 18:00 UTC'), 'Expected summary to format time as "3 Dec 18:00 UTC"');
  assert.ok(ruleText.includes('$0.00000214'), 'Expected summary to use readable decimal price');
  assert.ok(!ruleText.includes('e-6'), 'Expected summary not to contain scientific notation');

  const fallbackSummary = await generateGeminiAutopsySummary(
    {
      poolName: 'BONK / SOL',
      dexName: 'Raydium',
      patternLabel: 'Stable',
      poolStatus: 'Steady',
      events: [],
    },
    ruleText,
    { apiKey: null },
  );
  assert.equal(fallbackSummary.source, 'rule_based');
  assert.equal(fallbackSummary.text, ruleText);
});

test('fetchTokenAutopsy passes token=<tokenAddress> when inspected token is quote token, returns historyDays, and shows Too early to tell for <14 daily candles', async () => {
  clearCoinGeckoCache();
  const quoteTokenAddr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const poolAddr = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';
  const seenOhlcvUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/pools?')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: `solana_${poolAddr}`,
              type: 'pool',
              attributes: {
                address: poolAddr,
                name: 'SOL / BONK',
                pool_created_at: '2026-01-01T00:00:00Z',
                reserve_in_usd: '1250000',
                volume_usd: { h24: '890000' },
                base_token_price_usd: '180.0',
              },
              relationships: {
                base_token: {
                  data: {
                    id: 'solana_So11111111111111111111111111111111111111112',
                    type: 'token',
                  },
                },
                quote_token: {
                  data: {
                    id: `solana_${quoteTokenAddr}`,
                    type: 'token',
                  },
                },
                dex: {
                  data: { id: 'raydium', type: 'dex' },
                },
              },
            },
          ],
          included: [
            {
              id: 'raydium',
              type: 'dex',
              attributes: { name: 'Raydium' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.includes('/info')) {
      return new Response(
        JSON.stringify({
          data: {
            id: `solana_${quoteTokenAddr}`,
            type: 'token',
            attributes: {
              name: 'Bonk',
              symbol: 'BONK',
              coingecko_coin_id: null,
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.includes('/ohlcv/')) {
      seenOhlcvUrls.push(url);
      // Return 12 daily candles (< 14 days)
      const list = Array.from({ length: 12 }, (_, idx) => [
        BASE_TS - idx * DAY,
        1.0,
        1.1,
        0.9,
        1.0,
        100_000,
      ]);
      return new Response(
        JSON.stringify({
          data: {
            id: poolAddr,
            type: 'ohlcv',
            attributes: { ohlcv_list: list },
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

  const outcome = await fetchTokenAutopsy(quoteTokenAddr, {
    env: { COINGECKO_API_KEY: 'test_pro_key', GEMINI_API_KEY: '' },
    fetchOptions: { fetchImpl: mockFetch },
  });

  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.data.isQuoteToken, true);
    assert.equal(outcome.data.poolAddress, poolAddr);
    assert.equal(outcome.data.historyDays, 12);
    assert.equal(outcome.data.poolStatus, 'Too early to tell');
    assert.equal(outcome.data.signals.news, 'unavailable');
    assert.ok(
      seenOhlcvUrls.some((u) => u.includes(`token=${quoteTokenAddr}`)),
      'Expected token=<tokenAddress> parameter when inspected token is quote token',
    );
  }
});
