# Pool Autopsy Studio

Pool Autopsy Studio reconstructs a Solana token's story in under a minute — tracking liquidity pools, multi-pool volume migration, top holder concentration, and major price and volume events using CoinGecko onchain and market data. It is built for researchers, writers, and traders who want transparent, rule-based facts and numbers rather than black-box scores or hype.

---

## Features

- **Time Machine:** Inspects up to the top 20 Solana liquidity pools by 24h volume and replays daily and hourly price and volume history back to pool creation or 730 days, with a **Log scale** chart toggle that defaults to on when the maximum price is more than 20x the minimum price.
- **Migration Map:** Charts daily volume and percentage share across the top tracked pools over time and detects sustained 5-day volume leadership changes, new pool launches, and volume drop-offs.
- **Holders, Wallet Profile & Holder count over time:** Breaks down the top 40 token holders into labeled pool/exchange accounts versus unlabeled wallets (`"Unlabeled wallet"` or CoinGecko's own label text only), flags concentrated holdings, charts **"Holder count over time"** (`7`, `30`, and `max` days from CoinGecko's `holders_chart` endpoint, cached 5 minutes, or showing `"Holder history unavailable"` when unavailable), and opens an interactive **Wallet Profile** when you tap any star or rank button — showing shortened address with Copy and Solscan link, current holding (tokens, USD value, `%` of supply), average buy price vs current price, buy/sell counts, realized and unrealized PnL with exact server-recorded PnL diagnostics (`"CoinGecko returned PnL fields for N of 40 holders"`, `"CoinGecko returned no PnL value for this wallet"`, or `"The PnL request was rejected (HTTP <status>); PnL is unavailable for this plan."`), matched `top_traders` stats (average sell price, total bought and sold USD), a server-computed **"Liquidity depth test (hypothetical, not a prediction)"** across the combined liquidity $L$ of all returned pools (up to 20) for `10%`, `25%`, `50%`, and `100%` of the wallet's holding (or `"Labeled account"` for labeled pool/exchange/program accounts), and neutral observed signals alongside `"Intent to sell: cannot be determined from public onchain data."`
- **Watchlist & "Since your last visit" browser memory:** Lets you save up to 20 tokens in your browser (`window.localStorage` only, wrapped in `try/catch`, with `"Clear all saved data"` and a two-step confirm), automatically records up to 30 snapshots per saved token (at most once per hour), and displays a **"Since your last visit"** comparison card on the Quick verdict area with neutral old-vs-new diffs and a table of the last 5 snapshots.
- **Autopsy:** Detects up to the top 5 price and volume events, renders a zoomed ±24h price and volume chart with a **Log scale** toggle (defaulting to on when `maxPrice > 20 * minPrice`), and checks ±48h context clues: new pools of the inspected token, multi-pool volume leadership shifts, and CoinGecko news.
- **Theatre:** Replays recorded new pools, sustained volume leadership changes, volume dry-ups, and up to 5 top pump, crash, and volume spike events of the inspected pool in chronological order with Play, Pause, Step back, Step forward, and `1x` / `2x` / `4x` speed controls, `"Step N of M"` progress bar, and a small price and volume chart of the inspected pool with a marker at each moment (placing the marker at the first candle with an explanatory note when an event happened before the inspected pool's chart data starts or belongs to a different pool, or showing `"Not enough events to replay."` when fewer than 3 events exist), using only rule-based events already computed by the app without any AI text generation.
- **Copy report:** Copies a plain-text "Token Story" summary containing the token's real symbol, earliest pool age among the top 20 by volume, the top 3 key migration moments by Δ share in date order, the analyzed pool and data window for price and volume, top-10 holder snapshot concentration, the open Wallet Profile's key numbers (holding, exact PnL status, and `"Liquidity depth test (hypothetical, not a prediction)"` including the `"Not meaningful: exceeds model range"` case when $V > 2L$, included only when a wallet profile is open), and the top 2 detected events with UTC-timestamped labeled price-move definitions and app-computed severity scores, ending with `"Powered by CoinGecko API (https://www.coingecko.com/en/api/). On-chain data provided by GeckoTerminal. Analysis by Pool Autopsy Studio. Not financial advice."`
- **Share on X:** Opens a pre-filled post strictly under 270 characters featuring the token name, one key finding with UTC-timestamped labeled price-move numbers computed by the app, `"Powered by CoinGecko API"`, and the tags `@coingecko_api @superteam`.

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

All CoinGecko requests are made on the server (`https://pro-api.coingecko.com/api/v3` with the `x-cg-pro-api-key` header), cached in server memory for 60 to 300 seconds, and retried once on HTTP 429.

| Endpoint path | Purpose |
| :--- | :--- |
| `GET /ping` | Verify server-side CoinGecko Pro API connectivity and key validity. |
| `GET /onchain/networks/solana/tokens/{address}/info` | Fetch Solana token metadata, holder count, top-10 holder percentage, mint/freeze authority status, GeckoTerminal score, and mapped `coingecko_coin_id`. |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Fetch the top 20 Solana DEX liquidity pools sorted by 24h USD volume (`include=base_token,quote_token,dex&page=1&sort=h24_volume_usd_desc`), including pool creation dates, reserve liquidity ($L$ in USD), and 24h trade counts. |
| `GET /onchain/networks/solana/pools/{pool_address}/ohlcv/{timeframe}` | Fetch historical `day` and `hour` OHLCV candles (`aggregate=1`, `limit=1000`, `currency=usd`, and `before_timestamp` backward pagination up to 730 days or pool creation). |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Fetch the current snapshot of up to 40 largest token holders (`holders=40&include_pnl_details=true`, falling back to `holders=40` if the plan rejects `include_pnl_details=true`) with balances, supply percentages, account labels, average buy price, buy/sell counts, and realized/unrealized PnL. |
| `GET /onchain/networks/solana/tokens/{address}/top_traders` | Fetch up to 50 top traders (`traders=50&include_address_label=true`) to match holder wallets by address and surface average sell price, total bought USD, and total sold USD (cached 60 seconds, retried once on 429; wrapped native tokens and stablecoins are handled gracefully). |
| `GET /onchain/networks/solana/tokens/{address}/holders_chart` | Fetch historical token holder counts (`days=7`, `30`, or `max`, cached 5 minutes on the server) for the **"Holder count over time"** chart in the Holders tab. |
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

- **100% rule-based in server code:** All risk scores (`Lower risk`, `Elevated risk`, `High risk`), concentration flags (`Concentrated holdings`), sustained volume leadership changes, price patterns (`Sharp pump, then large pullback`, `Sharp pump, pullback (recovered)`, `Volume spikes, price range-bound`, `Gradual decline`, `Stable`), volume statuses (`Rising`, `Steady`, `Declining`, `Dried up`, `Too early to tell`), anomaly detections, Wallet Profile liquidity depth tests, and chronological Theatre event replays are computed deterministically in TypeScript (`lib/scoring.ts`, `lib/autopsy.ts`, `lib/migration.ts`, `lib/holders.ts`, `lib/forensicAutopsy.ts`, `lib/theatre.ts`).
- **Wallet Profile & aggregated constant-product `"Liquidity depth test (hypothetical, not a prediction)"` formula:** Inside the Holders tab, tapping any star or rank button opens the Wallet Profile for that wallet. Wallet labels display `"Unlabeled wallet"` or CoinGecko's own label text only. Every number is labeled with its source, and null or missing fields are shown as `"Unavailable"`, never `0`.
  - **Aggregated liquidity $L$ across returned pools:** Let $L$ be the sum of liquidity (`reserve_in_usd`) of all pools returned for the token (up to 20), not only the top pool. Assuming a hypothetical sale is spread across those pools in proportion to each pool's liquidity is mathematically equivalent to a single constant-product pool of combined liquidity $L$ and token-side reserve $R = L / 2$.
  - **Formula for `10%`, `25%`, `50%`, and `100%` of the holding:** For USD value sold $V$:
    - $\text{estimated price change} = \left(\frac{R}{R + V}\right)^2 - 1$
    - $\text{estimated proceeds} = R \times \frac{V}{R + V}$
  - **Model range limit ($V > 2 \times L$) and floor (`"below -99%"`):** Both $L$ and the number of pools used are shown explicitly. If $V > 2 \times L$ for any row, the table displays `"Not meaningful: exceeds model range"` instead of numbers for that row, and adds the sentence `"This holding is N.N times the combined liquidity of the token's top pools; a pool-based estimate cannot describe a real sale of this size."` The app never displays `-100%` or numbers below `-99%`, displaying `"below -99%"` instead.
  - **Explanatory framing:** The section is titled `"Liquidity depth test (hypothetical, not a prediction)"` and includes `"Shows how deep the token's pools are relative to this holding. It does not mean this wallet plans to sell. An unlabeled large account may be a program, pool vault or custody account."` and `"Intent to sell: cannot be determined from public onchain data."` Labeled pool, exchange, or program accounts show `"Labeled account"` instead of a depth test table.
- **Fixed UTC-timestamped price-move definitions:** Every price-move percentage in the Quick verdict reason, Autopsy pattern line, event cards, 3-sentence summary, Theatre steps, Copy report, and Share on X text is labeled with its exact measurement definition — either `"max rise within a rolling 24h window (low to high)"` (for example `"+5333.4% max rise within a rolling 24h window (low to high): $0.00000347 on 5 Dec 12:00 to $0.000189 on 6 Dec 12:00 UTC"`) or `"flagged candle change (open to close)"` (for example `"-22.3% flagged candle change (open to close), 1h candle on 6 Dec 12:00 UTC: $0.000178 to $0.000138"`) — with its window start and end timestamps in UTC and the prices at those times. Where the same pump appears with different numbers across a rolling 24h low-to-high window versus a single flagged candle open-to-close move, both numbers are shown side-by-side with their labels.
- **Log scale price charts:** Both the Time Machine price chart and the zoomed Autopsy ±24h price chart include a `"Log scale"` toggle that defaults to on whenever `maxPrice > 20 * minPrice` and displays the `"Log scale"` label when active.
- **Verdict floor rule:** If the recent price swing signal is at its maximum points (`15/15`), OR top pool liquidity is under `$50K`, OR the oldest pool is under `7 days` old, the verdict can never be below `Elevated risk` even if the numeric score is lower. The numeric score stays unchanged and the UI displays `"Verdict raised to Elevated risk because: <triggering signal with value>."`
- **Large pullback vs. recovered classification:** `Sharp pump, then large pullback` requires a `50%+` price rise within 24 hours, a `40%+` drop from that peak within 7 days, AND the latest price still at least `40%` below that peak. If the `40%+` drop occurred within 7 days of the `50%+` pump but the latest price recovered to within `40%` of the peak, the pattern is labeled `Sharp pump, pullback (recovered)`. Both labels report peak price, post-peak low, the latest price with its `%` versus the peak, and `"latest price is N.Nx the pre-pump low"`.
- **Evidence, not proof of intent:** The app uses neutral exit-risk language and surfaces public market and onchain facts around major events, without claiming to prove why a price or volume move happened or who controlled an unlabeled wallet. Every Wallet Profile explicitly states: `"Intent to sell: cannot be determined from public onchain data."`
- **Known limitations:**
  - **Top 20 pools:** CoinGecko's token pools endpoint returns the top 20 pools sorted by current 24h volume (`Migration Map` tracks the top 6 of those); older pools that currently have zero volume and dropped out of the top 20 may not appear.
  - **Top 40 holders & exact PnL diagnostics:** CoinGecko returns the current top 40 holders (`holders=40`) and does not provide historical holder snapshots for past dates, so historical holder movement is marked `Unavailable` unless you previously saved a local snapshot. The server records the HTTP status of the `include_pnl_details=true` request and counts how many returned holders have non-null PnL fields, displaying the exact cause in both the Wallet Profile and under `?debug=1`: `"CoinGecko returned PnL fields for N of 40 holders"`, `"CoinGecko returned no PnL value for this wallet"`, or `"The PnL request was rejected (HTTP <status>); PnL is unavailable for this plan."`
  - **Top traders endpoint constraints:** CoinGecko's `top_traders` endpoint (`traders=50&include_address_label=true`) does not support wrapped native tokens (such as wrapped SOL) or stablecoins (such as USDC or USDT), and only returns the top 50 traders; wallets not present in `top_traders` or on unsupported tokens show `"Unavailable"` for `top_traders`-only fields.
  - **Liquidity depth test assumptions & range limits:** The `"Liquidity depth test (hypothetical, not a prediction)"` table aggregates `reserve_in_usd` across up to 20 returned pools ($L$) assuming a hypothetical sale is split proportionally to pool liquidity ($R = L / 2$). It ignores swap fees, concentrated liquidity (CLMM tick ranges), unreturned pools outside the top 20, and other buyers or sellers, and marks any row with $V > 2 \times L$ as `"Not meaningful: exceeds model range"` because a constant-product pool model cannot describe a real sale of that size.
  - **OHLCV data gaps:** CoinGecko omits candle timestamps on days or hours with zero trades. The app treats days before a pool's earliest returned candle as `no data` (gray) and missing days after the earliest candle as `$0` volume, and notes uncertainties where pool creation predates the earliest returned candle.

---

## Memory

- **Browser-only storage (`window.localStorage`):** All Watchlist items and historical token snapshots are stored exclusively in your browser via `window.localStorage`, wrapped in `try/catch`. Nothing is stored on or sent to our server.
- **Graceful fallback when blocked:** If `window.localStorage` is unavailable or blocked (for example in strict private browsing modes), the UI displays `"Saving is unavailable in this browser"` and keeps every other feature working normally.
- **What is stored:** Only token addresses, token names, symbols, numeric timestamps, verdict labels/scores, and numeric metrics (`priceUsd`, `topPoolLiquidityUsd`, `combinedVolume24hUsd`, `top10ShareExclLabeledPct` excluding labeled pool/exchange accounts, `totalHolders`, and `poolsCount`). API keys and personal data are never stored in the browser.
- **Retention & rate limits:** Limited to **20 saved tokens** and **30 snapshots per token**, recorded **at most once per hour** (`3,600,000 ms`) when a saved token is inspected.
- **User control & privacy note:** Includes a two-step `"Clear all saved data"` action and displays: `"Saved only in this browser. Nothing is sent to our server. Clearing browser data removes it."`

---

## Roadmap

- User accounts, server-side history, and automated alerts are not included in this app (all saved tokens and snapshots live strictly in your local browser).

---

## Security

- `COINGECKO_API_KEY` and `GEMINI_API_KEY` are read exclusively on the server via `process.env` inside Next.js API routes (`app/api/*`).
- Keys are never exposed in client bundles, browser network requests, UI components, or server logs.
- The optional `"Server key & API diagnostics"` panel is hidden by default and only rendered when `?debug=1` is present in the page URL.
- See `.env.example` for the required environment variable template.

---

## Attribution

- [Powered by CoinGecko API](https://www.coingecko.com/en/api/?utm_source=pool-autopsy-studio&utm_medium=referral)
- [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com?utm_source=pool-autopsy-studio&utm_medium=referral)

Follows the [CoinGecko Attribution Guide](https://brand.coingecko.com/resources/attribution-guide). Pool Autopsy Studio is an independent project, not affiliated with or endorsed by CoinGecko or GeckoTerminal. Scores, labels and events are computed by this app, not CoinGecko fields. Not financial advice.

---

## Hackathon Notice

Built during the hackathon (from 1 Dec 2026).
