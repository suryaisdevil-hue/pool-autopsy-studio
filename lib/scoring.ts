export type RiskVerdict = 'Lower risk' | 'Elevated risk' | 'High risk';
export type ConfidenceLevel = 'High' | 'Medium' | 'Low';
export type SupportedLanguage = 'en' | 'ta' | 'hi';

export interface TokenSummary {
  address: string;
  name: string | null;
  symbol: string | null;
  coingeckoCoinId: string | null;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  poolAddress: string | null;
  poolName: string | null;
  poolAgeDays: number | null;
  oldestPoolAgeDays: number | null;
  holdersCount: number | null;
  top10ConcentrationPct: number | null;
  gtScore: number | null;
  gtVerified: boolean | null;
  isEstablishedAsset: boolean;
  socialsCount: number;
  websites: string[];
  twitterHandle: string | null;
  telegramHandle: string | null;
  discordUrl: string | null;
}

export interface EvidenceRule {
  id: string;
  signal: string;
  status: 'ok' | 'warning' | 'danger' | 'unavailable';
  rawValue: string;
  points: number;
  maxPoints: number;
  sourceEndpoint: string;
  explanation: string;
  note?: string;
}

export interface TopTraderSummary {
  available: boolean;
  count: number;
  topRealizedPnlUsd: number | null;
  totalBuyCount: number;
  totalSellCount: number;
}

export interface NewsItem {
  title: string;
  url: string;
  sourceName: string;
  postedAt: string;
}

export interface ConcentrationFlag {
  flagged: boolean;
  largestWalletPct: number | null;
  top5Pct: number | null;
  sentence: string | null;
  note: string;
}

export interface RiskAnalysisPayload {
  token: TokenSummary;
  verdict: RiskVerdict;
  verdictFloorReason?: string | null;
  score: number;
  confidence: ConfidenceLevel;
  availableCoreSignals: number;
  totalCoreSignals: number;
  concentrationFlag: ConcentrationFlag;
  rules: EvidenceRule[];
  traders: TopTraderSummary;
  news: NewsItem[];
  analyzedAt: string;
  cacheHits: number;
  endpointsQueried: string[];
}

export interface RawAnalysisInputs {
  address: string;
  tokenInfo: unknown | null;
  topHolders: unknown | null;
  topTraders: unknown | null;
  topPools: unknown | null;
  poolOhlcv: unknown | null;
  news: unknown | null;
  now?: Date;
  cacheHits?: number;
  endpointsQueried?: string[];
}

export const ENDPOINT_LABELS = {
  tokenInfo: 'GET /onchain/networks/solana/tokens/{address}/info',
  topHolders: 'GET /onchain/networks/solana/tokens/{address}/top_holders',
  topTraders: 'GET /onchain/networks/solana/tokens/{address}/top_traders',
  topPools: 'GET /onchain/networks/solana/tokens/{address}/pools',
  poolOhlcv: 'GET /onchain/networks/solana/pools/{pool_address}/ohlcv/hour',
  news: 'GET /news?coin_id={coingecko_coin_id}',
  completeness: 'Server data completeness check',
} as const;

export const HOLDER_CONCENTRATION_NOTE =
  'Top holders may include pool or exchange accounts';

export const LARGEST_WALLET_NOTE =
  'A large wallet may be a treasury, vesting or custody account; this app cannot tell.';

export const VERDICT_DISCLAIMER_LINE =
  'A risk indicator based on public data, not a safety guarantee.';

export const PRICE_MOVE_DEF_ROLLING_24H =
  'max rise within a rolling 24h window (low to high)' as const;

export const PRICE_MOVE_DEF_CANDLE_OC =
  'flagged candle change (open to close)' as const;

