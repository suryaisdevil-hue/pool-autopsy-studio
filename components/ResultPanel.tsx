'use client';

import { useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Copy, Loader2, Terminal } from 'lucide-react';
import { formatApiResponse, formatTimestamp, type EndpointKind } from '@/lib/formatters';

export type RequestState =
  | { status: 'idle' }
  | {
      status: 'loading';
      endpoint: EndpointKind;
      route: string;
    }
  | {
      status: 'success';
      endpoint: EndpointKind;
      route: string;
      httpStatus: number;
      durationMs: number;
      checkedAt: Date;
      payload: unknown;
    }
  | {
      status: 'error';
      endpoint: EndpointKind;
      route: string;
      httpStatus: number | null;
      durationMs: number;
      checkedAt: Date;
      message: string;
      details?: unknown;
    };

interface ResultPanelProps {
  state: RequestState;
}

export function ResultPanel({ state }: ResultPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  if (state.status === 'idle') {
    return (
      <section
        aria-label="Test result"
        className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
      >
        <div className="flex items-start gap-3">
          <Terminal className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-slate-100">Ready to run a live check</h2>
            <p className="text-sm leading-relaxed text-slate-400">
              Select <span className="font-medium text-slate-200">Test key</span> to verify your
              CoinGecko Pro API key with <code className="font-mono text-slate-300">/api/ping</code>
              , or select <span className="font-medium text-slate-200">Test Solana data</span> to
              fetch wrapped SOL token metadata from{' '}
              <code className="font-mono text-slate-300">/api/sol-info</code>.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (state.status === 'loading') {
    return (
      <section
        aria-label="Test result"
        aria-live="polite"
        className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
      >
        <div className="flex items-center gap-3">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-emerald-400" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="text-base font-semibold text-slate-100">
              {state.endpoint === 'ping'
                ? 'Testing CoinGecko Pro API key...'
                : 'Fetching Solana token data...'}
            </p>
            <p className="font-mono text-xs text-slate-400">GET {state.route}</p>
          </div>
        </div>
      </section>
    );
  }

  if (state.status === 'error') {
    const detailsText =
      state.details !== undefined ? JSON.stringify(state.details, null, 2) : null;

    return (
      <section
        role="alert"
        aria-live="assertive"
        className="rounded-xl border border-red-500/70 bg-red-950/50 p-6 sm:p-8"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-base font-semibold text-red-100">Request failed</h2>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-red-200/90">
                  <span className="whitespace-nowrap">GET {state.route}</span>
                  <span className="whitespace-nowrap">
                    {state.httpStatus ? `HTTP ${state.httpStatus}` : 'Network error'}
                  </span>
                  <span className="whitespace-nowrap">{state.durationMs} ms</span>
                  <span className="whitespace-nowrap">{formatTimestamp(state.checkedAt)}</span>
                </div>
              </div>
              <p className="text-sm leading-relaxed text-red-200">{state.message}</p>
            </div>
          </div>

          {detailsText && (
            <div className="border-t border-red-500/30 pt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-red-200/90">Server response</span>
                <button
                  type="button"
                  onClick={() => handleCopy(detailsText)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-red-500/40 bg-red-950/70 px-3 py-1.5 text-xs font-medium text-red-100 transition-colors hover:bg-red-900/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400 whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy response
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-72 overflow-auto rounded-lg border border-red-500/30 bg-[#0B0F14] p-4 font-mono text-xs leading-relaxed text-red-100">
                {detailsText}
              </pre>
            </div>
          )}
        </div>
      </section>
    );
  }

  const formatted = formatApiResponse(state.endpoint, state.payload);

  return (
    <section
      aria-label="Test result"
      aria-live="polite"
      className="rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8"
    >
      <div className="flex flex-col gap-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 className="text-base font-semibold text-slate-100">{formatted.headline}</h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-slate-400">
                <span className="whitespace-nowrap text-emerald-400">HTTP {state.httpStatus}</span>
                <span className="whitespace-nowrap">GET {state.route}</span>
                <span className="whitespace-nowrap">{state.durationMs} ms</span>
                <span className="whitespace-nowrap">{formatTimestamp(state.checkedAt)}</span>
              </div>
            </div>
          </div>
        </div>

        {formatted.fields.length > 0 && (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 border-t border-slate-800/90 pt-5 sm:grid-cols-2">
            {formatted.fields.map((field) => (
              <div key={field.label} className="min-w-0 space-y-1">
                <dt className="text-xs font-medium text-slate-400">{field.label}</dt>
                <dd
                  className={
                    field.mono
                      ? 'break-all font-mono text-sm text-slate-100 tabular-nums'
                      : 'text-sm leading-relaxed text-slate-100'
                  }
                >
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <div className="border-t border-slate-800/90 pt-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-slate-400">Raw JSON returned by server</h3>
            <button
              type="button"
              onClick={() => handleCopy(formatted.prettyJson)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy JSON
                </>
              )}
            </button>
          </div>
          <pre className="max-h-96 overflow-auto rounded-lg border border-slate-800 bg-[#0B0F14] p-4 font-mono text-xs leading-relaxed text-slate-200">
            {formatted.prettyJson}
          </pre>
        </div>
      </div>
    </section>
  );
}
