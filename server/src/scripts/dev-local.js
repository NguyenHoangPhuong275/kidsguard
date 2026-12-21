import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { createGoogleOAuthClient } from '../auth/google.js';
import { loadConfig, parseEnvFile } from '../config.js';
import { createDbPool } from '../db.js';
import { buildApp } from '../index.js';
import { createPkceChallenge } from '../lib/crypto.js';
import { runMigrations } from './migrate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const ROOT_ENV_PATH = path.join(REPO_ROOT, '.env');
const CLIENT_DIR = path.join(REPO_ROOT, 'client');
const DEFAULT_DATA_ROOT = path.join(REPO_ROOT, '.local-pgdata');
const DB_NAME = 'kidsguard';
const DB_USER = 'kidsguard';
const DEFAULT_PG_PORT = 5433;
const DEFAULT_DEV_EMAIL = 'phuhuynh.local@example.com';
const DEFAULT_DEV_NAME = 'Nguyễn Minh Quân';
const PG_STOP_TIMEOUT_MS = 5_000;
const OIDC_CODE_TTL_MS = 60_000;
const MAX_TOKEN_BODY_BYTES = 16 * 1024;

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolve(true));
    });
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : null;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function resolvePgPort(rawPreferred) {
  const preferred = rawPreferred ? Number.parseInt(String(rawPreferred), 10) : DEFAULT_PG_PORT;
  if (Number.isInteger(preferred) && preferred >= 1 && preferred <= 65535) {
    if (await isPortFree(preferred)) return preferred;
  }
  return getFreePort();
}

function readOrCreateSecret(filePath, byteLength) {
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, 'utf8').trim();
    if (existing.length >= byteLength * 2) return existing;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const secret = crypto.randomBytes(byteLength).toString('hex');
  fs.writeFileSync(filePath, `${secret}\n`, { encoding: 'utf8', mode: 0o600 });
  return secret;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function clearStalePostmasterPid(pgDataDir) {
  const pidPath = path.join(pgDataDir, 'postmaster.pid');
  if (!fs.existsSync(pidPath)) return;
  const firstLine = fs.readFileSync(pidPath, 'utf8').split(/\r?\n/)[0]?.trim();
  const pid = Number.parseInt(firstLine || '', 10);
  if (isPidAlive(pid)) {
    throw new Error(
      `Local PostgreSQL cluster at ${pgDataDir} is already running (PID ${pid}). Stop it before starting again.`
    );
  }
  fs.unlinkSync(pidPath);
}

async function ensureDatabaseExists(pg, dbName) {
  const client = pg.getPgClient('postgres', '127.0.0.1');
  await client.connect();
  try {
    const { rows } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (rows.length === 0) {
      await client.query(`CREATE DATABASE ${client.escapeIdentifier(dbName)}`);
    }
  } finally {
    await client.end();
  }
}

function hasProcessExited(proc) {
  return !proc || proc.exitCode !== null || proc.signalCode !== null;
}

