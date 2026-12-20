import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { createDbPool } from '../db.js';
import { seedDemoForParentIfNeeded } from '../services/demo-seed.js';

function parseArgs(argv) {
  const args = { email: null, parentId: null, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--email' && argv[i + 1]) {
      args.email = argv[i + 1].trim();
      i += 1;
    } else if (argv[i] === '--parent-id' && argv[i + 1]) {
      args.parentId = argv[i + 1].trim();
      i += 1;
    } else if (argv[i] === '--force') {
      args.force = true;
    }
  }
  return args;
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  const config = loadConfig();
  if (!config.demoMode) {
    console.error('Refusing to seed demo data when DEMO_MODE=false.');
    process.exit(1);
  }
  const { email, parentId, force } = parseArgs(process.argv.slice(2));
  if (!email && !parentId) {
    console.error('Usage: node src/scripts/seed.js --email <parent@example.com> | --parent-id <id> [--force]');
    process.exit(1);
  }

  const pool = createDbPool(config.databaseUrl);
  try {
    let targetId = parentId;
    if (!targetId && email) {
      const res = await pool.query('SELECT id FROM parents WHERE LOWER(email) = LOWER($1)', [email]);
      if (!res.rows[0]) {
        console.error(`Parent not found for email: ${email}`);
        process.exitCode = 1;
      } else {
        targetId = res.rows[0].id;
      }
    }
    if (targetId) {
      const result = await seedDemoForParentIfNeeded(pool, targetId, { force });
      console.log(JSON.stringify(result));
    }
  } finally {
    await pool.end();
  }
}
