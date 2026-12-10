'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  History,
  Info,
  Loader2,
} from 'lucide-react';
import {
  computeChartPriceY,
  shouldDefaultLogScale,
  type OhlcvCandlePoint,
  type OhlcvTimeframe,
  type PoolHistoryPayload,
  type PoolOverviewItem,
  type TokenOverviewPayload,
} from '@/lib/autopsy';
import { formatUsdCompact } from '@/lib/scoring';

interface TimeMachineTabProps {
  overview: TokenOverviewPayload;
}

type HistoryFetchState =
  | { status: 'loading' }
  | { status: 'success'; data: PoolHistoryPayload }
  | { status: 'error'; message: string };

function formatPriceUsd(price: number | null): string {
  if (price === null || !Number.isFinite(price)) return 'Unavailable';
  if (price >= 1) return `$${price.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(3)}`;
}

function formatPoolLiquidity(liquidityUsd: number | null): string {
  if (liquidityUsd === null || !Number.isFinite(liquidityUsd) || liquidityUsd <= 0) {
    return 'n/a';
  }
  return formatUsdCompact(liquidityUsd);
}

function formatDateReadable(isoOrEpochSec: string | number | null, includeTime: boolean): string {
  if (isoOrEpochSec === null) return 'Unavailable';
  const date =
    typeof isoOrEpochSec === 'number'
      ? new Date(isoOrEpochSec * 1000)
      : new Date(isoOrEpochSec);
  if (Number.isNaN(date.getTime())) return 'Unavailable';

  if (includeTime) {
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }
  return date.toISOString().slice(0, 10) + ' UTC';
}

function computeDaysSinceEarliestPool(
  candleTimestampSec: number,
  earliestPoolCreatedAt: string | null,
): string {
  if (!earliestPoolCreatedAt) return 'Unavailable (no pool creation timestamp)';
  const earliestMs = Date.parse(earliestPoolCreatedAt);
  if (!Number.isFinite(earliestMs)) return 'Unavailable';

  const diffDays = (candleTimestampSec * 1000 - earliestMs) / 86_400_000;
  if (diffDays >= 0) {
    if (diffDays < 1) {
      return `Day 0 (${Math.max(0, Math.round(diffDays * 24))}h after earliest top-20 pool)`;
    }
    return `${diffDays.toFixed(1)} days after earliest top-20 pool`;
  }
  return `${Math.abs(diffDays).toFixed(1)} days before earliest top-20 pool`;
}

async function fetchPoolHistoryClient(
  poolAddress: string,
  timeframe: OhlcvTimeframe,
  tokenAddress: string,
  poolCreatedAt: string | null,
  earliestPoolCreatedAt: string | null,
  signal?: AbortSignal,
): Promise<{ state: HistoryFetchState; lastIndex: number }> {
  try {
    const params = new URLSearchParams({
      timeframe,
      token: tokenAddress,
    });
    if (poolCreatedAt) {
      params.set('poolCreatedAt', poolCreatedAt);
    }
    if (earliestPoolCreatedAt) {
      params.set('earliestPoolCreatedAt', earliestPoolCreatedAt);
    }

    const response = await fetch(
      `/api/pool/${encodeURIComponent(poolAddress)}/history?${params.toString()}`,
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
          : `Failed to load pool history (HTTP ${response.status}).`;
      return {
        state: { status: 'error', message: msg },
        lastIndex: 0,
      };
    }

    if (!parsed || !Array.isArray(parsed.candles)) {
      return {
        state: {
          status: 'error',
          message: 'Server returned an incomplete pool OHLCV payload.',
        },
        lastIndex: 0,
      };
    }

    const payload = parsed as unknown as PoolHistoryPayload;
    return {
      state: { status: 'success', data: payload },
      lastIndex: Math.max(0, payload.candles.length - 1),
    };
  } catch (err: unknown) {
    return {
      state: {
        status: 'error',
        message:
          err instanceof Error && err.message
            ? `Could not load pool history (${err.message}).`
            : 'Could not load pool history.',
      },
      lastIndex: 0,
    };
  }
}

