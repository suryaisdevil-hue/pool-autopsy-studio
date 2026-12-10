import test from 'node:test';
import assert from 'node:assert/strict';
import type { TokenOverviewPayload } from './autopsy';
import {
  FIRST_SNAPSHOT_SAVED_TEXT,
  HOW_TO_READ_MEMORY_SENTENCE,
  LAST_SNAPSHOTS_TABLE_LIMIT,
  LOCAL_STORAGE_PRIVACY_NOTE,
  MAX_SAVED_TOKENS,
  MAX_SNAPSHOTS_PER_TOKEN,
  MIN_SNAPSHOT_COMPARISON_AGE_MS,
  SAVED_TOKENS_BROWSER_NOTE,
  SNAPSHOT_MIN_INTERVAL_MS,
  STORAGE_UNAVAILABLE_TEXT,
  WATCHLIST_STORAGE_KEY,
  buildSnapshotFromOverview,
  clearAllWatchlistData,
  computeCombinedPoolsVolume24hUsd,
  computeSinceLastVisitComparison,
  countPoolsCreatedAfterTimestamp,
  isLocalStorageAvailable,
  loadWatchlistState,
  recordSnapshotForSavedToken,
  removeTokenFromWatchlist,
  saveTokenToWatchlist,
  type StorageLike,
} from './memory';
import { containsForbiddenAutopsyWords } from './forensicAutopsy';
import { formatVerdictRaisedOneLine } from './scoring';

class InMemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  public throwOnAccess = false;

  getItem(key: string): string | null {
    if (this.throwOnAccess) {
      throw new Error('localStorage is disabled');
    }
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnAccess) {
      throw new Error('localStorage quota or security error');
    }
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    if (this.throwOnAccess) {
      throw new Error('localStorage is disabled');
    }
    this.map.delete(key);
  }

  rawDump(): string {
    return JSON.stringify(Object.fromEntries(this.map.entries()));
  }
}

function makeSolanaAddress(index: number): string {
  const b58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const c1 = b58[Math.floor(index / 50) % b58.length];
  const c2 = b58[index % 50];
  return `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pP${c1}${c2}11`;
}

