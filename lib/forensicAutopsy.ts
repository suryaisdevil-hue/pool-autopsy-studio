import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  COINGECKO_BASE_URL,
  buildPoolHistoryOhlcvUrl,
  buildTokenInfoUrl,
  buildTokenPoolsWithDexUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
  type CoinGeckoFetchOptions,
} from './coingecko.ts';
import {
  fetchPaginatedDailyPoolOhlcv,
  parsePoolOhlcvHistory,
  parseTokenPoolsOverview,
  type OhlcvCandlePoint,
  type PoolOverviewItem,
} from './autopsy.ts';
import {
  fetchTokenMigrationMap,
  selectTopPoolsByVolume,
  type MigrationEvent,
} from './migration.ts';
import { extractCoinGeckoCoinId } from './scoring.ts';

export const AUTOPSY_CACHE_TTL_MS = 300_000; // 5 minutes
export const MAX_AUTOPSY_EVENTS = 5;
export const MAX_AUTOPSY_EVENTS_PER_TYPE = 2;
export const GEMINI_SUMMARY_TIMEOUT_MS = 30_000; // 30 seconds
const FORTY_EIGHT_HOURS_SEC = 48 * 3600;
const TWENTY_FOUR_HOURS_SEC = 24 * 3600;

export type AutopsyEventType =
  | 'crash'
  | 'pump'
  | 'volume_spike'
  | 'volume_dried_up';

export type AutopsyPatternLabel =
  | 'Sharp pump then collapse'
  | 'Volume spikes, price range-bound'
  | 'Gradual decline'
  | 'Volume dried up'
  | 'Stable'
  | 'Not enough data';

export type AutopsyPoolStatus =
  | 'Rising'
  | 'Steady'
  | 'Declining'
  | 'Dried up'
  | 'Too early to tell';

export type EvidenceCheckStatus =
  | 'Found'
  | 'Not found'
  | 'Unavailable'
  | 'Not informative';

export interface AutopsyEvidenceItem {
  id: 'new_pools' | 'leader_change' | 'news';
  label: string;
  status: EvidenceCheckStatus;
  detail: string;
}

export interface AutopsyZoomWindow {
  timeframe: 'hour' | 'day';
  eventTimestamp: number;
  windowStartTimestamp: number;
  windowEndTimestamp: number;
  candles: OhlcvCandlePoint[];
}

export interface AutopsyEventItem {
  id: string;
  type: AutopsyEventType;
  timeframe: 'hour' | 'day';
  timestamp: number;
  isoDate: string;
  priceBefore: number;
  priceAfter: number;
  pctChange: number;
  volumeMultiple: number;
  severityScore: number; // 0..100
  title: string;
  evidenceChecklist: AutopsyEvidenceItem[];
  zoomWindow: AutopsyZoomWindow;
}

export interface AutopsyNewsArticle {
  title: string;
  url: string;
  sourceName: string;
  postedAt: string;
  timestamp: number;
}

export interface AutopsySummaryBlock {
  text: string;
  source: 'gemini' | 'rule_based';
  ruleBasedText: string;
  error?: string;
}

export interface TokenAutopsyPayload {
  address: string;
  tokenName: string | null;
  tokenSymbol: string | null;
  coingeckoCoinId: string | null;
  poolAddress: string;
  poolName: string;
  dexName: string;
  isQuoteToken: boolean;
  availablePools: PoolOverviewItem[];
  historyDays: number;
  earliestPoolAgeDays: number | null;
  patternLabel: AutopsyPatternLabel;
  patternTriggerText: string;
  poolStatus: AutopsyPoolStatus;
  statusTriggerText: string;
  events: AutopsyEventItem[];
  summary: AutopsySummaryBlock;
  signals: {
    pools: 'ok' | 'unavailable';
    dailyOhlcv: 'ok' | 'unavailable';
    hourlyOhlcv: 'ok' | 'unavailable';
    migration: 'ok' | 'unavailable';
    news: 'ok' | 'unavailable';
  };
  fetchedAt: string;
}

