export const COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const COINGECKO_PING_URL = `${COINGECKO_BASE_URL}/ping`;
export const COINGECKO_SOL_INFO_URL = `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/So11111111111111111111111111111111111111112/info`;

export const DEFAULT_TIMEOUT_MS = 10_000;
export const CACHE_TTL_MS = 60_000;
export const OHLCV_HISTORY_CACHE_TTL_MS = 300_000; // 5 minutes
export const MAX_OHLCV_LIMIT = 1000;
export const MAX_DAILY_HISTORY_DAYS = 730;
const MAX_CACHE_ENTRIES = 500;
const DEFAULT_RETRY_AFTER_MS = 1_200;
const MAX_RETRY_AFTER_MS = 3_000;

const SOLANA_BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(address: unknown): address is string {
  return typeof address === 'string' && SOLANA_BASE58_REGEX.test(address.trim());
}

export function buildTokenInfoUrl(address: string): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/info`;
}

export function buildTopHoldersUrl(
  address: string,
  holders: number | 'max' = 40,
  options?: { includePnlDetails?: boolean },
): string {
  const includePnl = options?.includePnlDetails ?? true;
  const pnlSuffix = includePnl ? '&include_pnl_details=true' : '';
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/top_holders?holders=${encodeURIComponent(String(holders))}${pnlSuffix}`;
}

export function buildTopTradersUrl(
  address: string,
  options?: { traders?: number; includeAddressLabel?: boolean },
): string {
  const traders = options?.traders ?? 50;
  const includeAddressLabel = options?.includeAddressLabel ?? true;
  const params = new URLSearchParams({
    traders: String(traders),
  });
  if (includeAddressLabel) {
    params.set('include_address_label', 'true');
  }
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/top_traders?${params.toString()}`;
}

export type CoinGeckoHoldersChartDays = '7' | '30' | 'max';

export function buildTokenHoldersChartUrl(
  address: string,
  days: CoinGeckoHoldersChartDays = '30',
): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/holders_chart?days=${encodeURIComponent(days)}`;
}

export function buildTokenPoolsUrl(address: string): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools?page=1&sort=h24_volume_usd_desc`;
}

export function buildTokenPoolsWithDexUrl(address: string, page: number = 1): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools?include=base_token,quote_token,dex&page=${page}&sort=h24_volume_usd_desc`;
}

export function buildPoolOhlcvUrl(poolAddress: string): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/hour?aggregate=1&limit=24`;
}

export function buildPoolHistoryOhlcvUrl(
  poolAddress: string,
  timeframe: 'day' | 'hour',
  options?: { limit?: number; token?: string; beforeTimestamp?: number },
): string {
  const limit =
    options?.limit ?? (timeframe === 'day' ? MAX_OHLCV_LIMIT : 168);
  const params = new URLSearchParams({
    aggregate: '1',
    limit: String(limit),
    currency: 'usd',
  });
  if (
    typeof options?.beforeTimestamp === 'number' &&
    Number.isFinite(options.beforeTimestamp) &&
    options.beforeTimestamp > 0
  ) {
    params.set('before_timestamp', String(Math.floor(options.beforeTimestamp)));
  }
  if (options?.token && options.token.trim().length > 0) {
    params.set('token', options.token.trim());
  }
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${timeframe}?${params.toString()}`;
}

export function buildTokenNewsUrl(coinId: string): string {
  return `${COINGECKO_BASE_URL}/news?coin_id=${encodeURIComponent(coinId)}&per_page=5`;
}

