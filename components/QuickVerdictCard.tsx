'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { TokenOverviewPayload } from '@/lib/autopsy';
import {
  VERDICT_DISCLAIMER_LINE,
  formatShareSummary,
  formatUsdCompact,
  type ConfidenceLevel,
  type EvidenceRule,
  type RiskAnalysisPayload,
} from '@/lib/scoring';

interface QuickVerdictCardProps {
  overview: TokenOverviewPayload;
}

function formatPriceUsd(price: number | null): string {
  if (price === null) return 'Unavailable';
  if (price >= 1) return `$${price.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(3)}`;
}

function getVerdictTheme(verdict: RiskAnalysisPayload['verdict']) {
  if (verdict === 'Lower risk') {
    return {
      border: 'border-emerald-500/40',
      surface: 'bg-emerald-950/20',
      bar: 'bg-emerald-400',
      labelColor: 'text-emerald-300',
      scoreColor: 'text-emerald-200',
      Icon: ShieldCheck,
    };
  }
  if (verdict === 'Elevated risk') {
    return {
      border: 'border-amber-500/45',
      surface: 'bg-amber-950/20',
      bar: 'bg-amber-400',
      labelColor: 'text-amber-300',
      scoreColor: 'text-amber-200',
      Icon: AlertTriangle,
    };
  }
  return {
    border: 'border-red-500/55',
    surface: 'bg-red-950/30',
    bar: 'bg-red-500',
    labelColor: 'text-red-300',
    scoreColor: 'text-red-200',
    Icon: ShieldAlert,
  };
}

function getConfidenceColor(confidence: ConfidenceLevel): string {
  if (confidence === 'High') return 'text-emerald-300';
  if (confidence === 'Medium') return 'text-amber-300';
  return 'text-red-300';
}

function getRulePointColor(rule: EvidenceRule): string {
  if (rule.status === 'danger') return 'text-red-300';
  if (rule.status === 'warning') return 'text-amber-300';
  if (rule.status === 'unavailable') return 'text-slate-400';
  return 'text-emerald-300';
}

