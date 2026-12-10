'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { TokenOverviewPayload } from '@/lib/autopsy';
import {
  computeConcentrationForHolders,
  EXCEEDS_MODEL_RANGE_TEXT,
  formatHolderWalletLabel,
  HOLDERS_CHART_DAYS_OPTIONS,
  HOLDERS_HISTORY_UNAVAILABLE_TEXT,
  LIQUIDITY_DEPTH_TEST_DESCRIPTION,
  LIQUIDITY_DEPTH_TEST_TITLE,
  type ConstellationHolderItem,
  type HoldersChartDays,
  type TokenHoldersChartPayload,
  type TokenHoldersPayload,
  type WalletProfileData,
} from '@/lib/holders';
import { formatSnapshotUtcTimestamp } from '@/lib/memory';
import { formatRulePriceUsd, formatUsdCompact } from '@/lib/scoring';

interface HoldersTabProps {
  overview: TokenOverviewPayload;
  openWalletProfile?: WalletProfileData | null;
  onOpenWalletProfileChange?: (profile: WalletProfileData | null) => void;
  onHoldersDiagnosticsChange?: (pnlDiagnosticsText: string | null) => void;
}

type HoldersFetchState =
  | { status: 'loading' }
  | { status: 'success'; data: TokenHoldersPayload }
  | { status: 'error'; message: string };

const COLOR_UNLABELED_WALLET = '#10B981'; // Emerald
const COLOR_UNLABELED_CENTER = '#F59E0B'; // Bright Amber/Gold for Rank 1 center star when unlabeled
const COLOR_POOL_EXCHANGE = '#38BDF8'; // Sky Cyan for labeled pool/vault/exchange/program accounts

function formatTokenAmountNullable(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return 'Unavailable';
  }
  if (amount >= 1_000_000_000) {
    return `${(amount / 1_000_000_000).toFixed(2)}B`;
  }
  if (amount >= 1_000_000) {
    return `${(amount / 1_000_000).toFixed(2)}M`;
  }
  if (amount >= 1_000) {
    return amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return amount.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

function formatUsdNullable(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  return `${sign}${formatUsdCompact(abs)}`;
}

function formatSignedUsdNullable(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${formatUsdNullable(value)}`;
}

function formatSignedPctNullable(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(2)}%`;
}

function formatPriceUsdNullable(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) {
    return 'Unavailable';
  }
  return formatRulePriceUsd(price);
}

function formatCountNullable(count: number | null | undefined): string {
  if (count === null || count === undefined || !Number.isFinite(count)) {
    return 'Unavailable';
  }
  return Math.round(count).toLocaleString('en-US');
}

function formatPctDisplay(pct: number): string {
  if (!Number.isFinite(pct)) return 'Unavailable';
  if (pct >= 10) {
    const rounded1 = Number(pct.toFixed(1));
    return Number.isInteger(rounded1) ? `${rounded1.toFixed(0)}%` : `${rounded1.toFixed(1)}%`;
  }
  return `${pct.toFixed(2)}%`;
}

async function fetchHoldersClient(
  address: string,
  signal?: AbortSignal,
): Promise<HoldersFetchState> {
  try {
    const response = await fetch(
      `/api/token/${encodeURIComponent(address)}/holders`,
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
          : `Failed to load holder constellation (HTTP ${response.status}).`;
      return { status: 'error', message: msg };
    }

    if (!parsed || typeof parsed.status !== 'string') {
      return {
        status: 'error',
        message: 'Server returned an incomplete holders payload.',
      };
    }

    return {
      status: 'success',
      data: parsed as unknown as TokenHoldersPayload,
    };
  } catch (err: unknown) {
    return {
      status: 'error',
      message:
        err instanceof Error && err.message
          ? `Could not load holder constellation (${err.message}).`
          : 'Could not load holder constellation.',
    };
  }
}