export type TokenAutopsyOutcome =
  | {
      ok: true;
      status: 200;
      data: TokenAutopsyPayload;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

const FORBIDDEN_WORDS_REGEX =
  /\b(rug\s*pull|rug-pull|rugged|rug|scam|scammed|fraud|fraudulent|insider|insiders)\b/i;

export function containsForbiddenAutopsyWords(text: string): boolean {
  return FORBIDDEN_WORDS_REGEX.test(text);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function buildAutopsyNewsUrl(coinId: string): string {
  return `${COINGECKO_BASE_URL}/news?coin_id=${encodeURIComponent(coinId)}&per_page=20`;
}

export function parseCoinGeckoNewsPayload(payload: unknown): AutopsyNewsArticle[] {
  const root = asRecord(payload);
  const rawList = Array.isArray(payload)
    ? payload
    : root && Array.isArray(root.data)
      ? root.data
      : [];

  const articles: AutopsyNewsArticle[] = [];
  for (const item of rawList) {
    const rec = asRecord(item);
    if (!rec) continue;
    const title = asNonEmptyString(rec.title);
    const rawUrl = asNonEmptyString(rec.url);
    const sourceName =
      asNonEmptyString(rec.source_name) ??
      asNonEmptyString(rec.author) ??
      'CoinGecko News';
    const rawPostedAt = rec.posted_at ?? rec.updated_at ?? rec.created_at;

    let postedMs = Number.NaN;
    let postedIso = '';
    if (typeof rawPostedAt === 'number' && Number.isFinite(rawPostedAt)) {
      postedMs = rawPostedAt < 1e12 ? rawPostedAt * 1000 : rawPostedAt;
      postedIso = new Date(postedMs).toISOString();
    } else if (typeof rawPostedAt === 'string' && rawPostedAt.trim().length > 0) {
      postedMs = Date.parse(rawPostedAt.trim());
      if (Number.isFinite(postedMs)) {
        postedIso = new Date(postedMs).toISOString();
      }
    }

    if (!title || !rawUrl || !isSafeHttpUrl(rawUrl) || !Number.isFinite(postedMs)) {
      continue;
    }

    articles.push({
      title,
      url: rawUrl,
      sourceName,
      postedAt: postedIso,
      timestamp: Math.floor(postedMs / 1000),
    });
  }

  return articles.sort((a, b) => b.timestamp - a.timestamp);
}

function computeMedian(values: number[]): number {
  const positive = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (positive.length === 0) return 0;
  const mid = Math.floor(positive.length / 2);
  if (positive.length % 2 === 1) {
    return positive[mid];
  }
  return (positive[mid - 1] + positive[mid]) / 2;
}

function computeTrailingMedianVolume(
  candles: OhlcvCandlePoint[],
  currentIndex: number,
  windowSize: number = 14,
): number {
  const start = Math.max(0, currentIndex - windowSize);
  const slice = candles.slice(start, currentIndex).map((c) => c.volumeUsd);
  const median = computeMedian(slice);
  if (median > 0) return median;
  const fallback = computeMedian(candles.slice(0, currentIndex + 1).map((c) => c.volumeUsd));
  return fallback > 0 ? fallback : 1;
}

const SHORT_MONTHS_UTC = [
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

/**
 * Formats any Unix timestamp (seconds or milliseconds) or ISO date string
 * into "3 Dec 18:00 UTC".
 */
export function formatAutopsyUtcDateTime(
  input: number | string | null | undefined,
): string {
  if (input === null || input === undefined) return 'n/a';
  let ms = Number.NaN;
  if (typeof input === 'number' && Number.isFinite(input) && input > 0) {
    ms = input < 1e12 ? input * 1000 : input;
  } else if (typeof input === 'string' && input.trim().length > 0) {
    const trimmed = input.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      ms = numeric < 1e12 ? numeric * 1000 : numeric;
    } else {
      ms = Date.parse(trimmed);
    }
  }
  if (!Number.isFinite(ms) || ms <= 0) return 'n/a';
  const date = new Date(ms);
  const day = date.getUTCDate();
  const month = SHORT_MONTHS_UTC[date.getUTCMonth()] ?? 'Jan';
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${hours}:${minutes} UTC`;
}

/**
 * Formats any USD token price into a consistent, readable decimal format
 * without scientific notation or raw unrounded float tails.
 */
export function formatAutopsyPriceUsd(
  price: number | null | undefined,
): string {
  if (price === null || price === undefined || !Number.isFinite(price)) {
    return 'n/a';
  }
  if (price === 0) return '$0.00';
  const abs = Math.abs(price);
  const sign = price < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs >= 1) {
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  if (abs >= 0.01) {
    return `${sign}$${abs.toFixed(4)}`;
  }
  if (abs >= 0.0001) {
    return `${sign}$${abs.toFixed(6).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  }
  const leadingZeros = Math.max(0, -Math.floor(Math.log10(abs)) - 1);
  const decimals = Math.min(10, leadingZeros + 3);
  const fixed = abs.toFixed(decimals).replace(/0+$/, '');
  return `${sign}$${fixed.endsWith('.') ? `${fixed}0` : fixed}`;
}

function formatPriceShort(price: number): string {
  return formatAutopsyPriceUsd(price);
}

export function computeAutopsyHistoryDays(
  dailyCandles: OhlcvCandlePoint[],
  hourlyCandles: OhlcvCandlePoint[],
): number {
  if (dailyCandles.length > 0) {
    return dailyCandles.length;
  }
  if (hourlyCandles.length > 0) {
    const firstTs = hourlyCandles[0].timestamp;
    const lastTs = hourlyCandles[hourlyCandles.length - 1].timestamp;
    const spanDays = Math.ceil(Math.max(0, lastTs - firstTs) / 86_400);
    return Math.max(1, spanDays);
  }
  return 0;
}

export function computeEarliestPoolAgeDays(
  pools: PoolOverviewItem[],
  referenceNowMs?: number,
): number | null {
  let minCreatedMs = Infinity;
  let maxCreatedMs = 0;
  for (const p of pools) {
    if (!p.poolCreatedAt) continue;
    const ms = Date.parse(p.poolCreatedAt);
    if (Number.isFinite(ms) && ms > 0) {
      if (ms < minCreatedMs) minCreatedMs = ms;
      if (ms > maxCreatedMs) maxCreatedMs = ms;
    }
  }
  if (!Number.isFinite(minCreatedMs)) return null;
  const nowMs =
    referenceNowMs !== undefined && Number.isFinite(referenceNowMs)
      ? referenceNowMs
      : Math.max(Date.now(), maxCreatedMs);
  return Math.max(0, (nowMs - minCreatedMs) / (86_400 * 1000));
}

export function formatEarliestKnownPoolAge(
  earliestPoolAgeDays: number | null | undefined,
): string {
  if (
    earliestPoolAgeDays === null ||
    earliestPoolAgeDays === undefined ||
    !Number.isFinite(earliestPoolAgeDays) ||
    earliestPoolAgeDays < 0
  ) {
    return 'unknown';
  }
  if (earliestPoolAgeDays < 1 / 24) {
    const mins = Math.max(1, Math.round(earliestPoolAgeDays * 24 * 60));
    return `${mins} min old`;
  }
  if (earliestPoolAgeDays < 2) {
    const hours = Math.max(1, Math.round(earliestPoolAgeDays * 24));
    return `${hours} hour${hours === 1 ? '' : 's'} old`;
  }
  const days = Math.round(earliestPoolAgeDays);
  if (days < 365) {
    return `${days} day${days === 1 ? '' : 's'} old`;
  }
  const years = Number((earliestPoolAgeDays / 365).toFixed(1));
  return `${years} year${years === 1 ? '' : 's'} old (${days} days)`;
}

function buildZoomWindowForEvent(
  eventTimestamp: number,
  hourlyCandles: OhlcvCandlePoint[],
  dailyCandles: OhlcvCandlePoint[],
): AutopsyZoomWindow {
  const start24h = eventTimestamp - TWENTY_FOUR_HOURS_SEC;
  const end24h = eventTimestamp + TWENTY_FOUR_HOURS_SEC;

  // Prefer hourly candles if at least 2 hourly candles fall within ±24h of the event
  const hourlySlice = hourlyCandles.filter(
    (c) => c.timestamp >= start24h && c.timestamp <= end24h,
  );
  if (hourlySlice.length >= 2) {
    return {
      timeframe: 'hour',
      eventTimestamp,
      windowStartTimestamp: hourlySlice[0].timestamp,
      windowEndTimestamp: hourlySlice[hourlySlice.length - 1].timestamp,
      candles: hourlySlice,
    };
  }

  // Fallback to surrounding daily candles (±4 days around the event so 24h before/after is visible)
  const dailyStart = eventTimestamp - 4 * 86_400;
  const dailyEnd = eventTimestamp + 4 * 86_400;
  const dailySlice = dailyCandles.filter(
    (c) => c.timestamp >= dailyStart && c.timestamp <= dailyEnd,
  );
  if (dailySlice.length > 0) {
    return {
      timeframe: 'day',
      eventTimestamp,
      windowStartTimestamp: dailySlice[0].timestamp,
      windowEndTimestamp: dailySlice[dailySlice.length - 1].timestamp,
      candles: dailySlice,
    };
  }

  const fallbackCandles = hourlyCandles.length > 0 ? hourlyCandles.slice(-24) : dailyCandles.slice(-7);
  return {
    timeframe: hourlyCandles.length > 0 ? 'hour' : 'day',
    eventTimestamp,
    windowStartTimestamp: fallbackCandles[0]?.timestamp ?? start24h,
    windowEndTimestamp: fallbackCandles[fallbackCandles.length - 1]?.timestamp ?? end24h,
    candles: fallbackCandles,
  };
}

export function buildEventEvidenceChecklist(
  eventTimestamp: number,
  pools: PoolOverviewItem[],
  poolsSignal: 'ok' | 'unavailable',
  migrationEvents: MigrationEvent[],
  migrationSignal: 'ok' | 'unavailable',
  newsArticles: AutopsyNewsArticle[],
  newsSignal: 'ok' | 'unavailable',
  newsUnavailableReason?: string,
  options?: {
    nowMs?: number;
    earliestPoolAgeDays?: number | null;
  },
): AutopsyEvidenceItem[] {
  const earliestPoolAgeDays =
    options?.earliestPoolAgeDays !== undefined
      ? options.earliestPoolAgeDays
      : computeEarliestPoolAgeDays(pools, options?.nowMs ?? eventTimestamp * 1000);
  const isTokenUnder3DaysOld =
    earliestPoolAgeDays !== null && earliestPoolAgeDays < 3;

  // 1. New pools of the same token created within ±48h
  let newPoolsItem: AutopsyEvidenceItem;
  if (poolsSignal === 'unavailable') {
    newPoolsItem = {
      id: 'new_pools',
      label: 'New pools created (±48h)',
      status: 'Unavailable',
      detail: 'Token pools data was unavailable from CoinGecko.',
    };
  } else {
    const matchingPools = pools.filter((p) => {
      if (!p.poolCreatedAt) return false;
      const ms = Date.parse(p.poolCreatedAt);
      if (!Number.isFinite(ms)) return false;
      const sec = Math.floor(ms / 1000);
      return Math.abs(sec - eventTimestamp) <= FORTY_EIGHT_HOURS_SEC;
    });

    if (matchingPools.length > 0) {
      const descriptions = matchingPools
        .slice(0, 3)
        .map(
          (p) =>
            `${p.poolName} on ${p.dexName} (${formatAutopsyUtcDateTime(p.poolCreatedAt)})`,
        )
        .join('; ');
      if (isTokenUnder3DaysOld) {
        newPoolsItem = {
          id: 'new_pools',
          label: 'New pools created (±48h)',
          status: 'Not informative',
          detail: `${matchingPools.length} pool${matchingPools.length === 1 ? '' : 's'} created within 48 hours: ${descriptions}. Token is very new, so new pools are expected.`,
        };
      } else {
        newPoolsItem = {
          id: 'new_pools',
          label: 'New pools created (±48h)',
          status: 'Found',
          detail: `${matchingPools.length} pool${matchingPools.length === 1 ? '' : 's'} created within 48 hours: ${descriptions}.`,
        };
      }
    } else {
      newPoolsItem = {
        id: 'new_pools',
        label: 'New pools created (±48h)',
        status: 'Not found',
        detail: isTokenUnder3DaysOld
          ? 'No new pools for this token were created within 48 hours of this event. Token is very new, so new pools are expected.'
          : 'No new pools for this token (among the top 20 by volume) were created within 48 hours of this event.',
      };
    }
  }

  // 2. Volume leader change between pools within ±48h
  let leaderChangeItem: AutopsyEvidenceItem;
  if (migrationSignal === 'unavailable') {
    leaderChangeItem = {
      id: 'leader_change',
      label: 'Volume leader change between pools (±48h)',
      status: 'Unavailable',
      detail: 'Cross-pool volume migration data was unavailable.',
    };
  } else {
    const matchingLeaders = migrationEvents.filter(
      (ev) =>
        ev.type === 'leader_change' &&
        Math.abs(ev.timestamp - eventTimestamp) <= FORTY_EIGHT_HOURS_SEC,
    );

    if (matchingLeaders.length > 0) {
      leaderChangeItem = {
        id: 'leader_change',
        label: 'Volume leader change between pools (±48h)',
        status: 'Found',
        detail: matchingLeaders.map((e) => e.description).join(' '),
      };
    } else {
      leaderChangeItem = {
        id: 'leader_change',
        label: 'Volume leader change between pools (±48h)',
        status: 'Not found',
        detail: 'No volume leadership change between pools occurred within 48 hours of this event.',
      };
    }
  }

  // 3. CoinGecko news items within ±48h
  let newsItem: AutopsyEvidenceItem;
  if (newsSignal === 'unavailable') {
    newsItem = {
      id: 'news',
      label: 'CoinGecko news items published (±48h)',
      status: 'Unavailable',
      detail:
        newsUnavailableReason ??
        'CoinGecko news feed is unavailable for this token.',
    };
  } else {
    const matchingNews = newsArticles.filter(
      (art) => Math.abs(art.timestamp - eventTimestamp) <= FORTY_EIGHT_HOURS_SEC,
    );

    if (matchingNews.length > 0) {
      const titles = matchingNews
        .slice(0, 2)
        .map(
          (art) =>
            `"${art.title}" (${art.sourceName}, ${formatAutopsyUtcDateTime(art.timestamp)})`,
        )
        .join('; ');
      newsItem = {
        id: 'news',
        label: 'CoinGecko news items published (±48h)',
        status: 'Found',
        detail: `${matchingNews.length} article${matchingNews.length === 1 ? '' : 's'} within 48 hours: ${titles}.`,
      };
    } else {
      newsItem = {
        id: 'news',
        label: 'CoinGecko news items published (±48h)',
        status: 'Not found',
        detail: 'No CoinGecko news articles for this token were published within 48 hours of this event.',
      };
    }
  }

  return [newPoolsItem, leaderChangeItem, newsItem];
}

interface RawDetectedEvent {
  type: AutopsyEventType;
  timeframe: 'hour' | 'day';
  timestamp: number;
  isoDate: string;
  priceBefore: number;
  priceAfter: number;
  pctChange: number;
  volumeMultiple: number;
  severityScore: number;
  title: string;
}

export function detectAutopsyEventsFromCandles(
  dailyCandles: OhlcvCandlePoint[],
  hourlyCandles: OhlcvCandlePoint[],
): RawDetectedEvent[] {
  const candidates: RawDetectedEvent[] = [];

  // 1. Hourly detections:
  // - Crash: price drops 30% or more from a rolling peak within 24 hours
  // - Pump: price rises 50% or more within 24 hours
  // - Volume spike: candle volume 5x or more the trailing median volume
  for (let i = 0; i < hourlyCandles.length; i += 1) {
    const candle = hourlyCandles[i];
    const windowStartSec = candle.timestamp - TWENTY_FOUR_HOURS_SEC;

    let rollingPeakPrice = candle.open > 0 ? candle.open : candle.close;
    let rollingTroughPrice = candle.open > 0 ? candle.open : candle.close;

    for (let j = i; j >= 0; j -= 1) {
      const prev = hourlyCandles[j];
      if (prev.timestamp < windowStartSec) break;
      const highCandidate = Math.max(prev.high, prev.close, prev.open);
      const lowCandidate = Math.min(
        prev.low > 0 ? prev.low : prev.close,
        prev.close > 0 ? prev.close : prev.open,
      );
      if (highCandidate > rollingPeakPrice) {
        rollingPeakPrice = highCandidate;
      }
      if (lowCandidate > 0 && lowCandidate < rollingTroughPrice) {
        rollingTroughPrice = lowCandidate;
      }
    }

    const trailingMedianVol = computeTrailingMedianVolume(hourlyCandles, i, 24);
    const volMultiple =
      trailingMedianVol > 0
        ? Number((candle.volumeUsd / trailingMedianVol).toFixed(2))
        : 1;

    // Check hourly Crash: >= 30% drop from rolling 24h peak
    if (rollingPeakPrice > 0 && candle.close > 0) {
      const dropRatio = (candle.close - rollingPeakPrice) / rollingPeakPrice;
      if (dropRatio <= -0.3) {
        const pctChange = Number((dropRatio * 100).toFixed(2));
        const severityScore = Math.min(
          100,
          Math.max(
            1,
            Math.round(
              55 +
                Math.min(35, (Math.abs(pctChange) - 30) * 0.8) +
                Math.min(10, volMultiple * 1.2),
            ),
          ),
        );
        candidates.push({
          type: 'crash',
          timeframe: 'hour',
          timestamp: candle.timestamp,
          isoDate: candle.isoDate,
          priceBefore: Number(rollingPeakPrice.toPrecision(6)),
          priceAfter: Number(candle.close.toPrecision(6)),
          pctChange,
          volumeMultiple: volMultiple,
          severityScore,
          title: `Price dropped ${Math.abs(pctChange).toFixed(1)}% from 24h rolling peak (${formatPriceShort(rollingPeakPrice)} → ${formatPriceShort(candle.close)})`,
        });
      }
    }

    // Check hourly Pump: >= 50% rise within 24 hours
    if (rollingTroughPrice > 0 && candle.close > 0) {
      const riseRatio = (candle.close - rollingTroughPrice) / rollingTroughPrice;
      if (riseRatio >= 0.5) {
        const pctChange = Number((riseRatio * 100).toFixed(2));
        const severityScore = Math.min(
          100,
          Math.max(
            1,
            Math.round(
              48 +
                Math.min(42, (pctChange - 50) * 0.45) +
                Math.min(10, volMultiple * 1.2),
            ),
          ),
        );
        candidates.push({
          type: 'pump',
          timeframe: 'hour',
          timestamp: candle.timestamp,
          isoDate: candle.isoDate,
          priceBefore: Number(rollingTroughPrice.toPrecision(6)),
          priceAfter: Number(candle.close.toPrecision(6)),
          pctChange,
          volumeMultiple: volMultiple,
          severityScore,
          title: `Price rose +${pctChange.toFixed(1)}% within 24h (${formatPriceShort(rollingTroughPrice)} → ${formatPriceShort(candle.close)})`,
        });
      }
    }

    // Check hourly Volume spike: >= 5x trailing median volume (require at least 4 prior candles)
    if (i >= 4 && trailingMedianVol > 0 && volMultiple >= 5) {
      const priceBefore =
        i > 0 && hourlyCandles[i - 1].close > 0
          ? hourlyCandles[i - 1].close
          : candle.open;
      const pctChange =
        priceBefore > 0
          ? Number((((candle.close - priceBefore) / priceBefore) * 100).toFixed(2))
          : 0;
      const severityScore = Math.min(
        100,
        Math.max(
          1,
          Math.round(
            42 +
              Math.min(48, (volMultiple - 5) * 3.2) +
              Math.min(10, Math.abs(pctChange) * 0.2),
          ),
        ),
      );
      candidates.push({
        type: 'volume_spike',
        timeframe: 'hour',
        timestamp: candle.timestamp,
        isoDate: candle.isoDate,
        priceBefore: Number(priceBefore.toPrecision(6)),
        priceAfter: Number(candle.close.toPrecision(6)),
        pctChange,
        volumeMultiple: volMultiple,
        severityScore,
        title: `Hourly volume spiked to ${volMultiple.toFixed(1)}x trailing median (${pctChange >= 0 ? '+' : ''}${pctChange.toFixed(1)}% price move)`,
      });
    }
  }

  // 2. Daily detections:
  // - Crash: price drops 40% or more in one daily candle
  // - Pump: price rises 50% or more within 24 hours (one daily candle)
  // - Volume spike: candle volume 5x or more the trailing median volume
  // - Volume dried up: 7-day average volume below 10% of its earlier peak
  let earlierPeak7dAvg = 0;
  let peak7dClosePrice = dailyCandles[0]?.close ?? 0;
  let currentlyDriedUp = false;

  for (let i = 0; i < dailyCandles.length; i += 1) {
    const candle = dailyCandles[i];
    const prevClose = i > 0 ? dailyCandles[i - 1].close : candle.open;
    const highRef = Math.max(candle.open, prevClose > 0 ? prevClose : candle.open);
    const lowRef = Math.min(
      candle.open > 0 ? candle.open : candle.close,
      prevClose > 0 ? prevClose : candle.open,
    );

    const trailingMedianVol = computeTrailingMedianVolume(dailyCandles, i, 14);
    const volMultiple =
      trailingMedianVol > 0
        ? Number((candle.volumeUsd / trailingMedianVol).toFixed(2))
        : 1;

    // Daily Crash: >= 40% drop in one daily candle
    if (highRef > 0 && candle.close > 0) {
      const dropRatio = (candle.close - highRef) / highRef;
      if (dropRatio <= -0.4) {
        const pctChange = Number((dropRatio * 100).toFixed(2));
        const severityScore = Math.min(
          100,
          Math.max(
            1,
            Math.round(
              62 +
                Math.min(28, (Math.abs(pctChange) - 40) * 0.75) +
                Math.min(10, volMultiple * 1.2),
            ),
          ),
        );
        candidates.push({
          type: 'crash',
          timeframe: 'day',
          timestamp: candle.timestamp,
          isoDate: candle.isoDate,
          priceBefore: Number(highRef.toPrecision(6)),
          priceAfter: Number(candle.close.toPrecision(6)),
          pctChange,
          volumeMultiple: volMultiple,
          severityScore,
          title: `Daily price dropped ${Math.abs(pctChange).toFixed(1)}% in one daily candle (${formatPriceShort(highRef)} → ${formatPriceShort(candle.close)})`,
        });
      }
    }

    // Daily Pump: >= 50% rise in one daily candle (24 hours)
    if (lowRef > 0 && candle.close > 0) {
      const riseRatio = (candle.close - lowRef) / lowRef;
      if (riseRatio >= 0.5) {
        const pctChange = Number((riseRatio * 100).toFixed(2));
        const severityScore = Math.min(
          100,
          Math.max(
            1,
            Math.round(
              50 +
                Math.min(40, (pctChange - 50) * 0.45) +
                Math.min(10, volMultiple * 1.2),
            ),
          ),
        );
        candidates.push({
          type: 'pump',
          timeframe: 'day',
          timestamp: candle.timestamp,
          isoDate: candle.isoDate,
          priceBefore: Number(lowRef.toPrecision(6)),
          priceAfter: Number(candle.close.toPrecision(6)),
          pctChange,
          volumeMultiple: volMultiple,
          severityScore,
          title: `Daily price rose +${pctChange.toFixed(1)}% within 24h (${formatPriceShort(lowRef)} → ${formatPriceShort(candle.close)})`,
        });
      }
    }

    // Daily Volume spike: >= 5x trailing median volume (require at least 3 prior days)
    if (i >= 3 && trailingMedianVol > 0 && volMultiple >= 5) {
      const priceBefore = prevClose > 0 ? prevClose : candle.open;
      const pctChange =
        priceBefore > 0
          ? Number((((candle.close - priceBefore) / priceBefore) * 100).toFixed(2))
          : 0;
      const severityScore = Math.min(
        100,
        Math.max(
          1,
          Math.round(
            45 +
              Math.min(45, (volMultiple - 5) * 3.5) +
              Math.min(10, Math.abs(pctChange) * 0.2),
          ),
        ),
      );
      candidates.push({
        type: 'volume_spike',
        timeframe: 'day',
        timestamp: candle.timestamp,
        isoDate: candle.isoDate,
        priceBefore: Number(priceBefore.toPrecision(6)),
        priceAfter: Number(candle.close.toPrecision(6)),
        pctChange,
        volumeMultiple: volMultiple,
        severityScore,
        title: `Daily volume spiked to ${volMultiple.toFixed(1)}x trailing median (${pctChange >= 0 ? '+' : ''}${pctChange.toFixed(1)}% price move)`,
      });
    }

    // Daily Volume dried up: 7-day average volume below 10% of its earlier 7-day average peak
    // Requires at least 14 days of daily candles.
    if (dailyCandles.length >= 14 && i >= 6) {
      let sum7d = 0;
      for (let k = i - 6; k <= i; k += 1) {
        sum7d += dailyCandles[k].volumeUsd;
      }
      const avg7d = sum7d / 7;

      if (
        earlierPeak7dAvg > 0 &&
        avg7d < 0.1 * earlierPeak7dAvg &&
        !currentlyDriedUp
      ) {
        const ratioToPeak = Number((avg7d / earlierPeak7dAvg).toFixed(3));
        const refPrice = peak7dClosePrice > 0 ? peak7dClosePrice : prevClose;
        const pctChange =
          refPrice > 0
            ? Number((((candle.close - refPrice) / refPrice) * 100).toFixed(2))
            : 0;
        const severityScore = Math.min(
          100,
          Math.max(
            50,
            Math.round(58 + Math.min(35, (0.1 - ratioToPeak) * 350)),
          ),
        );

        candidates.push({
          type: 'volume_dried_up',
          timeframe: 'day',
          timestamp: candle.timestamp,
          isoDate: candle.isoDate,
          priceBefore: Number(refPrice.toPrecision(6)),
          priceAfter: Number(candle.close.toPrecision(6)),
          pctChange,
          volumeMultiple: ratioToPeak,
          severityScore,
          title: `7-day average volume dried up to ${(ratioToPeak * 100).toFixed(1)}% of earlier peak (<10% threshold)`,
        });
        currentlyDriedUp = true;
      } else if (earlierPeak7dAvg > 0 && avg7d >= 0.25 * earlierPeak7dAvg) {
        currentlyDriedUp = false;
      }

      if (avg7d > earlierPeak7dAvg) {
        earlierPeak7dAvg = avg7d;
        peak7dClosePrice = candle.close;
      }
    }
  }

  // Deduplicate events of the same type within a 24-hour window, keeping the highest severity,
  // and allow at most MAX_AUTOPSY_EVENTS_PER_TYPE (2) events of the same type in the top 5 list.
  const sortedBySeverity = [...candidates].sort(
    (a, b) => b.severityScore - a.severityScore || b.timestamp - a.timestamp,
  );
  const kept: RawDetectedEvent[] = [];
  const countByType = new Map<AutopsyEventType, number>();

  for (const cand of sortedBySeverity) {
    const currentTypeCount = countByType.get(cand.type) ?? 0;
    if (currentTypeCount >= MAX_AUTOPSY_EVENTS_PER_TYPE) {
      continue;
    }
    const overlapsSameType = kept.some(
      (existing) =>
        existing.type === cand.type &&
        Math.abs(existing.timestamp - cand.timestamp) <= TWENTY_FOUR_HOURS_SEC,
    );
    if (!overlapsSameType) {
      kept.push(cand);
      countByType.set(cand.type, currentTypeCount + 1);
      if (kept.length >= MAX_AUTOPSY_EVENTS) {
        break;
      }
    }
  }

  return kept
    .sort((a, b) => b.severityScore - a.severityScore || b.timestamp - a.timestamp)
    .slice(0, MAX_AUTOPSY_EVENTS);
}

export function computePatternAndStatus(
  dailyCandles: OhlcvCandlePoint[],
  hourlyCandles: OhlcvCandlePoint[],
  detectedEvents: RawDetectedEvent[],
): {
  patternLabel: AutopsyPatternLabel;
  patternTriggerText: string;
  poolStatus: AutopsyPoolStatus;
  statusTriggerText: string;
} {
  const hasMin14DailyCandles = dailyCandles.length >= 14;
  const primarySeries = dailyCandles.length >= 5 ? dailyCandles : hourlyCandles;

  if (primarySeries.length < 5) {
    return {
      patternLabel: 'Not enough data',
      patternTriggerText: `Only ${primarySeries.length} candle${primarySeries.length === 1 ? '' : 's'} available (at least 5 required).`,
      poolStatus: 'Too early to tell',
      statusTriggerText: `Only ${dailyCandles.length} daily candle${dailyCandles.length === 1 ? '' : 's'} available (at least 14 days required to compare 7-day average volume).`,
    };
  }

  const SEVEN_DAYS_SEC = 7 * 86_400;

  // 1. Check "Sharp pump then collapse":
  // Price rose 50% or more within 24 hours AND later fell 40% or more from that peak within 7 days.
  interface PumpCollapseMatch {
    pumpPct: number;
    collapsePct: number;
    priceBeforePump: number;
    peakPrice: number;
    collapsePrice: number;
    elapsedDays: number;
  }

  let bestPumpCollapse: PumpCollapseMatch | null = null;

  const checkSeriesForPumpThenCollapse = (
    series: OhlcvCandlePoint[],
    isHourly: boolean,
  ) => {
    for (let i = 0; i < series.length; i += 1) {
      const candle = series[i];
      let troughPrice = candle.open > 0 ? candle.open : candle.close;

      if (isHourly) {
        const start24h = candle.timestamp - TWENTY_FOUR_HOURS_SEC;
        for (let j = i; j >= 0; j -= 1) {
          const prev = series[j];
          if (prev.timestamp < start24h) break;
          const lowCand = Math.min(
            prev.low > 0 ? prev.low : prev.close,
            prev.close > 0 ? prev.close : prev.open,
          );
          if (lowCand > 0 && lowCand < troughPrice) {
            troughPrice = lowCand;
          }
        }
      } else {
        const prevClose = i > 0 ? series[i - 1].close : candle.open;
        troughPrice = Math.min(
          candle.open > 0 ? candle.open : candle.close,
          prevClose > 0 ? prevClose : candle.open,
        );
      }

      if (troughPrice <= 0 || candle.close <= 0) continue;
      const riseRatio = (candle.close - troughPrice) / troughPrice;
      if (riseRatio < 0.5) continue;

      const pumpPct = Number((riseRatio * 100).toFixed(1));
      const peakPrice = Math.max(candle.close, candle.high > 0 ? candle.high : candle.close);
      const peakTs = candle.timestamp;

      // Look ahead within 7 days from that peak for a >= 40% drop from peakPrice
      for (let k = i + 1; k < series.length; k += 1) {
        const future = series[k];
        const elapsedSec = future.timestamp - peakTs;
        if (elapsedSec <= 0) continue;
        if (elapsedSec > SEVEN_DAYS_SEC) break;

        if (future.close <= 0) continue;
        const dropRatio = (future.close - peakPrice) / peakPrice;
        if (dropRatio <= -0.4) {
          const collapsePct = Number((dropRatio * 100).toFixed(1));
          const elapsedDays = Number(Math.max(0.1, elapsedSec / 86_400).toFixed(1));
          if (
            !bestPumpCollapse ||
            Math.abs(collapsePct) + pumpPct >
              Math.abs(bestPumpCollapse.collapsePct) + bestPumpCollapse.pumpPct
          ) {
            bestPumpCollapse = {
              pumpPct,
              collapsePct,
              priceBeforePump: troughPrice,
              peakPrice,
              collapsePrice: future.close,
              elapsedDays,
            };
          }
        }
      }
    }
  };

  checkSeriesForPumpThenCollapse(dailyCandles, false);
  checkSeriesForPumpThenCollapse(hourlyCandles, true);

  // Also check explicit detected pump + crash event pairs within 7 days
  if (!bestPumpCollapse) {
    const pumps = detectedEvents.filter((e) => e.type === 'pump' && e.pctChange >= 50);
    const crashes = detectedEvents.filter((e) => e.type === 'crash');

    for (const p of pumps) {
      const peakPrice = Math.max(p.priceAfter, p.priceBefore);
      if (peakPrice <= 0) continue;
      for (const c of crashes) {
        const elapsedSec = c.timestamp - p.timestamp;
        if (elapsedSec < 0 || elapsedSec > SEVEN_DAYS_SEC) continue;
        const dropFromPumpPeak = (c.priceAfter - peakPrice) / peakPrice;
        const effectiveDropPct = Math.min(
          c.pctChange,
          Number((dropFromPumpPeak * 100).toFixed(1)),
        );
        if (effectiveDropPct <= -40) {
          bestPumpCollapse = {
            pumpPct: Number(p.pctChange.toFixed(1)),
            collapsePct: Number(effectiveDropPct.toFixed(1)),
            priceBeforePump: p.priceBefore,
            peakPrice,
            collapsePrice: c.priceAfter,
            elapsedDays: Number(Math.max(0.1, elapsedSec / 86_400).toFixed(1)),
          };
          break;
        }
      }
      if (bestPumpCollapse) break;
    }
  }

  // Compute window price range, net change, drawdown, and max 24h price rise
  const validCloses = primarySeries
    .map((c) => c.close)
    .filter((v) => Number.isFinite(v) && v > 0);
  const minClose = validCloses.length > 0 ? Math.min(...validCloses) : 0;
  const maxClose = validCloses.length > 0 ? Math.max(...validCloses) : 0;
  const priceRangeMultiple =
    minClose > 0 ? Number((maxClose / minClose).toFixed(2)) : 1;

  let peakClose = 0;
  for (let i = 0; i < primarySeries.length; i += 1) {
    const c = primarySeries[i].close;
    if (c > peakClose) {
      peakClose = c;
    }
  }

  const firstClose = primarySeries[0].close;
  const latestClose = primarySeries[primarySeries.length - 1].close;
  const windowChangeRatio =
    firstClose > 0 ? (latestClose - firstClose) / firstClose : 0;
  const drawdownFromPeak =
    peakClose > 0 ? (latestClose - peakClose) / peakClose : 0;

  // Compute max 24h price rise across daily and hourly candles + detected pump events
  let max24hPumpPct = 0;
  for (const ev of detectedEvents) {
    if (ev.type === 'pump' && ev.pctChange > max24hPumpPct) {
      max24hPumpPct = ev.pctChange;
    }
  }
  for (let i = 0; i < dailyCandles.length; i += 1) {
    const c = dailyCandles[i];
    const prevClose = i > 0 ? dailyCandles[i - 1].close : c.open;
    const lowRef = Math.min(
      c.open > 0 ? c.open : c.close,
      prevClose > 0 ? prevClose : c.open,
    );
    if (lowRef > 0 && c.close > 0) {
      const pct = ((c.close - lowRef) / lowRef) * 100;
      if (pct > max24hPumpPct) max24hPumpPct = pct;
    }
  }
  for (let i = 0; i < hourlyCandles.length; i += 1) {
    const c = hourlyCandles[i];
    const start24h = c.timestamp - TWENTY_FOUR_HOURS_SEC;
    let trough = c.open > 0 ? c.open : c.close;
    for (let j = i; j >= 0; j -= 1) {
      const prev = hourlyCandles[j];
      if (prev.timestamp < start24h) break;
      const lowCand = Math.min(
        prev.low > 0 ? prev.low : prev.close,
        prev.close > 0 ? prev.close : prev.open,
      );
      if (lowCand > 0 && lowCand < trough) trough = lowCand;
    }
    if (trough > 0 && c.close > 0) {
      const pct = ((c.close - trough) / trough) * 100;
      if (pct > max24hPumpPct) max24hPumpPct = pct;
    }
  }
  max24hPumpPct = Number(max24hPumpPct.toFixed(1));
  const hasSharpPriceSpike = max24hPumpPct >= 50;

  // Check volume spikes across detectedEvents and candles
  const volumeSpikeEvents = detectedEvents.filter((e) => e.type === 'volume_spike');
  let maxVolumeSpikeMultiple = 0;
  for (const ev of volumeSpikeEvents) {
    if (ev.volumeMultiple > maxVolumeSpikeMultiple) {
      maxVolumeSpikeMultiple = ev.volumeMultiple;
    }
  }
  for (let i = 3; i < dailyCandles.length; i += 1) {
    const med = computeTrailingMedianVolume(dailyCandles, i, 14);
    if (med > 0) {
      const mult = dailyCandles[i].volumeUsd / med;
      if (mult >= 5 && mult > maxVolumeSpikeMultiple) {
        maxVolumeSpikeMultiple = Number(mult.toFixed(2));
      }
    }
  }
  for (let i = 4; i < hourlyCandles.length; i += 1) {
    const med = computeTrailingMedianVolume(hourlyCandles, i, 24);
    if (med > 0) {
      const mult = hourlyCandles[i].volumeUsd / med;
      if (mult >= 5 && mult > maxVolumeSpikeMultiple) {
        maxVolumeSpikeMultiple = Number(mult.toFixed(2));
      }
    }
  }
  const hasVolumeSpikes =
    volumeSpikeEvents.length > 0 || maxVolumeSpikeMultiple >= 5;

  // Check 7-day rolling volume vs earlier peak 7-day average (only valid with >= 14 daily candles)
  let earlierPeak7dVol = 0;
  let latest7dVol = 0;
  if (hasMin14DailyCandles) {
    for (let i = 6; i < dailyCandles.length; i += 1) {
      let sum = 0;
      for (let k = i - 6; k <= i; k += 1) {
        sum += dailyCandles[k].volumeUsd;
      }
      const avg = sum / 7;
      if (avg > earlierPeak7dVol) earlierPeak7dVol = avg;
      if (i === dailyCandles.length - 1) latest7dVol = avg;
    }
  }

  const isLatestVolDriedUp =
    hasMin14DailyCandles &&
    earlierPeak7dVol > 0 &&
    latest7dVol < 0.1 * earlierPeak7dVol;

  let patternLabel: AutopsyPatternLabel;
  let patternTriggerText: string;

  if (bestPumpCollapse) {
    const match: PumpCollapseMatch = bestPumpCollapse;
    patternLabel = 'Sharp pump then collapse';
    patternTriggerText = `24h rise +${match.pumpPct.toFixed(1)}% (${formatAutopsyPriceUsd(match.priceBeforePump)} → ${formatAutopsyPriceUsd(match.peakPrice)}), then ${match.collapsePct.toFixed(1)}% from peak to ${formatAutopsyPriceUsd(match.collapsePrice)} within ${match.elapsedDays}d (≤7d).`;
  } else if (hasVolumeSpikes && priceRangeMultiple <= 2.0) {
    patternLabel = 'Volume spikes, price range-bound';
    patternTriggerText = `Max volume spike ${maxVolumeSpikeMultiple.toFixed(1)}x median (≥5x); window price range ${priceRangeMultiple.toFixed(2)}x (${formatAutopsyPriceUsd(minClose)} – ${formatAutopsyPriceUsd(maxClose)}, ≤2.00x).`;
  } else if (
    (windowChangeRatio <= -0.3 || drawdownFromPeak <= -0.3) &&
    !hasSharpPriceSpike
  ) {
    patternLabel = 'Gradual decline';
    const useNetWindow = windowChangeRatio <= -0.3;
    const refStartPrice = useNetWindow ? firstClose : peakClose;
    const fallPct = Number(
      (((latestClose - refStartPrice) / refStartPrice) * 100).toFixed(1),
    );
    patternTriggerText = `Price changed ${fallPct.toFixed(1)}% over window (${formatAutopsyPriceUsd(refStartPrice)} → ${formatAutopsyPriceUsd(latestClose)}); max 24h price rise +${max24hPumpPct.toFixed(1)}% (<50%).`;
  } else {
    patternLabel = 'Stable';
    const netPct = Number((windowChangeRatio * 100).toFixed(1));
    patternTriggerText = `Window price change ${netPct >= 0 ? '+' : ''}${netPct.toFixed(1)}% (${formatAutopsyPriceUsd(firstClose)} → ${formatAutopsyPriceUsd(latestClose)}), ${priceRangeMultiple.toFixed(2)}x range (${formatAutopsyPriceUsd(minClose)} – ${formatAutopsyPriceUsd(maxClose)}), max 24h rise +${max24hPumpPct.toFixed(1)}%.`;
  }

  let poolStatus: AutopsyPoolStatus;
  let statusTriggerText: string;

  if (!hasMin14DailyCandles) {
    poolStatus = 'Too early to tell';
    statusTriggerText = `Only ${dailyCandles.length} daily candle${dailyCandles.length === 1 ? '' : 's'} available (at least 14 days required to compare 7-day average volume).`;
  } else {
    const last7Candles = dailyCandles.slice(-7);
    const last7dAvgVol =
      last7Candles.length > 0
        ? last7Candles.reduce((sum, c) => sum + c.volumeUsd, 0) /
          last7Candles.length
        : 0;
    const prevCandles = dailyCandles.slice(
      Math.max(0, dailyCandles.length - 37),
      dailyCandles.length - 7,
    );
    const prev30dAvgVol =
      prevCandles.length > 0
        ? prevCandles.reduce((sum, c) => sum + c.volumeUsd, 0) /
          prevCandles.length
        : earlierPeak7dVol;
    const pctOfPrev30 =
      prev30dAvgVol > 0
        ? Number(((last7dAvgVol / prev30dAvgVol) * 100).toFixed(1))
        : 0;
    const pctOfPeak7d =
      earlierPeak7dVol > 0
        ? Number(((latest7dVol / earlierPeak7dVol) * 100).toFixed(1))
        : 0;

    if (isLatestVolDriedUp) {
      poolStatus = 'Dried up';
      statusTriggerText = `Last 7-day average volume is ${pctOfPeak7d.toFixed(1)}% of peak 7-day average (<10% dried-up threshold; ${pctOfPrev30.toFixed(1)}% of the previous 30-day average).`;
    } else if (pctOfPrev30 >= 150) {
      poolStatus = 'Rising';
      statusTriggerText = `Last 7-day average volume is ${pctOfPrev30.toFixed(1)}% of the previous 30-day average (≥150% rising threshold; ${pctOfPeak7d.toFixed(1)}% of peak 7-day average).`;
    } else if (pctOfPrev30 <= 50) {
      poolStatus = 'Declining';
      statusTriggerText = `Last 7-day average volume is ${pctOfPrev30.toFixed(1)}% of the previous 30-day average (≤50% declining threshold; ${pctOfPeak7d.toFixed(1)}% of peak 7-day average).`;
    } else {
      poolStatus = 'Steady';
      statusTriggerText = `Last 7-day average volume is ${pctOfPrev30.toFixed(1)}% of the previous 30-day average (between 50% and 150% steady range; ${pctOfPeak7d.toFixed(1)}% of peak 7-day average).`;
    }
  }

  return { patternLabel, patternTriggerText, poolStatus, statusTriggerText };
}

export function buildRuleBasedAutopsySummary(params: {
  poolName: string;
  dexName: string;
  patternLabel: AutopsyPatternLabel;
  poolStatus: AutopsyPoolStatus;
  events: AutopsyEventItem[];
}): string {
  const { poolName, dexName, patternLabel, poolStatus, events } = params;

  const sentence1 = `Pool ${poolName} on ${dexName} currently shows a "${patternLabel}" pattern with "${poolStatus}" trading status across ${events.length} top recorded event${events.length === 1 ? '' : 's'}.`;

  if (events.length === 0) {
    const sentence2 =
      'No sudden 30%+ 24-hour price drops, 50%+ 24-hour price rises, 5x+ volume spikes, or 90%+ 7-day volume drop-offs were triggered in the available OHLCV window.';
    const sentence3 =
      'This autopsy reflects only historical price and volume candles recorded by CoinGecko and cannot prove why market shifts occurred.';
    return `${sentence1} ${sentence2} ${sentence3}`;
  }

  const top = events[0];
  const dateStr = formatAutopsyUtcDateTime(top.timestamp);
  const typeLabel =
    top.type === 'crash'
      ? 'price drop'
      : top.type === 'pump'
        ? 'price rise'
        : top.type === 'volume_spike'
          ? 'volume spike'
          : 'volume dry-up';

  const sentence2 = `The highest-severity event (severity ${top.severityScore}/100) was a ${typeLabel} on ${dateStr} where price moved ${top.pctChange >= 0 ? '+' : ''}${top.pctChange.toFixed(1)}% (${formatAutopsyPriceUsd(top.priceBefore)} to ${formatAutopsyPriceUsd(top.priceAfter)}) at ${top.volumeMultiple.toFixed(2)}x reference volume.`;

  const foundFactors = top.evidenceChecklist
    .filter((item) => item.status === 'Found')
    .map((item) => item.label);
  const sentence3 =
    foundFactors.length > 0
      ? `Within 48 hours of that event, the evidence checklist marked Found for: ${foundFactors.join(', ')}.`
      : 'Within 48 hours of that event, no new pool launches, volume leadership changes, or token news articles were marked Found in the available records.';

  return `${sentence1} ${sentence2} ${sentence3}`;
}

export function sanitizeSummaryDatesAndPrices(text: string): string {
  const withFormattedTimestamps = text.replace(
    /\b(\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|\s*UTC)?)?)\b/g,
    (match) => {
      const normalized =
        match.includes('T') || match.includes(':')
          ? match.replace(/\s*UTC$/i, 'Z').replace(' ', 'T')
          : `${match}T00:00:00Z`;
      const formatted = formatAutopsyUtcDateTime(normalized);
      return formatted !== 'n/a' ? formatted : match;
    },
  );

  return withFormattedTimestamps.replace(
    /(\$?)(\d+(?:\.\d+)?e[+-]?\d+)\b/gi,
    (full, dollar, numStr) => {
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) return full;
      return dollar
        ? formatAutopsyPriceUsd(parsed)
        : formatAutopsyPriceUsd(parsed).replace(/^\$/, '');
    },
  );
}

