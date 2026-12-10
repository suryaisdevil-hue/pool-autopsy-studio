import 'dotenv/config';
import express from 'express';
import next from 'next';
import path from 'node:path';
import { fileURLToPath, parse } from 'node:url';
import { analyzeSolanaToken } from './lib/analyze.ts';
import { fetchPoolHistory, fetchTokenOverview } from './lib/autopsy.ts';
import {
  COINGECKO_PING_URL,
  COINGECKO_SOL_INFO_URL,
  fetchCoinGeckoEndpoint,
  readCoinGeckoApiKey,
} from './lib/coingecko.ts';
import { fetchDiscoverPools } from './lib/discover.ts';
import { fetchTokenAutopsy } from './lib/forensicAutopsy.ts';
import { fetchTokenHolders, fetchTokenHoldersChart } from './lib/holders.ts';
import { fetchTokenMigrationMap } from './lib/migration.ts';

const __filename = fileURLToPath(import.meta.url);

export function createApiRouter() {
  const router = express.Router();

  router.use(express.json({ limit: '16kb' }));
  router.use((_req, res, nextMiddleware) => {
    res.setHeader('Cache-Control', 'no-store');
    nextMiddleware();
  });

  router.get('/ping', async (_req, res) => {
    const apiKey = readCoinGeckoApiKey(process.env);
    const result = await fetchCoinGeckoEndpoint(COINGECKO_PING_URL, apiKey);

    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.upstreamStatus ? { upstreamStatus: result.upstreamStatus } : {}),
        ...(result.details !== undefined ? { details: result.details } : {}),
      });
      return;
    }

    res.status(200).json(result.data);
  });

  router.get('/sol-info', async (_req, res) => {
    const apiKey = readCoinGeckoApiKey(process.env);
    const result = await fetchCoinGeckoEndpoint(COINGECKO_SOL_INFO_URL, apiKey);

    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.upstreamStatus ? { upstreamStatus: result.upstreamStatus } : {}),
        ...(result.details !== undefined ? { details: result.details } : {}),
      });
      return;
    }

    res.status(200).json(result.data);
  });

  router.get('/discover', async (_req, res) => {
    const outcome = await fetchDiscoverPools();

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.get('/token/:address/overview', async (req, res) => {
    const outcome = await fetchTokenOverview(req.params.address);

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.get('/token/:address/migration', async (req, res) => {
    const outcome = await fetchTokenMigrationMap(req.params.address);

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.get('/token/:address/holders', async (req, res) => {
    const outcome = await fetchTokenHolders(req.params.address);

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.get('/token/:address/holders-chart', async (req, res) => {
    const days = typeof req.query.days === 'string' ? req.query.days : '30';
    const outcome = await fetchTokenHoldersChart(req.params.address, days);

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.get('/token/:address/autopsy', async (req, res) => {
    const poolAddress =
      typeof req.query.pool === 'string' ? req.query.pool : undefined;
    const skipGemini = req.query.skipGemini === '1';
    const outcome = await fetchTokenAutopsy(req.params.address, {
      poolAddress,
      skipGemini,
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.get('/pool/:poolAddress/history', async (req, res) => {
    const timeframe = typeof req.query.timeframe === 'string' ? req.query.timeframe : 'day';
    const tokenAddress = typeof req.query.token === 'string' ? req.query.token : undefined;
    const poolCreatedAt =
      typeof req.query.poolCreatedAt === 'string'
        ? req.query.poolCreatedAt
        : undefined;
    const earliestPoolCreatedAt =
      typeof req.query.earliestPoolCreatedAt === 'string'
        ? req.query.earliestPoolCreatedAt
        : undefined;

    const outcome = await fetchPoolHistory(req.params.poolAddress, timeframe, {
      tokenAddress,
      poolCreatedAt,
      earliestPoolCreatedAt,
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json(outcome.data);
  });

  router.post('/analyze', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const outcome = await analyzeSolanaToken(body.address, body.language);

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(200).json({
      analysis: outcome.analysis,
      aiExplanation: outcome.aiExplanation,
    });
  });

  return router;
}

async function startServer() {
  const envMap = process.env as Record<string, string | undefined>;
  if (
    envMap.NODE_ENV !== 'development' &&
    envMap.NODE_ENV !== 'production' &&
    envMap.NODE_ENV !== 'test'
  ) {
    envMap.NODE_ENV = 'production';
  }

  const dev = process.env.NODE_ENV !== 'production';
  const hostname = '0.0.0.0';
  const parsedPort = Number.parseInt(process.env.PORT ?? '', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  const nextApp = next({ dev, hostname, port });
  const handle = nextApp.getRequestHandler();
  await nextApp.prepare();

  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).type('text/plain').send('ok');
  });

  app.use('/api', createApiRouter());

  app.all(/.*/, (req, res) => {
    const parsedUrl = parse(req.url ?? '/', true);
    handle(req, res, parsedUrl).catch((err: unknown) => {
      if (!res.headersSent && !res.writableEnded) {
        res.status(500).end('Internal Server Error');
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (
        !msg.includes('aborted') &&
        !msg.includes('ECONNRESET') &&
        !msg.includes('EPIPE') &&
        !msg.includes('PREMATURE_CLOSE')
      ) {
        console.error('Next.js request handler error:', msg);
      }
    });
  });

  const httpServer = app.listen(port, hostname, () => {
    console.log(
      `Pool Autopsy Studio server (${dev ? 'development' : 'production'}) listening on http://${hostname}:${port}`,
    );
  });

  httpServer.on('clientError', (_err, socket) => {
    if (socket.writable && !socket.destroyed) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    }
  });

  let isShuttingDown = false;
  const shutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);
    const forceExitTimer = setTimeout(() => {
      process.exit(0);
    }, 5000);
    forceExitTimer.unref();

    httpServer.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason: unknown) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    if (
      !msg.includes('aborted') &&
      !msg.includes('ECONNRESET') &&
      !msg.includes('EPIPE') &&
      !msg.includes('PREMATURE_CLOSE')
    ) {
      console.error('Unhandled promise rejection:', msg);
    }
  });
  process.on('uncaughtException', (err: Error) => {
    const msg = err?.message ?? String(err);
    if (
      msg.includes('aborted') ||
      msg.includes('ECONNRESET') ||
      msg.includes('EPIPE') ||
      msg.includes('PREMATURE_CLOSE')
    ) {
      return;
    }
    console.error('Uncaught exception:', msg);
  });
}

const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
const isDirectRun =
  !isBuildPhase &&
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  startServer().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Server failed to start';
    console.error(msg);
    process.exit(1);
  });
}
