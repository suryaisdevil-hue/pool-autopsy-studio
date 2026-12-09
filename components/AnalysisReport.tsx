'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Info,
  Lightbulb,
  Newspaper,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { AiExplanationResult } from '@/lib/gemini';
import {
  VERDICT_DISCLAIMER_LINE,
  formatShareSummary,
  formatUsdCompact,
  type ConfidenceLevel,
  type EvidenceRule,
  type RiskAnalysisPayload,
} from '@/lib/scoring';

interface AnalysisReportProps {
  analysis: RiskAnalysisPayload;
  aiExplanation: AiExplanationResult;
}

function formatPriceUsd(price: number | null): string {
  if (price === null) return 'Unavailable';
  if (price >= 1) return `$${price.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(3)}`;
}

function formatPercent(val: number | null): string {
  if (val === null) return 'Unavailable';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function getVerdictTheme(verdict: RiskAnalysisPayload['verdict']) {
  if (verdict === 'Lower risk') {
    return {
      border: 'border-emerald-500/40',
      surface: 'bg-emerald-950/25',
      bar: 'bg-emerald-400',
      labelColor: 'text-emerald-300',
      scoreColor: 'text-emerald-200',
      rangeHint: '0–34 Lower risk range',
      Icon: ShieldCheck,
    };
  }
  if (verdict === 'Elevated risk') {
    return {
      border: 'border-amber-500/45',
      surface: 'bg-amber-950/25',
      bar: 'bg-amber-400',
      labelColor: 'text-amber-300',
      scoreColor: 'text-amber-200',
      rangeHint: '35–64 Elevated risk range',
      Icon: AlertTriangle,
    };
  }
  return {
    border: 'border-red-500/55',
    surface: 'bg-red-950/35',
    bar: 'bg-red-500',
    labelColor: 'text-red-300',
    scoreColor: 'text-red-200',
    rangeHint: '65–100 High risk range',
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

function getRuleStatusLabel(rule: EvidenceRule): string {
  if (rule.status === 'danger') return 'High risk';
  if (rule.status === 'warning') return 'Elevated risk';
  if (rule.status === 'unavailable') return 'Unavailable';
  return 'Lower risk';
}

const LANGUAGE_LABELS: Record<AiExplanationResult['language'], string> = {
  en: 'English',
  ta: 'தமிழ் (Tamil)',
  hi: 'हिन्दी (Hindi)',
};

export function AnalysisReport({ analysis, aiExplanation }: AnalysisReportProps) {
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [showConcentrationDetail, setShowConcentrationDetail] = useState(false);
  const theme = getVerdictTheme(analysis.verdict);
  const VerdictIcon = theme.Icon;
  const { token } = analysis;
  const concentrationFlag = analysis.concentrationFlag;

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(token.address);
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      setCopiedAddr(false);
    }
  };

  const handleShareResult = async () => {
    const summaryText = formatShareSummary(
      analysis,
      aiExplanation.ok ? aiExplanation.reasons : undefined,
    );
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2200);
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
        window.setTimeout(() => setCopiedShare(false), 2200);
      } catch {
        setCopiedShare(false);
      }
    }
  };

  return (
    <div className="flex flex-col gap-6" data-testid="analysis-report">
      {/* Big Verdict Card */}
      <section
        aria-label="Risk verdict"
        className={`rounded-xl border ${theme.border} ${theme.surface} p-6 sm:p-8`}
      >
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-700/70 bg-[#0B0F14]/80">
                <VerdictIcon className={`h-6 w-6 ${theme.labelColor}`} aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span
                    className={`text-2xl font-bold tracking-normal sm:text-3xl ${theme.labelColor}`}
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
                      className="inline-flex min-h-[26px] items-center gap-1 rounded-md border border-amber-500/60 bg-amber-950/70 px-2.5 py-0.5 text-xs font-semibold text-amber-200 transition-colors hover:border-amber-400 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                      <span>Concentrated holdings</span>
                    </button>
                  )}
                  <span className="font-mono text-xs text-slate-400">{theme.rangeHint}</span>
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
                <p className="text-xs text-slate-400">
                  {VERDICT_DISCLAIMER_LINE}
                </p>
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm text-slate-200">
                  <span className="font-semibold">
                    {token.name ?? 'Solana Token'}
                    {token.symbol ? ` (${token.symbol})` : ''}
                  </span>
                  {token.poolName && (
                    <span className="font-mono text-xs text-slate-400">
                      Top pool: {token.poolName}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <code className="break-all font-mono text-xs text-slate-400">
                    {token.address}
                  </code>
                  <button
                    type="button"
                    onClick={copyAddress}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded border border-slate-700/80 bg-[#0B0F14]/70 px-2 py-0.5 text-xs text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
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
                    className="inline-flex min-h-[28px] items-center gap-1.5 rounded border border-emerald-500/40 bg-[#0B0F14]/80 px-2.5 py-0.5 text-xs font-medium text-emerald-300 transition-colors hover:border-emerald-400 hover:bg-emerald-950/40 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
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

            {/* Large Numeric Risk Score */}
            <div className="flex items-baseline gap-1.5 sm:flex-col sm:items-end sm:gap-0.5">
              <div className="flex items-baseline gap-1">
                <span
                  className={`font-mono text-4xl font-bold tabular-nums sm:text-5xl ${theme.scoreColor}`}
                  data-testid="risk-score"
                >
                  {analysis.score}
                </span>
                <span className="font-mono text-base text-slate-400 tabular-nums">/ 100</span>
              </div>
              <span className="text-xs text-slate-400">Rule-based risk score</span>
            </div>
          </div>

          {/* Risk Meter Bar */}
          <div className="space-y-2">
            <div
              className="h-2.5 w-full overflow-hidden rounded-full bg-[#0B0F14]/90"
              role="progressbar"
              aria-valuenow={analysis.score}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Risk score out of 100"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${theme.bar}`}
                style={{ width: `${Math.max(4, analysis.score)}%` }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
              <span>0 Lower risk</span>
              <span>35 Elevated risk</span>
              <span>65 High risk</span>
              <span>100</span>
            </div>
          </div>

          {/* Live Market Snapshot */}
          <dl className="grid grid-cols-2 gap-4 border-t border-slate-800/80 pt-5 sm:grid-cols-4">
            <div className="space-y-1">
              <dt className="text-xs text-slate-400">Token price</dt>
              <dd className="font-mono text-sm font-medium text-slate-100 tabular-nums">
                {formatPriceUsd(token.priceUsd)}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs text-slate-400">Top pool liquidity</dt>
              <dd className="font-mono text-sm font-medium text-slate-100 tabular-nums">
                {token.liquidityUsd !== null ? formatUsdCompact(token.liquidityUsd) : 'Unavailable'}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs text-slate-400">24h volume</dt>
              <dd className="font-mono text-sm font-medium text-slate-100 tabular-nums">
                {token.volume24hUsd !== null ? formatUsdCompact(token.volume24hUsd) : 'Unavailable'}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs text-slate-400">24h price change</dt>
              <dd
                className={`font-mono text-sm font-medium tabular-nums ${
                  token.priceChange24hPct === null
                    ? 'text-slate-400'
                    : token.priceChange24hPct >= 0
                      ? 'text-emerald-300'
                      : 'text-red-300'
                }`}
              >
                {formatPercent(token.priceChange24hPct)}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Plain-Language AI Explanation */}
      <section
        aria-label="Plain-language explanation"
        className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-100">Plain-language explanation</h2>
          </div>
          <span className="font-mono text-xs text-slate-400">
            {LANGUAGE_LABELS[aiExplanation.language]}
          </span>
        </div>

        {aiExplanation.ok ? (
          <div className="space-y-5" data-testid="ai-explanation">
            <p className="text-sm leading-relaxed font-medium text-slate-100 sm:text-base">
              {aiExplanation.verdictText}
            </p>

            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-400">Key reasons from the data</h3>
              <ol className="space-y-2.5">
                {aiExplanation.reasons.map((reason, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-3 text-sm leading-relaxed text-slate-200"
                  >
                    <span className="mt-0.5 font-mono text-xs font-semibold text-slate-400 tabular-nums">
                      {idx + 1}.
                    </span>
                    <span>{reason}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0B0F14] p-4">
              <div className="flex items-start gap-3">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-amber-200">Practical tip</p>
                  <p className="text-sm leading-relaxed text-slate-200">
                    {aiExplanation.practicalTip}
                  </p>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-400">{aiExplanation.disclaimer}</p>
          </div>
        ) : (
          <div
            className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-950/30 p-4 text-sm text-amber-100"
            data-testid="ai-fallback-notice"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <p className="leading-relaxed">{aiExplanation.error}</p>
          </div>
        )}
      </section>

      {/* Transparent Evidence Breakdown Table */}
      <section
        aria-label="Evidence table"
        className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
      >
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Evidence breakdown ({analysis.rules.length} signals)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Every risk point is calculated transparently by server rules from CoinGecko Pro data.
            </p>
          </div>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            Total: {analysis.score} / 100
          </div>
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                <th className="py-3 pr-4">Signal</th>
                <th className="py-3 pr-4">Value</th>
                <th className="py-3 pr-4 text-right">Points</th>
                <th className="py-3 pl-4">Source endpoint</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-sm">
              {analysis.rules.map((rule) => (
                <tr key={rule.id} className="align-top transition-colors hover:bg-slate-900/50">
                  <td className="py-3.5 pr-4">
                    <div className="font-medium text-slate-100">{rule.signal}</div>
                    <div className="mt-0.5 text-xs text-slate-400">{rule.explanation}</div>
                    {rule.note && (
                      <div
                        className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-amber-300"
                        data-testid={`rule-note-${rule.id}`}
                      >
                        <Info className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                        <span>Note: {rule.note}</span>
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 pr-4">
                    <div className="font-mono text-xs text-slate-200 tabular-nums">
                      {rule.rawValue}
                    </div>
                    <div className={`mt-0.5 text-xs ${getRulePointColor(rule)}`}>
                      {getRuleStatusLabel(rule)}
                    </div>
                  </td>
                  <td className="py-3.5 pr-4 text-right font-mono text-sm font-semibold tabular-nums whitespace-nowrap">
                    <span className={getRulePointColor(rule)}>+{rule.points}</span>
                    {rule.maxPoints > 0 && (
                      <span className="text-xs font-normal text-slate-500">
                        {' '}
                        / {rule.maxPoints}
                      </span>
                    )}
                  </td>
                  <td className="max-w-[280px] py-3.5 pl-4 font-mono text-xs text-slate-400 break-words">
                    {rule.sourceEndpoint}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked List */}
        <div className="divide-y divide-slate-800/80 md:hidden">
          {analysis.rules.map((rule) => (
            <div key={rule.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium text-slate-100">{rule.signal}</span>
                <span
                  className={`font-mono text-sm font-semibold tabular-nums whitespace-nowrap ${getRulePointColor(rule)}`}
                >
                  +{rule.points}
                  {rule.maxPoints > 0 ? ` / ${rule.maxPoints}` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-mono text-slate-200 tabular-nums">{rule.rawValue}</span>
                <span className={getRulePointColor(rule)}>{getRuleStatusLabel(rule)}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">{rule.explanation}</p>
              {rule.note && (
                <div className="flex items-center gap-1.5 text-xs font-medium text-amber-300">
                  <Info className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>Note: {rule.note}</span>
                </div>
              )}
              <div className="break-all font-mono text-[11px] text-slate-500">
                {rule.sourceEndpoint}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Optional Token News (rendered only when articles exist) */}
      {analysis.news.length > 0 && (
        <section
          aria-label="Recent token news"
          className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
        >
          <div className="mb-4 flex items-center gap-2.5">
            <Newspaper className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-100">Related CoinGecko news</h2>
          </div>
          <ul className="divide-y divide-slate-800/80">
            {analysis.news.map((article) => (
              <li key={article.url} className="py-3 first:pt-0 last:pb-0">
                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start justify-between gap-3 text-sm text-slate-200 transition-colors hover:text-emerald-300"
                >
                  <span className="leading-snug">{article.title}</span>
                  <ExternalLink
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-emerald-300"
                    aria-hidden="true"
                  />
                </a>
                <div className="mt-1 font-mono text-xs text-slate-500">
                  {article.sourceName}
                  {article.postedAt ? ` · ${article.postedAt.slice(0, 10)}` : ''}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
