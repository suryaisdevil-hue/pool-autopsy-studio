import type { TokenOverviewPayload } from './autopsy.ts';
import {
  formatRulePriceUsd,
  formatUsdCompact,
  type RiskAnalysisPayload,
} from './scoring.ts';

export type QuickVerdictLevel = RiskAnalysisPayload['verdict'];

type TokenPoolItem = TokenOverviewPayload['pools'][number];

function isValidQuickVerdictLevel(value: unknown): value is QuickVerdictLevel {
  return value === 'Lower risk' || value === 'Elevated risk' || value === 'High risk';
}

export const WATCHLIST_STORAGE_KEY = 'pool_autopsy_studio_watchlist_v1';

export const MAX_SAVED_TOKENS = 20;
export const MAX_SNAPSHOTS_PER_TOKEN = 30;
export const SNAPSHOT_MIN_INTERVAL_MS = 3_600_000; // 1 hour (3,600,000 ms)
export const MIN_SNAPSHOT_COMPARISON_AGE_MS = 600_000; // 10 minutes (600,000 ms)
export const LAST_SNAPSHOTS_TABLE_LIMIT = 5;

export const STORAGE_UNAVAILABLE_TEXT = 'Saving is unavailable in this browser';

export const LOCAL_STORAGE_PRIVACY_NOTE =
  'Saved only in this browser. Nothing is sent to our server.';

export const SAVED_TOKENS_BROWSER_NOTE = LOCAL_STORAGE_PRIVACY_NOTE;

export const FIRST_SNAPSHOT_SAVED_TEXT = 'First snapshot saved.';

export const HOW_TO_READ_MEMORY_SENTENCE =
  'Save up to 20 tokens in your browser Watchlist to record hourly snapshots (up to 30 per token, stored only in this browser) and compare price, top-pool liquidity, top-10 holder share, holder count, verdict, and newly created pools in the "Since your last visit" card.';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TokenSnapshot {
  timestampMs: number;
  priceUsd: number | null;
  topPoolLiquidityUsd: number | null;
  combinedVolume24hUsd: number;
  top10ShareExclLabeledPct: number | null;
  totalHolders: number | null;
  poolsCount: number;
  verdict: QuickVerdictLevel;
  score: number;
}

export interface SavedTokenRecord {
  address: string;
  name: string;
  symbol: string;
  savedAtMs: number;
  lastVerdict: QuickVerdictLevel;
  lastScore: number;
  snapshots: TokenSnapshot[];
}

export interface WatchlistState {
  storageAvailable: boolean;
  unavailableMessage: string | null;
  tokens: SavedTokenRecord[];
}

export interface SnapshotDiffLine {
  id:
    | 'time_elapsed'
    | 'price_change'
    | 'liquidity_change'
    | 'top10_share_change'
    | 'holders_change'
    | 'verdict_change'
    | 'new_pools_after_snapshot';
  label: string;
  oldValueText: string;
  newValueText: string;
  oldDateText: string;
  newDateText: string;
  changeText: string;
  summaryLine: string;
  changed: boolean;
}

export interface SinceLastVisitComparison {
  hasEarlierSnapshot: boolean;
  firstSnapshotMessage: string | null;
  headlineSummary: string;
  comparedWithHeader: string | null;
  previousSnapshot: TokenSnapshot | null;
  currentSnapshot: TokenSnapshot;
  lines: SnapshotDiffLine[];
  changedLines: SnapshotDiffLine[];
  unchangedMetrics: string[];
  unchangedLine: string | null;
  verdictLine: SnapshotDiffLine | null;
  recentSnapshots: TokenSnapshot[];
}

const MONTH_NAMES_SHORT = [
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
];

export function formatSnapshotUtcTimestamp(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'Unknown date';
  }
  const d = new Date(timestampMs);
  const day = d.getUTCDate();
  const month = MONTH_NAMES_SHORT[d.getUTCMonth()] ?? 'Jan';
  const year = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year} ${hh}:${mm} UTC`;
}

export function formatSnapshotShortUtc(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'Unknown date';
  }
  const d = new Date(timestampMs);
  const day = d.getUTCDate();
  const month = MONTH_NAMES_SHORT[d.getUTCMonth()] ?? 'Jan';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${hh}:${mm} UTC`;
}