export function QuickVerdictCard({ overview }: QuickVerdictCardProps) {
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const [showConcentrationDetail, setShowConcentrationDetail] = useState(false);

  const analysis = overview.quickVerdict;
  const theme = getVerdictTheme(analysis.verdict);
  const VerdictIcon = theme.Icon;
  const { token } = analysis;
  const concentrationFlag = analysis.concentrationFlag;

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(overview.address);
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      setCopiedAddr(false);
    }
  };

  const handleShareResult = async () => {
    const summaryText = formatShareSummary(analysis);
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = summaryText;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        setCopiedShare(true);
        window.setTimeout(() => setCopiedShare(false), 2000);
      } catch {
        setCopiedShare(false);
      }
    }
  };

  return (
    <section
      aria-label="Quick verdict"
      data-testid="quick-verdict-card"
      className={`rounded-xl border ${theme.border} ${theme.surface} p-4 sm:p-5`}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-700/70 bg-[#0B0F14]/80">
              <VerdictIcon className={`h-5 w-5 ${theme.labelColor}`} aria-hidden="true" />
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-xs font-medium text-slate-400">Quick verdict:</span>
                <span
                  className={`text-lg font-bold tracking-normal sm:text-xl ${theme.labelColor}`}
                  data-testid="verdict-label"
                >
                  {analysis.verdict}
                </span>
                {concentrationFlag?.flagged && (
                  <button
                    type="button"
                    data-testid="concentrated-holdings-chip"
                    aria-expanded={showConcentrationDetail}
                    onClick={() => setShowConcentrationDetail((prev) => !prev)}
                    className="inline-flex min-h-[24px] items-center gap-1 rounded-md border border-amber-500/60 bg-amber-950/70 px-2 py-0.5 text-xs font-semibold text-amber-200 transition-colors hover:border-amber-400 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                  >
                    <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>Concentrated holdings</span>
                  </button>
                )}
                <span className="font-mono text-xs text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span
                  className="font-mono text-xs text-slate-300 tabular-nums"
                  data-testid="confidence-label"
                >
                  Confidence:{' '}
                  <span className={`font-semibold ${getConfidenceColor(analysis.confidence)}`}>
                    {analysis.confidence}
                  </span>{' '}
                  <span className="text-slate-400">
                    ({analysis.availableCoreSignals}/{analysis.totalCoreSignals} signals)
                  </span>
                </span>
              </div>

              {analysis.verdictFloorReason && (
                <p
                  className="text-xs font-medium text-amber-200"
                  data-testid="verdict-floor-reason"
                >
                  {analysis.verdictFloorReason}
                </p>
              )}

              {concentrationFlag?.flagged && showConcentrationDetail && (
                <div
                  data-testid="concentrated-holdings-detail"
                  className="rounded-lg border border-amber-500/45 bg-amber-950/40 px-3 py-2 text-xs text-amber-100"
                >
                  <p className="font-medium text-amber-100">{concentrationFlag.sentence}</p>
                  <p className="mt-1 flex items-center gap-1 text-amber-200/90">
                    <Info className="h-3 w-3 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>{concentrationFlag.note}</span>
                  </p>
                </div>
              )}

              <p
                className="text-xs text-slate-400"
                data-testid="verdict-disclaimer-line"
              >
                {VERDICT_DISCLAIMER_LINE}
              </p>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-200">
                <span className="font-semibold">
                  {token.name ?? 'Solana Token'}
                  {token.symbol ? ` (${token.symbol})` : ''}
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-300 tabular-nums">
                  Price: {formatPriceUsd(token.priceUsd)}
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-300 tabular-nums">
                  Top pool liq:{' '}
                  {token.liquidityUsd !== null ? formatUsdCompact(token.liquidityUsd) : 'Unavailable'}
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-300 tabular-nums">
                  Pools found: {overview.pools.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <code className="break-all font-mono text-xs text-slate-400">
                  {overview.address}
                </code>
                <button
                  type="button"
                  onClick={copyAddress}
                  className="inline-flex min-h-[26px] items-center gap-1 rounded border border-slate-700/80 bg-[#0B0F14]/70 px-2 py-0.5 text-xs text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
                  aria-label="Copy token address"
                >
                  {copiedAddr ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleShareResult}
                  data-testid="share-result-btn"
                  className="inline-flex min-h-[26px] items-center gap-1 rounded border border-slate-700/80 bg-[#0B0F14]/70 px-2 py-0.5 text-xs text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
                >
                  {copiedShare ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                      Copied summary
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3 w-3" aria-hidden="true" />
                      Share result
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end sm:gap-1">
            <div className="flex items-baseline gap-1">
              <span
                className={`font-mono text-2xl font-bold tabular-nums sm:text-3xl ${theme.scoreColor}`}
                data-testid="risk-score"
              >
                {analysis.score}
              </span>
              <span className="font-mono text-xs text-slate-400 tabular-nums">/ 100 risk score</span>
            </div>

            <button
              type="button"
              onClick={() => setShowEvidence((prev) => !prev)}
              aria-expanded={showEvidence}
              data-testid="toggle-evidence-btn"
              className="inline-flex min-h-[28px] items-center gap-1 text-xs font-medium text-emerald-300 transition-colors hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
            >
              <span>{showEvidence ? 'Hide rule breakdown' : 'View rule breakdown'}</span>
              {showEvidence ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Compact Progress Meter */}
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F14]/90"
          role="progressbar"
          aria-valuenow={analysis.score}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Risk score out of 100"
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${theme.bar}`}
            style={{ width: `${Math.max(3, analysis.score)}%` }}
          />
        </div>

        {/* Collapsible Rule-Based Evidence Table */}
        {showEvidence && (
          <div
            className="border-t border-slate-800/80 pt-3.5"
            data-testid="quick-verdict-evidence"
          >
            <div className="divide-y divide-slate-800/70 text-xs">
              {analysis.rules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between"
                >
                  <div className="space-y-0.5 pr-4">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium text-slate-100">{rule.signal}</span>
                      <span className="font-mono text-slate-300 tabular-nums">{rule.rawValue}</span>
                    </div>
                    <p className="text-slate-400">{rule.explanation}</p>
                    {rule.note && (
                      <div className="flex items-center gap-1 text-amber-300">
                        <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Note: {rule.note}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex items-baseline gap-2 font-mono whitespace-nowrap shrink-0">
                    <span className={`font-semibold tabular-nums ${getRulePointColor(rule)}`}>
                      +{rule.points}
                      {rule.maxPoints > 0 ? `/${rule.maxPoints}` : ''} pts
                    </span>
                    <span className="text-[11px] text-slate-500">{rule.sourceEndpoint}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
