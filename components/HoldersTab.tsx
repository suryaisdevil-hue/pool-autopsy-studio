'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Sparkles,
  Users,
} from 'lucide-react';
import type { TokenOverviewPayload } from '@/lib/autopsy';
import {
  computeConcentrationForHolders,
  type ConstellationHolderItem,
  type TokenHoldersPayload,
} from '@/lib/holders';
import { formatUsdCompact } from '@/lib/scoring';

interface HoldersTabProps {
  overview: TokenOverviewPayload;
}

type HoldersFetchState =
  | { status: 'loading' }
  | { status: 'success'; data: TokenHoldersPayload }
  | { status: 'error'; message: string };

const COLOR_UNLABELED_WALLET = '#10B981'; // Emerald
const COLOR_UNLABELED_CENTER = '#F59E0B'; // Bright Amber/Gold for Rank 1 center star when unlabeled
const COLOR_POOL_EXCHANGE = '#38BDF8'; // Sky Cyan for labeled pool/vault/exchange/program accounts

function formatTokenAmount(amount: number): string {
  if (!Number.isFinite(amount)) return 'n/a';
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

function formatPctDisplay(pct: number): string {
  if (!Number.isFinite(pct)) return '0%';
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

export function HoldersTab({ overview }: HoldersTabProps) {
  const [fetchState, setFetchState] = useState<HoldersFetchState>({
    status: 'loading',
  });
  const [selectedRank, setSelectedRank] = useState<number>(1);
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
        }
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [overview.address]);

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
      <section
        data-testid="holders-unavailable"
        className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-6 text-sm text-amber-100"
      >
        <div className="space-y-2">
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
    );
  }

  const { holders, largestHolder } = data;
  const { concentration, excludedHolders } = computeConcentrationForHolders(
    holders,
    excludeLabeled,
  );
  const selectedHolder: ConstellationHolderItem =
    holders.find((h) => h.rank === selectedRank) ?? holders[0];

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
                to inspect wallet details.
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
                onSelectRank={setSelectedRank}
              />
            </div>

            {/* Selected Star Detail Readout Card */}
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
                    className={`font-mono text-xs font-medium ${
                      selectedHolder.isPoolOrExchangeLabeled
                        ? 'text-sky-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {selectedHolder.isPoolOrExchangeLabeled
                      ? `Pool / Exchange (${selectedHolder.label ?? 'Labeled'})`
                      : selectedHolder.label
                        ? `Unlabeled wallet (${selectedHolder.label})`
                        : 'Unlabeled wallet'}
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
                        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-slate-700 bg-[#0B0F14] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-200"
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
                          className="inline-flex min-h-[32px] items-center justify-center rounded-md border border-slate-700 bg-[#0B0F14] px-2 py-1 text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100"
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
                      {selectedHolder.percentage.toFixed(2)}%
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800/90 bg-[#111720]/70 p-2.5">
                    <div className="text-[11px] text-slate-400">Token amount</div>
                    <div
                      className="mt-0.5 truncate font-mono text-sm font-semibold text-slate-100 tabular-nums"
                      data-testid="selected-holder-amount"
                      title={selectedHolder.amountRaw}
                    >
                      {formatTokenAmount(selectedHolder.amount)}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800/90 bg-[#111720]/70 p-2.5">
                    <div className="text-[11px] text-slate-400">USD value</div>
                    <div
                      className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums"
                      data-testid="selected-holder-usd"
                    >
                      {selectedHolder.valueUsd !== null
                        ? formatUsdCompact(selectedHolder.valueUsd)
                        : 'n/a'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick-Select Star Buttons for Touch Accessibility */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B0F14] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Tap a ranked star to inspect</span>
                  <span className="font-mono">{holders.length} holders in snapshot</span>
                </div>
                <div
                  className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1"
                  role="group"
                  aria-label="Quick select holder rank"
                >
                  {holders.map((h) => {
                    const isSelected = h.rank === selectedHolder.rank;
                    return (
                      <button
                        key={h.address}
                        type="button"
                        data-testid={`holder-pill-${h.rank}`}
                        onClick={() => setSelectedRank(h.rank)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                          isSelected
                            ? 'border-emerald-400 bg-emerald-950/50 text-emerald-200'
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

          {/* Mandatory Snapshot Disclaimer Note */}
          <div
            data-testid="holders-snapshot-note"
            className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#0B0F14] p-3.5 text-xs text-slate-300"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <p data-testid="tab-coingecko-attribution" className="leading-relaxed">
              Data by CoinGecko API. Based on a current snapshot of top holders. CoinGecko does not
              show whether different wallets belong to the same owner, and top holders may include
              pool or exchange accounts.
            </p>
          </div>
        </div>
      </section>
    </div>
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