export function formatSavedDateShortUtc(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'Unknown date';
  }
  const d = new Date(timestampMs);
  const day = d.getUTCDate();
  const month = MONTH_NAMES_SHORT[d.getUTCMonth()] ?? 'Jan';
  const year = d.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

export function formatShortTokenAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 10) return trimmed;
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function formatElapsedDurationNeutral(elapsedMs: number): string {
  const clamped = Math.max(0, Math.floor(elapsedMs));
  const totalMinutes = Math.floor(clamped / 60_000);
  if (totalMinutes < 1) {
    const seconds = Math.max(1, Math.floor(clamped / 1000));
    return `${seconds}s`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (totalHours === 0) {
      return `${remMinutes}m`;
    }
    return remMinutes > 0 ? `${totalHours}h ${remMinutes}m` : `${totalHours}h`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

function getBrowserLocalStorage(customStorage?: StorageLike | null): StorageLike | null {
  if (customStorage !== undefined) {
    return customStorage;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function isLocalStorageAvailable(customStorage?: StorageLike | null): boolean {
  const storage = getBrowserLocalStorage(customStorage);
  if (!storage) return false;
  const probeKey = '__pool_autopsy_storage_probe__';
  try {
    storage.setItem(probeKey, '1');
    const val = storage.getItem(probeKey);
    storage.removeItem(probeKey);
    return val === '1';
  } catch {
    return false;
  }
}

function sanitizeFiniteNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function sanitizeNonNegativeNumber(value: unknown, fallback: number = 0): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return fallback;
}

function sanitizeSnapshot(raw: unknown): TokenSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const timestampMs = sanitizeFiniteNumberOrNull(rec.timestampMs);
  if (timestampMs === null || timestampMs <= 0) return null;

  const verdict: QuickVerdictLevel = isValidQuickVerdictLevel(rec.verdict)
    ? rec.verdict
    : 'Elevated risk';
  const score = Math.max(0, Math.min(100, Math.round(sanitizeNonNegativeNumber(rec.score, 50))));

  return {
    timestampMs: Math.round(timestampMs),
    priceUsd: sanitizeFiniteNumberOrNull(rec.priceUsd),
    topPoolLiquidityUsd: sanitizeFiniteNumberOrNull(rec.topPoolLiquidityUsd),
    combinedVolume24hUsd: Number(sanitizeNonNegativeNumber(rec.combinedVolume24hUsd, 0).toFixed(2)),
    top10ShareExclLabeledPct: sanitizeFiniteNumberOrNull(rec.top10ShareExclLabeledPct),
    totalHolders:
      rec.totalHolders !== null && rec.totalHolders !== undefined
        ? Math.round(sanitizeNonNegativeNumber(rec.totalHolders, 0))
        : null,
    poolsCount: Math.round(sanitizeNonNegativeNumber(rec.poolsCount, 0)),
    verdict,
    score,
  };
}

function sanitizeSavedTokenRecord(raw: unknown): SavedTokenRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const address = typeof rec.address === 'string' ? rec.address.trim() : '';
  if (!address || address.length < 32 || address.length > 44) return null;

  const name =
    typeof rec.name === 'string' && rec.name.trim().length > 0
      ? rec.name.trim().slice(0, 80)
      : 'Unknown Token';
  const symbol =
    typeof rec.symbol === 'string' && rec.symbol.trim().length > 0
      ? rec.symbol.trim().slice(0, 24)
      : 'TOKEN';
  const savedAtMs = sanitizeFiniteNumberOrNull(rec.savedAtMs);
  if (savedAtMs === null || savedAtMs <= 0) return null;

  const lastVerdict: QuickVerdictLevel = isValidQuickVerdictLevel(rec.lastVerdict)
    ? rec.lastVerdict
    : 'Elevated risk';
  const lastScore = Math.max(
    0,
    Math.min(100, Math.round(sanitizeNonNegativeNumber(rec.lastScore, 50))),
  );

  const rawSnapshots = Array.isArray(rec.snapshots) ? rec.snapshots : [];
  const snapshots = rawSnapshots
    .map(sanitizeSnapshot)
    .filter((s): s is TokenSnapshot => s !== null)
    .sort((a, b) => a.timestampMs - b.timestampMs)
    .slice(-MAX_SNAPSHOTS_PER_TOKEN);

  return {
    address,
    name,
    symbol,
    savedAtMs: Math.round(savedAtMs),
    lastVerdict,
    lastScore,
    snapshots,
  };
}

export function loadWatchlistState(customStorage?: StorageLike | null): WatchlistState {
  const storage = getBrowserLocalStorage(customStorage);
  if (!storage || !isLocalStorageAvailable(storage)) {
    return {
      storageAvailable: false,
      unavailableMessage: STORAGE_UNAVAILABLE_TEXT,
      tokens: [],
    };
  }

  try {
    const rawJson = storage.getItem(WATCHLIST_STORAGE_KEY);
    if (!rawJson || !rawJson.trim()) {
      return {
        storageAvailable: true,
        unavailableMessage: null,
        tokens: [],
      };
    }

    const parsed = JSON.parse(rawJson) as unknown;
    const rawTokens =
      Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).tokens)
          ? ((parsed as Record<string, unknown>).tokens as unknown[])
          : [];

    const seen = new Set<string>();
    const tokens: SavedTokenRecord[] = [];
    for (const item of rawTokens) {
      const sanitized = sanitizeSavedTokenRecord(item);
      if (sanitized && !seen.has(sanitized.address)) {
        seen.add(sanitized.address);
        tokens.push(sanitized);
      }
      if (tokens.length >= MAX_SAVED_TOKENS) break;
    }

    return {
      storageAvailable: true,
      unavailableMessage: null,
      tokens,
    };
  } catch {
    return {
      storageAvailable: true,
      unavailableMessage: null,
      tokens: [],
    };
  }
}