function makeMockOverview(overrides?: {
  address?: string;
  name?: string;
  symbol?: string;
  priceUsd?: number | null;
  topPoolLiquidityUsd?: number | null;
  top10ConcentrationPct?: number | null;
  holdersCount?: number | null;
  verdict?: 'Lower risk' | 'Elevated risk' | 'High risk';
  score?: number;
  pools?: Array<{
    poolAddress: string;
    volume24hUsd: number | null;
    poolCreatedAt: string | null;
  }>;
}): TokenOverviewPayload {
  const address = overrides?.address ?? 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const name = overrides?.name ?? 'Bonk';
  const symbol = overrides?.symbol ?? 'BONK';
  const priceUsd = overrides?.priceUsd !== undefined ? overrides.priceUsd : 0.00002;
  const topPoolLiquidityUsd =
    overrides?.topPoolLiquidityUsd !== undefined ? overrides.topPoolLiquidityUsd : 1_500_000;
  const top10ConcentrationPct =
    overrides?.top10ConcentrationPct !== undefined ? overrides.top10ConcentrationPct : 24.5;
  const holdersCount = overrides?.holdersCount !== undefined ? overrides.holdersCount : 750_000;
  const verdict = overrides?.verdict ?? 'Lower risk';
  const score = overrides?.score ?? 18;

  const rawPools = overrides?.pools ?? [
    {
      poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
      volume24hUsd: 8_000_000,
      poolCreatedAt: '2023-01-05T00:00:00Z',
    },
    {
      poolAddress: 'Pool2222222222222222222222222222222222222222',
      volume24hUsd: 2_500_000,
      poolCreatedAt: '2024-06-10T00:00:00Z',
    },
  ];

  const pools = rawPools.map((p, idx) => ({
    poolAddress: p.poolAddress,
    poolName: `${symbol} / SOL #${idx + 1}`,
    dexId: 'raydium',
    dexName: 'Raydium',
    poolCreatedAt: p.poolCreatedAt,
    liquidityUsd: idx === 0 ? topPoolLiquidityUsd : 200_000,
    volume24hUsd: p.volume24hUsd,
    priceUsd,
    priceChange24hPct: 4.5,
    baseTokenAddress: address,
    quoteTokenAddress: 'So11111111111111111111111111111111111111112',
  }));

  return {
    address,
    tokenInfo: {
      name,
      symbol,
      imageUrl: null,
      coingeckoCoinId: 'bonk',
      mintAuthority: null,
      freezeAuthority: null,
      gtScore: 85,
      holdersCount,
      top10ConcentrationPct,
      priceUsd,
      websites: [],
      twitterHandle: null,
    },
    pools,
    earliestPool: pools[0]
      ? {
          poolAddress: pools[0].poolAddress,
          poolName: pools[0].poolName,
          dexName: pools[0].dexName,
          poolCreatedAt: pools[0].poolCreatedAt ?? '2023-01-05T00:00:00Z',
        }
      : null,
    primaryPoolAddress: pools[0]?.poolAddress ?? null,
    quickVerdict: {
      address,
      token: {
        name,
        symbol,
        priceUsd,
        fdvUsd: 1_500_000_000,
        marketCapUsd: 1_400_000_000,
        liquidityUsd: topPoolLiquidityUsd,
        volume24hUsd: 8_000_000,
        poolAddress: pools[0]?.poolAddress ?? null,
        poolName: pools[0]?.poolName ?? null,
        poolCreatedAt: pools[0]?.poolCreatedAt ?? null,
        poolAgeDays: 700,
        priceChange24hPct: 4.5,
        txns24hBuys: 1200,
        txns24hSells: 1100,
        top10ConcentrationPct,
      },
      score,
      verdict,
      verdictFloorReason: null,
      concentrationFlag: {
        flagged: false,
        top1Pct: 4.2,
        top5Pct: 12.1,
        top10Pct: top10ConcentrationPct,
        reason: null,
        sentence: null,
        note: 'Based on top holders snapshot.',
      },
      confidence: 'High',
      availableCoreSignals: 5,
      totalCoreSignals: 5,
      rules: [],
      summaryLines: [],
      fetchedAt: '2026-12-08T12:00:00Z',
    },
    signals: {
      tokenInfo: 'ok',
      pools: 'ok',
      topHolders: 'ok',
      topTraders: 'ok',
      poolOhlcv: 'ok',
    },
    fetchedAt: '2026-12-08T12:00:00Z',
  };
}

test('browser storage availability & try/catch handling returns "Saving is unavailable in this browser" when blocked', () => {
  const blockedStorage = new InMemoryStorage();
  blockedStorage.throwOnAccess = true;

  assert.equal(isLocalStorageAvailable(blockedStorage), false);
  assert.equal(isLocalStorageAvailable(null), false);

  const state = loadWatchlistState(blockedStorage);
  assert.equal(state.storageAvailable, false);
  assert.equal(state.unavailableMessage, STORAGE_UNAVAILABLE_TEXT);
  assert.equal(state.unavailableMessage, 'Saving is unavailable in this browser');
  assert.deepEqual(state.tokens, []);

  const overview = makeMockOverview();
  const saveRes = saveTokenToWatchlist(overview, 1_765_195_200_000, blockedStorage);
  assert.equal(saveRes.state.storageAvailable, false);
  assert.equal(saveRes.state.unavailableMessage, 'Saving is unavailable in this browser');
  assert.equal(saveRes.savedRecord, null);
  assert.equal(saveRes.snapshotRecorded, false);
});

