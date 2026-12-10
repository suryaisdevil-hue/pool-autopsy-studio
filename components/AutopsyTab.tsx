'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Flame,
  HelpCircle,
  Loader2,
  Microscope,
  MinusCircle,
  RefreshCw,
  Share2,
  TrendingDown,
  TrendingUp,
  VolumeX,
} from 'lucide-react';
import {
  computeChartPriceY,
  shouldDefaultLogScale,
  type TokenOverviewPayload,
} from '@/lib/autopsy';
import {
  buildAutopsyShareOnXUrl,
  buildAutopsyTokenStoryReport,
  formatAutopsyEventPriceMove,
  formatAutopsyPriceUsd,
  formatAutopsyUtcDateTime,
  formatEarliestKnownPoolAge,
  type AutopsyEventItem,
  type AutopsyEventType,
  type AutopsyPatternLabel,
  type AutopsyPoolStatus,
  type EvidenceCheckStatus,
  type TokenAutopsyPayload,
} from '@/lib/forensicAutopsy';

import type { WalletProfileData } from '@/lib/holders';

interface AutopsyTabProps {
  overview: TokenOverviewPayload;
  openWalletProfile?: WalletProfileData | null;
}

type AutopsyLoadResult =
  | { status: 'success'; requestKey: string; data: TokenAutopsyPayload }
  | { status: 'error'; requestKey: string; message: string };

type AutopsyLoadState =
  | { status: 'loading'; requestKey: string }
  | AutopsyLoadResult;

function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  if (Math.abs(value) >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(value) >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

function formatTokenPriceUsd(price: number | null | undefined): string {
  return formatAutopsyPriceUsd(price);
}

function formatPoolTail(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 4) return trimmed;
  return `…${trimmed.slice(-4)}`;
}

function formatEventTimestamp(timestampSec: number): string {
  return formatAutopsyUtcDateTime(timestampSec);
}

function formatShortAxisTime(timestampSec: number): string {
  return formatAutopsyUtcDateTime(timestampSec);
}

function getEventTypeMeta(type: AutopsyEventType): {
  label: string;
  badgeClass: string;
  borderClass: string;
  markerColor: string;
  Icon: typeof TrendingDown;
} {
  switch (type) {
    case 'crash':
      return {
        label: 'Crash',
        badgeClass: 'border-red-500/50 bg-red-950/60 text-red-200',
        borderClass: 'border-red-500/60',
        markerColor: '#f87171',
        Icon: TrendingDown,
      };
    case 'pump':
      return {
        label: 'Pump',
        badgeClass: 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200',
        borderClass: 'border-emerald-500/60',
        markerColor: '#34d399',
        Icon: TrendingUp,
      };
    case 'volume_spike':
      return {
        label: 'Volume spike',
        badgeClass: 'border-amber-500/50 bg-amber-950/60 text-amber-200',
        borderClass: 'border-amber-500/60',
        markerColor: '#fbbf24',
        Icon: Flame,
      };
    case 'volume_dried_up':
      return {
        label: 'Volume dried up',
        badgeClass: 'border-slate-500/60 bg-slate-900 text-slate-200',
        borderClass: 'border-slate-500/60',
        markerColor: '#94a3b8',
        Icon: VolumeX,
      };
  }
}

function getPatternBadgeStyle(pattern: AutopsyPatternLabel): string {
  switch (pattern) {
    case 'Sharp pump, then large pullback':
      return 'border-red-500/50 bg-red-950/60 text-red-200';
    case 'Sharp pump, pullback (recovered)':
      return 'border-amber-500/50 bg-amber-950/60 text-amber-200';
    case 'Volume spikes, price range-bound':
      return 'border-sky-500/50 bg-sky-950/60 text-sky-200';
    case 'Gradual decline':
      return 'border-amber-500/50 bg-amber-950/60 text-amber-200';
    case 'Volume dried up':
      return 'border-slate-500/60 bg-slate-900 text-slate-200';
    case 'Stable':
      return 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200';
    case 'Not enough data':
      return 'border-slate-700 bg-slate-900/80 text-slate-300';
  }
}

