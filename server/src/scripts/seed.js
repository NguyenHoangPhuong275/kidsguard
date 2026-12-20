import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { createDbPool } from '../db.js';
import { seedDemoForParentIfNeeded } from '../services/demo-seed.js';

const POSITIVE_ID_RE = /^[1-9]\d*$/;

function parseArgs(argv) {
  const args = { email: null, parentId: null, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--email') {
      const val = argv[i + 1]?.trim();
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --email');
      }
      args.email = val;
      i += 1;
    } else if (flag === '--parent-id') {
      const val = argv[i + 1]?.trim();
      if (!val || !POSITIVE_ID_RE.test(val)) {
        throw new Error('--parent-id must be a positive integer');
      }
      args.parentId = val;
      i += 1;
    } else if (flag === '--force') {
      args.force = true;
    } else {
      throw new Error(`Unknown CLI flag: ${flag}`);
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
  let parsedArgs;
  try {
    parsedArgs = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    console.error(
      'Usage: node src/scripts/seed.js --email <parent@example.com> | --parent-id <id> [--force]'
    );
    process.exit(1);
  }
  const { email, parentId, force } = parsedArgs;
  if (!email && !parentId) {
    console.error(
      'Usage: node src/scripts/seed.js --email <parent@example.com> | --parent-id <id> [--force]'
    );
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
