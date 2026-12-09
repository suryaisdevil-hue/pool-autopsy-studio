'use client';

import Link from 'next/link';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="dark">
      <body className="flex min-h-screen flex-col bg-[#0B0F14] font-sans text-slate-100 antialiased">
        <main className="flex flex-1 flex-col items-center justify-center px-4 text-center">
          <div className="max-w-md space-y-4 rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8">
            <p className="font-mono text-xs font-semibold tracking-wider text-amber-400 uppercase">
              Application Error
            </p>
            <h1 className="text-xl font-semibold text-slate-50 sm:text-2xl">
              Something went wrong
            </h1>
            <p className="text-sm leading-relaxed text-slate-300">
              An unexpected error occurred while rendering this page.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => reset()}
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
              >
                Try again
              </button>
              <Link
                href="/"
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-slate-700 bg-[#0B0F14] px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white"
              >
                Back to home page
              </Link>
            </div>
          </div>
        </main>
        <footer className="border-t border-slate-800/80 bg-[#0B0F14]">
          <div
            className="mx-auto flex max-w-5xl items-center justify-between px-4 py-6 text-xs text-slate-400 sm:px-6"
            data-testid="app-footer"
          >
            <span className="font-medium text-slate-300">
              Scores, labels and events are computed by this app, not CoinGecko fields. Not
              financial advice.
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
