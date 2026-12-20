import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const serverRequire = createRequire(
  new URL('../../../server/package.json', import.meta.url)
);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : null;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * Starts an isolated virtual PostgreSQL 16 server in a temporary directory
 * on an ephemeral localhost port (zero OS services/registry/user pollution).
 * If TEST_DATABASE_URL is already set in env, uses it directly instead.
 */
export async function startVirtualPostgres(dbName = 'kidsguard_test') {
  if (process.env.TEST_DATABASE_URL) {
    return {
      connectionString: process.env.TEST_DATABASE_URL,
      isEmbedded: false,
      async stop() {},
    };
  }

  const { default: EmbeddedPostgres } = await import(
    pathToFileURL(serverRequire.resolve('embedded-postgres')).href
  );

  const port = await getFreePort();
  const databaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidsguard-pg16-'));

  const pg = new EmbeddedPostgres({
    databaseDir,
    user: 'kidsguard',
    password: 'testpassword',
    port,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--no-locale'],
    createPostgresUser: false,
    autoRehydrateSymlinks: true,
    onLog: () => {},
    onError: () => {},
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase(dbName);

  const connectionString = `postgres://kidsguard:testpassword@127.0.0.1:${port}/${dbName}`;

  return {
    connectionString,
    port,
    databaseDir,
    isEmbedded: true,
    async stop() {
      try {
        await pg.stop();
      } finally {
        fs.rmSync(databaseDir, { recursive: true, force: true });
      }
    },
  };
}
