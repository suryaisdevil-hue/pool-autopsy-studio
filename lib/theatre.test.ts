import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTheatreTimelineEvents,
  findClosestCandleIndex,
  formatAutopsyTheatreSentence,
  formatMigrationTheatreSentence,
  hasEnoughTheatreEvents,
  HOW_TO_READ_THEATRE_DESCRIPTION,
  MIN_THEATRE_EVENTS,
  NOT_ENOUGH_THEATRE_EVENTS_TEXT,
  resolveTheatreChartMarker,
  THEATRE_REPLAY_NOTE_TEXT,
  THEATRE_REPLAY_SUBTITLE_TEXT,
  THEATRE_SPEED_INTERVAL_MS,
  THEATRE_SPEED_OPTIONS,
} from './theatre.ts';
import {
  containsForbiddenAutopsyWords,
  PRICE_MOVE_DEF_CANDLE_OC,
  PRICE_MOVE_DEF_ROLLING_24H,
  type AutopsyEventItem,
} from './forensicAutopsy.ts';
import type { MigrationEvent } from './migration.ts';
import type { OhlcvCandlePoint } from './autopsy.ts';

test('buildTheatreTimelineEvents builds a chronological list from existing migration and autopsy events, reuses sentences, numbers, price-move definitions, and last 4 characters of pool addresses, and never states causes', () => {
  const inspectedPool = {
    poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    poolName: 'BONK / SOL',
    dexName: 'Raydium',
  };
  const secondaryPoolAddress = 'vR88oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLY1';

  const migrationEvents: MigrationEvent[] = [
    {
      id: 'leader_1',
      type: 'leader_change',
      date: '2026-06-08',
      timestamp: Date.parse('2026-06-08T00:00:00Z') / 1000,
      poolAddress: inspectedPool.poolAddress,
      poolName: 'BONK / SOL',
      dexName: 'Raydium',
      fromPoolAddress: secondaryPoolAddress,
      fromPoolName: 'BONK / USDC',
      fromDexName: 'Orca',
      shareBefore7dPct: 32.0,
      shareAfter7dPct: 68.5,
      volumeShareChangePct: 36.5,
      description:
        'Volume leadership moved from BONK / USDC on Orca (…hLY1) to BONK / SOL on Raydium (…YQo2) on 8 Jun 2026 (7-day average share 32.0% → 68.5%, Δ share +36.5%).',
    },
    {
      id: 'new_pool_1',
      type: 'new_pool',
      date: '2026-01-15',
      timestamp: Date.parse('2026-01-15T00:00:00Z') / 1000,
      poolAddress: secondaryPoolAddress,
      poolName: 'BONK / USDC',
      dexName: 'Orca',
      shareBefore7dPct: 0,
      shareAfter7dPct: 14.2,
      volumeShareChangePct: 14.2,
      description:
        'New pool BONK / USDC on Orca (…hLY1) launched on 15 Jan 2026 (7-day average volume share 14.2%, Δ share +14.2%).',
    },
    {
      id: 'dried_1',
      type: 'volume_dried_up',
      date: '2026-10-01',
      timestamp: Date.parse('2026-10-01T00:00:00Z') / 1000,
      poolAddress: secondaryPoolAddress,
      poolName: 'BONK / USDC',
      dexName: 'Orca',
      shareBefore7dPct: 18.0,
      shareAfter7dPct: 1.5,
      volumeShareChangePct: -16.5,
      description:
        'Volume dried up in BONK / USDC on Orca (…hLY1) on 1 Oct 2026 (7-day average volume fell below 10% of its earlier peak; Δ share -16.5%).',
    },
  ];

  const autopsyEvents: AutopsyEventItem[] = [
    {
      id: 'ev_crash',
      type: 'crash',
      timeframe: 'hour',
      timestamp: Date.parse('2026-11-20T12:00:00Z') / 1000,
      isoDate: '2026-11-20T12:00:00Z',
      priceBefore: 0.00003,
      priceAfter: 0.000019,
      pctChange: -36.7,
      volumeMultiple: 4.1,
      severityScore: 68,
      title: 'Crash',
      evidenceChecklist: [],
      zoomWindow: {
        timeframe: 'hour',
        eventTimestamp: Date.parse('2026-11-20T12:00:00Z') / 1000,
        windowStartTimestamp: Date.parse('2026-11-19T12:00:00Z') / 1000,
        windowEndTimestamp: Date.parse('2026-11-21T12:00:00Z') / 1000,
        candles: [],
      },
    },
    {
      id: 'ev_pump',
      type: 'pump',
      timeframe: 'hour',
      timestamp: Date.parse('2026-08-10T15:00:00Z') / 1000,
      isoDate: '2026-08-10T15:00:00Z',
      priceBefore: 0.98,
      priceAfter: 1.6,
      pctChange: 63.3,
      rolling24hLow: 0.98,
      rolling24hHigh: 1.65,
      rolling24hPctChange: 68.4,
      candleOpen: 1.05,
      candleClose: 1.6,
      candlePctChange: 52.4,
      candleWindowLabel: '1h candle',
      volumeMultiple: 9.5,
      severityScore: 74,
      title: 'Pump',
      evidenceChecklist: [],
      zoomWindow: {
        timeframe: 'hour',
        eventTimestamp: Date.parse('2026-08-10T15:00:00Z') / 1000,
        windowStartTimestamp: Date.parse('2026-08-09T15:00:00Z') / 1000,
        windowEndTimestamp: Date.parse('2026-08-11T15:00:00Z') / 1000,
        candles: [],
      },
    },
    {
      id: 'ev_spike',
      type: 'volume_spike',
      timeframe: 'day',
      timestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
      isoDate: '2026-12-03T18:00:00Z',
      priceBefore: 0.00002,
      priceAfter: 0.000024,
      pctChange: 20.0,
      volumeMultiple: 6.4,
      severityScore: 78,
      title: 'Volume spike',
      evidenceChecklist: [],
      zoomWindow: {
        timeframe: 'hour',
        eventTimestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
        windowStartTimestamp: Date.parse('2026-12-02T18:00:00Z') / 1000,
        windowEndTimestamp: Date.parse('2026-12-04T18:00:00Z') / 1000,
        candles: [],
      },
    },
  ];

  const timeline = buildTheatreTimelineEvents({
    migrationEvents,
    autopsyEvents,
    inspectedPool,
  });

  assert.equal(timeline.length, 6);
  assert.equal(hasEnoughTheatreEvents(timeline), true);

  // Verify strict chronological ordering by timestamp ascending:
  // 1. 2026-01-15 new_pool
  // 2. 2026-06-08 leader_change
  // 3. 2026-08-10 pump
  // 4. 2026-10-01 volume_dried_up
  // 5. 2026-11-20 crash
  // 6. 2026-12-03 volume_spike
  assert.deepEqual(
    timeline.map((e) => e.kind),
    [
      'new_pool',
      'leader_change',
      'pump',
      'volume_dried_up',
      'crash',
      'volume_spike',
    ],
  );
  for (let i = 1; i < timeline.length; i += 1) {
    assert.ok(
      timeline[i].timestamp >= timeline[i - 1].timestamp,
      `Expected step ${i + 1} timestamp (${timeline[i].timestamp}) >= step ${i} timestamp (${timeline[i - 1].timestamp})`,
    );
  }

  // Every event sentence includes the last 4 characters of pool addresses (…YQo2 or …hLY1)
  assert.ok(timeline[0].sentence.includes('(…hLY1)'));
  assert.ok(
    timeline[1].sentence.includes('(…hLY1)') &&
      timeline[1].sentence.includes('(…YQo2)'),
  );
  assert.ok(timeline[2].sentence.includes('(…YQo2)'));
  assert.ok(timeline[2].sentence.includes(PRICE_MOVE_DEF_ROLLING_24H));
  assert.ok(timeline[2].sentence.includes(PRICE_MOVE_DEF_CANDLE_OC));
  assert.ok(timeline[3].sentence.includes('(…hLY1)'));
  assert.ok(timeline[4].sentence.includes('(…YQo2)'));
  assert.ok(
    timeline[4].sentence.includes(
      '-36.7% flagged candle change (open to close), 1h candle on 20 Nov 12:00 UTC: $0.00003 to $0.000019 (4.10x volume multiple, severity 68/100 (app-computed score))',
    ),
  );
  assert.ok(timeline[5].sentence.includes('(…YQo2)'));

  // Never contains forbidden words or partnership/endorsement words
  for (const item of timeline) {
    assert.equal(containsForbiddenAutopsyWords(item.sentence), false);
    assert.equal(/\b(partner|endorsed)\b/i.test(item.sentence), false);
  }
});

