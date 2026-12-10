'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Calendar,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  EyeOff,
  Info,
  Loader2,
  PlusCircle,
  TrendingDown,
} from 'lucide-react';
import type { TokenOverviewPayload } from '@/lib/autopsy';
import {
  DEFAULT_VISIBLE_MIGRATION_EVENTS,
  formatMigrationHumanDate,
  getVisibleMigrationEvents,
  type MigrationDayBreakdown,
  type MigrationEvent,
  type MigrationMapPayload,
  type MigrationPoolSeries,
} from '@/lib/migration';
import { formatUsdCompact } from '@/lib/scoring';

interface MigrationMapTabProps {
  overview: TokenOverviewPayload;
}

type MigrationFetchState =
  | { status: 'loading' }
  | { status: 'success'; data: MigrationMapPayload }
  | { status: 'error'; message: string };

const POOL_COLORS = [
  '#10B981', // Emerald
  '#38BDF8', // Sky
  '#F59E0B', // Amber
  '#A855F7', // Purple
  '#F43F5E', // Rose
  '#22D3EE', // Cyan
] as const;

function formatPoolAddressSuffix(poolAddress: string): string {
  const trimmed = poolAddress.trim();
  return trimmed.length >= 4 ? `…${trimmed.slice(-4)}` : `…${trimmed}`;
}

async function fetchMigrationClient(
  address: string,
  signal?: AbortSignal,
): Promise<{ state: MigrationFetchState; lastDayIdx: number }> {
  try {
    const response = await fetch(
      `/api/token/${encodeURIComponent(address)}/migration`,
      {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal,
      },
    );

    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const msg =
        parsed && typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : `Failed to load volume migration map (HTTP ${response.status}).`;
      return {
        state: { status: 'error', message: msg },
        lastDayIdx: 0,
      };
    }

    if (!parsed || !Array.isArray(parsed.pools) || !Array.isArray(parsed.days)) {
      return {
        state: {
          status: 'error',
          message: 'Server returned an incomplete migration payload.',
        },
        lastDayIdx: 0,
      };
    }

    const payload = parsed as unknown as MigrationMapPayload;
    return {
      state: { status: 'success', data: payload },
      lastDayIdx: Math.max(0, payload.days.length - 1),
    };
  } catch (err: unknown) {
    return {
      state: {
        status: 'error',
        message:
          err instanceof Error && err.message
            ? `Could not load migration map (${err.message}).`
            : 'Could not load migration map.',
      },
      lastDayIdx: 0,
    };
  }
}