async function stopPostgresCleanly(pg, pgDataDir) {
  const proc = pg?.process;
  if (!proc) return;
  if (hasProcessExited(proc)) {
    pg.process = undefined;
    return;
  }

  const pgCtlName = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
  const pgCtlPath = proc.spawnfile ? path.join(path.dirname(proc.spawnfile), pgCtlName) : null;

  if (pgCtlPath && fs.existsSync(pgCtlPath)) {
    const exited = new Promise((resolve) => {
      if (hasProcessExited(proc)) {
        resolve(true);
        return;
      }
      proc.once('exit', () => resolve(true));
    });

    const ctl = spawn(pgCtlPath, ['stop', '-D', pgDataDir, '-m', 'fast', '-w', '-t', '5'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    const ctlFailed = new Promise((resolve) => {
      ctl.once('error', () => resolve(false));
      ctl.once('exit', (code) => {
        if (code !== 0) resolve(false);
      });
    });
    ctl.unref();

    let timeoutId;
    const didExit = await Promise.race([
      exited,
      ctlFailed,
      new Promise((resolve) => {
        timeoutId = setTimeout(() => resolve(false), PG_STOP_TIMEOUT_MS);
        timeoutId.unref?.();
      }),
    ]);
    clearTimeout(timeoutId);

    if (didExit || hasProcessExited(proc)) {
      pg.process = undefined;
      return;
    }
  }

  // Re-check right before pg.stop(): embedded-postgres waits on process 'exit' and hangs if already exited
  if (hasProcessExited(pg.process)) {
    pg.process = undefined;
    return;
  }

  let fallbackTimer;
  try {
    await Promise.race([
      pg.stop(),
      new Promise((resolve) => {
        fallbackTimer = setTimeout(resolve, PG_STOP_TIMEOUT_MS);
        fallbackTimer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(fallbackTimer);
    if (hasProcessExited(pg.process)) {
      pg.process = undefined;
    }
  }
}

function writeJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, { 'content-type': 'application/json', ...extraHeaders });
  res.end(JSON.stringify(payload));
}

function pruneExpiredCodes(issuedCodes, nowMs = Date.now()) {
  for (const [code, entry] of issuedCodes) {
    if (entry.expiresAt <= nowMs) {
      issuedCodes.delete(code);
    }
  }
}

function readRequestBodyWithLimit(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        fail(err);
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', fail);
  });
}

function signLocalIdToken({ clientId, email, name, nonce, privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const headerSeg = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: 'local-dev-kid-1', typ: 'JWT' })
  ).toString('base64url');
  const payloadSeg = Buffer.from(
    JSON.stringify({
      iss: 'https://accounts.google.com',
      aud: clientId,
      sub: 'local-dev-parent-sub-01',
      email,
      email_verified: true,
      name,
      nonce,
      iat: now - 5,
      exp: now + 600,
    })
  ).toString('base64url');

  const signingInput = `${headerSeg}.${payloadSeg}`;
  const sigSeg = crypto
    .sign('RSA-SHA256', Buffer.from(signingInput, 'ascii'), privateKey)
    .toString('base64url');
  return `${signingInput}.${sigSeg}`;
}

function handleOidcAuthRequest(url, res, issuedCodes) {
  const redirectUri = url.searchParams.get('redirect_uri');
  const state = url.searchParams.get('state');
  const nonce = url.searchParams.get('nonce');
  const codeChallenge = url.searchParams.get('code_challenge');
  if (!redirectUri || !state || !nonce || !codeChallenge) {
    writeJson(res, 400, { error: 'invalid_request' });
    return;
  }

  let cb;
  try {
    cb = new URL(redirectUri);
  } catch {
    writeJson(res, 400, { error: 'invalid_request' });
    return;
  }
  if (cb.protocol !== 'http:' && cb.protocol !== 'https:') {
    writeJson(res, 400, { error: 'invalid_request' });
    return;
  }

  const nowMs = Date.now();
  pruneExpiredCodes(issuedCodes, nowMs);

  const code = crypto.randomBytes(16).toString('base64url');
  issuedCodes.set(code, { nonce, codeChallenge, expiresAt: nowMs + OIDC_CODE_TTL_MS });
  cb.searchParams.set('code', code);
  cb.searchParams.set('state', state);
  res.writeHead(302, { Location: cb.toString() });
  res.end();
}

async function handleOidcTokenRequest(req, res, { clientId, email, name, privateKey, issuedCodes }) {
  let rawBody;
  try {
    rawBody = await readRequestBodyWithLimit(req, MAX_TOKEN_BODY_BYTES);
  } catch (err) {
    if (err?.code === 'PAYLOAD_TOO_LARGE') {
      writeJson(res, 413, { error: 'payload_too_large' }, { connection: 'close' });
      res.once('finish', () => req.destroy());
      return;
    }
    writeJson(res, 400, { error: 'invalid_request' });
    return;
  }

  const nowMs = Date.now();
  pruneExpiredCodes(issuedCodes, nowMs);

  const body = new URLSearchParams(rawBody);
  const code = body.get('code');
  const verifier = body.get('code_verifier') || '';
  const entry = code ? issuedCodes.get(code) : null;
  if (code) issuedCodes.delete(code);

  const expectedChallenge = createPkceChallenge(verifier);
  if (!entry || entry.expiresAt <= nowMs || entry.codeChallenge !== expectedChallenge) {
    writeJson(res, 400, { error: 'invalid_grant' });
    return;
  }

  const idToken = signLocalIdToken({ clientId, email, name, nonce: entry.nonce, privateKey });
  writeJson(res, 200, { id_token: idToken });
}