test('hasEnoughTheatreEvents requires at least 3 events and returns false for fewer than 3 events, and verify Theatre constants, subtitle, and chart marker resolution', () => {
  assert.equal(MIN_THEATRE_EVENTS, 3);
  assert.equal(
    NOT_ENOUGH_THEATRE_EVENTS_TEXT,
    'Not enough events to replay.',
  );
  assert.equal(
    THEATRE_REPLAY_SUBTITLE_TEXT,
    'Includes pool and leadership events plus up to 5 top price and volume events of the inspected pool.',
  );
  assert.equal(
    THEATRE_REPLAY_NOTE_TEXT,
    'Replay of recorded events in time order. It cannot prove why they happened.',
  );
  assert.deepEqual(THEATRE_SPEED_OPTIONS, [1, 2, 4]);
  assert.ok(
    THEATRE_SPEED_INTERVAL_MS[1] > THEATRE_SPEED_INTERVAL_MS[2] &&
      THEATRE_SPEED_INTERVAL_MS[2] > THEATRE_SPEED_INTERVAL_MS[4],
  );
  assert.equal(
    /\b(partner|endorsed)\b/i.test(HOW_TO_READ_THEATRE_DESCRIPTION),
    false,
  );

  const inspectedPool = {
    poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    poolName: 'BONK / SOL',
    dexName: 'Raydium',
  };

  const twoEvents = buildTheatreTimelineEvents({
    migrationEvents: [
      {
        id: 'new_1',
        type: 'new_pool',
        date: '2026-01-01',
        timestamp: 1_767_225_600,
        poolAddress: inspectedPool.poolAddress,
        poolName: 'BONK / SOL',
        dexName: 'Raydium',
        description:
          'New pool BONK / SOL on Raydium launched on 1 Jan 2026 (7-day average volume share 100.0%, Δ share +100.0%).',
      },
      {
        id: 'dried_1',
        type: 'volume_dried_up',
        date: '2026-02-01',
        timestamp: 1_769_904_000,
        poolAddress: inspectedPool.poolAddress,
        poolName: 'BONK / SOL',
        dexName: 'Raydium',
        description:
          'Volume dried up in BONK / SOL on Raydium on 1 Feb 2026 (7-day average volume fell below 10% of its earlier peak; Δ share -50.0%).',
      },
    ],
    autopsyEvents: [],
    inspectedPool,
  });

  assert.equal(twoEvents.length, 2);
  assert.equal(hasEnoughTheatreEvents(twoEvents), false);
  // formatMigrationTheatreSentence appends (…YQo2) even if the input description omitted it
  assert.ok(twoEvents[0].sentence.includes('(…YQo2)'));
  assert.ok(
    formatMigrationTheatreSentence({
      id: 'new_1',
      type: 'new_pool',
      date: '2026-01-01',
      timestamp: 1_767_225_600,
      poolAddress: inspectedPool.poolAddress,
      poolName: 'BONK / SOL',
      dexName: 'Raydium',
      description:
        'New pool BONK / SOL on Raydium launched on 1 Jan 2026 (7-day average volume share 100.0%, Δ share +100.0%).',
    }).includes('(…YQo2)'),
  );

  // Deduplicates volume_dried_up when both migration and autopsy report it for the same pool on the same UTC date
  const deduped = buildTheatreTimelineEvents({
    migrationEvents: [
      {
        id: 'dried_same_day',
        type: 'volume_dried_up',
        date: '2026-02-01',
        timestamp: Date.parse('2026-02-01T00:00:00Z') / 1000,
        poolAddress: inspectedPool.poolAddress,
        poolName: 'BONK / SOL',
        dexName: 'Raydium',
        description:
          'Volume dried up in BONK / SOL on Raydium (…YQo2) on 1 Feb 2026 (7-day average volume fell below 10% of its earlier peak; Δ share -50.0%).',
      },
    ],
    autopsyEvents: [
      {
        id: 'aut_dried_same_day',
        type: 'volume_dried_up',
        timeframe: 'day',
        timestamp: Date.parse('2026-02-01T12:00:00Z') / 1000,
        isoDate: '2026-02-01T12:00:00Z',
        priceBefore: 1.0,
        priceAfter: 0.9,
        pctChange: -10.0,
        volumeMultiple: 0.05,
        severityScore: 60,
        title: 'Volume dried up',
        evidenceChecklist: [],
        zoomWindow: {
          timeframe: 'day',
          eventTimestamp: Date.parse('2026-02-01T12:00:00Z') / 1000,
          windowStartTimestamp: Date.parse('2026-01-31T12:00:00Z') / 1000,
          windowEndTimestamp: Date.parse('2026-02-02T12:00:00Z') / 1000,
          candles: [],
        },
      },
    ],
    inspectedPool,
  });
  assert.equal(deduped.length, 1);

  const firstTs = Date.parse('2026-06-01T00:00:00Z') / 1000;
  const secondTs = Date.parse('2026-06-02T00:00:00Z') / 1000;
  const thirdTs = Date.parse('2026-06-03T00:00:00Z') / 1000;
  const sampleCandles: OhlcvCandlePoint[] = [
    {
      timestamp: firstTs,
      isoDate: '2026-06-01T00:00:00.000Z',
      open: 1,
      high: 1.1,
      low: 0.9,
      close: 1,
      volumeUsd: 100,
    },
    {
      timestamp: secondTs,
      isoDate: '2026-06-02T00:00:00.000Z',
      open: 1,
      high: 1.5,
      low: 0.9,
      close: 1.4,
      volumeUsd: 500,
    },
    {
      timestamp: thirdTs,
      isoDate: '2026-06-03T00:00:00.000Z',
      open: 1.4,
      high: 1.4,
      low: 0.8,
      close: 0.85,
      volumeUsd: 250,
    },
  ];
  assert.equal(findClosestCandleIndex([], 1500), -1);
  assert.equal(findClosestCandleIndex(sampleCandles, firstTs + 100), 0);
  assert.equal(findClosestCandleIndex(sampleCandles, secondTs - 50), 1);
  assert.equal(findClosestCandleIndex(sampleCandles, thirdTs + 1500), 2);

  // resolveTheatreChartMarker tests:
  // 1. Event happened before the inspected pool's first chart candle
  const beforeStartMarker = resolveTheatreChartMarker(
    sampleCandles,
    {
      timestamp: Date.parse('2026-05-15T00:00:00Z') / 1000,
      poolAddress: inspectedPool.poolAddress,
    },
    inspectedPool.poolAddress,
  );
  assert.equal(beforeStartMarker.markerIndex, 0);
  assert.equal(beforeStartMarker.isFallbackAtFirstCandle, true);
  assert.equal(
    beforeStartMarker.markerNote,
    "This event happened before this pool's chart data starts (1 Jun 00:00 UTC)",
  );

  // 2. Event belongs to a different pool (within chart date range)
  const differentPoolMarker = resolveTheatreChartMarker(
    sampleCandles,
    {
      timestamp: secondTs,
      poolAddress: 'vR88oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLY1',
    },
    inspectedPool.poolAddress,
  );
  assert.equal(differentPoolMarker.markerIndex, 0);
  assert.equal(differentPoolMarker.isFallbackAtFirstCandle, true);
  assert.equal(
    differentPoolMarker.markerNote,
    'Event from pool (…hLY1); chart shows pool (…YQo2)',
  );

  // 3. Event in the inspected pool within the chart range -> normal marker at closest candle, no note
  const normalMarker = resolveTheatreChartMarker(
    sampleCandles,
    {
      timestamp: secondTs,
      poolAddress: inspectedPool.poolAddress,
    },
    inspectedPool.poolAddress,
  );
  assert.equal(normalMarker.markerIndex, 1);
  assert.equal(normalMarker.isFallbackAtFirstCandle, false);
  assert.equal(normalMarker.markerNote, null);

  const autopsySentence = formatAutopsyTheatreSentence(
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
      title: 'Volume spike',
      evidenceChecklist: [],
      zoomWindow: {
        timeframe: 'hour',
        eventTimestamp: Date.parse('2026-12-03T18:00:00Z') / 1000,
        windowStartTimestamp: Date.parse('2026-12-02T18:00:00Z') / 1000,
        windowEndTimestamp: Date.parse('2026-12-04T18:00:00Z') / 1000,
        candles: [],
      },
    },
    inspectedPool,
  );
  assert.equal(
    autopsySentence,
    'Volume spike in BONK / SOL on Raydium (…YQo2) on 3 Dec 18:00 UTC: +20.0% flagged candle change (open to close), 1d candle on 3 Dec 18:00 UTC: $0.00002 to $0.000024 (6.40x volume multiple, severity 78/100 (app-computed score)).',
  );
});