test('Watchlist enforces max 20 saved tokens, max 30 snapshots per token, at-most-once-per-hour snapshot throttling, and stores only allowed numeric/token fields', () => {
  const storage = new InMemoryStorage();
  const baseTimeMs = Date.parse('2026-12-01T00:00:00Z');

  // 1. Save 25 distinct tokens -> only the 20 most recent tokens are kept
  for (let i = 1; i <= 25; i += 1) {
    const addr = makeSolanaAddress(i);
    const ov = makeMockOverview({
      address: addr,
      name: `Token ${i}`,
      symbol: `TK${i}`,
    });
    const res = saveTokenToWatchlist(ov, baseTimeMs + i * 1000, storage);
    assert.equal(res.state.storageAvailable, true);
    assert.ok(res.state.tokens.length <= MAX_SAVED_TOKENS);
  }

  const loaded20 = loadWatchlistState(storage);
  assert.equal(loaded20.tokens.length, MAX_SAVED_TOKENS);
  assert.equal(loaded20.tokens.length, 20);
  // Most recently saved token (25) is first; oldest tokens (1..5) were dropped
  assert.equal(loaded20.tokens[0].address, makeSolanaAddress(25));
  assert.equal(
    loaded20.tokens.some((t) => t.address === makeSolanaAddress(1)),
    false,
  );

  // 2. Test at-most-once-per-hour snapshot throttling and 30-snapshot cap on token 25
  const targetAddr = makeSolanaAddress(25);
  const initialSaveTime = baseTimeMs + 25 * 1000;

  // Inspecting 30 minutes later (< 1 hour) does NOT record a new snapshot
  const halfHourLater = initialSaveTime + 30 * 60 * 1000;
  const throttledRes = recordSnapshotForSavedToken(
    makeMockOverview({ address: targetAddr, priceUsd: 0.000025 }),
    halfHourLater,
    storage,
  );
  assert.equal(throttledRes.snapshotRecorded, false);
  assert.equal(throttledRes.savedRecord?.snapshots.length, 1);
  // Previous snapshot is still returned for the "Since your last visit" card
  assert.equal(throttledRes.previousSnapshot?.timestampMs, initialSaveTime);

  // Inspecting 35 times spaced 1 hour apart records 35 snapshots, capped at MAX_SNAPSHOTS_PER_TOKEN (30)
  for (let h = 1; h <= 35; h += 1) {
    const visitTime = initialSaveTime + h * SNAPSHOT_MIN_INTERVAL_MS;
    const hourlyRes = recordSnapshotForSavedToken(
      makeMockOverview({
        address: targetAddr,
        priceUsd: 0.00002 + h * 0.000001,
        holdersCount: 750_000 + h * 100,
      }),
      visitTime,
      storage,
    );
    assert.equal(hourlyRes.snapshotRecorded, true);
    assert.ok((hourlyRes.savedRecord?.snapshots.length ?? 0) <= MAX_SNAPSHOTS_PER_TOKEN);
  }

  const after35Hours = loadWatchlistState(storage);
  const targetRecord = after35Hours.tokens.find((t) => t.address === targetAddr)!;
  assert.equal(targetRecord.snapshots.length, MAX_SNAPSHOTS_PER_TOKEN);
  assert.equal(targetRecord.snapshots.length, 30);

  // Verify stored JSON contains only expected keys and never contains API keys or unexpected properties
  const rawStored = storage.getItem(WATCHLIST_STORAGE_KEY)!;
  assert.ok(rawStored.length > 0);
  const parsedStored = JSON.parse(rawStored) as { tokens: Array<Record<string, unknown>> };
  for (const tok of parsedStored.tokens) {
    assert.deepEqual(
      Object.keys(tok).sort(),
      ['address', 'lastScore', 'lastVerdict', 'name', 'savedAtMs', 'snapshots', 'symbol'],
    );
    const snaps = tok.snapshots as Array<Record<string, unknown>>;
    for (const snap of snaps) {
      assert.deepEqual(
        Object.keys(snap).sort(),
        [
          'combinedVolume24hUsd',
          'poolsCount',
          'priceUsd',
          'score',
          'timestampMs',
          'top10ShareExclLabeledPct',
          'topPoolLiquidityUsd',
          'totalHolders',
          'verdict',
        ],
      );
    }
  }

  // 3. Remove a single token and Clear all saved data
  const afterRemove = removeTokenFromWatchlist(targetAddr, storage);
  assert.equal(afterRemove.tokens.length, 19);
  assert.equal(
    afterRemove.tokens.some((t) => t.address === targetAddr),
    false,
  );

  const afterClear = clearAllWatchlistData(storage);
  assert.equal(afterClear.tokens.length, 0);
  assert.equal(storage.getItem(WATCHLIST_STORAGE_KEY), null);
});

