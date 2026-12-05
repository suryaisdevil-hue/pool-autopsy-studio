import test from 'node:test';
import assert from 'node:assert/strict';
import { formatApiResponse } from './formatters';

test('formatApiResponse formats CoinGecko ping payload into readable fields', () => {
  const formatted = formatApiResponse('ping', { gecko_says: '(V3) To the Moon!' });
  assert.match(formatted.headline, /valid and responding/i);
  assert.deepEqual(formatted.fields, [{ label: 'Server reply', value: '(V3) To the Moon!' }]);
  assert.match(formatted.prettyJson, /gecko_says/);
});

test('formatApiResponse extracts real Solana token metadata without inventing missing fields', () => {
  const formatted = formatApiResponse('sol-info', {
    data: {
      id: 'solana_So11111111111111111111111111111111111111112',
      type: 'token',
      attributes: {
        address: 'So11111111111111111111111111111111111111112',
        name: 'Wrapped SOL',
        symbol: 'SOL',
        decimals: 9,
        coingecko_coin_id: 'wrapped-solana',
        gt_score: 89.6103896103896,
        holders: { count: 4349381 },
      },
    },
  });

  assert.match(formatted.headline, /Solana token metadata received/i);
  assert.equal(formatted.fields.length, 7);
  assert.equal(formatted.fields[0].value, 'Wrapped SOL');
  assert.equal(formatted.fields[1].value, 'SOL');
  assert.equal(formatted.fields[3].value, '9');
  assert.equal(formatted.fields[5].value, '4,349,381');
  assert.equal(formatted.fields[6].value, '89.61 / 100');
});

test('formatApiResponse handles arbitrary fallback JSON safely', () => {
  const formatted = formatApiResponse('sol-info', { ok: true, status: 'alive' });
  assert.equal(formatted.fields.length, 2);
  assert.match(formatted.prettyJson, /"alive"/);
});