function getStatusBadgeStyle(status: AutopsyPoolStatus): string {
  switch (status) {
    case 'Rising':
      return 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200';
    case 'Steady':
      return 'border-teal-500/50 bg-teal-950/60 text-teal-200';
    case 'Declining':
      return 'border-amber-500/50 bg-amber-950/60 text-amber-200';
    case 'Dried up':
      return 'border-slate-500/60 bg-slate-900 text-slate-300';
    case 'Too early to tell':
      return 'border-sky-500/50 bg-sky-950/60 text-sky-200';
  }
}

function getEvidenceStatusMeta(status: EvidenceCheckStatus): {
  badgeClass: string;
  Icon: typeof CheckCircle2;
} {
  switch (status) {
    case 'Found':
      return {
        badgeClass: 'border-amber-500/50 bg-amber-950/60 text-amber-200',
        Icon: CheckCircle2,
      };
    case 'Not found':
      return {
        badgeClass: 'border-slate-700 bg-slate-900 text-slate-300',
        Icon: MinusCircle,
      };
    case 'Unavailable':
      return {
        badgeClass: 'border-slate-700/80 bg-slate-950 text-slate-400',
        Icon: HelpCircle,
      };
    case 'Not informative':
      return {
        badgeClass: 'border-sky-500/40 bg-sky-950/40 text-sky-200',
        Icon: HelpCircle,
      };
  }
}

async function fetchAutopsyClient(
  tokenAddr: string,
  poolAddr: string,
  reqKey: string,
  options: { retrySummary?: boolean; skipGemini?: boolean },
  signal?: AbortSignal,
): Promise<AutopsyLoadResult> {
  try {
    const params = new URLSearchParams();
    if (poolAddr) {
      params.set('pool', poolAddr);
    }
    if (options.retrySummary) {
      params.set('retrySummary', '1');
    }
    if (options.skipGemini) {
      params.set('skipGemini', '1');
    }
    const query = params.toString();
    const url = `/api/token/${encodeURIComponent(tokenAddr)}/autopsy${
      query ? `?${query}` : ''
    }`;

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
          : `Autopsy endpoint returned HTTP ${response.status}.`;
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
          ? `Could not load forensic autopsy (${err.message}).`
          : 'Could not load forensic autopsy.',
    };
  }
}