test('computeSinceLastVisitComparison computes neutral lines with old and new values and UTC dates, shows "First snapshot saved." when no earlier snapshot exists, and returns last 5 snapshots', () => {
  const t1 = Date.parse('2026-12-08T10:00:00Z');
  const t2 = Date.parse('2026-12-08T12:30:00Z');

  const firstOverview = makeMockOverview({
    priceUsd: 0.00002,
    topPoolLiquidityUsd: 1_000_000,
    top10ConcentrationPct: 20.0,
    holdersCount: 100_000,
    verdict: 'Lower risk',
    score: 20,
    pools: [
      {
        poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
        volume24hUsd: 4_000_000,
        poolCreatedAt: '2024-01-01T00:00:00Z',
      },
      {
        poolAddress: 'Pool2222222222222222222222222222222222222222',
        volume24hUsd: 1_500_000,
        poolCreatedAt: '2025-05-01T00:00:00Z',
      },
    ],
  });

  const snap1 = buildSnapshotFromOverview(firstOverview, t1);
  assert.equal(snap1.combinedVolume24hUsd, 5_500_000);
  assert.equal(computeCombinedPoolsVolume24hUsd(firstOverview.pools), 5_500_000);

  // Case 1: No earlier snapshot -> shows "First snapshot saved."
  const firstVisitComp = computeSinceLastVisitComparison(null, [snap1], firstOverview, t1);
  assert.equal(firstVisitComp.hasEarlierSnapshot, false);
  assert.equal(firstVisitComp.firstSnapshotMessage, FIRST_SNAPSHOT_SAVED_TEXT);
  assert.equal(firstVisitComp.firstSnapshotMessage, 'First snapshot saved.');
  assert.equal(firstVisitComp.headlineSummary, 'First snapshot saved.');
  assert.equal(firstVisitComp.lines.length, 0);
  assert.equal(firstVisitComp.recentSnapshots.length, 1);

  // Case 1b: Earlier snapshot is less than 10 minutes old (< MIN_SNAPSHOT_COMPARISON_AGE_MS) -> shows "First snapshot saved."
  const tooYoungComp = computeSinceLastVisitComparison(
    snap1,
    [snap1],
    firstOverview,
    t1 + MIN_SNAPSHOT_COMPARISON_AGE_MS - 1_000,
  );
  assert.equal(tooYoungComp.hasEarlierSnapshot, false);
  assert.equal(tooYoungComp.firstSnapshotMessage, 'First snapshot saved.');
  assert.equal(tooYoungComp.headlineSummary, 'First snapshot saved.');

  // Case 2: Subsequent visit 2h 30m later with price +25%, liquidity -10%, top-10 share +3.50 pp,
  // holders +2,500 (+2.50%), verdict changed to Elevated risk, and 1 new pool created after t1
  const secondOverview = makeMockOverview({
    priceUsd: 0.000025, // +25.00%
    topPoolLiquidityUsd: 900_000, // -10.00%
    top10ConcentrationPct: 23.5, // +3.50 pp
    holdersCount: 102_500, // +2,500 (+2.50%)
    verdict: 'Elevated risk',
    score: 45,
    pools: [
      {
        poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
        volume24hUsd: 4_000_000,
        poolCreatedAt: '2024-01-01T00:00:00Z',
      },
      {
        poolAddress: 'Pool2222222222222222222222222222222222222222',
        volume24hUsd: 1_500_000,
        poolCreatedAt: '2025-05-01T00:00:00Z',
      },
      {
        poolAddress: 'Pool3333333333333333333333333333333333333333',
        volume24hUsd: 500_000,
        poolCreatedAt: '2026-12-08T11:15:00Z', // created AFTER t1 (10:00 UTC)
      },
    ],
  });

  assert.equal(countPoolsCreatedAfterTimestamp(secondOverview.pools, t1), 1);

  // Provide 7 historical snapshots to verify last 5 snapshots table cap
  const sevenSnapshots = Array.from({ length: 7 }, (_, idx) =>
    buildSnapshotFromOverview(firstOverview, t1 - (6 - idx) * 3_600_000),
  );

  const comp = computeSinceLastVisitComparison(snap1, sevenSnapshots, secondOverview, t2);
  assert.equal(comp.hasEarlierSnapshot, true);
  assert.equal(comp.firstSnapshotMessage, null);
  assert.equal(comp.lines.length, 7);
  assert.equal(comp.recentSnapshots.length, LAST_SNAPSHOTS_TABLE_LIMIT);
  assert.equal(comp.recentSnapshots.length, 5);
  assert.equal(
    comp.comparedWithHeader,
    'Compared with 8 Dec 10:00 UTC → 8 Dec 12:30 UTC (2h 30m elapsed)',
  );
  assert.equal(
    comp.headlineSummary,
    'Price +25.0% · Holders +2,500 · Verdict: Lower risk → Elevated risk',
  );
  // Most recent snapshot is first in the table
  assert.ok(comp.recentSnapshots[0].timestampMs > comp.recentSnapshots[1].timestampMs);

  const byId = Object.fromEntries(comp.lines.map((l) => [l.id, l]));

  assert.equal(
    byId.time_elapsed.summaryLine,
    'Time elapsed: 8 Dec 10:00 UTC → 8 Dec 12:30 UTC (2h 30m)',
  );
  assert.equal(
    byId.price_change.summaryLine,
    'Price: $0.00002 → $0.000025 (+25.00%)',
  );
  assert.equal(
    byId.liquidity_change.summaryLine,
    'Top-pool liquidity: $1.00M → $900.0K (-10.00%)',
  );
  assert.equal(
    byId.top10_share_change.summaryLine,
    'Top-10 holder share (excl. labeled pool/exchange): 20.00% → 23.50% (+3.50 pp)',
  );
  assert.equal(
    byId.holders_change.summaryLine,
    'Holders: 100,000 → 102,500 (+2,500 holders (+2.50%))',
  );
  assert.equal(
    byId.verdict_change.summaryLine,
    'Verdict: Lower risk (20/100) → Elevated risk (45/100)',
  );
  assert.equal(
    byId.new_pools_after_snapshot.summaryLine,
    'Pools: 2 returned pools → 3 returned pools (1 new pool created after 8 Dec 10:00 UTC)',
  );
  assert.equal(comp.changedLines.length, 6);
  assert.equal(comp.unchangedLine, null);

  // Case 3: Unchanged visit 30 minutes later -> verify unchangedLine and never "score 0"
  const unchangedOverview = makeMockOverview({
    priceUsd: 0.00002,
    topPoolLiquidityUsd: 1_000_000,
    top10ConcentrationPct: 20.0,
    holdersCount: 100_000,
    verdict: 'Lower risk',
    score: 13,
    pools: firstOverview.pools.map((p) => ({
      poolAddress: p.poolAddress,
      volume24hUsd: p.volume24hUsd,
      poolCreatedAt: p.poolCreatedAt,
    })),
  });
  const snap13 = buildSnapshotFromOverview(unchangedOverview, t1);
  const unchangedComp = computeSinceLastVisitComparison(
    snap13,
    [snap13],
    unchangedOverview,
    t1 + 30 * 60 * 1000,
  );
  assert.equal(unchangedComp.hasEarlierSnapshot, true);
  assert.equal(unchangedComp.changedLines.length, 0);
  assert.equal(
    unchangedComp.unchangedLine,
    'Unchanged: price, liquidity, top-10 share, holders, verdict, pools',
  );
  assert.equal(
    unchangedComp.verdictLine?.summaryLine,
    'Verdict: Lower risk (13/100) → Lower risk (13/100)',
  );
  assert.equal(unchangedComp.verdictLine?.summaryLine.includes('score 0'), false);
  assert.equal(
    unchangedComp.headlineSummary,
    'Price unchanged · Holders unchanged · Verdict unchanged',
  );

  // Verify formatVerdictRaisedOneLine extracts primary trigger cleanly
  assert.equal(
    formatVerdictRaisedOneLine(
      'Verdict raised to Elevated risk because: Top pool liquidity ($18.5K), Oldest pool age (2.1 days).',
    ),
    'Verdict raised because: Top pool liquidity ($18.5K)',
  );
  assert.equal(
    formatVerdictRaisedOneLine(
      'Score was 13/100, which alone would be Lower risk, but the verdict was raised to High risk because Autopsy detected a pump-and-crash pattern (+5333.4% max rise within a rolling 24h window).',
    ),
    'Verdict raised because: Autopsy detected a pump-and-crash pattern (+5333.4% max rise within a rolling 24h window)',
  );
  assert.equal(formatVerdictRaisedOneLine(null), null);

  // Verify SAVED_TOKENS_BROWSER_NOTE and neutral wording
  assert.equal(
    SAVED_TOKENS_BROWSER_NOTE,
    'Saved only in this browser. Nothing is sent to our server.',
  );
  const allText = [
    LOCAL_STORAGE_PRIVACY_NOTE,
    SAVED_TOKENS_BROWSER_NOTE,
    HOW_TO_READ_MEMORY_SENTENCE,
    ...comp.lines.map((l) => `${l.label} ${l.summaryLine}`),
  ].join(' ');
  assert.equal(containsForbiddenAutopsyWords(allText), false);
});
