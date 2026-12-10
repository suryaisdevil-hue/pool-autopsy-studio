import {
  CACHE_TTL_MS,
  OHLCV_HISTORY_CACHE_TTL_MS,
  buildTokenHoldersChartUrl,
  buildTokenInfoUrl,
  buildTokenPoolsWithDexUrl,
  buildTopHoldersUrl,
  buildTopTradersUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
  type CoinGeckoFetchOptions,
  type CoinGeckoHoldersChartDays,
} from './coingecko.ts';
import { isNonEoaHolderLabel, selectPrimaryPool } from './scoring.ts';

export type ConstellationRing = 'center' | 'ring1' | 'ring2' | 'outer';

export const WALLET_INTENT_DISCLAIMER_TEXT =
  'Intent to sell: cannot be determined from public onchain data.';

export const LIQUIDITY_DEPTH_TEST_TITLE =
  'Liquidity depth test (hypothetical, not a prediction)';

export const LIQUIDITY_DEPTH_TEST_DESCRIPTION =
  "Shows how deep the token's pools are relative to this holding. It does not mean this wallet plans to sell. An unlabeled large account may be a program, pool vault or custody account.";

export const SELL_ESTIMATE_NOTE_TEXT =
  'Estimate only. Ignores fees, concentrated liquidity, other pools and other sellers. Not a prediction.';

export const EXCEEDS_MODEL_RANGE_TEXT = 'Not meaningful: exceeds model range';

export const PNL_NO_VALUE_FOR_WALLET_TEXT =
  'CoinGecko returned no PnL value for this wallet';

export function formatPnlHoldersCountDiagnostic(
  holdersWithPnlCount: number,
  totalHoldersSlot: number = 40,
): string {
  return `CoinGecko returned PnL fields for ${holdersWithPnlCount} of ${totalHoldersSlot} holders`;
}

export function formatPnlRejectedDiagnostic(httpStatus: number): string {
  return `The PnL request was rejected (HTTP ${httpStatus}); PnL is unavailable for this plan.`;
}

export function buildExceedsModelRangeSentence(
  holdingToLiquidityMultiple: number,
): string {
  return `This holding is ${holdingToLiquidityMultiple.toFixed(1)} times the combined liquidity of the token's top pools; a pool-based estimate cannot describe a real sale of this size.`;
}

export function formatDepthTestPriceChangePct(pct: number): string {
  const rounded = Number(pct.toFixed(2));
  if (rounded < -99) {
    return 'below -99%';
  }
  return `${rounded.toFixed(2)}%`;
}

export const SELL_ESTIMATE_PERCENTS = [10, 25, 50, 100] as const;

export type SellEstimatePercent = (typeof SELL_ESTIMATE_PERCENTS)[number];

export interface SellImpactRow {
  percentageSold: SellEstimatePercent;
  valueSoldUsd: number;
  exceedsModelRange: boolean;
  notMeaningfulText: string | null;
  estimatedPriceChangePct: number | null;
  estimatedPriceChangeDisplay: string;
  estimatedProceedsUsd: number | null;
}

export interface WalletSellImpactEstimate {
  status: 'ok' | 'labeled_account' | 'unavailable';
  statusLabel: string | null;
  poolsCount: number;
  combinedLiquidityUsd: number | null;
  combinedVolume24hUsd: number | null;
  topPoolAddress: string | null;
  topPoolName: string | null;
  topPoolDexName: string | null;
  topPoolLiquidityUsd: number | null;
  topPoolVolume24hUsd: number | null;
  tokenReserveUsd: number | null;
  holdingValueUsd: number | null;
  holdingToLiquidityMultiple: number | null;
  holdingToLiquidityText: string | null;
  holdingToVolume24hPct: number | null;
  holdingToVolume24hText: string | null;
  exceedsModelRange: boolean;
  exceedsModelRangeSentence: string | null;
  rows: SellImpactRow[];
  note: string;
  source: string;
}

export interface WalletProfileHolding {
  tokenAmount: number | null;
  tokenAmountRaw: string | null;
  valueUsd: number | null;
  supplyPct: number | null;
  source: string;
}

export interface WalletProfilePnl {
  pnlDetailsAvailable: boolean;
  pnlRequestHttpStatus: number | null;
  holdersWithPnlCount: number;
  holdersCountSummaryText: string;
  statusText: string;
  averageBuyPriceUsd: number | null;
  averageBuyPriceSource: string;
  currentPriceUsd: number | null;
  currentPriceSource: string;
  buyVsCurrentPricePctDiff: number | null;
  buyVsCurrentPriceSource: string;
  totalBuyCount: number | null;
  totalSellCount: number | null;
  realizedPnlUsd: number | null;
  realizedPnlPct: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  source: string;
}

export interface WalletProfileTopTrader {
  matched: boolean;
  endpointStatus: 'ok' | 'unsupported_token' | 'unavailable';
  statusNote: string | null;
  averageSellPriceUsd: number | null;
  totalBuyUsd: number | null;
  totalSellUsd: number | null;
  traderLabel: string | null;
  source: string;
}

export type ObservedPnlDirection = 'positive' | 'negative' | 'zero' | 'unavailable';

export interface WalletProfileObservedSignals {
  sellsVsBuysText: string;
  realizedPnlDirection: ObservedPnlDirection;
  realizedPnlText: string;
  unrealizedPnlDirection: ObservedPnlDirection;
  unrealizedPnlText: string;
}

export interface WalletProfileData {
  rank: number;
  address: string;
  shortAddress: string;
  explorerUrl: string | null;
  label: string | null;
  labelSource: string | null;
  isPoolOrExchangeLabeled: boolean;
  holding: WalletProfileHolding;
  pnl: WalletProfilePnl;
  topTrader: WalletProfileTopTrader;
  sellImpact: WalletSellImpactEstimate;
  intentLine: string;
  observedSignals: WalletProfileObservedSignals;
}

export interface ConstellationHolderItem {
  rank: number;
  address: string;
  shortAddress: string;
  label: string | null;
  isPoolOrExchangeLabeled: boolean;
  amount: number;
  amountRaw: string;
  percentage: number;
  valueUsd: number | null;
  explorerUrl: string | null;
  ring: ConstellationRing;
  profile: WalletProfileData;
}

export interface HoldersConcentrationBreakdown {
  top1Pct: number;
  top5Pct: number;
  top10Pct: number;
  top20Pct: number;
  returnedTopHoldersPct: number;
  allOtherHoldersPct: number;
  outsideTop20Pct: number;
}

export interface LargestHolderSummary {
  rank: number;
  address: string;
  shortAddress: string;
  label: string | null;
  isPoolOrExchangeLabeled: boolean;
  amount: number;
  amountRaw: string;
  percentage: number;
  valueUsd: number | null;
}

export interface HoldersTopPoolSummary {
  poolAddress: string | null;
  poolName: string | null;
  dexName: string | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceUsd: number | null;
  poolsCount?: number;
  combinedLiquidityUsd?: number | null;
  combinedVolume24hUsd?: number | null;
}

export interface TokenHoldersPayload {
  status: 'ok' | 'unavailable';
  address: string;
  tokenName: string | null;
  tokenSymbol: string | null;
  currentPriceUsd: number | null;
  currentPriceSource: string;
  topPool: HoldersTopPoolSummary | null;
  poolsCount: number;
  combinedLiquidityUsd: number | null;
  combinedVolume24hUsd: number | null;
  totalHoldersCount: number | null;
  lastUpdatedAt: string | null;
  pnlRequestHttpStatus: number | null;
  holdersWithPnlCount: number;
  pnlDetailsStatus: 'ok' | 'rejected_by_plan' | 'unavailable';
  pnlDetailsNote: string;
  topTradersStatus: 'ok' | 'unsupported_token' | 'unavailable';
  topTradersNote: string | null;
  holders: ConstellationHolderItem[];
  concentration: HoldersConcentrationBreakdown | null;
  hasLabelField: boolean;
  hasPoolOrExchangeLabels: boolean;
  labeledPoolOrExchangeCount: number | null;
  labeledPoolOrExchangePct: number;
  largestHolder: LargestHolderSummary | null;
  signals: {
    topHolders: 'ok' | 'unavailable';
    tokenInfo: 'ok' | 'unavailable';
    topTraders: 'ok' | 'unavailable';
    pools: 'ok' | 'unavailable';
  };
  error?: string;
  fetchedAt: string;
}