export function HoldersTab({
  overview,
  openWalletProfile,
  onOpenWalletProfileChange,
  onHoldersDiagnosticsChange,
}: HoldersTabProps) {
  const [fetchState, setFetchState] = useState<HoldersFetchState>({
    status: 'loading',
  });
  const [selectedRank, setSelectedRank] = useState<number>(1);
  const [openProfileRank, setOpenProfileRank] = useState<number | null>(
    openWalletProfile?.rank ?? null,
  );
  const [copiedAddress, setCopiedAddress] = useState<string | null>(null);
  const [excludeLabeled, setExcludeLabeled] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void fetchHoldersClient(overview.address, controller.signal).then(
      (nextState) => {
        if (active) {
          setFetchState(nextState);
          setSelectedRank(1);
          setExcludeLabeled(false);
          setOpenProfileRank(null);
          if (nextState.status === 'success') {
            onHoldersDiagnosticsChange?.(nextState.data.pnlDetailsNote);
          } else {
            onHoldersDiagnosticsChange?.(null);
          }
        }
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [overview.address, onHoldersDiagnosticsChange]);

  const handleCopyHolderAddress = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopiedAddress(addr);
      setTimeout(() => {
        setCopiedAddress((prev) => (prev === addr ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  if (fetchState.status === 'loading') {
    return (
      <section
        aria-label="Loading Holder Constellation"
        data-testid="holders-loading"
        className="flex h-72 flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-[#111720] p-6 text-sm text-slate-400"
      >
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" aria-hidden="true" />
        <span>Loading Holder Constellation from CoinGecko top_holders snapshot...</span>
      </section>
    );
  }

  if (fetchState.status === 'error') {
    return (
      <section
        role="alert"
        data-testid="holders-error"
        className="flex items-start gap-3 rounded-xl border border-red-500/60 bg-red-950/40 p-6 text-sm text-red-100"
      >
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="font-semibold text-red-100">Holder Constellation unavailable</h2>
          <p className="text-xs leading-relaxed text-red-200">{fetchState.message}</p>
        </div>
      </section>
    );
  }

  const { data } = fetchState;
  const totalHoldersCount =
    data.totalHoldersCount ?? overview.tokenInfo.holdersCount ?? null;

  if (data.status === 'unavailable' || data.holders.length === 0 || !data.concentration) {
    return (
      <div className="flex flex-col gap-4" data-testid="holders-constellation-tab">
        <section
          data-testid="holders-unavailable"
          className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-4 text-sm text-amber-100"
        >
          <div className="space-y-1.5">
            <h2 className="font-semibold text-amber-100">
              Holder Constellation unavailable
            </h2>
            <p className="text-xs leading-relaxed text-amber-200/90">
              {data.error ??
                'Top holders data is currently unavailable from CoinGecko for this token.'}
            </p>
            {totalHoldersCount !== null && (
              <p className="font-mono text-xs text-slate-300">
                Total holder count: {totalHoldersCount.toLocaleString('en-US')}
              </p>
            )}
          </div>
        </section>

        <HolderCountHistorySection key={overview.address} address={overview.address} />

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

  const { holders, largestHolder } = data;
  const { concentration, excludedHolders } = computeConcentrationForHolders(
    holders,
    excludeLabeled,
  );
  const selectedHolder: ConstellationHolderItem =
    holders.find((h) => h.rank === selectedRank) ?? holders[0];

  const handleOpenProfileForRank = (rank: number) => {
    setSelectedRank(rank);
    setOpenProfileRank(rank);
    const holder = holders.find((h) => h.rank === rank) ?? holders[0];
    onOpenWalletProfileChange?.(holder.profile);
  };

  const handleCloseProfile = () => {
    setOpenProfileRank(null);
    onOpenWalletProfileChange?.(null);
  };

  const activeOpenHolder: ConstellationHolderItem | null =
    openProfileRank !== null
      ? (holders.find((h) => h.rank === openProfileRank) ?? selectedHolder)
      : openWalletProfile
        ? (holders.find((h) => h.address === openWalletProfile.address) ?? null)
        : null;

  const concentrationMeters = [
    {
      id: 'top1',
      label: 'Top 1 holder',
      pct: concentration.top1Pct,
      text: `Top 1 wallet holds ${formatPctDisplay(concentration.top1Pct)} of supply.`,
    },
    {
      id: 'top5',
      label: 'Top 5 holders',
      pct: concentration.top5Pct,
      text: `Top 5 wallets hold ${formatPctDisplay(concentration.top5Pct)} of supply.`,
    },
    {
      id: 'top10',
      label: 'Top 10 holders',
      pct: concentration.top10Pct,
      text: `Top 10 wallets hold ${formatPctDisplay(concentration.top10Pct)} of supply.`,
    },
    {
      id: 'top20',
      label: 'Top 20 holders',
      pct: concentration.top20Pct,
      text: `Top 20 wallets hold ${formatPctDisplay(concentration.top20Pct)} of supply.`,
    },
  ];

  return (
    <div className="flex flex-col gap-6" data-testid="holders-constellation-tab">
      {/* Concentration Meters & Summary Header Above the Chart */}
      <section
        aria-label="Holder supply concentration meters"
        className="rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Users className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>Supply Concentration Across Large Holders</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Computed in server code from CoinGecko top_holders ({holders.length} ranked wallets
                returned) and token info metadata.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-slate-300 tabular-nums">
              <span data-testid="total-holders-count">
                Total holders:{' '}
                <strong className="text-slate-100">
                  {totalHoldersCount !== null
                    ? totalHoldersCount.toLocaleString('en-US')
                    : 'Unavailable'}
                </strong>
              </span>
              {largestHolder && (
                <span>
                  · Largest holder:{' '}
                  <strong className="text-amber-300">
                    {formatPctDisplay(largestHolder.percentage)}
                  </strong>
                  {largestHolder.valueUsd !== null
                    ? ` (${formatUsdCompact(largestHolder.valueUsd)})`
                    : ''}
                </span>
              )}
            </div>
          </div>

          {/* Toggle: Exclude labeled pool/exchange accounts (off by default) */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-slate-800/90 bg-[#0B0F14]/80 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label
                htmlFor="exclude-labeled-holders-toggle"
                className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-200 select-none"
              >
                <input
                  id="exclude-labeled-holders-toggle"
                  data-testid="exclude-labeled-toggle"
                  type="checkbox"
                  checked={excludeLabeled}
                  onChange={(e) => setExcludeLabeled(e.target.checked)}
                  className="h-4 w-4 cursor-pointer rounded border-slate-600 bg-slate-900 accent-emerald-400"
                />
                <span>Exclude labeled pool/exchange accounts</span>
              </label>

              <span className="font-mono text-xs text-slate-400">
                {excludeLabeled
                  ? `${excludedHolders.length} labeled account${excludedHolders.length === 1 ? '' : 's'} excluded`
                  : 'Including all returned accounts (default)'}
              </span>
            </div>

            {excludeLabeled && (
              <div
                data-testid="excluded-holders-list"
                className="border-t border-slate-800/80 pt-2.5 text-xs text-slate-300"
              >
                {excludedHolders.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="font-medium text-sky-300">
                      Excluded labeled pool/exchange accounts ({excludedHolders.length}):
                    </div>
                    <ul className="flex flex-wrap gap-2">
                      {excludedHolders.map((ex) => (
                        <li
                          key={ex.address}
                          className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-[#111720] px-2.5 py-1 font-mono text-[11px] text-slate-200"
                        >
                          <span className="font-bold text-sky-300">#{ex.rank}</span>
                          <span>{ex.shortAddress}</span>
                          {ex.label && (
                            <span className="text-slate-400">({ex.label})</span>
                          )}
                          <span className="text-amber-300">
                            · {ex.percentage.toFixed(2)}%
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-slate-400">
                    No holders in this CoinGecko snapshot carry a pool, vault, exchange, or program
                    account label (0 accounts excluded).
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 4 Concentration Meters: Top 1, Top 5, Top 10, Top 20 */}
          <div
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
            data-testid="concentration-meters"
          >
            {concentrationMeters.map((meter) => {
              const barColor =
                meter.pct >= 65
                  ? 'bg-amber-400'
                  : meter.pct >= 35
                    ? 'bg-sky-400'
                    : 'bg-emerald-400';

              return (
                <div
                  key={meter.id}
                  data-testid={`concentration-meter-${meter.id}`}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-slate-800/90 bg-[#0B0F14] p-3.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-medium text-slate-400">{meter.label}</span>
                    <span className="font-mono text-base font-bold text-slate-100 tabular-nums">
                      {meter.pct.toFixed(2)}%
                    </span>
                  </div>

                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90"
                    role="progressbar"
                    aria-label={meter.label}
                    aria-valuenow={Math.round(meter.pct)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${Math.min(100, Math.max(2, meter.pct))}%` }}
                    />
                  </div>

                  <p className="text-xs leading-snug text-slate-300">{meter.text}</p>
                </div>
              );
            })}
          </div>

          {/* All Other Holders & Labeled Pool/Exchange Account Summary Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#0B0F14]/80 px-3.5 py-2.5 text-xs"
              data-testid="all-other-holders-summary"
            >
              <span className="text-slate-300">
                All other holders (outside top {holders.length} snapshot)
              </span>
              <span className="font-mono font-semibold text-emerald-300 tabular-nums">
                {concentration.allOtherHoldersPct.toFixed(2)}% of supply (
                {concentration.outsideTop20Pct.toFixed(2)}% outside top 20)
              </span>
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#0B0F14]/80 px-3.5 py-2.5 text-xs"
              data-testid="labeled-accounts-summary"
            >
              <span className="text-slate-300">
                Labeled pool / vault / exchange / program accounts
              </span>
              <span className="font-mono font-semibold text-sky-300 tabular-nums">
                {data.hasPoolOrExchangeLabels && data.labeledPoolOrExchangeCount !== null
                  ? `${data.labeledPoolOrExchangeCount} identified (${data.labeledPoolOrExchangePct.toFixed(2)}% of supply)`
                  : 'None explicitly labeled by CoinGecko'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Holder Constellation SVG & Selected Star Inspector */}
      <section
        aria-label="Holder Constellation map and wallet inspector"
        className="rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" />
                <span>Holder Constellation ({holders.length} stars)</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Every star is a top holder sized by % of supply. Rank #1 sits at the center, Ranks
                2–10 on Ring 1, Ranks 11–30 on Ring 2, and Ranks 31+ on the Outer Ring. Tap any star
                or rank button to open its Wallet Profile.
              </p>
            </div>

            {/* Color Legend */}
            <div
              className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-[#0B0F14] px-3 py-1.5 text-xs"
              data-testid="constellation-color-legend"
            >
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: COLOR_UNLABELED_CENTER }}
                  aria-hidden="true"
                />
                <span>Rank #1 center star</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: COLOR_UNLABELED_WALLET }}
                  aria-hidden="true"
                />
                <span>Unlabeled large holder wallet</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: COLOR_POOL_EXCHANGE }}
                  aria-hidden="true"
                />
                <span>Labeled pool / exchange / vault / program</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            {/* SVG Constellation Map */}
            <div className="lg:col-span-7">
              <HolderConstellationSvg
                holders={holders}
                selectedRank={selectedHolder.rank}
                onSelectRank={handleOpenProfileForRank}
              />
            </div>

            {/* Selected Star Detail Readout Card & Rank Selector */}
            <div className="flex flex-col gap-4 lg:col-span-5">
              <div
                data-testid="selected-holder-card"
                className="space-y-4 rounded-xl border border-slate-800 bg-[#0B0F14] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-flex h-6 items-center rounded-md px-2 font-mono text-xs font-bold text-slate-950"
                      style={{
                        backgroundColor: selectedHolder.isPoolOrExchangeLabeled
                          ? COLOR_POOL_EXCHANGE
                          : selectedHolder.rank === 1
                            ? COLOR_UNLABELED_CENTER
                            : COLOR_UNLABELED_WALLET,
                      }}
                    >
                      Rank #{selectedHolder.rank}
                    </span>
                    <span className="font-mono text-xs text-slate-400">
                      {formatRingLabel(selectedHolder.ring)}
                    </span>
                  </div>

                  <span
                    data-testid="selected-holder-label"
                    className={`font-mono text-xs font-medium ${
                      selectedHolder.isPoolOrExchangeLabeled
                        ? 'text-sky-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {formatHolderWalletLabel(selectedHolder.label)}
                  </span>
                </div>

                {/* Shortened Address + Copy Button */}
                <div className="space-y-1.5">
                  <div className="text-xs text-slate-400">Holder wallet address</div>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-[#111720] px-3 py-2">
                    <div className="min-w-0">
                      <div
                        className="font-mono text-sm font-semibold text-slate-100"
                        data-testid="selected-holder-short-address"
                      >
                        {selectedHolder.shortAddress}
                      </div>
                      <div className="truncate font-mono text-[11px] text-slate-400">
                        {selectedHolder.address}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid="copy-holder-address-btn"
                        onClick={() => void handleCopyHolderAddress(selectedHolder.address)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-slate-700 bg-[#0B0F14] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-200"
                      >
                        {copiedAddress === selectedHolder.address ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            <span>Copy address</span>
                          </>
                        )}
                      </button>

                      {selectedHolder.explorerUrl && (
                        <a
                          href={selectedHolder.explorerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="View holder on Solscan"
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-slate-700 bg-[#0B0F14] px-2.5 py-1.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Amount, % of Supply, USD Value */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-lg border border-slate-800/90 bg-[#111720]/70 p-2.5">
                    <div className="text-[11px] text-slate-400">% of supply</div>
                    <div
                      className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums"
                      data-testid="selected-holder-pct"
                    >
                      {selectedHolder.profile.holding.supplyPct !== null
                        ? `${selectedHolder.profile.holding.supplyPct.toFixed(2)}%`
                        : 'Unavailable'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800/90 bg-[#111720]/70 p-2.5">
                    <div className="text-[11px] text-slate-400">Token amount</div>
                    <div
                      className="mt-0.5 truncate font-mono text-sm font-semibold text-slate-100 tabular-nums"
                      data-testid="selected-holder-amount"
                      title={selectedHolder.profile.holding.tokenAmountRaw ?? undefined}
                    >
                      {formatTokenAmountNullable(selectedHolder.profile.holding.tokenAmount)}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800/90 bg-[#111720]/70 p-2.5">
                    <div className="text-[11px] text-slate-400">USD value</div>
                    <div
                      className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums"
                      data-testid="selected-holder-usd"
                    >
                      {formatUsdNullable(selectedHolder.profile.holding.valueUsd)}
                    </div>
                  </div>
                </div>

                <div className="pt-1">
                  {activeOpenHolder && activeOpenHolder.rank === selectedHolder.rank ? (
                    <button
                      type="button"
                      data-testid="toggle-wallet-profile-btn"
                      onClick={handleCloseProfile}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#111720] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-slate-100"
                    >
                      <X className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <span>Close Wallet Profile (Rank #{selectedHolder.rank})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="open-wallet-profile-btn"
                      onClick={() => handleOpenProfileForRank(selectedHolder.rank)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-950/40 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:border-emerald-400 hover:bg-emerald-950/60"
                    >
                      <UserCheck className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                      <span>Open Wallet Profile (Rank #{selectedHolder.rank})</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Quick-Select Star Buttons for Touch Accessibility */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B0F14] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Tap a ranked star to open Wallet Profile</span>
                  <span className="font-mono">{holders.length} holders in snapshot</span>
                </div>
                <div
                  className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1"
                  role="group"
                  aria-label="Quick select holder rank"
                >
                  {holders.map((h) => {
                    const isSelected = h.rank === selectedHolder.rank;
                    const isProfileOpen = activeOpenHolder?.rank === h.rank;
                    return (
                      <button
                        key={h.address}
                        type="button"
                        data-testid={`holder-pill-${h.rank}`}
                        onClick={() => handleOpenProfileForRank(h.rank)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                          isProfileOpen
                            ? 'border-emerald-400 bg-emerald-950/60 text-emerald-100'
                            : isSelected
                              ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-200'
                              : h.isPoolOrExchangeLabeled
                                ? 'border-sky-500/40 bg-[#111720] text-sky-200 hover:border-sky-400'
                                : 'border-slate-800 bg-[#111720] text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span className="font-bold">#{h.rank}</span>
                        <span>{h.percentage.toFixed(1)}%</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Open Wallet Profile Card inside the Holders Tab */}
          {activeOpenHolder && (
            <WalletProfilePanel
              holder={activeOpenHolder}
              copiedAddress={copiedAddress}
              onCopyAddress={handleCopyHolderAddress}
              onClose={handleCloseProfile}
            />
          )}

          {/* Mandatory Snapshot Disclaimer Note */}
          <div
            data-testid="holders-snapshot-note"
            className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#0B0F14] p-3.5 text-xs text-slate-300"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <p className="leading-relaxed text-slate-300">
              Based on a current snapshot of top holders. CoinGecko does not show whether different
              wallets belong to the same owner, and top holders may include pool or exchange
              accounts.
            </p>
          </div>
        </div>
      </section>

      {/* Holder count over time section (CoinGecko holders_chart: 7, 30, max days) */}
      <HolderCountHistorySection key={overview.address} address={overview.address} />

      <p
        data-testid="tab-coingecko-attribution"
        className="rounded-lg border border-slate-800/90 bg-[#111720] px-4 py-2.5 text-xs text-slate-300"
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

type HoldersChartFetchState =
  | { status: 'loading' }
  | { status: 'loaded'; data: TokenHoldersChartPayload }
  | { status: 'unavailable'; message: string };

async function fetchHoldersChartClient(
  address: string,
  days: HoldersChartDays,
  signal?: AbortSignal,
): Promise<HoldersChartFetchState> {
  try {
    const response = await fetch(
      `/api/token/${encodeURIComponent(address)}/holders-chart?days=${encodeURIComponent(days)}`,
      {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal,
      },
    );
    if (!response.ok) {
      return {
        status: 'unavailable',
        message: HOLDERS_HISTORY_UNAVAILABLE_TEXT,
      };
    }
    const parsed = (await response.json()) as TokenHoldersChartPayload;
    if (!parsed || parsed.status !== 'ok' || !Array.isArray(parsed.points) || parsed.points.length === 0) {
      return {
        status: 'unavailable',
        message: parsed?.message || HOLDERS_HISTORY_UNAVAILABLE_TEXT,
      };
    }
    return {
      status: 'loaded',
      data: parsed,
    };
  } catch {
    return {
      status: 'unavailable',
      message: HOLDERS_HISTORY_UNAVAILABLE_TEXT,
    };
  }
}

function HolderCountHistorySection({ address }: { address: string }) {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [selectedDays, setSelectedDays] = useState<HoldersChartDays>('30');
  const [chartState, setChartState] = useState<HoldersChartFetchState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void fetchHoldersChartClient(address, selectedDays, controller.signal).then((next) => {
      if (active) {
        setChartState(next);
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [address, selectedDays]);

  const handleSelectDays = (daysOpt: HoldersChartDays) => {
    if (daysOpt !== selectedDays) {
      setChartState({ status: 'loading' });
      setSelectedDays(daysOpt);
    }
  };

  const renderChartBody = () => {
    if (chartState.status === 'loading') {
      return (
        <div
          data-testid="holder-history-loading"
          className="flex h-40 items-center justify-center gap-2.5 rounded-lg bg-[#0B0F14] p-4 text-xs text-slate-400"
        >
          <Loader2 className="h-4 w-4 animate-spin text-emerald-400" aria-hidden="true" />
          <span>Loading holder count history from CoinGecko holders_chart...</span>
        </div>
      );
    }

    if (chartState.status === 'unavailable') {
      return (
        <div
          data-testid="holder-history-unavailable"
          className="rounded-lg bg-amber-950/25 px-3.5 py-2.5 text-xs font-medium text-amber-200"
        >
          {HOLDERS_HISTORY_UNAVAILABLE_TEXT}
        </div>
      );
    }

    const { data } = chartState;
    const points = data.points;
    const width = 640;
    const height = 190;
    const padLeft = 64;
    const padRight = 18;
    const padTop = 18;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const minVal = data.minHolders ?? points[0].holdersCount;
    const maxVal = data.maxHolders ?? points[0].holdersCount;
    const spanVal = Math.max(1, maxVal - minVal);
    const minTs = points[0].timestampMs;
    const maxTs = points[points.length - 1].timestampMs;
    const spanTs = Math.max(1, maxTs - minTs);

    const coords = points.map((pt, idx) => {
      const x =
        points.length === 1
          ? padLeft + plotW / 2
          : spanTs > 0
            ? padLeft + ((pt.timestampMs - minTs) / spanTs) * plotW
            : padLeft + (idx / Math.max(1, points.length - 1)) * plotW;
      const y =
        maxVal === minVal
          ? padTop + plotH / 2
          : padTop + plotH - ((pt.holdersCount - minVal) / spanVal) * plotH;
      return { x, y, pt };
    });

    const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPath =
      coords.length > 1
        ? `M ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} ` +
          coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ') +
          ` L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
        : '';

    const firstPt = points[0];
    const lastPt = points[points.length - 1];
    const netHolders = data.netChangeHolders ?? 0;
    const netSign = netHolders > 0 ? '+' : '';
    const netPct = data.netChangePct;
    const netPctSign = netPct !== null && netPct > 0 ? '+' : '';

    return (
      <div className="space-y-3" data-testid="holder-history-chart-content">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-[#0B0F14] p-2.5">
            <div className="text-[11px] text-slate-400">
              Start of window ({formatSnapshotUtcTimestamp(firstPt.timestampMs)})
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums">
              {firstPt.holdersCount.toLocaleString('en-US')} holders
            </div>
          </div>

          <div className="rounded-lg bg-[#0B0F14] p-2.5">
            <div className="text-[11px] text-slate-400">
              Latest recorded ({formatSnapshotUtcTimestamp(lastPt.timestampMs)})
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-emerald-300 tabular-nums">
              {lastPt.holdersCount.toLocaleString('en-US')} holders
            </div>
          </div>

          <div className="rounded-lg bg-[#0B0F14] p-2.5">
            <div className="text-[11px] text-slate-400">Net holder count change in window</div>
            <div
              className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                netHolders >= 0 ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {netSign}
              {netHolders.toLocaleString('en-US')} holders
              {netPct !== null ? ` (${netPctSign}${netPct.toFixed(2)}%)` : ''}
            </div>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg bg-[#0B0F14] p-2.5">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-44 w-full select-none"
            role="img"
            aria-label={`Holder count over time chart (${selectedDays} days) from CoinGecko holders_chart`}
            data-testid="holder-history-svg"
          >
            <defs>
              <linearGradient id="holder-history-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {[0, 0.5, 1].map((ratio) => {
              const y = padTop + ratio * plotH;
              const val = Math.round(maxVal - ratio * (maxVal - minVal));
              return (
                <g key={ratio}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke="#1E293B"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 3}
                    textAnchor="end"
                    fill="#94A3B8"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {val.toLocaleString('en-US')}
                  </text>
                </g>
              );
            })}

            {areaPath && <path d={areaPath} fill="url(#holder-history-area)" />}

            {coords.length > 1 && (
              <polyline
                fill="none"
                stroke="#10B981"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints}
              />
            )}

            {coords.map((c, idx) => (
              <circle
                key={c.pt.timestampMs}
                cx={c.x}
                cy={c.y}
                r={idx === 0 || idx === coords.length - 1 ? 3.5 : 2.2}
                fill="#10B981"
                stroke="#0B0F14"
                strokeWidth="1"
              >
                <title>
                  {`${formatSnapshotUtcTimestamp(c.pt.timestampMs)}: ${c.pt.holdersCount.toLocaleString('en-US')} holders`}
                </title>
              </circle>
            ))}

            <text
              x={padLeft}
              y={height - 6}
              textAnchor="start"
              fill="#94A3B8"
              fontSize="10"
              fontFamily="monospace"
            >
              {formatSnapshotUtcTimestamp(firstPt.timestampMs)}
            </text>
            {points.length > 1 && (
              <text
                x={width - padRight}
                y={height - 6}
                textAnchor="end"
                fill="#94A3B8"
                fontSize="10"
                fontFamily="monospace"
              >
                {formatSnapshotUtcTimestamp(lastPt.timestampMs)}
              </text>
            )}
          </svg>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="Holder count over time"
      data-testid="holder-count-over-time-section"
      className="rounded-xl border border-slate-800 bg-[#111720]"
    >
      <button
        type="button"
        data-testid="holder-history-toggle"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:text-emerald-300"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Users className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="text-sm font-semibold text-slate-100">Holder count over time</span>
          <span className="font-mono text-[11px] text-slate-400">
            · CoinGecko holders_chart (7d, 30d, max)
          </span>
        </div>
        {isOpen ? (
          <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
        )}
      </button>

      {isOpen && (
        <div
          data-testid="holder-history-expanded"
          className="space-y-3 border-t border-slate-800/80 px-4 py-3.5"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p
              data-testid="holder-history-source-label"
              className="font-mono text-[11px] text-slate-400"
            >
              CoinGecko data · Source: CoinGecko holders_chart (days={selectedDays}, cached 5 minutes)
            </p>

            <div
              role="group"
              aria-label="Holder count history range"
              className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F14] p-1 self-start sm:self-center"
            >
              {HOLDERS_CHART_DAYS_OPTIONS.map((daysOpt) => {
                const isSelected = selectedDays === daysOpt;
                const label =
                  daysOpt === '7' ? '7 days' : daysOpt === '30' ? '30 days' : 'Max';
                return (
                  <button
                    key={daysOpt}
                    type="button"
                    data-testid={`holders-chart-days-${daysOpt}`}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectDays(daysOpt)}
                    className={`min-h-[44px] rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-emerald-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {renderChartBody()}
        </div>
      )}
    </section>
  );
}

interface WalletProfilePanelProps {
  holder: ConstellationHolderItem;
  copiedAddress: string | null;
  onCopyAddress: (address: string) => Promise<void>;
  onClose: () => void;
}

function WalletProfilePanel({
  holder,
  copiedAddress,
  onCopyAddress,
  onClose,
}: WalletProfilePanelProps) {
  const [topTradersOpen, setTopTradersOpen] = useState<boolean>(false);
  const [depthTableOpen, setDepthTableOpen] = useState<boolean>(false);
  const [observedSignalsOpen, setObservedSignalsOpen] = useState<boolean>(false);

  const { profile } = holder;
  const { holding, pnl, topTrader, sellImpact, observedSignals } = profile;

  const fullSaleRow =
    sellImpact.rows.find((r) => r.percentageSold === 100) ??
    sellImpact.rows[sellImpact.rows.length - 1] ??
    null;

  return (
    <section
      aria-label={`Wallet Profile for Rank ${profile.rank} holder ${profile.shortAddress}`}
      data-testid="wallet-profile-card"
      className="space-y-3.5 rounded-xl border border-emerald-500/40 bg-[#0B0F14] p-3.5 sm:p-4"
    >
      {/* Header: Title, Rank, Shortened Address, Copy, Explorer Link, Close */}
      <div className="flex flex-col gap-2.5 border-b border-slate-800/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <UserCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <span>Wallet Profile</span>
            </h3>
            <span className="rounded-md bg-emerald-500 px-2 py-0.5 font-mono text-xs font-bold text-slate-950">
              Rank #{profile.rank}
            </span>
            <span
              data-testid="wallet-profile-label-badge"
              className={`rounded-md px-2 py-0.5 font-mono text-xs font-medium ${
                profile.isPoolOrExchangeLabeled
                  ? 'bg-sky-950/50 text-sky-200'
                  : 'bg-emerald-950/50 text-emerald-200'
              }`}
            >
              {formatHolderWalletLabel(profile.label)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span
              data-testid="wallet-profile-short-address"
              className="font-mono text-sm font-bold text-slate-100"
            >
              {profile.shortAddress}
            </span>
            <span className="truncate font-mono text-xs text-slate-400">
              ({profile.address})
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              · Source: {holding.source}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="wallet-profile-copy-address-btn"
            onClick={() => void onCopyAddress(profile.address)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#111720] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:text-emerald-200"
          >
            {copiedAddress === profile.address ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>

          {profile.explorerUrl && (
            <a
              href={profile.explorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="wallet-profile-explorer-link"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#111720] px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:text-emerald-200"
            >
              <span>Solscan explorer</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}

          <button
            type="button"
            data-testid="close-wallet-profile-btn"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#111720] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Close profile</span>
          </button>
        </div>
      </div>

      {/* 6 Key Numbers First: 1. Holding value, 2. % supply, 3. Avg buy vs price, 4. Buys/sells, 5. PnL, 6. Depth test result */}
      <div
        data-testid="wallet-profile-six-key-numbers"
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {/* Key #1: Holding value (USD value + token amount) */}
        <div className="rounded-lg bg-[#111720] p-3">
          <div className="text-xs font-medium text-slate-400">1. Holding value</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span
              data-testid="wallet-profile-usd-value"
              className="font-mono text-base font-bold text-emerald-300 tabular-nums"
            >
              {formatUsdNullable(holding.valueUsd)}
            </span>
            <span
              data-testid="wallet-profile-token-amount"
              className="font-mono text-xs font-semibold text-slate-200 tabular-nums"
              title={holding.tokenAmountRaw ?? undefined}
            >
              ({formatTokenAmountNullable(holding.tokenAmount)} tokens)
            </span>
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-400">
            Source: {holding.source} (value, amount)
          </div>
        </div>

        {/* Key #2: % supply */}
        <div className="rounded-lg bg-[#111720] p-3">
          <div className="text-xs font-medium text-slate-400">2. % supply</div>
          <div
            data-testid="wallet-profile-supply-pct"
            className="mt-1 font-mono text-base font-bold text-slate-100 tabular-nums"
          >
            {holding.supplyPct !== null && Number.isFinite(holding.supplyPct)
              ? `${holding.supplyPct.toFixed(2)}%`
              : 'Unavailable'}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-400">
            Source: {holding.source} (percentage)
          </div>
        </div>

        {/* Key #3: Avg buy vs price */}
        <div
          data-testid="wallet-profile-buy-vs-current"
          className="rounded-lg bg-[#111720] p-3"
        >
          <div className="text-xs font-medium text-slate-400">3. Avg buy vs price</div>
          <div className="mt-1 space-y-0.5 font-mono text-xs tabular-nums">
            <div>
              <span className="text-slate-400">Avg buy: </span>
              <span
                data-testid="wallet-profile-avg-buy-price"
                className="font-bold text-slate-100"
              >
                {formatPriceUsdNullable(pnl.averageBuyPriceUsd)}
              </span>
              <span className="text-slate-400"> vs Price: </span>
              <span
                data-testid="wallet-profile-current-price"
                className="font-bold text-slate-100"
              >
                {formatPriceUsdNullable(pnl.currentPriceUsd)}
              </span>
            </div>
            <div>
              <span className="text-slate-400">Diff: </span>
              <span
                data-testid="wallet-profile-buy-vs-current-diff"
                className={`font-bold ${
                  pnl.buyVsCurrentPricePctDiff === null
                    ? 'text-slate-400'
                    : pnl.buyVsCurrentPricePctDiff >= 0
                      ? 'text-emerald-300'
                      : 'text-red-300'
                }`}
              >
                {formatSignedPctNullable(pnl.buyVsCurrentPricePctDiff)}
              </span>
            </div>
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-400">
            Source: {pnl.averageBuyPriceSource} · {pnl.currentPriceSource}
          </div>
        </div>

        {/* Key #4: Buys / sells */}
        <div className="rounded-lg bg-[#111720] p-3">
          <div className="text-xs font-medium text-slate-400">4. Buys / sells</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-sm font-bold text-slate-100 tabular-nums">
            <span>
              Buys:{' '}
              <span data-testid="wallet-profile-buy-count">
                {formatCountNullable(pnl.totalBuyCount)}
              </span>
            </span>
            <span className="text-slate-500">/</span>
            <span>
              Sells:{' '}
              <span data-testid="wallet-profile-sell-count">
                {formatCountNullable(pnl.totalSellCount)}
              </span>
            </span>
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-400">
            Source: {pnl.source} (total_buy_count, total_sell_count)
          </div>
        </div>

        {/* Key #5: PnL (Realized & Unrealized + status diagnostic) */}
        <div className="rounded-lg bg-[#111720] p-3">
          <div className="text-xs font-medium text-slate-400">5. PnL (realized &amp; unrealized)</div>
          <div className="mt-1 space-y-0.5 font-mono text-xs tabular-nums">
            <div data-testid="wallet-profile-realized-pnl">
              <span className="text-slate-400">Realized: </span>
              <span
                data-testid="wallet-profile-realized-pnl-usd"
                className={`font-bold ${
                  pnl.realizedPnlUsd === null
                    ? 'text-slate-400'
                    : pnl.realizedPnlUsd >= 0
                      ? 'text-emerald-300'
                      : 'text-red-300'
                }`}
              >
                {formatSignedUsdNullable(pnl.realizedPnlUsd)}
              </span>{' '}
              <span data-testid="wallet-profile-realized-pnl-pct" className="text-slate-300">
                ({formatSignedPctNullable(pnl.realizedPnlPct)})
              </span>
            </div>

            <div data-testid="wallet-profile-unrealized-pnl">
              <span className="text-slate-400">Unrealized: </span>
              <span
                data-testid="wallet-profile-unrealized-pnl-usd"
                className={`font-bold ${
                  pnl.unrealizedPnlUsd === null
                    ? 'text-slate-400'
                    : pnl.unrealizedPnlUsd >= 0
                      ? 'text-emerald-300'
                      : 'text-red-300'
                }`}
              >
                {formatSignedUsdNullable(pnl.unrealizedPnlUsd)}
              </span>{' '}
              <span data-testid="wallet-profile-unrealized-pnl-pct" className="text-slate-300">
                ({formatSignedPctNullable(pnl.unrealizedPnlPct)})
              </span>
            </div>
          </div>
          <div
            data-testid="wallet-profile-pnl-diagnostics"
            className="mt-1 text-[10px] text-amber-200/90"
          >
            <span data-testid="wallet-profile-pnl-unavailable">{pnl.statusText}</span>
            {pnl.holdersCountSummaryText !== pnl.statusText && (
              <span
                data-testid="wallet-profile-pnl-holders-count"
                className="ml-1 font-mono text-slate-400"
              >
                · {pnl.holdersCountSummaryText}
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-slate-400">
            Source: {pnl.source}
          </div>
        </div>

        {/* Key #6: Depth test result */}
        <div
          data-testid="wallet-profile-depth-test-summary"
          className="rounded-lg bg-[#111720] p-3"
        >
          <div className="text-xs font-medium text-slate-400">6. Depth test result (100% holding)</div>
          <div className="mt-1 font-mono text-xs text-slate-100 tabular-nums">
            {sellImpact.status === 'labeled_account' ? (
              <span
                data-testid="wallet-profile-labeled-account"
                className="font-semibold text-sky-200"
              >
                Labeled account ({formatHolderWalletLabel(profile.label)})
              </span>
            ) : sellImpact.status === 'unavailable' || !fullSaleRow ? (
              <span
                data-testid="wallet-profile-sell-estimate-unavailable"
                className="text-slate-400"
              >
                Unavailable
              </span>
            ) : fullSaleRow.exceedsModelRange ? (
              <span className="font-semibold text-amber-200">
                {fullSaleRow.notMeaningfulText ?? EXCEEDS_MODEL_RANGE_TEXT}
              </span>
            ) : (
              <span>
                Est. impact:{' '}
                <strong className="text-amber-300">
                  {fullSaleRow.estimatedPriceChangeDisplay}
                </strong>{' '}
                · Proceeds:{' '}
                <strong className="text-emerald-300">
                  {formatUsdNullable(fullSaleRow.estimatedProceedsUsd)}
                </strong>
              </span>
            )}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-400">
            L = {formatUsdNullable(sellImpact.combinedLiquidityUsd)} across {sellImpact.poolsCount}{' '}
            pool{sellImpact.poolsCount === 1 ? '' : 's'} · Source: {sellImpact.source}
          </div>
        </div>
      </div>

      {/* Keep "Intent to sell: cannot be determined from public onchain data." always visible */}
      <div
        data-testid="wallet-profile-intent-section"
        className="rounded-lg bg-[#111720] px-3.5 py-2.5"
      >
        <p
          data-testid="wallet-profile-intent-line"
          className="text-xs font-semibold text-amber-200"
        >
          {profile.intentLine}
        </p>
      </div>

      {/* Collapsible Accordions: 1. Top traders match, 2. Liquidity depth table, 3. Observed signals */}
      <div className="divide-y divide-slate-800/80 rounded-xl bg-[#111720]">
        {/* Accordion 1: Top traders match */}
        <div>
          <button
            type="button"
            data-testid="wallet-profile-accordion-top-traders"
            aria-expanded={topTradersOpen}
            onClick={() => setTopTradersOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-200 transition-colors hover:text-emerald-300"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span>Top traders match</span>
              <span className="font-mono text-[11px] font-normal text-slate-400">
                ({topTrader.matched ? 'Matched in top 50 traders' : 'Not in top 50 traders'} · Source:{' '}
                {topTrader.source})
              </span>
            </div>
            {topTradersOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            )}
          </button>

          {topTradersOpen && (
            <div className="px-3.5 pb-3 pt-1">
              {topTrader.matched ? (
                <div
                  data-testid="wallet-profile-top-trader-matched"
                  className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
                >
                  <div className="rounded-lg bg-[#0B0F14] p-2.5">
                    <div className="text-xs text-slate-400">Average sell price (USD)</div>
                    <div
                      data-testid="wallet-profile-avg-sell-price"
                      className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums"
                    >
                      {formatPriceUsdNullable(topTrader.averageSellPriceUsd)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      Source: CoinGecko top_traders (average_sell_price_usd)
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#0B0F14] p-2.5">
                    <div className="text-xs text-slate-400">Total bought (USD)</div>
                    <div
                      data-testid="wallet-profile-total-bought-usd"
                      className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums"
                    >
                      {formatUsdNullable(topTrader.totalBuyUsd)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      Source: CoinGecko top_traders (total_buy_usd)
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#0B0F14] p-2.5">
                    <div className="text-xs text-slate-400">Total sold (USD)</div>
                    <div
                      data-testid="wallet-profile-total-sold-usd"
                      className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums"
                    >
                      {formatUsdNullable(topTrader.totalSellUsd)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      Source: CoinGecko top_traders (total_sell_usd)
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  data-testid="wallet-profile-top-trader-unmatched"
                  className="rounded-lg bg-[#0B0F14] px-3 py-2 text-xs text-slate-300"
                >
                  {topTrader.endpointStatus === 'unsupported_token'
                    ? `Unavailable — ${topTrader.statusNote ?? 'CoinGecko top_traders does not support wrapped native tokens or stablecoins.'}`
                    : 'This wallet is not present in the top 50 traders returned by CoinGecko top_traders (average sell price, total bought USD, and total sold USD: Unavailable).'}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Accordion 2: Liquidity depth table */}
        <div data-testid="wallet-profile-sell-estimate">
          <button
            type="button"
            data-testid="wallet-profile-accordion-depth-table"
            aria-expanded={depthTableOpen}
            onClick={() => setDepthTableOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-200 transition-colors hover:text-emerald-300"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span>Liquidity depth table</span>
              <span
                data-testid="wallet-profile-depth-test-title"
                className="font-mono text-[11px] font-normal text-slate-400"
              >
                ({LIQUIDITY_DEPTH_TEST_TITLE} · Source: {sellImpact.source})
              </span>
            </div>
            {depthTableOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            )}
          </button>

          {depthTableOpen && (
            <div className="space-y-2.5 px-3.5 pb-3 pt-1">
              <p
                data-testid="wallet-profile-depth-test-description"
                className="text-xs leading-relaxed text-slate-300"
              >
                {LIQUIDITY_DEPTH_TEST_DESCRIPTION}
              </p>

              {sellImpact.status === 'labeled_account' ? (
                <div className="rounded-lg bg-sky-950/30 px-3 py-2 font-mono text-xs font-semibold text-sky-200">
                  Labeled account ({formatHolderWalletLabel(profile.label)})
                </div>
              ) : sellImpact.status === 'unavailable' ? (
                <div className="rounded-lg bg-[#0B0F14] px-3 py-2 font-mono text-xs text-slate-400">
                  Unavailable
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div
                    data-testid="wallet-profile-pool-comparison"
                    className="space-y-1.5 rounded-lg bg-[#0B0F14] p-2.5 text-xs text-slate-200"
                  >
                    <div className="font-medium text-emerald-300">
                      {sellImpact.holdingToLiquidityText} · {sellImpact.holdingToVolume24hText}.
                    </div>
                    <div
                      data-testid="wallet-profile-combined-liquidity-summary"
                      className="font-mono text-[11px] text-slate-300"
                    >
                      Combined liquidity L = {formatUsdNullable(sellImpact.combinedLiquidityUsd)} across{' '}
                      {sellImpact.poolsCount} pool{sellImpact.poolsCount === 1 ? '' : 's'} (token-side
                      reserve R = L/2 = {formatUsdNullable(sellImpact.tokenReserveUsd)}) · Combined 24h
                      volume = {formatUsdNullable(sellImpact.combinedVolume24hUsd)} · Top pool by 24h
                      volume: {sellImpact.topPoolName ?? 'Solana Pool'}
                      {sellImpact.topPoolDexName ? ` on ${sellImpact.topPoolDexName}` : ''} (Source:
                      CoinGecko pools)
                    </div>
                    {sellImpact.exceedsModelRangeSentence && (
                      <div
                        data-testid="wallet-profile-exceeds-model-range-sentence"
                        className="rounded-md bg-amber-950/35 px-3 py-2 font-sans text-xs font-medium text-amber-200"
                      >
                        {sellImpact.exceedsModelRangeSentence}
                      </div>
                    )}
                  </div>

                  <div className="overflow-x-auto rounded-lg bg-[#0B0F14]">
                    <table
                      data-testid="wallet-profile-sell-impact-table"
                      className="w-full text-left font-mono text-xs"
                    >
                      <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">Holding sold</th>
                          <th className="px-3 py-2 font-medium">USD value sold (V)</th>
                          <th className="px-3 py-2 font-medium">
                            Estimated price change ((R/(R+V))² − 1)
                          </th>
                          <th className="px-3 py-2 font-medium">
                            Estimated proceeds (R × V/(R+V))
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80 text-slate-200 tabular-nums">
                        {sellImpact.rows.map((row) => (
                          <tr
                            key={row.percentageSold}
                            data-testid={`sell-impact-row-${row.percentageSold}`}
                          >
                            <td className="px-3 py-2 font-bold text-slate-100">
                              {row.percentageSold}%
                            </td>
                            <td className="px-3 py-2">{formatUsdNullable(row.valueSoldUsd)}</td>
                            {row.exceedsModelRange ? (
                              <td
                                colSpan={2}
                                data-testid={`sell-impact-exceeds-range-${row.percentageSold}`}
                                className="px-3 py-2 font-semibold text-amber-200"
                              >
                                {row.notMeaningfulText ?? EXCEEDS_MODEL_RANGE_TEXT}
                              </td>
                            ) : (
                              <>
                                <td className="px-3 py-2 font-semibold text-amber-300">
                                  {row.estimatedPriceChangeDisplay}
                                </td>
                                <td className="px-3 py-2 font-semibold text-emerald-300">
                                  {formatUsdNullable(row.estimatedProceedsUsd)}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <p
                    data-testid="wallet-profile-sell-estimate-note"
                    className="text-xs leading-relaxed text-slate-300"
                  >
                    {sellImpact.note}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Accordion 3: Observed signals */}
        <div>
          <button
            type="button"
            data-testid="wallet-profile-accordion-observed-signals"
            aria-expanded={observedSignalsOpen}
            onClick={() => setObservedSignalsOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-200 transition-colors hover:text-emerald-300"
          >
            <span>Observed signals</span>
            {observedSignalsOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            )}
          </button>

          {observedSignalsOpen && (
            <div className="px-3.5 pb-3 pt-1">
              <ul
                data-testid="wallet-profile-observed-signals"
                className="list-inside list-disc space-y-1 rounded-lg bg-[#0B0F14] px-3 py-2 font-mono text-xs text-slate-300"
              >
                <li data-testid="observed-signal-sells-vs-buys">
                  {observedSignals.sellsVsBuysText}
                </li>
                <li data-testid="observed-signal-realized-pnl">
                  {observedSignals.realizedPnlText}
                </li>
                <li data-testid="observed-signal-unrealized-pnl">
                  {observedSignals.unrealizedPnlText}
                </li>
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function formatRingLabel(ring: ConstellationHolderItem['ring']): string {
  if (ring === 'center') return 'Center Star (Rank 1)';
  if (ring === 'ring1') return 'First Ring (Ranks 2–10)';
  if (ring === 'ring2') return 'Second Ring (Ranks 11–30)';
  return 'Outer Ring (Ranks 31+)';
}

interface HolderConstellationSvgProps {
  holders: ConstellationHolderItem[];
  selectedRank: number;
  onSelectRank: (rank: number) => void;
}

function HolderConstellationSvg({
  holders,
  selectedRank,
  onSelectRank,
}: HolderConstellationSvgProps) {
  const size = 600;
  const cx = size / 2;
  const cy = size / 2;

  const r1 = 98; // Ranks 2-10
  const r2 = 178; // Ranks 11-30
  const r3 = 252; // Ranks 31+

  const maxPct = Math.max(...holders.map((h) => h.percentage), 0.1);

  const ring1Holders = holders.filter((h) => h.ring === 'ring1');
  const ring2Holders = holders.filter((h) => h.ring === 'ring2');
  const outerHolders = holders.filter((h) => h.ring === 'outer');

  const computeCoordinates = (holder: ConstellationHolderItem): { x: number; y: number } => {
    if (holder.ring === 'center') {
      return { x: cx, y: cy };
    }

    let ringList: ConstellationHolderItem[] = [];
    let radius = r1;
    let angleOffset = -Math.PI / 2;

    if (holder.ring === 'ring1') {
      ringList = ring1Holders;
      radius = r1;
      angleOffset = -Math.PI / 2;
    } else if (holder.ring === 'ring2') {
      ringList = ring2Holders;
      radius = r2;
      angleOffset = -Math.PI / 2 + Math.PI / 18;
    } else {
      ringList = outerHolders;
      radius = r3;
      angleOffset = -Math.PI / 2 + Math.PI / 10;
    }

    const idx = Math.max(
      0,
      ringList.findIndex((item) => item.rank === holder.rank),
    );
    const count = Math.max(1, ringList.length);
    const angle = angleOffset + (idx / count) * 2 * Math.PI;

    return {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  };

  // Star size = percentage of supply, with Rank 1 brightest and biggest at the center
  const computeStarRadius = (holder: ConstellationHolderItem): number => {
    const normalized = Math.sqrt(Math.max(0, holder.percentage) / maxPct);
    if (holder.rank === 1) {
      return 18;
    }
    if (holder.ring === 'ring1') {
      return Math.max(6.5, Math.min(13.5, 5.5 + normalized * 9));
    }
    if (holder.ring === 'ring2') {
      return Math.max(4.5, Math.min(10.5, 4 + normalized * 7));
    }
    return Math.max(3.8, Math.min(8.5, 3.5 + normalized * 5.5));
  };

  const starNodes = holders.map((holder) => ({
    holder,
    ...computeCoordinates(holder),
    radius: computeStarRadius(holder),
  }));

  return (
    <div
      className="overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F14] p-2 sm:p-3"
      data-testid="holder-constellation-svg-container"
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="mx-auto aspect-square w-full max-w-[520px] select-none"
        role="img"
        aria-label="Holder Constellation map where each star represents a top holder sized by supply share"
      >
        {/* Background radial space glow */}
        <defs>
          <radialGradient id="constellation-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.16" />
            <stop offset="45%" stopColor="#0EA5E9" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#0B0F14" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx={cx} cy={cy} r={r3 + 32} fill="url(#constellation-core-glow)" />

        {/* Concentric Orbit Rings */}
        {[
          { r: r1, label: 'Ring 1 · Ranks 2–10' },
          { r: r2, label: 'Ring 2 · Ranks 11–30' },
          { r: r3, label: 'Outer Ring · Ranks 31+' },
        ].map((orbit) => (
          <g key={orbit.r}>
            <circle
              cx={cx}
              cy={cy}
              r={orbit.r}
              fill="none"
              stroke="#1E293B"
              strokeWidth="1.2"
              strokeDasharray="4 4"
            />
            <text
              x={cx}
              y={cy - orbit.r + 12}
              textAnchor="middle"
              fill="#64748B"
              fontSize="9.5"
              fontFamily="monospace"
            >
              {orbit.label}
            </text>
          </g>
        ))}

        {/* Subtle constellation spokes from center to Ring 1 stars */}
        {starNodes
          .filter((node) => node.holder.ring === 'ring1')
          .map((node) => (
            <line
              key={`spoke-${node.holder.rank}`}
              x1={cx}
              y1={cy}
              x2={node.x}
              y2={node.y}
              stroke="#1E293B"
              strokeWidth="0.9"
              opacity="0.65"
            />
          ))}

        {/* Stars (Holders) */}
        {starNodes.map(({ holder, x, y, radius }) => {
          const isSelected = holder.rank === selectedRank;
          const isCenter = holder.rank === 1;
          const starColor = holder.isPoolOrExchangeLabeled
            ? COLOR_POOL_EXCHANGE
            : isCenter
              ? COLOR_UNLABELED_CENTER
              : COLOR_UNLABELED_WALLET;

          const rayLen = isCenter ? radius * 1.9 : isSelected ? radius * 1.7 : radius * 1.3;

          return (
            <g
              key={holder.address}
              data-testid={`constellation-star-${holder.rank}`}
              onClick={() => onSelectRank(holder.rank)}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              aria-label={`Rank ${holder.rank} holder ${holder.shortAddress} holding ${holder.percentage.toFixed(2)}% of supply`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectRank(holder.rank);
                }
              }}
            >
              {/* Selection or Center Halo */}
              {(isSelected || isCenter) && (
                <circle
                  cx={x}
                  cy={y}
                  r={radius + (isSelected ? 7 : 5)}
                  fill={starColor}
                  fillOpacity={isSelected ? 0.25 : 0.16}
                  stroke={isSelected ? '#F8FAFC' : starColor}
                  strokeWidth={isSelected ? 1.5 : 1}
                  strokeDasharray={isSelected ? undefined : '2 2'}
                />
              )}

              {/* Star Cross Rays */}
              <line
                x1={x - rayLen}
                y1={y}
                x2={x + rayLen}
                y2={y}
                stroke={starColor}
                strokeWidth={isCenter || isSelected ? 1.6 : 1}
                opacity={isCenter || isSelected ? 0.95 : 0.6}
              />
              <line
                x1={x}
                y1={y - rayLen}
                x2={x}
                y2={y + rayLen}
                stroke={starColor}
                strokeWidth={isCenter || isSelected ? 1.6 : 1}
                opacity={isCenter || isSelected ? 0.95 : 0.6}
              />

              {/* Core Star Body */}
              <circle
                cx={x}
                cy={y}
                r={radius}
                fill={starColor}
                fillOpacity={isCenter ? 1 : 0.88}
                stroke="#0B0F14"
                strokeWidth="1.5"
              >
                <title>
                  {`Rank #${holder.rank} · ${holder.shortAddress} · ${holder.percentage.toFixed(2)}% of supply`}
                </title>
              </circle>

              {/* Inner bright core */}
              <circle
                cx={x}
                cy={y}
                r={Math.max(1.5, radius * 0.38)}
                fill="#F8FAFC"
                fillOpacity={isCenter || isSelected ? 0.95 : 0.7}
              />

              {/* Rank label on Center & Selected Stars */}
              {(isCenter || isSelected || holder.ring === 'ring1') && (
                <text
                  x={x}
                  y={y + radius + 12}
                  textAnchor="middle"
                  fill={isSelected ? '#F8FAFC' : '#CBD5E1'}
                  fontSize={isCenter || isSelected ? '10.5' : '9'}
                  fontWeight={isCenter || isSelected ? '700' : '500'}
                  fontFamily="monospace"
                >
                  #{holder.rank} ({holder.percentage.toFixed(1)}%)
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