function persistWatchlistTokens(
  tokens: SavedTokenRecord[],
  customStorage?: StorageLike | null,
): WatchlistState {
  const storage = getBrowserLocalStorage(customStorage);
  if (!storage) {
    return {
      storageAvailable: false,
      unavailableMessage: STORAGE_UNAVAILABLE_TEXT,
      tokens: [],
    };
  }

  const boundedTokens = tokens.slice(0, MAX_SAVED_TOKENS).map((t) => ({
    address: t.address,
    name: t.name,
    symbol: t.symbol,
    savedAtMs: t.savedAtMs,
    lastVerdict: t.lastVerdict,
    lastScore: t.lastScore,
    snapshots: t.snapshots
      .slice()
      .sort((a, b) => a.timestampMs - b.timestampMs)
      .slice(-MAX_SNAPSHOTS_PER_TOKEN),
  }));

  try {
    storage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify({ tokens: boundedTokens }));
    return {
      storageAvailable: true,
      unavailableMessage: null,
      tokens: boundedTokens,
    };
  } catch {
    return {
      storageAvailable: false,
      unavailableMessage: STORAGE_UNAVAILABLE_TEXT,
      tokens: [],
    };
  }
}

export function computeCombinedPoolsVolume24hUsd(pools: TokenPoolItem[]): number {
  let sum = 0;
  for (const pool of pools) {
    if (
      typeof pool.volume24hUsd === 'number' &&
      Number.isFinite(pool.volume24hUsd) &&
      pool.volume24hUsd > 0
    ) {
      sum += pool.volume24hUsd;
    }
  }
  return Number(sum.toFixed(2));
}

export function buildSnapshotFromOverview(
  overview: TokenOverviewPayload,
  nowMs: number = Date.now(),
): TokenSnapshot {
  const qv = overview.quickVerdict;
  const priceUsd =
    typeof qv.token.priceUsd === 'number' && Number.isFinite(qv.token.priceUsd)
      ? qv.token.priceUsd
      : typeof overview.tokenInfo.priceUsd === 'number' && Number.isFinite(overview.tokenInfo.priceUsd)
        ? overview.tokenInfo.priceUsd
        : null;

  const topPoolLiquidityUsd =
    typeof qv.token.liquidityUsd === 'number' && Number.isFinite(qv.token.liquidityUsd)
      ? qv.token.liquidityUsd
      : overview.pools[0] &&
          typeof overview.pools[0].liquidityUsd === 'number' &&
          Number.isFinite(overview.pools[0].liquidityUsd)
        ? overview.pools[0].liquidityUsd
        : null;

  const combinedVolume24hUsd = computeCombinedPoolsVolume24hUsd(overview.pools);

  // qv.token.top10ConcentrationPct is computed in lib/scoring.ts excluding labeled pool/exchange accounts
  const top10ShareExclLabeledPct =
    typeof qv.token.top10ConcentrationPct === 'number' &&
    Number.isFinite(qv.token.top10ConcentrationPct)
      ? Number(qv.token.top10ConcentrationPct.toFixed(2))
      : null;

  const totalHolders =
    typeof overview.tokenInfo.holdersCount === 'number' &&
    Number.isFinite(overview.tokenInfo.holdersCount) &&
    overview.tokenInfo.holdersCount >= 0
      ? Math.round(overview.tokenInfo.holdersCount)
      : null;

  return {
    timestampMs: Math.round(nowMs),
    priceUsd,
    topPoolLiquidityUsd,
    combinedVolume24hUsd,
    top10ShareExclLabeledPct,
    totalHolders,
    poolsCount: Array.isArray(overview.pools) ? overview.pools.length : 0,
    verdict: qv.verdict,
    score: Math.round(qv.score),
  };
}

