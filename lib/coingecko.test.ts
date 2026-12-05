import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCoinGeckoCache,
  COINGECKO_PING_URL,
  COINGECKO_SOL_INFO_URL,
  fetchCoinGeckoEndpoint,
  isValidSolanaAddress,
  readCoinGeckoApiKey,
  redactSecret,
} from './coingecko';

test('isValidSolanaAddress validates Base58 Solana addresses strictly', () => {
  assert.equal(isValidSolanaAddress('So11111111111111111111111111111111111111112'), true);
  assert.equal(isValidSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), true);
  assert.equal(isValidSolanaAddress(''), false);
  assert.equal(isValidSolanaAddress('not-a-valid-address'), false);
  assert.equal(isValidSolanaAddress('../etc/passwd'), false);
  assert.equal(isValidSolanaAddress('0x0000000000000000000000000000000000000000'), false);
});

test('readCoinGeckoApiKey returns trimmed key or null when empty', () => {
  assert.equal(readCoinGeckoApiKey({}), null);
  assert.equal(readCoinGeckoApiKey({ COINGECKO_API_KEY: '   ' }), null);
  assert.equal(readCoinGeckoApiKey({ COINGECKO_API_KEY: '  CG-test-key-123  ' }), 'CG-test-key-123');
});

test('fetchCoinGeckoEndpoint returns 503 and never calls fetch when key is missing', async () => {
  let called = false;
  const mockFetch = (async () => {
    called = true;
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;

  const result = await fetchCoinGeckoEndpoint(COINGECKO_PING_URL, null, mockFetch);
  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.match(result.error, /COINGECKO_API_KEY/);
});

test('fetchCoinGeckoEndpoint calls /ping with x-cg-pro-api-key header and returns JSON', async () => {
  let capturedUrl = '';
  let capturedHeader = '';

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    const headers = init?.headers as Record<string, string>;
    capturedHeader = headers['x-cg-pro-api-key'];
    return new Response(JSON.stringify({ gecko_says: '(V3) To the Moon!' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const result = await fetchCoinGeckoEndpoint(COINGECKO_PING_URL, 'CG-secret-key', mockFetch);
  assert.equal(capturedUrl, COINGECKO_PING_URL);
  assert.equal(capturedHeader, 'CG-secret-key');
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.data, { gecko_says: '(V3) To the Moon!' });
  }
});

test('fetchCoinGeckoEndpoint retries once on HTTP 429 and succeeds on second attempt', async () => {
  let calls = 0;
  let sleptMs = 0;

  const mockFetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: 'Rate limit' }), {
        status: 429,
        headers: { 'retry-after': '1' },
      });
    }
    return new Response(JSON.stringify({ gecko_says: 'ok after retry' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const result = await fetchCoinGeckoEndpoint(COINGECKO_PING_URL, 'CG-secret-key', {
    fetchImpl: mockFetch,
    retryOn429: true,
    useCache: false,
    sleepImpl: async (ms) => {
      sleptMs = ms;
    },
  });

  assert.equal(calls, 2);
  assert.equal(sleptMs, 1000);
  assert.equal(result.ok, true);
});

test('fetchCoinGeckoEndpoint caches responses for 60 seconds when useCache is enabled', async () => {
  clearCoinGeckoCache();
  let calls = 0;
  let currentTime = 100_000;

  const mockFetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ count: calls }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const first = await fetchCoinGeckoEndpoint('https://pro-api.coingecko.com/api/v3/test-cache', 'CG-key', {
    fetchImpl: mockFetch,
    useCache: true,
    cacheTtlMs: 60_000,
    nowImpl: () => currentTime,
  });
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.equal(calls, 1);

  currentTime += 30_000;
  const second = await fetchCoinGeckoEndpoint('https://pro-api.coingecko.com/api/v3/test-cache', 'CG-key', {
    fetchImpl: mockFetch,
    useCache: true,
    cacheTtlMs: 60_000,
    nowImpl: () => currentTime,
  });
  assert.equal(second.ok, true);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  currentTime += 31_000;
  const third = await fetchCoinGeckoEndpoint('https://pro-api.coingecko.com/api/v3/test-cache', 'CG-key', {
    fetchImpl: mockFetch,
    useCache: true,
    cacheTtlMs: 60_000,
    nowImpl: () => currentTime,
  });
  assert.equal(third.ok, true);
  assert.equal(third.cached, false);
  assert.equal(calls, 2);
  clearCoinGeckoCache();
});

test('fetchCoinGeckoEndpoint redacts leaked key in upstream errors', async () => {
  const secret = 'CG-super-secret-value';
  const mockFetch = (async (input: string | URL | Request) => {
    assert.equal(String(input), COINGECKO_SOL_INFO_URL);
    return new Response(
      JSON.stringify({
        status: {
          error_code: 401,
          error_message: `Invalid key ${secret}`,
        },
      }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const result = await fetchCoinGeckoEndpoint(COINGECKO_SOL_INFO_URL, secret, mockFetch);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 401);
    assert.equal(result.error.includes(secret), false);
    assert.match(result.error, /\[REDACTED\]/);
    assert.equal(JSON.stringify(result.details).includes(secret), false);
  }
});

test('redactSecret leaves normal text intact and scrubs matching secret', () => {
  assert.equal(redactSecret('Error with CG-abc12345', 'CG-abc12345'), 'Error with [REDACTED]');
  assert.equal(redactSecret('Normal message', null), 'Normal message');
});
