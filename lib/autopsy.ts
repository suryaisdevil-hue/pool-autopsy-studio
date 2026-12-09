import {
  CACHE_TTL_MS,
  MAX_DAILY_HISTORY_DAYS,
  MAX_OHLCV_LIMIT,
  OHLCV_HISTORY_CACHE_TTL_MS,
  buildPoolHistoryOhlcvUrl,
  buildPoolOhlcvUrl,
  buildTokenInfoUrl,
  buildTokenPoolsWithDexUrl,
  buildTopHoldersUrl,
  buildTopTradersUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
  type CoinGeckoFetchOptions,
} from './coingecko.ts';
import {
  computeRiskAnalysis,
  extractTopPoolAddress,
  type RiskAnalysisPayload,
} from './scoring.ts';

export interface PoolOverviewItem {
  poolAddress: string;
  poolName: string;
  dexId: string;
  dexName: string;
  poolCreatedAt: string | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  baseTokenAddress: string | null;
  quoteTokenAddress: string | null;
}

export interface TokenOverviewSignals {
  tokenInfo: 'ok' | 'unavailable';
  pools: 'ok' | 'unavailable';
  topHolders: 'ok' | 'unavailable';
  topTraders: 'ok' | 'unavailable';
  poolOhlcv: 'ok' | 'unavailable';
}

export interface TokenOverviewPayload {
  address: string;
  tokenInfo: {
    name: string | null;
    symbol: string | null;
    imageUrl: string | null;
    coingeckoCoinId: string | null;
    mintAuthority: string | null;
    freezeAuthority: string | null;
    gtScore: number | null;
    holdersCount: number | null;
    top10ConcentrationPct: number | null;
    priceUsd: number | null;
    websites: string[];
    twitterHandle: string | null;
  };
  pools: PoolOverviewItem[];
  earliestPool: {
    poolAddress: string;
    poolName: string;
    dexName: string;
    poolCreatedAt: string;
  } | null;
  primaryPoolAddress: string | null;
  quickVerdict: RiskAnalysisPayload;
  signals: TokenOverviewSignals;
  fetchedAt: string;
}