export function formatRulePriceUsd(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) {
    return 'n/a';
  }
  if (price === 0) return '$0.00';
  const abs = Math.abs(price);
  const sign = price < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs >= 1) {
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  if (abs >= 0.01) {
    return `${sign}$${abs.toFixed(4)}`;
  }
  if (abs >= 0.0001) {
    return `${sign}$${abs.toFixed(6).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  }
  const leadingZeros = Math.max(0, -Math.floor(Math.log10(abs)) - 1);
  const decimals = Math.min(10, leadingZeros + 3);
  const fixed = abs.toFixed(decimals).replace(/0+$/, '');
  return `${sign}$${fixed.endsWith('.') ? `${fixed}0` : fixed}`;
}

const NON_EOA_LABEL_REGEX =
  /\b(pool|vault|exchange|program|dex|amm|lp|liquidity|treasury|custody|bridge|staking|reserve|lock|router|authority|raydium|orca|meteora|jupiter|kamino|marginfi|solend|drift|phoenix|pump\.?fun|binance|coinbase|kraken|okx|bybit|kucoin|gate\.?io|bitget|htx|huobi|mexc|crypto\.com|upbit|bitfinex|gemini|wintermute)\b/i;

export function isNonEoaHolderLabel(label: unknown, typeField?: unknown): boolean {
  const candidates = [label, typeField];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    if (NON_EOA_LABEL_REGEX.test(trimmed)) {
      return true;
    }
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

export function formatUsdCompact(amount: number): string {
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(2)}`;
}

export function formatAge(ageHours: number): string {
  if (ageHours < 1) return `${Math.max(1, Math.round(ageHours * 60))} min`;
  if (ageHours < 48) return `${ageHours.toFixed(1)} hours`;
  const days = ageHours / 24;
  if (days < 365) return `${Math.round(days)} days`;
  return `${(days / 365).toFixed(1)} years`;
}

function classifyAuthority(raw: unknown): 'active' | 'disabled' | 'unavailable' {
  if (raw === null || raw === undefined) return 'unavailable';
  if (typeof raw === 'boolean') return raw ? 'active' : 'disabled';
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (!lower || lower === 'unknown' || lower === 'n/a') return 'unavailable';
    if (
      lower === 'no' ||
      lower === 'false' ||
      lower === 'none' ||
      lower === 'revoked' ||
      lower === 'disabled'
    ) {
      return 'disabled';
    }
    return 'active';
  }
  return 'unavailable';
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

export function selectPrimaryPool(
  topPoolsPayload: unknown,
  tokenAddress?: string,
): Record<string, unknown> | null {
  const root = asRecord(topPoolsPayload);
  const list = root && Array.isArray(root.data) ? root.data : null;
  if (!list || list.length === 0) return null;

  const targetId = tokenAddress ? `solana_${tokenAddress}`.toLowerCase() : null;
  let bestPool: Record<string, unknown> | null = null;
  let bestScore = -1;

  for (const item of list) {
    const pool = asRecord(item);
    const attrs = pool ? asRecord(pool.attributes) : null;
    if (!pool || !attrs) continue;

    const volObj = asRecord(attrs.volume_usd);
    const vol24 = volObj ? (asNumber(volObj.h24) ?? 0) : 0;
    const reserve = asNumber(attrs.reserve_in_usd) ?? 0;

    const isBase = targetId
      ? getRelationshipTokenId(pool, 'base_token')?.toLowerCase() === targetId
      : false;
    const baseBonus = isBase ? 1.15 : 1;
    const effectiveScore = (vol24 > 0 ? vol24 : reserve * 0.001) * baseBonus;

    if (effectiveScore > bestScore) {
      bestScore = effectiveScore;
      bestPool = pool;
    }
  }

  return bestPool ?? asRecord(list[0]);
}

function computeOldestPoolAgeHours(topPoolsPayload: unknown, nowMs: number): number | null {
  const root = asRecord(topPoolsPayload);
  const list = root && Array.isArray(root.data) ? root.data : null;
  if (!list || list.length === 0) return null;

  let maxAgeHours: number | null = null;
  for (const item of list) {
    const pool = asRecord(item);
    const attrs = pool ? asRecord(pool.attributes) : null;
    const createdStr = attrs ? asNonEmptyString(attrs.pool_created_at) : null;
    if (!createdStr) continue;
    const createdMs = Date.parse(createdStr);
    if (!Number.isFinite(createdMs)) continue;
    const ageHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
    if (maxAgeHours === null || ageHours > maxAgeHours) {
      maxAgeHours = ageHours;
    }
  }
  return maxAgeHours;
}

export function extractTopPoolAddress(
  topPoolsPayload: unknown,
  tokenAddress?: string,
): string | null {
  const pool = selectPrimaryPool(topPoolsPayload, tokenAddress);
  const attrs = pool ? asRecord(pool.attributes) : null;
  return attrs ? asNonEmptyString(attrs.address) : null;
}

export function extractCoinGeckoCoinId(tokenInfoPayload: unknown): string | null {
  const root = asRecord(tokenInfoPayload);
  const data = root ? asRecord(root.data) : null;
  const attrs = data ? asRecord(data.attributes) : null;
  return attrs ? asNonEmptyString(attrs.coingecko_coin_id) : null;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function computeVerdict(score: number): RiskVerdict {
  if (score <= 34) return 'Lower risk';
  if (score <= 64) return 'Elevated risk';
  return 'High risk';
}

export function computeConfidence(
  availableCoreSignals: number,
  totalCoreSignals: number = 7,
): ConfidenceLevel {
  if (totalCoreSignals <= 0) return 'Low';
  const missing = Math.max(0, totalCoreSignals - availableCoreSignals);
  if (missing <= 1) return 'High';
  if (missing <= 3) return 'Medium';
  return 'Low';
}

export function computeConcentrationFlag(topHoldersPayload: unknown): ConcentrationFlag {
  const holdersRoot = asRecord(topHoldersPayload);
  const holdersData = holdersRoot ? asRecord(holdersRoot.data) : null;
  const holdersAttrs = holdersData ? asRecord(holdersData.attributes) : null;
  const holdersList =
    holdersAttrs && Array.isArray(holdersAttrs.holders) ? holdersAttrs.holders : null;

  if (!holdersList || holdersList.length === 0) {
    return {
      flagged: false,
      largestWalletPct: null,
      top5Pct: null,
      sentence: null,
      note: LARGEST_WALLET_NOTE,
    };
  }

  let validHolderSeen = false;
  const nonLabeledPcts: number[] = [];

  for (const item of holdersList) {
    const rec = asRecord(item);
    if (!rec) continue;
    const pct = asNumber(rec.percentage);
    if (pct === null || pct < 0) continue;

    validHolderSeen = true;
    if (!isNonEoaHolderLabel(rec.label, rec.type)) {
      nonLabeledPcts.push(pct);
    }
  }

  if (!validHolderSeen) {
    return {
      flagged: false,
      largestWalletPct: null,
      top5Pct: null,
      sentence: null,
      note: LARGEST_WALLET_NOTE,
    };
  }

  const sortedNonLabeled = [...nonLabeledPcts].sort((a, b) => b - a);
  const largestWalletPct =
    sortedNonLabeled.length > 0
      ? Math.min(100, Number(sortedNonLabeled[0].toFixed(2)))
      : 0;
  const top5Pct =
    sortedNonLabeled.length > 0
      ? Math.min(
          100,
          Number(
            sortedNonLabeled
              .slice(0, 5)
              .reduce((acc, v) => acc + v, 0)
              .toFixed(2),
          ),
        )
      : 0;

  const flagged = largestWalletPct >= 25 || top5Pct >= 60;
  const sentence = flagged
    ? `Largest non-labeled wallet holds ${largestWalletPct.toFixed(2)}% of supply and the top 5 non-labeled wallets hold ${top5Pct.toFixed(2)}% of supply.`
    : null;

  return {
    flagged,
    largestWalletPct,
    top5Pct,
    sentence,
    note: LARGEST_WALLET_NOTE,
  };
}

export function formatShareSummary(
  analysis: RiskAnalysisPayload,
  aiReasons?: string[],
): string {
  const tokenTitle = analysis.token.name
    ? `${analysis.token.name}${analysis.token.symbol ? ` (${analysis.token.symbol})` : ''}`
    : analysis.token.symbol ?? analysis.token.address;

  const lines: string[] = [
    `Pool Autopsy Studio — ${tokenTitle}`,
    `Address: ${analysis.token.address}`,
    `Verdict: ${analysis.verdict} (Risk Score: ${analysis.score}/100 · Confidence: ${analysis.confidence})`,
  ];

  if (analysis.verdictFloorReason) {
    lines.push(analysis.verdictFloorReason);
  }

  lines.push(VERDICT_DISCLAIMER_LINE);

  const candidateReasons: string[] = [];
  if (Array.isArray(aiReasons) && aiReasons.length > 0) {
    for (const r of aiReasons) {
      if (typeof r === 'string' && r.trim().length > 0) {
        candidateReasons.push(r.trim());
      }
      if (candidateReasons.length === 3) break;
    }
  }

  if (candidateReasons.length === 0) {
    const sortedRules = [...analysis.rules]
      .filter((r) => r.id !== 'top_traders' && r.id !== 'missing_data')
      .sort((a, b) => b.points - a.points);

    for (const rule of sortedRules.slice(0, 3)) {
      candidateReasons.push(`${rule.signal}: ${rule.rawValue} (+${rule.points} pts)`);
    }
  }

  if (candidateReasons.length > 0) {
    lines.push('Top reasons:');
    candidateReasons.slice(0, 3).forEach((reason, idx) => {
      lines.push(`${idx + 1}. ${reason}`);
    });
  }

  lines.push('Checked with Pool Autopsy Studio. Data by CoinGecko API.');
  return lines.join('\n');
}

export function computeRiskAnalysis(inputs: RawAnalysisInputs): RiskAnalysisPayload {
  const now = inputs.now ?? new Date();
  const rules: EvidenceRule[] = [];

  // 1. Parse Token Info
  const infoRoot = asRecord(inputs.tokenInfo);
  const infoData = infoRoot ? asRecord(infoRoot.data) : null;
  const infoAttrs = infoData ? asRecord(infoData.attributes) : null;

  const name = infoAttrs ? asNonEmptyString(infoAttrs.name) : null;
  const symbol = infoAttrs ? asNonEmptyString(infoAttrs.symbol) : null;
  const coingeckoCoinId = infoAttrs ? asNonEmptyString(infoAttrs.coingecko_coin_id) : null;
  const rawImageUrl = infoAttrs ? asNonEmptyString(infoAttrs.image_url) : null;
  const imageUrl = rawImageUrl && isSafeHttpUrl(rawImageUrl) ? rawImageUrl : null;
  const gtScore = infoAttrs ? asNumber(infoAttrs.gt_score) : null;
  const gtVerified =
    infoAttrs && typeof infoAttrs.gt_verified === 'boolean' ? infoAttrs.gt_verified : null;

  const websites =
    infoAttrs && Array.isArray(infoAttrs.websites)
      ? infoAttrs.websites
          .filter((w): w is string => typeof w === 'string' && isSafeHttpUrl(w.trim()))
          .map((w) => w.trim())
      : [];
  const twitterHandle = infoAttrs ? asNonEmptyString(infoAttrs.twitter_handle) : null;
  const telegramHandle = infoAttrs ? asNonEmptyString(infoAttrs.telegram_handle) : null;
  const rawDiscord = infoAttrs ? asNonEmptyString(infoAttrs.discord_url) : null;
  const discordUrl = rawDiscord && isSafeHttpUrl(rawDiscord) ? rawDiscord : null;
  const socialsCount =
    (websites.length > 0 ? 1 : 0) +
    (twitterHandle ? 1 : 0) +
    (telegramHandle ? 1 : 0) +
    (discordUrl ? 1 : 0);

  const holdersInfo = infoAttrs ? asRecord(infoAttrs.holders) : null;
  const holdersCount = holdersInfo ? asNumber(holdersInfo.count) : null;
  const distPct = holdersInfo ? asRecord(holdersInfo.distribution_percentage) : null;
  const infoTop10Pct = distPct ? asNumber(distPct.top_10) : null;

  // 2. Parse Top Pool early so we know pool age for Established-Asset Context
  const firstPool = selectPrimaryPool(inputs.topPools, inputs.address);
  const poolAttrs = firstPool ? asRecord(firstPool.attributes) : null;

  const poolAddress = poolAttrs ? asNonEmptyString(poolAttrs.address) : null;
  const poolName = poolAttrs ? asNonEmptyString(poolAttrs.name) : null;
  const liquidityUsd = poolAttrs ? asNumber(poolAttrs.reserve_in_usd) : null;

  const targetRelId = `solana_${inputs.address}`.toLowerCase();
  const baseRelId = firstPool
    ? getRelationshipTokenId(firstPool, 'base_token')?.toLowerCase()
    : null;
  const quoteRelId = firstPool
    ? getRelationshipTokenId(firstPool, 'quote_token')?.toLowerCase()
    : null;

  let priceUsd: number | null = null;
  if (poolAttrs) {
    if (quoteRelId && quoteRelId === targetRelId) {
      priceUsd =
        asNumber(poolAttrs.quote_token_price_usd) ??
        asNumber(poolAttrs.token_price_usd) ??
        asNumber(poolAttrs.base_token_price_usd);
    } else if (baseRelId && baseRelId === targetRelId) {
      priceUsd =
        asNumber(poolAttrs.base_token_price_usd) ?? asNumber(poolAttrs.token_price_usd);
    } else {
      priceUsd =
        asNumber(poolAttrs.base_token_price_usd) ??
        asNumber(poolAttrs.token_price_usd) ??
        asNumber(poolAttrs.quote_token_price_usd);
    }
  }

  const volumeObj = poolAttrs ? asRecord(poolAttrs.volume_usd) : null;
  const volume24hUsd = volumeObj ? asNumber(volumeObj.h24) : null;
  const priceChangeObj = poolAttrs ? asRecord(poolAttrs.price_change_percentage) : null;
  const priceChange24hPct = priceChangeObj ? asNumber(priceChangeObj.h24) : null;
  const poolCreatedAtStr = poolAttrs ? asNonEmptyString(poolAttrs.pool_created_at) : null;

  let primaryPoolAgeHours: number | null = null;
  let poolAgeDays: number | null = null;
  if (poolCreatedAtStr) {
    const createdMs = Date.parse(poolCreatedAtStr);
    if (Number.isFinite(createdMs)) {
      primaryPoolAgeHours = Math.max(0, (now.getTime() - createdMs) / 3_600_000);
      poolAgeDays = Number((primaryPoolAgeHours / 24).toFixed(2));
    }
  }

  const oldestPoolAgeHours = computeOldestPoolAgeHours(inputs.topPools, now.getTime());
  const oldestPoolAgeDays =
    oldestPoolAgeHours !== null ? Number((oldestPoolAgeHours / 24).toFixed(2)) : poolAgeDays;
  const effectivePoolAgeDaysForEstablished =
    oldestPoolAgeDays !== null && poolAgeDays !== null
      ? Math.max(oldestPoolAgeDays, poolAgeDays)
      : (oldestPoolAgeDays ?? poolAgeDays);

  // Requirement 1: Established-asset context
  // Holders > 100,000, GeckoTerminal score > 80, and pool age > 1 year (> 365 days)
  const isEstablishedAsset =
    holdersCount !== null &&
    holdersCount > 100_000 &&
    gtScore !== null &&
    gtScore > 80 &&
    effectivePoolAgeDaysForEstablished !== null &&
    effectivePoolAgeDaysForEstablished > 365;

  const mintState = classifyAuthority(infoAttrs?.mint_authority);
  const freezeState = classifyAuthority(infoAttrs?.freeze_authority);
  const hasActiveAuthority = mintState === 'active' || freezeState === 'active';

  // Rule 1: Mint Authority
  if (mintState === 'active') {
    if (isEstablishedAsset) {
      rules.push({
        id: 'mint_authority',
        signal: 'Mint authority',
        status: 'ok',
        rawValue: `Active (${String(infoAttrs?.mint_authority)}) — established asset`,
        points: 0,
        maxPoints: 25,
        sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
        explanation:
          'Active mint authority is treated as 0-point issuer control because this token has >100,000 holders, a GeckoTerminal score >80, and pool age >1 year.',
      });
    } else {
      rules.push({
        id: 'mint_authority',
        signal: 'Mint authority',
        status: 'danger',
        rawValue: `Active (${String(infoAttrs?.mint_authority)})`,
        points: 25,
        maxPoints: 25,
        sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
        explanation: 'Creator or issuer can mint new tokens and dilute holders.',
      });
    }
  } else if (mintState === 'disabled') {
    rules.push({
      id: 'mint_authority',
      signal: 'Mint authority',
      status: 'ok',
      rawValue: 'Revoked / disabled (no)',
      points: 0,
      maxPoints: 25,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation: 'No new tokens can be minted.',
    });
  } else {
    rules.push({
      id: 'mint_authority',
      signal: 'Mint authority',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 4,
      maxPoints: 25,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation: 'Mint authority status could not be verified.',
    });
  }

  // Rule 2: Freeze Authority
  if (freezeState === 'active') {
    if (isEstablishedAsset) {
      rules.push({
        id: 'freeze_authority',
        signal: 'Freeze authority',
        status: 'ok',
        rawValue: `Active (${String(infoAttrs?.freeze_authority)}) — established asset`,
        points: 0,
        maxPoints: 20,
        sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
        explanation:
          'Active freeze authority is treated as 0-point issuer compliance control because this token has >100,000 holders, a GeckoTerminal score >80, and pool age >1 year.',
      });
    } else {
      rules.push({
        id: 'freeze_authority',
        signal: 'Freeze authority',
        status: 'danger',
        rawValue: `Active (${String(infoAttrs?.freeze_authority)})`,
        points: 20,
        maxPoints: 20,
        sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
        explanation: 'Authority can freeze token accounts and block transfers or sells.',
      });
    }
  } else if (freezeState === 'disabled') {
    rules.push({
      id: 'freeze_authority',
      signal: 'Freeze authority',
      status: 'ok',
      rawValue: 'Revoked / disabled (no)',
      points: 0,
      maxPoints: 20,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation: 'Token accounts cannot be frozen by an authority.',
    });
  } else {
    rules.push({
      id: 'freeze_authority',
      signal: 'Freeze authority',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 4,
      maxPoints: 20,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation: 'Freeze authority status could not be verified.',
    });
  }

  // Separate informational line for Established Asset with active mint/freeze authority
  if (isEstablishedAsset && hasActiveAuthority) {
    const activeControls: string[] = [];
    if (mintState === 'active') activeControls.push('mint');
    if (freezeState === 'active') activeControls.push('freeze');
    rules.push({
      id: 'centralized_issuer_controls',
      signal: 'Centralized issuer controls (e.g. stablecoin)',
      status: 'ok',
      rawValue: `Active (${activeControls.join(' & ')} authority)`,
      points: 0,
      maxPoints: 0,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation: `Holders (${holdersCount?.toLocaleString('en-US')}) > 100,000, GeckoTerminal score (${gtScore?.toFixed(1)}) > 80, and pool age (${Math.round(effectivePoolAgeDaysForEstablished ?? 0)} days) > 1 year indicate an established issuer-controlled asset rather than exit risk.`,
    });
  }

  // Requirement 2: Top Holders Concentration
  // Inspect top_holders items for label / type identifying pools, vaults, exchanges, or program accounts.
  const holdersRoot = asRecord(inputs.topHolders);
  const holdersData = holdersRoot ? asRecord(holdersRoot.data) : null;
  const holdersAttrs = holdersData ? asRecord(holdersData.attributes) : null;
  const holdersList =
    holdersAttrs && Array.isArray(holdersAttrs.holders) ? holdersAttrs.holders : null;

  let top10ConcentrationPct: number | null = null;
  let concentrationSource: string = ENDPOINT_LABELS.topHolders;
  let excludedNonEoaCount = 0;
  let excludedNonEoaPct = 0;

  if (holdersList && holdersList.length > 0) {
    const top10 = holdersList.slice(0, 10);
    let sum = 0;
    let validCount = 0;

    for (const item of top10) {
      const rec = asRecord(item);
      if (!rec) continue;
      const pct = asNumber(rec.percentage);
      if (pct === null || pct < 0) continue;

      validCount += 1;
      if (isNonEoaHolderLabel(rec.label, rec.type)) {
        excludedNonEoaCount += 1;
        excludedNonEoaPct += pct;
      } else {
        sum += pct;
      }
    }

    if (validCount > 0) {
      top10ConcentrationPct = Math.min(100, Number(sum.toFixed(2)));
    }
  }

  if (top10ConcentrationPct === null && infoTop10Pct !== null) {
    top10ConcentrationPct = Math.min(100, Number(infoTop10Pct.toFixed(2)));
    concentrationSource = ENDPOINT_LABELS.tokenInfo;
  }

  if (top10ConcentrationPct !== null) {
    let basePts = 0;
    let status: EvidenceRule['status'] = 'ok';
    let baseExplanation = 'Supply is reasonably spread across holders.';

    if (top10ConcentrationPct >= 80) {
      basePts = 20;
      status = 'danger';
      baseExplanation = 'Top 10 wallets hold 80%+ of supply — high dump risk.';
    } else if (top10ConcentrationPct >= 50) {
      basePts = 12;
      status = 'warning';
      baseExplanation = 'Top 10 wallets hold 50–79% of supply.';
    } else if (top10ConcentrationPct >= 30) {
      basePts = 5;
      status = 'ok';
      baseExplanation = 'Moderate concentration among top 10 wallets.';
    }

    const identifiedAndExcluded = excludedNonEoaCount > 0;
    // When no pool/vault/exchange/program labels are identified in top_holders, halve the points
    // and show the visible note: "Top holders may include pool or exchange accounts"
    const finalPts = identifiedAndExcluded ? basePts : Math.floor(basePts / 2);
    const explanation = identifiedAndExcluded
      ? `${baseExplanation} Excluded ${excludedNonEoaCount} labeled pool/vault/exchange/program account${excludedNonEoaCount > 1 ? 's' : ''} (${excludedNonEoaPct.toFixed(2)}% of supply) from top-10 concentration.`
      : `${baseExplanation} CoinGecko top_holders does not expose an account-type field and returned generic wallet labels, so points are halved (${basePts} → ${finalPts}).`;

    rules.push({
      id: 'top10_concentration',
      signal: 'Top-10 holder concentration',
      status,
      rawValue: identifiedAndExcluded
        ? `${top10ConcentrationPct.toFixed(2)}% (excl. ${excludedNonEoaCount} pool/exchange)`
        : `${top10ConcentrationPct.toFixed(2)}%`,
      points: finalPts,
      maxPoints: 20,
      sourceEndpoint: concentrationSource,
      explanation,
      ...(identifiedAndExcluded ? {} : { note: HOLDER_CONCENTRATION_NOTE }),
    });
  } else {
    rules.push({
      id: 'top10_concentration',
      signal: 'Top-10 holder concentration',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 5,
      maxPoints: 20,
      sourceEndpoint: ENDPOINT_LABELS.topHolders,
      explanation: 'Top holder distribution data was unavailable.',
    });
  }

  // Rule: Largest single wallet (excluding labeled pool/exchange accounts)
  let largestSingleWalletPct: number | null = null;
  let largestWalletExcludedCount = 0;

  if (holdersList && holdersList.length > 0) {
    let validHolderSeen = false;
    let maxNonEoaPct = 0;

    for (const item of holdersList) {
      const rec = asRecord(item);
      if (!rec) continue;
      const pct = asNumber(rec.percentage);
      if (pct === null || pct < 0) continue;

      validHolderSeen = true;
      if (isNonEoaHolderLabel(rec.label, rec.type)) {
        largestWalletExcludedCount += 1;
      } else if (pct > maxNonEoaPct) {
        maxNonEoaPct = pct;
      }
    }

    if (validHolderSeen) {
      largestSingleWalletPct = Math.min(100, Number(maxNonEoaPct.toFixed(2)));
    }
  }

  if (largestSingleWalletPct !== null) {
    let pts = 0;
    let status: EvidenceRule['status'] = 'ok';
    let explanation =
      'Largest single wallet (excluding labeled pool/exchange accounts) holds under 15% of supply.';

    if (largestSingleWalletPct >= 40) {
      pts = 15;
      status = 'danger';
      explanation =
        'Largest single wallet (excluding labeled pool/exchange accounts) holds 40% or more of supply.';
    } else if (largestSingleWalletPct >= 25) {
      pts = 10;
      status = 'warning';
      explanation =
        'Largest single wallet (excluding labeled pool/exchange accounts) holds 25–40% of supply.';
    } else if (largestSingleWalletPct >= 15) {
      pts = 5;
      status = 'warning';
      explanation =
        'Largest single wallet (excluding labeled pool/exchange accounts) holds 15–25% of supply.';
    }

    rules.push({
      id: 'largest_single_wallet',
      signal: 'Largest single wallet',
      status,
      rawValue:
        largestWalletExcludedCount > 0
          ? `${largestSingleWalletPct.toFixed(2)}% (excl. ${largestWalletExcludedCount} pool/exchange)`
          : `${largestSingleWalletPct.toFixed(2)}%`,
      points: pts,
      maxPoints: 15,
      sourceEndpoint: ENDPOINT_LABELS.topHolders,
      explanation,
      note: LARGEST_WALLET_NOTE,
    });
  } else {
    rules.push({
      id: 'largest_single_wallet',
      signal: 'Largest single wallet',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 0,
      maxPoints: 15,
      sourceEndpoint: ENDPOINT_LABELS.topHolders,
      explanation: 'Top holder list was unavailable to inspect the largest single wallet.',
      note: LARGEST_WALLET_NOTE,
    });
  }

  // Rule 4: Top Pool Liquidity
  if (liquidityUsd !== null) {
    let pts = 0;
    let status: EvidenceRule['status'] = 'ok';
    let explanation = 'Strong pool liquidity ($250K+) reduces slippage and exit risk.';
    if (liquidityUsd < 10_000) {
      pts = 20;
      status = 'danger';
      explanation = 'Very thin liquidity (< $10K) — easy to manipulate or trap sellers.';
    } else if (liquidityUsd < 50_000) {
      pts = 12;
      status = 'warning';
      explanation = 'Low liquidity ($10K–$50K) increases slippage and exit risk.';
    } else if (liquidityUsd < 250_000) {
      pts = 5;
      status = 'ok';
      explanation = 'Moderate liquidity ($50K–$250K).';
    }

    rules.push({
      id: 'pool_liquidity',
      signal: 'Top pool liquidity',
      status,
      rawValue: formatUsdCompact(liquidityUsd),
      points: pts,
      maxPoints: 20,
      sourceEndpoint: ENDPOINT_LABELS.topPools,
      explanation,
    });
  } else {
    rules.push({
      id: 'pool_liquidity',
      signal: 'Top pool liquidity',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 12,
      maxPoints: 20,
      sourceEndpoint: ENDPOINT_LABELS.topPools,
      explanation: 'No active Solana DEX liquidity pool found.',
    });
  }

  // Rule 5: Pool Age
  const scoringAgeHours = oldestPoolAgeHours ?? primaryPoolAgeHours;
  if (scoringAgeHours !== null) {
    let pts = 0;
    let status: EvidenceRule['status'] = 'ok';
    let explanation = 'Established liquidity pool (30+ days old).';
    if (scoringAgeHours < 24) {
      pts = 15;
      status = 'danger';
      explanation = 'Brand-new pool (< 24 hours old) — highest exit risk window.';
    } else if (scoringAgeHours < 24 * 7) {
      pts = 10;
      status = 'warning';
      explanation = 'Very young pool (under 7 days old).';
    } else if (scoringAgeHours < 24 * 30) {
      pts = 4;
      status = 'ok';
      explanation = 'Relatively recent pool (7–30 days old).';
    }

    rules.push({
      id: 'pool_age',
      signal: 'Oldest pool age (top 20 by volume)',
      status,
      rawValue: formatAge(scoringAgeHours),
      points: pts,
      maxPoints: 15,
      sourceEndpoint: ENDPOINT_LABELS.topPools,
      explanation,
    });
  } else {
    rules.push({
      id: 'pool_age',
      signal: 'Oldest pool age (top 20 by volume)',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 4,
      maxPoints: 15,
      sourceEndpoint: ENDPOINT_LABELS.topPools,
      explanation: 'Pool creation timestamp was unavailable.',
    });
  }

  // 4. Parse Pool OHLCV & Price Swing
  const SHORT_MONTHS_UTC = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ] as const;

  const formatScoringUtcDateTime = (
    tsSec: number,
    includeUtcSuffix: boolean = true,
  ): string => {
    const ms = tsSec < 1e12 ? tsSec * 1000 : tsSec;
    const d = new Date(ms);
    const day = d.getUTCDate();
    const month = SHORT_MONTHS_UTC[d.getUTCMonth()] ?? 'Jan';
    const hours = String(d.getUTCHours()).padStart(2, '0');
    const minutes = String(d.getUTCMinutes()).padStart(2, '0');
    return includeUtcSuffix
      ? `${day} ${month} ${hours}:${minutes} UTC`
      : `${day} ${month} ${hours}:${minutes}`;
  };

  const nowEpochSec = Math.floor(now.getTime() / 1000);
  const default24hStartSec = nowEpochSec - 24 * 3600;

  const ohlcvRoot = asRecord(inputs.poolOhlcv);
  const ohlcvData = ohlcvRoot ? asRecord(ohlcvRoot.data) : null;
  const ohlcvAttrs = ohlcvData ? asRecord(ohlcvData.attributes) : null;
  const ohlcvList =
    ohlcvAttrs && Array.isArray(ohlcvAttrs.ohlcv_list) ? ohlcvAttrs.ohlcv_list : null;

  let windowSwingPct: number | null = null;
  let windowLowPrice: number | null = null;
  let windowHighPrice: number | null = null;
  let windowLowTimestamp: number | null = null;
  let windowHighTimestamp: number | null = null;
  let maxCandleMovePct: number | null = null;
  let flaggedCandleSignedPct: number | null = null;
  let flaggedCandleOpen: number | null = null;
  let flaggedCandleClose: number | null = null;
  let flaggedCandleTimestamp: number | null = null;
  let candleCount = 0;

  if (ohlcvList && ohlcvList.length > 0) {
    let minLow = Number.POSITIVE_INFINITY;
    let maxHigh = 0;
    let minLowTs: number | null = null;
    let maxHighTs: number | null = null;
    let maxSingleMove = -1;

    for (const row of ohlcvList) {
      if (!Array.isArray(row) || row.length < 5) continue;
      const rawTs = asNumber(row[0]);
      const tsSec =
        rawTs !== null && rawTs > 0
          ? rawTs > 1e12
            ? Math.floor(rawTs / 1000)
            : Math.floor(rawTs)
          : nowEpochSec;
      const open = asNumber(row[1]);
      const high = asNumber(row[2]);
      const low = asNumber(row[3]);
      const close = asNumber(row[4]);
      if (
        open === null ||
        high === null ||
        low === null ||
        close === null ||
        low <= 0 ||
        open <= 0
      ) {
        continue;
      }
      candleCount += 1;
      if (low < minLow) {
        minLow = low;
        minLowTs = tsSec;
      }
      if (high > maxHigh) {
        maxHigh = high;
        maxHighTs = tsSec;
      }
      const signedMove = ((close - open) / open) * 100;
      const candleMove = Math.abs(signedMove);
      if (candleMove > maxSingleMove) {
        maxSingleMove = candleMove;
        flaggedCandleSignedPct = Number(signedMove.toFixed(2));
        flaggedCandleOpen = open;
        flaggedCandleClose = close;
        flaggedCandleTimestamp = tsSec;
      }
    }

    if (candleCount > 0 && Number.isFinite(minLow) && minLow > 0) {
      windowSwingPct = Number((((maxHigh - minLow) / minLow) * 100).toFixed(2));
      windowLowPrice = minLow;
      windowHighPrice = maxHigh;
      const resolvedLowTs = minLowTs ?? default24hStartSec;
      const resolvedHighTs = maxHighTs ?? nowEpochSec;
      windowLowTimestamp = Math.min(resolvedLowTs, resolvedHighTs);
      windowHighTimestamp = Math.max(resolvedLowTs, resolvedHighTs);
      maxCandleMovePct = Number(Math.max(0, maxSingleMove).toFixed(2));
    }
  }

  const absH24 = priceChange24hPct !== null ? Math.abs(priceChange24hPct) : null;

  if (windowSwingPct !== null || absH24 !== null) {
    const swing = windowSwingPct ?? 0;
    const h24 = absH24 ?? 0;
    const singleCandle = maxCandleMovePct ?? 0;

    let pts = 0;
    let status: EvidenceRule['status'] = 'ok';
    let explanation = 'Recent price movement is within normal range.';
    if (swing >= 80 || h24 >= 50 || singleCandle >= 35) {
      pts = 15;
      status = 'danger';
      explanation = 'Extreme spike or crash detected in recent trading candles.';
    } else if (swing >= 35 || h24 >= 20 || singleCandle >= 15) {
      pts = 7;
      status = 'warning';
      explanation = 'Elevated short-term price volatility detected.';
    }

    const parts: string[] = [];
    const impliedStart24h =
      priceUsd !== null &&
      priceUsd > 0 &&
      priceChange24hPct !== null &&
      1 + priceChange24hPct / 100 > 0
        ? priceUsd / (1 + priceChange24hPct / 100)
        : null;

    if (
      priceChange24hPct !== null &&
      priceChange24hPct > (windowSwingPct ?? 0) &&
      impliedStart24h !== null &&
      priceUsd !== null
    ) {
      const startStr = formatScoringUtcDateTime(default24hStartSec, false);
      const endStr = formatScoringUtcDateTime(nowEpochSec, true);
      parts.push(
        `+${priceChange24hPct.toFixed(1)}% ${PRICE_MOVE_DEF_ROLLING_24H}: ${formatRulePriceUsd(impliedStart24h)} on ${startStr} to ${formatRulePriceUsd(priceUsd)} on ${endStr}`,
      );
    } else if (
      windowSwingPct !== null &&
      windowLowPrice !== null &&
      windowHighPrice !== null
    ) {
      const lowTs = windowLowTimestamp ?? default24hStartSec;
      const highTs = windowHighTimestamp ?? nowEpochSec;
      const startStr = formatScoringUtcDateTime(lowTs, false);
      const endStr = formatScoringUtcDateTime(highTs, true);
      parts.push(
        `+${windowSwingPct.toFixed(1)}% ${PRICE_MOVE_DEF_ROLLING_24H}: ${formatRulePriceUsd(windowLowPrice)} on ${startStr} to ${formatRulePriceUsd(windowHighPrice)} on ${endStr}`,
      );
    }

    if (
      flaggedCandleSignedPct !== null &&
      flaggedCandleOpen !== null &&
      flaggedCandleClose !== null
    ) {
      const sign = flaggedCandleSignedPct >= 0 ? '+' : '';
      const candleTs = flaggedCandleTimestamp ?? nowEpochSec;
      const candleTimeStr = formatScoringUtcDateTime(candleTs, true);
      parts.push(
        `${sign}${flaggedCandleSignedPct.toFixed(1)}% ${PRICE_MOVE_DEF_CANDLE_OC}, 1h candle on ${candleTimeStr}: ${formatRulePriceUsd(flaggedCandleOpen)} to ${formatRulePriceUsd(flaggedCandleClose)}`,
      );
    } else if (priceChange24hPct !== null) {
      const sign = priceChange24hPct >= 0 ? '+' : '';
      const startPrice = impliedStart24h ?? priceUsd ?? 0;
      const endPrice = priceUsd ?? startPrice;
      const startStr = formatScoringUtcDateTime(default24hStartSec, false);
      const endStr = formatScoringUtcDateTime(nowEpochSec, true);
      if (priceChange24hPct >= 0 && parts.length === 0) {
        parts.push(
          `${sign}${priceChange24hPct.toFixed(1)}% ${PRICE_MOVE_DEF_ROLLING_24H}: ${formatRulePriceUsd(startPrice)} on ${startStr} to ${formatRulePriceUsd(endPrice)} on ${endStr}`,
        );
      } else {
        parts.push(
          `${sign}${priceChange24hPct.toFixed(1)}% ${PRICE_MOVE_DEF_CANDLE_OC}, 24h window on ${endStr}: ${formatRulePriceUsd(startPrice)} to ${formatRulePriceUsd(endPrice)}`,
        );
      }
    }

    rules.push({
      id: 'price_swing',
      signal: 'Recent price swing',
      status,
      rawValue: parts.join(' / '),
      points: pts,
      maxPoints: 15,
      sourceEndpoint:
        windowSwingPct !== null ? ENDPOINT_LABELS.poolOhlcv : ENDPOINT_LABELS.topPools,
      explanation,
    });
  } else {
    rules.push({
      id: 'price_swing',
      signal: 'Recent price swing',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 4,
      maxPoints: 15,
      sourceEndpoint: ENDPOINT_LABELS.poolOhlcv,
      explanation: 'Recent OHLCV candles and 24h price change were unavailable.',
    });
  }

  // Rule 7: GeckoTerminal Score
  if (gtScore !== null) {
    let pts = 0;
    let status: EvidenceRule['status'] = 'ok';
    let explanation = 'Strong GeckoTerminal trust score (65+).';
    if (gtScore < 40) {
      pts = 12;
      status = 'danger';
      explanation = 'Low GeckoTerminal trust score (< 40/100).';
    } else if (gtScore < 65) {
      pts = 6;
      status = 'warning';
      explanation = 'Below-average GeckoTerminal trust score (40–64/100).';
    }

    rules.push({
      id: 'gt_score',
      signal: 'GeckoTerminal score',
      status,
      rawValue: `${gtScore.toFixed(1)} / 100`,
      points: pts,
      maxPoints: 12,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation,
    });
  } else {
    rules.push({
      id: 'gt_score',
      signal: 'GeckoTerminal score',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 4,
      maxPoints: 12,
      sourceEndpoint: ENDPOINT_LABELS.tokenInfo,
      explanation: 'GeckoTerminal trust score was not returned for this token.',
    });
  }

  // 5. Parse Top Traders (beta; informational signal, handle empty gracefully)
  const tradersRoot = asRecord(inputs.topTraders);
  const tradersData = tradersRoot ? asRecord(tradersRoot.data) : null;
  const tradersAttrs = tradersData ? asRecord(tradersData.attributes) : null;
  const tradersList =
    tradersAttrs && Array.isArray(tradersAttrs.traders) ? tradersAttrs.traders : null;

  let traders: TopTraderSummary = {
    available: false,
    count: 0,
    topRealizedPnlUsd: null,
    totalBuyCount: 0,
    totalSellCount: 0,
  };

  if (tradersList && tradersList.length > 0) {
    let maxRealized: number | null = null;
    let buys = 0;
    let sells = 0;

    for (const row of tradersList) {
      const rec = asRecord(row);
      if (!rec) continue;
      const pnl = asNumber(rec.realized_pnl_usd);
      if (pnl !== null && (maxRealized === null || pnl > maxRealized)) {
        maxRealized = pnl;
      }
      buys += asNumber(rec.total_buy_count) ?? 0;
      sells += asNumber(rec.total_sell_count) ?? 0;
    }

    traders = {
      available: true,
      count: tradersList.length,
      topRealizedPnlUsd: maxRealized,
      totalBuyCount: buys,
      totalSellCount: sells,
    };

    rules.push({
      id: 'top_traders',
      signal: 'Top traders activity (beta)',
      status: 'ok',
      rawValue:
        maxRealized !== null
          ? `${tradersList.length} tracked (top PnL ${formatUsdCompact(Math.abs(maxRealized))})`
          : `${tradersList.length} tracked traders`,
      points: 0,
      maxPoints: 0,
      sourceEndpoint: ENDPOINT_LABELS.topTraders,
      explanation: 'Informational on-chain trader activity signal from CoinGecko beta endpoint.',
    });
  } else {
    rules.push({
      id: 'top_traders',
      signal: 'Top traders activity (beta)',
      status: 'unavailable',
      rawValue: 'Unavailable',
      points: 0,
      maxPoints: 0,
      sourceEndpoint: ENDPOINT_LABELS.topTraders,
      explanation: 'Beta top-traders feed returned no records for this token (0 penalty).',
    });
  }

  // Rule 8: Missing core data penalty & Confidence calculation
  const coreSignalRules = rules.filter(
    (r) => r.id !== 'top_traders' && r.id !== 'centralized_issuer_controls',
  );
  const totalCoreSignals = coreSignalRules.length;
  const unavailableCoreCount = coreSignalRules.filter((r) => r.status === 'unavailable').length;
  const availableCoreSignals = Math.max(0, totalCoreSignals - unavailableCoreCount);
  const confidence = computeConfidence(availableCoreSignals, totalCoreSignals);

  let missingPts = 0;
  let missingStatus: EvidenceRule['status'] = 'ok';
  let missingExplanation = 'All core on-chain risk signals were verified.';
  if (unavailableCoreCount >= 3) {
    missingPts = 8;
    missingStatus = 'danger';
    missingExplanation = 'Multiple core on-chain signals are missing — treat with extra caution.';
  } else if (unavailableCoreCount >= 1) {
    missingPts = 3;
    missingStatus = 'warning';
    missingExplanation = 'One or two core signals were unavailable during lookup.';
  }

  rules.push({
    id: 'missing_data',
    signal: 'Data completeness',
    status: missingStatus,
    rawValue:
      unavailableCoreCount === 0
        ? `All ${totalCoreSignals} core signals available`
        : `${unavailableCoreCount} of ${totalCoreSignals} core signals unavailable`,
    points: missingPts,
    maxPoints: 8,
    sourceEndpoint: ENDPOINT_LABELS.completeness,
    explanation: missingExplanation,
  });

  // 6. Parse Optional News (skip silently if none)
  const newsItems: NewsItem[] = [];
  const rawNewsList = Array.isArray(inputs.news)
    ? inputs.news
    : asRecord(inputs.news) && Array.isArray(asRecord(inputs.news)?.data)
      ? (asRecord(inputs.news)?.data as unknown[])
      : [];

  for (const item of rawNewsList.slice(0, 4)) {
    const rec = asRecord(item);
    if (!rec) continue;
    const title = asNonEmptyString(rec.title);
    const url = asNonEmptyString(rec.url);
    const sourceName = asNonEmptyString(rec.source_name) ?? 'CoinGecko News';
    const postedAt = asNonEmptyString(rec.posted_at) ?? '';
    if (title && url && isSafeHttpUrl(url)) {
      newsItems.push({ title, url, sourceName, postedAt });
    }
  }

  const rawScore = rules.reduce((acc, r) => acc + r.points, 0);
  const score = Math.max(0, Math.min(100, rawScore));
  const baseVerdict = computeVerdict(score);

  // Verdict floor rule:
  // If the recent price swing signal is at its maximum points, OR top pool liquidity is under $50K,
  // OR the oldest pool is under 7 days old, the verdict can never be below "Elevated risk"
  // even if the numeric score is lower. Keep the numeric score unchanged.
  const floorTriggers: string[] = [];
  const priceSwingRule = rules.find((r) => r.id === 'price_swing');
  if (
    priceSwingRule &&
    priceSwingRule.maxPoints > 0 &&
    priceSwingRule.points >= priceSwingRule.maxPoints
  ) {
    floorTriggers.push(`${priceSwingRule.signal} (${priceSwingRule.rawValue})`);
  }

  const poolLiquidityRule = rules.find((r) => r.id === 'pool_liquidity');
  if (liquidityUsd !== null && liquidityUsd < 50_000 && poolLiquidityRule) {
    floorTriggers.push(`${poolLiquidityRule.signal} (${poolLiquidityRule.rawValue})`);
  }

  const poolAgeRule = rules.find((r) => r.id === 'pool_age');
  if (scoringAgeHours !== null && scoringAgeHours < 24 * 7 && poolAgeRule) {
    floorTriggers.push(`${poolAgeRule.signal} (${poolAgeRule.rawValue})`);
  }

  const verdictFloorApplied = baseVerdict === 'Lower risk' && floorTriggers.length > 0;
  const verdict: RiskVerdict = verdictFloorApplied ? 'Elevated risk' : baseVerdict;
  const verdictFloorReason = verdictFloorApplied
    ? `Verdict raised to Elevated risk because: ${floorTriggers.join(', ')}.`
    : null;

  const concentrationFlag = computeConcentrationFlag(inputs.topHolders);

  return {
    token: {
      address: inputs.address,
      name,
      symbol,
      coingeckoCoinId,
      imageUrl,
      priceUsd,
      liquidityUsd,
      volume24hUsd,
      priceChange24hPct,
      poolAddress,
      poolName,
      poolAgeDays: oldestPoolAgeDays ?? poolAgeDays,
      oldestPoolAgeDays,
      holdersCount,
      top10ConcentrationPct,
      gtScore,
      gtVerified,
      isEstablishedAsset,
      socialsCount,
      websites,
      twitterHandle,
      telegramHandle,
      discordUrl,
    },
    verdict,
    verdictFloorReason,
    score,
    confidence,
    availableCoreSignals,
    totalCoreSignals,
    concentrationFlag,
    rules,
    traders,
    news: newsItems,
    analyzedAt: now.toISOString(),
    cacheHits: inputs.cacheHits ?? 0,
    endpointsQueried: inputs.endpointsQueried ?? [],
  };
}

export function formatVerdictRaisedOneLine(
  verdictFloorReason: string | null | undefined,
): string | null {
  if (!verdictFloorReason || !verdictFloorReason.trim()) return null;
  const cleaned = verdictFloorReason.trim().replace(/\.$/, '');
  const lower = cleaned.toLowerCase();
  const becauseColonIdx = lower.indexOf('because:');
  const becauseWordIdx = lower.indexOf('because ');
  const triggersRaw =
    becauseColonIdx >= 0
      ? cleaned.slice(becauseColonIdx + 'because:'.length).trim()
      : becauseWordIdx >= 0
        ? cleaned.slice(becauseWordIdx + 'because '.length).trim()
        : cleaned;

  // Extract the first primary trigger before any subsequent trigger separated by ", Top pool" or ", Oldest pool"
  let primary = triggersRaw
    .split(/,\s*(?=Top pool liquidity|Oldest pool age|Recent price swing)/i)[0]
    ?.trim() || triggersRaw;

  // If the primary trigger is Recent price swing with long timestamped candle details inside parentheses,
  // keep the signal name and leading percentage headline so it fits cleanly on one line while the
  // "Details" toggle reveals the full timestamped reason text.
  const priceSwingMatch = primary.match(
    /^(Recent price swing)\s*\(([+-]?\d+(?:\.\d+)?%\s+[^:)]+)/i,
  );
  if (priceSwingMatch) {
    primary = `${priceSwingMatch[1]} (${priceSwingMatch[2].trim()})`;
  }

  return `Verdict raised because: ${primary}`;
}

