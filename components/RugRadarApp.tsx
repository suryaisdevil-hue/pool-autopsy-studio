'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  FlaskConical,
  HelpCircle,
  Loader2,
  Microscope,
  Search,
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
      'Inspect the Holder Constellation across ranked top holders, supply concentration meters, and pool/exchange wallet labels. Tap any star or rank button to open a Wallet Profile showing holding size, CoinGecko PnL and top-trader stats, neutral observed signals, and a hypothetical Liquidity depth test across the token’s combined pool liquidity.',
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
  | { status: 'success'; overview: TokenOverviewPayload }
  | { status: 'error'; message: string; httpStatus: number | null };

export function RugRadarApp() {
  const [address, setAddress] = useState('');
  const [activeTab, setActiveTab] = useState<StudioTabId>('time_machine');
  const [howToReadOpen, setHowToReadOpen] = useState(false);
  const [showDebugDiagnostics, setShowDebugDiagnostics] = useState(false);
  const [scanState, setScanState] = useState<OverviewScanState>({ status: 'idle' });
  const [openWalletProfile, setOpenWalletProfile] = useState<WalletProfileData | null>(null);
  const [holdersPnlDiagnosticText, setHoldersPnlDiagnosticText] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const syncDebugParam = () => {
      const params = new URLSearchParams(window.location.search);
      setShowDebugDiagnostics(params.get('debug') === '1');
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

      setScanState({
        status: 'success',
        overview: parsed as unknown as TokenOverviewPayload,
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

  const isLoading = scanState.status === 'loading';
  const activeTabMeta =
    VISIBLE_STUDIO_TABS.find((t) => t.id === activeTab) ?? VISIBLE_STUDIO_TABS[0];

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F14] text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#0B0F14]/95">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-6 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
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
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-7 sm:px-6 sm:py-9">
        {/* Hero & Single Token Address Input Box */}
        <section className="space-y-5">
          <div className="space-y-2">
            <h1 className="max-w-2xl text-2xl font-semibold tracking-normal text-slate-50 [text-wrap:balance] sm:text-3xl">
              Pool Autopsy Studio — Solana Token Forensics
            </h1>
            <p
              data-testid="page-subtitle"
              className="max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base"
            >
              A Solana token&apos;s story in under a minute: pools, volume migration, holders and
              price events, from CoinGecko data. For researchers, writers and traders.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-slate-800 bg-[#111720] p-4 sm:p-5"
          >
            <div className="flex flex-col gap-3.5">
              <label
                htmlFor="solana-address-input"
                className="block text-xs font-medium text-slate-300"
              >
                Solana token contract address
              </label>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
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
                    className="min-h-[46px] w-full rounded-lg border border-slate-700 bg-[#0B0F14] py-2.5 pr-10 pl-3.5 font-mono text-sm text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                  />
                  {address.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAddress('')}
                      aria-label="Clear address"
                      className="absolute right-2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  data-testid="inspect-token-btn"
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-wait disabled:opacity-75 whitespace-nowrap shrink-0"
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

          {/* Live Studio Tabs under the address box: Time Machine, Migration Map, Holders, Autopsy */}
          <div
            role="tablist"
            aria-label="Pool Autopsy Studio forensic views"
            data-testid="studio-tabs"
            className="flex overflow-x-auto rounded-xl border border-slate-800 bg-[#111720] p-1.5"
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
                  className={`flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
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

          {/* Collapsible "How to read this" section under the tabs */}
          <div
            data-testid="how-to-read-this"
            className="rounded-xl border border-slate-800 bg-[#111720]/90"
          >
            <button
              type="button"
              data-testid="how-to-read-toggle"
              aria-expanded={howToReadOpen}
              onClick={() => setHowToReadOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-medium text-slate-300 transition-colors hover:text-emerald-300"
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
                className="space-y-2 border-t border-slate-800/80 px-4 py-3 text-xs leading-relaxed text-slate-300"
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
        </section>

        {/* Loading State */}
        {scanState.status === 'loading' && (
          <section
            aria-label="Loading token overview"
            aria-live="polite"
            className="rounded-xl border border-slate-800 bg-[#111720] p-6"
          >
            <div className="flex items-start gap-3.5">
              <Loader2
                className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-emerald-400"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-100">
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
            className="rounded-xl border border-red-500/70 bg-red-950/50 p-6"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base font-semibold text-red-100">Forensic lookup failed</h2>
                  {scanState.httpStatus && (
                    <span className="font-mono text-xs text-red-200/90 tabular-nums">
                      HTTP {scanState.httpStatus}
                    </span>
                  )}
                </div>
                <p className="text-sm leading-relaxed text-red-200">{scanState.message}</p>
              </div>
            </div>
          </section>
        )}

        {/* Quick Verdict Card at the top when token overview is loaded */}
        {scanState.status === 'success' && (
          <QuickVerdictCard overview={scanState.overview} />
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
            <div className="flex flex-col gap-4">
              <section
                aria-label={`${activeTabMeta.label} ready state`}
                data-testid="idle-prompt"
                className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
              >
                <div className="max-w-2xl space-y-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                    <activeTabMeta.Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{activeTabMeta.label} forensic tab active</span>
                  </div>
                  <h2 className="text-lg font-semibold text-slate-100">
                    Select or paste a Solana token to launch {activeTabMeta.label}
                  </h2>
                  <p className="text-sm leading-relaxed text-slate-400">
                    Paste any Solana SPL token address above to load its Quick Verdict risk card,
                    discover all active DEX pools, mark the earliest pool among the top 20 by
                    volume, and explore historical OHLCV price &amp; volume migration.
                  </p>
                </div>
              </section>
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

      {/* Footer */}
      <footer className="border-t border-slate-800/80 bg-[#0B0F14]">
        <div
          className="mx-auto flex max-w-5xl items-center justify-between px-4 py-6 text-xs text-slate-400 sm:px-6"
          data-testid="app-footer"
        >
          <span className="font-medium text-slate-300">
            Scores, labels and events are computed by this app, not CoinGecko fields. Not financial
            advice.
          </span>
        </div>
      </footer>
    </div>
  );
}