export type TokenOverviewOutcome =
  | {
      ok: true;
      status: 200;
      data: TokenOverviewPayload;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export type OhlcvTimeframe = 'day' | 'hour';

export interface OhlcvCandlePoint {
  timestamp: number; // unix seconds
  isoDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface PoolHistoryPayload {
  poolAddress: string;
  timeframe: OhlcvTimeframe;
  candles: OhlcvCandlePoint[];
  earliestCandleTimestamp: number | null;
  earliestCandleIso: string | null;
  latestCandleTimestamp: number | null;
  latestCandleIso: string | null;
  candleCount: number;
  coverageDays: number;
  coverageNote: string;
  meta: {
    baseName: string | null;
    baseSymbol: string | null;
    baseAddress: string | null;
    quoteName: string | null;
    quoteSymbol: string | null;
    quoteAddress: string | null;
  };
  fetchedAt: string;
}

export type PoolHistoryOutcome =
  | {
      ok: true;
      status: 200;
      data: PoolHistoryPayload;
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

function extractAddressFromRelId(relId: string | null): string | null {
  if (!relId) return null;
  const trimmed = relId.trim();
  const prefix = 'solana_';
  return trimmed.toLowerCase().startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
}

function formatDexName(dexId: string | null, includedName: string | null): string {
  if (includedName && includedName.trim().length > 0) return includedName.trim();
  if (!dexId || !dexId.trim()) return 'Solana DEX';
  return dexId
    .trim()
    .split(/[-_]+/)
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

export function parseTokenPoolsOverview(
  poolsPayload: unknown,
  tokenAddress: string,
): PoolOverviewItem[] {
  const root = asRecord(poolsPayload);
  const dataList = root && Array.isArray(root.data) ? root.data : null;
  if (!dataList || dataList.length === 0) return [];

  const includedList = root && Array.isArray(root.included) ? root.included : [];
  const dexNameById = new Map<string, string>();
  const tokenAddressById = new Map<string, string>();

  for (const rawInc of includedList) {
    const inc = asRecord(rawInc);
    if (!inc) continue;
    const id = asNonEmptyString(inc.id);
    const type = asNonEmptyString(inc.type);
    const attrs = asRecord(inc.attributes);
    if (!id || !attrs) continue;

    if (type === 'dex') {
      const name = asNonEmptyString(attrs.name);
      if (name) dexNameById.set(id, name);
    } else if (type === 'token') {
      const addr = asNonEmptyString(attrs.address) ?? extractAddressFromRelId(id);
      if (addr) tokenAddressById.set(id, addr);
    }
  }

  const targetAddrLower = tokenAddress.trim().toLowerCase();
  const seenAddresses = new Set<string>();
  const pools: PoolOverviewItem[] = [];

  for (const rawItem of dataList) {
    const pool = asRecord(rawItem);
    const attrs = pool ? asRecord(pool.attributes) : null;
    if (!pool || !attrs) continue;

    const poolAddress =
      asNonEmptyString(attrs.address) ??
      extractAddressFromRelId(asNonEmptyString(pool.id)) ??
      '';
    if (!poolAddress || seenAddresses.has(poolAddress)) continue;
    seenAddresses.add(poolAddress);

    const poolName = asNonEmptyString(attrs.name) ?? 'Solana Pool';
    const poolCreatedAt = asNonEmptyString(attrs.pool_created_at);
    const liquidityUsd = asNumber(attrs.reserve_in_usd);
    const volObj = asRecord(attrs.volume_usd);
    const volume24hUsd = volObj ? asNumber(volObj.h24) : null;
    const priceChangeObj = asRecord(attrs.price_change_percentage);
    const priceChange24hPct = priceChangeObj ? asNumber(priceChangeObj.h24) : null;

    const rels = asRecord(pool.relationships);
    const dexRel = rels ? asRecord(rels.dex) : null;
    const dexData = dexRel ? asRecord(dexRel.data) : null;
    const dexId = (dexData ? asNonEmptyString(dexData.id) : null) ?? 'unknown';
    const dexName = formatDexName(dexId, dexNameById.get(dexId) ?? null);

    const baseRel = rels ? asRecord(rels.base_token) : null;
    const baseData = baseRel ? asRecord(baseRel.data) : null;
    const baseId = baseData ? asNonEmptyString(baseData.id) : null;
    const baseTokenAddress =
      (baseId ? tokenAddressById.get(baseId) : null) ?? extractAddressFromRelId(baseId);

    const quoteRel = rels ? asRecord(rels.quote_token) : null;
    const quoteData = quoteRel ? asRecord(quoteRel.data) : null;
    const quoteId = quoteData ? asNonEmptyString(quoteData.id) : null;
    const quoteTokenAddress =
      (quoteId ? tokenAddressById.get(quoteId) : null) ?? extractAddressFromRelId(quoteId);

    let priceUsd: number | null = null;
    if (quoteTokenAddress && quoteTokenAddress.toLowerCase() === targetAddrLower) {
      priceUsd =
        asNumber(attrs.quote_token_price_usd) ??
        asNumber(attrs.token_price_usd) ??
        asNumber(attrs.base_token_price_usd);
    } else {
      priceUsd =
        asNumber(attrs.base_token_price_usd) ??
        asNumber(attrs.token_price_usd) ??
        asNumber(attrs.quote_token_price_usd);
    }

    pools.push({
      poolAddress,
      poolName,
      dexId,
      dexName,
      poolCreatedAt,
      liquidityUsd,
      volume24hUsd,
      priceUsd,
      priceChange24hPct,
      baseTokenAddress,
      quoteTokenAddress,
    });
  }

  return pools;
}

export function findEarliestDiscoverablePool(
  pools: PoolOverviewItem[],
): TokenOverviewPayload['earliestPool'] {
  let earliest: TokenOverviewPayload['earliestPool'] = null;
  let earliestMs = Number.POSITIVE_INFINITY;

  for (const pool of pools) {
    if (!pool.poolCreatedAt) continue;
    const ms = Date.parse(pool.poolCreatedAt);
    if (!Number.isFinite(ms)) continue;
    if (ms < earliestMs) {
      earliestMs = ms;
      earliest = {
        poolAddress: pool.poolAddress,
        poolName: pool.poolName,
        dexName: pool.dexName,
        poolCreatedAt: pool.poolCreatedAt,
      };
    }
  }

  return earliest;
}

export async function fetchTokenOverview(
  rawAddress: unknown,
  options: {
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
  } = {},
): Promise<TokenOverviewOutcome> {
  if (!isValidSolanaAddress(rawAddress)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please enter a valid Solana token mint address (32–44 Base58 characters, e.g. So11111111111111111111111111111111111111112).',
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

  const baseFetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: CACHE_TTL_MS,
    retryOn429: true,
    ...options.fetchOptions,
  };

  const now = options.now ?? new Date();
  const infoUrl = buildTokenInfoUrl(address);
  const poolsUrl = buildTokenPoolsWithDexUrl(address, 1);
  const holdersUrl = buildTopHoldersUrl(address, 40, { includePnlDetails: true });
  const tradersUrl = buildTopTradersUrl(address, {
    traders: 50,
    includeAddressLabel: true,
  });

  const [infoRes, poolsRes, initialHoldersRes, tradersRes] = await Promise.all([
    fetchCoinGeckoEndpoint(infoUrl, apiKey, baseFetchOpts),
    fetchCoinGeckoEndpoint(poolsUrl, apiKey, baseFetchOpts),
    fetchCoinGeckoEndpoint(holdersUrl, apiKey, baseFetchOpts),
    fetchCoinGeckoEndpoint(tradersUrl, apiKey, baseFetchOpts),
  ]);

  let holdersRes = initialHoldersRes;
  if (
    !initialHoldersRes.ok &&
    (initialHoldersRes.status === 400 ||
      initialHoldersRes.status === 401 ||
      initialHoldersRes.status === 402 ||
      initialHoldersRes.status === 403 ||
      initialHoldersRes.status === 422)
  ) {
    const fallbackHoldersUrl = buildTopHoldersUrl(address, 40, {
      includePnlDetails: false,
    });
    holdersRes = await fetchCoinGeckoEndpoint(
      fallbackHoldersUrl,
      apiKey,
      baseFetchOpts,
    );
  }

  if (!infoRes.ok && !poolsRes.ok && !holdersRes.ok) {
    return {
      ok: false,
      status: infoRes.status || poolsRes.status || 502,
      error:
        infoRes.error ||
        poolsRes.error ||
        'Could not load token overview from CoinGecko Solana on-chain API.',
    };
  }

  const topPoolAddress = poolsRes.ok ? extractTopPoolAddress(poolsRes.data, address) : null;
  let ohlcvRes: Awaited<ReturnType<typeof fetchCoinGeckoEndpoint>> | null = null;
  if (topPoolAddress) {
    ohlcvRes = await fetchCoinGeckoEndpoint(
      buildPoolOhlcvUrl(topPoolAddress),
      apiKey,
      baseFetchOpts,
    );
  }

  const quickVerdict = computeRiskAnalysis({
    address,
    tokenInfo: infoRes.ok ? infoRes.data : null,
    topHolders: holdersRes.ok ? holdersRes.data : null,
    topTraders: tradersRes.ok ? tradersRes.data : null,
    topPools: poolsRes.ok ? poolsRes.data : null,
    poolOhlcv: ohlcvRes && ohlcvRes.ok ? ohlcvRes.data : null,
    news: null,
    now,
  });

  const pools = poolsRes.ok ? parseTokenPoolsOverview(poolsRes.data, address) : [];
  const earliestPool = findEarliestDiscoverablePool(pools);

  const infoRoot = asRecord(infoRes.ok ? infoRes.data : null);
  const infoData = infoRoot ? asRecord(infoRoot.data) : null;
  const infoAttrs = infoData ? asRecord(infoData.attributes) : null;

  return {
    ok: true,
    status: 200,
    data: {
      address,
      tokenInfo: {
        name: quickVerdict.token.name,
        symbol: quickVerdict.token.symbol,
        imageUrl: quickVerdict.token.imageUrl,
        coingeckoCoinId: quickVerdict.token.coingeckoCoinId,
        mintAuthority: infoAttrs ? asNonEmptyString(infoAttrs.mint_authority) : null,
        freezeAuthority: infoAttrs ? asNonEmptyString(infoAttrs.freeze_authority) : null,
        gtScore: quickVerdict.token.gtScore,
        holdersCount: quickVerdict.token.holdersCount,
        top10ConcentrationPct: quickVerdict.token.top10ConcentrationPct,
        priceUsd: quickVerdict.token.priceUsd,
        websites: quickVerdict.token.websites,
        twitterHandle: quickVerdict.token.twitterHandle,
      },
      pools,
      earliestPool,
      primaryPoolAddress: topPoolAddress ?? (pools[0]?.poolAddress ?? null),
      quickVerdict,
      signals: {
        tokenInfo: infoRes.ok ? 'ok' : 'unavailable',
        pools: poolsRes.ok && pools.length > 0 ? 'ok' : 'unavailable',
        topHolders: holdersRes.ok ? 'ok' : 'unavailable',
        topTraders: tradersRes.ok ? 'ok' : 'unavailable',
        poolOhlcv: ohlcvRes && ohlcvRes.ok ? 'ok' : 'unavailable',
      },
      fetchedAt: now.toISOString(),
    },
  };
}

function buildCoverageNoteForCandles(
  candles: OhlcvCandlePoint[],
  timeframe: OhlcvTimeframe,
  earliestPoolCreatedAt?: string | null,
  poolCreatedAt?: string | null,
): { coverageDays: number; coverageNote: string } {
  const earliestCandle = candles[0] ?? null;
  const latestCandle = candles[candles.length - 1] ?? null;

  const coverageDays =
    earliestCandle && latestCandle
      ? Math.max(
          0,
          Number(((latestCandle.timestamp - earliestCandle.timestamp) / 86_400).toFixed(1)),
        )
      : 0;

  if (!earliestCandle || !latestCandle) {
    return {
      coverageDays: 0,
      coverageNote:
        'No OHLCV candles were returned by CoinGecko for this pool and timeframe.',
    };
  }

  const startStr = earliestCandle.isoDate.slice(0, 10);
  const endStr = latestCandle.isoDate.slice(0, 10);
  const unitLabel = timeframe === 'day' ? 'daily' : 'hourly';

  const parts: string[] = [
    `CoinGecko ${unitLabel} OHLCV data for this pool goes back to ${startStr} (${candles.length} candles covering ${coverageDays} days through ${endStr}; days with no trades are omitted by CoinGecko).`,
  ];

  const effectivePoolCreatedIso = poolCreatedAt ?? earliestPoolCreatedAt ?? null;
  if (effectivePoolCreatedIso) {
    const poolCreatedMs = Date.parse(effectivePoolCreatedIso);
    if (Number.isFinite(poolCreatedMs)) {
      const poolCreatedDateStr = new Date(poolCreatedMs).toISOString().slice(0, 10);
      const diffDays = Math.round(
        (earliestCandle.timestamp * 1000 - poolCreatedMs) / 86_400_000,
      );
      if (diffDays > 2) {
        parts.push(
          `This pool is older than the data returned: created on ${poolCreatedDateStr} (${diffDays} days before the oldest returned candle on ${startStr}; earlier dates have no data from CoinGecko, not zero volume).`,
        );
      }
    }
  }

  if (earliestPoolCreatedAt) {
    const earliestPoolMs = Date.parse(earliestPoolCreatedAt);
    if (Number.isFinite(earliestPoolMs)) {
      const earliestPoolDateStr = new Date(earliestPoolMs).toISOString().slice(0, 10);
      const diffDays = Math.round(
        (earliestCandle.timestamp * 1000 - earliestPoolMs) / 86_400_000,
      );
      if (diffDays > 2) {
        parts.push(
          `Earliest pool among the top 20 by volume was created on ${earliestPoolDateStr} (${diffDays} days before the oldest returned candle; older or smaller pools may exist).`,
        );
      } else {
        parts.push(
          `Matches the creation date of the earliest pool among the top 20 by volume (${earliestPoolDateStr}; older or smaller pools may exist).`,
        );
      }
    }
  }

  return {
    coverageDays,
    coverageNote: parts.join(' '),
  };
}

export function parsePoolOhlcvHistory(
  payload: unknown,
  poolAddress: string,
  timeframe: OhlcvTimeframe,
  earliestPoolCreatedAt?: string | null,
  now: Date = new Date(),
  poolCreatedAt?: string | null,
): PoolHistoryPayload {
  const root = asRecord(payload);
  const data = root ? asRecord(root.data) : null;
  const attrs = data ? asRecord(data.attributes) : null;
  const rawList = attrs && Array.isArray(attrs.ohlcv_list) ? attrs.ohlcv_list : [];

  const byTimestamp = new Map<number, OhlcvCandlePoint>();

  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const ts = asNumber(row[0]);
    const open = asNumber(row[1]);
    const high = asNumber(row[2]);
    const low = asNumber(row[3]);
    const close = asNumber(row[4]);
    const volumeUsd = asNumber(row[5]);

    if (
      ts === null ||
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      volumeUsd === null ||
      ts <= 0
    ) {
      continue;
    }

    const unixSec = Math.floor(ts);
    byTimestamp.set(unixSec, {
      timestamp: unixSec,
      isoDate: new Date(unixSec * 1000).toISOString(),
      open,
      high,
      low,
      close,
      volumeUsd: Math.max(0, volumeUsd),
    });
  }

  // Sort oldest -> newest so the time slider moves chronologically left-to-right
  const candles = Array.from(byTimestamp.values()).sort((a, b) => a.timestamp - b.timestamp);

  const earliestCandle = candles[0] ?? null;
  const latestCandle = candles[candles.length - 1] ?? null;
  const { coverageDays, coverageNote } = buildCoverageNoteForCandles(
    candles,
    timeframe,
    earliestPoolCreatedAt,
    poolCreatedAt,
  );

  const metaObj = root ? asRecord(root.meta) : null;
  const baseObj = metaObj ? asRecord(metaObj.base) : null;
  const quoteObj = metaObj ? asRecord(metaObj.quote) : null;

  return {
    poolAddress,
    timeframe,
    candles,
    earliestCandleTimestamp: earliestCandle?.timestamp ?? null,
    earliestCandleIso: earliestCandle?.isoDate ?? null,
    latestCandleTimestamp: latestCandle?.timestamp ?? null,
    latestCandleIso: latestCandle?.isoDate ?? null,
    candleCount: candles.length,
    coverageDays,
    coverageNote,
    meta: {
      baseName: baseObj ? asNonEmptyString(baseObj.name) : null,
      baseSymbol: baseObj ? asNonEmptyString(baseObj.symbol) : null,
      baseAddress: baseObj ? asNonEmptyString(baseObj.address) : null,
      quoteName: quoteObj ? asNonEmptyString(quoteObj.name) : null,
      quoteSymbol: quoteObj ? asNonEmptyString(quoteObj.symbol) : null,
      quoteAddress: quoteObj ? asNonEmptyString(quoteObj.address) : null,
    },
    fetchedAt: now.toISOString(),
  };
}

/**
 * Fetches daily OHLCV for a pool with the maximum candles per request (limit=1000)
 * and paginates backwards using before_timestamp until reaching the pool creation date
 * or 730 days, with 5-minute caching.
 */
export async function fetchPaginatedDailyPoolOhlcv(
  poolAddress: string,
  apiKey: string | null,
  options: {
    token?: string;
    poolCreatedAt?: string | null;
    earliestPoolCreatedAt?: string | null;
    maxDays?: number;
    maxPages?: number;
    now?: Date;
    fetchOptions?: CoinGeckoFetchOptions;
  } = {},
): Promise<PoolHistoryOutcome> {
  const now = options.now ?? new Date();
  const maxDays = options.maxDays ?? MAX_DAILY_HISTORY_DAYS; // 730 days
  const maxPages = options.maxPages ?? 6;

  const fetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: OHLCV_HISTORY_CACHE_TTL_MS, // 5 minutes
    retryOn429: true,
    ...options.fetchOptions,
  };

  const nowSec = Math.floor(now.getTime() / 1000);
  const cutoff730Sec = nowSec - maxDays * 86_400;

  let poolCreatedSec: number | null = null;
  const creationIso = options.poolCreatedAt ?? options.earliestPoolCreatedAt ?? null;
  if (creationIso) {
    const parsedMs = Date.parse(creationIso);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      poolCreatedSec = Math.floor(parsedMs / 1000);
    }
  }

  const targetStopSec =
    poolCreatedSec !== null
      ? Math.max(cutoff730Sec, poolCreatedSec)
      : cutoff730Sec;

  const byTimestamp = new Map<number, OhlcvCandlePoint>();
  let firstPageMeta: PoolHistoryPayload['meta'] = {
    baseName: null,
    baseSymbol: null,
    baseAddress: null,
    quoteName: null,
    quoteSymbol: null,
    quoteAddress: null,
  };

  let beforeTimestamp: number | undefined;
  let previousOldestTs: number | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const url = buildPoolHistoryOhlcvUrl(poolAddress, 'day', {
      limit: MAX_OHLCV_LIMIT,
      token: options.token,
      beforeTimestamp,
    });

    const res = await fetchCoinGeckoEndpoint(url, apiKey, fetchOpts);
    if (!res.ok) {
      if (page === 0) {
        return {
          ok: false,
          status: res.status || 502,
          error: res.error || 'Could not load pool OHLCV history from CoinGecko.',
        };
      }
      // Keep already collected candles if a backward page fails
      break;
    }

    const parsedPage = parsePoolOhlcvHistory(
      res.data,
      poolAddress,
      'day',
      options.earliestPoolCreatedAt,
      now,
      options.poolCreatedAt,
    );

    if (page === 0) {
      firstPageMeta = parsedPage.meta;
    }

    if (parsedPage.candles.length === 0) {
      break;
    }

    for (const c of parsedPage.candles) {
      byTimestamp.set(c.timestamp, c);
    }

    const oldestPageTs = parsedPage.candles[0].timestamp;
    if (previousOldestTs !== null && oldestPageTs >= previousOldestTs) {
      break;
    }
    if (oldestPageTs <= targetStopSec + 86_400) {
      break;
    }

    previousOldestTs = oldestPageTs;
    beforeTimestamp = oldestPageTs - 1;
  }

  const allSorted = Array.from(byTimestamp.values()).sort(
    (a, b) => a.timestamp - b.timestamp,
  );
  const latestTs = allSorted[allSorted.length - 1]?.timestamp ?? nowSec;
  const minAllowedTs = Math.min(cutoff730Sec, latestTs - maxDays * 86_400);
  const candles = allSorted.filter((c) => c.timestamp >= minAllowedTs);

  const earliestCandle = candles[0] ?? null;
  const latestCandle = candles[candles.length - 1] ?? null;
  const { coverageDays, coverageNote } = buildCoverageNoteForCandles(
    candles,
    'day',
    options.earliestPoolCreatedAt,
    options.poolCreatedAt,
  );

  return {
    ok: true,
    status: 200,
    data: {
      poolAddress,
      timeframe: 'day',
      candles,
      earliestCandleTimestamp: earliestCandle?.timestamp ?? null,
      earliestCandleIso: earliestCandle?.isoDate ?? null,
      latestCandleTimestamp: latestCandle?.timestamp ?? null,
      latestCandleIso: latestCandle?.isoDate ?? null,
      candleCount: candles.length,
      coverageDays,
      coverageNote,
      meta: firstPageMeta,
      fetchedAt: now.toISOString(),
    },
  };
}

