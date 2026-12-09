import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F14] text-slate-100">
      <main className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        <div className="max-w-md space-y-4 rounded-xl border border-slate-800 bg-[#111720] p-6 sm:p-8">
          <p className="font-mono text-xs font-semibold tracking-wider text-emerald-400 uppercase">
            404 · Not Found
          </p>
          <h1 className="text-xl font-semibold text-slate-50 sm:text-2xl">
            Page not found
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            The page you requested does not exist. Return to Pool Autopsy Studio to inspect a Solana token.
          </p>
          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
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
            Scores, labels and events are computed by this app, not CoinGecko fields. Not financial
            advice.
          </span>
        </div>
      </footer>
    </div>
  );
}
