export type EndpointKind = 'ping' | 'sol-info';

export interface SummaryField {
  label: string;
  value: string;
  mono?: boolean;
}

export interface FormattedApiResponse {
  headline: string;
  fields: SummaryField[];
  prettyJson: string;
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

function formatScalar(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  return null;
}

export function formatApiResponse(
  endpoint: EndpointKind,
  payload: unknown,
): FormattedApiResponse {
  const prettyJson = JSON.stringify(payload, null, 2) ?? String(payload);
  const root = asRecord(payload);
  const fields: SummaryField[] = [];

  if (endpoint === 'ping') {
    const geckoSays = root ? asNonEmptyString(root.gecko_says) : null;
    if (geckoSays) {
      fields.push({ label: 'Server reply', value: geckoSays });
    } else if (root) {
      for (const [key, val] of Object.entries(root).slice(0, 6)) {
        const formatted = formatScalar(val);
        if (formatted) {
          fields.push({ label: key, value: formatted });
        }
      }
    }

    return {
      headline: geckoSays
        ? 'CoinGecko Pro API key is valid and responding.'
        : 'CoinGecko Pro API responded successfully.',
      fields,
      prettyJson,
    };
  }

  const dataNode = root ? asRecord(root.data) : null;
  const attrs = dataNode ? asRecord(dataNode.attributes) : null;

  if (attrs) {
    const name = asNonEmptyString(attrs.name);
    const symbol = asNonEmptyString(attrs.symbol);
    const address = asNonEmptyString(attrs.address);
    const decimals = formatScalar(attrs.decimals);
    const coinId = asNonEmptyString(attrs.coingecko_coin_id);
    const gtScore =
      typeof attrs.gt_score === 'number' && Number.isFinite(attrs.gt_score)
        ? `${attrs.gt_score.toFixed(2)} / 100`
        : formatScalar(attrs.gt_score);
    const holdersObj = asRecord(attrs.holders);
    const holdersCount =
      holdersObj && typeof holdersObj.count === 'number' && Number.isFinite(holdersObj.count)
        ? holdersObj.count.toLocaleString('en-US')
        : null;

    if (name) fields.push({ label: 'Token name', value: name });
    if (symbol) fields.push({ label: 'Symbol', value: symbol, mono: true });
    if (address) fields.push({ label: 'Solana address', value: address, mono: true });
    if (decimals) fields.push({ label: 'Decimals', value: decimals, mono: true });
    if (coinId) fields.push({ label: 'CoinGecko ID', value: coinId, mono: true });
    if (holdersCount) fields.push({ label: 'Holders', value: holdersCount, mono: true });
    if (gtScore) fields.push({ label: 'GeckoTerminal score', value: gtScore, mono: true });

    const websites = Array.isArray(attrs.websites)
      ? attrs.websites.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
      : [];
    if (websites.length > 0) {
      fields.push({ label: 'Website', value: websites[0], mono: true });
    }

    const description = asNonEmptyString(attrs.description);
    if (description) {
      const compact = description.replace(/\s+/g, ' ');
      fields.push({
        label: 'Description',
        value: compact.length > 260 ? `${compact.slice(0, 257)}...` : compact,
      });
    }
  } else if (root) {
    for (const [key, val] of Object.entries(root).slice(0, 6)) {
      const formatted = formatScalar(val);
      if (formatted) {
        fields.push({ label: key, value: formatted });
      }
    }
  }

  return {
    headline:
      fields.length > 0
        ? 'Solana token metadata received from CoinGecko Pro.'
        : 'Solana endpoint responded successfully.',
    fields,
    prettyJson,
  };
}

export function formatTimestamp(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