export async function fetchPoolHistory(
  rawPoolAddress: unknown,
  rawTimeframe: unknown,
  options: {
    tokenAddress?: string | null;
    poolCreatedAt?: string | null;
    earliestPoolCreatedAt?: string | null;
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
  } = {},
): Promise<PoolHistoryOutcome> {
  if (!isValidSolanaAddress(rawPoolAddress)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid Solana pool address.',
    };
  }

  const poolAddress = rawPoolAddress.trim();
  const timeframe: OhlcvTimeframe =
    typeof rawTimeframe === 'string' && rawTimeframe.trim().toLowerCase() === 'hour'
      ? 'hour'
      : 'day';

  const apiKey = readCoinGeckoApiKey(options.env ?? process.env);
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'COINGECKO_API_KEY is not configured on the server. Add your CoinGecko Pro API key to the server environment and try again.',
    };
  }

  const tokenParam =
    options.tokenAddress && isValidSolanaAddress(options.tokenAddress)
      ? options.tokenAddress.trim()
      : undefined;

  const now = options.now ?? new Date();

  if (timeframe === 'day') {
    return fetchPaginatedDailyPoolOhlcv(poolAddress, apiKey, {
      token: tokenParam,
      poolCreatedAt: options.poolCreatedAt,
      earliestPoolCreatedAt: options.earliestPoolCreatedAt,
      now,
      fetchOptions: options.fetchOptions,
    });
  }

  const baseFetchOpts: CoinGeckoFetchOptions = {
    useCache: true,
    cacheTtlMs: CACHE_TTL_MS,
    retryOn429: true,
    ...options.fetchOptions,
  };

  const url = buildPoolHistoryOhlcvUrl(poolAddress, timeframe, {
    limit: 168,
    token: tokenParam,
  });

  const res = await fetchCoinGeckoEndpoint(url, apiKey, baseFetchOpts);
  if (!res.ok) {
    return {
      ok: false,
      status: res.status || 502,
      error: res.error || 'Could not load pool OHLCV history from CoinGecko.',
    };
  }

  const parsed = parsePoolOhlcvHistory(
    res.data,
    poolAddress,
    timeframe,
    options.earliestPoolCreatedAt,
    now,
    options.poolCreatedAt,
  );

  return {
    ok: true,
    status: 200,
    data: parsed,
  };
}

