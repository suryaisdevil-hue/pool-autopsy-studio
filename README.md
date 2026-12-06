# Pool Autopsy Studio

Pool Autopsy Studio reconstructs a Solana token's story in under a minute — tracking liquidity pools, multi-pool volume migration, top holder concentration, and major price and volume events using CoinGecko onchain and market data. It is built for researchers, writers, and traders who want transparent, rule-based facts and numbers rather than black-box scores or hype.

---

## Features

- **Time Machine:** Inspects up to the top 20 Solana liquidity pools by 24h volume and replays daily and hourly price and volume history back to pool creation or 730 days.
- **Migration Map:** Charts daily volume and percentage share across the top tracked pools over time and detects sustained 5-day volume leadership changes, new pool launches, and volume drop-offs.
- **Holders:** Breaks down the top 40 token holders into labeled pool/exchange accounts versus unlabeled wallets, flags concentrated holdings, and compares current supply concentration against previous snapshots saved on your machine.
- **Autopsy:** Detects the top 5 statistical price and volume anomalies (`|z| >= 2.0` against a trailing 14-day baseline) and checks four ±48h context clues: new pools of the inspected token, multi-pool volume shifts, CoinGecko news, and whether top holder snapshot data covers that date.
- **Copy report:** Copies a plain-text "Token Story" summary containing the token's real symbol, earliest pool age among the top 20 by volume, the top 3 key migration moments by Δ share in date order, the analyzed pool and data window for price and volume, top-10 holder snapshot concentration, and the top 2 detected events with app-computed severity scores.
- **Share on X:** Opens a pre-filled post under 270 characters featuring the token name, one key finding with numbers computed by the app, a deep link to the current token page, and `@coingecko_api @superteam`.

---

## Quick start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
3. Put your own `COINGECKO_API_KEY` (required) and `GEMINI_API_KEY` (optional) in `.env`. Never commit `.env` to version control.
   - `GEMINI_API_KEY` is optional: without it, the app works in full and shows deterministic rule-based summaries.
4. Run the development server:
   ```bash
   npm run dev
   ```
   Or build and run the production server:
   ```bash
   npm run build
   npm start
   ```
5. Open `http://localhost:3000` in your browser (the server listens on `0.0.0.0:${PORT:-3000}` and exposes `GET /healthz` returning `200 "ok"` for container health checks).

All scripts in `package.json`:
- `npm run dev` — Run the development server (`tsx server.ts`).
- `npm run build` — Build the Next.js production bundle (`NODE_ENV=production next build`).
- `npm start` — Run the production server (`NODE_ENV=production tsx server.ts`).
- `npm run lint` — Run ESLint across the repository (`eslint .`).
- `npm run clean` — Clean the Next.js build cache (`next clean`).

---

## How CoinGecko API is used

All CoinGecko requests are made on the server (`https://pro-api.coingecko.com/api/v3` with the `x-cg-pro-api-key` header) and cached in server memory for 60 to 300 seconds.

| Endpoint path | Purpose |
| :--- | :--- |
| `GET /ping` | Verify server-side CoinGecko Pro API connectivity and key validity. |
| `GET /onchain/networks/solana/tokens/{address}/info` | Fetch Solana token metadata, holder count, top-10 holder percentage, mint/freeze authority status, GeckoTerminal score, and mapped `coingecko_coin_id`. |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Fetch the top 20 Solana DEX liquidity pools sorted by 24h USD volume (`include=base_token,quote_token,dex&page=1&sort=h24_volume_usd_desc`), including pool creation dates, reserve liquidity, and 24h trade counts. |
| `GET /onchain/networks/solana/pools/{pool_address}/ohlcv/{timeframe}` | Fetch historical `day` and `hour` OHLCV candles (`aggregate=1`, `limit=1000`, `currency=usd`, and `before_timestamp` backward pagination up to 730 days or pool creation). |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Fetch the current snapshot of up to 40 largest token holders (`holders=40`) with balances, supply percentages, and account labels. |
| `GET /onchain/networks/solana/tokens/{address}/top_traders` | Fetch top trader realized/unrealized PnL and buy/sell totals for the token. |
| `GET /onchain/networks/solana/new_pools` | Fetch newly created Solana liquidity pools (`include=base_token&page=1`) for the discovery radar. |
| `GET /onchain/networks/solana/trending_pools` | Fetch trending Solana liquidity pools (`include=base_token&page=1`) for the discovery radar. |
| `GET /news` | Fetch CoinGecko news articles filtered by `coin_id={coingecko_coin_id}` for ±48h event correlation in the Autopsy tab. |

---

## How Solana is used

- **Solana onchain endpoints:** Every onchain request targets CoinGecko's Solana network ID (`network = "solana"`).
- **Solana token mint addresses:** The app accepts base58 Solana SPL / Token-2022 mint addresses (for example `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` for Bonk) as input.
- **Solana pools, holders, and OHLCV:** All inspected DEX pools (Raydium, Orca, Meteora, Pump.fun, and others), pool creation timestamps, top-40 token holder accounts, mint/freeze authority flags, and pool-level OHLCV candles are Solana onchain data returned by CoinGecko.

---

## Screenshots

- Time Machine: `docs/screenshots/01-time-machine.png`
- Migration Map: `docs/screenshots/02-migration-map.png`
- Holders: `docs/screenshots/03-holders.png`
- Autopsy: `docs/screenshots/04-autopsy.png`

---

## How it works

- **100% rule-based in server code:** All risk scores (`Lower risk`, `Elevated risk`, `High risk`), concentration flags (`Concentrated holdings`), sustained volume leadership changes, price patterns (`Sharp pump then collapse`, `Volume spikes, price range-bound`, `Gradual decline`, `Stable`), volume statuses (`Rising`, `Steady`, `Declining`, `Dried up`, `Too early to tell`), and z-score anomaly detections are computed deterministically in server-side TypeScript (`lib/scoring.ts`, `lib/autopsy.ts`, `lib/migration.ts`, `lib/holders.ts`, `lib/forensicAutopsy.ts`).
- **Evidence, not proof of intent:** The app surfaces public market and onchain facts around major events, but it cannot prove why a price or volume move happened or who controlled an unlabeled wallet.
- **Known limitations:**
  - **Top 20 pools:** CoinGecko's token pools endpoint returns the top 20 pools sorted by current 24h volume (`Migration Map` tracks the top 6 of those); older pools that currently have zero volume and dropped out of the top 20 may not appear.
  - **Top 40 holders (current snapshot only):** CoinGecko returns the current top 40 holders (`holders=40`) and does not provide historical holder snapshots for past dates, so historical holder movement is marked `Unavailable` unless you previously saved a local snapshot.
  - **OHLCV data gaps:** CoinGecko omits candle timestamps on days or hours with zero trades. The app treats days before a pool's earliest returned candle as `no data` (gray) and missing days after the earliest candle as `$0` volume, and notes uncertainties where pool creation predates the earliest returned candle.

---

## Security

- `COINGECKO_API_KEY` and `GEMINI_API_KEY` are read exclusively on the server via `process.env` inside Next.js API routes (`app/api/*`).
- Keys are never exposed in client bundles, browser network requests, UI components, or server logs.
- See `.env.example` for the required environment variable template.

---

## Attribution

Data by CoinGecko API.

---

## Hackathon Notice

Built during the hackathon (from 1 Dec 2026).
