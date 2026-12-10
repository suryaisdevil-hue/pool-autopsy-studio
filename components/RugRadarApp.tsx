'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  FlaskConical,
  HelpCircle,
  Loader2,
  Microscope,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { TokenOverviewPayload } from '@/lib/autopsy';
import { QuickVerdictCard } from '@/components/QuickVerdictCard';
import { TimeMachineTab } from '@/components/TimeMachineTab';
import { MigrationMapTab } from '@/components/MigrationMapTab';
import { HoldersTab } from '@/components/HoldersTab';
import { AutopsyTab } from '@/components/AutopsyTab';
import { TheatreTab } from '@/components/TheatreTab';
import { DiagnosticsPanel } from '@/components/DiagnosticsPanel';
import { HOW_TO_READ_THEATRE_DESCRIPTION } from '@/lib/theatre';
import type { WalletProfileData } from '@/lib/holders';
import {
  HOW_TO_READ_MEMORY_SENTENCE,
  SAVED_TOKENS_BROWSER_NOTE,
  STORAGE_UNAVAILABLE_TEXT,
  clearAllWatchlistData,
  computeSinceLastVisitComparison,
  formatSavedDateShortUtc,
  formatShortTokenAddress,
  loadWatchlistState,
  recordSnapshotForSavedToken,
  removeTokenFromWatchlist,
  saveTokenToWatchlist,
  type TokenSnapshot,
  type WatchlistState,
} from '@/lib/memory';

type StudioTabId =
  | 'time_machine'
  | 'migration_map'
  | 'holders'
  | 'autopsy'
  | 'theatre';

interface StudioTabConfig {
  id: StudioTabId;
  label: string;
  live: boolean;
  description: string;
  Icon: typeof Clock;
}

const STUDIO_TABS: StudioTabConfig[] = [
  {
    id: 'time_machine',
    label: 'Time Machine',
    live: true,
    description:
      'Scrub historical daily and hourly OHLCV candles across every discovered DEX pool and measure days since the earliest pool among the top 20 by volume.',
    Icon: Clock,
  },
  {
    id: 'migration_map',
    label: 'Migration Map',
    live: true,
    description:
      'Track daily trading volume share across the top 6 pools, volume leadership shifts, new pool launches, and when volume dried up.',
    Icon: Compass,
  },
  {
    id: 'holders',
    label: 'Holders',
    live: true,
    description:
      'Inspect the Holder Constellation across ranked top holders, supply concentration meters, pool/exchange wallet labels, and historical holder count over time. Tap any star or rank button to open a Wallet Profile showing holding size, CoinGecko PnL and top-trader stats, neutral observed signals, and a hypothetical Liquidity depth test across the token’s combined pool liquidity.',
    Icon: Users,
  },
  {
    id: 'autopsy',
    label: 'Autopsy',
    live: true,
    description:
      'Detect crashes, pumps, volume spikes, and volume dried up events from daily and hourly OHLCV candles with a ±48h contributing evidence checklist.',
    Icon: Microscope,
  },
  {
    id: 'theatre',
    label: 'Theatre',
    live: true,
    description: HOW_TO_READ_THEATRE_DESCRIPTION,
    Icon: Activity,
  },
];

const VISIBLE_STUDIO_TABS = STUDIO_TABS.filter((tab) => tab.live);

type OverviewScanState =
  | { status: 'idle' }
  | { status: 'loading'; address: string }
  | { status: 'success'; overview: TokenOverviewPayload; inspectedAtMs: number }
  | { status: 'error'; message: string; httpStatus: number | null };

function resolveOverviewTimestampMs(overview: TokenOverviewPayload): number {
  const parsed = typeof overview.fetchedAt === 'string' ? Date.parse(overview.fetchedAt) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now();
}

