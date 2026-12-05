import {
  CACHE_TTL_MS,
  buildTokenInfoUrl,
  buildTopHoldersUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
  type CoinGeckoFetchOptions,
} from './coingecko.ts';
import { isNonEoaHolderLabel } from './scoring.ts';

export type ConstellationRing = 'center' | 'ring1' | 'ring2' | 'outer';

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

export interface TokenHoldersPayload {
  status: 'ok' | 'unavailable';
  address: string;
  tokenName: string | null;
  tokenSymbol: string | null;
  totalHoldersCount: number | null;
  lastUpdatedAt: string | null;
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

export function computeHoldersAnalytics(
  address: string,
  topHoldersPayload: unknown | null,
  tokenInfoPayload: unknown | null,
  now: Date = new Date(),
  topHoldersError?: string,
): TokenHoldersPayload {
  // 1. Parse token info for total holder count, name, symbol
  const infoRoot = asRecord(tokenInfoPayload);
  const infoData = infoRoot ? asRecord(infoRoot.data) : null;
  const infoAttrs = infoData ? asRecord(infoData.attributes) : null;

  const tokenName = infoAttrs ? asNonEmptyString(infoAttrs.name) : null;
  const tokenSymbol = infoAttrs ? asNonEmptyString(infoAttrs.symbol) : null;
  const holdersInfoObj = infoAttrs ? asRecord(infoAttrs.holders) : null;
  const rawTotalHolders = holdersInfoObj ? asNumber(holdersInfoObj.count) : null;
  const totalHoldersCount =
    rawTotalHolders !== null && rawTotalHolders >= 0
      ? Math.round(rawTotalHolders)
      : null;

  // 2. Parse top_holders payload
  const holdersRoot = asRecord(topHoldersPayload);
  const holdersData = holdersRoot ? asRecord(holdersRoot.data) : null;
  const holdersAttrs = holdersData ? asRecord(holdersData.attributes) : null;
  const lastUpdatedAt = holdersAttrs ? asNonEmptyString(holdersAttrs.last_updated_at) : null;
  const rawHoldersList =
    holdersAttrs && Array.isArray(holdersAttrs.holders) ? holdersAttrs.holders : null;

  if (!rawHoldersList || rawHoldersList.length === 0) {
    return {
      status: 'unavailable',
      address,
      tokenName,
      tokenSymbol,
      totalHoldersCount,
      lastUpdatedAt,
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
      },
      error:
        topHoldersError ??
        'Top holders snapshot is unavailable from CoinGecko for this token.',
      fetchedAt: now.toISOString(),
    };
  }

  let hasLabelField = false;
  const parsedItems: {
    rawRank: number | null;
    address: string;
    label: string | null;
    isPoolOrExchangeLabeled: boolean;
    amount: number;
    amountRaw: string;
    percentage: number;
    valueUsd: number | null;
    explorerUrl: string | null;
  }[] = [];

  for (const item of rawHoldersList) {
    const rec = asRecord(item);
    if (!rec) continue;
    const holderAddr = asNonEmptyString(rec.address);
    if (!holderAddr) continue;

    const pct = asNumber(rec.percentage);
    if (pct === null || pct < 0) continue;

    const amountNum = asNumber(rec.amount) ?? 0;
    const amountRaw = asNonEmptyString(rec.amount) ?? String(amountNum);
    const valueUsd = asNumber(rec.value);
    const label = asNonEmptyString(rec.label) ?? asNonEmptyString(rec.type);
    if (label !== null) {
      hasLabelField = true;
    }

    const isPoolOrExchangeLabeled = isNonEoaHolderLabel(rec.label, rec.type);
    const rawExplorer = asNonEmptyString(rec.explorer_url);
    const explorerUrl =
      rawExplorer && isSafeHttpUrl(rawExplorer)
        ? rawExplorer
        : `https://solscan.io/account/${encodeURIComponent(holderAddr)}`;

    parsedItems.push({
      rawRank: asNumber(rec.rank),
      address: holderAddr,
      label,
      isPoolOrExchangeLabeled,
      amount: Math.max(0, amountNum),
      amountRaw,
      percentage: Math.max(0, pct),
      valueUsd: valueUsd !== null && valueUsd >= 0 ? valueUsd : null,
      explorerUrl,
    });
  }

  if (parsedItems.length === 0) {
    return {
      status: 'unavailable',
      address,
      tokenName,
      tokenSymbol,
      totalHoldersCount,
      lastUpdatedAt,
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

  const holders: ConstellationHolderItem[] = parsedItems.map((item, idx) => {
    const rank = idx + 1;
    return {
      rank,
      address: item.address,
      shortAddress: shortenSolanaAddress(item.address),
      label: item.label,
      isPoolOrExchangeLabeled: item.isPoolOrExchangeLabeled,
      amount: item.amount,
      amountRaw: item.amountRaw,
      percentage: Number(item.percentage.toFixed(4)),
      valueUsd: item.valueUsd !== null ? Number(item.valueUsd.toFixed(2)) : null,
      explorerUrl: item.explorerUrl,
      ring: assignConstellationRing(rank),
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
  // Count of holders labeled as pool, vault, exchange, or program accounts (only if the response has such labels)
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
    totalHoldersCount,
    lastUpdatedAt,
    holders,
    concentration: {
      top1Pct,
      top5Pct,
      top10Pct,
      top20Pct,
      returnedTopHoldersPct,
      allOtherHoldersPct,
      outsideTop20Pct,
    },
    hasLabelField,
    hasPoolOrExchangeLabels,
    labeledPoolOrExchangeCount,
    labeledPoolOrExchangePct,
    largestHolder,
    signals: {
      topHolders: 'ok',
      tokenInfo: infoAttrs ? 'ok' : 'unavailable',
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
  const holdersUrl = buildTopHoldersUrl(address, 40);
  const infoUrl = buildTokenInfoUrl(address);

  const [holdersRes, infoRes] = await Promise.all([
    fetchCoinGeckoEndpoint(holdersUrl, apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(infoUrl, apiKey, fetchOpts),
  ]);

  const payload = computeHoldersAnalytics(
    address,
    holdersRes.ok ? holdersRes.data : null,
    infoRes.ok ? infoRes.data : null,
    now,
    holdersRes.ok ? undefined : holdersRes.error,
  );

  return {
    ok: true,
    status: 200,
    data: payload,
  };
}