function startLocalOidcEmulator({ clientId, email, name }) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: 'local-dev-kid-1',
    alg: 'RS256',
    use: 'sig',
  };
  const issuedCodes = new Map();

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let url;
      try {
        url = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        writeJson(res, 400, { error: 'invalid_request' });
        return;
      }

      if (url.pathname === '/auth' && req.method === 'GET') {
        try {
          handleOidcAuthRequest(url, res, issuedCodes);
        } catch {
          if (!res.headersSent) writeJson(res, 500, { error: 'server_error' });
          else res.end();
        }
        return;
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        handleOidcTokenRequest(req, res, {
          clientId,
          email,
          name,
          privateKey,
          issuedCodes,
        }).catch(() => {
          if (!res.headersSent) writeJson(res, 500, { error: 'server_error' });
          else res.end();
        });
        return;
      }

      if (url.pathname === '/jwks' && req.method === 'GET') {
        writeJson(res, 200, { keys: [jwk] }, { 'cache-control': 'public, max-age=300' });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function spawnViteClient(clientDir) {
  const viteBin = path.join(clientDir, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    throw new Error('Client dependencies are not installed. Run: cd client && npm install');
  }
  return spawn(process.execPath, [viteBin], {
    cwd: clientDir,
    stdio: 'inherit',
    env: process.env,
  });
}

async function resolveLocalClusterConfig(mergedEnv) {
  const dataRoot = path.resolve(mergedEnv.LOCAL_PG_DATA_DIR || DEFAULT_DATA_ROOT);
  const pgDataDir = path.join(dataRoot, 'pg16');
  const isInitialised = fs.existsSync(path.join(pgDataDir, 'PG_VERSION'));

  fs.mkdirSync(dataRoot, { recursive: true });
  const pgPasswordPath = path.join(dataRoot, '.local-pg-password');
  if (isInitialised && !(mergedEnv.LOCAL_PG_PASSWORD || '').trim() && !fs.existsSync(pgPasswordPath)) {
    throw new Error(
      `Existing cluster found at ${pgDataDir} but ${pgPasswordPath} is missing. Set LOCAL_PG_PASSWORD or delete ${dataRoot} to re-initialize.`
    );
  }
  const pgPassword =
    (mergedEnv.LOCAL_PG_PASSWORD || '').trim() || readOrCreateSecret(pgPasswordPath, 16);

  const csrfSecret =
    Buffer.byteLength((mergedEnv.CSRF_SECRET || '').trim(), 'utf8') >= 32
      ? mergedEnv.CSRF_SECRET.trim()
      : readOrCreateSecret(path.join(dataRoot, '.local-csrf-secret'), 32);

  const pgPort = await resolvePgPort(mergedEnv.LOCAL_PG_PORT);
  if (isInitialised) {
    clearStalePostmasterPid(pgDataDir);
  }

  return { pgDataDir, isInitialised, pgPassword, csrfSecret, pgPort };
}

async function startEmbeddedDatabase({ pgDataDir, isInitialised, pgPassword, pgPort }, resources) {
  const pg = new EmbeddedPostgres({
    databaseDir: pgDataDir,
    user: DB_USER,
    password: pgPassword,
    port: pgPort,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--no-locale'],
    postgresFlags: ['-h', '127.0.0.1'],
    createPostgresUser: false,
    autoRehydrateSymlinks: true,
    onLog: () => {},
    onError: (err) => console.error('[local-pg]', err),
  });

  if (resources) resources.pg = pg;
  if (!isInitialised) {
    console.log(`[local-dev] Initializing embedded PostgreSQL 16 in ${pgDataDir}...`);
    await pg.initialise();
  }
  await pg.start();
  return pg;
}

async function configureLocalOAuth(mergedEnv) {
  let googleClientId = (mergedEnv.GOOGLE_CLIENT_ID || '').trim();
  let googleClientSecret = (mergedEnv.GOOGLE_CLIENT_SECRET || '').trim();
  let oidcEmulator = null;

  if (!googleClientId || !googleClientSecret) {
    googleClientId = 'kidsguard-local-dev-client';
    googleClientSecret = 'kidsguard-local-dev-secret';
    oidcEmulator = await startLocalOidcEmulator({
      clientId: googleClientId,
      email: (mergedEnv.LOCAL_DEV_EMAIL || DEFAULT_DEV_EMAIL).trim(),
      name: (mergedEnv.LOCAL_DEV_NAME || DEFAULT_DEV_NAME).trim(),
    });
  }

  return { googleClientId, googleClientSecret, oidcEmulator };
}

async function stopChildProcess(proc, timeoutMs = 3_000) {
  if (hasProcessExited(proc)) return;
  const exited = new Promise((resolve) => {
    if (hasProcessExited(proc)) {
      resolve();
      return;
    }
    proc.once('exit', resolve);
    proc.once('error', resolve);
  });
  try {
    proc.kill('SIGTERM');
  } catch {
    return;
  }
  let timer;
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(true), timeoutMs);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
  if (timedOut && !hasProcessExited(proc)) {
    try {
      if (process.platform === 'win32' && proc.pid) {
        const killer = spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.once('error', () => {});
        killer.unref();
      } else {
        proc.kill('SIGKILL');
      }
    } catch {}
    await Promise.race([
      exited,
      new Promise((resolve) => {
        const killTimer = setTimeout(resolve, 1_000);
        killTimer.unref?.();
      }),
    ]);
  }
}

