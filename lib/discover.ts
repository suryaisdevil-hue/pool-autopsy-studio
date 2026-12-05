import {
  CACHE_TTL_MS,
  buildNewPoolsUrl,
  buildTrendingPoolsUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
  type CoinGeckoFetchOptions,
} from './coingecko.ts';
import { formatAge } from './scoring.ts';

export interface DiscoverPoolItem {
  poolAddress: string;
  poolName: string;
  tokenName: string;
  symbol: string;
  baseTokenAddress: string;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  poolAgeHours: number | null;
  poolAgeLabel: string;
  poolCreatedAt: string | null;
  priceChange24hPct: number | null;
}

export interface DiscoverListSection {
  items: DiscoverPoolItem[];
  error: string | null;
}

export interface DiscoverPayload {
  newPools: DiscoverListSection;
  trendingPools: DiscoverListSection;
  fetchedAt: string;
}

export type DiscoverOutcome =
  | {
      ok: true;
      status: 200;
      data: DiscoverPayload;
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

function extractAddressFromRelationshipId(relId: string | null): string | null {
  if (!relId) return null;
  const trimmed = relId.trim();
  const prefix = 'solana_';
  const candidate = trimmed.toLowerCase().startsWith(prefix)
    ? trimmed.slice(prefix.length)
    : trimmed;
  return isValidSolanaAddress(candidate) ? candidate : null;
}

function deriveBaseSymbolFromPoolName(poolName: string | null): string | null {
  if (!poolName) return null;
  const firstSegment = poolName.split('/')[0]?.trim() ?? '';
  return firstSegment.length > 0 ? firstSegment : null;
}

export function parseDiscoverPoolsList(
  payload: unknown,
  now: Date = new Date(),
  limit: number = 10,
): DiscoverPoolItem[] {
  const root = asRecord(payload);
  const dataList = root && Array.isArray(root.data) ? root.data : null;
  if (!dataList || dataList.length === 0) return [];

  const includedList = root && Array.isArray(root.included) ? root.included : [];
  const tokenMetaById = new Map<
    string,
    { address: string | null; name: string | null; symbol: string | null }
  >();

  for (const rawInc of includedList) {
    const inc = asRecord(rawInc);
    if (!inc) continue;
    const id = asNonEmptyString(inc.id);
    const attrs = asRecord(inc.attributes);
    if (!id || !attrs) continue;

    const rawAddr = asNonEmptyString(attrs.address);
    const validAddr =
      rawAddr && isValidSolanaAddress(rawAddr)
        ? rawAddr
        : extractAddressFromRelationshipId(id);

    tokenMetaById.set(id, {
      address: validAddr,
      name: asNonEmptyString(attrs.name),
      symbol: asNonEmptyString(attrs.symbol),
    });
  }

  const items: DiscoverPoolItem[] = [];
  const nowMs = now.getTime();

  for (const rawPool of dataList) {
    if (items.length >= limit) break;
    const pool = asRecord(rawPool);
    const attrs = pool ? asRecord(pool.attributes) : null;
    if (!pool || !attrs) continue;

    const poolAddress =
      asNonEmptyString(attrs.address) ??
      extractAddressFromRelationshipId(asNonEmptyString(pool.id)) ??
      '';
    const poolName = asNonEmptyString(attrs.name) ?? 'Solana Pool';

    const rels = asRecord(pool.relationships);
    const baseTokenRel = rels ? asRecord(rels.base_token) : null;
    const baseTokenData = baseTokenRel ? asRecord(baseTokenRel.data) : null;
    const baseTokenId = baseTokenData ? asNonEmptyString(baseTokenData.id) : null;

    const includedMeta = baseTokenId ? tokenMetaById.get(baseTokenId) : undefined;
    const baseTokenAddress =
      includedMeta?.address ?? extractAddressFromRelationshipId(baseTokenId);

    // Must have a valid base token Solana mint address (never fall back to the pool address)
    if (!baseTokenAddress || !isValidSolanaAddress(baseTokenAddress)) {
      continue;
    }

    const derivedSymbol = deriveBaseSymbolFromPoolName(poolName);
    const symbol = includedMeta?.symbol ?? derivedSymbol ?? 'SPL';
    const tokenName = includedMeta?.name ?? derivedSymbol ?? poolName;

    const liquidityUsd = asNumber(attrs.reserve_in_usd);
    const volumeObj = asRecord(attrs.volume_usd);
    const volume24hUsd = volumeObj ? asNumber(volumeObj.h24) : null;

    const priceChangeObj = asRecord(attrs.price_change_percentage);
    const priceChange24hPct = priceChangeObj ? asNumber(priceChangeObj.h24) : null;

    const poolCreatedAt = asNonEmptyString(attrs.pool_created_at);
    let poolAgeHours: number | null = null;
    let poolAgeLabel = 'Unavailable';
    if (poolCreatedAt) {
      const createdMs = Date.parse(poolCreatedAt);
      if (Number.isFinite(createdMs)) {
        poolAgeHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
        poolAgeLabel = formatAge(poolAgeHours);
      }
    }

    items.push({
      poolAddress,
      poolName,
      tokenName,
      symbol,
      baseTokenAddress,
      liquidityUsd,
      volume24hUsd,
      poolAgeHours,
      poolAgeLabel,
      poolCreatedAt,
      priceChange24hPct,
    });
  }

  return items;
}

export async function fetchDiscoverPools(
  options: {
    env?: Record<string, string | undefined>;
    fetchOptions?: CoinGeckoFetchOptions;
    now?: Date;
  } = {},
): Promise<DiscoverOutcome> {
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
  const newPoolsUrl = buildNewPoolsUrl();
  const trendingPoolsUrl = buildTrendingPoolsUrl();

  const [newPoolsRes, trendingPoolsRes] = await Promise.all([
    fetchCoinGeckoEndpoint(newPoolsUrl, apiKey, baseFetchOpts),
    fetchCoinGeckoEndpoint(trendingPoolsUrl, apiKey, baseFetchOpts),
  ]);

  if (!newPoolsRes.ok && !trendingPoolsRes.ok) {
    return {
      ok: false,
      status: newPoolsRes.status || 502,
      error: newPoolsRes.error || trendingPoolsRes.error || 'Could not load Solana pools from CoinGecko.',
    };
  }

  const newItems = newPoolsRes.ok ? parseDiscoverPoolsList(newPoolsRes.data, now, 10) : [];
  const trendingItems = trendingPoolsRes.ok
    ? parseDiscoverPoolsList(trendingPoolsRes.data, now, 10)
    : [];

  const newError = !newPoolsRes.ok
    ? newPoolsRes.error
    : newItems.length === 0
      ? 'No new Solana pools were returned by CoinGecko.'
      : null;

  const trendingError = !trendingPoolsRes.ok
    ? trendingPoolsRes.error
    : trendingItems.length === 0
      ? 'No trending Solana pools were returned by CoinGecko.'
      : null;

  return {
    ok: true,
    status: 200,
    data: {
      newPools: {
        items: newItems,
        error: newError,
      },
      trendingPools: {
        items: trendingItems,
        error: trendingError,
      },
      fetchedAt: now.toISOString(),
    },
  };
}
