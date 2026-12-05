# Pool Autopsy Studio

A mobile-first, dark-UI Solana token forensics tool powered by the CoinGecko Pro On-Chain API. Enter any Solana token mint address to inspect a rule-based **Quick Verdict** risk score, every discovered Solana DEX liquidity pool, the **earliest pool among the top 20 by volume**, an interactive **Time Machine** historical OHLCV price & volume scrubber, a **Migration Map** tracing cross-DEX trading volume share and leadership changes over time, and a **Holder Constellation** visualizing supply concentration across ranked top holders.

> **Disclaimer:** Data by CoinGecko API. Scores and interpretations are computed by this app, not CoinGecko fields. Not financial advice.

---

## Architecture & Studio Structure

1. **Single Token Address Box:**
   - Validate any Solana SPL mint address (`32–44` Base58 characters) and click **Inspect token**. On first load, displays `"Paste a Solana token address to begin."` under the input.
2. **Quick Verdict Risk Card (`lib/scoring.ts`, `components/QuickVerdictCard.tsx`):**
   - Compact rule-based risk score (`0–100`), verdict (**Lower risk** `0–34`, **Elevated risk** `35–64`, **High risk** `65–100`), **Confidence** rating (`High / Medium / Low`), **Share result** clipboard summary, collapsible signal-by-signal evidence breakdown, and the line under the verdict: `"A risk indicator based on public data, not a safety guarantee."`
   - Includes:
     - **Concentrated Holdings Chip:** Shows an amber **"Concentrated holdings"** chip next to the verdict whenever the largest non-labeled wallet holds **25% or more** of supply, or the top 5 non-labeled wallets hold **60% or more** (without changing the risk score). Tapping the chip reveals one sentence with the actual numbers and the note: `"A large wallet may be a treasury, vesting or custody account; this app cannot tell."`
     - **Established-Asset Context:** `>100,000` holders, `gt_score > 80`, and pool age `> 1 year` treats active mint/freeze authority as `0`-point `"Centralized issuer controls (e.g. stablecoin)"`.
     - **Top-10 Holder Concentration:** Pool/exchange label exclusion or point-halving with a visible note.
     - **Largest Single Wallet Rule:** Excluding labeled pool/exchange accounts, adds `+5` points if the largest holder has `15–25%` of supply, `+10` points for `25–40%`, and `+15` points for `40%` or more, shown in the evidence table with the note: `"A large wallet may be a treasury, vesting or custody account; this app cannot tell."`
