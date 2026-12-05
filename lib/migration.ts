import {
  buildTokenPoolsWithDexUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  MAX_DAILY_HISTORY_DAYS,
  OHLCV_HISTORY_CACHE_TTL_MS,
  readCoinGeckoApiKey,
  type CoinGeckoFetchOptions,
} from './coingecko.ts';
import {
  fetchPaginatedDailyPoolOhlcv,
  parseTokenPoolsOverview,
  type PoolOverviewItem,
} from './autopsy.ts';

export const MIGRATION_CACHE_TTL_MS = OHLCV_HISTORY_CACHE_TTL_MS; // 5 minutes
export const MAX_MIGRATION_POOLS = 6;
export const MAX_CONCURRENT_OHLCV_REQUESTS = 3;
export const MIN_LEADER_CHANGE_VOLUME_USD = 1_000;
export const LEADER_REVERT_WINDOW_DAYS = 3;
export const SUSTAINED_LEADER_CONSECUTIVE_DAYS = 5;
export const DEFAULT_VISIBLE_MIGRATION_EVENTS = 12;
export const MIN_SIGNIFICANT_POOL_PEAK_VOLUME_USD = 5_000;
export const MIN_NEW_POOL_KEY_MOMENT_SHARE_PCT = 5;
export const MAX_KEY_MOMENTS = 5;

export interface MigrationDailyPoint {
  date: string; // YYYY-MM-DD
  timestamp: number;
  volumeUsd: number;
}

export interface MigrationPoolSeries {
  poolAddress: string;
  poolName: string;
  dexId: string;
  dexName: string;
  createdAt: string | null;
  createdDate: string | null; // YYYY-MM-DD
  dataFromDate?: string | null; // YYYY-MM-DD of earliest returned candle
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  status: 'ok' | 'unavailable';
  error?: string;
  dailySeries: MigrationDailyPoint[];
}

export interface MigrationDayPoolEntry {
  poolAddress: string;
  hasData: boolean;
  volumeUsd: number | null;
  sharePct: number | null; // 0..100 when allPoolsHaveData is true, null when unknown/incomplete
}

export interface MigrationDayBreakdown {
  date: string; // YYYY-MM-DD
  timestamp: number;
  allPoolsHaveData: boolean;
  totalVolumeUsd: number;
  leaderPoolAddress: string | null;
  leaderPoolName: string | null;
  leaderDexName: string | null;
  pools: MigrationDayPoolEntry[];
}

export type MigrationEventType = 'new_pool' | 'leader_change' | 'volume_dried_up';

export interface MigrationEvent {
  id: string;
  type: MigrationEventType;
  date: string; // YYYY-MM-DD
  timestamp: number;
  poolAddress: string;
  poolName: string;
  dexName: string;
  fromPoolAddress?: string;
  fromPoolName?: string;
  fromDexName?: string;
  shareBefore7dPct?: number;
  shareAfter7dPct?: number;
  volumeShareChangePct?: number;
  description: string;
}

export interface MigrationMapPayload {
  address: string;
  pools: MigrationPoolSeries[];
  days: MigrationDayBreakdown[];
  events: MigrationEvent[];
  keyMoments: MigrationEvent[];
  hasSustainedLeaderChange: boolean;
  earliestDate: string | null;
  latestDate: string | null;
  completeCoverageStartDate: string | null;
  fetchedAt: string;
}