export function TimeMachineTab({ overview }: TimeMachineTabProps) {
  const defaultPoolAddress =
    overview.primaryPoolAddress ?? overview.pools[0]?.poolAddress ?? '';

  const [selectedPoolAddress, setSelectedPoolAddress] = useState<string>(defaultPoolAddress);
  const [timeframe, setTimeframe] = useState<OhlcvTimeframe>('day');
  const [historyState, setHistoryState] = useState<HistoryFetchState>({ status: 'loading' });
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [allPoolsOpen, setAllPoolsOpen] = useState<boolean>(false);

  // Sync selected pool when token overview changes
  const activePoolAddress =
    overview.pools.some((p) => p.poolAddress === selectedPoolAddress)
      ? selectedPoolAddress
      : defaultPoolAddress;

  const activePool: PoolOverviewItem | null =
    overview.pools.find((p) => p.poolAddress === activePoolAddress) ??
    overview.pools[0] ??
    null;

  const earliestPool = overview.earliestPool;
  const activePoolCreatedAt = activePool?.poolCreatedAt ?? null;

  useEffect(() => {
    if (!activePoolAddress) return;
    let active = true;
    const controller = new AbortController();

    void fetchPoolHistoryClient(
      activePoolAddress,
      timeframe,
      overview.address,
      activePoolCreatedAt,
      earliestPool?.poolCreatedAt ?? null,
      controller.signal,
    ).then((outcome) => {
      if (active) {
        setHistoryState(outcome.state);
        setSelectedIndex(outcome.lastIndex);
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    activePoolAddress,
    timeframe,
    overview.address,
    activePoolCreatedAt,
    earliestPool?.poolCreatedAt,
  ]);

  const handlePoolChange = (nextPoolAddr: string) => {
    setSelectedPoolAddress(nextPoolAddr);
    setHistoryState({ status: 'loading' });
  };

  const handleTimeframeChange = (nextTf: OhlcvTimeframe) => {
    if (nextTf === timeframe) return;
    setTimeframe(nextTf);
    setHistoryState({ status: 'loading' });
  };

  if (overview.pools.length === 0) {
    return (
      <section
        aria-label="Time Machine"
        data-testid="time-machine-empty-pools"
        className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-6 text-sm text-amber-100"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="font-semibold text-amber-100">No Solana DEX pools available</h2>
            <p className="text-xs leading-relaxed text-amber-200/90">
              CoinGecko did not return any active liquidity pools for this token address, so
              historical OHLCV candles cannot be plotted.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const candles: OhlcvCandlePoint[] =
    historyState.status === 'success' ? historyState.data.candles : [];
  const clampedIndex =
    candles.length > 0 ? Math.min(Math.max(0, selectedIndex), candles.length - 1) : 0;
  const selectedCandle: OhlcvCandlePoint | null = candles[clampedIndex] ?? null;

  return (
    <div className="flex flex-col gap-6" data-testid="time-machine-tab">
      {/* Earliest Pool Banner + Historical Data Coverage Note */}
      <section
        aria-label="Earliest pool creation and CoinGecko data coverage"
        className="rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5" data-testid="earliest-pool-marker">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Earliest pool among the top 20 by volume</span>
            </div>
            {earliestPool ? (
              <>
                <div className="font-mono text-base font-bold text-slate-50 tabular-nums sm:text-lg">
                  {formatDateReadable(earliestPool.poolCreatedAt, true)}
                </div>
                <div className="font-mono text-xs text-slate-400">
                  Pool: <span className="text-slate-200">{earliestPool.poolName}</span> · DEX:{' '}
                  <span className="text-slate-200">{earliestPool.dexName}</span> ·{' '}
                  <span className="break-all">{earliestPool.poolAddress}</span>
                </div>
                <p className="text-xs text-slate-400">
                  Note: Based on the top 20 pools by 24h volume returned by CoinGecko; older or
                  smaller pools may exist.
                </p>
              </>
            ) : (
              <div className="text-xs text-slate-400">
                Pool creation timestamp unavailable across returned pools.
              </div>
            )}
          </div>

          <div className="space-y-1.5 md:border-l md:border-slate-800 md:pl-5" data-testid="coingecko-coverage-note">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>CoinGecko historical data coverage</span>
            </div>
            {historyState.status === 'success' ? (
              <p className="text-xs leading-relaxed text-slate-300">
                {historyState.data.coverageNote}
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-slate-400">
                Loading OHLCV candle window from CoinGecko Pro API...
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Time Machine Interactive Chart & Time Slider Card */}
      <section
        aria-label="Pool OHLCV Time Machine"
        className="rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-5">
          {/* Controls Row: Pool Selector + Timeframe Toggle */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1 space-y-1.5">
              <label
                htmlFor="pool-select"
                className="block text-xs font-medium text-slate-300"
              >
                Inspecting pool ({overview.pools.length} discovered)
              </label>
              <select
                id="pool-select"
                data-testid="pool-select"
                value={activePoolAddress}
                onChange={(e) => handlePoolChange(e.target.value)}
                className="min-h-[44px] w-full max-w-xl rounded-lg border border-slate-700 bg-[#0B0F14] px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-none"
              >
                {overview.pools.map((pool) => (
                  <option key={pool.poolAddress} value={pool.poolAddress}>
                    {pool.poolName} · {pool.dexName} · Liq{' '}
                    {formatPoolLiquidity(pool.liquidityUsd)} · Vol{' '}
                    {pool.volume24hUsd !== null ? formatUsdCompact(pool.volume24hUsd) : 'N/A'}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-400">Candle interval:</span>
              <div
                role="group"
                aria-label="OHLCV timeframe"
                className="inline-flex rounded-lg border border-slate-800 bg-[#0B0F14] p-1"
              >
                <button
                  type="button"
                  data-testid="timeframe-day-btn"
                  aria-pressed={timeframe === 'day'}
                  onClick={() => handleTimeframeChange('day')}
                  className={`min-h-[44px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    timeframe === 'day'
                      ? 'bg-slate-800 text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Daily (1D)
                </button>
                <button
                  type="button"
                  data-testid="timeframe-hour-btn"
                  aria-pressed={timeframe === 'hour'}
                  onClick={() => handleTimeframeChange('hour')}
                  className={`min-h-[44px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    timeframe === 'hour'
                      ? 'bg-slate-800 text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Hourly (1H)
                </button>
              </div>
            </div>
          </div>

          {/* Loading State */}
          {historyState.status === 'loading' && (
            <div
              className="flex h-72 flex-col items-center justify-center gap-3 rounded-xl border border-slate-800/80 bg-[#0B0F14]/70 p-6 text-sm text-slate-400"
              data-testid="time-machine-loading"
            >
              <Loader2 className="h-6 w-6 animate-spin text-emerald-400" aria-hidden="true" />
              <span>Loading {timeframe === 'day' ? 'daily' : 'hourly'} OHLCV candles...</span>
            </div>
          )}

          {/* Error State */}
          {historyState.status === 'error' && (
            <div
              role="alert"
              data-testid="time-machine-error"
              className="flex items-start gap-3 rounded-xl border border-red-500/60 bg-red-950/40 p-5 text-sm text-red-100"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">OHLCV history unavailable</p>
                <p className="text-xs leading-relaxed text-red-200">{historyState.message}</p>
              </div>
            </div>
          )}

          {/* Empty Candles State */}
          {historyState.status === 'success' && candles.length === 0 && (
            <div
              data-testid="time-machine-no-candles"
              className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5 text-xs text-amber-200"
            >
              No OHLCV candles were returned by CoinGecko for this pool on the {timeframe} timeframe.
            </div>
          )}

          {/* Populated Time Machine Readout, Slider, and Price/Volume Chart */}
          {historyState.status === 'success' && selectedCandle && (
            <div className="space-y-6">
              {/* Selected Date Readout Strip */}
              <dl
                data-testid="selected-candle-readout"
                className="grid grid-cols-1 gap-4 rounded-xl border border-slate-800 bg-[#0B0F14] p-4 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div className="space-y-1">
                  <dt className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Clock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Selected snapshot date</span>
                  </dt>
                  <dd
                    className="font-mono text-sm font-semibold text-slate-100 tabular-nums"
                    data-testid="selected-date-value"
                  >
                    {formatDateReadable(selectedCandle.timestamp, timeframe === 'hour')}
                  </dd>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Candle {clampedIndex + 1} of {candles.length}
                  </div>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs text-slate-400">Close price (USD)</dt>
                  <dd
                    className="font-mono text-base font-bold text-emerald-300 tabular-nums"
                    data-testid="selected-price-value"
                  >
                    {formatPriceUsd(selectedCandle.close)}
                  </dd>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    H: {formatPriceUsd(selectedCandle.high)} · L: {formatPriceUsd(selectedCandle.low)}
                  </div>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs text-slate-400">
                    {timeframe === 'day' ? 'Daily' : 'Hourly'} volume (USD)
                  </dt>
                  <dd
                    className="font-mono text-base font-bold text-slate-100 tabular-nums"
                    data-testid="selected-volume-value"
                  >
                    {formatUsdCompact(selectedCandle.volumeUsd)}
                  </dd>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Open: {formatPriceUsd(selectedCandle.open)}
                  </div>
                </div>

                <div className="space-y-1">
                  <dt className="flex items-center gap-1.5 text-xs text-slate-400">
                    <History className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                    <span>Days since earliest pool among top 20 by volume</span>
                  </dt>
                  <dd
                    className="font-mono text-sm font-semibold text-amber-200 tabular-nums"
                    data-testid="selected-days-since-earliest"
                  >
                    {computeDaysSinceEarliestPool(
                      selectedCandle.timestamp,
                      earliestPool?.poolCreatedAt ?? activePool?.poolCreatedAt ?? null,
                    )}
                  </dd>
                  {earliestPool && (
                    <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                      Earliest top-20 pool: {earliestPool.poolCreatedAt.slice(0, 10)} (older/smaller pools may exist)
                    </div>
                  )}
                </div>
              </dl>

              {/* Draggable Time Slider */}
              <div className="space-y-2 rounded-xl border border-slate-800/90 bg-[#0B0F14]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="time-machine-slider"
                    className="text-xs font-semibold text-slate-200"
                  >
                    Time Machine scrubber — drag to inspect any historical candle
                  </label>
                  <span className="font-mono text-xs text-emerald-300 tabular-nums">
                    {formatDateReadable(selectedCandle.timestamp, timeframe === 'hour')}
                  </span>
                </div>

                <input
                  id="time-machine-slider"
                  data-testid="time-machine-slider"
                  type="range"
                  min={0}
                  max={Math.max(0, candles.length - 1)}
                  step={1}
                  value={clampedIndex}
                  onChange={(e) => setSelectedIndex(Number(e.target.value))}
                  aria-label="Time Machine historical date slider"
                  className="h-2.5 w-full cursor-pointer accent-emerald-400"
                />

                <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>
                    Oldest candle: {formatDateReadable(candles[0]?.timestamp ?? null, false)}
                  </span>
                  {earliestPool && (
                    <span className="hidden text-amber-300/90 sm:inline">
                      Earliest pool among top 20 by volume: {earliestPool.poolCreatedAt.slice(0, 10)}
                    </span>
                  )}
                  <span>
                    Latest candle:{' '}
                    {formatDateReadable(candles[candles.length - 1]?.timestamp ?? null, false)}
                  </span>
                </div>
              </div>

              {/* Price & Volume Interactive SVG Chart */}
              <PriceVolumeChart
                candles={candles}
                selectedIndex={clampedIndex}
                onSelectIndex={setSelectedIndex}
                earliestPoolCreatedAt={earliestPool?.poolCreatedAt ?? null}
              />
            </div>
          )}
        </div>
      </section>

      {/* All Discovered Pools Table: collapsed by default with visible count and chevron */}
      <section
        aria-label="All discovered pools for this token"
        data-testid="all-pools-section"
        className="rounded-xl border border-slate-800 bg-[#111720]"
      >
        <button
          type="button"
          data-testid="all-pools-toggle"
          aria-expanded={allPoolsOpen}
          onClick={() => setAllPoolsOpen((prev) => !prev)}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:text-emerald-300"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Database className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="text-sm font-semibold text-slate-100">
              All discovered pools ({overview.pools.length})
            </span>
            {earliestPool && (
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                · Earliest top-20 pool: {earliestPool.poolName} ({earliestPool.poolCreatedAt.slice(0, 10)})
              </span>
            )}
          </div>
          {allPoolsOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          )}
        </button>

        {allPoolsOpen && (
          <div
            data-testid="all-pools-expanded-content"
            className="border-t border-slate-800/80 px-4 py-3.5"
          >
            <p className="mb-3 text-xs text-slate-400">
              Returned by GET /api/token/{overview.address.slice(0, 6)}.../overview. Click any row to
              load its OHLCV history in the Time Machine above.
            </p>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 font-medium text-slate-400">
                    <th className="py-2 pr-3">Pool &amp; address</th>
                    <th className="py-2 pr-3">DEX</th>
                    <th className="py-2 pr-3">Created at (UTC)</th>
                    <th className="py-2 pr-3 text-right">Liquidity (USD)</th>
                    <th className="py-2 pl-3 text-right">24h volume (USD)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {overview.pools.map((pool) => {
                    const isSelected = pool.poolAddress === activePoolAddress;
                    const isEarliest =
                      earliestPool && pool.poolAddress === earliestPool.poolAddress;

                    return (
                      <tr
                        key={pool.poolAddress}
                        onClick={() => handlePoolChange(pool.poolAddress)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-emerald-950/30 text-slate-100'
                            : 'text-slate-300 hover:bg-slate-900/60'
                        }`}
                      >
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-100">{pool.poolName}</span>
                            {isEarliest && (
                              <span className="font-mono text-[11px] font-medium text-amber-300">
                                · Earliest pool among top 20 by volume
                              </span>
                            )}
                            {isSelected && (
                              <span className="font-mono text-[11px] font-medium text-emerald-300">
                                · Active in chart
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {pool.poolAddress}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-200">{pool.dexName}</td>
                        <td className="py-2.5 pr-3 font-mono text-slate-300 tabular-nums">
                          {pool.poolCreatedAt
                            ? formatDateReadable(pool.poolCreatedAt, false)
                            : 'Unavailable'}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-medium text-slate-100 tabular-nums">
                          {formatPoolLiquidity(pool.liquidityUsd)}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono font-medium text-slate-100 tabular-nums">
                          {pool.volume24hUsd !== null
                            ? formatUsdCompact(pool.volume24hUsd)
                            : 'Unavailable'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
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

interface PriceVolumeChartProps {
  candles: OhlcvCandlePoint[];
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  earliestPoolCreatedAt: string | null;
}

function PriceVolumeChart({
  candles,
  selectedIndex,
  onSelectIndex,
  earliestPoolCreatedAt,
}: PriceVolumeChartProps) {
  const [logScaleOverride, setLogScaleOverride] = useState<{
    key: string;
    value: boolean;
  } | null>(null);

  if (candles.length === 0) return null;

  const width = 900;
  const height = 300;
  const padLeft = 16;
  const padRight = 16;
  const padTop = 18;
  const priceHeight = 165;
  const volTop = 205;
  const volHeight = 72;
  const plotWidth = width - padLeft - padRight;

  const closes = candles.map((c) => c.close);
  const minPrice = Math.min(...closes);
  const maxPrice = Math.max(...closes);
  const seriesKey = `${candles.length}_${candles[0]?.timestamp ?? 0}_${candles[candles.length - 1]?.timestamp ?? 0}_${minPrice}_${maxPrice}`;
  const defaultLogScale = shouldDefaultLogScale(minPrice, maxPrice);
  const isLogScale =
    logScaleOverride && logScaleOverride.key === seriesKey
      ? logScaleOverride.value
      : defaultLogScale;

  const maxVol = Math.max(...candles.map((c) => c.volumeUsd), 1);

  const getX = (idx: number) => {
    if (candles.length <= 1) return padLeft + plotWidth / 2;
    return padLeft + (idx / (candles.length - 1)) * plotWidth;
  };

  const getPriceY = (price: number) =>
    computeChartPriceY(price, minPrice, maxPrice, padTop, priceHeight, isLogScale);

  const linePoints = candles
    .map((c, idx) => `${getX(idx).toFixed(1)},${getPriceY(c.close).toFixed(1)}`)
    .join(' ');

  const areaPoints = `${getX(0).toFixed(1)},${(padTop + priceHeight).toFixed(1)} ${linePoints} ${getX(
    candles.length - 1,
  ).toFixed(1)},${(padTop + priceHeight).toFixed(1)}`;

  const selectedX = getX(selectedIndex);
  const selectedCandle = candles[selectedIndex] ?? candles[candles.length - 1];
  const selectedY = getPriceY(selectedCandle.close);

  // Check if earliestPoolCreatedAt falls within the candle timestamp window
  let earliestPoolMarkerX: number | null = null;
  if (earliestPoolCreatedAt && candles.length > 1) {
    const earliestSec = Math.floor(Date.parse(earliestPoolCreatedAt) / 1000);
    const startSec = candles[0].timestamp;
    const endSec = candles[candles.length - 1].timestamp;
    if (Number.isFinite(earliestSec) && earliestSec >= startSec && earliestSec <= endSec && endSec > startSec) {
      const ratio = (earliestSec - startSec) / (endSec - startSec);
      earliestPoolMarkerX = padLeft + ratio * plotWidth;
    }
  }

  const barWidth = Math.max(2, Math.min(12, plotWidth / Math.max(candles.length * 1.35, 1)));

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const idx = Math.round(relX * (candles.length - 1));
    onSelectIndex(Math.min(Math.max(0, idx), candles.length - 1));
  };

  return (
    <div className="space-y-2" data-testid="price-volume-chart">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          Price range:{' '}
          <strong className="font-mono text-slate-200 tabular-nums">
            {formatPriceUsd(minPrice)}
          </strong>{' '}
          to{' '}
          <strong className="font-mono text-slate-200 tabular-nums">
            {formatPriceUsd(maxPrice)}
          </strong>
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Peak candle volume:{' '}
            <strong className="font-mono text-slate-200 tabular-nums">
              {formatUsdCompact(maxVol)}
            </strong>
          </span>
          {isLogScale && (
            <span
              data-testid="time-machine-log-scale-active-label"
              className="rounded border border-emerald-500/40 bg-emerald-950/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300"
            >
              Log scale
            </span>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={isLogScale}
            data-testid="time-machine-log-scale-toggle"
            onClick={() =>
              setLogScaleOverride({ key: seriesKey, value: !isLogScale })
            }
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors ${
              isLogScale
                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                : 'border-slate-700 bg-[#111720] text-slate-300 hover:border-slate-600 hover:text-slate-100'
            }`}
          >
            <span>Log scale</span>
            <span className="text-[11px] opacity-80">
              {isLogScale ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F14] p-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          onClick={handleSvgClick}
          className="h-64 w-full cursor-crosshair select-none sm:h-72"
          role="img"
          aria-label="Historical price line and volume bar chart"
        >
          <defs>
            <linearGradient id="tmPriceFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid Lines */}
          <line
            x1={padLeft}
            y1={padTop}
            x2={width - padRight}
            y2={padTop}
            stroke="#1E293B"
            strokeDasharray="3 3"
          />
          <line
            x1={padLeft}
            y1={padTop + priceHeight / 2}
            x2={width - padRight}
            y2={padTop + priceHeight / 2}
            stroke="#1E293B"
            strokeDasharray="3 3"
          />
          <line
            x1={padLeft}
            y1={padTop + priceHeight}
            x2={width - padRight}
            y2={padTop + priceHeight}
            stroke="#334155"
          />

          {/* Earliest Pool Creation Marker Line (when within chart window) */}
          {earliestPoolMarkerX !== null && (
            <g>
              <line
                x1={earliestPoolMarkerX}
                y1={padTop}
                x2={earliestPoolMarkerX}
                y2={volTop + volHeight}
                stroke="#F59E0B"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
              <text
                x={Math.min(width - 190, Math.max(padLeft + 4, earliestPoolMarkerX + 6))}
                y={padTop + 12}
                fill="#FCD34D"
                fontSize="11"
                fontFamily="monospace"
              >
                Earliest pool among top 20
              </text>
            </g>
          )}

          {/* Price Area & Line */}
          <polygon points={areaPoints} fill="url(#tmPriceFill)" />
          <polyline
            fill="none"
            stroke="#34D399"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={linePoints}
          />

          {/* Volume Bars */}
          {candles.map((c, idx) => {
            const x = getX(idx);
            const barH = Math.max(2, (c.volumeUsd / maxVol) * volHeight);
            const y = volTop + volHeight - barH;
            const isSelected = idx === selectedIndex;
            return (
              <rect
                key={c.timestamp}
                x={x - barWidth / 2}
                y={y}
                width={barWidth}
                height={barH}
                rx={1}
                fill={isSelected ? '#34D399' : '#334155'}
                opacity={isSelected ? 1 : 0.75}
              />
            );
          })}

          {/* Selected Scrubber Cursor Line & Point */}
          <line
            x1={selectedX}
            y1={padTop}
            x2={selectedX}
            y2={volTop + volHeight}
            stroke="#E2E8F0"
            strokeWidth="1.25"
            strokeDasharray="3 3"
          />
          <circle
            cx={selectedX}
            cy={selectedY}
            r="5"
            fill="#10B981"
            stroke="#0B0F14"
            strokeWidth="2"
          />

          {/* Labels */}
          <text
            x={padLeft + 4}
            y={padTop + 12}
            fill="#94A3B8"
            fontSize="11"
            fontFamily="monospace"
          >
            {isLogScale ? 'PRICE (USD · Log scale)' : 'PRICE (USD)'}
          </text>
          <text
            x={padLeft + 4}
            y={volTop + 10}
            fill="#94A3B8"
            fontSize="11"
            fontFamily="monospace"
          >
            VOLUME (USD)
          </text>
        </svg>
      </div>
    </div>
  );
}
