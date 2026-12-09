'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type { DiscoverPayload, DiscoverPoolItem } from '@/lib/discover';
import { formatUsdCompact } from '@/lib/scoring';

interface DiscoverSectionProps {
  onSelectToken: (baseTokenAddress: string) => void;
  selectedAddress?: string;
}

type DiscoverTab = 'new_pools' | 'trending';

type DiscoverState =
  | { status: 'loading' }
  | { status: 'success'; payload: DiscoverPayload }
  | { status: 'error'; message: string };

function formatPercent(val: number | null): string {
  if (val === null) return 'Unavailable';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
}

async function fetchDiscoverOutcome(signal?: AbortSignal): Promise<DiscoverState> {
  try {
    const response = await fetch('/api/discover', {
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

    if (!response.ok) {
      const message =
        parsed && typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : `Failed to load discover pools (HTTP ${response.status}).`;
      return { status: 'error', message };
    }

    if (!parsed || !parsed.newPools || !parsed.trendingPools) {
      return {
        status: 'error',
        message: 'Server returned an incomplete discover payload.',
      };
    }

    return {
      status: 'success',
      payload: parsed as unknown as DiscoverPayload,
    };
  } catch (err: unknown) {
    return {
      status: 'error',
      message:
        err instanceof Error && err.message
          ? `Could not reach /api/discover (${err.message}).`
          : 'Could not reach /api/discover.',
    };
  }
}

export function DiscoverSection({ onSelectToken, selectedAddress }: DiscoverSectionProps) {
  const [activeTab, setActiveTab] = useState<DiscoverTab>('new_pools');
  const [state, setState] = useState<DiscoverState>({ status: 'loading' });

  const handleRefresh = useCallback(() => {
    setState({ status: 'loading' });
    void fetchDiscoverOutcome().then((nextState) => {
      setState(nextState);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void fetchDiscoverOutcome(controller.signal).then((nextState) => {
      if (active) {
        setState(nextState);
      }
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const activeSection =
    state.status === 'success'
      ? activeTab === 'new_pools'
        ? state.payload.newPools
        : state.payload.trendingPools
      : null;

  const items: DiscoverPoolItem[] = activeSection?.items ?? [];

  return (
    <section
      aria-label="Discover new Solana tokens"
      data-testid="discover-section"
      className="space-y-4 border-b border-slate-800/80 pb-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-100 sm:text-lg">
            Discover new Solana tokens
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Tap any pool card to fill the base token address and run a risk scan automatically.
          </p>
        </div>

        <div className="flex items-center justify-between gap-2.5 sm:justify-end">
          {/* Two Tabs: "New pools" and "Trending" */}
          <div
            role="tablist"
            aria-label="Solana pool lists"
            className="inline-flex rounded-lg border border-slate-800 bg-[#111720] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'new_pools'}
              data-testid="tab-new-pools"
              onClick={() => setActiveTab('new_pools')}
              className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                activeTab === 'new_pools'
                  ? 'bg-slate-800 text-slate-50'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              New pools
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'trending'}
              data-testid="tab-trending"
              onClick={() => setActiveTab('trending')}
              className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                activeTab === 'trending'
                  ? 'bg-slate-800 text-slate-50'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Trending
            </button>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={state.status === 'loading'}
            aria-label="Refresh discover pools"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-800 bg-[#111720] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${state.status === 'loading' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Loading State */}
      {state.status === 'loading' && (
        <div
          aria-live="polite"
          data-testid="discover-loading"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="flex h-[132px] flex-col justify-between rounded-xl border border-slate-800/80 bg-[#111720]/70 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="h-4 w-32 animate-pulse rounded bg-slate-800" />
                <div className="h-3.5 w-20 animate-pulse rounded bg-slate-800" />
              </div>
              <div className="h-3 w-48 animate-pulse rounded bg-slate-800/80" />
              <div className="grid grid-cols-4 gap-2 border-t border-slate-800/80 pt-2.5">
                <div className="h-6 animate-pulse rounded bg-slate-800/70" />
                <div className="h-6 animate-pulse rounded bg-slate-800/70" />
                <div className="h-6 animate-pulse rounded bg-slate-800/70" />
                <div className="h-6 animate-pulse rounded bg-slate-800/70" />
              </div>
            </div>
          ))}
          <div className="col-span-full flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" aria-hidden="true" />
            <span>Loading Solana pools from CoinGecko Pro API...</span>
          </div>
        </div>
      )}

      {/* Top-Level Error State */}
      {state.status === 'error' && (
        <div
          role="alert"
          data-testid="discover-error"
          className="flex items-start gap-3 rounded-xl border border-red-500/60 bg-red-950/40 p-4 text-sm text-red-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium text-red-100">Could not load Solana pools</p>
            <p className="text-xs leading-relaxed text-red-200">{state.message}</p>
          </div>
        </div>
      )}

      {/* Active Tab Error or Empty State */}
      {state.status === 'success' && (activeSection?.error || items.length === 0) && (
        <div
          role="status"
          data-testid="discover-empty"
          className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 text-sm text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium text-amber-100">
              {activeTab === 'new_pools'
                ? 'New Solana pools unavailable'
                : 'Trending Solana pools unavailable'}
            </p>
            <p className="text-xs leading-relaxed text-amber-200/90">
              {activeSection?.error ?? 'No pools were returned for this list right now.'}
            </p>
          </div>
        </div>
      )}

      {/* Tappable Pool Cards Grid (Up to 10 items) */}
      {state.status === 'success' && items.length > 0 && (
        <div
          role="tabpanel"
          data-testid="discover-cards-grid"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          {items.map((item) => {
            const isSelected =
              selectedAddress &&
              selectedAddress.trim().toLowerCase() === item.baseTokenAddress.toLowerCase();

            return (
              <button
                key={`${activeTab}-${item.poolAddress || item.baseTokenAddress}`}
                type="button"
                data-testid="discover-pool-card"
                data-base-token-address={item.baseTokenAddress}
                onClick={() => onSelectToken(item.baseTokenAddress)}
                className={`group flex w-full flex-col justify-between gap-3 rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                  isSelected
                    ? 'border-emerald-500/70 bg-emerald-950/20'
                    : 'border-slate-800 bg-[#111720] hover:border-emerald-500/50 hover:bg-[#151D28]'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="min-w-0 truncate text-sm font-semibold text-slate-100 group-hover:text-emerald-300">
                      {item.tokenName}{' '}
                      <span className="font-mono text-xs font-normal text-slate-400">
                        ({item.symbol})
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-amber-300/90">
                      Unverified, check before trading
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-slate-400">
                    <span title={item.baseTokenAddress}>
                      Base token: {shortenAddress(item.baseTokenAddress)}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="truncate text-slate-400">Pool: {item.poolName}</span>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-800/80 pt-2.5 sm:grid-cols-4">
                  <div>
                    <dt className="text-[11px] text-slate-400">Liquidity</dt>
                    <dd className="font-mono text-xs font-medium text-slate-100 tabular-nums">
                      {item.liquidityUsd !== null ? formatUsdCompact(item.liquidityUsd) : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-400">24h volume</dt>
                    <dd className="font-mono text-xs font-medium text-slate-100 tabular-nums">
                      {item.volume24hUsd !== null ? formatUsdCompact(item.volume24hUsd) : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-400">Pool age</dt>
                    <dd className="font-mono text-xs font-medium text-slate-100 tabular-nums">
                      {item.poolAgeLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-400">24h change</dt>
                    <dd
                      className={`font-mono text-xs font-medium tabular-nums ${
                        item.priceChange24hPct === null
                          ? 'text-slate-400'
                          : item.priceChange24hPct >= 0
                            ? 'text-emerald-300'
                            : 'text-red-300'
                      }`}
                    >
                      {formatPercent(item.priceChange24hPct)}
                    </dd>
                  </div>
                </dl>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <p>
          <a
            href="https://www.coingecko.com/en/api/?utm_source=pool-autopsy-studio&utm_medium=referral"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-200"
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
            className="font-medium text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-200"
          >
            On-chain data provided by GeckoTerminal
          </a>
        </p>
        <span className="font-mono text-[11px] text-slate-500">
          Cached for 60s · Up to 10 pools per tab
        </span>
      </div>
    </section>
  );
}