export type MigrationMapOutcome =
  | {
      ok: true;
      status: 200;
      data: MigrationMapPayload;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

function toUtcDateString(isoOrEpochSec: string | number | null): string | null {
  if (isoOrEpochSec === null) return null;
  const ms =
    typeof isoOrEpochSec === 'number'
      ? isoOrEpochSec * 1000
      : Date.parse(isoOrEpochSec);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

const MIGRATION_MONTHS_UTC = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatMigrationHumanDate(dateStr: string): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dateStr;
  const d = new Date(ms);
  const day = d.getUTCDate();
  const month = MIGRATION_MONTHS_UTC[d.getUTCMonth()] ?? 'Jan';
  const year = d.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

function dateStringToEpochSec(dateStr: string): number {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

export function selectTopPoolsByVolume(
  pools: PoolOverviewItem[],
  maxPools: number = MAX_MIGRATION_POOLS,
): PoolOverviewItem[] {
  return [...pools]
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, maxPools);
}

export function getVisibleMigrationEvents(
  events: MigrationEvent[],
  showAll: boolean,
  defaultLimit: number = DEFAULT_VISIBLE_MIGRATION_EVENTS,
): MigrationEvent[] {
  if (showAll || events.length <= defaultLimit) {
    return events;
  }
  return events.slice(-defaultLimit);
}

function buildContinuousDateRange(
  earliestDateStr: string,
  latestDateStr: string,
  maxDays: number = MAX_DAILY_HISTORY_DAYS + 5,
): string[] {
  const startSec = dateStringToEpochSec(earliestDateStr);
  const endSec = dateStringToEpochSec(latestDateStr);
  if (startSec <= 0 || endSec < startSec) return [];

  const dates: string[] = [];
  let currentSec = startSec;
  let guard = 0;
  while (currentSec <= endSec && guard <= maxDays) {
    dates.push(new Date(currentSec * 1000).toISOString().slice(0, 10));
    currentSec += 86_400;
    guard += 1;
  }
  return dates;
}

export function computeMigrationAnalytics(
  address: string,
  rawPools: MigrationPoolSeries[],
  now: Date = new Date(),
): MigrationMapPayload {
  // Normalize each pool's dailySeries and determine its earliest returned candle date (dataFromDate)
  const poolVolumeByDate = new Map<string, Map<string, number>>();
  const earliestCandleDateByPool = new Map<string, string | null>();
  let globalEarliestDate: string | null = null;
  let globalLatestDate: string | null = null;

  const pools: MigrationPoolSeries[] = rawPools.map((pool) => {
    const mapForPool = new Map<string, number>();
    let poolEarliest: string | null = null;
    for (const pt of pool.dailySeries) {
      const prev = mapForPool.get(pt.date) ?? 0;
      mapForPool.set(pt.date, prev + Math.max(0, pt.volumeUsd));
      if (!poolEarliest || pt.date < poolEarliest) {
        poolEarliest = pt.date;
      }
      if (!globalEarliestDate || pt.date < globalEarliestDate) {
        globalEarliestDate = pt.date;
      }
      if (!globalLatestDate || pt.date > globalLatestDate) {
        globalLatestDate = pt.date;
      }
    }
    poolVolumeByDate.set(pool.poolAddress, mapForPool);
    const dataFromDate =
      pool.status === 'ok' ? (pool.dataFromDate ?? poolEarliest) : null;
    earliestCandleDateByPool.set(pool.poolAddress, dataFromDate);

    return {
      ...pool,
      dataFromDate,
    };
  });

  const sortedDates =
    globalEarliestDate && globalLatestDate
      ? buildContinuousDateRange(globalEarliestDate, globalLatestDate)
      : [];

  // Tracked pools that returned OHLCV candles
  const trackedPoolsWithData = pools.filter(
    (p) => p.status === 'ok' && Boolean(earliestCandleDateByPool.get(p.poolAddress)),
  );

  // Earliest date on which EVERY tracked pool has data
  let completeCoverageStartDate: string | null = null;
  if (trackedPoolsWithData.length > 0) {
    for (const pool of trackedPoolsWithData) {
      const poolStart = earliestCandleDateByPool.get(pool.poolAddress);
      if (
        poolStart &&
        (!completeCoverageStartDate || poolStart > completeCoverageStartDate)
      ) {
        completeCoverageStartDate = poolStart;
      }
    }
  }

  // a) For each day:
  // - Before a pool's earliest returned candle -> "no data" (hasData: false, volumeUsd: null, sharePct: null)
  // - Missing days after a pool's earliest returned candle -> zero volume (hasData: true, volumeUsd: 0)
  // - Compute volume shares and leader ONLY for days where every tracked pool has data (allPoolsHaveData === true)
  const days: MigrationDayBreakdown[] = [];
  for (const date of sortedDates) {
    const timestamp = dateStringToEpochSec(date);
    const allPoolsHaveData =
      trackedPoolsWithData.length > 0 &&
      completeCoverageStartDate !== null &&
      date >= completeCoverageStartDate;

    let totalVolumeUsd = 0;
    const rawPoolEntries: {
      pool: MigrationPoolSeries;
      hasData: boolean;
      volumeUsd: number | null;
    }[] = [];

    for (const pool of pools) {
      const poolStart = earliestCandleDateByPool.get(pool.poolAddress);
      const hasData =
        pool.status === 'ok' && poolStart !== null && poolStart !== undefined && date >= poolStart;

      if (!hasData) {
        rawPoolEntries.push({
          pool,
          hasData: false,
          volumeUsd: null,
        });
      } else {
        // Missing days after the earliest candle are treated as zero volume
        const vol = poolVolumeByDate.get(pool.poolAddress)?.get(date) ?? 0;
        totalVolumeUsd += vol;
        rawPoolEntries.push({
          pool,
          hasData: true,
          volumeUsd: Number(vol.toFixed(2)),
        });
      }
    }

    let leaderPool: MigrationPoolSeries | null = null;
    if (allPoolsHaveData) {
      let maxVol = 0;
      for (const entry of rawPoolEntries) {
        if (entry.hasData && entry.volumeUsd !== null && entry.volumeUsd > maxVol) {
          maxVol = entry.volumeUsd;
          leaderPool = entry.pool;
        }
      }
    }

    const dayPools: MigrationDayPoolEntry[] = rawPoolEntries.map((entry) => ({
      poolAddress: entry.pool.poolAddress,
      hasData: entry.hasData,
      volumeUsd: entry.volumeUsd,
      sharePct:
        allPoolsHaveData && entry.hasData && entry.volumeUsd !== null
          ? totalVolumeUsd > 0
            ? Number(((entry.volumeUsd / totalVolumeUsd) * 100).toFixed(2))
            : 0
          : null,
    }));

    days.push({
      date,
      timestamp,
      allPoolsHaveData,
      totalVolumeUsd: Number(totalVolumeUsd.toFixed(2)),
      leaderPoolAddress: allPoolsHaveData ? (leaderPool?.poolAddress ?? null) : null,
      leaderPoolName: allPoolsHaveData ? (leaderPool?.poolName ?? null) : null,
      leaderDexName: allPoolsHaveData ? (leaderPool?.dexName ?? null) : null,
      pools: dayPools,
    });
  }

  // Only days where every tracked pool has data are eligible for volume shares, leadership changes, and events
  const completeDays = days.filter((d) => d.allPoolsHaveData);
  const completeDatesSet = new Set(completeDays.map((d) => d.date));

  // Compute each pool's peak daily volume across complete-coverage days (and overall known days)
  const peakDailyVolumeByPool = new Map<string, number>();
  for (const pool of pools) {
    let peakDailyVol = 0;
    for (const day of completeDays) {
      const entry = day.pools.find((p) => p.poolAddress === pool.poolAddress);
      if (entry?.hasData && entry.volumeUsd !== null && entry.volumeUsd > peakDailyVol) {
        peakDailyVol = entry.volumeUsd;
      }
    }
    peakDailyVolumeByPool.set(pool.poolAddress, peakDailyVol);
  }

  // Compute 7-day average volume share before and after an event date across complete-coverage days.
  // For new pools, before = 0.
  function compute7dVolumeShareChange(
    poolAddress: string,
    date: string,
    isNewPool: boolean,
  ): {
    beforeAvgPct: number;
    afterAvgPct: number;
    deltaPct: number;
  } {
    if (completeDays.length === 0) {
      return { beforeAvgPct: 0, afterAvgPct: 0, deltaPct: 0 };
    }
    const dayIdx = completeDays.findIndex((d) => d.date === date);
    if (dayIdx === -1) {
      return { beforeAvgPct: 0, afterAvgPct: 0, deltaPct: 0 };
    }

    const afterSlice = completeDays.slice(dayIdx, dayIdx + 7);
    const afterAvg =
      afterSlice.length > 0
        ? afterSlice.reduce(
            (sum, d) =>
              sum +
              (d.pools.find((p) => p.poolAddress === poolAddress)?.sharePct ?? 0),
            0,
          ) / afterSlice.length
        : 0;

    let beforeAvg = 0;
    if (!isNewPool) {
      const beforeSlice = completeDays.slice(Math.max(0, dayIdx - 7), dayIdx);
      beforeAvg =
        beforeSlice.length > 0
          ? beforeSlice.reduce(
              (sum, d) =>
                sum +
                (d.pools.find((p) => p.poolAddress === poolAddress)?.sharePct ?? 0),
              0,
            ) / beforeSlice.length
          : 0;
    }

    const beforeAvgPct = Number(beforeAvg.toFixed(2));
    const afterAvgPct = Number(afterAvg.toFixed(2));
    const deltaPct = Number((afterAvg - beforeAvg).toFixed(2));
    return { beforeAvgPct, afterAvgPct, deltaPct };
  }

  const events: MigrationEvent[] = [];

  // c) "new pool" markers on each pool's creation date (only on days where every tracked pool has data)
  for (const pool of pools) {
    const createdDate =
      pool.createdDate ??
      (pool.dailySeries.length > 0 ? pool.dailySeries[0].date : null);
    if (!createdDate || !completeDatesSet.has(createdDate)) continue;

    const shareStats = compute7dVolumeShareChange(
      pool.poolAddress,
      createdDate,
      true,
    );
    const formattedDate = formatMigrationHumanDate(createdDate);

    events.push({
      id: `new_pool_${pool.poolAddress}_${createdDate}`,
      type: 'new_pool',
      date: createdDate,
      timestamp: dateStringToEpochSec(createdDate),
      poolAddress: pool.poolAddress,
      poolName: pool.poolName,
      dexName: pool.dexName,
      shareBefore7dPct: 0,
      shareAfter7dPct: shareStats.afterAvgPct,
      volumeShareChangePct: shareStats.deltaPct,
      description: `New pool ${pool.poolName} launched on ${pool.dexName} on ${formattedDate} (7-day average volume share ${shareStats.afterAvgPct.toFixed(1)}%, Δ share +${shareStats.deltaPct.toFixed(1)}%).`,
    });
  }

  // b) Sustained leadership change (only on days where every tracked pool has data):
  // For each complete-coverage day find the leading pool by volume (only days with total tracked volume >= $1,000).
  // A pool becomes the sustained leader when it has led for 5 consecutive days.
  // Report one event on the first day of that run whenever the sustained leader differs from the previous sustained leader.
  let sustainedLeader: {
    poolAddress: string;
    poolName: string;
    dexName: string;
  } | null = null;

  let currentRunLeader: {
    poolAddress: string;
    poolName: string;
    dexName: string;
  } | null = null;
  let currentRunStartIdx = -1;
  let currentRunDays = 0;

  for (let i = 0; i < completeDays.length; i += 1) {
    const day = completeDays[i];
    if (!day.leaderPoolAddress || day.totalVolumeUsd < MIN_LEADER_CHANGE_VOLUME_USD) {
      currentRunLeader = null;
      currentRunStartIdx = -1;
      currentRunDays = 0;
      continue;
    }

    const dayLeader = {
      poolAddress: day.leaderPoolAddress,
      poolName: day.leaderPoolName ?? 'Pool',
      dexName: day.leaderDexName ?? 'Solana DEX',
    };

    if (currentRunLeader && currentRunLeader.poolAddress === dayLeader.poolAddress) {
      currentRunDays += 1;
    } else {
      currentRunLeader = dayLeader;
      currentRunStartIdx = i;
      currentRunDays = 1;
    }

    if (currentRunDays === SUSTAINED_LEADER_CONSECUTIVE_DAYS) {
      if (!sustainedLeader) {
        sustainedLeader = currentRunLeader;
      } else if (sustainedLeader.poolAddress !== currentRunLeader.poolAddress) {
        const firstDay = completeDays[currentRunStartIdx];
        const shareStats = compute7dVolumeShareChange(
          currentRunLeader.poolAddress,
          firstDay.date,
          false,
        );
        const formattedDate = formatMigrationHumanDate(firstDay.date);
        const sign = shareStats.deltaPct >= 0 ? '+' : '';

        events.push({
          id: `leader_change_${firstDay.date}_${currentRunLeader.poolAddress}`,
          type: 'leader_change',
          date: firstDay.date,
          timestamp: firstDay.timestamp,
          poolAddress: currentRunLeader.poolAddress,
          poolName: currentRunLeader.poolName,
          dexName: currentRunLeader.dexName,
          fromPoolAddress: sustainedLeader.poolAddress,
          fromPoolName: sustainedLeader.poolName,
          fromDexName: sustainedLeader.dexName,
          shareBefore7dPct: shareStats.beforeAvgPct,
          shareAfter7dPct: shareStats.afterAvgPct,
          volumeShareChangePct: shareStats.deltaPct,
          description: `Volume leadership moved from ${sustainedLeader.poolName} on ${sustainedLeader.dexName} to ${currentRunLeader.poolName} on ${currentRunLeader.dexName} on ${formattedDate} (7-day average share ${shareStats.beforeAvgPct.toFixed(1)}% → ${shareStats.afterAvgPct.toFixed(1)}%, Δ share ${sign}${shareStats.deltaPct.toFixed(1)}%).`,
        });

        sustainedLeader = currentRunLeader;
      }
    }
  }

  // d) "volume dried up" markers when a pool's 7-day average volume falls below 10% of its own earlier peak
  // Evaluated only on days where every tracked pool has data; ignores pools whose peak daily volume never reached $5,000.
  for (const pool of trackedPoolsWithData) {
    if (completeDays.length < 7) continue;
    const peakDailyVol = peakDailyVolumeByPool.get(pool.poolAddress) ?? 0;
    if (peakDailyVol < MIN_SIGNIFICANT_POOL_PEAK_VOLUME_USD) continue;

    const firstActiveIdx = completeDays.findIndex((d) => {
      const entry = d.pools.find((p) => p.poolAddress === pool.poolAddress);
      return (entry?.volumeUsd ?? 0) > 0;
    });
    if (firstActiveIdx === -1) continue;

    const activeDays = completeDays.slice(firstActiveIdx);
    if (activeDays.length < 7) continue;

    const activeVols = activeDays.map((d) => {
      const entry = d.pools.find((p) => p.poolAddress === pool.poolAddress);
      return entry?.volumeUsd ?? 0;
    });
    let earlierPeak7dAvg = 0;
    let currentlyDriedUp = false;

    for (let i = 6; i < activeDays.length; i += 1) {
      let windowSum = 0;
      for (let k = i - 6; k <= i; k += 1) {
        windowSum += activeVols[k];
      }
      const avg7d = windowSum / 7;

      if (
        earlierPeak7dAvg > 0 &&
        avg7d < 0.1 * earlierPeak7dAvg &&
        !currentlyDriedUp
      ) {
        const eventDate = activeDays[i].date;
        const shareStats = compute7dVolumeShareChange(
          pool.poolAddress,
          eventDate,
          false,
        );
        const formattedDate = formatMigrationHumanDate(eventDate);
        const sign = shareStats.deltaPct >= 0 ? '+' : '';

        events.push({
          id: `volume_dried_up_${pool.poolAddress}_${eventDate}`,
          type: 'volume_dried_up',
          date: eventDate,
          timestamp: dateStringToEpochSec(eventDate),
          poolAddress: pool.poolAddress,
          poolName: pool.poolName,
          dexName: pool.dexName,
          shareBefore7dPct: shareStats.beforeAvgPct,
          shareAfter7dPct: shareStats.afterAvgPct,
          volumeShareChangePct: shareStats.deltaPct,
          description: `Volume dried up in ${pool.poolName} (${pool.dexName}) on ${formattedDate} (7-day average volume fell below 10% of its earlier peak; Δ share ${sign}${shareStats.deltaPct.toFixed(1)}%).`,
        });
        currentlyDriedUp = true;
      } else if (earlierPeak7dAvg > 0 && avg7d >= 0.25 * earlierPeak7dAvg) {
        // Reset flag if volume genuinely recovers above 25% of earlier peak
        currentlyDriedUp = false;
      }

      if (avg7d > earlierPeak7dAvg) {
        earlierPeak7dAvg = avg7d;
      }
    }
  }

  events.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));

  // Key moments:
  // - Up to 5 events in date order
  // - Always including every sustained leadership change
  // - Only count a new-pool event as a key moment if its peak daily volume >= $5,000 AND its 7-day average share after creation is at least 5%.
  const sustainedLeaderChangeEvents = events.filter(
    (ev) => ev.type === 'leader_change',
  );
  const qualifyingNewPoolEvents = events
    .filter(
      (ev) =>
        ev.type === 'new_pool' &&
        (peakDailyVolumeByPool.get(ev.poolAddress) ?? 0) >=
          MIN_SIGNIFICANT_POOL_PEAK_VOLUME_USD &&
        (ev.shareAfter7dPct ?? 0) >= MIN_NEW_POOL_KEY_MOMENT_SHARE_PCT,
    )
    .sort(
      (a, b) =>
        Math.abs(b.volumeShareChangePct ?? 0) -
          Math.abs(a.volumeShareChangePct ?? 0) ||
        b.timestamp - a.timestamp ||
        a.id.localeCompare(b.id),
    );

  const remainingSlots = Math.max(
    0,
    MAX_KEY_MOMENTS - sustainedLeaderChangeEvents.length,
  );
  const keyMoments = [
    ...sustainedLeaderChangeEvents.slice(0, MAX_KEY_MOMENTS),
    ...qualifyingNewPoolEvents.slice(0, remainingSlots),
  ].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));

  return {
    address,
    pools,
    days,
    events,
    keyMoments,
    hasSustainedLeaderChange: sustainedLeaderChangeEvents.length > 0,
    earliestDate: sortedDates[0] ?? null,
    latestDate: sortedDates[sortedDates.length - 1] ?? null,
    completeCoverageStartDate,
    fetchedAt: now.toISOString(),
  };
}