async function cleanupResources({ viteProc, app, oidcEmulator, pg, pgDataDir }) {
  await stopChildProcess(viteProc);
  if (app) {
    try {
      await app.close();
    } catch {}
  }
  if (oidcEmulator) {
    oidcEmulator.server.closeAllConnections?.();
    await new Promise((resolve) => oidcEmulator.server.close(() => resolve()));
  }
  if (pg) {
    try {
      await stopPostgresCleanly(pg, pgDataDir);
    } catch {}
  }
}

async function main() {
  const withClient = process.argv.includes('--with-client');
  const mergedEnv = { ...parseEnvFile(ROOT_ENV_PATH), ...process.env };

  if ((mergedEnv.NODE_ENV || 'development').trim() === 'production') {
    throw new Error('dev-local.js is strictly for local development and cannot run in production');
  }

  const cluster = await resolveLocalClusterConfig(mergedEnv);
  const resources = {
    viteProc: null,
    app: null,
    oidcEmulator: null,
    pg: null,
    pgDataDir: cluster.pgDataDir,
  };

  let shuttingDown = false;
  let shutdownPromise = null;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return shutdownPromise;
    shuttingDown = true;
    process.exitCode = exitCode;
    const failsafe = setTimeout(() => process.exit(exitCode || 1), 10_000);
    failsafe.unref?.();
    shutdownPromise = (async () => {
      try {
        await cleanupResources(resources);
      } finally {
        clearTimeout(failsafe);
      }
    })();
    return shutdownPromise;
  };

  const onSignal = () => {
    void shutdown(0);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  if (process.platform === 'win32') {
    process.on('SIGBREAK', onSignal);
  }

  try {
    const pg = await startEmbeddedDatabase(cluster, resources);
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    await ensureDatabaseExists(pg, DB_NAME);
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    const databaseUrl = `postgres://${DB_USER}:${encodeURIComponent(cluster.pgPassword)}@127.0.0.1:${cluster.pgPort}/${DB_NAME}`;
    const migrationPool = createDbPool(databaseUrl, { statementTimeout: 0, queryTimeout: 0 });
    try {
      const applied = await runMigrations(migrationPool);
      if (applied.length > 0) {
        console.log(`[local-dev] Applied migrations: ${applied.join(', ')}`);
      }
    } finally {
      await migrationPool.end();
    }
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    const oauth = await configureLocalOAuth(mergedEnv);
    resources.oidcEmulator = oauth.oidcEmulator;
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    const appOrigin = (mergedEnv.APP_ORIGIN || 'http://localhost:5173').trim();
    const listenHost = (mergedEnv.LOCAL_DEV_HOST || mergedEnv.HOST || '127.0.0.1').trim() || '127.0.0.1';
    const rawConnectorKey = (mergedEnv.CONNECTOR_ENCRYPTION_KEY || '').trim();
    const configEnv = {
      ...mergedEnv,
      NODE_ENV: 'development',
      PORT: String(mergedEnv.PORT || '3000'),
      APP_ORIGIN: appOrigin,
      TRUST_PROXY: 'false',
      DATABASE_URL: databaseUrl,
      GOOGLE_CLIENT_ID: oauth.googleClientId,
      GOOGLE_CLIENT_SECRET: oauth.googleClientSecret,
      GOOGLE_REDIRECT_URI: (
        mergedEnv.GOOGLE_REDIRECT_URI || `${appOrigin}/api/auth/google/callback`
      ).trim(),
      CSRF_SECRET: cluster.csrfSecret,
      CONNECTOR_ENCRYPTION_KEY: rawConnectorKey || cluster.csrfSecret,
      ALLOW_PRIVATE_CONNECTORS: mergedEnv.ALLOW_PRIVATE_CONNECTORS ?? 'false',
      DEMO_MODE: mergedEnv.DEMO_MODE ?? 'true',
    };
    const config = loadConfig(configEnv, { loadDotEnv: false });

    const googleOAuth = resources.oidcEmulator
      ? createGoogleOAuthClient(config, {
          authEndpoint: `${resources.oidcEmulator.baseUrl}/auth`,
          tokenEndpoint: `${resources.oidcEmulator.baseUrl}/token`,
          jwksEndpoint: `${resources.oidcEmulator.baseUrl}/jwks`,
        })
      : createGoogleOAuthClient(config);

    resources.app = await buildApp({ config, googleOAuth, enableScheduler: true });
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    await resources.app.listen({ port: config.port, host: listenHost });
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    console.log(
      `[local-dev] Embedded PostgreSQL 16 ready at 127.0.0.1:${cluster.pgPort}/${DB_NAME} (data: ${cluster.pgDataDir})`
    );
    console.log(`[local-dev] Fastify API listening at http://${listenHost}:${config.port}`);
    if (config.allowPrivateConnectors) {
      console.log('[local-dev] Connectors: ALLOW_PRIVATE_CONNECTORS=true (LAN self-hosted targets enabled)');
    }
    if (resources.oidcEmulator) {
      console.log(
        `[local-dev] OAuth mode: local loopback RS256 OIDC emulator (${resources.oidcEmulator.baseUrl}) — set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env to use real Google OAuth`
      );
    } else {
      console.log('[local-dev] OAuth mode: real Google OAuth 2.0');
    }

    if (withClient) {
      resources.viteProc = spawnViteClient(CLIENT_DIR);
      resources.viteProc.once('error', (err) => {
        console.error('[local-dev] Frontend process error:', err.message);
        if (!shuttingDown) {
          void shutdown(1);
        }
      });
      resources.viteProc.once('exit', (code) => {
        if (!shuttingDown) {
          void shutdown(code ?? 0);
        }
      });
      console.log(`[local-dev] Frontend starting at ${appOrigin}`);
    } else {
      console.log('[local-dev] Start frontend in another terminal: cd client && npm run dev');
    }
  } catch (err) {
    await cleanupResources(resources);
    throw err;
  }
}

main().catch((err) => {
  console.error('[local-dev] Startup failed:', err.message);
  process.exitCode = 1;
});