export function MigrationMapTab({ overview }: MigrationMapTabProps) {
  const [fetchState, setFetchState] = useState<MigrationFetchState>({
    status: 'loading',
  });
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(0);
  const [hiddenPools, setHiddenPools] = useState<Record<string, boolean>>({});
  const [showAllEvents, setShowAllEvents] = useState<boolean>(false);
  const [allEventsSectionOpen, setAllEventsSectionOpen] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void fetchMigrationClient(overview.address, controller.signal).then(
      (outcome) => {
        if (active) {
          setFetchState(outcome.state);
          setSelectedDayIndex(outcome.lastDayIdx);
          setHiddenPools({});
          setShowAllEvents(false);
          setAllEventsSectionOpen(false);
        }
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [overview.address]);

  const togglePoolVisibility = (poolAddress: string) => {
    setHiddenPools((prev) => ({
      ...prev,
      [poolAddress]: !prev[poolAddress],
    }));
  };

  if (fetchState.status === 'loading') {
    return (
      <section
        aria-label="Loading Migration Map"
        data-testid="migration-loading"
        className="flex h-72 flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-[#111720] p-6 text-sm text-slate-400"
      >
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" aria-hidden="true" />
        <span>
          Loading daily OHLCV volume series across the top 6 Solana pools by 24h volume...
        </span>
      </section>
    );
  }

  if (fetchState.status === 'error') {
    return (
      <section
        role="alert"
        data-testid="migration-error"
        className="flex items-start gap-3 rounded-xl border border-red-500/60 bg-red-950/40 p-6 text-sm text-red-100"
      >
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="font-semibold text-red-100">Migration Map unavailable</h2>
          <p className="text-xs leading-relaxed text-red-200">{fetchState.message}</p>
        </div>
      </section>
    );
  }

  const { pools, days, events } = fetchState.data;
  const keyMoments = Array.isArray(fetchState.data.keyMoments)
    ? fetchState.data.keyMoments
    : [];

  if (pools.length === 0 || days.length === 0) {
    return (
      <section
        data-testid="migration-empty"
        className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-6 text-sm text-amber-100"
      >
        No daily pool volume history was returned by CoinGecko for this token.
      </section>
    );
  }

  const clampedDayIndex = Math.min(
    Math.max(0, selectedDayIndex),
    Math.max(0, days.length - 1),
  );
  const selectedDay: MigrationDayBreakdown = days[clampedDayIndex];

  const colorByPool = new Map<string, string>();
  pools.forEach((p, idx) => {
    colorByPool.set(p.poolAddress, POOL_COLORS[idx % POOL_COLORS.length]);
  });

  const handleJumpToDate = (dateStr: string) => {
    const idx = days.findIndex((d) => d.date === dateStr);
    if (idx !== -1) {
      setSelectedDayIndex(idx);
    }
  };

  const visibleEvents = getVisibleMigrationEvents(
    events,
    showAllEvents,
    DEFAULT_VISIBLE_MIGRATION_EVENTS,
  );
  const hasMoreEventsThanDefault =
    events.length > DEFAULT_VISIBLE_MIGRATION_EVENTS;

  return (
    <div className="flex flex-col gap-6" data-testid="migration-map-tab">
      {/* Stacked Area Volume Share Chart + Interactive Legend + Day Scrubber */}
      <section
        aria-label="Volume migration stacked area chart"
        className="rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Compass className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>Daily Trading Volume Share Across Top Pools ({pools.length} pools)</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Tap any pool in the legend to hide or show its volume share, or tap any day on the
                chart to inspect exact daily volume breakdown.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {fetchState.data.earliestDate} → {fetchState.data.latestDate} ({days.length} days)
            </span>
          </div>

          {/* Interactive Legend with DEX Names + Coverage Line Per Pool */}
          <div
            role="group"
            aria-label="Toggle pool visibility in migration chart"
            data-testid="migration-legend"
            className="flex flex-wrap items-center gap-2"
          >
            {pools.map((pool, idx) => {
              const color = POOL_COLORS[idx % POOL_COLORS.length];
              const isHidden = Boolean(hiddenPools[pool.poolAddress]);
              const isUnavailable = pool.status === 'unavailable';
              const coverageDateStr = pool.dataFromDate
                ? `data from ${formatMigrationHumanDate(pool.dataFromDate)}`
                : 'no data returned';

              return (
                <button
                  key={pool.poolAddress}
                  type="button"
                  data-testid={`migration-legend-item-${idx}`}
                  aria-pressed={!isHidden}
                  onClick={() => togglePoolVisibility(pool.poolAddress)}
                  className={`inline-flex min-h-[44px] flex-col items-start justify-center gap-0.5 rounded-lg border px-3 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                    isHidden
                      ? 'border-slate-800 bg-[#0B0F14]/50 text-slate-500 opacity-60'
                      : 'border-slate-700/90 bg-[#0B0F14] text-slate-100 hover:border-slate-600'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: isHidden ? '#475569' : color }}
                      aria-hidden="true"
                    />
                    <span className="font-semibold">{pool.poolName}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-slate-300">{pool.dexName}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-slate-400">
                      {formatPoolAddressSuffix(pool.poolAddress)}
                    </span>
                    {isUnavailable && (
                      <span className="font-mono text-[11px] text-amber-300">(unavailable)</span>
                    )}
                    {isHidden ? (
                      <EyeOff className="h-3 w-3 text-slate-500" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    data-testid={`migration-legend-coverage-${idx}`}
                    className="pl-4 font-mono text-[11px] text-slate-400"
                  >
                    {coverageDateStr}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Stacked Area SVG Chart with Timeline Event Markers */}
          <StackedVolumeShareChart
            pools={pools}
            days={days}
            events={events}
            hiddenPools={hiddenPools}
            selectedDayIndex={clampedDayIndex}
            onSelectDayIndex={setSelectedDayIndex}
          />

          {/* Mandatory Gray = No Data Note, Earlier Periods Fewer Pools Note & Historical Liquidity Disclaimer Note under the chart */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0F14] px-3.5 py-2.5 text-xs text-slate-200">
              <div
                data-testid="migration-no-data-note"
                className="flex items-center gap-2.5"
              >
                <span
                  className="h-3 w-3 shrink-0 rounded-sm bg-slate-600"
                  aria-hidden="true"
                />
                <p className="font-medium leading-relaxed">
                  Gray = no data from CoinGecko for that period, not zero volume.
                </p>
              </div>
              <p
                data-testid="migration-fewer-pools-note"
                className="font-medium text-slate-300"
              >
                Earlier periods include fewer pools.
              </p>
            </div>

            <div
              data-testid="migration-liquidity-note"
              className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#0B0F14] p-3.5 text-xs text-slate-300"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <p className="leading-relaxed">
                This map shows trading volume migration. CoinGecko OHLCV does not provide historical
                liquidity, so liquidity changes are not shown.
              </p>
            </div>
          </div>

          {/* Day Slider for Mobile & Desktop Tap Readout */}
          <div className="space-y-2 rounded-xl border border-slate-800/90 bg-[#0B0F14]/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="migration-day-slider"
                className="text-xs font-semibold text-slate-200"
              >
                Inspect date on timeline
              </label>
              <span
                className="font-mono text-xs font-semibold text-emerald-300 tabular-nums"
                data-testid="migration-selected-date"
              >
                {selectedDay.date} UTC
              </span>
            </div>

            <input
              id="migration-day-slider"
              data-testid="migration-day-slider"
              type="range"
              min={0}
              max={Math.max(0, days.length - 1)}
              step={1}
              value={clampedDayIndex}
              onChange={(e) => setSelectedDayIndex(Number(e.target.value))}
              aria-label="Select date on volume migration timeline"
              className="h-2.5 w-full cursor-pointer accent-emerald-400"
            />

            <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
              <span>{days[0]?.date}</span>
              <span>
                Day {clampedDayIndex + 1} of {days.length}
              </span>
              <span>{days[days.length - 1]?.date}</span>
            </div>
          </div>

          {/* Tap Readout Per Day */}
          <div
            data-testid="migration-day-readout"
            className="space-y-3 rounded-xl border border-slate-800 bg-[#0B0F14] p-4"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-100">
                  Daily volume readout — {selectedDay.date}
                </span>
                <span
                  data-testid="migration-day-pools-included"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200 tabular-nums"
                >
                  {selectedDay.poolsWithDataCount ??
                    selectedDay.pools.filter((p) => p.hasData).length}{' '}
                  of {pools.length} pools included
                </span>
                {(selectedDay.poolsWithDataCount ??
                  selectedDay.pools.filter((p) => p.hasData).length) > 0 &&
                selectedDay.leaderPoolName ? (
                  <span className="font-mono text-xs text-emerald-300">
                    · Leader: {selectedDay.leaderPoolName} · {selectedDay.leaderDexName}
                    {selectedDay.leaderPoolAddress
                      ? ` · ${formatPoolAddressSuffix(selectedDay.leaderPoolAddress)}`
                      : ''}
                  </span>
                ) : (selectedDay.poolsWithDataCount ??
                    selectedDay.pools.filter((p) => p.hasData).length) === 0 ? (
                  <span className="font-mono text-xs text-slate-400">
                    · No tracked pool has data on this date
                  </span>
                ) : null}
              </div>
              <span className="font-mono text-xs text-slate-300 tabular-nums">
                Total tracked 24h volume:{' '}
                <strong className="text-slate-100">
                  {formatUsdCompact(selectedDay.totalVolumeUsd)}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {pools.map((pool, idx) => {
                const color = POOL_COLORS[idx % POOL_COLORS.length];
                const dayPool = selectedDay.pools.find(
                  (p) => p.poolAddress === pool.poolAddress,
                );
                const hasData = Boolean(dayPool?.hasData && dayPool.volumeUsd !== null);
                const volUsd = hasData ? (dayPool?.volumeUsd ?? 0) : null;
                const sharePct = dayPool?.sharePct ?? null;
                const isHidden = Boolean(hiddenPools[pool.poolAddress]);

                return (
                  <div
                    key={pool.poolAddress}
                    className={`flex items-center justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#111720]/70 px-3 py-2 text-xs ${
                      isHidden ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-sm"
                          style={{ backgroundColor: hasData ? color : '#64748B' }}
                          aria-hidden="true"
                        />
                        <span className="truncate font-semibold text-slate-100">
                          {pool.poolName} · {pool.dexName} ·{' '}
                          {formatPoolAddressSuffix(pool.poolAddress)}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {pool.dataFromDate
                          ? `data from ${formatMigrationHumanDate(pool.dataFromDate)}`
                          : 'no data'}
                      </div>
                    </div>

                    <div className="text-right font-mono whitespace-nowrap shrink-0 tabular-nums">
                      {!hasData || volUsd === null ? (
                        <>
                          <div className="font-semibold text-slate-400">No data</div>
                          <div className="text-[11px] text-slate-500">not included</div>
                        </>
                      ) : sharePct === null ? (
                        <>
                          <div className="font-semibold text-slate-400">No share</div>
                          <div className="text-[11px] text-slate-300">
                            {formatUsdCompact(volUsd)}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="font-semibold text-slate-100">
                            {sharePct.toFixed(1)}%
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {formatUsdCompact(volUsd)}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Key Moments Card (Up to 5 events in date order, always including every sustained leadership change) */}
      <section
        aria-label="Key moments"
        data-testid="migration-key-moments-card"
        className="rounded-xl border border-slate-800 bg-[#111720] p-4 sm:p-5"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Key moments ({keyMoments.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Up to 5 events in date order, always including every sustained leadership change (5
              consecutive days with ≥2 pools with data and ≥$1,000/day) and significant new pools
              (≥$5,000 peak daily volume and ≥5% 7-day average share).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400">
            <span className="text-emerald-300">New pool (≥5% 7d share)</span>
            <span>·</span>
            <span className="text-sky-300">Sustained leader change (5d run)</span>
          </div>
        </div>

        {!events.some((ev) => ev.type === 'leader_change') && (
          <div
            data-testid="migration-no-leader-change"
            className="mb-3 rounded-lg border border-slate-800 bg-[#0B0F14] px-3.5 py-2.5 text-xs font-medium text-slate-200"
          >
            Volume leadership did not change during this window.
          </div>
        )}

        {keyMoments.length === 0 ? (
          <p className="text-xs text-slate-400" data-testid="migration-key-moments-empty">
            No new-pool key moments met the $5,000 peak daily volume and 5% 7-day average share
            thresholds during this OHLCV window.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800/80" data-testid="migration-key-moments-list">
            {keyMoments.map((ev) => {
              const color = colorByPool.get(ev.poolAddress) ?? '#10B981';
              const isSelectedDate = selectedDay.date === ev.date;
              const delta = ev.volumeShareChangePct ?? 0;
              const deltaSign = delta >= 0 ? '+' : '';

              return (
                <li key={`km_${ev.id}`} className="py-3 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => handleJumpToDate(ev.date)}
                    className={`flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                      isSelectedDate
                        ? 'bg-emerald-950/30 text-slate-100'
                        : 'hover:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <EventIcon type={ev.type} />
                      <div className="space-y-0.5">
                        <p className="text-xs font-medium leading-relaxed text-slate-100 sm:text-sm">
                          {ev.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                          <span
                            className="inline-block h-2 w-2 rounded-sm"
                            style={{ backgroundColor: color }}
                            aria-hidden="true"
                          />
                          <span>{ev.poolName}</span>
                          <span>·</span>
                          <span>{ev.dexName}</span>
                          <span>·</span>
                          <span>{formatPoolAddressSuffix(ev.poolAddress)}</span>
                          <span>·</span>
                          <span>{formatEventTypeLabel(ev.type)}</span>
                          {typeof ev.volumeShareChangePct === 'number' && (
                            <>
                              <span>·</span>
                              <span className="text-emerald-300">
                                Δ share {deltaSign}
                                {delta.toFixed(1)}%
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 font-mono text-xs text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                      <Calendar className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>{ev.date}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Plain-English Full Timeline Event List ("All events (N)") collapsed by default */}
      <section
        aria-label="All events"
        data-testid="migration-events-list"
        className="rounded-xl border border-slate-800 bg-[#111720]"
      >
        <button
          type="button"
          data-testid="migration-all-events-toggle"
          aria-expanded={allEventsSectionOpen}
          onClick={() => setAllEventsSectionOpen((prev) => !prev)}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:text-emerald-300"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-slate-100">
              All events ({events.length})
            </span>
            <span className="font-mono text-xs text-slate-400">
              · New pools, leader changes &amp; volume dry-up events
            </span>
          </div>
          {allEventsSectionOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          )}
        </button>

        {allEventsSectionOpen && (
          <div
            data-testid="migration-all-events-expanded"
            className="border-t border-slate-800/80 px-4 py-3.5"
          >
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs text-slate-400">
                Computed deterministically by server rules from daily pool OHLCV volume series. Click
                any event to jump to that date on the chart.
              </p>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400">
                <span className="text-emerald-300">New pool</span>
                <span>·</span>
                <span className="text-sky-300">Leader change</span>
                <span>·</span>
                <span className="text-amber-300">Volume dried up (&lt;10% of 7d peak, ≥$5K peak)</span>
              </div>
            </div>

            {events.length === 0 ? (
              <p className="text-xs text-slate-400">
                No leadership changes or volume dry-up events occurred during this OHLCV window.
              </p>
            ) : (
              <div className="space-y-3">
                <ul className="divide-y divide-slate-800/80">
                  {visibleEvents.map((ev) => {
                    const color = colorByPool.get(ev.poolAddress) ?? '#10B981';
                    const isSelectedDate = selectedDay.date === ev.date;

                    return (
                      <li key={ev.id} className="py-2.5 first:pt-0 last:pb-0">
                        <button
                          type="button"
                          onClick={() => handleJumpToDate(ev.date)}
                          className={`flex min-h-[44px] w-full items-start justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                            isSelectedDate
                              ? 'bg-emerald-950/30 text-slate-100'
                              : 'hover:bg-slate-900/60'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <EventIcon type={ev.type} />
                            <div className="space-y-0.5">
                              <p className="text-xs font-medium leading-relaxed text-slate-100 sm:text-sm">
                                {ev.description}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                                <span
                                  className="inline-block h-2 w-2 rounded-sm"
                                  style={{ backgroundColor: color }}
                                  aria-hidden="true"
                                />
                                <span>{ev.poolName}</span>
                                <span>·</span>
                                <span>{ev.dexName}</span>
                                <span>·</span>
                                <span>{formatEventTypeLabel(ev.type)}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 font-mono text-xs text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                            <Calendar className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>{ev.date}</span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {hasMoreEventsThanDefault && (
                  <div className="flex items-center justify-between border-t border-slate-800/80 pt-3">
                    <span className="text-xs text-slate-400">
                      {showAllEvents
                        ? `Showing all ${events.length} events`
                        : `Showing the ${visibleEvents.length} most recent events of ${events.length}`}
                    </span>
                    <button
                      type="button"
                      data-testid="migration-show-all-events-btn"
                      onClick={() => setShowAllEvents((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-emerald-300 transition-colors hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
                    >
                      {showAllEvents ? 'Show 12 most recent events' : 'Show all events'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <p
        data-testid="tab-coingecko-attribution"
        className="rounded-lg border border-slate-800/90 bg-[#111720] px-3.5 py-2 text-xs text-slate-300"
      >
        <a
          href="https://www.coingecko.com/en/api/?utm_source=pool-autopsy-studio&utm_medium=referral"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="tab-coingecko-api-link"
          className="font-medium text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 transition-colors hover:text-emerald-200"
        >
          Powered by CoinGecko API
        </a>
        <span className="mx-1.5 text-slate-500" aria-hidden="true">
          ·
        </span>
        <a
          href="https://www.geckoterminal.com?utm_source=pool-autopsy-studio&utm_medium=referral"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="tab-geckoterminal-link"
          className="font-medium text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 transition-colors hover:text-emerald-200"
        >
          On-chain data provided by GeckoTerminal
        </a>
      </p>
    </div>
  );
}

function formatEventTypeLabel(type: MigrationEvent['type']): string {
  if (type === 'new_pool') return 'New pool';
  if (type === 'leader_change') return 'Volume leader change';
  return 'Volume dried up';
}

function EventIcon({ type }: { type: MigrationEvent['type'] }) {
  if (type === 'new_pool') {
    return (
      <PlusCircle
        className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
        aria-hidden="true"
      />
    );
  }
  if (type === 'leader_change') {
    return (
      <ArrowRightLeft
        className="mt-0.5 h-4 w-4 shrink-0 text-sky-400"
        aria-hidden="true"
      />
    );
  }
  return (
    <TrendingDown
      className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
      aria-hidden="true"
    />
  );
}

interface StackedVolumeShareChartProps {
  pools: MigrationPoolSeries[];
  days: MigrationDayBreakdown[];
  events: MigrationEvent[];
  hiddenPools: Record<string, boolean>;
  selectedDayIndex: number;
  onSelectDayIndex: (index: number) => void;
}

function StackedVolumeShareChart({
  pools,
  days,
  events,
  hiddenPools,
  selectedDayIndex,
  onSelectDayIndex,
}: StackedVolumeShareChartProps) {
  if (days.length === 0) return null;

  const width = 900;
  const height = 270;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 18;
  const plotHeight = 195;
  const markerStripY = padTop + plotHeight + 22;
  const plotWidth = width - padLeft - padRight;

  const visiblePools = pools.filter((p) => !hiddenPools[p.poolAddress]);

  const getX = (dayIdx: number) => {
    if (days.length <= 1) return padLeft + plotWidth / 2;
    return padLeft + (dayIdx / (days.length - 1)) * plotWidth;
  };

  const getY = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    return padTop + plotHeight - (clamped / 100) * plotHeight;
  };

  // Compute cumulative percentage bands [lowerPct, upperPct] per day among the pools that have data that day.
  // Use neutral gray ONLY for days when no tracked pool has data (poolsWithDataCount === 0).
  const bandsByPool = new Map<
    string,
    { dayIdx: number; lower: number; upper: number }[]
  >();
  for (const pool of visiblePools) {
    bandsByPool.set(pool.poolAddress, []);
  }

  const noDataDayIndices: number[] = [];

  for (let dayIdx = 0; dayIdx < days.length; dayIdx += 1) {
    const day = days[dayIdx];
    const poolsWithDataCount =
      day.poolsWithDataCount ?? day.pools.filter((p) => p.hasData).length;
    if (poolsWithDataCount === 0) {
      noDataDayIndices.push(dayIdx);
      continue;
    }

    let visibleTotalVol = 0;
    for (const pool of visiblePools) {
      const entry = day.pools.find((p) => p.poolAddress === pool.poolAddress);
      if (entry?.hasData && entry.volumeUsd !== null) {
        visibleTotalVol += entry.volumeUsd;
      }
    }

    let cumulativePct = 0;
    for (const pool of visiblePools) {
      const entry = day.pools.find((p) => p.poolAddress === pool.poolAddress);
      const vol = entry?.hasData && entry.volumeUsd !== null ? entry.volumeUsd : 0;
      const share = visibleTotalVol > 0 ? (vol / visibleTotalVol) * 100 : 0;
      const lower = cumulativePct;
      const upper = Math.min(100, cumulativePct + share);
      cumulativePct = upper;
      bandsByPool.get(pool.poolAddress)?.push({ dayIdx, lower, upper });
    }
  }

  const dayIndexByDate = new Map<string, number>();
  days.forEach((d, idx) => {
    dayIndexByDate.set(d.date, idx);
  });

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX =
      (e.clientX - rect.left - (padLeft / width) * rect.width) /
      ((plotWidth / width) * rect.width);
    const clampedRel = Math.max(0, Math.min(1, relX));
    const idx = Math.round(clampedRel * (days.length - 1));
    onSelectDayIndex(Math.min(Math.max(0, idx), days.length - 1));
  };

  const selectedX = getX(selectedDayIndex);

  return (
    <div
      className="overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F14] p-3"
      data-testid="migration-stacked-chart"
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        onClick={handleSvgClick}
        className="h-64 w-full cursor-crosshair select-none sm:h-72"
        role="img"
        aria-label="Stacked area chart of daily trading volume share per pool"
      >
        {/* Horizontal Y-Axis Gridlines (0%, 50%, 100%) */}
        {[0, 50, 100].map((pct) => {
          const y = getY(pct);
          return (
            <g key={pct}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#1E293B"
                strokeDasharray={pct === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 6}
                y={y + 4}
                textAnchor="end"
                fill="#64748B"
                fontSize="10"
                fontFamily="monospace"
              >
                {pct}%
              </text>
            </g>
          );
        })}

        {/* Neutral Gray "No Data" Bands ONLY for days when no tracked pool has data */}
        {noDataDayIndices.length > 0 && (
          <g data-testid="migration-chart-no-data">
            {noDataDayIndices.map((dayIdx) => {
              const xLeft =
                dayIdx === 0 ? padLeft : (getX(dayIdx - 1) + getX(dayIdx)) / 2;
              const nextHasData =
                dayIdx < days.length - 1 &&
                (days[dayIdx + 1]?.poolsWithDataCount ??
                  days[dayIdx + 1]?.pools.filter((p) => p.hasData).length ??
                  0) > 0;
              const xRight =
                dayIdx === days.length - 1
                  ? width - padRight
                  : nextHasData
                    ? getX(dayIdx + 1)
                    : (getX(dayIdx) + getX(dayIdx + 1)) / 2;
              return (
                <rect
                  key={`nodata_${days[dayIdx]?.date ?? dayIdx}`}
                  x={xLeft}
                  y={padTop}
                  width={Math.max(1, xRight - xLeft)}
                  height={plotHeight}
                  fill="#475569"
                  fillOpacity="0.55"
                >
                  <title>
                    {days[dayIdx]?.date}: No data from CoinGecko for any tracked pool (not zero volume)
                  </title>
                </rect>
              );
            })}
          </g>
        )}

        {/* Stacked Area Polygons (drawn across all days where at least one tracked pool has data) */}
        {visiblePools.map((pool) => {
          const origIdx = pools.findIndex((p) => p.poolAddress === pool.poolAddress);
          const color = POOL_COLORS[Math.max(0, origIdx) % POOL_COLORS.length];
          const band = bandsByPool.get(pool.poolAddress) ?? [];
          if (band.length === 0) return null;

          if (band.length === 1) {
            const b = band[0];
            const barWidth = Math.max(8, plotWidth / Math.max(1, days.length));
            const xCenter = getX(b.dayIdx);
            const xLeft = Math.max(padLeft, xCenter - barWidth / 2);
            const yTop = getY(b.upper);
            const yBottom = getY(b.lower);
            return (
              <g key={pool.poolAddress}>
                <rect
                  x={xLeft}
                  y={yTop}
                  width={Math.min(barWidth, width - padRight - xLeft)}
                  height={Math.max(0, yBottom - yTop)}
                  fill={color}
                  fillOpacity="0.62"
                  stroke={color}
                  strokeWidth="1"
                />
              </g>
            );
          }

          const topEdge = band
            .map((b) => `${getX(b.dayIdx).toFixed(1)},${getY(b.upper).toFixed(1)}`)
            .join(' ');
          const bottomEdge = [...band]
            .reverse()
            .map((b) => `${getX(b.dayIdx).toFixed(1)},${getY(b.lower).toFixed(1)}`)
            .join(' ');

          return (
            <g key={pool.poolAddress}>
              <polygon
                points={`${topEdge} ${bottomEdge}`}
                fill={color}
                fillOpacity="0.62"
                stroke={color}
                strokeWidth="1"
              />
            </g>
          );
        })}

        {/* Timeline Event Markers along bottom strip */}
        {events.map((ev) => {
          const dayIdx = dayIndexByDate.get(ev.date);
          if (dayIdx === undefined) return null;
          const x = getX(dayIdx);
          const markerColor =
            ev.type === 'new_pool'
              ? '#10B981'
              : ev.type === 'leader_change'
                ? '#38BDF8'
                : '#F59E0B';

          return (
            <g key={ev.id}>
              <line
                x1={x}
                y1={padTop}
                x2={x}
                y2={padTop + plotHeight}
                stroke={markerColor}
                strokeWidth="1"
                strokeDasharray="2 3"
                opacity="0.7"
              />
              <circle
                cx={x}
                cy={markerStripY}
                r="4"
                fill={markerColor}
                stroke="#0B0F14"
                strokeWidth="1.5"
              >
                <title>{ev.description}</title>
              </circle>
            </g>
          );
        })}

        {/* Selected Day Vertical Cursor Line */}
        <line
          x1={selectedX}
          y1={padTop}
          x2={selectedX}
          y2={padTop + plotHeight + 10}
          stroke="#F8FAFC"
          strokeWidth="1.5"
          strokeDasharray="3 3"
        />

        {/* Bottom Axis Labels */}
        <text
          x={padLeft}
          y={height - 6}
          fill="#94A3B8"
          fontSize="10"
          fontFamily="monospace"
        >
          {days[0]?.date} (Events: ● New pool · ● Leader change · ● Volume dried up)
        </text>
        <text
          x={width - padRight}
          y={height - 6}
          textAnchor="end"
          fill="#94A3B8"
          fontSize="10"
          fontFamily="monospace"
        >
          {days[days.length - 1]?.date}
        </text>
      </svg>
    </div>
  );
}