export async function generateGeminiAutopsySummary(
  eventsPayloadForGemini: {
    poolName: string;
    dexName: string;
    patternLabel: AutopsyPatternLabel;
    poolStatus: AutopsyPoolStatus;
    events: {
      type: AutopsyEventType;
      isoDate: string;
      priceBefore: number | string;
      priceAfter: number | string;
      pctChange: number;
      volumeMultiple: number;
      severityScore: number;
      evidenceChecklist: { label: string; status: EvidenceCheckStatus }[];
    }[];
  },
  ruleBasedFallback: string,
  options: {
    apiKey?: string | null;
    timeoutMs?: number;
    generateImpl?: (jsonInput: string) => Promise<string>;
  } = {},
): Promise<AutopsySummaryBlock> {
  const apiKey =
    options.apiKey !== undefined
      ? options.apiKey
      : (process.env.GEMINI_API_KEY?.trim() ?? null);

  if (!apiKey && !options.generateImpl) {
    return {
      text: ruleBasedFallback,
      source: 'rule_based',
      ruleBasedText: ruleBasedFallback,
      error: 'GEMINI_API_KEY is not configured; showing deterministic rule-based summary.',
    };
  }

  const timeoutMs = options.timeoutMs ?? GEMINI_SUMMARY_TIMEOUT_MS;
  const serializedJson = JSON.stringify(eventsPayloadForGemini);

  const systemInstruction = [
    'Write a 3-sentence plain-English summary in English of the provided pool autopsy JSON.',
    'Use ONLY the exact numbers given in the JSON. Never invent numbers, dates, or causes, and never predict future prices.',
    'Format all timestamps as "3 Dec 18:00 UTC" (never raw ISO dates) and use the readable decimal prices exactly as given (never scientific notation or long unrounded decimals).',
    'NEVER use the words rug pull, rug, scam, fraud, or insider under any circumstances.',
    'Keep the tone neutral and factual, noting only what the data recorded.',
  ].join(' ');

  const callModelOnce = async (): Promise<string> => {
    if (options.generateImpl) {
      return options.generateImpl(serializedJson);
    }
    const ai = new GoogleGenAI({
      apiKey: apiKey!,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Summarize this computed autopsy events JSON in 3 plain-English sentences using only the given numbers:\n${serializedJson}`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    return (response.text ?? '').trim();
  };

  // 30 second timeout, retry once (2 attempts total)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const text = await Promise.race([
        callModelOnce(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Gemini summary timed out')),
            timeoutMs,
          );
        }),
      ]);
      if (timer) clearTimeout(timer);

      const cleaned = sanitizeSummaryDatesAndPrices(
        text.replace(/\s+/g, ' ').trim(),
      );
      if (!cleaned) {
        if (attempt === 0) continue;
        return {
          text: ruleBasedFallback,
          source: 'rule_based',
          ruleBasedText: ruleBasedFallback,
          error: 'Gemini returned an empty response; showing rule-based summary.',
        };
      }

      if (containsForbiddenAutopsyWords(cleaned)) {
        return {
          text: ruleBasedFallback,
          source: 'rule_based',
          ruleBasedText: ruleBasedFallback,
          error: 'Summary filtered by safety wording check; showing rule-based summary.',
        };
      }

      return {
        text: cleaned,
        source: 'gemini',
        ruleBasedText: ruleBasedFallback,
      };
    } catch (err: unknown) {
      if (timer) clearTimeout(timer);
      if (attempt === 0) {
        continue;
      }
      return {
        text: ruleBasedFallback,
        source: 'rule_based',
        ruleBasedText: ruleBasedFallback,
        error:
          err instanceof Error && err.message
            ? `${err.message}. Showing rule-based summary.`
            : 'Gemini summary unavailable; showing rule-based summary.',
      };
    }
  }

  return {
    text: ruleBasedFallback,
    source: 'rule_based',
    ruleBasedText: ruleBasedFallback,
  };
}

export async function fetchTokenAutopsy(
  rawAddress: unknown,
  options: {
    poolAddress?: string | null;
    skipGemini?: boolean;
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
    geminiOptions?: {
      apiKey?: string | null;
      timeoutMs?: number;
      generateImpl?: (jsonInput: string) => Promise<string>;
    };
  } = {},
): Promise<TokenAutopsyOutcome> {
  if (!isValidSolanaAddress(rawAddress)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please enter a valid Solana token mint address (32–44 Base58 characters).',
    };
  }

  if (
    options.poolAddress &&
    options.poolAddress.trim().length > 0 &&
    !isValidSolanaAddress(options.poolAddress)
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid Solana pool address parameter.',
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

  // Cache 5 minutes, retry once on 429
  const autopsyFetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: AUTOPSY_CACHE_TTL_MS,
    retryOn429: true,
    ...options.fetchOptions,
  };

  const now = options.now ?? new Date();
  const poolsUrl = buildTokenPoolsWithDexUrl(address, 1);
  const infoUrl = buildTokenInfoUrl(address);

  const [poolsRes, infoRes] = await Promise.all([
    fetchCoinGeckoEndpoint(poolsUrl, apiKey, autopsyFetchOpts),
    fetchCoinGeckoEndpoint(infoUrl, apiKey, autopsyFetchOpts),
  ]);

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
  const sortedPoolsByVolume = selectTopPoolsByVolume(allPools, 20);

  const requestedPoolAddr = options.poolAddress?.trim() || null;
  const selectedPool: PoolOverviewItem | null = requestedPoolAddr
    ? (allPools.find((p) => p.poolAddress === requestedPoolAddr) ?? {
        poolAddress: requestedPoolAddr,
        poolName: 'Selected Pool',
        dexId: 'solana',
        dexName: 'Solana DEX',
        poolCreatedAt: null,
        liquidityUsd: null,
        volume24hUsd: null,
        priceUsd: null,
        priceChange24hPct: null,
        baseTokenAddress: address,
        quoteTokenAddress: null,
      })
    : (sortedPoolsByVolume[0] ?? allPools[0] ?? null);

  const infoRoot = asRecord(infoRes.ok ? infoRes.data : null);
  const infoData = infoRoot ? asRecord(infoRoot.data) : null;
  const infoAttrs = infoData ? asRecord(infoData.attributes) : null;
  const tokenName = infoAttrs ? asNonEmptyString(infoAttrs.name) : null;
  const tokenSymbol = infoAttrs ? asNonEmptyString(infoAttrs.symbol) : null;
  const coingeckoCoinId = infoRes.ok ? extractCoinGeckoCoinId(infoRes.data) : null;

  if (!selectedPool) {
    const emptySummary =
      'No active Solana DEX liquidity pools were returned by CoinGecko for this token address.';
    return {
      ok: true,
      status: 200,
      data: {
        address,
        tokenName,
        tokenSymbol,
        coingeckoCoinId,
        poolAddress: '',
        poolName: 'No pool found',
        dexName: 'n/a',
        isQuoteToken: false,
        availablePools: [],
        historyDays: 0,
        earliestPoolAgeDays: null,
        patternLabel: 'Not enough data',
        patternTriggerText: 'No OHLCV candles available.',
        poolStatus: 'Too early to tell',
        statusTriggerText:
          'No daily candles available (at least 14 days required to compare 7-day average volume).',
        events: [],
        summary: {
          text: emptySummary,
          source: 'rule_based',
          ruleBasedText: emptySummary,
        },
        signals: {
          pools: 'unavailable',
          dailyOhlcv: 'unavailable',
          hourlyOhlcv: 'unavailable',
          migration: 'unavailable',
          news: 'unavailable',
        },
        fetchedAt: now.toISOString(),
      },
    };
  }

  const isQuoteToken = Boolean(
    selectedPool.quoteTokenAddress &&
      selectedPool.quoteTokenAddress.toLowerCase() === address.toLowerCase(),
  );
  const tokenParam = isQuoteToken ? address : undefined;

  const hourlyUrl = buildPoolHistoryOhlcvUrl(selectedPool.poolAddress, 'hour', {
    limit: 1000,
    token: tokenParam,
  });

  // Fetch paginated daily OHLCV (limit=1000 + before_timestamp up to pool creation or 730 days),
  // hourly OHLCV, migration map (for leader changes), and optional news in parallel
  const [dailyPaginatedRes, hourlyRes, migrationOutcome, newsRes] = await Promise.all([
    fetchPaginatedDailyPoolOhlcv(selectedPool.poolAddress, apiKey, {
      token: tokenParam,
      poolCreatedAt: selectedPool.poolCreatedAt,
      now,
      fetchOptions: autopsyFetchOpts,
    }),
    fetchCoinGeckoEndpoint(hourlyUrl, apiKey, autopsyFetchOpts),
    fetchTokenMigrationMap(address, {
      env: options.env,
      fetchOptions: autopsyFetchOpts,
      now,
    }),
    coingeckoCoinId
      ? fetchCoinGeckoEndpoint(
          buildAutopsyNewsUrl(coingeckoCoinId),
          apiKey,
          autopsyFetchOpts,
        )
      : Promise.resolve(null),
  ]);

  const dailyCandles = dailyPaginatedRes.ok
    ? dailyPaginatedRes.data.candles
    : [];

  const hourlyCandles = hourlyRes.ok
    ? parsePoolOhlcvHistory(
        hourlyRes.data,
        selectedPool.poolAddress,
        'hour',
        selectedPool.poolCreatedAt,
        now,
      ).candles
    : [];

  const historyDays = computeAutopsyHistoryDays(dailyCandles, hourlyCandles);
  const earliestPoolAgeDays = computeEarliestPoolAgeDays(
    allPools,
    now.getTime(),
  );

  const migrationSignal: 'ok' | 'unavailable' =
    migrationOutcome.ok && migrationOutcome.data.pools.some((p) => p.status === 'ok')
      ? 'ok'
      : 'unavailable';
  const migrationEvents: MigrationEvent[] = migrationOutcome.ok
    ? migrationOutcome.data.events
    : [];

  let newsSignal: 'ok' | 'unavailable' = 'unavailable';
  let newsArticles: AutopsyNewsArticle[] = [];
  let newsUnavailableReason: string | undefined;

  if (!coingeckoCoinId) {
    newsSignal = 'unavailable';
    newsUnavailableReason =
      'Token has no mapped CoinGecko coin_id in /info, so token-filtered /news is unavailable.';
  } else if (newsRes && newsRes.ok) {
    newsSignal = 'ok';
    newsArticles = parseCoinGeckoNewsPayload(newsRes.data);
  } else {
    newsSignal = 'unavailable';
    newsUnavailableReason =
      newsRes && !newsRes.ok
        ? newsRes.error
        : 'CoinGecko /news endpoint was unavailable.';
  }

  const rawEvents = detectAutopsyEventsFromCandles(dailyCandles, hourlyCandles);
  const {
    patternLabel,
    patternTriggerText,
    poolStatus,
    statusTriggerText,
  } = computePatternAndStatus(
    dailyCandles,
    hourlyCandles,
    rawEvents,
  );

  const poolsSignal: 'ok' | 'unavailable' =
    allPools.length > 0 ? 'ok' : 'unavailable';

  const events: AutopsyEventItem[] = rawEvents.map((ev, idx) => {
    const evidenceChecklist = buildEventEvidenceChecklist(
      ev.timestamp,
      allPools,
      poolsSignal,
      migrationEvents,
      migrationSignal,
      newsArticles,
      newsSignal,
      newsUnavailableReason,
      {
        nowMs: now.getTime(),
        earliestPoolAgeDays,
      },
    );

    const zoomWindow = buildZoomWindowForEvent(
      ev.timestamp,
      hourlyCandles,
      dailyCandles,
    );

    return {
      id: `autopsy_ev_${idx + 1}_${ev.type}_${ev.timestamp}`,
      type: ev.type,
      timeframe: ev.timeframe,
      timestamp: ev.timestamp,
      isoDate: ev.isoDate,
      priceBefore: ev.priceBefore,
      priceAfter: ev.priceAfter,
      pctChange: ev.pctChange,
      volumeMultiple: ev.volumeMultiple,
      severityScore: ev.severityScore,
      title: ev.title,
      evidenceChecklist,
      zoomWindow,
    };
  });

  const ruleBasedSummary = buildRuleBasedAutopsySummary({
    poolName: selectedPool.poolName,
    dexName: selectedPool.dexName,
    patternLabel,
    poolStatus,
    events,
  });

  const summary = options.skipGemini
    ? {
        text: ruleBasedSummary,
        source: 'rule_based' as const,
        ruleBasedText: ruleBasedSummary,
      }
    : await generateGeminiAutopsySummary(
        {
          poolName: selectedPool.poolName,
          dexName: selectedPool.dexName,
          patternLabel,
          poolStatus,
          events: events.map((ev) => ({
            type: ev.type,
            isoDate: formatAutopsyUtcDateTime(ev.timestamp),
            priceBefore: formatAutopsyPriceUsd(ev.priceBefore),
            priceAfter: formatAutopsyPriceUsd(ev.priceAfter),
            pctChange: ev.pctChange,
            volumeMultiple: ev.volumeMultiple,
            severityScore: ev.severityScore,
            evidenceChecklist: ev.evidenceChecklist.map((c) => ({
              label: c.label,
              status: c.status,
            })),
          })),
        },
        ruleBasedSummary,
        options.geminiOptions,
      );

  return {
    ok: true,
    status: 200,
    data: {
      address,
      tokenName,
      tokenSymbol,
      coingeckoCoinId,
      poolAddress: selectedPool.poolAddress,
      poolName: selectedPool.poolName,
      dexName: selectedPool.dexName,
      isQuoteToken,
      availablePools: sortedPoolsByVolume,
      historyDays,
      earliestPoolAgeDays,
      patternLabel,
      patternTriggerText,
      poolStatus,
      statusTriggerText,
      events,
      summary,
      signals: {
        pools: poolsSignal,
        dailyOhlcv: dailyPaginatedRes.ok && dailyCandles.length > 0 ? 'ok' : 'unavailable',
        hourlyOhlcv: hourlyRes.ok && hourlyCandles.length > 0 ? 'ok' : 'unavailable',
        migration: migrationSignal,
        news: newsSignal,
      },
      fetchedAt: now.toISOString(),
    },
  };
}
