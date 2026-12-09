import type { OhlcvCandlePoint } from './autopsy.ts';
import {
  containsForbiddenAutopsyWords,
  formatAutopsyEventPriceMove,
  formatAutopsyUtcDateTime,
  type AutopsyEventItem,
  type AutopsyEventType,
} from './forensicAutopsy.ts';
import {
  formatMigrationHumanDate,
  formatPoolAddressTail,
  type MigrationEvent,
} from './migration.ts';

export const MIN_THEATRE_EVENTS = 3;
export const NOT_ENOUGH_THEATRE_EVENTS_TEXT = 'Not enough events to replay.';
export const THEATRE_REPLAY_SUBTITLE_TEXT =
  'Includes pool and leadership events plus up to 5 top price and volume events of the inspected pool.';
export const THEATRE_REPLAY_NOTE_TEXT =
  'Replay of recorded events in time order. It cannot prove why they happened.';
export const HOW_TO_READ_THEATRE_DESCRIPTION =
  'Replay recorded pool launches, sustained volume leadership shifts, volume dry-ups, and top price and volume events in chronological order alongside the inspected pool chart.';

export type TheatreSpeed = 1 | 2 | 4;

export const THEATRE_SPEED_OPTIONS: readonly TheatreSpeed[] = [1, 2, 4];

export const THEATRE_SPEED_INTERVAL_MS: Record<TheatreSpeed, number> = {
  1: 2400,
  2: 1200,
  4: 600,
};

export type TheatreEventKind =
  | 'new_pool'
  | 'leader_change'
  | 'volume_dried_up'
  | 'pump'
  | 'crash'
  | 'volume_spike';

export interface TheatreReplayEvent {
  id: string;
  kind: TheatreEventKind;
  categoryLabel: string;
  timestamp: number;
  formattedDate: string;
  sentence: string;
  poolAddress: string;
  poolName: string;
  dexName: string;
  poolTail: string;
  source: 'migration' | 'autopsy';
}

export interface TheatreChartMarkerResolution {
  markerIndex: number;
  isFallbackAtFirstCandle: boolean;
  markerNote: string | null;
}

const FORBIDDEN_WORDS_REPLACE_REGEX =
  /\b(rug\s*pull|rug-pull|rugged|rug|scam|scammed|fraud|fraudulent|insider|insiders|collapse|collapsed|collapses|collapsing)\b/gi;

