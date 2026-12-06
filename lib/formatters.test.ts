import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

test('production build and Cloud Run deployment config has NODE_ENV=production scripts, tsx and typescript in dependencies, GET /healthz, and graceful SIGTERM handling', () => {
  const rootDir = process.cwd();
  const pkgJson = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'),
  ) as {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
  };

  assert.equal(pkgJson.scripts?.build, 'NODE_ENV=production next build');
  assert.equal(pkgJson.scripts?.start, 'NODE_ENV=production tsx server.ts');
  assert.ok(pkgJson.dependencies?.tsx, 'tsx must be in dependencies');
  assert.ok(pkgJson.dependencies?.typescript, 'typescript must be in dependencies for next.config.ts at runtime');
  assert.ok(pkgJson.dependencies?.tailwindcss, 'tailwindcss must be in dependencies');

  const notFoundContent = fs.readFileSync(
    path.join(rootDir, 'app', 'not-found.tsx'),
    'utf8',
  );
  assert.ok(notFoundContent.includes('Page not found'));
  assert.ok(notFoundContent.includes('href="/"'));

  const globalErrorContent = fs.readFileSync(
    path.join(rootDir, 'app', 'global-error.tsx'),
    'utf8',
  );
  assert.ok(globalErrorContent.includes("'use client'"));

  const healthzRouteContent = fs.readFileSync(
    path.join(rootDir, 'app', 'healthz', 'route.ts'),
    'utf8',
  );
  assert.ok(healthzRouteContent.includes("new NextResponse('ok'"));

  const serverContent = fs.readFileSync(
    path.join(rootDir, 'server.ts'),
    'utf8',
  );
  assert.ok(serverContent.includes("process.env.NEXT_PHASE === 'phase-production-build'"));
  assert.ok(serverContent.includes("process.env.NODE_ENV !== 'production'"));
  assert.ok(serverContent.includes("const hostname = '0.0.0.0'"));
  assert.ok(serverContent.includes("app.get('/healthz'"));
  assert.ok(serverContent.includes("process.on('SIGTERM'"));
});