export function buildNewPoolsUrl(): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/new_pools?include=base_token&page=1`;
}

export function buildTrendingPoolsUrl(): string {
  return `${COINGECKO_BASE_URL}/onchain/networks/solana/trending_pools?include=base_token&page=1`;
}

export type CoinGeckoResult =
  | {
      ok: true;
      status: number;
      data: unknown;
      cached?: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
      upstreamStatus?: number;
      details?: unknown;
      cached?: boolean;
    };

export interface CoinGeckoFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  useCache?: boolean;
  cacheTtlMs?: number;
  retryOn429?: boolean;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
}

interface CacheEntry {
  expiresAt: number;
  result: CoinGeckoResult;
}

const responseCache = new Map<string, CacheEntry>();

export function clearCoinGeckoCache(): void {
  responseCache.clear();
}

export function readCoinGeckoApiKey(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env.COINGECKO_API_KEY;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function redactSecret(text: string, secret: string | null): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[REDACTED]');
}

function sanitizeUnknown(value: unknown, secret: string | null): unknown {
  if (!secret) return value;
  if (typeof value === 'string') return redactSecret(value, secret);
  if (Array.isArray(value)) return value.map((item) => sanitizeUnknown(item, secret));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeUnknown(v, secret);
    }
    return out;
  }
  return value;
}

function extractUpstreamErrorMessage(parsed: unknown, status: number): string {
  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (record.status && typeof record.status === 'object') {
      const statusObj = record.status as Record<string, unknown>;
      if (typeof statusObj.error_message === 'string' && statusObj.error_message.trim()) {
        return statusObj.error_message.trim();
      }
    }
    if (typeof record.error === 'string' && record.error.trim()) {
      return record.error.trim();
    }
    if (Array.isArray(record.errors) && record.errors.length > 0) {
      const first = record.errors[0] as Record<string, unknown>;
      if (first && typeof first.title === 'string' && first.title.trim()) {
        return first.title.trim();
      }
    }
  }

  if (status === 401 || status === 403) {
    return 'CoinGecko rejected the API key. Check that COINGECKO_API_KEY is a valid Pro API key.';
  }
  if (status === 404) {
    return 'Token or resource was not found on CoinGecko Solana on-chain index.';
  }
  if (status === 429) {
    return 'CoinGecko rate limit reached. Wait a moment and try again.';
  }
  return `CoinGecko returned HTTP ${status}.`;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return DEFAULT_RETRY_AFTER_MS;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(300, Math.round(seconds * 1000)));
  }
  return DEFAULT_RETRY_AFTER_MS;
}

function writeCache(url: string, result: CoinGeckoResult, ttlMs: number, now: number): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) {
      responseCache.delete(oldestKey);
    }
  }
  responseCache.set(url, {
    expiresAt: now + ttlMs,
    result,
  });
}

async function performSingleFetch(
  url: string,
  apiKey: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<{ result: CoinGeckoResult; retryAfterMs: number | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'x-cg-pro-api-key': apiKey,
      },
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    let isJson = false;

    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
        isJson = true;
      } catch {
        isJson = false;
      }
    }

    if (!response.ok) {
      const safeParsed = isJson ? sanitizeUnknown(parsed, apiKey) : undefined;
      const rawMessage = isJson
        ? extractUpstreamErrorMessage(safeParsed, response.status)
        : `CoinGecko returned HTTP ${response.status} with a non-JSON response.`;

      const retryAfterMs =
        response.status === 429 ? parseRetryAfterMs(response.headers.get('retry-after')) : null;

      return {
        retryAfterMs,
        result: {
          ok: false,
          status: response.status >= 400 && response.status < 600 ? response.status : 502,
          upstreamStatus: response.status,
          error: redactSecret(rawMessage, apiKey),
          ...(safeParsed !== undefined ? { details: safeParsed } : {}),
        },
      };
    }

    if (!isJson) {
      return {
        retryAfterMs: null,
        result: {
          ok: false,
          status: 502,
          upstreamStatus: response.status,
          error: 'CoinGecko returned an unexpected non-JSON response.',
        },
      };
    }

    return {
      retryAfterMs: null,
      result: {
        ok: true,
        status: 200,
        data: sanitizeUnknown(parsed, apiKey),
      },
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        retryAfterMs: null,
        result: {
          ok: false,
          status: 504,
          error: `Request to CoinGecko timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        },
      };
    }

    const message =
      err instanceof Error && err.message
        ? redactSecret(err.message, apiKey)
        : 'Unknown network error';

    return {
      retryAfterMs: null,
      result: {
        ok: false,
        status: 502,
        error: `Could not reach CoinGecko Pro API (${message}).`,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCoinGeckoEndpoint(
  url: string,
  apiKey: string | null,
  fetchImplOrOptions: typeof fetch | CoinGeckoFetchOptions = fetch,
  timeoutMsArg: number = DEFAULT_TIMEOUT_MS,
): Promise<CoinGeckoResult> {
  const options: CoinGeckoFetchOptions =
    typeof fetchImplOrOptions === 'function'
      ? { fetchImpl: fetchImplOrOptions, timeoutMs: timeoutMsArg }
      : fetchImplOrOptions;

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const useCache = options.useCache ?? false;
  const cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
  const retryOn429 = options.retryOn429 ?? true;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const nowImpl = options.nowImpl ?? Date.now;

  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'COINGECKO_API_KEY is not set on the server. Add it to your server environment variables (or .env file on a VPS) and restart the server.',
    };
  }

  if (useCache) {
    const cached = responseCache.get(url);
    const now = nowImpl();
    if (cached && cached.expiresAt > now) {
      return { ...cached.result, cached: true };
    }
    if (cached) {
      responseCache.delete(url);
    }
  }

  let attempt = await performSingleFetch(url, apiKey, fetchImpl, timeoutMs);

  if (retryOn429 && !attempt.result.ok && attempt.result.status === 429) {
    await sleepImpl(attempt.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS);
    attempt = await performSingleFetch(url, apiKey, fetchImpl, timeoutMs);
  }

  if (useCache && (attempt.result.ok || attempt.result.status === 404)) {
    writeCache(url, attempt.result, cacheTtlMs, nowImpl());
  }

  return { ...attempt.result, cached: false };
}