export type TokenHoldersOutcome =
  | {
      ok: true;
      status: 200;
      data: TokenHoldersPayload;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

const WRAPPED_NATIVE_OR_STABLECOIN_MINTS = new Set<string>([
  'So11111111111111111111111111111111111111112', // Wrapped SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', // USDS
]);

const WRAPPED_OR_STABLE_SYMBOL_REGEX =
  /^(sol|wsol|usdc|usdt|pyusd|usds|usdy|dai|fdusd|uxd|eurc)$/i;

export function isWrappedNativeOrStablecoinToken(
  address: string,
  symbol?: string | null,
): boolean {
  if (WRAPPED_NATIVE_OR_STABLECOIN_MINTS.has(address.trim())) {
    return true;
  }
  if (symbol && WRAPPED_OR_STABLE_SYMBOL_REGEX.test(symbol.trim())) {
    return true;
  }
  return false;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Sanitizes a raw CoinGecko holder or trader label so synthetic rank/placeholder
 * strings (such as "1", "Wallet 3", "Holder #2", "unlabeled", "unknown") are treated
 * as null (unlabeled), while preserving CoinGecko's own entity labels.
 */
export function normalizeCoinGeckoHolderLabel(raw: unknown): string | null {
  const str = asNonEmptyString(raw);
  if (!str) return null;
  if (/^\d+$/.test(str)) return null;
  if (/^(wallet|holder|account|trader)\s*#?\d+$/i.test(str)) return null;
  if (/^(unlabeled|unlabelled|unknown|none|null|n\/a|-|eoa|user)$/i.test(str)) {
    return null;
  }
  return str;
}

/**
 * Formats a wallet label for display: returns either CoinGecko's own label text
 * only, or "Unlabeled wallet" when no CoinGecko label exists.
 */
export function formatHolderWalletLabel(
  label: string | null | undefined,
): string {
  const normalized = normalizeCoinGeckoHolderLabel(label);
  return normalized ?? 'Unlabeled wallet';
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function shortenSolanaAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

export function assignConstellationRing(rank: number): ConstellationRing {
  if (rank <= 1) return 'center';
  if (rank <= 10) return 'ring1';
  if (rank <= 30) return 'ring2';
  return 'outer';
}

export function computeConcentrationForHolders(
  holders: ConstellationHolderItem[],
  excludeLabeled: boolean = false,
): {
  concentration: HoldersConcentrationBreakdown;
  excludedHolders: ConstellationHolderItem[];
} {
  const excludedHolders = excludeLabeled
    ? holders.filter((h) => h.isPoolOrExchangeLabeled)
    : [];
  const activeHolders = excludeLabeled
    ? holders.filter((h) => !h.isPoolOrExchangeLabeled)
    : holders;

  const sumPctUpTo = (count: number): number => {
    let sum = 0;
    for (let i = 0; i < Math.min(count, activeHolders.length); i += 1) {
      sum += activeHolders[i].percentage;
    }
    return Math.min(100, Number(sum.toFixed(2)));
  };

  const top1Pct = sumPctUpTo(1);
  const top5Pct = sumPctUpTo(5);
  const top10Pct = sumPctUpTo(10);
  const top20Pct = sumPctUpTo(20);
  const returnedTopHoldersPct = sumPctUpTo(activeHolders.length);
  const outsideTop20Pct = Math.max(0, Number((100 - top20Pct).toFixed(2)));
  const allOtherHoldersPct = Math.max(
    0,
    Number((100 - returnedTopHoldersPct).toFixed(2)),
  );

  return {
    concentration: {
      top1Pct,
      top5Pct,
      top10Pct,
      top20Pct,
      returnedTopHoldersPct,
      allOtherHoldersPct,
      outsideTop20Pct,
    },
    excludedHolders,
  };
}

/**
 * Computes the server-side liquidity depth test (constant-product model) for
 * selling 10%, 25%, 50%, and 100% of a wallet's holding spread proportionally
 * across all returned pools for the token (up to 20 pools), which is equivalent
 * to one pool of combined liquidity L.
 *
 * Let L be the sum of liquidity (reserve_in_usd) of all returned pools (up to 20),
 * R = L / 2 be the combined token-side reserve value, and V be the USD value sold:
 *   estimated price change = (R / (R + V))^2 - 1
 *   estimated proceeds = R * V / (R + V)
 *
 * If V > 2 * L, the row is marked "Not meaningful: exceeds model range" instead of
 * numbers, and the holding includes the sentence:
 *   "This holding is N.N times the combined liquidity of the token's top pools; a pool-based estimate cannot describe a real sale of this size."
 *
 * Never displays -100% or numbers below -99%; displays "below -99%" instead.
 * If the wallet is a labeled pool/exchange/program account, returns status: 'labeled_account'.
 */
export function computeWalletSellImpactEstimate(params: {
  holdingValueUsd: number | null;
  isPoolOrExchangeLabeled: boolean;
  topPool: HoldersTopPoolSummary | null;
  combinedLiquidityUsd?: number | null;
  combinedVolume24hUsd?: number | null;
  poolsCount?: number | null;
}): WalletSellImpactEstimate {
  const { holdingValueUsd, isPoolOrExchangeLabeled, topPool } = params;
  const topPoolAddress = topPool?.poolAddress ?? null;
  const topPoolName = topPool?.poolName ?? null;
  const topPoolDexName = topPool?.dexName ?? null;
  const topPoolLiquidityUsd = topPool?.liquidityUsd ?? null;
  const topPoolVolume24hUsd = topPool?.volume24hUsd ?? null;

  const combinedLiquidityUsd =
    params.combinedLiquidityUsd !== undefined
      ? params.combinedLiquidityUsd
      : (topPool?.combinedLiquidityUsd ?? topPoolLiquidityUsd ?? null);
  const combinedVolume24hUsd =
    params.combinedVolume24hUsd !== undefined
      ? params.combinedVolume24hUsd
      : (topPool?.combinedVolume24hUsd ?? topPoolVolume24hUsd ?? null);
  const poolsCount =
    params.poolsCount !== undefined && params.poolsCount !== null
      ? params.poolsCount
      : (topPool?.poolsCount ?? (combinedLiquidityUsd !== null && combinedLiquidityUsd > 0 ? 1 : 0));

  const source =
    'App-computed constant-product model using CoinGecko top_holders value and combined liquidity across CoinGecko pools (up to 20)';

  if (isPoolOrExchangeLabeled) {
    return {
      status: 'labeled_account',
      statusLabel: 'Labeled account',
      poolsCount,
      combinedLiquidityUsd:
        combinedLiquidityUsd !== null ? Number(combinedLiquidityUsd.toFixed(2)) : null,
      combinedVolume24hUsd:
        combinedVolume24hUsd !== null ? Number(combinedVolume24hUsd.toFixed(2)) : null,
      topPoolAddress,
      topPoolName,
      topPoolDexName,
      topPoolLiquidityUsd,
      topPoolVolume24hUsd,
      tokenReserveUsd:
        combinedLiquidityUsd !== null && combinedLiquidityUsd > 0
          ? Number((combinedLiquidityUsd / 2).toFixed(2))
          : null,
      holdingValueUsd,
      holdingToLiquidityMultiple: null,
      holdingToLiquidityText: null,
      holdingToVolume24hPct: null,
      holdingToVolume24hText: null,
      exceedsModelRange: false,
      exceedsModelRangeSentence: null,
      rows: [],
      note: SELL_ESTIMATE_NOTE_TEXT,
      source,
    };
  }

  if (
    holdingValueUsd === null ||
    !Number.isFinite(holdingValueUsd) ||
    holdingValueUsd <= 0 ||
    combinedLiquidityUsd === null ||
    !Number.isFinite(combinedLiquidityUsd) ||
    combinedLiquidityUsd <= 0 ||
    poolsCount <= 0
  ) {
    return {
      status: 'unavailable',
      statusLabel: 'Unavailable',
      poolsCount,
      combinedLiquidityUsd:
        combinedLiquidityUsd !== null ? Number(combinedLiquidityUsd.toFixed(2)) : null,
      combinedVolume24hUsd:
        combinedVolume24hUsd !== null ? Number(combinedVolume24hUsd.toFixed(2)) : null,
      topPoolAddress,
      topPoolName,
      topPoolDexName,
      topPoolLiquidityUsd,
      topPoolVolume24hUsd,
      tokenReserveUsd:
        combinedLiquidityUsd !== null && combinedLiquidityUsd > 0
          ? Number((combinedLiquidityUsd / 2).toFixed(2))
          : null,
      holdingValueUsd,
      holdingToLiquidityMultiple: null,
      holdingToLiquidityText: null,
      holdingToVolume24hPct: null,
      holdingToVolume24hText: null,
      exceedsModelRange: false,
      exceedsModelRangeSentence: null,
      rows: [],
      note: SELL_ESTIMATE_NOTE_TEXT,
      source,
    };
  }

  const L = combinedLiquidityUsd;
  const R = L / 2;

  const rawLiqMultiple = holdingValueUsd / L;
  const holdingToLiquidityMultiple = Number(rawLiqMultiple.toFixed(1));
  const holdingToLiquidityText = `This wallet's holding equals ${rawLiqMultiple.toFixed(1)} times the combined liquidity of the token's top pools`;

  const rows: SellImpactRow[] = SELL_ESTIMATE_PERCENTS.map((pct) => {
    const V = (pct / 100) * holdingValueUsd;
    const rowExceeds = V > 2 * L;
    if (rowExceeds) {
      return {
        percentageSold: pct,
        valueSoldUsd: Number(V.toFixed(2)),
        exceedsModelRange: true,
        notMeaningfulText: EXCEEDS_MODEL_RANGE_TEXT,
        estimatedPriceChangePct: null,
        estimatedPriceChangeDisplay: EXCEEDS_MODEL_RANGE_TEXT,
        estimatedProceedsUsd: null,
      };
    }

    const priceChangeRatio = Math.pow(R / (R + V), 2) - 1;
    const rawPctChange = priceChangeRatio * 100;
    const estimatedPriceChangePct = Number(rawPctChange.toFixed(2));
    const estimatedPriceChangeDisplay = formatDepthTestPriceChangePct(rawPctChange);
    const estimatedProceedsUsd = Number((R * (V / (R + V))).toFixed(2));

    return {
      percentageSold: pct,
      valueSoldUsd: Number(V.toFixed(2)),
      exceedsModelRange: false,
      notMeaningfulText: null,
      estimatedPriceChangePct,
      estimatedPriceChangeDisplay,
      estimatedProceedsUsd,
    };
  });

  const anyRowExceeds = rows.some((r) => r.exceedsModelRange);
  const exceedsModelRangeSentence = anyRowExceeds
    ? buildExceedsModelRangeSentence(rawLiqMultiple)
    : null;

  const volumeRef = combinedVolume24hUsd ?? topPoolVolume24hUsd;
  let holdingToVolume24hPct: number | null = null;
  let holdingToVolume24hText: string | null = null;
  if (volumeRef !== null && Number.isFinite(volumeRef) && volumeRef > 0) {
    const rawVolPct = (holdingValueUsd / volumeRef) * 100;
    holdingToVolume24hPct = Number(rawVolPct.toFixed(1));
    const volPctStr =
      rawVolPct >= 10 ? String(Math.round(rawVolPct)) : rawVolPct.toFixed(1);
    holdingToVolume24hText = `equals ${volPctStr}% of 24h volume across those pools`;
  } else {
    holdingToVolume24hText = `equals Unavailable of 24h volume across those pools`;
  }

  return {
    status: 'ok',
    statusLabel: null,
    poolsCount,
    combinedLiquidityUsd: Number(L.toFixed(2)),
    combinedVolume24hUsd:
      volumeRef !== null && Number.isFinite(volumeRef) ? Number(volumeRef.toFixed(2)) : null,
    topPoolAddress,
    topPoolName,
    topPoolDexName,
    topPoolLiquidityUsd:
      topPoolLiquidityUsd !== null ? Number(topPoolLiquidityUsd.toFixed(2)) : null,
    topPoolVolume24hUsd:
      topPoolVolume24hUsd !== null ? Number(topPoolVolume24hUsd.toFixed(2)) : null,
    tokenReserveUsd: Number(R.toFixed(2)),
    holdingValueUsd: Number(holdingValueUsd.toFixed(2)),
    holdingToLiquidityMultiple,
    holdingToLiquidityText,
    holdingToVolume24hPct,
    holdingToVolume24hText,
    exceedsModelRange: anyRowExceeds,
    exceedsModelRangeSentence,
    rows,
    note: SELL_ESTIMATE_NOTE_TEXT,
    source,
  };
}

interface ParsedTopTraderRecord {
  address: string;
  label: string | null;
  type: string | null;
  explorerUrl: string | null;
  averageBuyPriceUsd: number | null;
  averageSellPriceUsd: number | null;
  totalBuyCount: number | null;
  totalSellCount: number | null;
  totalBuyUsd: number | null;
  totalSellUsd: number | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
}

function parseTopTradersMap(
  topTradersPayload: unknown | null,
): Map<string, ParsedTopTraderRecord> {
  const byAddress = new Map<string, ParsedTopTraderRecord>();
  const root = asRecord(topTradersPayload);
  const data = root ? asRecord(root.data) : null;
  const attrs = data ? asRecord(data.attributes) : null;
  const list = attrs && Array.isArray(attrs.traders) ? attrs.traders : null;
  if (!list || list.length === 0) {
    return byAddress;
  }

  for (const rawItem of list) {
    const rec = asRecord(rawItem);
    if (!rec) continue;
    const addr = asNonEmptyString(rec.address);
    if (!addr) continue;

    const label =
      normalizeCoinGeckoHolderLabel(rec.address_label) ??
      normalizeCoinGeckoHolderLabel(rec.label);
    const type = asNonEmptyString(rec.type);
    const rawExplorer = asNonEmptyString(rec.explorer_url);
    const explorerUrl =
      rawExplorer && isSafeHttpUrl(rawExplorer) ? rawExplorer : null;

    const rawBuyCount = asNumber(rec.total_buy_count);
    const rawSellCount = asNumber(rec.total_sell_count);

    byAddress.set(addr, {
      address: addr,
      label,
      type,
      explorerUrl,
      averageBuyPriceUsd: asNumber(rec.average_buy_price_usd),
      averageSellPriceUsd: asNumber(rec.average_sell_price_usd),
      totalBuyCount:
        rawBuyCount !== null && rawBuyCount >= 0 ? Math.round(rawBuyCount) : null,
      totalSellCount:
        rawSellCount !== null && rawSellCount >= 0 ? Math.round(rawSellCount) : null,
      totalBuyUsd: asNumber(rec.total_buy_usd),
      totalSellUsd: asNumber(rec.total_sell_usd),
      realizedPnlUsd: asNumber(rec.realized_pnl_usd),
      unrealizedPnlUsd: asNumber(rec.unrealized_pnl_usd),
    });
  }

  return byAddress;
}

function getRelationshipTokenId(
  pool: Record<string, unknown>,
  side: 'base_token' | 'quote_token',
): string | null {
  const rels = asRecord(pool.relationships);
  const sideObj = rels ? asRecord(rels[side]) : null;
  const dataObj = sideObj ? asRecord(sideObj.data) : null;
  return dataObj ? asNonEmptyString(dataObj.id) : null;
}

export function extractTopPoolSummary(
  topPoolsPayload: unknown | null,
  tokenAddress: string,
): HoldersTopPoolSummary | null {
  const root = asRecord(topPoolsPayload);
  const dataList = root && Array.isArray(root.data) ? root.data : [];

  let combinedLiquidityUsd = 0;
  let combinedVolume24hUsd = 0;
  let hasAnyVolume = false;
  let poolsCount = 0;

  for (const rawPool of dataList.slice(0, 20)) {
    const pRec = asRecord(rawPool);
    const pAttrs = pRec ? asRecord(pRec.attributes) : null;
    if (!pAttrs) continue;
    const liq = asNumber(pAttrs.reserve_in_usd);
    if (liq !== null && Number.isFinite(liq) && liq > 0) {
      combinedLiquidityUsd += liq;
      poolsCount += 1;
      const vObj = asRecord(pAttrs.volume_usd);
      const v24 = vObj ? asNumber(vObj.h24) : null;
      if (v24 !== null && Number.isFinite(v24) && v24 >= 0) {
        combinedVolume24hUsd += v24;
        hasAnyVolume = true;
      }
    }
  }

  const pool = selectPrimaryPool(topPoolsPayload, tokenAddress);
  const attrs = pool ? asRecord(pool.attributes) : null;
  if (!pool || !attrs) {
    if (poolsCount > 0) {
      return {
        poolAddress: null,
        poolName: null,
        dexName: null,
        liquidityUsd: Number(combinedLiquidityUsd.toFixed(2)),
        volume24hUsd: hasAnyVolume ? Number(combinedVolume24hUsd.toFixed(2)) : null,
        priceUsd: null,
        poolsCount,
        combinedLiquidityUsd: Number(combinedLiquidityUsd.toFixed(2)),
        combinedVolume24hUsd: hasAnyVolume ? Number(combinedVolume24hUsd.toFixed(2)) : null,
      };
    }
    return null;
  }

  const includedList = root && Array.isArray(root.included) ? root.included : [];
  const dexNameById = new Map<string, string>();
  for (const rawInc of includedList) {
    const inc = asRecord(rawInc);
    if (!inc) continue;
    const id = asNonEmptyString(inc.id);
    const type = asNonEmptyString(inc.type);
    const incAttrs = asRecord(inc.attributes);
    if (id && type === 'dex' && incAttrs) {
      const name = asNonEmptyString(incAttrs.name);
      if (name) dexNameById.set(id, name);
    }
  }

  const rels = asRecord(pool.relationships);
  const dexRel = rels ? asRecord(rels.dex) : null;
  const dexData = dexRel ? asRecord(dexRel.data) : null;
  const dexId = dexData ? asNonEmptyString(dexData.id) : null;
  const dexName =
    (dexId ? dexNameById.get(dexId) : null) ??
    (dexId
      ? dexId
          .split(/[-_]+/)
          .map((p) => (p.length > 0 ? p[0].toUpperCase() + p.slice(1) : ''))
          .join(' ')
      : null);

  const poolAddress = asNonEmptyString(attrs.address);
  const poolName = asNonEmptyString(attrs.name);
  const liquidityUsd = asNumber(attrs.reserve_in_usd);
  const volObj = asRecord(attrs.volume_usd);
  const volume24hUsd = volObj ? asNumber(volObj.h24) : null;

  const targetRelId = `solana_${tokenAddress}`.toLowerCase();
  const baseRelId = getRelationshipTokenId(pool, 'base_token')?.toLowerCase() ?? null;
  const quoteRelId = getRelationshipTokenId(pool, 'quote_token')?.toLowerCase() ?? null;

  let priceUsd: number | null = null;
  if (quoteRelId && quoteRelId === targetRelId) {
    priceUsd =
      asNumber(attrs.quote_token_price_usd) ??
      asNumber(attrs.token_price_usd) ??
      asNumber(attrs.base_token_price_usd);
  } else if (baseRelId && baseRelId === targetRelId) {
    priceUsd =
      asNumber(attrs.base_token_price_usd) ?? asNumber(attrs.token_price_usd);
  } else {
    priceUsd =
      asNumber(attrs.base_token_price_usd) ??
      asNumber(attrs.token_price_usd) ??
      asNumber(attrs.quote_token_price_usd);
  }

  return {
    poolAddress,
    poolName,
    dexName,
    liquidityUsd,
    volume24hUsd,
    priceUsd,
    poolsCount: poolsCount > 0 ? poolsCount : liquidityUsd !== null && liquidityUsd > 0 ? 1 : 0,
    combinedLiquidityUsd:
      poolsCount > 0 ? Number(combinedLiquidityUsd.toFixed(2)) : liquidityUsd,
    combinedVolume24hUsd: hasAnyVolume ? Number(combinedVolume24hUsd.toFixed(2)) : volume24hUsd,
  };
}

function classifyPnlDirection(value: number | null): ObservedPnlDirection {
  if (value === null || !Number.isFinite(value)) return 'unavailable';
  if (value > 0) return 'positive';
  if (value < 0) return 'negative';
  return 'zero';
}

function buildObservedSignals(params: {
  totalBuyCount: number | null;
  totalSellCount: number | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  countsSource: string;
  pnlSource: string;
}): WalletProfileObservedSignals {
  const {
    totalBuyCount,
    totalSellCount,
    realizedPnlUsd,
    unrealizedPnlUsd,
    countsSource,
    pnlSource,
  } = params;

  const sellsVsBuysText =
    totalSellCount !== null && totalBuyCount !== null
      ? `Sells versus buys: ${totalSellCount.toLocaleString('en-US')} sell count vs ${totalBuyCount.toLocaleString('en-US')} buy count (source: ${countsSource}).`
      : 'Sells versus buys: Unavailable';

  const realizedPnlDirection = classifyPnlDirection(realizedPnlUsd);
  let realizedPnlText = 'Realized PnL: Unavailable';
  if (realizedPnlDirection === 'positive') {
    realizedPnlText = `Realized PnL is positive (source: ${pnlSource}).`;
  } else if (realizedPnlDirection === 'negative') {
    realizedPnlText = `Realized PnL is negative (source: ${pnlSource}).`;
  } else if (realizedPnlDirection === 'zero') {
    realizedPnlText = `Realized PnL is zero (neither positive nor negative; source: ${pnlSource}).`;
  }

  const unrealizedPnlDirection = classifyPnlDirection(unrealizedPnlUsd);
  let unrealizedPnlText = 'Unrealized PnL: Unavailable';
  if (unrealizedPnlDirection === 'positive') {
    unrealizedPnlText = `Unrealized PnL is positive (source: ${pnlSource}).`;
  } else if (unrealizedPnlDirection === 'negative') {
    unrealizedPnlText = `Unrealized PnL is negative (source: ${pnlSource}).`;
  } else if (unrealizedPnlDirection === 'zero') {
    unrealizedPnlText = `Unrealized PnL is zero (neither positive nor negative; source: ${pnlSource}).`;
  }

  return {
    sellsVsBuysText,
    realizedPnlDirection,
    realizedPnlText,
    unrealizedPnlDirection,
    unrealizedPnlText,
  };
}

export interface ComputeHoldersAnalyticsOptions {
  topTradersPayload?: unknown | null;
  topPoolsPayload?: unknown | null;
  pnlDetailsRejectedByPlan?: boolean;
  pnlRequestHttpStatus?: number | null;
  topTradersError?: string | null;
}

export function computeHoldersAnalytics(
  address: string,
  topHoldersPayload: unknown | null,
  tokenInfoPayload: unknown | null,
  now: Date = new Date(),
  topHoldersError?: string,
  extraOptions: ComputeHoldersAnalyticsOptions = {},
): TokenHoldersPayload {
  // 1. Parse token info for total holder count, name, symbol, and fallback price_usd
  const infoRoot = asRecord(tokenInfoPayload);
  const infoData = infoRoot ? asRecord(infoRoot.data) : null;
  const infoAttrs = infoData ? asRecord(infoData.attributes) : null;

  const tokenName = infoAttrs ? asNonEmptyString(infoAttrs.name) : null;
  const tokenSymbol = infoAttrs ? asNonEmptyString(infoAttrs.symbol) : null;
  const infoPriceUsd = infoAttrs ? asNumber(infoAttrs.price_usd) : null;
  const holdersInfoObj = infoAttrs ? asRecord(infoAttrs.holders) : null;
  const rawTotalHolders = holdersInfoObj ? asNumber(holdersInfoObj.count) : null;
  const totalHoldersCount =
    rawTotalHolders !== null && rawTotalHolders >= 0
      ? Math.round(rawTotalHolders)
      : null;

  // 2. Parse combined liquidity across all returned pools (up to 20) and primary pool price
  const topPool = extractTopPoolSummary(extraOptions.topPoolsPayload ?? null, address);
  const poolsCount = topPool?.poolsCount ?? 0;
  const combinedLiquidityUsd = topPool?.combinedLiquidityUsd ?? topPool?.liquidityUsd ?? null;
  const combinedVolume24hUsd = topPool?.combinedVolume24hUsd ?? topPool?.volume24hUsd ?? null;

  const currentPriceUsd = topPool?.priceUsd ?? infoPriceUsd ?? null;
  const currentPriceSource =
    topPool?.priceUsd !== null && topPool?.priceUsd !== undefined
      ? 'CoinGecko pools (top pool by 24h volume)'
      : infoPriceUsd !== null
        ? 'CoinGecko token info'
        : 'CoinGecko pools / token info';

  // 3. Parse top_traders payload (up to 50 traders, include_address_label=true)
  const tradersMap = parseTopTradersMap(extraOptions.topTradersPayload ?? null);
  const isUnsupportedTraderToken = isWrappedNativeOrStablecoinToken(
    address,
    tokenSymbol,
  );
  let topTradersStatus: 'ok' | 'unsupported_token' | 'unavailable' = 'unavailable';
  let topTradersNote: string | null = null;
  if (tradersMap.size > 0) {
    topTradersStatus = 'ok';
  } else if (isUnsupportedTraderToken) {
    topTradersStatus = 'unsupported_token';
    topTradersNote =
      'CoinGecko top_traders does not support wrapped native tokens or stablecoins.';
  } else if (extraOptions.topTradersError) {
    topTradersStatus = 'unavailable';
    topTradersNote = extraOptions.topTradersError;
  }

  // 4. Parse top_holders payload
  const holdersRoot = asRecord(topHoldersPayload);
  const holdersData = holdersRoot ? asRecord(holdersRoot.data) : null;
  const holdersAttrs = holdersData ? asRecord(holdersData.attributes) : null;
  const lastUpdatedAt = holdersAttrs ? asNonEmptyString(holdersAttrs.last_updated_at) : null;
  const rawHoldersList =
    holdersAttrs && Array.isArray(holdersAttrs.holders) ? holdersAttrs.holders : null;

  const pnlDetailsRejectedByPlan = Boolean(extraOptions.pnlDetailsRejectedByPlan);
  const pnlRequestHttpStatus =
    extraOptions.pnlRequestHttpStatus !== undefined &&
    extraOptions.pnlRequestHttpStatus !== null
      ? extraOptions.pnlRequestHttpStatus
      : pnlDetailsRejectedByPlan
        ? 403
        : rawHoldersList
          ? 200
          : null;

  if (!rawHoldersList || rawHoldersList.length === 0) {
    const emptyDiagnostic = pnlDetailsRejectedByPlan
      ? formatPnlRejectedDiagnostic(pnlRequestHttpStatus ?? 403)
      : formatPnlHoldersCountDiagnostic(0, 40);
    return {
      status: 'unavailable',
      address,
      tokenName,
      tokenSymbol,
      currentPriceUsd,
      currentPriceSource,
      topPool,
      poolsCount,
      combinedLiquidityUsd,
      combinedVolume24hUsd,
      totalHoldersCount,
      lastUpdatedAt,
      pnlRequestHttpStatus,
      holdersWithPnlCount: 0,
      pnlDetailsStatus: pnlDetailsRejectedByPlan ? 'rejected_by_plan' : 'unavailable',
      pnlDetailsNote: emptyDiagnostic,
      topTradersStatus,
      topTradersNote,
      holders: [],
      concentration: null,
      hasLabelField: false,
      hasPoolOrExchangeLabels: false,
      labeledPoolOrExchangeCount: null,
      labeledPoolOrExchangePct: 0,
      largestHolder: null,
      signals: {
        topHolders: 'unavailable',
        tokenInfo: infoAttrs ? 'ok' : 'unavailable',
        topTraders: tradersMap.size > 0 ? 'ok' : 'unavailable',
        pools: topPool ? 'ok' : 'unavailable',
      },
      error:
        topHoldersError ??
        'Top holders snapshot is unavailable from CoinGecko for this token.',
      fetchedAt: now.toISOString(),
    };
  }

  let hasLabelField = false;
  let holdersWithPnlCount = 0;

  interface ParsedHolderItem {
    rawRank: number | null;
    address: string;
    label: string | null;
    labelSource: string | null;
    isPoolOrExchangeLabeled: boolean;
    amount: number;
    amountNullable: number | null;
    amountRaw: string;
    amountRawNullable: string | null;
    percentage: number;
    percentageNullable: number | null;
    valueUsd: number | null;
    explorerUrl: string | null;
    averageBuyPriceUsd: number | null;
    totalBuyCount: number | null;
    totalSellCount: number | null;
    realizedPnlUsd: number | null;
    realizedPnlPct: number | null;
    unrealizedPnlUsd: number | null;
    unrealizedPnlPct: number | null;
    hasPnlOnRecord: boolean;
    matchedTrader: ParsedTopTraderRecord | null;
  }

  const parsedItems: ParsedHolderItem[] = [];

  for (const item of rawHoldersList) {
    const rec = asRecord(item);
    if (!rec) continue;
    const holderAddr = asNonEmptyString(rec.address);
    if (!holderAddr) continue;

    const pct = asNumber(rec.percentage);
    if (pct === null || pct < 0) continue;

    const matchedTrader = tradersMap.get(holderAddr) ?? null;

    const parsedAmount = asNumber(rec.amount);
    const amountNullable =
      parsedAmount !== null && parsedAmount >= 0 ? parsedAmount : null;
    const amountNum = amountNullable ?? 0;
    const rawAmountStr = asNonEmptyString(rec.amount);
    const amountRawNullable =
      rawAmountStr ?? (amountNullable !== null ? String(amountNullable) : null);
    const amountRaw = amountRawNullable ?? String(amountNum);

    const rawValueUsd = asNumber(rec.value);
    const valueUsd =
      rawValueUsd !== null && rawValueUsd >= 0 ? rawValueUsd : null;

    const holderLabel =
      normalizeCoinGeckoHolderLabel(rec.label) ??
      normalizeCoinGeckoHolderLabel(rec.address_label);
    const traderLabel = matchedTrader?.label ?? null;
    const label = holderLabel ?? traderLabel ?? null;
    const labelSource = holderLabel
      ? 'CoinGecko top_holders'
      : traderLabel
        ? 'CoinGecko top_traders (include_address_label=true)'
        : null;

    if (label !== null) {
      hasLabelField = true;
    }

    const isPoolOrExchangeLabeled =
      isNonEoaHolderLabel(label, rec.type) ||
      isNonEoaHolderLabel(matchedTrader?.label, matchedTrader?.type);

    const rawExplorer =
      asNonEmptyString(rec.explorer_url) ?? matchedTrader?.explorerUrl ?? null;
    const explorerUrl =
      rawExplorer && isSafeHttpUrl(rawExplorer)
        ? rawExplorer
        : `https://solscan.io/account/${encodeURIComponent(holderAddr)}`;

    const averageBuyPriceUsd = asNumber(rec.average_buy_price_usd);
    const rawBuyCount = asNumber(rec.total_buy_count);
    const totalBuyCount =
      rawBuyCount !== null && rawBuyCount >= 0 ? Math.round(rawBuyCount) : null;
    const rawSellCount = asNumber(rec.total_sell_count);
    const totalSellCount =
      rawSellCount !== null && rawSellCount >= 0 ? Math.round(rawSellCount) : null;
    const realizedPnlUsd = asNumber(rec.realized_pnl_usd);
    const realizedPnlPct = asNumber(rec.realized_pnl_percentage);
    const unrealizedPnlUsd = asNumber(rec.unrealized_pnl_usd);
    const unrealizedPnlPct = asNumber(rec.unrealized_pnl_percentage);

    const hasPnlOnRecord =
      !pnlDetailsRejectedByPlan &&
      (averageBuyPriceUsd !== null ||
        totalBuyCount !== null ||
        totalSellCount !== null ||
        realizedPnlUsd !== null ||
        realizedPnlPct !== null ||
        unrealizedPnlUsd !== null ||
        unrealizedPnlPct !== null);

    if (hasPnlOnRecord) {
      holdersWithPnlCount += 1;
    }

    parsedItems.push({
      rawRank: asNumber(rec.rank),
      address: holderAddr,
      label,
      labelSource,
      isPoolOrExchangeLabeled,
      amount: Math.max(0, amountNum),
      amountNullable,
      amountRaw,
      amountRawNullable,
      percentage: Math.max(0, pct),
      percentageNullable: Math.max(0, pct),
      valueUsd,
      explorerUrl,
      averageBuyPriceUsd,
      totalBuyCount,
      totalSellCount,
      realizedPnlUsd,
      realizedPnlPct,
      unrealizedPnlUsd,
      unrealizedPnlPct,
      hasPnlOnRecord,
      matchedTrader,
    });
  }

  if (parsedItems.length === 0) {
    const emptyDiagnostic = pnlDetailsRejectedByPlan
      ? formatPnlRejectedDiagnostic(pnlRequestHttpStatus ?? 403)
      : formatPnlHoldersCountDiagnostic(0, 40);
    return {
      status: 'unavailable',
      address,
      tokenName,
      tokenSymbol,
      currentPriceUsd,
      currentPriceSource,
      topPool,
      poolsCount,
      combinedLiquidityUsd,
      combinedVolume24hUsd,
      totalHoldersCount,
      lastUpdatedAt,
      pnlRequestHttpStatus,
      holdersWithPnlCount: 0,
      pnlDetailsStatus: pnlDetailsRejectedByPlan ? 'rejected_by_plan' : 'unavailable',
      pnlDetailsNote: emptyDiagnostic,
      topTradersStatus,
      topTradersNote,
      holders: [],
      concentration: null,
      hasLabelField: false,
      hasPoolOrExchangeLabels: false,
      labeledPoolOrExchangeCount: null,
      labeledPoolOrExchangePct: 0,
      largestHolder: null,
      signals: {
        topHolders: 'unavailable',
        tokenInfo: infoAttrs ? 'ok' : 'unavailable',
        topTraders: tradersMap.size > 0 ? 'ok' : 'unavailable',
        pools: topPool ? 'ok' : 'unavailable',
      },
      error: 'No valid holder records were returned by CoinGecko.',
      fetchedAt: now.toISOString(),
    };
  }

  // Sort by percentage descending (or rank ascending when percentages tie)
  parsedItems.sort((a, b) => {
    if (b.percentage !== a.percentage) return b.percentage - a.percentage;
    return (a.rawRank ?? 999) - (b.rawRank ?? 999);
  });

  const pnlDetailsStatus: TokenHoldersPayload['pnlDetailsStatus'] =
    pnlDetailsRejectedByPlan
      ? 'rejected_by_plan'
      : holdersWithPnlCount > 0
        ? 'ok'
        : 'unavailable';

  const holdersCountSummaryText = pnlDetailsRejectedByPlan
    ? formatPnlRejectedDiagnostic(pnlRequestHttpStatus ?? 403)
    : formatPnlHoldersCountDiagnostic(holdersWithPnlCount, 40);

  const pnlDetailsNote = holdersCountSummaryText;

  const holders: ConstellationHolderItem[] = parsedItems.map((item, idx) => {
    const rank = idx + 1;
    const shortAddress = shortenSolanaAddress(item.address);
    const roundedPct = Number(item.percentage.toFixed(4));
    const roundedValueUsd =
      item.valueUsd !== null ? Number(item.valueUsd.toFixed(2)) : null;

    const avgBuyPriceUsd = item.hasPnlOnRecord ? item.averageBuyPriceUsd : null;
    const buyVsCurrentPricePctDiff =
      avgBuyPriceUsd !== null &&
      avgBuyPriceUsd > 0 &&
      currentPriceUsd !== null &&
      currentPriceUsd >= 0
        ? Number(
            (((currentPriceUsd - avgBuyPriceUsd) / avgBuyPriceUsd) * 100).toFixed(2),
          )
        : null;

    const totalBuyCount = item.hasPnlOnRecord ? item.totalBuyCount : null;
    const totalSellCount = item.hasPnlOnRecord ? item.totalSellCount : null;
    const realizedPnlUsd = item.hasPnlOnRecord ? item.realizedPnlUsd : null;
    const realizedPnlPct = item.hasPnlOnRecord ? item.realizedPnlPct : null;
    const unrealizedPnlUsd = item.hasPnlOnRecord ? item.unrealizedPnlUsd : null;
    const unrealizedPnlPct = item.hasPnlOnRecord ? item.unrealizedPnlPct : null;

    const sellImpact = computeWalletSellImpactEstimate({
      holdingValueUsd: roundedValueUsd,
      isPoolOrExchangeLabeled: item.isPoolOrExchangeLabeled,
      topPool,
      combinedLiquidityUsd,
      combinedVolume24hUsd,
      poolsCount,
    });

    const pnlSourceLabel = 'CoinGecko top_holders (include_pnl_details=true)';
    const observedSignals = buildObservedSignals({
      totalBuyCount,
      totalSellCount,
      realizedPnlUsd,
      unrealizedPnlUsd,
      countsSource: pnlSourceLabel,
      pnlSource: pnlSourceLabel,
    });

    const walletPnlStatusText = pnlDetailsRejectedByPlan
      ? formatPnlRejectedDiagnostic(pnlRequestHttpStatus ?? 403)
      : item.hasPnlOnRecord
        ? formatPnlHoldersCountDiagnostic(holdersWithPnlCount, 40)
        : PNL_NO_VALUE_FOR_WALLET_TEXT;

    const profile: WalletProfileData = {
      rank,
      address: item.address,
      shortAddress,
      explorerUrl: item.explorerUrl,
      label: item.label,
      labelSource: item.labelSource,
      isPoolOrExchangeLabeled: item.isPoolOrExchangeLabeled,
      holding: {
        tokenAmount: item.amountNullable,
        tokenAmountRaw: item.amountRawNullable,
        valueUsd: roundedValueUsd,
        supplyPct: item.percentageNullable !== null ? roundedPct : null,
        source: 'CoinGecko top_holders',
      },
      pnl: {
        pnlDetailsAvailable: item.hasPnlOnRecord,
        pnlRequestHttpStatus,
        holdersWithPnlCount,
        holdersCountSummaryText,
        statusText: walletPnlStatusText,
        averageBuyPriceUsd: avgBuyPriceUsd,
        averageBuyPriceSource: pnlSourceLabel,
        currentPriceUsd,
        currentPriceSource,
        buyVsCurrentPricePctDiff,
        buyVsCurrentPriceSource:
          'App-computed ((current price − avg buy price) / avg buy price)',
        totalBuyCount,
        totalSellCount,
        realizedPnlUsd,
        realizedPnlPct,
        unrealizedPnlUsd,
        unrealizedPnlPct,
        source: pnlSourceLabel,
      },
      topTrader: {
        matched: item.matchedTrader !== null,
        endpointStatus: topTradersStatus,
        statusNote: topTradersNote,
        averageSellPriceUsd: item.matchedTrader?.averageSellPriceUsd ?? null,
        totalBuyUsd: item.matchedTrader?.totalBuyUsd ?? null,
        totalSellUsd: item.matchedTrader?.totalSellUsd ?? null,
        traderLabel: item.matchedTrader?.label ?? null,
        source: 'CoinGecko top_traders (traders=50, include_address_label=true)',
      },
      sellImpact,
      intentLine: WALLET_INTENT_DISCLAIMER_TEXT,
      observedSignals,
    };

    return {
      rank,
      address: item.address,
      shortAddress,
      label: item.label,
      isPoolOrExchangeLabeled: item.isPoolOrExchangeLabeled,
      amount: item.amount,
      amountRaw: item.amountRaw,
      percentage: roundedPct,
      valueUsd: roundedValueUsd,
      explorerUrl: item.explorerUrl,
      ring: assignConstellationRing(rank),
      profile,
    };
  });

  const sumPctUpTo = (count: number): number => {
    let sum = 0;
    for (let i = 0; i < Math.min(count, holders.length); i += 1) {
      sum += holders[i].percentage;
    }
    return Math.min(100, Number(sum.toFixed(2)));
  };

  const top1Pct = sumPctUpTo(1);
  const top5Pct = sumPctUpTo(5);
  const top10Pct = sumPctUpTo(10);
  const top20Pct = sumPctUpTo(20);
  const returnedTopHoldersPct = sumPctUpTo(holders.length);
  const outsideTop20Pct = Math.max(0, Number((100 - top20Pct).toFixed(2)));
  const allOtherHoldersPct = Math.max(
    0,
    Number((100 - returnedTopHoldersPct).toFixed(2)),
  );

  let labeledCount = 0;
  let labeledPctSum = 0;
  for (const h of holders) {
    if (h.isPoolOrExchangeLabeled) {
      labeledCount += 1;
      labeledPctSum += h.percentage;
    }
  }

  const hasPoolOrExchangeLabels = labeledCount > 0;
  const labeledPoolOrExchangeCount = hasPoolOrExchangeLabels ? labeledCount : null;
  const labeledPoolOrExchangePct = Number(labeledPctSum.toFixed(2));

  const first = holders[0];
  const largestHolder: LargestHolderSummary = {
    rank: first.rank,
    address: first.address,
    shortAddress: first.shortAddress,
    label: first.label,
    isPoolOrExchangeLabeled: first.isPoolOrExchangeLabeled,
    amount: first.amount,
    amountRaw: first.amountRaw,
    percentage: first.percentage,
    valueUsd: first.valueUsd,
  };

  return {
    status: 'ok',
    address,
    tokenName,
    tokenSymbol,
    currentPriceUsd,
    currentPriceSource,
    topPool,
    poolsCount,
    combinedLiquidityUsd,
    combinedVolume24hUsd,
    totalHoldersCount,
    lastUpdatedAt,
    pnlRequestHttpStatus,
    holdersWithPnlCount,
    pnlDetailsStatus,
    pnlDetailsNote,
    topTradersStatus,
    topTradersNote,
    holders,
    concentration: {
      top1Pct,
      top5Pct,
      top10Pct,
      top10PctValue: top10Pct,
      top20Pct,
      returnedTopHoldersPct,
      allOtherHoldersPct,
      outsideTop20Pct,
    } as HoldersConcentrationBreakdown,
    hasLabelField,
    hasPoolOrExchangeLabels,
    labeledPoolOrExchangeCount,
    labeledPoolOrExchangePct,
    largestHolder,
    signals: {
      topHolders: 'ok',
      tokenInfo: infoAttrs ? 'ok' : 'unavailable',
      topTraders: tradersMap.size > 0 ? 'ok' : 'unavailable',
      pools: topPool ? 'ok' : 'unavailable',
    },
    fetchedAt: now.toISOString(),
  };
}

export async function fetchTokenHolders(
  rawAddress: unknown,
  options: {
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
  } = {},
): Promise<TokenHoldersOutcome> {
  if (!isValidSolanaAddress(rawAddress)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please enter a valid Solana token mint address (32–44 Base58 characters).',
    };
  }

  const address = rawAddress.trim();
  const apiKey = readCoinGeckoApiKey(options.env ?? process.env);
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'COINGECKO_API_KEY is not configured on the server. Add your CoinGecko Pro API key to the server environment and try again.',
    };
  }

  // 60-second cache + retry once on 429; reuses the exact cached URLs from fetchTokenOverview
  const fetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: CACHE_TTL_MS,
    retryOn429: true,
    ...options.fetchOptions,
  };

  const now = options.now ?? new Date();
  const holdersWithPnlUrl = buildTopHoldersUrl(address, 40, {
    includePnlDetails: true,
  });
  const infoUrl = buildTokenInfoUrl(address);
  const tradersUrl = buildTopTradersUrl(address, {
    traders: 50,
    includeAddressLabel: true,
  });
  const poolsUrl = buildTokenPoolsWithDexUrl(address, 1);

  const [initialHoldersRes, infoRes, tradersRes, poolsRes] = await Promise.all([
    fetchCoinGeckoEndpoint(holdersWithPnlUrl, apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(infoUrl, apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(tradersUrl, apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(poolsUrl, apiKey, fetchOpts),
  ]);

  let holdersRes = initialHoldersRes;
  let pnlDetailsRejectedByPlan = false;
  const pnlRequestHttpStatus = initialHoldersRes.ok
    ? 200
    : (initialHoldersRes.upstreamStatus ?? initialHoldersRes.status);

  // If CoinGecko rejects include_pnl_details=true for this plan, fall back to the request without it
  if (
    !initialHoldersRes.ok &&
    (pnlRequestHttpStatus === 400 ||
      pnlRequestHttpStatus === 401 ||
      pnlRequestHttpStatus === 402 ||
      pnlRequestHttpStatus === 403 ||
      pnlRequestHttpStatus === 422)
  ) {
    const fallbackHoldersUrl = buildTopHoldersUrl(address, 40, {
      includePnlDetails: false,
    });
    const fallbackRes = await fetchCoinGeckoEndpoint(
      fallbackHoldersUrl,
      apiKey,
      fetchOpts,
    );
    holdersRes = fallbackRes;
    pnlDetailsRejectedByPlan = true;
  }

  const payload = computeHoldersAnalytics(
    address,
    holdersRes.ok ? holdersRes.data : null,
    infoRes.ok ? infoRes.data : null,
    now,
    holdersRes.ok ? undefined : holdersRes.error,
    {
      topTradersPayload: tradersRes.ok ? tradersRes.data : null,
      topPoolsPayload: poolsRes.ok ? poolsRes.data : null,
      pnlDetailsRejectedByPlan,
      pnlRequestHttpStatus,
      topTradersError: tradersRes.ok ? null : tradersRes.error,
    },
  );

  return {
    ok: true,
    status: 200,
    data: payload,
  };
}

export const HOLDERS_CHART_DAYS_OPTIONS = ['7', '30', 'max'] as const;

export type HoldersChartDays = CoinGeckoHoldersChartDays;

export const HOLDERS_HISTORY_UNAVAILABLE_TEXT = 'Holder history unavailable';

export const HOLDERS_CHART_SOURCE_LABEL = 'CoinGecko holders_chart';

export const HOLDERS_CHART_CACHE_TTL_MS = OHLCV_HISTORY_CACHE_TTL_MS; // 5 minutes (300,000 ms)

export interface HoldersChartPoint {
  timestampMs: number;
  isoDate: string;
  holdersCount: number;
}

export interface TokenHoldersChartPayload {
  status: 'ok' | 'unavailable';
  address: string;
  days: HoldersChartDays;
  points: HoldersChartPoint[];
  minHolders: number | null;
  maxHolders: number | null;
  earliestHolders: number | null;
  latestHolders: number | null;
  netChangeHolders: number | null;
  netChangePct: number | null;
  source: string;
  message: string | null;
  fetchedAt: string;
}

export type TokenHoldersChartOutcome =
  | {
      ok: true;
      status: 200;
      data: TokenHoldersChartPayload;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export function normalizeHoldersChartDays(rawDays: unknown): HoldersChartDays {
  if (typeof rawDays === 'string') {
    const trimmed = rawDays.trim().toLowerCase();
    if (trimmed === '7' || trimmed === '30' || trimmed === 'max') {
      return trimmed;
    }
  } else if (typeof rawDays === 'number') {
    if (rawDays === 7) return '7';
    if (rawDays === 30) return '30';
  }
  return '30';
}

function parseHolderChartTimestampMs(rawTime: unknown): number | null {
  if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
    return rawTime < 1_000_000_000_000 ? Math.round(rawTime * 1000) : Math.round(rawTime);
  }
  if (typeof rawTime === 'string') {
    const trimmed = rawTime.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric < 1_000_000_000_000 ? Math.round(numeric * 1000) : Math.round(numeric);
      }
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate) && parsedDate > 0) {
      return parsedDate;
    }
  }
  return null;
}

