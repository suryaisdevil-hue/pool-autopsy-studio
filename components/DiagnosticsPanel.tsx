'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Database, KeyRound } from 'lucide-react';
import { type EndpointKind } from '@/lib/formatters';
import { ResultPanel, type RequestState } from '@/components/ResultPanel';

const DIAGNOSTIC_ENDPOINTS: Record<
  EndpointKind,
  {
    route: string;
    buttonLabel: string;
    upstream: string;
  }
> = {
  ping: {
    route: '/api/ping',
    buttonLabel: 'Test key',
    upstream: 'https://pro-api.coingecko.com/api/v3/ping',
  },
  'sol-info': {
    route: '/api/sol-info',
    buttonLabel: 'Test Solana data',
    upstream:
      'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/So11111111111111111111111111111111111111112/info',
  },
};

interface DiagnosticsPanelProps {
  inspectedAddress?: string | null;
  holdersPnlDiagnosticText?: string | null;
  openWalletPnlStatusText?: string | null;
}

export function DiagnosticsPanel({
  inspectedAddress,
  holdersPnlDiagnosticText,
  openWalletPnlStatusText,
}: DiagnosticsPanelProps = {}) {
  const [open, setOpen] = useState(false);
  const [requestState, setRequestState] = useState<RequestState>({ status: 'idle' });
  const [fetchedPnlDiag, setFetchedPnlDiag] = useState<string | null>(null);
  const activeControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = inspectedAddress?.trim() ?? '';
    if (!trimmed) {
      return;
    }
    if (holdersPnlDiagnosticText) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    void fetch(`/api/token/${encodeURIComponent(trimmed)}/holders`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const raw = await res.text();
        if (!raw.trim()) return null;
        try {
          return JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .then((parsed) => {
        if (!active || !parsed) return;
        if (typeof parsed.pnlDetailsNote === 'string' && parsed.pnlDetailsNote.trim()) {
          setFetchedPnlDiag(parsed.pnlDetailsNote.trim());
        }
      })
      .catch(() => {
        // Ignore background debug diagnostic fetch error
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [inspectedAddress, holdersPnlDiagnosticText]);

  const effectiveHoldersPnlDiagnostic =
    holdersPnlDiagnosticText ?? (inspectedAddress?.trim() ? fetchedPnlDiag : null);

  const runCheck = async (endpoint: EndpointKind) => {
    const config = DIAGNOSTIC_ENDPOINTS[endpoint];

    if (activeControllerRef.current) {
      activeControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;

    const startedAt = performance.now();
    setRequestState({
      status: 'loading',
      endpoint,
      route: config.route,
    });

    try {
      const response = await fetch(config.route, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });

      const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
      const checkedAt = new Date();
      const rawText = await response.text();

      let parsed: unknown = null;
      let isJson = false;
      if (rawText.trim().length > 0) {
        try {
          parsed = JSON.parse(rawText);
          isJson = true;
        } catch {
          isJson = false;
        }
      }

      if (!response.ok) {
        const errorRecord =
          isJson && parsed && typeof parsed === 'object'
            ? (parsed as Record<string, unknown>)
            : null;
        const message =
          errorRecord && typeof errorRecord.error === 'string' && errorRecord.error.trim()
            ? errorRecord.error.trim()
            : `Server returned HTTP ${response.status}.`;

        setRequestState({
          status: 'error',
          endpoint,
          route: config.route,
          httpStatus: response.status,
          durationMs,
          checkedAt,
          message,
          ...(errorRecord && errorRecord.details !== undefined
            ? { details: errorRecord.details }
            : {}),
        });
        return;
      }

      if (!isJson) {
        setRequestState({
          status: 'error',
          endpoint,
          route: config.route,
          httpStatus: response.status,
          durationMs,
          checkedAt,
          message: 'Server returned an unexpected non-JSON response.',
        });
        return;
      }

      setRequestState({
        status: 'success',
        endpoint,
        route: config.route,
        httpStatus: response.status,
        durationMs,
        checkedAt,
        payload: parsed,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
      setRequestState({
        status: 'error',
        endpoint,
        route: config.route,
        httpStatus: null,
        durationMs,
        checkedAt: new Date(),
        message:
          err instanceof Error && err.message
            ? `Unable to reach the local server (${err.message}).`
            : 'Unable to reach the local server.',
      });
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
    }
  };

  const isLoading = requestState.status === 'loading';

  return (
    <section
      aria-label="API connection diagnostics"
      data-testid="debug-diagnostics-panel"
      className="border-t border-slate-800/80 pt-6"
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center justify-between gap-4 rounded-lg border border-slate-800 bg-[#111720] px-4 py-3 text-left transition-colors hover:border-slate-700 hover:bg-[#141C27] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
      >
        <div>
          <div className="text-sm font-medium text-slate-200">Server key &amp; API diagnostics</div>
          <div className="text-xs text-slate-400">
            Verify <code className="font-mono">/api/ping</code> and{' '}
            <code className="font-mono">/api/sol-info</code> directly
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        )}
      </button>

      {(effectiveHoldersPnlDiagnostic || openWalletPnlStatusText) && (
        <div
          data-testid="debug-holders-pnl-diagnostics"
          className="mt-3 rounded-lg border border-slate-800 bg-[#111720] px-4 py-3 font-mono text-xs text-slate-200"
        >
          <div className="text-[11px] font-semibold tracking-wide text-emerald-300 uppercase">
            Holders PnL API Diagnostics (include_pnl_details=true)
          </div>
          {effectiveHoldersPnlDiagnostic && (
            <div className="mt-1" data-testid="debug-pnl-holders-summary">
              {effectiveHoldersPnlDiagnostic}
            </div>
          )}
          {openWalletPnlStatusText &&
            openWalletPnlStatusText !== effectiveHoldersPnlDiagnostic && (
              <div className="mt-1 text-amber-200" data-testid="debug-pnl-open-wallet-status">
                Selected Wallet Profile: {openWalletPnlStatusText}
              </div>
            )}
        </div>
      )}

      {open && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => runCheck('ping')}
              disabled={isLoading && requestState.endpoint === 'ping'}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#141C27] px-5 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:border-slate-600 hover:bg-[#1A2433] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-70 whitespace-nowrap shrink-0"
            >
              <KeyRound className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              Test key
            </button>

            <button
              type="button"
              onClick={() => runCheck('sol-info')}
              disabled={isLoading && requestState.endpoint === 'sol-info'}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#141C27] px-5 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:border-slate-600 hover:bg-[#1A2433] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-70 whitespace-nowrap shrink-0"
            >
              <Database className="h-4 w-4 text-slate-300" aria-hidden="true" />
              Test Solana data
            </button>
          </div>

          <ResultPanel state={requestState} />
        </div>
      )}
    </section>
  );
}
