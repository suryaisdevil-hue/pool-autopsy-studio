import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOPSY_REPORT_FOOTER_LINE,
  AUTOPSY_SHARE_X_MAX_CHARS,
  buildAutopsyShareOnXText,
  buildAutopsyShareOnXUrl,
  buildAutopsyTokenStoryReport,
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
  formatShortSolanaAddress,
  generateGeminiAutopsySummary,
  MAX_AUTOPSY_EVENTS_PER_TYPE,
  sanitizeSummaryDatesAndPrices,
  type TokenAutopsyPayload,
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

test('buildEventEvidenceChecklist separates base-token new pools ("new pools of this token") from quote-token paired pools ("new pools of other tokens paired with this token"), only allows base-token pools to trigger "Found", and marks quote-paired pools "Not informative" on a separate line', () => {
  const eventTs = BASE_TS;
  const inspectedToken = 'TokenMint1111111111111111111111111111111111';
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
    baseTokenAddress: inspectedToken,
    quoteTokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  };
  const recentBaseTokenPoolWithin48h: PoolOverviewItem = {
    poolAddress: 'PoolNew111111111111111111111111111111111111',
    poolName: 'TOKEN / SOL',
    dexId: 'raydium',
    dexName: 'Raydium',
    poolCreatedAt: new Date((eventTs - 12 * HOUR) * 1000).toISOString(), // 12h before event
    liquidityUsd: 120_000,
    volume24hUsd: 450_000,
    priceUsd: 1.2,
    priceChange24hPct: 0,
    baseTokenAddress: inspectedToken,
    quoteTokenAddress: 'So11111111111111111111111111111111111111112',
  };
  const recentQuotePairedPool1: PoolOverviewItem = {
    poolAddress: 'LaunchpadPool111111111111111111111111111111',
    poolName: 'MEME1 / TOKEN',
    dexId: 'raydium',
    dexName: 'Raydium',
    poolCreatedAt: new Date((eventTs - 6 * HOUR) * 1000).toISOString(),
    liquidityUsd: 25_000,
    volume24hUsd: 80_000,
    priceUsd: 0.01,
    priceChange24hPct: 0,
    baseTokenAddress: 'OtherMemeMint11111111111111111111111111111',
    quoteTokenAddress: inspectedToken,
  };
  const recentQuotePairedPool2: PoolOverviewItem = {
    poolAddress: 'LaunchpadPool222222222222222222222222222222',
    poolName: 'MEME2 / TOKEN',
    dexId: 'meteora',
    dexName: 'Meteora',
    poolCreatedAt: new Date((eventTs + 4 * HOUR) * 1000).toISOString(),
    liquidityUsd: 18_000,
    volume24hUsd: 40_000,
    priceUsd: 0.02,
    priceChange24hPct: 0,
    baseTokenAddress: 'OtherMemeMint22222222222222222222222222222',
    quoteTokenAddress: inspectedToken,
  };

  const migrationEvents: MigrationEvent[] = [
    {
      id: 'leader-1',
      type: 'leader_change',
      timestamp: eventTs - 24 * HOUR,
      date: '2026-10-08',
      poolAddress: 'PoolNew111111111111111111111111111111111111',
      poolName: 'TOKEN / SOL',
      dexName: 'Orca',
      fromPoolAddress: 'OldPool111111111111111111111111111111111111',
      fromPoolName: 'TOKEN / SOL',
      fromDexName: 'Raydium',
      description: 'Volume leadership moved from Raydium to Orca on 2026-10-08.',
    },
  ];

  // Case 1: Only quote-paired pools created within ±48h (where inspectedToken is quote token):
  // -> "New pools created (±48h)" MUST be "Not found" (cannot become "Found"),
  // -> pairedPoolsLine has exact text and status "Not informative"
  const quoteOnlyChecklist = buildEventEvidenceChecklist(
    eventTs,
    [oldEarliestPool, recentQuotePairedPool1, recentQuotePairedPool2],
    'ok',
    [],
    'ok',
    [],
    'ok',
    undefined,
    { nowMs: eventTs * 1000, tokenAddress: inspectedToken },
  );
  assert.equal(quoteOnlyChecklist[0].label, 'New pools created (±48h)');
  assert.equal(
    quoteOnlyChecklist[0].status,
    'Not found',
    'Pools where inspected token is quote token must never make New pools created (±48h) Found',
  );
  assert.ok(quoteOnlyChecklist[0].pairedPoolsLine);
  assert.equal(quoteOnlyChecklist[0].pairedPoolsLine.count, 2);
  assert.equal(quoteOnlyChecklist[0].pairedPoolsLine.status, 'Not informative');
  assert.equal(
    quoteOnlyChecklist[0].pairedPoolsLine.text,
    '2 new pools of other tokens were paired with this token (for example launchpad listings); this app cannot tell if they relate to the event',
  );

  // Case 2: Base-token pool created within ±48h (and quote-paired pool also present) for established token (>= 3 days old):
  // -> "New pools created (±48h)" is "Found" for the base-token pool, plus pairedPoolsLine is "Not informative"
  const establishedChecklist = buildEventEvidenceChecklist(
    eventTs,
    [oldEarliestPool, recentBaseTokenPoolWithin48h, recentQuotePairedPool1],
    'ok',
    migrationEvents,
    'ok',
    [],
    'unavailable',
    undefined,
    { nowMs: eventTs * 1000, tokenAddress: inspectedToken },
  );
  assert.equal(establishedChecklist[0].label, 'New pools created (±48h)');
  assert.equal(establishedChecklist[0].status, 'Found');
  assert.match(establishedChecklist[0].detail, /1 new pool of this token created within 48 hours/);
  assert.equal(
    establishedChecklist[0].pairedPoolsLine?.text,
    '1 new pools of other tokens were paired with this token (for example launchpad listings); this app cannot tell if they relate to the event',
  );
  assert.equal(establishedChecklist[1].status, 'Found');
  assert.equal(establishedChecklist[2].status, 'Unavailable');

  // Case 3: Token's earliest pool is only 0.5 days old (< 3 days) -> status is "Not informative" with required note
  const veryNewTokenChecklist = buildEventEvidenceChecklist(
    eventTs,
    [recentBaseTokenPoolWithin48h],
    'ok',
    [],
    'ok',
    [],
    'ok',
    undefined,
    { nowMs: eventTs * 1000, tokenAddress: inspectedToken },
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

test('containsForbiddenAutopsyWords blocks prohibited words and buildRuleBasedAutopsySummary uses "Price: <pattern>" and "Volume: <status>", formats times as "3 Dec 18:00 UTC" and readable prices, and distinguishes quote-paired pools as Not informative', async () => {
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
        evidenceChecklist: [
          {
            id: 'new_pools',
            label: 'New pools created (±48h)',
            status: 'Not found',
            detail: 'No new pools of this token were created within 48 hours of this event.',
            pairedPoolsLine: {
              count: 3,
              text: '3 new pools of other tokens were paired with this token (for example launchpad listings); this app cannot tell if they relate to the event',
              status: 'Not informative',
            },
          },
        ],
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
  assert.ok(
    ruleText.includes('Price: Sharp pump then collapse'),
    'Expected summary to include "Price: <pattern>"',
  );
  assert.ok(
    ruleText.includes('Volume: Declining'),
    'Expected summary to include "Volume: <status>"',
  );
  assert.ok(ruleText.includes('3 Dec 18:00 UTC'), 'Expected summary to format time as "3 Dec 18:00 UTC"');
  assert.ok(ruleText.includes('$0.00000214'), 'Expected summary to use readable decimal price');
  assert.ok(!ruleText.includes('e-6'), 'Expected summary not to contain scientific notation');
  assert.ok(
    ruleText.includes(
      '3 new pools of other tokens were paired with this token (for example launchpad listings); this app cannot tell if they relate to the event, marked Not informative',
    ),
    'Expected sentence 3 to explain quote-paired pools as Not informative rather than Found',
  );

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

test('buildAutopsyTokenStoryReport formats plain-text Token Story with only computed values, omits Not found/Unavailable/Not informative evidence items, conditionally includes key moments and Concentrated holdings, ends with exact footer line, and contains no forbidden words', () => {
  const samplePools: PoolOverviewItem[] = [
    {
      poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
      poolName: 'BONK / SOL',
      dexId: 'raydium',
      dexName: 'Raydium',
      poolCreatedAt: '2026-01-01T00:00:00Z',
      liquidityUsd: 1_250_000,
      volume24hUsd: 890_000,
      priceUsd: 0.000024,
      priceChange24hPct: 4.5,
      baseTokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      quoteTokenAddress: 'So11111111111111111111111111111111111111112',
    },
    {
      poolAddress: 'vR88oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLY1',
      poolName: 'BONK / USDC',
      dexId: 'orca',
      dexName: 'Orca',
      poolCreatedAt: '2026-01-15T00:00:00Z',
      liquidityUsd: 640_000,
      volume24hUsd: 410_000,
      priceUsd: 0.000024,
      priceChange24hPct: 4.2,
      baseTokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      quoteTokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    },
  ];

  const sampleKeyMoments: MigrationEvent[] = [
    {
      id: 'km_1',
      type: 'leader_change',
      date: '2026-06-08',
      timestamp: Date.parse('2026-06-08T00:00:00Z') / 1000,
      poolAddress: samplePools[0].poolAddress,
      poolName: 'BONK / SOL',
      dexName: 'Raydium',
      fromPoolAddress: samplePools[1].poolAddress,
      fromPoolName: 'BONK / USDC',
      fromDexName: 'Orca',
      shareBefore7dPct: 32.0,
      shareAfter7dPct: 68.5,
      volumeShareChangePct: 36.5,
      description:
        'Volume leadership moved from BONK / USDC on Orca (…hLY1) to BONK / SOL on Raydium (…YQo2) on 8 Jun 2026 (7-day average share 32.0% -> 68.5%, Δ share +36.5%).',
    },
    {
      id: 'km_2',
      type: 'new_pool',
      date: '2026-07-01',
      timestamp: Date.parse('2026-07-01T00:00:00Z') / 1000,
      poolAddress: samplePools[1].poolAddress,
      poolName: 'BONK / USDC',
      dexName: 'Orca',
      shareBefore7dPct: 0,
      shareAfter7dPct: 14.2,
      volumeShareChangePct: 14.2,
      description:
        'New pool BONK / USDC on Orca (…hLY1) launched on 1 Jul 2026 (7-day average volume share 14.2%, Δ share +14.2%).',
    },
    {
      id: 'km_3',
      type: 'leader_change',
      date: '2026-08-15',
      timestamp: Date.parse('2026-08-15T00:00:00Z') / 1000,
      poolAddress: samplePools[1].poolAddress,
      poolName: 'BONK / USDC',
      dexName: 'Orca',
      fromPoolAddress: samplePools[0].poolAddress,
      fromPoolName: 'BONK / SOL',
      fromDexName: 'Raydium',
      shareBefore7dPct: 18.0,
      shareAfter7dPct: 72.4,
      volumeShareChangePct: 54.4,
      description:
        'Volume leadership moved from BONK / SOL on Raydium (…YQo2) to BONK / USDC on Orca (…hLY1) on 15 Aug 2026 (7-day average share 18.0% -> 72.4%, Δ share +54.4%).',
    },
    {
      id: 'km_4',
      type: 'leader_change',
      date: '2026-09-20',
      timestamp: Date.parse('2026-09-20T00:00:00Z') / 1000,
      poolAddress: samplePools[0].poolAddress,
      poolName: 'BONK / SOL',
      dexName: 'Raydium',
      fromPoolAddress: samplePools[1].poolAddress,
      fromPoolName: 'BONK / USDC',
      fromDexName: 'Orca',
      shareBefore7dPct: 20.0,
      shareAfter7dPct: 81.2,
      volumeShareChangePct: 61.2,
      description:
        'Volume leadership moved from BONK / USDC on Orca (…hLY1) to BONK / SOL on Raydium (…YQo2) on 20 Sep 2026 (7-day average share 20.0% -> 81.2%, Δ share +61.2%).',
    },
  ];

  const sampleAutopsy: TokenAutopsyPayload = {
    address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    tokenName: 'Bonk',
    tokenSymbol: 'Bonk',
    coingeckoCoinId: 'bonk',
    poolAddress: samplePools[0].poolAddress,
    poolName: 'BONK / SOL',
    dexName: 'Raydium',
    isQuoteToken: false,
    availablePools: samplePools,
    historyDays: 180,
    earliestPoolAgeDays: 1430.1,
    patternLabel: 'Volume spikes, price range-bound',
    patternTriggerText:
      'Max volume spike 6.4x median (≥5x); window price range 1.45x ($0.000018 – $0.000026, ≤2.00x).',
    poolStatus: 'Rising',
    statusTriggerText:
      'Last 7-day average volume is 172.4% of the previous 30-day average (≥150% rising threshold; 84.0% of peak 7-day average).',
    keyMoments: sampleKeyMoments,
    holdersCount: 1015142,
    top10ConcentrationPct: 40.78,
    events: [
      {
        id: 'ev_1',
        type: 'volume_spike',
        timeframe: 'day',
        timestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
        isoDate: '2026-12-03T18:00:00Z',
        priceBefore: 0.00002,
        priceAfter: 0.000024,
        pctChange: 20.0,
        volumeMultiple: 6.4,
        severityScore: 78,
        title: 'Daily volume spiked to 6.4x trailing median (+20.0% price move)',
        evidenceChecklist: [
          {
            id: 'new_pools',
            label: 'New pools created (±48h)',
            status: 'Not found',
            detail: 'No new pools of this token were created within 48 hours of this event.',
            pairedPoolsLine: {
              count: 2,
              text: '2 new pools of other tokens were paired with this token (for example launchpad listings); this app cannot tell if they relate to the event',
              status: 'Not informative',
            },
          },
          {
            id: 'leader_change',
            label: 'Volume leader change between pools (±48h)',
            status: 'Found',
            detail:
              'Volume leadership moved from BONK / USDC on Orca (…hLY1) to BONK / SOL on Raydium (…YQo2) on 3 Dec 2026.',
          },
          {
            id: 'news',
            label: 'CoinGecko news items published (±48h)',
            status: 'Unavailable',
            detail: 'CoinGecko news feed is unavailable for this token.',
          },
        ],
        zoomWindow: {
          timeframe: 'hour',
          eventTimestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
          windowStartTimestamp: Date.parse('2026-12-02T18:00:00Z') / 1000,
          windowEndTimestamp: Date.parse('2026-12-04T18:00:00Z') / 1000,
          candles: [],
        },
      },
      {
        id: 'ev_2',
        type: 'crash',
        timeframe: 'hour',
        timestamp: Date.parse('2026-11-20T12:00:00Z') / 1000,
        isoDate: '2026-11-20T12:00:00Z',
        priceBefore: 0.00003,
        priceAfter: 0.000019,
        pctChange: -36.7,
        volumeMultiple: 4.1,
        severityScore: 68,
        title: 'Price dropped 36.7% from 24h rolling peak',
        evidenceChecklist: [
          {
            id: 'new_pools',
            label: 'New pools created (±48h)',
            status: 'Not informative',
            detail: 'Token is very new, so new pools are expected.',
          },
          {
            id: 'leader_change',
            label: 'Volume leader change between pools (±48h)',
            status: 'Not found',
            detail: 'No volume leadership change between pools occurred within 48 hours of this event.',
          },
          {
            id: 'news',
            label: 'CoinGecko news items published (±48h)',
            status: 'Not found',
            detail: 'No CoinGecko news articles for this token were published within 48 hours of this event.',
          },
        ],
        zoomWindow: {
          timeframe: 'hour',
          eventTimestamp: Date.parse('2026-11-20T12:00:00Z') / 1000,
          windowStartTimestamp: Date.parse('2026-11-19T12:00:00Z') / 1000,
          windowEndTimestamp: Date.parse('2026-11-21T12:00:00Z') / 1000,
          candles: [],
        },
      },
      {
        id: 'ev_3_ignored_in_top_2',
        type: 'pump',
        timeframe: 'hour',
        timestamp: Date.parse('2026-10-10T09:00:00Z') / 1000,
        isoDate: '2026-10-10T09:00:00Z',
        priceBefore: 0.00001,
        priceAfter: 0.000016,
        pctChange: 60.0,
        volumeMultiple: 5.5,
        severityScore: 61,
        title: 'Price rose +60.0% within 24h',
        evidenceChecklist: [],
        zoomWindow: {
          timeframe: 'hour',
          eventTimestamp: Date.parse('2026-10-10T09:00:00Z') / 1000,
          windowStartTimestamp: Date.parse('2026-10-09T09:00:00Z') / 1000,
          windowEndTimestamp: Date.parse('2026-10-11T09:00:00Z') / 1000,
          candles: [],
        },
      },
    ],
    summary: {
      text: 'Summary text.',
      source: 'rule_based',
      ruleBasedText: 'Summary text.',
    },
    signals: {
      pools: 'ok',
      dailyOhlcv: 'ok',
      hourlyOhlcv: 'ok',
      migration: 'ok',
      news: 'unavailable',
    },
    fetchedAt: '2026-12-05T00:00:00Z',
  };

  assert.equal(
    formatShortSolanaAddress('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'),
    'DezX…B263',
  );

  const reportWithConcentration = buildAutopsyTokenStoryReport(sampleAutopsy, {
    pools: samplePools,
    concentrationFlag: {
      flagged: true,
      detailText:
        'Largest non-labeled wallet holds 28.4% of supply and the top 5 hold 64.2% of supply.',
      noteText:
        'A large wallet may be a treasury, vesting or custody account; this app cannot tell.',
    },
  });

  // 1. Header: real uppercase symbol ("Bonk (BONK)") and "Earliest known pool (among the top 20 by volume): 3.9 years old"
  assert.ok(reportWithConcentration.includes('Token Story: Bonk (BONK)'));
  assert.ok(reportWithConcentration.includes('Address: DezX…B263'));
  assert.ok(
    reportWithConcentration.includes(
      'Earliest known pool (among the top 20 by volume): 3.9 years old',
    ),
  );
  assert.ok(reportWithConcentration.includes('Pools & DEXes: 2 pools across 2 DEXes'));

  // 2. Pool analyzed line appears before Price and Volume lines and states Price and Volume refer to this pool
  const poolAnalyzedLine =
    'Pool analyzed: BONK / SOL on Raydium (…YQo2); data window: 180 days. Price and Volume refer to this pool.';
  const priceLine =
    'Price: Volume spikes, price range-bound (Max volume spike 6.4x median (≥5x); window price range 1.45x ($0.000018 – $0.000026, ≤2.00x).)';
  const volumeLine =
    'Volume: Rising (Last 7-day average volume is 172.4% of the previous 30-day average (≥150% rising threshold; 84.0% of peak 7-day average).)';
  assert.ok(reportWithConcentration.includes(poolAnalyzedLine));
  assert.ok(reportWithConcentration.includes(priceLine));
  assert.ok(reportWithConcentration.includes(volumeLine));
  assert.ok(
    reportWithConcentration.indexOf(poolAnalyzedLine) <
      reportWithConcentration.indexOf(priceLine),
  );

  // 3. Key migration moments: chooses the 3 with the largest Δ share (+61.2%, +54.4%, +36.5%; dropping +14.2%), listed in date order (8 Jun -> 15 Aug -> 20 Sep)
  assert.ok(reportWithConcentration.includes('Key migration moments:'));
  const idxJun8 = reportWithConcentration.indexOf('on 8 Jun 2026');
  const idxAug15 = reportWithConcentration.indexOf('on 15 Aug 2026');
  const idxSep20 = reportWithConcentration.indexOf('on 20 Sep 2026');
  assert.ok(idxJun8 !== -1 && idxAug15 !== -1 && idxSep20 !== -1);
  assert.ok(idxJun8 < idxAug15 && idxAug15 < idxSep20);
  assert.ok(!reportWithConcentration.includes('launched on 1 Jul 2026'));

  // 4. Holders (snapshot) line
  assert.ok(
    reportWithConcentration.includes(
      'Holders (snapshot): top 10 wallets hold 40.8% of supply; 1,015,142 total holders. Top holders may include pool or exchange accounts.',
    ),
  );

  assert.ok(
    reportWithConcentration.includes(
      'Concentrated holdings: Largest non-labeled wallet holds 28.4% of supply and the top 5 hold 64.2% of supply. A large wallet may be a treasury, vesting or custody account; this app cannot tell.',
    ),
  );

  // 5. Top 2 detected events included with "(app-computed score)" after "severity N/100", 3rd event excluded
  assert.ok(
    reportWithConcentration.includes(
      '1. Volume spike on 3 Dec 18:00 UTC: $0.00002 -> $0.000024 (+20.0%, 6.40x volume multiple, severity 78/100 (app-computed score))',
    ),
  );
  assert.ok(
    reportWithConcentration.includes(
      '2. Crash on 20 Nov 12:00 UTC: $0.00003 -> $0.000019 (-36.7%, 4.10x volume multiple, severity 68/100 (app-computed score))',
    ),
  );
  assert.ok(!reportWithConcentration.includes('10 Oct 09:00 UTC'));

  // Found evidence item is included with (…XXXX) pool tails, while Not found, Unavailable, and Not informative items are excluded
  assert.ok(
    reportWithConcentration.includes(
      'Evidence (Volume leader change between pools (±48h)): Volume leadership moved from BONK / USDC on Orca (…hLY1) to BONK / SOL on Raydium (…YQo2) on 3 Dec 2026.',
    ),
  );
  assert.ok(!reportWithConcentration.includes('No new pools of this token were created'));
  assert.ok(!reportWithConcentration.includes('CoinGecko news feed is unavailable'));
  assert.ok(!reportWithConcentration.includes('Token is very new, so new pools are expected'));
  assert.ok(!reportWithConcentration.includes('2 new pools of other tokens were paired'));

  // Ends with exact required footer line and contains no forbidden words
  assert.ok(reportWithConcentration.endsWith(AUTOPSY_REPORT_FOOTER_LINE));
  assert.equal(containsForbiddenAutopsyWords(reportWithConcentration), false);

  // When keyMoments is empty and concentrationFlag.flagged is false, omit both sections
  const reportWithoutKeyMomentsOrConcentration = buildAutopsyTokenStoryReport(
    { ...sampleAutopsy, keyMoments: [] },
    {
      pools: samplePools,
      keyMoments: [],
      concentrationFlag: {
        flagged: false,
        detailText: 'Largest non-labeled wallet holds 8.0% of supply.',
        noteText:
          'A large wallet may be a treasury, vesting or custody account; this app cannot tell.',
      },
    },
  );
  assert.ok(!reportWithoutKeyMomentsOrConcentration.includes('Key migration moments:'));
  assert.ok(!reportWithoutKeyMomentsOrConcentration.includes('Concentrated holdings:'));
  assert.ok(reportWithoutKeyMomentsOrConcentration.endsWith(AUTOPSY_REPORT_FOOTER_LINE));
});

test('buildAutopsyShareOnXText and buildAutopsyShareOnXUrl stay strictly under 270 characters and include token name, one key finding with computed numbers, current page URL, and @coingecko_api @superteam', () => {
  const sampleAutopsy: TokenAutopsyPayload = {
    address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    tokenName: 'Bonk',
    tokenSymbol: 'BONK',
    coingeckoCoinId: 'bonk',
    poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    poolName: 'BONK / SOL',
    dexName: 'Raydium',
    isQuoteToken: false,
    availablePools: [],
    historyDays: 180,
    earliestPoolAgeDays: 340,
    patternLabel: 'Volume spikes, price range-bound',
    patternTriggerText: 'Max volume spike 6.4x median.',
    poolStatus: 'Rising',
    statusTriggerText: 'Last 7-day average volume is 172.4% of the previous 30-day average.',
    keyMoments: [],
    events: [
      {
        id: 'ev_1',
        type: 'volume_spike',
        timeframe: 'day',
        timestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
        isoDate: '2026-12-03T18:00:00Z',
        priceBefore: 0.00002,
        priceAfter: 0.000024,
        pctChange: 20.0,
        volumeMultiple: 6.4,
        severityScore: 78,
        title: 'Daily volume spiked to 6.4x trailing median',
        evidenceChecklist: [],
        zoomWindow: {
          timeframe: 'hour',
          eventTimestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
          windowStartTimestamp: Date.parse('2026-12-02T18:00:00Z') / 1000,
          windowEndTimestamp: Date.parse('2026-12-04T18:00:00Z') / 1000,
          candles: [],
        },
      },
    ],
    summary: {
      text: 'Summary text.',
      source: 'rule_based',
      ruleBasedText: 'Summary text.',
    },
    signals: {
      pools: 'ok',
      dailyOhlcv: 'ok',
      hourlyOhlcv: 'ok',
      migration: 'ok',
      news: 'unavailable',
    },
    fetchedAt: '2026-12-05T00:00:00Z',
  };

  const pageUrl = 'https://pool-autopsy.example.com/?token=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const shareText = buildAutopsyShareOnXText(sampleAutopsy, { pageUrl });

  assert.ok(
    shareText.length < AUTOPSY_SHARE_X_MAX_CHARS,
    `Expected X post length (${shareText.length}) to be strictly under ${AUTOPSY_SHARE_X_MAX_CHARS}`,
  );
  assert.ok(shareText.includes('Bonk (BONK)'));
  assert.ok(shareText.includes('+20.0%'));
  assert.ok(shareText.includes('6.4x vol'));
  assert.ok(shareText.includes(pageUrl));
  assert.ok(shareText.includes('@coingecko_api @superteam'));
  assert.equal(containsForbiddenAutopsyWords(shareText), false);

  const shareUrl = buildAutopsyShareOnXUrl(sampleAutopsy, { pageUrl });
  assert.ok(shareUrl.startsWith('https://x.com/intent/tweet?text='));
  assert.ok(decodeURIComponent(shareUrl).includes('@coingecko_api @superteam'));
});