export interface SaveOrInspectTokenResult {
  state: WatchlistState;
  savedRecord: SavedTokenRecord | null;
  previousSnapshot: TokenSnapshot | null;
  snapshotRecorded: boolean;
}

export function saveTokenToWatchlist(
  overview: TokenOverviewPayload,
  nowMs: number = Date.now(),
  customStorage?: StorageLike | null,
): SaveOrInspectTokenResult {
  const current = loadWatchlistState(customStorage);
  if (!current.storageAvailable) {
    return {
      state: current,
      savedRecord: null,
      previousSnapshot: null,
      snapshotRecorded: false,
    };
  }

  const address = overview.address.trim();
  const name = overview.tokenInfo.name || overview.quickVerdict.token.name || 'Unknown Token';
  const symbol = overview.tokenInfo.symbol || overview.quickVerdict.token.symbol || 'TOKEN';
  const currentSnap = buildSnapshotFromOverview(overview, nowMs);

  const existingIndex = current.tokens.findIndex((t) => t.address === address);
  if (existingIndex >= 0) {
    return recordSnapshotForSavedToken(overview, nowMs, customStorage);
  }

  const newRecord: SavedTokenRecord = {
    address,
    name,
    symbol,
    savedAtMs: Math.round(nowMs),
    lastVerdict: overview.quickVerdict.verdict,
    lastScore: Math.round(overview.quickVerdict.score),
    snapshots: [currentSnap],
  };

  // Prepend new token and cap at MAX_SAVED_TOKENS (20)
  const nextTokens = [newRecord, ...current.tokens].slice(0, MAX_SAVED_TOKENS);
  const nextState = persistWatchlistTokens(nextTokens, customStorage);
  const savedRecord = nextState.tokens.find((t) => t.address === address) ?? null;

  return {
    state: nextState,
    savedRecord,
    previousSnapshot: null,
    snapshotRecorded: savedRecord !== null,
  };
}

export function recordSnapshotForSavedToken(
  overview: TokenOverviewPayload,
  nowMs: number = Date.now(),
  customStorage?: StorageLike | null,
): SaveOrInspectTokenResult {
  const current = loadWatchlistState(customStorage);
  if (!current.storageAvailable) {
    return {
      state: current,
      savedRecord: null,
      previousSnapshot: null,
      snapshotRecorded: false,
    };
  }

  const address = overview.address.trim();
  const existingIndex = current.tokens.findIndex((t) => t.address === address);
  if (existingIndex < 0) {
    return {
      state: current,
      savedRecord: null,
      previousSnapshot: null,
      snapshotRecorded: false,
    };
  }

  const existingRecord = current.tokens[existingIndex];
  const existingSnapshots = existingRecord.snapshots
    .slice()
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const latestExisting =
    existingSnapshots.length > 0 ? existingSnapshots[existingSnapshots.length - 1] : null;

  const shouldRecordSnapshot =
    latestExisting === null ||
    nowMs - latestExisting.timestampMs >= SNAPSHOT_MIN_INTERVAL_MS;

  const currentSnap = buildSnapshotFromOverview(overview, nowMs);
  const nextSnapshots = shouldRecordSnapshot
    ? [...existingSnapshots, currentSnap].slice(-MAX_SNAPSHOTS_PER_TOKEN)
    : existingSnapshots;

  // Pick the most recent snapshot that is at least 10 minutes old for comparison
  let comparisonBaseline: TokenSnapshot | null = latestExisting;
  for (let i = existingSnapshots.length - 1; i >= 0; i -= 1) {
    if (nowMs - existingSnapshots[i].timestampMs >= MIN_SNAPSHOT_COMPARISON_AGE_MS) {
      comparisonBaseline = existingSnapshots[i];
      break;
    }
  }

  const updatedRecord: SavedTokenRecord = {
    ...existingRecord,
    name: overview.tokenInfo.name || existingRecord.name,
    symbol: overview.tokenInfo.symbol || existingRecord.symbol,
    lastVerdict: overview.quickVerdict.verdict,
    lastScore: Math.round(overview.quickVerdict.score),
    snapshots: nextSnapshots,
  };

  const nextTokens = current.tokens.slice();
  nextTokens[existingIndex] = updatedRecord;
  const nextState = persistWatchlistTokens(nextTokens, customStorage);
  const savedRecord = nextState.tokens.find((t) => t.address === address) ?? null;

  return {
    state: nextState,
    savedRecord,
    previousSnapshot: comparisonBaseline,
    snapshotRecorded: shouldRecordSnapshot,
  };
}

