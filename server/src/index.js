import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { createGoogleOAuthClient } from './auth/google.js';
import { createAuthGuards } from './auth/session.js';
import { loadConfig } from './config.js';
import { createDbPool } from './db.js';
import { startCleanupScheduler } from './jobs/cleanup.js';
import { startOfflineCheckScheduler } from './jobs/offline-check.js';
import { registerErrorHandler } from './lib/errors.js';
import { registerAlertsRoutes } from './routes/alerts.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChildrenRoutes } from './routes/children.js';
import { registerDevicesRoutes } from './routes/devices.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerOverviewRoutes } from './routes/overview.js';
import { registerRulesRoutes } from './routes/rules.js';
import { registerUsageRoutes } from './routes/usage.js';
import { createAgentAuthGuard } from './services/devices.js';

const fastifyRequire = createRequire(import.meta.resolve('fastify'));
const AjvCompiler = fastifyRequire('@fastify/ajv-compiler');
const defaultBuildValidator = AjvCompiler();

const LOGGER_REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
];

export async function buildApp({
  config = loadConfig(),
  db,
  googleOAuth = createGoogleOAuthClient(config),
  enableScheduler = true,
  logger = config.nodeEnv !== 'test',
} = {}) {
  const app = Fastify({
    logger: logger === true ? { redact: LOGGER_REDACT_PATHS } : logger,
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
    connectionTimeout: 10_000,
    requestTimeout: 30_000,
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
    schemaController: {
      compilersFactory: {
        buildValidator(externalSchemas, ajvOptions) {
          const baseCustom = ajvOptions?.customOptions || {};
          const bodyValidator = defaultBuildValidator(externalSchemas, {
            ...ajvOptions,
            customOptions: { ...baseCustom, coerceTypes: false },
          });
          const nonBodyValidator = defaultBuildValidator(externalSchemas, {
            ...ajvOptions,
            customOptions: { ...baseCustom, coerceTypes: true },
          });
          return (routeSchemaDef) =>
            routeSchemaDef.httpPart === 'body'
              ? bodyValidator(routeSchemaDef)
              : nonBodyValidator(routeSchemaDef);
        },
      },
    },
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });

  await app.register(cookie);

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
  });

  const ownsPool = !db;
  const pool =
    db ||
    createDbPool(config.databaseUrl, {
      onError: (err) => app.log.error({ err }, 'Unexpected idle PostgreSQL client error'),
    });

  let stopCleanup = async () => {};
  let stopOfflineCheck = async () => {};
  try {
    // Prevent intermediate proxies or shared browsers from caching sensitive API/auth responses
    app.addHook('onSend', async (request, reply, payload) => {
      if (request.url.startsWith('/api/')) {
        reply.header('Cache-Control', 'no-store');
        reply.header('Pragma', 'no-cache');
      }
      return payload;
    });

    registerErrorHandler(app, { isProduction: config.isProduction });

    const guards = createAuthGuards({ db: pool, config });
    const agentAuthGuard = createAgentAuthGuard({ db: pool });

    registerHealthRoutes(app, { db: pool });
    registerAuthRoutes(app, { db: pool, config, googleOAuth, guards });
    registerOverviewRoutes(app, { db: pool, guards });
    registerChildrenRoutes(app, { db: pool, guards });
    registerDevicesRoutes(app, { db: pool, guards });
    registerUsageRoutes(app, { db: pool, guards, agentAuthGuard });
    registerRulesRoutes(app, { db: pool, guards });
    registerAlertsRoutes(app, { db: pool, guards });
    registerAuditRoutes(app, { db: pool, guards });

    if (enableScheduler) {
      stopCleanup = startCleanupScheduler(pool, app.log, undefined, {
        retentionUsageDays: config.retentionUsageDays,
      });
      stopOfflineCheck = startOfflineCheckScheduler(pool, app.log);
    }

    app.addHook('onClose', async () => {
      await Promise.allSettled([stopCleanup(), stopOfflineCheck()]);
      if (typeof pool.end === 'function') {
        await pool.end();
      }
    });
  } catch (err) {
    await Promise.allSettled([stopCleanup(), stopOfflineCheck()]);
    if (ownsPool && typeof pool.end === 'function') {
      await pool.end().catch(() => {});
    }
    throw err;
  }

  return app;
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  const config = loadConfig();
  const app = await buildApp({ config });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const failsafe = setTimeout(() => process.exit(1), 10_000);
    failsafe.unref?.();
    try {
      await app.close();
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exitCode = 1;
    } finally {
      clearTimeout(failsafe);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
  } catch (err) {
    app.log.error({ err }, 'Failed to start server');
    process.exitCode = 1;
    try {
      await app.close();
    } catch {}
  }
}