/**
 * Returns true when a price chart should default its "Log scale" toggle to ON:
 * specifically when maxPrice is strictly more than 20x minPrice (for positive minPrice > 0).
 */
export function shouldDefaultLogScale(minPrice: number, maxPrice: number): boolean {
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || minPrice <= 0) {
    return false;
  }
  return maxPrice > 20 * minPrice;
}

/**
 * Computes the SVG Y coordinate for a price in either linear or logarithmic scale.
 */
export function computeChartPriceY(
  price: number,
  minPrice: number,
  maxPrice: number,
  padTop: number,
  priceHeight: number,
  useLogScale: boolean,
): number {
  const safePrice = Number.isFinite(price) ? price : minPrice;
  const clampedPrice = Math.min(maxPrice, Math.max(minPrice, safePrice));

  if (
    useLogScale &&
    Number.isFinite(minPrice) &&
    Number.isFinite(maxPrice) &&
    minPrice > 0 &&
    maxPrice > minPrice &&
    clampedPrice > 0
  ) {
    const logMin = Math.log10(minPrice);
    const logMax = Math.log10(maxPrice);
    const logSpan = logMax - logMin;
    if (logSpan > 0) {
      const ratio = (Math.log10(clampedPrice) - logMin) / logSpan;
      return padTop + priceHeight - ratio * priceHeight;
    }
  }

  const priceSpan = maxPrice - minPrice > 0 ? maxPrice - minPrice : minPrice * 0.05 || 1;
  const ratio = (clampedPrice - minPrice) / priceSpan;
  return padTop + priceHeight - ratio * priceHeight;
}