export function RugRadarApp() {
  const [address, setAddress] = useState('');
  const [activeTab, setActiveTab] = useState<StudioTabId>('time_machine');
  const [savedTokensOpen, setSavedTokensOpen] = useState(false);
  const [howToReadOpen, setHowToReadOpen] = useState(false);
  const [showDebugDiagnostics, setShowDebugDiagnostics] = useState(false);
  const [scanState, setScanState] = useState<OverviewScanState>({ status: 'idle' });
  const [openWalletProfile, setOpenWalletProfile] = useState<WalletProfileData | null>(null);
  const [holdersPnlDiagnosticText, setHoldersPnlDiagnosticText] = useState<string | null>(null);
  const [watchlistState, setWatchlistState] = useState<WatchlistState>({
    storageAvailable: true,
    unavailableMessage: null,
    tokens: [],
  });
  const [previousSnapshotForActiveToken, setPreviousSnapshotForActiveToken] =
    useState<TokenSnapshot | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const syncDebugParam = () => {
      const params = new URLSearchParams(window.location.search);
      setShowDebugDiagnostics(params.get('debug') === '1');
      setWatchlistState(loadWatchlistState());
    };
    syncDebugParam();
    window.addEventListener('popstate', syncDebugParam);
    return () => window.removeEventListener('popstate', syncDebugParam);
  }, []);

  const loadTokenOverview = async (targetAddress: string) => {
    const trimmed = targetAddress.trim();
    if (!trimmed) {
      setScanState({
        status: 'error',
        httpStatus: null,
        message:
          'Paste a Solana token contract address (or pick Wrapped SOL, BONK, or USDC) before running an inspection.',
      });
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setOpenWalletProfile(null);
    setHoldersPnlDiagnosticText(null);
    setScanState({
      status: 'loading',
      address: trimmed,
    });

    try {
      const response = await fetch(
        `/api/token/${encodeURIComponent(trimmed)}/overview`,
        {
          method: 'GET',
          headers: { accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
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
        const message =
          parsed && typeof parsed.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : `Server returned HTTP ${response.status}.`;
        setScanState({
          status: 'error',
          httpStatus: response.status,
          message,
        });
        return;
      }

      if (!parsed || !parsed.quickVerdict || !Array.isArray(parsed.pools)) {
        setScanState({
          status: 'error',
          httpStatus: response.status,
          message: 'Server returned an incomplete token overview payload.',
        });
        return;
      }

      const overviewPayload = parsed as unknown as TokenOverviewPayload;
      const nowMs = resolveOverviewTimestampMs(overviewPayload);
      const snapshotRes = recordSnapshotForSavedToken(overviewPayload, nowMs);
      setWatchlistState(snapshotRes.state);
      setPreviousSnapshotForActiveToken(snapshotRes.previousSnapshot);

      setScanState({
        status: 'success',
        overview: overviewPayload,
        inspectedAtMs: nowMs,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setScanState({
        status: 'error',
        httpStatus: null,
        message:
          err instanceof Error && err.message
            ? `Could not reach the forensics server (${err.message}).`
            : 'Could not reach the forensics server.',
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void loadTokenOverview(address);
  };

  const handleToggleSaveCurrentToken = () => {
    if (scanState.status !== 'success') return;
    const currentOverview = scanState.overview;
    const isCurrentlySaved = watchlistState.tokens.some(
      (t) => t.address === currentOverview.address,
    );

    if (isCurrentlySaved) {
      const nextState = removeTokenFromWatchlist(currentOverview.address);
      setWatchlistState(nextState);
      setPreviousSnapshotForActiveToken(null);
    } else {
      const saveRes = saveTokenToWatchlist(currentOverview);
      setWatchlistState(saveRes.state);
      setPreviousSnapshotForActiveToken(saveRes.previousSnapshot);
    }
  };

  const handleInspectSavedToken = (savedAddress: string) => {
    setAddress(savedAddress);
    void loadTokenOverview(savedAddress);
  };

  const handleRemoveSavedTokenFromList = (savedAddress: string) => {
    const nextState = removeTokenFromWatchlist(savedAddress);
    setWatchlistState(nextState);
    if (scanState.status === 'success' && scanState.overview.address === savedAddress) {
      setPreviousSnapshotForActiveToken(null);
    }
  };

  const handleConfirmClearAllSavedData = () => {
    const nextState = clearAllWatchlistData();
    setWatchlistState(nextState);
    setPreviousSnapshotForActiveToken(null);
    setConfirmClearAll(false);
  };

  const isLoading = scanState.status === 'loading';
  const activeTabMeta =
    VISIBLE_STUDIO_TABS.find((t) => t.id === activeTab) ?? VISIBLE_STUDIO_TABS[0];

  const activeSavedRecord =
    scanState.status === 'success'
      ? (watchlistState.tokens.find((t) => t.address === scanState.overview.address) ?? null)
      : null;

  const sinceLastVisitComparison =
    scanState.status === 'success' && activeSavedRecord
      ? computeSinceLastVisitComparison(
          previousSnapshotForActiveToken,
          activeSavedRecord.snapshots,
          scanState.overview,
          scanState.inspectedAtMs,
        )
      : null;

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F14] text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#0B0F14]/95">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <FlaskConical className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            <span className="text-base font-bold tracking-normal text-slate-50">
              Pool Autopsy Studio
            </span>
          </div>
          <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
            Solana Token Forensics
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-3.5 py-5 sm:px-6 sm:py-6">
        {/* Hero & Single Token Address Input Box */}
        <section className="space-y-3.5">
          <div className="space-y-1.5">
            <h1 className="max-w-2xl text-xl font-semibold tracking-normal text-slate-50 [text-wrap:balance] sm:text-2xl">
              Pool Autopsy Studio — Solana Token Forensics
            </h1>
            <p
              data-testid="page-subtitle"
              className="max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm"
            >
              A Solana token&apos;s story in under a minute: pools, volume migration, holders and
              price events, from CoinGecko data. For researchers, writers and traders.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-slate-800 bg-[#111720] p-3.5 sm:p-4"
          >
            <div className="flex flex-col gap-2.5">
              <label
                htmlFor="solana-address-input"
                className="block text-xs font-medium text-slate-300"
              >
                Solana token contract address
              </label>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative flex flex-1 items-center">
                  <input
                    id="solana-address-input"
                    name="address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Paste Solana mint address (e.g. So11111111111111111111111111111111111111112)"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-[#0B0F14] py-2 pr-11 pl-3 font-mono text-sm text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                  />
                  {address.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAddress('')}
                      aria-label="Clear address"
                      className="absolute right-1 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  data-testid="inspect-token-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-wait disabled:opacity-75 whitespace-nowrap shrink-0"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Inspecting...
                    </>
                  ) : (
                    <>
                      <Search className="h-4 w-4" aria-hidden="true" />
                      Inspect token
                    </>
                  )}
                </button>
              </div>

              {scanState.status === 'idle' && (
                <p className="text-xs text-slate-400">
                  Paste a Solana token address to begin.
                </p>
              )}
            </div>
          </form>
        </section>

        {/* Sticky Studio Tab Bar */}
        <div
          data-testid="sticky-studio-tabs-wrapper"
          className="sticky top-0 z-30 -mx-3.5 bg-[#0B0F14]/95 px-3.5 py-1.5 backdrop-blur-sm sm:-mx-6 sm:px-6"
        >
          <div
            role="tablist"
            aria-label="Pool Autopsy Studio forensic views"
            data-testid="studio-tabs"
            className="flex overflow-x-auto rounded-xl border border-slate-800 bg-[#111720] p-1"
          >
            {VISIBLE_STUDIO_TABS.map((tab) => {
              const isSelected = activeTab === tab.id;
              const TabIcon = tab.Icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`studio-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                    isSelected
                      ? 'bg-slate-800 text-emerald-300'
                      : 'text-slate-400 hover:bg-slate-900/50 hover:text-slate-200'
                  }`}
                >
                  <TabIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Saved tokens: one slim row "Saved tokens (N)" with a chevron, collapsed by default, placed below the tab bar */}
        <section
          aria-label="Saved tokens"
          data-testid="watchlist-saved-tokens-section"
          className="rounded-xl border border-slate-800 bg-[#111720]"
        >
          <button
            type="button"
            data-testid="saved-tokens-toggle"
            aria-expanded={savedTokensOpen}
            onClick={() => setSavedTokensOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-semibold text-slate-200 transition-colors hover:text-emerald-300"
          >
            <span className="inline-flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span data-testid="saved-tokens-toggle-label">
                Saved tokens ({watchlistState.tokens.length})
              </span>
            </span>
            {savedTokensOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
            )}
          </button>

          {savedTokensOpen && (
            <div
              data-testid="saved-tokens-expanded-content"
              className="space-y-3 border-t border-slate-800/80 px-3.5 py-3"
            >
              {!watchlistState.storageAvailable ? (
                <p
                  data-testid="watchlist-storage-unavailable"
                  className="rounded-lg bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
                >
                  {watchlistState.unavailableMessage ?? STORAGE_UNAVAILABLE_TEXT}
                </p>
              ) : watchlistState.tokens.length === 0 ? (
                <p
                  data-testid="watchlist-empty-msg"
                  className="text-xs text-slate-400"
                >
                  No saved tokens yet. Inspect a token and tap &ldquo;Save token&rdquo; next to the
                  Quick verdict to add it to this browser&apos;s Watchlist and track hourly snapshots.
                </p>
              ) : (
                <ul
                  data-testid="watchlist-tokens-list"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {watchlistState.tokens.map((saved) => {
                    const isCurrentlyInspected =
                      scanState.status === 'success' &&
                      scanState.overview.address === saved.address;
                    const verdictBadgeColor =
                      saved.lastVerdict === 'Lower risk'
                        ? 'text-emerald-300'
                        : saved.lastVerdict === 'Elevated risk'
                          ? 'text-amber-300'
                          : 'text-red-300';

                    return (
                      <li
                        key={saved.address}
                        data-testid={`saved-token-item-${saved.address}`}
                        className={`flex items-center justify-between gap-2.5 rounded-lg px-3 py-2 transition-colors ${
                          isCurrentlyInspected
                            ? 'bg-[#0B0F14] ring-1 ring-emerald-500/50'
                            : 'bg-[#0B0F14]/80 hover:bg-[#0B0F14]'
                        }`}
                      >
                        <button
                          type="button"
                          data-testid={`inspect-saved-token-${saved.address}`}
                          onClick={() => handleInspectSavedToken(saved.address)}
                          className="flex min-h-[44px] min-w-0 flex-1 flex-col justify-center text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-xs font-semibold text-slate-100">
                              {saved.name} ({saved.symbol})
                            </span>
                            <span
                              className={`font-mono text-[11px] font-semibold ${verdictBadgeColor}`}
                            >
                              {saved.lastVerdict}
                            </span>
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-400">
                            <span>{formatShortTokenAddress(saved.address)}</span>
                            <span aria-hidden="true">·</span>
                            <span>Saved {formatSavedDateShortUtc(saved.savedAtMs)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-300">Tap to inspect</span>
                          </div>
                        </button>

                        <button
                          type="button"
                          data-testid={`remove-saved-token-${saved.address}`}
                          onClick={() => handleRemoveSavedTokenFromList(saved.address)}
                          aria-label={`Remove ${saved.name} from saved tokens`}
                          className="inline-flex min-h-[44px] items-center rounded-md bg-[#111720] px-2.5 py-1.5 text-xs text-slate-400 transition-colors hover:text-red-300 shrink-0"
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="flex flex-col gap-2 border-t border-slate-800/80 pt-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p
                  data-testid="watchlist-privacy-note"
                  className="text-xs text-slate-400"
                >
                  {SAVED_TOKENS_BROWSER_NOTE}
                </p>

                {/* Clear all saved data with two-step confirm */}
                {watchlistState.storageAvailable && watchlistState.tokens.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!confirmClearAll ? (
                      <button
                        type="button"
                        data-testid="clear-all-saved-data-btn"
                        onClick={() => setConfirmClearAll(true)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        <span>Clear all saved data</span>
                      </button>
                    ) : (
                      <div
                        data-testid="clear-all-confirm-group"
                        className="flex flex-wrap items-center gap-2 rounded-lg bg-red-950/30 px-2.5 py-1.5"
                      >
                        <span className="text-xs font-medium text-red-200">
                          Remove all saved tokens and snapshots?
                        </span>
                        <button
                          type="button"
                          data-testid="confirm-clear-all-btn"
                          onClick={handleConfirmClearAllSavedData}
                          className="inline-flex min-h-[44px] items-center rounded-md bg-red-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-red-400"
                        >
                          Confirm clear all
                        </button>
                        <button
                          type="button"
                          data-testid="cancel-clear-all-btn"
                          onClick={() => setConfirmClearAll(false)}
                          className="inline-flex min-h-[44px] items-center rounded-md bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:text-slate-100"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Collapsible "How to read this" section */}
        <div
          data-testid="how-to-read-this"
          className="rounded-xl border border-slate-800 bg-[#111720]/90"
        >
          <button
            type="button"
            data-testid="how-to-read-toggle"
            aria-expanded={howToReadOpen}
            onClick={() => setHowToReadOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-medium text-slate-300 transition-colors hover:text-emerald-300"
          >
            <span className="inline-flex items-center gap-1.5">
              <HelpCircle className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>How to read this</span>
            </span>
            {howToReadOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
          </button>

          {howToReadOpen && (
            <div
              data-testid="how-to-read-content"
              className="space-y-2 border-t border-slate-800/80 px-3.5 py-3 text-xs leading-relaxed text-slate-300"
            >
              <ul className="space-y-1.5">
                <li>
                  <strong className="text-slate-100">Time Machine:</strong>{' '}
                  {STUDIO_TABS[0].description}
                </li>
                <li>
                  <strong className="text-slate-100">Migration Map:</strong>{' '}
                  {STUDIO_TABS[1].description}
                </li>
                <li>
                  <strong className="text-slate-100">Holders:</strong>{' '}
                  {STUDIO_TABS[2].description}
                </li>
                <li>
                  <strong className="text-slate-100">Autopsy:</strong>{' '}
                  {STUDIO_TABS[3].description}
                </li>
                <li>
                  <strong className="text-slate-100">Theatre:</strong>{' '}
                  {STUDIO_TABS[4].description}
                </li>
                <li data-testid="how-to-read-memory">
                  <strong className="text-slate-100">Watchlist &amp; Since your last visit:</strong>{' '}
                  {HOW_TO_READ_MEMORY_SENTENCE}
                </li>
              </ul>
              <p
                data-testid="how-to-read-disclaimer"
                className="border-t border-slate-800/80 pt-2 text-slate-400"
              >
                All scores, labels and events are computed by this app from CoinGecko data, not
                CoinGecko fields, and this app cannot prove why events happened.
              </p>
              <p
                data-testid="how-to-read-independence"
                className="text-slate-400"
              >
                Pool Autopsy Studio is an independent project, not affiliated with or endorsed by
                CoinGecko or GeckoTerminal.
              </p>
            </div>
          )}
        </div>

        {/* Loading State */}
        {scanState.status === 'loading' && (
          <section
            aria-label="Loading token overview"
            aria-live="polite"
            className="rounded-xl border border-slate-800 bg-[#111720] p-4 sm:p-5"
          >
            <div className="flex items-start gap-3">
              <Loader2
                className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-emerald-400"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-slate-100 sm:text-base">
                  Loading token overview &amp; all Solana pools...
                </h2>
                <p className="text-xs text-slate-400">
                  Querying GET /api/token/{scanState.address}/overview for token metadata, rule-based
                  Quick Verdict, and all active liquidity pools.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Clear Red Error Panel */}
        {scanState.status === 'error' && (
          <section
            role="alert"
            aria-live="assertive"
            data-testid="error-panel"
            className="rounded-xl border border-red-500/70 bg-red-950/50 p-4 sm:p-5"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold text-red-100 sm:text-base">
                    Forensic lookup failed
                  </h2>
                  {scanState.httpStatus && (
                    <span className="font-mono text-xs text-red-200/90 tabular-nums">
                      HTTP {scanState.httpStatus}
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-red-200 sm:text-sm">
                  {scanState.message}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Quick Verdict Card at the top when token overview is loaded */}
        {scanState.status === 'success' && (
          <QuickVerdictCard
            overview={scanState.overview}
            isSaved={activeSavedRecord !== null}
            storageAvailable={watchlistState.storageAvailable}
            storageUnavailableMessage={watchlistState.unavailableMessage}
            onToggleSaveToken={handleToggleSaveCurrentToken}
            sinceLastVisit={sinceLastVisitComparison}
          />
        )}

        {/* Active Tab Content */}
        {scanState.status === 'success' ? (
          activeTab === 'time_machine' ? (
            <TimeMachineTab overview={scanState.overview} />
          ) : activeTab === 'migration_map' ? (
            <MigrationMapTab overview={scanState.overview} />
          ) : activeTab === 'holders' ? (
            <HoldersTab
              overview={scanState.overview}
              openWalletProfile={openWalletProfile}
              onOpenWalletProfileChange={setOpenWalletProfile}
              onHoldersDiagnosticsChange={setHoldersPnlDiagnosticText}
            />
          ) : activeTab === 'autopsy' ? (
            <AutopsyTab
              overview={scanState.overview}
              openWalletProfile={openWalletProfile}
            />
          ) : (
            <TheatreTab overview={scanState.overview} />
          )
        ) : (
          scanState.status === 'idle' && (
            <div className="flex flex-col gap-3">
              <section
                aria-label={`${activeTabMeta.label} ready state`}
                data-testid="idle-prompt"
                className="rounded-xl border border-slate-800 bg-[#111720] p-4 sm:p-5"
              >
                <div className="max-w-2xl space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                    <activeTabMeta.Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{activeTabMeta.label} forensic tab active</span>
                  </div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Select or paste a Solana token to launch {activeTabMeta.label}
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-400 sm:text-sm">
                    Paste any Solana SPL token address above to load its Quick Verdict risk card,
                    discover all active DEX pools, mark the earliest pool among the top 20 by
                    volume, and explore historical OHLCV price &amp; volume migration.
                  </p>
                </div>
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
          )
        )}

        {/* Key-Test Diagnostics (hidden unless ?debug=1 is in the page URL) */}
        {showDebugDiagnostics && (
          <DiagnosticsPanel
            inspectedAddress={
              scanState.status === 'success' ? scanState.overview.address : null
            }
            holdersPnlDiagnosticText={
              holdersPnlDiagnosticText ??
              openWalletProfile?.pnl.holdersCountSummaryText ??
              null
            }
            openWalletPnlStatusText={openWalletProfile?.pnl.statusText ?? null}
          />
        )}
      </main>

      {/* Footer: one line only */}
      <footer className="border-t border-slate-800/80 bg-[#0B0F14]">
        <div
          className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 text-xs text-slate-400 sm:px-6"
          data-testid="app-footer"
        >
          <span className="font-medium text-slate-300">
            Scores, labels and events are computed by this app, not CoinGecko fields. Not financial
            advice. Independent project, not affiliated with or endorsed by CoinGecko or
            GeckoTerminal.
          </span>
        </div>
      </footer>
    </div>
  );
}