export async function fetchTokenMigrationMap(
  rawAddress: unknown,
  options: {
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
  } = {},
): Promise<MigrationMapOutcome> {
  if (!isValidSolanaAddress(rawAddress)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please enter a valid Solana token mint address (32–44 Base58 characters).',
    };
  }

  const address = rawAddress.trim();
  const apiKey = readCoinGeckoApiKey(options.env ?? process.env);
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'COINGECKO_API_KEY is not configured on the server. Add your CoinGecko Pro API key to the server environment and try again.',
    };
  }

  const migrationFetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: MIGRATION_CACHE_TTL_MS, // 5 minutes
    retryOn429: true,
    ...options.fetchOptions,
  };

  const now = options.now ?? new Date();
  const poolsUrl = buildTokenPoolsWithDexUrl(address, 1);
  const poolsRes = await fetchCoinGeckoEndpoint(poolsUrl, apiKey, migrationFetchOpts);

  if (!poolsRes.ok) {
    return {
      ok: false,
      status: poolsRes.status || 502,
      error:
        poolsRes.error ||
        'Could not load token pools from CoinGecko Solana on-chain API.',
    };
  }

  const allPools = parseTokenPoolsOverview(poolsRes.data, address);
  const topPools = selectTopPoolsByVolume(allPools, MAX_MIGRATION_POOLS);

  if (topPools.length === 0) {
    return {
      ok: true,
      status: 200,
      data: computeMigrationAnalytics(address, [], now),
    };
  }

  const targetAddrLower = address.toLowerCase();

  // Fetch daily OHLCV for up to 6 pools with backward pagination (before_timestamp) up to pool creation or 730 days,
  // max 3 requests at a time, cached 5 minutes
  const poolSeriesList = await mapWithConcurrency(
    topPools,
    MAX_CONCURRENT_OHLCV_REQUESTS,
    async (pool): Promise<MigrationPoolSeries> => {
      const isQuoteToken = Boolean(
        pool.quoteTokenAddress &&
          pool.quoteTokenAddress.toLowerCase() === targetAddrLower,
      );

      const historyOutcome = await fetchPaginatedDailyPoolOhlcv(
        pool.poolAddress,
        apiKey,
        {
          token: isQuoteToken ? address : undefined,
          poolCreatedAt: pool.poolCreatedAt,
          now,
          fetchOptions: migrationFetchOpts,
        },
      );

      if (!historyOutcome.ok) {
        return {
          poolAddress: pool.poolAddress,
          poolName: pool.poolName,
          dexId: pool.dexId,
          dexName: pool.dexName,
          createdAt: pool.poolCreatedAt,
          createdDate: toUtcDateString(pool.poolCreatedAt),
          dataFromDate: null,
          liquidityUsd: pool.liquidityUsd,
          volume24hUsd: pool.volume24hUsd,
          status: 'unavailable',
          error: historyOutcome.error,
          dailySeries: [],
        };
      }

      // Deduplicate by calendar day (YYYY-MM-DD) in case multiple daily timestamps exist
      const dailyByDate = new Map<string, MigrationDailyPoint>();
      for (const candle of historyOutcome.data.candles) {
        const dateStr = candle.isoDate.slice(0, 10);
        const existing = dailyByDate.get(dateStr);
        if (existing) {
          existing.volumeUsd = Number(
            (existing.volumeUsd + candle.volumeUsd).toFixed(2),
          );
        } else {
          dailyByDate.set(dateStr, {
            date: dateStr,
            timestamp: dateStringToEpochSec(dateStr),
            volumeUsd: Number(candle.volumeUsd.toFixed(2)),
          });
        }
      }

      const dailySeries = Array.from(dailyByDate.values()).sort(
        (a, b) => a.timestamp - b.timestamp,
      );

      return {
        poolAddress: pool.poolAddress,
        poolName: pool.poolName,
        dexId: pool.dexId,
        dexName: pool.dexName,
        createdAt: pool.poolCreatedAt,
        createdDate: toUtcDateString(pool.poolCreatedAt),
        dataFromDate: dailySeries[0]?.date ?? null,
        liquidityUsd: pool.liquidityUsd,
        volume24hUsd: pool.volume24hUsd,
        status: 'ok',
        dailySeries,
      };
    },
  );

  const payload = computeMigrationAnalytics(address, poolSeriesList, now);
  return {
    ok: true,
    status: 200,
    data: payload,
  };
}