function sanitizeTheatreSentence(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!containsForbiddenAutopsyWords(cleaned)) {
    return cleaned;
  }
  return cleaned
    .replace(FORBIDDEN_WORDS_REPLACE_REGEX, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatTheatreCategoryLabel(kind: TheatreEventKind): string {
  switch (kind) {
    case 'new_pool':
      return 'New pool';
    case 'leader_change':
      return 'Sustained leadership change';
    case 'volume_dried_up':
      return 'Volume dried up';
    case 'pump':
      return 'Pump';
    case 'crash':
      return 'Crash';
    case 'volume_spike':
      return 'Volume spike';
  }
}

function formatAutopsyTypeHumanLabel(type: AutopsyEventType): string {
  switch (type) {
    case 'crash':
      return 'Crash';
    case 'pump':
      return 'Pump';
    case 'volume_spike':
      return 'Volume spike';
    case 'volume_dried_up':
      return 'Volume dried up';
  }
}

/**
 * Ensures a MigrationEvent description includes the last 4 characters of pool
 * addresses (`(…XXXX)`) while preserving the exact sentence and numbers
 * computed by Migration Map.
 */
export function formatMigrationTheatreSentence(ev: MigrationEvent): string {
  let desc = (ev.description || '').trim();
  const toTail = formatPoolAddressTail(ev.poolAddress || '');

  if (ev.poolAddress && !desc.includes(`(${toTail})`)) {
    const toPhrase = `${ev.poolName} on ${ev.dexName}`;
    if (desc.includes(toPhrase)) {
      desc = desc.replace(toPhrase, `${toPhrase} (${toTail})`);
    } else if (desc.length > 0) {
      desc = `${desc.replace(/\.$/, '')} (${toTail}).`;
    }
  }

  if (ev.fromPoolAddress && ev.fromPoolName && ev.fromDexName) {
    const fromTail = formatPoolAddressTail(ev.fromPoolAddress);
    if (!desc.includes(`(${fromTail})`)) {
      const fromPhrase = `${ev.fromPoolName} on ${ev.fromDexName}`;
      if (desc.includes(fromPhrase)) {
        desc = desc.replace(fromPhrase, `${fromPhrase} (${fromTail})`);
      }
    }
  }

  return sanitizeTheatreSentence(desc);
}

/**
 * Formats an AutopsyEventItem (`pump`, `crash`, `volume_spike`, `volume_dried_up`)
 * reusing the exact same numbers, labeled price-move definitions, and severity
 * score shown in Autopsy and the Copy report, including the last 4 characters
 * of the inspected pool address (`(…XXXX)`).
 */
export function formatAutopsyTheatreSentence(
  ev: AutopsyEventItem,
  inspectedPool: {
    poolAddress: string;
    poolName: string;
    dexName: string;
  },
): string {
  const typeLabel = formatAutopsyTypeHumanLabel(ev.type);
  const dateStr = formatAutopsyUtcDateTime(ev.timestamp);
  const priceMoveLabeled = formatAutopsyEventPriceMove(ev);
  const volStr = `${ev.volumeMultiple.toFixed(2)}x`;
  const poolTail = formatPoolAddressTail(inspectedPool.poolAddress || '');
  const poolName = inspectedPool.poolName || 'Pool';
  const dexName = inspectedPool.dexName || 'Solana DEX';

  const sentence = `${typeLabel} in ${poolName} on ${dexName} (${poolTail}) on ${dateStr}: ${priceMoveLabeled} (${volStr} volume multiple, severity ${ev.severityScore}/100 (app-computed score)).`;
  return sanitizeTheatreSentence(sentence);
}

function eventKindSortPriority(kind: TheatreEventKind): number {
  switch (kind) {
    case 'new_pool':
      return 1;
    case 'leader_change':
      return 2;
    case 'pump':
      return 3;
    case 'crash':
      return 4;
    case 'volume_spike':
      return 5;
    case 'volume_dried_up':
      return 6;
  }
}

function toUtcDayKey(timestampSec: number): string {
  if (!Number.isFinite(timestampSec) || timestampSec <= 0) return '';
  return new Date(timestampSec * 1000).toISOString().slice(0, 10);
}

/**
 * Builds a chronological list of Theatre replay events from already-computed
 * Migration Map events (`new_pool`, `leader_change`, `volume_dried_up`) and
 * Autopsy events (`pump`, `crash`, `volume_spike`, `volume_dried_up`), sorted
 * by date and time (ascending).
 */
export function buildTheatreTimelineEvents(params: {
  migrationEvents?: readonly MigrationEvent[];
  autopsyEvents?: readonly AutopsyEventItem[];
  inspectedPool: {
    poolAddress: string;
    poolName: string;
    dexName: string;
  };
}): TheatreReplayEvent[] {
  const { migrationEvents = [], autopsyEvents = [], inspectedPool } = params;
  const combined: TheatreReplayEvent[] = [];
  const seenVolumeDriedUpPoolDay = new Set<string>();

  for (const ev of migrationEvents) {
    if (
      ev.type !== 'new_pool' &&
      ev.type !== 'leader_change' &&
      ev.type !== 'volume_dried_up'
    ) {
      continue;
    }

    const poolTail = formatPoolAddressTail(ev.poolAddress || '');
    const formattedDate = ev.date
      ? formatMigrationHumanDate(ev.date)
      : formatAutopsyUtcDateTime(ev.timestamp);
    const sentence = formatMigrationTheatreSentence(ev);

    if (ev.type === 'volume_dried_up') {
      const dayKey = ev.date || toUtcDayKey(ev.timestamp);
      seenVolumeDriedUpPoolDay.add(
        `${(ev.poolAddress || '').toLowerCase()}::${dayKey}`,
      );
    }

    combined.push({
      id: `theatre_mig_${ev.id}`,
      kind: ev.type,
      categoryLabel: formatTheatreCategoryLabel(ev.type),
      timestamp: ev.timestamp,
      formattedDate,
      sentence,
      poolAddress: ev.poolAddress,
      poolName: ev.poolName,
      dexName: ev.dexName,
      poolTail,
      source: 'migration',
    });
  }

  const inspectedPoolTail = formatPoolAddressTail(
    inspectedPool.poolAddress || '',
  );

  for (const ev of autopsyEvents) {
    if (
      ev.type !== 'pump' &&
      ev.type !== 'crash' &&
      ev.type !== 'volume_spike' &&
      ev.type !== 'volume_dried_up'
    ) {
      continue;
    }

    if (ev.type === 'volume_dried_up') {
      const dayKey = toUtcDayKey(ev.timestamp);
      const dedupeKey = `${(inspectedPool.poolAddress || '').toLowerCase()}::${dayKey}`;
      if (seenVolumeDriedUpPoolDay.has(dedupeKey)) {
        continue;
      }
      seenVolumeDriedUpPoolDay.add(dedupeKey);
    }

    const formattedDate = formatAutopsyUtcDateTime(ev.timestamp);
    const sentence = formatAutopsyTheatreSentence(ev, inspectedPool);

    combined.push({
      id: `theatre_aut_${ev.id}`,
      kind: ev.type,
      categoryLabel: formatTheatreCategoryLabel(ev.type),
      timestamp: ev.timestamp,
      formattedDate,
      sentence,
      poolAddress: inspectedPool.poolAddress,
      poolName: inspectedPool.poolName,
      dexName: inspectedPool.dexName,
      poolTail: inspectedPoolTail,
      source: 'autopsy',
    });
  }

  combined.sort((a, b) => {
    if (a.timestamp !== b.timestamp) {
      return a.timestamp - b.timestamp;
    }
    const prioDiff =
      eventKindSortPriority(a.kind) - eventKindSortPriority(b.kind);
    if (prioDiff !== 0) {
      return prioDiff;
    }
    return a.id.localeCompare(b.id);
  });

  return combined;
}

export function hasEnoughTheatreEvents(
  events: readonly TheatreReplayEvent[],
): boolean {
  return events.length >= MIN_THEATRE_EVENTS;
}

/**
 * Finds the index of the candle in `candles` whose timestamp is closest to
 * `targetTimestamp`. Returns -1 when `candles` is empty.
 */
export function findClosestCandleIndex(
  candles: readonly OhlcvCandlePoint[],
  targetTimestamp: number,
): number {
  if (candles.length === 0) return -1;
  let bestIdx = 0;
  let bestDiff = Math.abs(candles[0].timestamp - targetTimestamp);

  for (let i = 1; i < candles.length; i += 1) {
    const diff = Math.abs(candles[i].timestamp - targetTimestamp);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Resolves the chart marker position and explanatory note for Theatre replay:
 * - If the event happened before the inspected pool's first chart candle, OR
 *   belongs to a different pool than the inspected pool, places the marker at
 *   the first candle (`index = 0`) and returns a visible note explaining why.
 * - Otherwise places the marker at the closest candle with `markerNote = null`.
 */
export function resolveTheatreChartMarker(
  candles: readonly OhlcvCandlePoint[],
  currentEvent: Pick<TheatreReplayEvent, 'timestamp' | 'poolAddress'>,
  inspectedPoolAddress: string,
): TheatreChartMarkerResolution {
  if (candles.length === 0) {
    return {
      markerIndex: -1,
      isFallbackAtFirstCandle: false,
      markerNote: null,
    };
  }

  const firstCandle = candles[0];
  const isBeforeChartStart = currentEvent.timestamp < firstCandle.timestamp;

  const eventPoolNorm = (currentEvent.poolAddress || '').trim().toLowerCase();
  const inspectedPoolNorm = (inspectedPoolAddress || '').trim().toLowerCase();
  const isDifferentPool =
    eventPoolNorm.length > 0 &&
    inspectedPoolNorm.length > 0 &&
    eventPoolNorm !== inspectedPoolNorm;

  if (isBeforeChartStart || isDifferentPool) {
    const notes: string[] = [];
    if (isBeforeChartStart) {
      const startDateStr = formatAutopsyUtcDateTime(firstCandle.timestamp);
      notes.push(
        `This event happened before this pool's chart data starts (${startDateStr})`,
      );
    }
    if (isDifferentPool) {
      const eventTail = formatPoolAddressTail(currentEvent.poolAddress || '');
      const chartTail = formatPoolAddressTail(inspectedPoolAddress || '');
      notes.push(
        `Event from pool (${eventTail}); chart shows pool (${chartTail})`,
      );
    }
    return {
      markerIndex: 0,
      isFallbackAtFirstCandle: true,
      markerNote: notes.join(' · '),
    };
  }

  return {
    markerIndex: Math.max(
      0,
      findClosestCandleIndex(candles, currentEvent.timestamp),
    ),
    isFallbackAtFirstCandle: false,
    markerNote: null,
  };
}
