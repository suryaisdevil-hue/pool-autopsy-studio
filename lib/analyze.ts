import {
  buildPoolOhlcvUrl,
  buildTokenInfoUrl,
  buildTokenNewsUrl,
  buildTokenPoolsUrl,
  buildTopHoldersUrl,
  buildTopTradersUrl,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
} from './coingecko.ts';
import {
  generateRiskExplanation,
  normalizeLanguage,
  type AiExplanationResult,
} from './gemini.ts';
import {
  computeRiskAnalysis,
  ENDPOINT_LABELS,
  extractCoinGeckoCoinId,
  extractTopPoolAddress,
  type RiskAnalysisPayload,
  type SupportedLanguage,
} from './scoring.ts';

export type AnalyzeResponse =
  | {
      ok: true;
      status: 200;
      analysis: RiskAnalysisPayload;
      aiExplanation: AiExplanationResult;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export async function analyzeSolanaToken(
  rawAddress: unknown,
  rawLanguage: unknown,
): Promise<AnalyzeResponse> {
  if (!isValidSolanaAddress(rawAddress)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please enter a valid Solana token contract address (32 to 44 Base58 characters, no spaces).',
    };
  }

  const address = rawAddress.trim();
  const language: SupportedLanguage = normalizeLanguage(rawLanguage);

  const apiKey = readCoinGeckoApiKey(process.env);
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'COINGECKO_API_KEY is not configured on the server. Add it to your server environment variables and restart.',
    };
  }

  const fetchOpts = { useCache: true, retryOn429: true };

  // Fetch independent core signals in parallel
  const [infoRes, holdersRes, tradersRes, poolsRes] = await Promise.all([
    fetchCoinGeckoEndpoint(buildTokenInfoUrl(address), apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(buildTopHoldersUrl(address), apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(buildTopTradersUrl(address), apiKey, fetchOpts),
    fetchCoinGeckoEndpoint(buildTokenPoolsUrl(address), apiKey, fetchOpts),
  ]);

  const primaryResults = [infoRes, holdersRes, tradersRes, poolsRes];
  const authFailed = primaryResults.every(
    (r) => !r.ok && (r.status === 401 || r.status === 403),
  );
  if (authFailed) {
    return {
      ok: false,
      status: 401,
      error:
        'CoinGecko rejected the server API key. Verify COINGECKO_API_KEY is a valid CoinGecko Pro key.',
    };
  }

  const allNotFound = primaryResults.every((r) => !r.ok && r.status === 404);
  if (allNotFound) {
    return {
      ok: false,
      status: 404,
      error:
        'This Solana address was not found in CoinGecko’s Solana on-chain index. Double-check the token mint address.',
    };
  }

  const allFailed = primaryResults.every((r) => !r.ok);
  if (allFailed) {
    const firstError = !infoRes.ok ? infoRes.error : 'Unable to fetch token data from CoinGecko.';
    return {
      ok: false,
      status: 502,
      error: firstError,
    };
  }

  const tokenInfoData = infoRes.ok ? infoRes.data : null;
  const topHoldersData = holdersRes.ok ? holdersRes.data : null;
  const topTradersData = tradersRes.ok ? tradersRes.data : null;
  const topPoolsData = poolsRes.ok ? poolsRes.data : null;

  const topPoolAddress = extractTopPoolAddress(topPoolsData, address);
  const coinId = extractCoinGeckoCoinId(tokenInfoData);

  // Fetch dependent signals (Pool OHLCV + optional News) in parallel
  const [ohlcvRes, newsRes] = await Promise.all([
    topPoolAddress
      ? fetchCoinGeckoEndpoint(buildPoolOhlcvUrl(topPoolAddress), apiKey, fetchOpts)
      : Promise.resolve(null),
    coinId
      ? fetchCoinGeckoEndpoint(buildTokenNewsUrl(coinId), apiKey, fetchOpts)
      : Promise.resolve(null),
  ]);

  const endpointsQueried: string[] = [
    ENDPOINT_LABELS.tokenInfo,
    ENDPOINT_LABELS.topHolders,
    ENDPOINT_LABELS.topTraders,
    ENDPOINT_LABELS.topPools,
  ];
  if (topPoolAddress) endpointsQueried.push(ENDPOINT_LABELS.poolOhlcv);
  if (coinId) endpointsQueried.push(ENDPOINT_LABELS.news);

  const allRes = [infoRes, holdersRes, tradersRes, poolsRes, ohlcvRes, newsRes];
  const cacheHits = allRes.reduce((count, res) => count + (res && res.cached ? 1 : 0), 0);

  const analysis = computeRiskAnalysis({
    address,
    tokenInfo: tokenInfoData,
    topHolders: topHoldersData,
    topTraders: topTradersData,
    topPools: topPoolsData,
    poolOhlcv: ohlcvRes && ohlcvRes.ok ? ohlcvRes.data : null,
    news: newsRes && newsRes.ok ? newsRes.data : null,
    cacheHits,
    endpointsQueried,
  });

  const aiExplanation = await generateRiskExplanation(analysis, language);

  return {
    ok: true,
    status: 200,
    analysis,
    aiExplanation,
  };
}
