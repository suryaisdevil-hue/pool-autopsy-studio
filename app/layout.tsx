import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pool Autopsy Studio — Solana Token Forensics',
  description:
    'Solana token forensics studio powered by CoinGecko Pro on-chain data. Inspect rule-based Quick Verdict risk scores, all discovered DEX pools, and historical OHLCV Time Machine timelines.',
  openGraph: {
    title: 'Pool Autopsy Studio — Solana Token Forensics',
    description:
      'Solana token forensics studio powered by CoinGecko Pro on-chain data. Inspect rule-based Quick Verdict risk scores, all discovered DEX pools, and historical OHLCV Time Machine timelines.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Pool Autopsy Studio — Solana Token Forensics',
    description:
      'Solana token forensics studio powered by CoinGecko Pro on-chain data. Inspect rule-based Quick Verdict risk scores, all discovered DEX pools, and historical OHLCV Time Machine timelines.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#0B0F14] font-sans text-slate-100 antialiased selection:bg-emerald-500/25 selection:text-emerald-100"
      >
        {children}
      </body>
    </html>
  );
}