export function removeTokenFromWatchlist(
  address: string,
  customStorage?: StorageLike | null,
): WatchlistState {
  const current = loadWatchlistState(customStorage);
  if (!current.storageAvailable) {
    return current;
  }
  const trimmed = address.trim();
  const nextTokens = current.tokens.filter((t) => t.address !== trimmed);
  return persistWatchlistTokens(nextTokens, customStorage);
}

export function clearAllWatchlistData(customStorage?: StorageLike | null): WatchlistState {
  const storage = getBrowserLocalStorage(customStorage);
  if (!storage || !isLocalStorageAvailable(storage)) {
    return {
      storageAvailable: false,
      unavailableMessage: STORAGE_UNAVAILABLE_TEXT,
      tokens: [],
    };
  }
  try {
    storage.removeItem(WATCHLIST_STORAGE_KEY);
    return {
      storageAvailable: true,
      unavailableMessage: null,
      tokens: [],
    };
  } catch {
    return {
      storageAvailable: false,
      unavailableMessage: STORAGE_UNAVAILABLE_TEXT,
      tokens: [],
    };
  }
}

export function countPoolsCreatedAfterTimestamp(
  pools: TokenPoolItem[],
  timestampMs: number,
): number {
  if (!Array.isArray(pools) || !Number.isFinite(timestampMs)) return 0;
  let count = 0;
  for (const pool of pools) {
    if (typeof pool.poolCreatedAt === 'string' && pool.poolCreatedAt.trim().length > 0) {
      const createdMs = Date.parse(pool.poolCreatedAt);
      if (Number.isFinite(createdMs) && createdMs > timestampMs) {
        count += 1;
      }
    }
  }
  return count;
}

function formatPriceSnapshotNullable(priceUsd: number | null): string {
  if (priceUsd === null || !Number.isFinite(priceUsd)) return 'Unavailable';
  return formatRulePriceUsd(priceUsd);
}

function formatLiquiditySnapshotNullable(liquidityUsd: number | null): string {
  if (liquidityUsd === null || !Number.isFinite(liquidityUsd)) return 'Unavailable';
  return formatUsdCompact(liquidityUsd);
}

function formatTop10SnapshotNullable(top10Pct: number | null): string {
  if (top10Pct === null || !Number.isFinite(top10Pct)) return 'Unavailable';
  return `${top10Pct.toFixed(2)}%`;
}

function formatHoldersSnapshotNullable(holders: number | null): string {
  if (holders === null || !Number.isFinite(holders)) return 'Unavailable';
  return Math.round(holders).toLocaleString('en-US');
}