3. **Four Live Forensic Studio Tabs under the Address Box (Theatre tab hidden in `STUDIO_TABS` with `live: false` for easy re-enabling):**
   - **Time Machine (Live):** Interactive price & volume chart (`day` and `hour` OHLCV intervals), draggable historical time slider, selected candle readout (snapshot date, close price, volume, and **days since the earliest pool among the top 20 by volume**), clear marker for the **earliest pool among the top 20 by volume** creation date (with a visible note that older or smaller pools may exist), a coverage note stating how far back CoinGecko's OHLCV data goes (and stating clearly when the inspected pool is older than the data returned, noting that earlier dates have no data from CoinGecko rather than zero volume), and a clickable table of all discovered pools for the token.
     - **Daily OHLCV Pagination & CoinGecko Parameter Notes:** For daily OHLCV, the server requests `limit=1000` (the maximum candles per request documented on CoinGecko `/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}`) and paginates backward using `before_timestamp` (Unix seconds, passing `oldestCandleTimestamp - 1`) until reaching the pool creation date (`pool_created_at`) or **730 days**, with 5-minute caching (`300s`). *Note on CoinGecko OHLCV behavior:* CoinGecko omits days with no trades unless `include_empty_intervals=true` is passed, and on some plans/pools a single On-Chain OHLCV response returns at most ~180 days per page even when `limit=1000` is requested, so the server continues paging backward with `before_timestamp` until the target cutoff is reached or an empty page is returned.
     - **Pool Liquidity Field Note:** Pool liquidity in USD is read from `data[].attributes.reserve_in_usd` on `/onchain/networks/solana/tokens/{address}/pools`. Some Solana DEX pools (such as inactive pools, unindexed AMM vaults, or newly migrated pools) return `null` or `"0"` for `reserve_in_usd`; whenever liquidity is `0` or missing, the pools table displays `"n/a"` instead of `"$0.00"`.
   - **Migration Map (Live):** Cross-DEX trading volume migration analyzer across the token's top 6 pools by 24h volume (`lib/migration.ts`, `components/MigrationMapTab.tsx`):
     - **Stacked Area Chart of Volume Share (`0–100%`) & Unknown vs. Zero Volume:** Fetches daily OHLCV (`limit=1000` with backward `before_timestamp` pagination up to pool creation or 730 days, at most 3 pools in parallel, cached for 5 minutes). For each pool, days before its earliest returned candle are treated as **"no data" (unknown)**—never as `0` volume—while missing days after the pool's earliest returned candle (days omitted by CoinGecko because no trades occurred) are treated as **zero volume (`0`)**. The chart draws **"no data"** periods in **neutral gray**, shows a coverage line per pool in the legend (for example, `"data from 8 Jun 2026"`), and displays the note: **`"Gray = no data from CoinGecko for that period, not zero volume."`** Volume shares, daily leaders, sustained leadership changes, and events are computed **only for days where every tracked pool has data**.
      - **Server-Computed Migration Events & Noise Filtering (Not AI):**
        1. Each pool's daily percentage share of the token's total daily volume across the tracked pools (computed only on days where every tracked pool has data).
        2. **Sustained leadership changes:** For each complete-coverage day with total tracked volume of at least **$1,000**, finds the leading pool by volume. A pool becomes the **sustained leader** when it has led for **5 consecutive days**. Reports one event on the **first day** of that 5-day run whenever the sustained leader differs from the previous sustained leader (for example, `"Volume leadership moved from ACT/SOL on Meteora to ACT/SOL on Raydium on 8 Jun 2026"`), ignoring short flip-flops.
        3. **"New pool" markers:** Added on each pool's creation date (`pool_created_at`) when within the complete-coverage window.
        4. **7-Day Average `"Δ share"`:** Computed as the difference between the pool's 7-day average volume share after the event date and before it (for new pools, `before = 0`).
        5. **"Volume dried up" markers:** Triggered when a pool's 7-day rolling average volume falls below 10% of its own earlier 7-day average peak, ignoring pools whose peak daily volume never reached **$5,000**. The app never claims a pool was "drained" or "rugged" because CoinGecko OHLCV does not provide historical liquidity reserves.
        6. **Key Moments Card & All Events Pagination:** Displays a **"Key moments"** card above the event list showing up to **5 events in date order**, always including every sustained leadership change plus new-pool events of pools with at least **$5,000** peak daily volume whose 7-day average share after creation is at least **5%**, each as one plain-English sentence with numbers. If there was no sustained leadership change, displays `"Volume leadership did not change during this window."` Below it, the full **"All events"** list shows the **12 most recent events** by default with a **"Show all events"** button when more than 12 events exist.
   - **Holders — Holder Constellation (Live):** Interactive SVG constellation and supply concentration analyzer (`lib/holders.ts`, `components/HoldersTab.tsx`):
     - **Server-Computed Supply Concentration (`GET /api/token/:address/holders`):** Queries `/onchain/networks/solana/tokens/{address}/top_holders?holders=40` (the maximum 40 top holders allowed on Solana) and `/onchain/networks/solana/tokens/{address}/info` (`data.attributes.holders.count` for total holder count), reusing the 60-second cached responses from the overview request when available. Deterministically computes the share of supply held by the **top 1**, **top 5**, **top 10**, **top 20**, and **all other holders**, the count of holders labeled as pool/vault/exchange/program accounts (when such labels exist in the response), and the largest holder's percentage and USD value.
      - **Concentration Meters, Exclude-Labeled Toggle & Total Holders:** Displays concentration meters above the chart for Top 1, Top 5, Top 10, and Top 20 large holders with plain-English text (e.g., `"Top 10 wallets hold 38% of supply."`) alongside the total holder count. Includes a toggle **"Exclude labeled pool/exchange accounts"** (off by default) that recomputes the Top 1 / Top 5 / Top 10 / Top 20 percentages without labeled pool/vault/exchange/program accounts and lists which accounts were excluded.
      - **Mobile-First SVG Constellation:** Every holder is rendered as a star sized by percentage of supply, with Rank #1 brightest and biggest at the center, Ranks 2–10 on the first ring, Ranks 11–30 on the second ring, and Ranks 31+ on the outer ring. Labeled pool/exchange accounts are colored distinctly from unlabeled large holder wallets with a color legend. Tapping any star shows rank, shortened address, token amount, `%` of supply, USD value, and a **Copy address** button.
      - **Snapshot Note:** Includes the required disclaimer note (*"Based on a current snapshot of top holders. CoinGecko does not show whether different wallets belong to the same owner, and top holders may include pool or exchange accounts."*) and strictly uses `"large holders"` without claiming insiders, collusion, or rug pulls.
   - **Autopsy (Live):** Rule-based OHLCV forensic event detector and ±48-hour evidence correlator (`lib/forensicAutopsy.ts`, `components/AutopsyTab.tsx`):
     - **History Coverage Banner:** Displays `"Analyzing the latest N days of CoinGecko daily data. Earliest known pool: <age>."` at the top of the Autopsy tab, and adds `"Short history: results are limited."` whenever `N` is under 7 days.
     - **Server-Computed Event Detection (`GET /api/token/:address/autopsy?pool=<poolAddress>`):** Defaults to the token's highest-24h-volume pool, fetches paginated daily OHLCV (`limit=1000` with backward `before_timestamp` pagination up to pool creation or 730 days) and hourly OHLCV (latest window available, up to `limit=1000` hourly candles ≈ 41.6 days), passes `token=<tokenAddress>` when the inspected token is the pool's quote token, caches for 5 minutes (`300s`), retries once on HTTP 429, and marks any failed signal `"unavailable"`.
     - **Fixed-Rule Event Thresholds (Computed in Server Code, Not AI):**
       1. **Crash (`crash`):** Price drops **30% or more** from a rolling peak within 24 hours (hourly candles) or **40% or more** in one daily candle.
       2. **Pump (`pump`):** Price rises **50% or more** within 24 hours.
       3. **Volume spike (`volume_spike`):** Candle volume is **5x or more** the trailing median volume.
       4. **Volume dried up (`volume_dried_up`):** Requires at least **14 days of daily candles**; triggered when the 7-day rolling average volume falls below **10% of its earlier 7-day average peak**.
       - Returns up to the **5 most severe events** sorted by `severityScore` (`0–100`), showing **at most 2 events of the same type**, with `type`, `timestamp`, `priceBefore`, `priceAfter`, `pctChange`, and `volumeMultiple`. Times in the summary and event cards are formatted as `"3 Dec 18:00 UTC"` and prices are formatted in a consistent readable decimal format without scientific notation or raw unrounded float tails.
     - **±48-Hour Evidence Checklist (`"Possible contributing factors (evidence only)"`):** For each event, searches within 48 hours before and after the event timestamp for:
       1. **New pools created (±48h)** (from `data[].attributes.pool_created_at` on the token's pools endpoint). If the token's earliest pool is under **3 days old**, adds the note `"Token is very new, so new pools are expected"` and uses the status **`"Not informative"`** instead of `"Found"`.
       2. **Volume leader change between pools (±48h)** (reusing the cross-pool daily volume migration logic in `lib/migration.ts`).
       3. **CoinGecko news items published (±48h)** (`GET /news?coin_id={coingecko_coin_id}&per_page=20`, filtering by `posted_at` within ±48h). *Note on CoinGecko `/news` availability:* CoinGecko's `/news` endpoint filters articles by CoinGecko `coin_id` (`data.attributes.coingecko_coin_id` from `/onchain/networks/solana/tokens/{address}/info`). Many newer or unindexed Solana tokens have `coingecko_coin_id: null` or are not supported by the `/news` filter on certain API tiers; whenever `coingecko_coin_id` is absent or `/news` returns an error, the news checklist item is explicitly marked **`"Unavailable"`**.
     - **Pattern Label & Pool Status (Fixed Rules):**
       - **Pattern Label:** `"Sharp pump then collapse"` (only if price rose 50% or more within 24 hours AND later fell 40% or more from that peak within 7 days), `"Volume spikes, price range-bound"` (when there are volume spikes ≥5x median but price stayed within a 2x range over the window), `"Gradual decline"` (if price fell 30% or more over the window without a sharp 50%+ 24h spike), `"Stable"` (otherwise), or `"Not enough data"` (<5 candles). Displays the exact numbers that triggered the label in a small line directly beneath it.
       - **Status:** Compares the last 7-day average volume with the previous 30-day average:
         - **`"Too early to tell"`** when the pool has fewer than 14 days of daily candles (`< 14` daily candles).
         - **`"Dried up"`** when the last 7-day average volume is below 10% of its earlier 7-day average peak (`< 10%` of peak).
         - **`"Rising"`** when the last 7-day average volume is **150% or more** (`>= 150%`) of the previous 30-day average.
         - **`"Declining"`** when the last 7-day average volume is **50% or less** (`<= 50%`) of the previous 30-day average.
         - **`"Steady"`** otherwise (between `50%` and `150%` of the previous 30-day average).
         - Displays the exact numbers behind the Status label in a small line directly beneath it, ensuring the Status label never contradicts the numbers shown.
     - **Zoomed ±24h Chart & 3-Sentence Plain-English Summary:** Tapping any event renders a zoomed price and volume SVG chart for 24 hours before and after the event with the event marked on the timeline and non-overlapping x-axis labels (showing only the start, event, and end timestamps with horizontal spacing), plus the evidence checklist. Also sends **only** the computed events JSON to Gemini (`gemini-4-hydrogen`) on the server (30-second timeout, 1 retry) for a 3-sentence plain-English summary using only the given numbers; if Gemini fails, times out, or is unconfigured, displays a deterministic rule-based 3-sentence summary and a **"Retry summary"** button.
     - **Mandatory Note & Wording Discipline:** Includes *"This autopsy shows what the data recorded around each event. It cannot prove why it happened. Not financial advice."* and never uses the words `rug pull`, `scam`, `fraud`, or `insider`.

---

## Server API Endpoints

All CoinGecko Pro API requests are executed strictly on the server against `https://pro-api.coingecko.com/api/v3` using the `x-cg-pro-api-key` header read from `process.env.COINGECKO_API_KEY`. Every endpoint retries once automatically on **HTTP 429** and marks any failed upstream signal or pool as `"unavailable"` without crashing.

| App Endpoint | Upstream CoinGecko Pro Endpoint(s) | Cache TTL & Concurrency | Purpose |
| --- | --- | --- | --- |
| `GET /api/token/:address/overview` | `GET /onchain/networks/solana/tokens/{address}/info`<br>`GET /onchain/networks/solana/tokens/{address}/pools?include=base_token,quote_token,dex&page=1&sort=h24_volume_usd_desc`<br>`GET /onchain/networks/solana/tokens/{address}/top_holders?holders=40`<br>`GET /onchain/networks/solana/tokens/{address}/top_traders`<br>`GET /onchain/networks/solana/pools/{top_pool}/ohlcv/hour?aggregate=1&limit=24` | 60 seconds | Shared server layer returning token info, **all discovered pools** from the top 20 by 24h volume (pool address, DEX name, `pool_created_at`, `reserve_in_usd` liquidity USD, 24h volume USD), the earliest pool among the top 20 by volume, signal availability statuses, and the computed `Quick Verdict` risk analysis |
| `GET /api/pool/:poolAddress/history?timeframe=day\|hour[&poolCreatedAt=...]` | `GET /onchain/networks/solana/pools/{pool_address}/ohlcv/day?aggregate=1&limit=1000&currency=usd[&before_timestamp={ts}]`<br>`GET /onchain/networks/solana/pools/{pool_address}/ohlcv/hour?aggregate=1&limit=180&currency=usd` | 5 minutes (`300s`) for daily paginated OHLCV; 60 seconds for hourly OHLCV | Fetches historical daily (`day`, paginating backward via `before_timestamp` up to pool creation or 730 days) or hourly (`hour`) OHLCV candles for a selected pool, sorted chronologically for the Time Machine chart & slider, along with data coverage metadata (explicitly noting when the pool is older than the data returned) |
| `GET /api/token/:address/migration` | `GET /onchain/networks/solana/tokens/{address}/pools?include=base_token,quote_token,dex&page=1&sort=h24_volume_usd_desc`<br>`GET /onchain/networks/solana/pools/{pool_address}/ohlcv/day?aggregate=1&limit=1000&currency=usd[&token={address}][&before_timestamp={ts}]` | 5 minutes (`300s`), max 3 concurrent OHLCV requests | Selects up to 6 pools with the highest 24h volume, fetches paginated daily OHLCV up to pool creation or 730 days (passing `token=<tokenAddress>` when the inspected token is the quote token), treats days before each pool's earliest candle as `"no data"` (unknown) and missing days after as `0` volume, and computes volume shares, sustained leadership changes, and events only on days where every tracked pool has data |
| `GET /api/token/:address/holders` | `GET /onchain/networks/solana/tokens/{address}/top_holders?holders=40`<br>`GET /onchain/networks/solana/tokens/{address}/info` | 60 seconds (reuses overview cache) | Fetches up to 40 top holders on Solana and total holder count, returning `"unavailable"` on failure and computing Top 1 / 5 / 10 / 20 / All Other supply shares, labeled pool/vault/exchange/program account counts, largest holder summary, and Holder Constellation ring assignments |
| `GET /api/token/:address/autopsy?pool=<poolAddress>` | `GET /onchain/networks/solana/tokens/{address}/pools?include=base_token,quote_token,dex&page=1&sort=h24_volume_usd_desc`<br>`GET /onchain/networks/solana/tokens/{address}/info`<br>`GET /onchain/networks/solana/pools/{pool_address}/ohlcv/day?aggregate=1&limit=1000&currency=usd[&token={address}][&before_timestamp={ts}]`<br>`GET /onchain/networks/solana/pools/{pool_address}/ohlcv/hour?aggregate=1&limit=1000&currency=usd[&token={address}]`<br>`GET /news?coin_id={coingecko_coin_id}&per_page=20` | 5 minutes (`300s`), retry once on HTTP 429 | Runs fixed-rule event detection (`crash`, `pump`, `volume_spike`, `volume_dried_up`) on paginated daily (up to 730 days or pool creation) and hourly OHLCV candles, builds the ±48h contributing evidence checklist (`Found` / `Not found` / `Unavailable` / `Not informative`), classifies the pool pattern and volume status (`Rising` / `Steady` / `Declining` / `Dried up` / `Too early to tell`), and produces a 3-sentence plain-English summary |
| `GET /api/ping` | `GET /ping` | 60 seconds | Server-side CoinGecko Pro API key health check |
| `GET /api/sol-info` | `GET /onchain/networks/solana/tokens/So11111111111111111111111111111111111111112/info` | 60 seconds | Server-side Solana on-chain token metadata check |
| `GET /api/discover` | `GET /onchain/networks/solana/new_pools?include=base_token&page=1`<br>`GET /onchain/networks/solana/trending_pools?include=base_token&page=1` | 60 seconds | Returns up to 10 new and 10 trending Solana pools |
| `POST /api/analyze` | Parallel token info, top holders, top traders, top pools, pool OHLCV, and optional `/news` | 60 seconds | Full rule-based risk analysis endpoint |

---

## Setup & Running Locally (or on a Linux VPS)

### 1. Environment Variables

Copy `env.example` (or `.env.example`) to `.env` and set your server-side API key:

```bash
cp env.example .env
```

```env
COINGECKO_API_KEY=your_coingecko_pro_api_key
GEMINI_API_KEY=your_gemini_api_key_optional
```

- `.env` is listed in `.gitignore` and must never be committed.
- `COINGECKO_API_KEY` and `GEMINI_API_KEY` are read **only on the server** from `process.env` and are never sent to the browser, logged, or echoed in error messages.

### 2. Install, Run & Test

```bash
npm install
npm run dev
```

Production build & start (Linux VPS):

```bash
npm run build
NODE_ENV=production npm start
```

Run unit tests:

```bash
npx --yes tsx --test lib/coingecko.test.ts lib/scoring.test.ts lib/formatters.test.ts lib/discover.test.ts lib/autopsy.test.ts lib/migration.test.ts lib/holders.test.ts lib/forensicAutopsy.test.ts
```

---

Data by CoinGecko API. Scores and interpretations are computed by this app, not CoinGecko fields. Not financial advice.