function parseHolderChartCount(rawCount: unknown): number | null {
  if (typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0) {
    return Math.round(rawCount);
  }
  if (typeof rawCount === 'string') {
    const trimmed = rawCount.trim().replace(/,/g, '');
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric >= 0) {
      return Math.round(numeric);
    }
  }
  return null;
}

export function parseHoldersChartPayload(
  address: string,
  days: HoldersChartDays,
  rawPayload: unknown,
  now: Date = new Date(),
  errorMessage?: string,
): TokenHoldersChartPayload {
  const unavailablePayload = (msg: string = HOLDERS_HISTORY_UNAVAILABLE_TEXT): TokenHoldersChartPayload => ({
    status: 'unavailable',
    address,
    days,
    points: [],
    minHolders: null,
    maxHolders: null,
    earliestHolders: null,
    latestHolders: null,
    netChangeHolders: null,
    netChangePct: null,
    source: `${HOLDERS_CHART_SOURCE_LABEL} (days=${days})`,
    message: msg,
    fetchedAt: now.toISOString(),
  });

  if (!rawPayload || typeof rawPayload !== 'object') {
    return unavailablePayload(errorMessage ? HOLDERS_HISTORY_UNAVAILABLE_TEXT : HOLDERS_HISTORY_UNAVAILABLE_TEXT);
  }

  const root = rawPayload as Record<string, unknown>;
  const dataObj =
    root.data && typeof root.data === 'object'
      ? (root.data as Record<string, unknown>)
      : root;
  const attrs =
    dataObj.attributes && typeof dataObj.attributes === 'object'
      ? (dataObj.attributes as Record<string, unknown>)
      : dataObj;

  const rawListCandidates = [
    attrs.token_holders_list,
    attrs.holders_list,
    attrs.holders,
    root.token_holders_list,
    root.holders_list,
  ];
  const rawList = rawListCandidates.find((c) => Array.isArray(c)) as unknown[] | undefined;

  if (!rawList || rawList.length === 0) {
    return unavailablePayload();
  }

  const byTimestamp = new Map<number, number>();

  for (const entry of rawList) {
    let tsMs: number | null = null;
    let count: number | null = null;

    if (Array.isArray(entry) && entry.length >= 2) {
      tsMs = parseHolderChartTimestampMs(entry[0]);
      count = parseHolderChartCount(entry[1]);
    } else if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      tsMs = parseHolderChartTimestampMs(
        rec.timestamp ?? rec.date ?? rec.time ?? rec.datetime ?? rec.t,
      );
      count = parseHolderChartCount(
        rec.holders ??
          rec.holders_count ??
          rec.token_holders ??
          rec.count ??
          rec.total_holders ??
          rec.value,
      );
    }

    if (tsMs !== null && count !== null) {
      byTimestamp.set(tsMs, count);
    }
  }

  if (byTimestamp.size === 0) {
    return unavailablePayload();
  }

  const sortedTimestamps = Array.from(byTimestamp.keys()).sort((a, b) => a - b);
  const points: HoldersChartPoint[] = sortedTimestamps.map((timestampMs) => ({
    timestampMs,
    isoDate: new Date(timestampMs).toISOString(),
    holdersCount: byTimestamp.get(timestampMs) ?? 0,
  }));

  let minHolders = points[0].holdersCount;
  let maxHolders = points[0].holdersCount;
  for (const pt of points) {
    if (pt.holdersCount < minHolders) minHolders = pt.holdersCount;
    if (pt.holdersCount > maxHolders) maxHolders = pt.holdersCount;
  }

  const earliestHolders = points[0].holdersCount;
  const latestHolders = points[points.length - 1].holdersCount;
  const netChangeHolders = latestHolders - earliestHolders;
  const netChangePct =
    earliestHolders > 0
      ? Number((((latestHolders - earliestHolders) / earliestHolders) * 100).toFixed(2))
      : null;

  return {
    status: 'ok',
    address,
    days,
    points,
    minHolders,
    maxHolders,
    earliestHolders,
    latestHolders,
    netChangeHolders,
    netChangePct,
    source: `${HOLDERS_CHART_SOURCE_LABEL} (days=${days})`,
    message: null,
    fetchedAt: now.toISOString(),
  };
}

