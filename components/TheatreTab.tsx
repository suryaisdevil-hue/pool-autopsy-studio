'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRightLeft,
  Flame,
  Info,
  Loader2,
  Pause,
  Play,
  PlusCircle,
  SkipBack,
  SkipForward,
  TrendingDown,
  TrendingUp,
  VolumeX,
} from 'lucide-react';
import {
  computeChartPriceY,
  shouldDefaultLogScale,
  type OhlcvCandlePoint,
  type TokenOverviewPayload,
} from '@/lib/autopsy';
import {
  formatAutopsyPriceUsd,
  formatAutopsyUtcDateTime,
  type TokenAutopsyPayload,
} from '@/lib/forensicAutopsy';
import { formatPoolAddressTail } from '@/lib/migration';
import {
  buildTheatreTimelineEvents,
  hasEnoughTheatreEvents,
  NOT_ENOUGH_THEATRE_EVENTS_TEXT,
  resolveTheatreChartMarker,
  THEATRE_REPLAY_NOTE_TEXT,
  THEATRE_REPLAY_SUBTITLE_TEXT,
  THEATRE_SPEED_INTERVAL_MS,
  THEATRE_SPEED_OPTIONS,
  type TheatreEventKind,
  type TheatreReplayEvent,
  type TheatreSpeed,
} from '@/lib/theatre';

interface TheatreTabProps {
  overview: TokenOverviewPayload;
}

type TheatreLoadResult =
  | { status: 'success'; requestKey: string; data: TokenAutopsyPayload }
  | { status: 'error'; requestKey: string; message: string };

type TheatreLoadState =
  | { status: 'loading'; requestKey: string }
  | TheatreLoadResult;

function formatUsdCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  if (Math.abs(value) >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(value) >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

function getTheatreEventMeta(kind: TheatreEventKind): {
  badgeClass: string;
  markerColor: string;
  Icon: typeof Activity;
} {
  switch (kind) {
    case 'new_pool':
      return {
        badgeClass: 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200',
        markerColor: '#34d399',
        Icon: PlusCircle,
      };
    case 'leader_change':
      return {
        badgeClass: 'border-sky-500/50 bg-sky-950/60 text-sky-200',
        markerColor: '#38bdf8',
        Icon: ArrowRightLeft,
      };
    case 'volume_dried_up':
      return {
        badgeClass: 'border-slate-500/60 bg-slate-900 text-slate-200',
        markerColor: '#94a3b8',
        Icon: VolumeX,
      };
    case 'pump':
      return {
        badgeClass: 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200',
        markerColor: '#10b981',
        Icon: TrendingUp,
      };
    case 'crash':
      return {
        badgeClass: 'border-red-500/50 bg-red-950/60 text-red-200',
        markerColor: '#f87171',
        Icon: TrendingDown,
      };
    case 'volume_spike':
      return {
        badgeClass: 'border-amber-500/50 bg-amber-950/60 text-amber-200',
        markerColor: '#fbbf24',
        Icon: Flame,
      };
  }
}

async function fetchTheatreAutopsyClient(
  tokenAddr: string,
  poolAddr: string,
  reqKey: string,
  signal?: AbortSignal,
): Promise<TheatreLoadResult> {
  try {
    const params = new URLSearchParams();
    if (poolAddr) {
      params.set('pool', poolAddr);
    }
    // Always skip Gemini in Theatre tab: 100% rule-based replay only
    params.set('skipGemini', '1');
    const url = `/api/token/${encodeURIComponent(tokenAddr)}/autopsy?${params.toString()}`;

    const response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal,
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok || !parsed || !Array.isArray(parsed.events)) {
      const message =
        parsed && typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : `Theatre data endpoint returned HTTP ${response.status}.`;
      return { status: 'error', requestKey: reqKey, message };
    }

    return {
      status: 'success',
      requestKey: reqKey,
      data: parsed as unknown as TokenAutopsyPayload,
    };
  } catch (err: unknown) {
    return {
      status: 'error',
      requestKey: reqKey,
      message:
        err instanceof Error && err.message
          ? `Could not load Theatre replay data (${err.message}).`
          : 'Could not load Theatre replay data.',
    };
  }
}

interface TheatrePoolMiniChartProps {
  candles: OhlcvCandlePoint[];
  currentEvent: TheatreReplayEvent;
  poolName: string;
  dexName: string;
  poolAddress: string;
}