export function computeSinceLastVisitComparison(
  previousSnapshot: TokenSnapshot | null,
  savedSnapshots: TokenSnapshot[],
  overview: TokenOverviewPayload,
  nowMs: number = Date.now(),
): SinceLastVisitComparison {
  const currentSnapshot = buildSnapshotFromOverview(overview, nowMs);
  const recentSnapshots = savedSnapshots
    .slice()
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, LAST_SNAPSHOTS_TABLE_LIMIT);

  // Only compare against a snapshot that is at least 10 minutes old; otherwise show "First snapshot saved."
  const elapsedFromPrev =
    previousSnapshot !== null ? currentSnapshot.timestampMs - previousSnapshot.timestampMs : 0;

  if (!previousSnapshot || elapsedFromPrev < MIN_SNAPSHOT_COMPARISON_AGE_MS) {
    return {
      hasEarlierSnapshot: false,
      firstSnapshotMessage: FIRST_SNAPSHOT_SAVED_TEXT,
      headlineSummary: FIRST_SNAPSHOT_SAVED_TEXT,
      comparedWithHeader: null,
      previousSnapshot: null,
      currentSnapshot,
      lines: [],
      changedLines: [],
      unchangedMetrics: [],
      unchangedLine: null,
      verdictLine: null,
      recentSnapshots,
    };
  }

  const oldDateText = formatSnapshotUtcTimestamp(previousSnapshot.timestampMs);
  const newDateText = formatSnapshotUtcTimestamp(currentSnapshot.timestampMs);
  const oldShortDateText = formatSnapshotShortUtc(previousSnapshot.timestampMs);
  const newShortDateText = formatSnapshotShortUtc(currentSnapshot.timestampMs);

  // 1. Time since last snapshot
  const elapsedMs = Math.max(0, elapsedFromPrev);
  const elapsedLabel = formatElapsedDurationNeutral(elapsedMs);
  const comparedWithHeader = `Compared with ${oldShortDateText} → ${newShortDateText} (${elapsedLabel} elapsed)`;

  const timeLine: SnapshotDiffLine = {
    id: 'time_elapsed',
    label: 'Time since last snapshot',
    oldValueText: oldDateText,
    newValueText: newDateText,
    oldDateText,
    newDateText,
    changeText: `${elapsedLabel} elapsed`,
    summaryLine: `Time elapsed: ${oldShortDateText} → ${newShortDateText} (${elapsedLabel})`,
    changed: true,
  };

  // 2. Price change %
  const oldPriceText = formatPriceSnapshotNullable(previousSnapshot.priceUsd);
  const newPriceText = formatPriceSnapshotNullable(currentSnapshot.priceUsd);
  let priceChangeText = 'Unavailable';
  let pricePctNum: number | null = null;
  if (
    previousSnapshot.priceUsd !== null &&
    previousSnapshot.priceUsd > 0 &&
    currentSnapshot.priceUsd !== null &&
    Number.isFinite(currentSnapshot.priceUsd)
  ) {
    const pct =
      ((currentSnapshot.priceUsd - previousSnapshot.priceUsd) / previousSnapshot.priceUsd) * 100;
    pricePctNum = pct;
    const sign = pct > 0 ? '+' : '';
    priceChangeText = `${sign}${pct.toFixed(2)}%`;
  }
  const priceChanged =
    oldPriceText !== newPriceText || (pricePctNum !== null && Math.abs(pricePctNum) >= 0.005);
  const priceLine: SnapshotDiffLine = {
    id: 'price_change',
    label: 'Price',
    oldValueText: oldPriceText,
    newValueText: newPriceText,
    oldDateText,
    newDateText,
    changeText: priceChangeText,
    summaryLine:
      priceChangeText !== 'Unavailable'
        ? `Price: ${oldPriceText} → ${newPriceText} (${priceChangeText})`
        : `Price: ${oldPriceText} → ${newPriceText}`,
    changed: priceChanged,
  };

  // 3. Top-pool liquidity change %
  const oldLiqText = formatLiquiditySnapshotNullable(previousSnapshot.topPoolLiquidityUsd);
  const newLiqText = formatLiquiditySnapshotNullable(currentSnapshot.topPoolLiquidityUsd);
  let liqChangeText = 'Unavailable';
  let liqPctNum: number | null = null;
  if (
    previousSnapshot.topPoolLiquidityUsd !== null &&
    previousSnapshot.topPoolLiquidityUsd > 0 &&
    currentSnapshot.topPoolLiquidityUsd !== null &&
    Number.isFinite(currentSnapshot.topPoolLiquidityUsd)
  ) {
    const pct =
      ((currentSnapshot.topPoolLiquidityUsd - previousSnapshot.topPoolLiquidityUsd) /
        previousSnapshot.topPoolLiquidityUsd) *
      100;
    liqPctNum = pct;
    const sign = pct > 0 ? '+' : '';
    liqChangeText = `${sign}${pct.toFixed(2)}%`;
  }
  const liqChanged =
    oldLiqText !== newLiqText || (liqPctNum !== null && Math.abs(liqPctNum) >= 0.005);
  const liquidityLine: SnapshotDiffLine = {
    id: 'liquidity_change',
    label: 'Top-pool liquidity',
    oldValueText: oldLiqText,
    newValueText: newLiqText,
    oldDateText,
    newDateText,
    changeText: liqChangeText,
    summaryLine:
      liqChangeText !== 'Unavailable'
        ? `Top-pool liquidity: ${oldLiqText} → ${newLiqText} (${liqChangeText})`
        : `Top-pool liquidity: ${oldLiqText} → ${newLiqText}`,
    changed: liqChanged,
  };

  // 4. Top-10 share change in percentage points (excluding labeled pool/exchange accounts)
  const oldTop10Text = formatTop10SnapshotNullable(previousSnapshot.top10ShareExclLabeledPct);
  const newTop10Text = formatTop10SnapshotNullable(currentSnapshot.top10ShareExclLabeledPct);
  let top10ChangeText = 'Unavailable';
  let top10DiffPp: number | null = null;
  if (
    previousSnapshot.top10ShareExclLabeledPct !== null &&
    currentSnapshot.top10ShareExclLabeledPct !== null
  ) {
    const diffPp =
      currentSnapshot.top10ShareExclLabeledPct - previousSnapshot.top10ShareExclLabeledPct;
    top10DiffPp = diffPp;
    const sign = diffPp > 0 ? '+' : '';
    top10ChangeText = `${sign}${diffPp.toFixed(2)} percentage points (${sign}${diffPp.toFixed(2)} pp)`;
  }
  const top10Changed =
    oldTop10Text !== newTop10Text || (top10DiffPp !== null && Math.abs(top10DiffPp) >= 0.005);
  const top10Line: SnapshotDiffLine = {
    id: 'top10_share_change',
    label: 'Top-10 holder share (excl. labeled pool/exchange)',
    oldValueText: oldTop10Text,
    newValueText: newTop10Text,
    oldDateText,
    newDateText,
    changeText: top10ChangeText,
    summaryLine:
      top10DiffPp !== null
        ? `Top-10 holder share (excl. labeled pool/exchange): ${oldTop10Text} → ${newTop10Text} (${top10DiffPp > 0 ? '+' : ''}${top10DiffPp.toFixed(2)} pp)`
        : `Top-10 holder share (excl. labeled pool/exchange): ${oldTop10Text} → ${newTop10Text}`,
    changed: top10Changed,
  };

  // 5. Holder count change
  const oldHoldersText = formatHoldersSnapshotNullable(previousSnapshot.totalHolders);
  const newHoldersText = formatHoldersSnapshotNullable(currentSnapshot.totalHolders);
  let holdersChangeText = 'Unavailable';
  let holdersDeltaNum: number | null = null;
  if (previousSnapshot.totalHolders !== null && currentSnapshot.totalHolders !== null) {
    const delta = currentSnapshot.totalHolders - previousSnapshot.totalHolders;
    holdersDeltaNum = delta;
    const sign = delta > 0 ? '+' : '';
    const formattedDelta = `${sign}${delta.toLocaleString('en-US')}`;
    if (previousSnapshot.totalHolders > 0) {
      const pct = (delta / previousSnapshot.totalHolders) * 100;
      const pctSign = pct > 0 ? '+' : '';
      holdersChangeText = `${formattedDelta} holders (${pctSign}${pct.toFixed(2)}%)`;
    } else {
      holdersChangeText = `${formattedDelta} holders`;
    }
  }
  const holdersChanged =
    oldHoldersText !== newHoldersText || (holdersDeltaNum !== null && holdersDeltaNum !== 0);
  const holdersLine: SnapshotDiffLine = {
    id: 'holders_change',
    label: 'Holders',
    oldValueText: oldHoldersText,
    newValueText: newHoldersText,
    oldDateText,
    newDateText,
    changeText: holdersChangeText,
    summaryLine:
      holdersChangeText !== 'Unavailable'
        ? `Holders: ${oldHoldersText} → ${newHoldersText} (${holdersChangeText})`
        : `Holders: ${oldHoldersText} → ${newHoldersText}`,
    changed: holdersChanged,
  };

  // 6. Verdict change: always write "Verdict: <old> (<score>/100) → <new> (<score>/100)" and never write "score 0"
  const oldVerdictText = `${previousSnapshot.verdict} (${previousSnapshot.score}/100)`;
  const newVerdictText = `${currentSnapshot.verdict} (${currentSnapshot.score}/100)`;
  const verdictChanged =
    previousSnapshot.verdict !== currentSnapshot.verdict ||
    previousSnapshot.score !== currentSnapshot.score;
  const verdictSummaryLine = `Verdict: ${oldVerdictText} → ${newVerdictText}`;
  const verdictLine: SnapshotDiffLine = {
    id: 'verdict_change',
    label: 'Verdict',
    oldValueText: oldVerdictText,
    newValueText: newVerdictText,
    oldDateText,
    newDateText,
    changeText: `${oldVerdictText} → ${newVerdictText}`,
    summaryLine: verdictSummaryLine,
    changed: verdictChanged,
  };

  // 7. Number of pools created after the last snapshot time
  const createdAfterCount = countPoolsCreatedAfterTimestamp(
    overview.pools,
    previousSnapshot.timestampMs,
  );
  const oldPoolsText = `${previousSnapshot.poolsCount} returned pool${previousSnapshot.poolsCount === 1 ? '' : 's'}`;
  const newPoolsText = `${currentSnapshot.poolsCount} returned pool${currentSnapshot.poolsCount === 1 ? '' : 's'}`;
  const createdAfterChangeText = `${createdAfterCount} new pool${createdAfterCount === 1 ? '' : 's'} created after ${oldShortDateText}`;
  const poolsChanged =
    createdAfterCount > 0 || previousSnapshot.poolsCount !== currentSnapshot.poolsCount;
  const newPoolsLine: SnapshotDiffLine = {
    id: 'new_pools_after_snapshot',
    label: 'Pools created after snapshot',
    oldValueText: oldPoolsText,
    newValueText: newPoolsText,
    oldDateText,
    newDateText,
    changeText: createdAfterChangeText,
    summaryLine: `Pools: ${oldPoolsText} → ${newPoolsText} (${createdAfterChangeText})`,
    changed: poolsChanged,
  };

  const metricChecks: Array<{ line: SnapshotDiffLine; shortName: string }> = [
    { line: priceLine, shortName: 'price' },
    { line: liquidityLine, shortName: 'liquidity' },
    { line: top10Line, shortName: 'top-10 share' },
    { line: holdersLine, shortName: 'holders' },
    { line: verdictLine, shortName: 'verdict' },
    { line: newPoolsLine, shortName: 'pools' },
  ];

  const changedLines: SnapshotDiffLine[] = [];
  const unchangedMetrics: string[] = [];

  for (const item of metricChecks) {
    if (item.line.changed) {
      changedLines.push(item.line);
    } else {
      unchangedMetrics.push(item.shortName);
    }
  }

  const unchangedLine =
    unchangedMetrics.length > 0 ? `Unchanged: ${unchangedMetrics.join(', ')}` : null;

  // Build one-line collapsed headline (e.g. "Price -4.2% · Holders +12 · Verdict unchanged")
  const priceHeadlinePart =
    pricePctNum !== null
      ? Math.abs(pricePctNum) < 0.005
        ? 'Price unchanged'
        : `Price ${pricePctNum > 0 ? '+' : ''}${pricePctNum.toFixed(1)}%`
      : 'Price unavailable';

  const holdersHeadlinePart =
    holdersDeltaNum !== null
      ? holdersDeltaNum === 0
        ? 'Holders unchanged'
        : `Holders ${holdersDeltaNum > 0 ? '+' : ''}${holdersDeltaNum.toLocaleString('en-US')}`
      : 'Holders unavailable';

  const verdictHeadlinePart =
    previousSnapshot.verdict === currentSnapshot.verdict
      ? 'Verdict unchanged'
      : `Verdict: ${previousSnapshot.verdict} → ${currentSnapshot.verdict}`;

  const headlineSummary = `${priceHeadlinePart} · ${holdersHeadlinePart} · ${verdictHeadlinePart}`;

  return {
    hasEarlierSnapshot: true,
    firstSnapshotMessage: null,
    headlineSummary,
    comparedWithHeader,
    previousSnapshot,
    currentSnapshot,
    lines: [
      timeLine,
      priceLine,
      liquidityLine,
      top10Line,
      holdersLine,
      verdictLine,
      newPoolsLine,
    ],
    changedLines,
    unchangedMetrics,
    unchangedLine,
    verdictLine,
    recentSnapshots,
  };
}