function ZoomedEventChart({ event }: { event: AutopsyEventItem }) {
  const [logScaleOverride, setLogScaleOverride] = useState<{
    key: string;
    value: boolean;
  } | null>(null);
  const candles = event.zoomWindow.candles;
  const typeMeta = getEventTypeMeta(event.type);

  const priceBounds = useMemo(() => {
    if (!candles || candles.length === 0) {
      return { minPrice: 0, maxPrice: 1, seriesKey: event.id };
    }
    const prices = candles.map((c) => c.close).filter((v) => Number.isFinite(v));
    const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
    const maxPrice = prices.length > 0 ? Math.max(...prices) : 1;
    const seriesKey = `${event.id}_${candles.length}_${minPrice}_${maxPrice}`;
    return { minPrice, maxPrice, seriesKey };
  }, [candles, event.id]);

  const defaultLogScale = shouldDefaultLogScale(
    priceBounds.minPrice,
    priceBounds.maxPrice,
  );
  const isLogScale =
    logScaleOverride && logScaleOverride.key === priceBounds.seriesKey
      ? logScaleOverride.value
      : defaultLogScale;

  const chartGeometry = useMemo(() => {
    if (!candles || candles.length === 0) return null;

    const width = 680;
    const height = 270;
    const padLeft = 58;
    const padRight = 18;
    const padTop = 26;
    const priceBottom = 160;
    const volTop = 182;
    const volBottom = 240;

    const plotWidth = width - padLeft - padRight;
    const priceHeight = priceBottom - padTop;
    const volHeight = volBottom - volTop;

    const prices = candles.map((c) => c.close).filter((v) => Number.isFinite(v));
    const volumes = candles
      .map((c) => c.volumeUsd)
      .filter((v) => Number.isFinite(v) && v >= 0);

    const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
    const maxPrice = prices.length > 0 ? Math.max(...prices) : 1;
    const maxVolume = volumes.length > 0 ? Math.max(...volumes, 1) : 1;

    const count = candles.length;
    const xForIndex = (idx: number) =>
      count <= 1 ? padLeft + plotWidth / 2 : padLeft + (idx / (count - 1)) * plotWidth;

    const yForPrice = (price: number) =>
      computeChartPriceY(price, minPrice, maxPrice, padTop, priceHeight, isLogScale);

    const points = candles.map((candle, idx) => {
      const x = xForIndex(idx);
      const yPrice = yForPrice(candle.close);
      const safeVol = Number.isFinite(candle.volumeUsd) ? Math.max(0, candle.volumeUsd) : 0;
      const vRatio = maxVolume > 0 ? Math.min(1, Math.max(0, safeVol / maxVolume)) : 0;
      const barH = Math.max(2, vRatio * volHeight);
      const yVol = volBottom - barH;
      return {
        candle,
        idx,
        x,
        yPrice,
        yVol,
        barH,
      };
    });

    // Locate closest candle to event.timestamp
    let eventIdx = 0;
    let bestDiff = Infinity;
    candles.forEach((c, idx) => {
      const diff = Math.abs(c.timestamp - event.timestamp);
      if (diff < bestDiff) {
        bestDiff = diff;
        eventIdx = idx;
      }
    });

    const polylinePoints = points.map((p) => `${p.x.toFixed(1)},${p.yPrice.toFixed(1)}`).join(' ');
    const areaPoints =
      points.length > 1
        ? `${points[0].x.toFixed(1)},${priceBottom} ${polylinePoints} ${points[points.length - 1].x.toFixed(1)},${priceBottom}`
        : '';

    const barWidth = Math.max(3, Math.min(14, plotWidth / Math.max(count * 1.45, 4)));

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      priceBottom,
      volTop,
      volBottom,
      minPrice,
      maxPrice,
      maxVolume,
      points,
      eventPoint: points[eventIdx] ?? points[0],
      polylinePoints,
      areaPoints,
      barWidth,
    };
  }, [candles, event.timestamp, isLogScale]);

  if (!chartGeometry) {
    return (
      <div
        data-testid="autopsy-zoom-chart-empty"
        className="rounded-lg border border-slate-800 bg-[#0B0F14] p-4 text-xs text-slate-400"
      >
        No OHLCV candles available in the ±24h window around this event.
      </div>
    );
  }

  const firstPoint = chartGeometry.points[0];
  const lastPoint = chartGeometry.points[chartGeometry.points.length - 1];
  const evPoint = chartGeometry.eventPoint;

  return (
    <div
      data-testid="autopsy-zoom-chart"
      className="space-y-2 rounded-lg border border-slate-800 bg-[#0B0F14] p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-200">
            Zoomed Price &amp; Volume (±24 hours around event)
          </span>
          <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
            {event.zoomWindow.timeframe === 'hour' ? 'Hourly candles' : 'Daily fallback window'}
          </span>
          {isLogScale && (
            <span
              data-testid="autopsy-zoom-log-scale-active-label"
              className="rounded border border-emerald-500/40 bg-emerald-950/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300"
            >
              Log scale
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-[11px] text-slate-400">
            {chartGeometry.points.length} candles in window
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={isLogScale}
            data-testid="autopsy-zoom-log-scale-toggle"
            onClick={() =>
              setLogScaleOverride({
                key: priceBounds.seriesKey,
                value: !isLogScale,
              })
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

      <svg
        viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
        className="h-60 w-full select-none overflow-visible"
        role="img"
        aria-label={`Zoomed price and volume chart around ${typeMeta.label} at ${formatAutopsyUtcDateTime(event.timestamp)}`}
      >
        <line
          x1={chartGeometry.padLeft}
          y1={chartGeometry.padTop}
          x2={chartGeometry.width - chartGeometry.padRight}
          y2={chartGeometry.padTop}
          stroke="#1e293b"
          strokeDasharray="3 3"
        />
        <line
          x1={chartGeometry.padLeft}
          y1={chartGeometry.priceBottom}
          x2={chartGeometry.width - chartGeometry.padRight}
          y2={chartGeometry.priceBottom}
          stroke="#1e293b"
        />
        <line
          x1={chartGeometry.padLeft}
          y1={chartGeometry.volTop}
          x2={chartGeometry.width - chartGeometry.padRight}
          y2={chartGeometry.volTop}
          stroke="#1e293b"
          strokeDasharray="2 2"
        />
        <line
          x1={chartGeometry.padLeft}
          y1={chartGeometry.volBottom}
          x2={chartGeometry.width - chartGeometry.padRight}
          y2={chartGeometry.volBottom}
          stroke="#334155"
        />

        <text
          x={chartGeometry.padLeft - 6}
          y={chartGeometry.padTop + 4}
          textAnchor="end"
          className="fill-slate-400 font-mono text-[10px]"
        >
          {formatTokenPriceUsd(chartGeometry.maxPrice)}
        </text>
        <text
          x={chartGeometry.padLeft - 6}
          y={chartGeometry.priceBottom}
          textAnchor="end"
          className="fill-slate-400 font-mono text-[10px]"
        >
          {formatTokenPriceUsd(chartGeometry.minPrice)}
        </text>
        <text
          x={chartGeometry.padLeft - 6}
          y={chartGeometry.volTop + 8}
          textAnchor="end"
          className="fill-slate-500 font-mono text-[9px]"
        >
          Vol {formatUsd(chartGeometry.maxVolume)}
        </text>

        {chartGeometry.areaPoints && (
          <polygon points={chartGeometry.areaPoints} fill="rgba(16, 185, 129, 0.10)" />
        )}
        {chartGeometry.points.length > 1 && (
          <polyline
            fill="none"
            stroke="#34d399"
            strokeWidth={2}
            points={chartGeometry.polylinePoints}
          />
        )}

        {chartGeometry.points.map((pt) => {
          const isEventCandle = pt.idx === evPoint.idx;
          return (
            <rect
              key={pt.candle.timestamp}
              x={pt.x - chartGeometry.barWidth / 2}
              y={pt.yVol}
              width={chartGeometry.barWidth}
              height={pt.barH}
              rx={1.5}
              fill={isEventCandle ? typeMeta.markerColor : '#334155'}
              opacity={isEventCandle ? 0.95 : 0.7}
            />
          );
        })}

        {evPoint && (
          <g data-testid="autopsy-chart-event-marker">
            <line
              x1={evPoint.x}
              y1={chartGeometry.padTop - 8}
              x2={evPoint.x}
              y2={chartGeometry.volBottom}
              stroke={typeMeta.markerColor}
              strokeWidth={1.75}
              strokeDasharray="4 3"
            />
            <circle
              cx={evPoint.x}
              cy={evPoint.yPrice}
              r={5}
              fill={typeMeta.markerColor}
              stroke="#0B0F14"
              strokeWidth={1.5}
            />
            <rect
              x={Math.min(
                Math.max(chartGeometry.padLeft, evPoint.x - 58),
                chartGeometry.width - chartGeometry.padRight - 116,
              )}
              y={4}
              width={116}
              height={17}
              rx={4}
              fill="#0f172a"
              stroke={typeMeta.markerColor}
              strokeWidth={1}
            />
            <text
              x={Math.min(
                Math.max(chartGeometry.padLeft + 58, evPoint.x),
                chartGeometry.width - chartGeometry.padRight - 58,
              )}
              y={15}
              textAnchor="middle"
              fill={typeMeta.markerColor}
              className="font-mono text-[10px] font-semibold"
            >
              {typeMeta.label} ({event.pctChange >= 0 ? '+' : ''}
              {event.pctChange.toFixed(1)}%)
            </text>
          </g>
        )}

        {/* Non-overlapping X-axis labels: only Start, Event, and End with guaranteed horizontal spacing */}
        {firstPoint && (
          <text
            data-testid="autopsy-xaxis-start"
            x={chartGeometry.padLeft}
            y={chartGeometry.height - 8}
            textAnchor="start"
            className="fill-slate-400 font-mono text-[10px]"
          >
            {formatShortAxisTime(firstPoint.candle.timestamp)}
          </text>
        )}
        {evPoint && (
          <text
            data-testid="autopsy-xaxis-event"
            x={Math.min(
              Math.max(evPoint.x, chartGeometry.padLeft + 185),
              chartGeometry.width - chartGeometry.padRight - 185,
            )}
            y={chartGeometry.height - 8}
            textAnchor="middle"
            fill={typeMeta.markerColor}
            className="font-mono text-[10px] font-semibold"
          >
            Event: {formatShortAxisTime(evPoint.candle.timestamp)}
          </text>
        )}
        {lastPoint && lastPoint.candle.timestamp !== firstPoint?.candle.timestamp && (
          <text
            data-testid="autopsy-xaxis-end"
            x={chartGeometry.width - chartGeometry.padRight}
            y={chartGeometry.height - 8}
            textAnchor="end"
            className="fill-slate-400 font-mono text-[10px]"
          >
            {formatShortAxisTime(lastPoint.candle.timestamp)}
          </text>
        )}
      </svg>
    </div>
  );
}

export function AutopsyTab({ overview, openWalletProfile }: AutopsyTabProps) {
  const defaultPoolAddress = useMemo(() => {
    if (!overview.pools || overview.pools.length === 0) return '';
    const sorted = [...overview.pools].sort(
      (a, b) => (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1),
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
    poolSelection.tokenAddress === overview.address &&
    poolSelection.poolAddress &&
    overview.pools.some((p) => p.poolAddress === poolSelection.poolAddress)
      ? poolSelection.poolAddress
      : defaultPoolAddress;

  const activeRequestKey = `${overview.address}::${effectivePoolAddress}`;

  const [state, setState] = useState<AutopsyLoadState>({
    status: 'loading',
    requestKey: activeRequestKey,
  });
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [showAllAutopsyEvents, setShowAllAutopsyEvents] = useState<boolean>(false);
  const [isRetryingSummary, setIsRetryingSummary] = useState<boolean>(false);
  const [reportCopied, setReportCopied] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    abortRef.current = controller;

    void fetchAutopsyClient(
      overview.address,
      effectivePoolAddress,
      activeRequestKey,
      { skipGemini: true },
      controller.signal,
    ).then((nextState) => {
      if (!active) return;
      setState(nextState);
      if (nextState.status === 'success') {
        setSelectedEventId((prev) => {
          if (prev && nextState.data.events.some((ev) => ev.id === prev)) {
            return prev;
          }
          return nextState.data.events[0]?.id ?? null;
        });
      }
    });

    return () => {
      active = false;
      controller.abort();
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, [overview.address, effectivePoolAddress, activeRequestKey]);

  const handleManualReload = async (retrySummary: boolean) => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    if (retrySummary) {
      setIsRetryingSummary(true);
    } else {
      setState({ status: 'loading', requestKey: activeRequestKey });
    }

    const nextState = await fetchAutopsyClient(
      overview.address,
      effectivePoolAddress,
      activeRequestKey,
      { retrySummary, skipGemini: !retrySummary },
      controller.signal,
    );

    if (!controller.signal.aborted) {
      setState(nextState);
      if (nextState.status === 'success') {
        setSelectedEventId((prev) => {
          if (prev && nextState.data.events.some((ev) => ev.id === prev)) {
            return prev;
          }
          return nextState.data.events[0]?.id ?? null;
        });
      }
      setIsRetryingSummary(false);
    }
  };

  if (state.status === 'loading' || state.requestKey !== activeRequestKey) {
    return (
      <section
        role="tabpanel"
        aria-label="Loading Autopsy"
        data-testid="autopsy-loading"
        className="rounded-xl border border-slate-800 bg-[#111720] p-6"
      >
        <div className="flex items-start gap-3.5">
          <Loader2
            className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-emerald-400"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">
              Running forensic OHLCV autopsy...
            </h2>
            <p className="text-xs text-slate-400">
              Inspecting up to 180 days of daily candles, hourly candles, 48-hour pool creation
              activity, volume leadership shifts, and CoinGecko news items.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (state.status === 'error') {
    return (
      <section
        role="tabpanel"
        aria-label="Autopsy error"
        data-testid="autopsy-error"
        className="rounded-xl border border-red-500/70 bg-red-950/50 p-6"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-red-100">Autopsy unavailable</h2>
            <p className="text-sm text-red-200">{state.message}</p>
            <button
              type="button"
              onClick={() => void handleManualReload(false)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-400/50 bg-red-950 px-3.5 py-1.5 text-xs font-medium text-red-100 hover:bg-red-900/60"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry autopsy</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const { data } = state;
  const historyDays = typeof data.historyDays === 'number' ? data.historyDays : 0;
  const selectedEvent =
    data.events.find((ev) => ev.id === selectedEventId) ?? data.events[0] ?? null;

  const tokenStoryReportText = buildAutopsyTokenStoryReport(data, {
    tokenName: overview.tokenInfo.name,
    tokenSymbol: overview.tokenInfo.symbol,
    pools: overview.pools,
    holdersCount: overview.tokenInfo.holdersCount,
    top10ConcentrationPct: overview.tokenInfo.top10ConcentrationPct,
    concentrationFlag: overview.quickVerdict.concentrationFlag,
    walletProfile: openWalletProfile ?? null,
  });

  const currentPageUrl =
    typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : '';

  const shareOnXUrl = buildAutopsyShareOnXUrl(data, {
    tokenName: overview.tokenInfo.name,
    tokenSymbol: overview.tokenInfo.symbol,
    pageUrl: currentPageUrl,
  });

  const handleCopyReport = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tokenStoryReportText);
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = tokenStoryReportText;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setReportCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setReportCopied(false);
      }, 2500);
    } catch {
      setReportCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setReportCopied(false);
      }, 2500);
    }
  };

  return (
    <section
      role="tabpanel"
      aria-label="Forensic Autopsy"
      data-testid="autopsy-tab-panel"
      className="space-y-5 rounded-xl border border-slate-800 bg-[#111720] p-4 sm:p-6"
    >
      {/* History Coverage Banner + Shareable Report Actions at the top */}
      <div
        data-testid="autopsy-history-banner"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
          historyDays < 7
            ? 'border-amber-500/50 bg-amber-950/30 text-amber-100'
            : 'border-slate-800 bg-[#0B0F14] text-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">
            Analyzing the latest {historyDays} days of CoinGecko daily data. Earliest known pool:{' '}
            {formatEarliestKnownPoolAge(data.earliestPoolAgeDays)}.
          </span>
          {historyDays < 7 && (
            <span
              data-testid="autopsy-short-history-warning"
              className="rounded border border-amber-500/50 bg-amber-950/60 px-2 py-0.5 font-medium text-amber-200"
            >
              Short history: results are limited.
            </span>
          )}
        </div>

        {/* Copy report & Share on X buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="copy-autopsy-report-btn"
            onClick={() => void handleCopyReport()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111720] px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-emerald-400 hover:text-emerald-200"
          >
            {reportCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Copy report</span>
                <span
                  data-testid="copy-autopsy-report-copied"
                  className="ml-1 rounded bg-emerald-950/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300"
                >
                  Copied
                </span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>Copy report</span>
              </>
            )}
          </button>

          <a
            href={shareOnXUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="share-autopsy-x-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111720] px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-sky-400 hover:text-sky-200"
          >
            <Share2 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <span>Share on X</span>
          </a>
        </div>
      </div>

      {/* Price Pattern and Volume Status Banner + Pool Selector */}
      <div
        data-testid="autopsy-pattern-status-banner"
        className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-[#0B0F14] p-4 sm:flex-row sm:items-start sm:justify-between"
      >
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
            <Microscope className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Pool Forensic Autopsy</span>
            <span className="text-slate-500">·</span>
            <span className="font-mono text-slate-300">
              {data.poolName} · {data.dexName} · {formatPoolTail(data.poolAddress)}
            </span>
          </div>

          <div className="flex flex-col gap-2.5">
            <div data-testid="autopsy-price-line" className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-300">Price:</span>
                <span
                  data-testid="autopsy-pattern-label"
                  className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-semibold ${getPatternBadgeStyle(
                    data.patternLabel,
                  )}`}
                >
                  {data.patternLabel}
                </span>
              </div>
              {data.patternTriggerText && (
                <p
                  data-testid="autopsy-pattern-trigger"
                  className="font-mono text-xs text-slate-400"
                >
                  {data.patternTriggerText}
                </p>
              )}
            </div>

            <div data-testid="autopsy-volume-line" className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-300">Volume:</span>
                <span
                  data-testid="autopsy-pool-status"
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${getStatusBadgeStyle(
                    data.poolStatus,
                  )}`}
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  {data.poolStatus}
                </span>
              </div>
              {data.statusTriggerText && (
                <p
                  data-testid="autopsy-status-trigger"
                  className="font-mono text-xs text-slate-400"
                >
                  {data.statusTriggerText}
                </p>
              )}
            </div>
          </div>
        </div>

        {overview.pools.length > 1 && (
          <div className="flex flex-col gap-1 sm:items-end">
            <label
              htmlFor="autopsy-pool-select"
              className="text-[11px] font-medium text-slate-400"
            >
              Inspect pool (default: highest 24h volume)
            </label>
            <select
              id="autopsy-pool-select"
              data-testid="autopsy-pool-select"
              value={effectivePoolAddress || data.poolAddress}
              onChange={(e) =>
                setPoolSelection({
                  tokenAddress: overview.address,
                  poolAddress: e.target.value,
                })
              }
              className="min-h-[44px] max-w-xs rounded-lg border border-slate-700 bg-[#111720] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-none"
            >
              {overview.pools.map((p) => (
                <option key={p.poolAddress} value={p.poolAddress}>
                  {p.poolName} · {p.dexName} · {formatPoolTail(p.poolAddress)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* 3-Sentence Plain-English Summary Card with Retry Button */}
      <div
        data-testid="autopsy-summary-card"
        className="rounded-xl border border-slate-800 bg-[#0B0F14] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              3-Sentence Autopsy Summary
            </h3>
            <span
              data-testid="autopsy-summary-source"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300"
            >
              {data.summary.source === 'gemini'
                ? 'Gemini 3-sentence summary'
                : 'Rule-based 3-sentence summary'}
            </span>
          </div>

          <button
            type="button"
            data-testid="retry-autopsy-summary-btn"
            disabled={isRetryingSummary}
            onClick={() => void handleManualReload(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111720] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-400 hover:text-emerald-200 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRetryingSummary ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isRetryingSummary ? 'Retrying...' : 'Retry summary'}</span>
          </button>
        </div>

        <p
          data-testid="autopsy-summary-text"
          className="text-sm leading-relaxed text-slate-200"
        >
          {data.summary.text}
        </p>
      </div>

      {/* Up to 5 Most Severe Events List + Selected Event Detail */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">
            Most Severe Detected Events (up to 5)
          </h3>
          <span className="text-xs text-slate-400">
            Tap an event to inspect ±24h price/volume and ±48h contributing evidence
          </span>
        </div>

        {data.events.length === 0 ? (
          <div
            data-testid="autopsy-no-events"
            className="rounded-xl bg-[#0B0F14] p-4 text-sm text-slate-300"
          >
            No crash (≥30% in 24h or ≥40% daily), pump (≥50% in 24h), volume spike (≥5x trailing
            median), or volume dried up (&lt;10% of peak 7-day average) thresholds were triggered
            in the available OHLCV history for this pool.
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2">
              {(showAllAutopsyEvents ? data.events : data.events.slice(0, 3)).map((ev, idx) => {
                const isSelected = selectedEvent?.id === ev.id;
                const typeMeta = getEventTypeMeta(ev.type);
                const TypeIcon = typeMeta.Icon;

                return (
                  <button
                    key={ev.id}
                    type="button"
                    data-testid={`autopsy-event-card-${idx}`}
                    onClick={() => setSelectedEventId(ev.id)}
                    className={`flex min-h-[44px] w-full flex-col gap-2 rounded-xl border p-3 text-left transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      isSelected
                        ? `${typeMeta.borderClass} bg-[#0B0F14]`
                        : 'border-slate-800 bg-[#0B0F14]/60 hover:border-slate-700 hover:bg-[#0B0F14]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-semibold ${typeMeta.badgeClass}`}
                        >
                          <TypeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{typeMeta.label}</span>
                        </span>
                        <span className="font-mono text-xs text-slate-300">
                          {formatEventTimestamp(ev.timestamp)}
                        </span>
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
                          {ev.timeframe === 'hour' ? '24h hourly window' : 'Daily candle'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                        <span data-testid={`autopsy-event-price-move-${idx}`}>
                          Price move:{' '}
                          <strong
                            className={`font-mono ${
                              ev.pctChange < 0 ? 'text-red-300' : 'text-emerald-300'
                            }`}
                          >
                            {formatAutopsyEventPriceMove(ev)}
                          </strong>
                        </span>
                        <span>
                          Volume multiple:{' '}
                          <strong className="font-mono text-slate-100">
                            {ev.volumeMultiple.toFixed(2)}x
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-end">
                      <span className="text-[11px] uppercase tracking-wider text-slate-400">
                        Severity
                      </span>
                      <span
                        data-testid={`autopsy-event-severity-${idx}`}
                        className="rounded-md bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold text-slate-100 tabular-nums"
                      >
                        {ev.severityScore} / 100
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {data.events.length > 3 && (
              <button
                type="button"
                data-testid="autopsy-show-all-events-btn"
                aria-expanded={showAllAutopsyEvents}
                onClick={() => setShowAllAutopsyEvents((prev) => !prev)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#0B0F14] px-3.5 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:text-emerald-200"
              >
                <span>
                  {showAllAutopsyEvents
                    ? 'Show top 3 events'
                    : `Show all ${data.events.length} events`}
                </span>
                {showAllAutopsyEvents ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Selected Event Zoomed ±24h Chart and ±48h Evidence Checklist */}
      {selectedEvent && (
        <div
          data-testid="autopsy-selected-event-detail"
          className="space-y-4 rounded-xl border border-slate-800 bg-[#0B0F14]/70 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <span className="text-xs text-slate-400">Selected event inspection</span>
              <h4 className="text-sm font-semibold text-slate-100">
                {selectedEvent.title} · {formatEventTimestamp(selectedEvent.timestamp)}
              </h4>
            </div>
            <div className="font-mono text-xs text-slate-300">
              Severity {selectedEvent.severityScore}/100 · {selectedEvent.volumeMultiple.toFixed(2)}x
              volume
            </div>
          </div>

          <ZoomedEventChart event={selectedEvent} />

          <div className="space-y-2.5 pt-1">
            <h4
              data-testid="autopsy-evidence-heading"
              className="text-sm font-semibold text-slate-100"
            >
              Possible contributing factors (evidence only)
            </h4>

            <div className="grid grid-cols-1 gap-2.5">
              {selectedEvent.evidenceChecklist.map((item) => {
                const statusMeta = getEvidenceStatusMeta(item.status);
                const StatusIcon = statusMeta.Icon;
                const pairedMeta = item.pairedPoolsLine
                  ? getEvidenceStatusMeta(item.pairedPoolsLine.status)
                  : null;
                const PairedIcon = pairedMeta?.Icon ?? HelpCircle;

                return (
                  <div
                    key={item.id}
                    data-testid={`autopsy-evidence-item-${item.id}`}
                    className="space-y-2.5 rounded-lg border border-slate-800 bg-[#0B0F14] p-3"
                  >
                    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-slate-200">{item.label}</div>
                        <p className="text-xs leading-relaxed text-slate-400">{item.detail}</p>
                      </div>

                      <span
                        data-testid={`autopsy-evidence-status-${item.id}`}
                        className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${statusMeta.badgeClass}`}
                      >
                        <StatusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{item.status}</span>
                      </span>
                    </div>

                    {item.pairedPoolsLine && pairedMeta && (
                      <div
                        data-testid="autopsy-evidence-paired-pools-line"
                        className="flex flex-col gap-1.5 border-t border-slate-800/80 pt-2.5 sm:flex-row sm:items-start sm:justify-between"
                      >
                        <p className="text-xs leading-relaxed text-slate-300">
                          {item.pairedPoolsLine.text}
                        </p>

                        <span
                          data-testid="autopsy-evidence-paired-pools-status"
                          className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${pairedMeta.badgeClass}`}
                        >
                          <PairedIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{item.pairedPoolsLine.status}</span>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Signal Availability Status Bar */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
        <span className="font-medium text-slate-300">Data signals:</span>
        <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono">
          Daily OHLCV: {data.signals.dailyOhlcv}
        </span>
        <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono">
          Hourly OHLCV: {data.signals.hourlyOhlcv}
        </span>
        <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono">
          Pools: {data.signals.pools}
        </span>
        <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono">
          Migration: {data.signals.migration}
        </span>
        <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono">
          News: {data.signals.news}
        </span>
      </div>

      {/* Mandatory Disclaimer Note */}
      <div
        data-testid="autopsy-disclaimer-note"
        className="rounded-lg bg-[#0B0F14] p-3 text-xs leading-relaxed text-slate-300"
      >
        <p className="text-slate-300">
          This autopsy shows what the data recorded around each event. It cannot prove why it
          happened. Not financial advice.
        </p>
      </div>

      <p
        data-testid="tab-coingecko-attribution"
        className="rounded-lg bg-[#0B0F14] px-3.5 py-2 text-xs text-slate-300"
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