function TheatrePoolMiniChart({
  candles,
  currentEvent,
  poolName,
  dexName,
  poolAddress,
}: TheatrePoolMiniChartProps) {
  const [logScaleOverride, setLogScaleOverride] = useState<{
    key: string;
    value: boolean;
  } | null>(null);

  const priceBounds = useMemo(() => {
    if (!candles || candles.length === 0) {
      return { minPrice: 0, maxPrice: 1, seriesKey: poolAddress };
    }
    const closes = candles.map((c) => c.close).filter((v) => Number.isFinite(v));
    const minPrice = closes.length > 0 ? Math.min(...closes) : 0;
    const maxPrice = closes.length > 0 ? Math.max(...closes) : 1;
    const seriesKey = `${poolAddress}_${candles.length}_${minPrice}_${maxPrice}`;
    return { minPrice, maxPrice, seriesKey };
  }, [candles, poolAddress]);

  const defaultLogScale = shouldDefaultLogScale(
    priceBounds.minPrice,
    priceBounds.maxPrice,
  );
  const isLogScale =
    logScaleOverride && logScaleOverride.key === priceBounds.seriesKey
      ? logScaleOverride.value
      : defaultLogScale;

  if (!candles || candles.length === 0) {
    return (
      <div
        data-testid="theatre-mini-chart-empty"
        className="rounded-lg border border-slate-800 bg-[#0B0F14] p-4 text-xs text-slate-400"
      >
        No OHLCV price and volume candles available for {poolName} on {dexName} (
        {formatPoolAddressTail(poolAddress)}).
      </div>
    );
  }

  const width = 680;
  const height = 210;
  const padLeft = 18;
  const padRight = 18;
  const padTop = 18;
  const priceHeight = 110;
  const volTop = 144;
  const volHeight = 46;
  const plotWidth = width - padLeft - padRight;

  const { minPrice, maxPrice } = priceBounds;
  const maxVolume = Math.max(...candles.map((c) => c.volumeUsd), 1);

  const getX = (idx: number) => {
    if (candles.length <= 1) return padLeft + plotWidth / 2;
    return padLeft + (idx / (candles.length - 1)) * plotWidth;
  };

  const getPriceY = (price: number) =>
    computeChartPriceY(
      price,
      minPrice,
      maxPrice,
      padTop,
      priceHeight,
      isLogScale,
    );

  const linePoints = candles
    .map((c, idx) => `${getX(idx).toFixed(1)},${getPriceY(c.close).toFixed(1)}`)
    .join(' ');

  const areaPoints = `${getX(0).toFixed(1)},${(padTop + priceHeight).toFixed(1)} ${linePoints} ${getX(
    candles.length - 1,
  ).toFixed(1)},${(padTop + priceHeight).toFixed(1)}`;

  const markerResolution = resolveTheatreChartMarker(
    candles,
    currentEvent,
    poolAddress,
  );
  const closestIdx = Math.max(0, markerResolution.markerIndex);
  const markerCandle = candles[closestIdx] ?? candles[candles.length - 1];
  const markerX = getX(closestIdx);
  const markerY = getPriceY(markerCandle.close);
  const eventMeta = getTheatreEventMeta(currentEvent.kind);
  const barWidth = Math.max(
    2,
    Math.min(10, plotWidth / Math.max(candles.length * 1.35, 1)),
  );

  return (
    <div
      data-testid="theatre-mini-chart"
      className="space-y-2 rounded-xl border border-slate-800 bg-[#0B0F14] p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-slate-200">
            Inspected pool chart: {poolName} · {dexName} ·{' '}
            {formatPoolAddressTail(poolAddress)}
          </span>
          <span className="text-slate-600">·</span>
          <span className="font-mono text-slate-300" data-testid="theatre-chart-marker-readout">
            Marker ({formatAutopsyUtcDateTime(markerCandle.timestamp)}):{' '}
            <strong className="text-slate-100">
              {formatAutopsyPriceUsd(markerCandle.close)}
            </strong>{' '}
            · Vol{' '}
            <strong className="text-slate-100">
              {formatUsdCompact(markerCandle.volumeUsd)}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isLogScale && (
            <span
              data-testid="theatre-log-scale-active-label"
              className="rounded border border-emerald-500/40 bg-emerald-950/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300"
            >
              Log scale
            </span>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={isLogScale}
            data-testid="theatre-log-scale-toggle"
            onClick={() =>
              setLogScaleOverride({
                key: priceBounds.seriesKey,
                value: !isLogScale,
              })
            }
            className={`inline-flex min-h-[26px] items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
              isLogScale
                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                : 'border-slate-700 bg-[#111720] text-slate-300 hover:border-slate-600 hover:text-slate-100'
            }`}
          >
            <span>Log scale</span>
            <span className="opacity-80">{isLogScale ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </div>

      {markerResolution.markerNote && (
        <div
          data-testid="theatre-chart-marker-note"
          className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-xs font-medium text-amber-200"
        >
          <Info className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <span>{markerResolution.markerNote}</span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full select-none sm:h-48"
        role="img"
        aria-label={`Price and volume chart for ${poolName} with event marker at ${currentEvent.formattedDate}`}
      >
        <defs>
          <linearGradient id="theatrePriceFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Grid Lines */}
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
          y1={padTop + priceHeight}
          x2={width - padRight}
          y2={padTop + priceHeight}
          stroke="#334155"
        />

        {/* Price Area & Line */}
        <polygon points={areaPoints} fill="url(#theatrePriceFill)" />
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
          const barH = Math.max(2, (c.volumeUsd / maxVolume) * volHeight);
          const y = volTop + volHeight - barH;
          const isMarkerCandle = idx === closestIdx;
          return (
            <rect
              key={c.timestamp}
              x={x - barWidth / 2}
              y={y}
              width={barWidth}
              height={barH}
              rx={1}
              fill={isMarkerCandle ? eventMeta.markerColor : '#334155'}
              opacity={isMarkerCandle ? 1 : 0.75}
            />
          );
        })}

        {/* Event Moment Marker Line & Dot */}
        <g data-testid="theatre-chart-marker">
          <line
            x1={markerX}
            y1={padTop}
            x2={markerX}
            y2={volTop + volHeight}
            stroke={eventMeta.markerColor}
            strokeWidth="2"
            strokeDasharray="4 3"
          />
          <circle
            cx={markerX}
            cy={markerY}
            r="5.5"
            fill={eventMeta.markerColor}
            stroke="#0B0F14"
            strokeWidth="2"
          />
        </g>

        <text
          x={padLeft + 4}
          y={padTop + 11}
          fill="#94A3B8"
          fontSize="10"
          fontFamily="monospace"
        >
          {isLogScale ? 'PRICE (USD · Log scale)' : 'PRICE (USD)'}
        </text>
        <text
          x={padLeft + 4}
          y={volTop + 10}
          fill="#94A3B8"
          fontSize="10"
          fontFamily="monospace"
        >
          VOLUME (USD)
        </text>
      </svg>
    </div>
  );
}

export function TheatreTab({ overview }: TheatreTabProps) {
  const defaultPoolAddress = useMemo(() => {
    if (overview.pools.length === 0) return '';
    const sorted = [...overview.pools].sort(
      (a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0),
    );
    return sorted[0]?.poolAddress ?? '';
  }, [overview.pools]);

  const [poolSelection, setPoolSelection] = useState<{
    tokenAddress: string;
    poolAddress: string;
  }>({
    tokenAddress: overview.address,
    poolAddress: defaultPoolAddress,
  });

  const effectivePoolAddress =
    poolSelection.tokenAddress === overview.address && poolSelection.poolAddress
      ? poolSelection.poolAddress
      : defaultPoolAddress;

  const requestKey = `${overview.address}::${effectivePoolAddress}`;

  const [resultState, setResultState] = useState<TheatreLoadResult | null>(
    null,
  );
  const abortRef = useRef<AbortController | null>(null);

  // Scoped playback state tied to requestKey so changing token or pool resets step to 0 and pauses playback immediately
  const [playback, setPlayback] = useState<{
    requestKey: string;
    stepIndex: number;
    isPlaying: boolean;
    speed: TheatreSpeed;
  }>({
    requestKey,
    stepIndex: 0,
    isPlaying: false,
    speed: 1,
  });

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    void fetchTheatreAutopsyClient(
      overview.address,
      effectivePoolAddress,
      requestKey,
      controller.signal,
    ).then((res) => {
      if (controller.signal.aborted) return;
      setResultState(res);
    });

    return () => {
      controller.abort();
    };
  }, [overview.address, effectivePoolAddress, requestKey]);

  const activeLoadState = useMemo<TheatreLoadState>(
    () =>
      resultState && resultState.requestKey === requestKey
        ? resultState
        : { status: 'loading', requestKey },
    [resultState, requestKey],
  );

  const timelineEvents = useMemo<TheatreReplayEvent[]>(() => {
    if (activeLoadState.status !== 'success') return [];
    const data = activeLoadState.data;
    return buildTheatreTimelineEvents({
      migrationEvents: data.migrationEvents ?? data.keyMoments ?? [],
      autopsyEvents: data.events ?? [],
      inspectedPool: {
        poolAddress: data.poolAddress,
        poolName: data.poolName,
        dexName: data.dexName,
      },
    });
  }, [activeLoadState]);

  const totalSteps = timelineEvents.length;
  const enoughEvents = hasEnoughTheatreEvents(timelineEvents);

  const currentStepIndex =
    playback.requestKey === requestKey
      ? Math.min(Math.max(0, playback.stepIndex), Math.max(0, totalSteps - 1))
      : 0;
  const isPlaying =
    playback.requestKey === requestKey && enoughEvents
      ? playback.isPlaying
      : false;
  const currentSpeed: TheatreSpeed = playback.speed;

  // Interval timer for automatic replay stepping; always cleared on unmount, tab close, pause, or token/pool change
  useEffect(() => {
    if (!isPlaying || !enoughEvents || totalSteps < 3) {
      return undefined;
    }

    const intervalMs = THEATRE_SPEED_INTERVAL_MS[currentSpeed];
    const timerId = window.setInterval(() => {
      setPlayback((prev) => {
        if (prev.requestKey !== requestKey || !prev.isPlaying) {
          return prev;
        }
        const nextIdx = prev.stepIndex + 1;
        if (nextIdx >= totalSteps - 1) {
          return {
            ...prev,
            stepIndex: Math.max(0, totalSteps - 1),
            isPlaying: false,
          };
        }
        return {
          ...prev,
          stepIndex: nextIdx,
        };
      });
    }, intervalMs);

    return () => {
      window.clearInterval(timerId);
    };
  }, [isPlaying, enoughEvents, totalSteps, currentSpeed, requestKey]);

  const handlePlay = () => {
    if (!enoughEvents) return;
    setPlayback((prev) => {
      const baseIndex = prev.requestKey === requestKey ? prev.stepIndex : 0;
      const startIdx = baseIndex >= totalSteps - 1 ? 0 : baseIndex;
      return {
        requestKey,
        stepIndex: startIdx,
        isPlaying: true,
        speed: prev.speed,
      };
    });
  };

  const handlePause = () => {
    setPlayback((prev) => ({
      requestKey,
      stepIndex: prev.requestKey === requestKey ? prev.stepIndex : 0,
      isPlaying: false,
      speed: prev.speed,
    }));
  };

  const handleStepBack = () => {
    setPlayback((prev) => {
      const baseIndex = prev.requestKey === requestKey ? prev.stepIndex : 0;
      return {
        requestKey,
        stepIndex: Math.max(0, baseIndex - 1),
        isPlaying: false,
        speed: prev.speed,
      };
    });
  };

  const handleStepForward = () => {
    setPlayback((prev) => {
      const baseIndex = prev.requestKey === requestKey ? prev.stepIndex : 0;
      return {
        requestKey,
        stepIndex: Math.min(Math.max(0, totalSteps - 1), baseIndex + 1),
        isPlaying: false,
        speed: prev.speed,
      };
    });
  };

  const handleSelectStep = (idx: number) => {
    setPlayback((prev) => ({
      requestKey,
      stepIndex: Math.min(Math.max(0, idx), Math.max(0, totalSteps - 1)),
      isPlaying: false,
      speed: prev.speed,
    }));
  };

  const handleChangeSpeed = (speed: TheatreSpeed) => {
    setPlayback((prev) => ({
      requestKey,
      stepIndex: prev.requestKey === requestKey ? prev.stepIndex : 0,
      isPlaying: prev.requestKey === requestKey ? prev.isPlaying : false,
      speed,
    }));
  };

  if (activeLoadState.status === 'loading') {
    return (
      <section
        aria-label="Loading Theatre replay"
        data-testid="theatre-loading"
        className="rounded-xl border border-slate-800 bg-[#111720] p-6"
      >
        <div className="flex items-start gap-3.5">
          <Loader2
            className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-emerald-400"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">
              Building rule-based Theatre replay...
            </h2>
            <p className="text-xs text-slate-400">
              Assembling recorded pool launches, sustained leadership shifts, volume dry-ups, and
              top price and volume events in chronological order.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (activeLoadState.status === 'error') {
    return (
      <section
        role="alert"
        data-testid="theatre-error"
        className="rounded-xl border border-red-500/70 bg-red-950/50 p-6"
      >
        <div className="flex items-start gap-3">
          <AlertCircle
            className="mt-0.5 h-5 w-5 shrink-0 text-red-400"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-red-100">
              Theatre replay failed to load
            </h2>
            <p className="text-sm text-red-200">{activeLoadState.message}</p>
          </div>
        </div>
      </section>
    );
  }

  const data = activeLoadState.data;
  const chartCandles =
    data.dailyCandles && data.dailyCandles.length > 0
      ? data.dailyCandles
      : (data.hourlyCandles ?? []);
  const currentEvent =
    timelineEvents[currentStepIndex] ?? timelineEvents[0] ?? null;
  const progressPct =
    totalSteps > 0
      ? Math.round(((currentStepIndex + 1) / totalSteps) * 100)
      : 0;

  return (
    <section
      aria-label="Pool Autopsy Theatre Replay"
      data-testid="theatre-tab"
      className="space-y-5 rounded-xl border border-slate-800 bg-[#111720] p-4 sm:p-6"
    >
      {/* Header + Pool Selector */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-[#0B0F14] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-emerald-300">
            <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Chronological Event Replay</span>
            <span className="text-slate-500">·</span>
            <span className="font-mono text-slate-300">
              {data.poolName} · {data.dexName} ·{' '}
              {formatPoolAddressTail(data.poolAddress)}
            </span>
          </div>
          <p
            data-testid="theatre-replay-subtitle"
            className="text-xs font-medium text-slate-300"
          >
            {THEATRE_REPLAY_SUBTITLE_TEXT}
          </p>
        </div>

        {overview.pools.length > 1 && (
          <div className="flex flex-col gap-1 sm:items-end">
            <label
              htmlFor="theatre-pool-select"
              className="text-[11px] font-medium text-slate-400"
            >
              Inspected pool chart
            </label>
            <select
              id="theatre-pool-select"
              data-testid="theatre-pool-select"
              value={effectivePoolAddress || data.poolAddress}
              onChange={(e) =>
                setPoolSelection({
                  tokenAddress: overview.address,
                  poolAddress: e.target.value,
                })
              }
              className="min-h-[38px] max-w-xs rounded-lg border border-slate-700 bg-[#111720] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-none"
            >
              {overview.pools.map((p) => (
                <option key={p.poolAddress} value={p.poolAddress}>
                  {p.poolName} · {p.dexName} ·{' '}
                  {formatPoolAddressTail(p.poolAddress)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Fewer than 3 events guard */}
      {!enoughEvents || !currentEvent ? (
        <div
          data-testid="theatre-not-enough-events"
          className="rounded-xl border border-slate-800 bg-[#0B0F14] p-6 text-sm font-medium text-slate-200"
        >
          {NOT_ENOUGH_THEATRE_EVENTS_TEXT}
        </div>
      ) : (
        <>
          {/* Mobile-First Replay Controls + Step N of M + Progress Bar */}
          <div
            data-testid="theatre-controls-card"
            className="space-y-3.5 rounded-xl border border-slate-800 bg-[#0B0F14] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Play, Pause, Step back, Step forward */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="theatre-play-btn"
                  disabled={isPlaying}
                  onClick={handlePlay}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Play</span>
                </button>

                <button
                  type="button"
                  data-testid="theatre-pause-btn"
                  disabled={!isPlaying}
                  onClick={handlePause}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111720] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </button>

                <button
                  type="button"
                  data-testid="theatre-step-back-btn"
                  disabled={currentStepIndex <= 0}
                  onClick={handleStepBack}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111720] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Step back</span>
                </button>

                <button
                  type="button"
                  data-testid="theatre-step-forward-btn"
                  disabled={currentStepIndex >= totalSteps - 1}
                  onClick={handleStepForward}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111720] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>Step forward</span>
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {/* Speed Control (1x, 2x, 4x) */}
              <div
                role="group"
                aria-label="Replay speed"
                data-testid="theatre-speed-controls"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#111720] p-1"
              >
                <span className="px-2 text-[11px] font-medium text-slate-400">
                  Speed
                </span>
                {THEATRE_SPEED_OPTIONS.map((spd) => {
                  const isSelected = currentSpeed === spd;
                  return (
                    <button
                      key={spd}
                      type="button"
                      data-testid={`theatre-speed-${spd}x`}
                      aria-pressed={isSelected}
                      onClick={() => handleChangeSpeed(spd)}
                      className={`min-h-[30px] rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                        isSelected
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {spd}x
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step N of M + Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span
                  data-testid="theatre-step-counter"
                  className="font-mono font-semibold text-emerald-300 tabular-nums"
                >
                  Step {currentStepIndex + 1} of {totalSteps}
                </span>
                <span className="font-mono text-slate-400 tabular-nums">
                  {currentEvent.formattedDate}
                </span>
              </div>

              <div
                role="progressbar"
                aria-label="Theatre replay progress"
                aria-valuenow={currentStepIndex + 1}
                aria-valuemin={1}
                aria-valuemax={totalSteps}
                data-testid="theatre-progress-bar"
                className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Highlighted Current Event Spotlight + Small Inspected Pool Price & Volume Chart */}
          {(() => {
            const meta = getTheatreEventMeta(currentEvent.kind);
            const EventIcon = meta.Icon;

            return (
              <div
                data-testid="theatre-current-event"
                className="space-y-4 rounded-xl border border-emerald-500/50 bg-[#0B0F14] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-xs font-bold text-emerald-300 tabular-nums">
                      Step {currentStepIndex + 1} of {totalSteps}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                    >
                      <EventIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{currentEvent.categoryLabel}</span>
                    </span>
                  </div>

                  <span
                    data-testid="theatre-current-event-date"
                    className="font-mono text-xs font-semibold text-slate-200"
                  >
                    {currentEvent.formattedDate}
                  </span>
                </div>

                <p
                  data-testid="theatre-current-event-sentence"
                  className="text-sm font-medium leading-relaxed text-slate-100"
                >
                  {currentEvent.sentence}
                </p>

                <TheatrePoolMiniChart
                  candles={chartCandles}
                  currentEvent={currentEvent}
                  poolName={data.poolName}
                  dexName={data.dexName}
                  poolAddress={data.poolAddress}
                />
              </div>
            );
          })()}

          {/* Chronological Timeline List */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Chronological Replay Queue ({totalSteps} recorded events)
              </h3>
              <span className="text-xs text-slate-400">
                Tap any step to jump to that moment
              </span>
            </div>

            <ol
              data-testid="theatre-events-list"
              className="grid grid-cols-1 gap-2"
            >
              {timelineEvents.map((ev, idx) => {
                const isCurrent = idx === currentStepIndex;
                const meta = getTheatreEventMeta(ev.kind);
                const EventIcon = meta.Icon;

                return (
                  <li key={ev.id}>
                    <button
                      type="button"
                      data-testid={`theatre-event-step-${idx}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      onClick={() => handleSelectStep(idx)}
                      className={`flex w-full flex-col gap-1.5 rounded-xl border p-3.5 text-left transition-colors ${
                        isCurrent
                          ? 'border-emerald-500/70 bg-emerald-950/25 text-slate-100'
                          : 'border-slate-800 bg-[#0B0F14]/70 text-slate-300 hover:border-slate-700 hover:bg-[#0B0F14]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-mono text-xs font-bold tabular-nums ${
                              isCurrent ? 'text-emerald-300' : 'text-slate-400'
                            }`}
                          >
                            Step {idx + 1} of {totalSteps}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                          >
                            <EventIcon
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                            <span>{ev.categoryLabel}</span>
                          </span>
                        </div>

                        <span className="font-mono text-xs text-slate-300 tabular-nums">
                          {ev.formattedDate}
                        </span>
                      </div>

                      <p className="text-xs leading-relaxed text-slate-200 sm:text-sm">
                        {ev.sentence}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </>
      )}

      {/* Mandatory Non-Causal Replay Note */}
      <div
        data-testid="theatre-disclaimer-note"
        className="flex items-start gap-2.5 rounded-lg border border-slate-800/90 bg-[#0B0F14] p-3 text-xs leading-relaxed text-slate-300"
      >
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
          aria-hidden="true"
        />
        <p>{THEATRE_REPLAY_NOTE_TEXT}</p>
      </div>

      {/* Single Concise Attribution Line Below the Data */}
      <p
        data-testid="tab-coingecko-attribution"
        className="rounded-lg border border-slate-800/90 bg-[#0B0F14] px-4 py-2.5 text-xs text-slate-300"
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
    </section>
  );
}