export async function fetchTokenHoldersChart(
  rawAddress: unknown,
  rawDays: unknown = '30',
  options: {
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
  } = {},
): Promise<TokenHoldersChartOutcome> {
  if (!isValidSolanaAddress(rawAddress)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please enter a valid Solana token mint address (32–44 Base58 characters).',
    };
  }

  const address = rawAddress.trim();
  const days = normalizeHoldersChartDays(rawDays);
  const apiKey = readCoinGeckoApiKey(options.env ?? process.env);
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'COINGECKO_API_KEY is not configured on the server. Add your CoinGecko Pro API key to the server environment and try again.',
    };
  }

  // Cached 5 minutes (300,000 ms) + retry once on 429
  const fetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: HOLDERS_CHART_CACHE_TTL_MS,
    retryOn429: true,
    ...options.fetchOptions,
  };

  const now = options.now ?? new Date();
  const chartUrl = buildTokenHoldersChartUrl(address, days);
  const res = await fetchCoinGeckoEndpoint(chartUrl, apiKey, fetchOpts);

  const payload = parseHoldersChartPayload(
    address,
    days,
    res.ok ? res.data : null,
    now,
    res.ok ? undefined : res.error,
  );

  return {
    ok: true,
    status: 200,
    data: payload,
  };
}
