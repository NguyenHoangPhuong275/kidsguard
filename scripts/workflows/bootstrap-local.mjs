#!/usr/bin/env node
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../..');
export const DEFAULT_ENV_TEMPLATE_PATH = path.join(REPO_ROOT, '.env.example');
export const DEFAULT_ENV_FILE_PATH = path.join(REPO_ROOT, '.env');
export const MIN_NODE_MAJOR = 22;
export const EXAMPLE_SECRET_PLACEHOLDER =
  'replace-with-at-least-32-random-bytes-hex-or-base64';

const PROBE_TIMEOUT_MS = 5000;
const PROBE_MAX_BUFFER = 1024 * 1024;
const TOKEN_FILE_RE = /^\.local-.*-token\.json$/;

function hasNullByte(value) {
  return typeof value === 'string' && value.includes('\0');
}

function firstNonEmptyLine(text) {
  if (typeof text !== 'string') return '';
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return '';
}

function execFileSafe(cmd, args, { execFileImpl = execFile, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    try {
      execFileImpl(
        cmd,
        [...args],
        {
          encoding: 'utf8',
          timeout: timeoutMs,
          maxBuffer: PROBE_MAX_BUFFER,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          if (err) {
            resolve({
              ok: false,
              code: err.code || null,
              stdout: typeof stdout === 'string' ? stdout : '',
              stderr: typeof stderr === 'string' ? stderr : '',
              error: err.message || 'Command failed',
            });
            return;
          }
          resolve({
            ok: true,
            code: 0,
            stdout: typeof stdout === 'string' ? stdout : '',
            stderr: typeof stderr === 'string' ? stderr : '',
            error: null,
          });
        }
      );
    } catch (err) {
      resolve({
        ok: false,
        code: err?.code || null,
        stdout: '',
        stderr: '',
        error: err?.message || 'Command threw synchronously',
      });
    }
  });
}

// Recover flags swallowed by Windows PowerShell 5.1 when invoked via `npm run workflow:init -- --flag`
export function resolveCliArgv(rawArgv = [], { env = process.env } = {}) {
  const argv = Array.isArray(rawArgv) ? [...rawArgv] : [];
  if (!env || !env.npm_lifecycle_event) {
    return argv;
  }

  const booleanFlags = ['check', 'dry-run', 'force', 'json', 'help'];
  const valueFlags = ['env-file', 'repo-root'];

  const presentFlags = new Set();
  const positionalIndices = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (typeof token !== 'string') continue;
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      presentFlags.add(eq >= 0 ? token.slice(0, eq) : token);
    } else if (token === '-h') {
      presentFlags.add('--help');
    } else if (!token.startsWith('-')) {
      positionalIndices.push(i);
    }
  }

  const recovered = [...argv];
  for (const name of booleanFlags) {
    const flag = `--${name}`;
    if (presentFlags.has(flag)) continue;
    const envKey = `npm_config_${name.replace(/-/g, '_')}`;
    if (env[envKey] === 'true') {
      recovered.push(flag);
      presentFlags.add(flag);
    }
  }

  const booleanTrueValueFlags = [];
  for (const name of valueFlags) {
    const flag = `--${name}`;
    if (presentFlags.has(flag)) continue;
    const envKey = `npm_config_${name.replace(/-/g, '_')}`;
    const rawVal = env[envKey];
    if (typeof rawVal !== 'string' || rawVal === '' || rawVal === 'false') continue;
    if (rawVal === 'true') {
      booleanTrueValueFlags.push(flag);
    } else {
      recovered.push(flag, rawVal);
      presentFlags.add(flag);
    }
  }

  if (
    booleanTrueValueFlags.length === 1 &&
    positionalIndices.length === 1 &&
    argv.every((t) => !t.startsWith('--'))
  ) {
    const posVal = recovered.splice(positionalIndices[0], 1)[0];
    recovered.push(booleanTrueValueFlags[0], posVal);
  }

  return recovered;
}

export function parseCliArgs(argv = [], { repoRoot = REPO_ROOT } = {}) {
  let resolvedRepoRoot = path.resolve(repoRoot);
  let explicitEnvFile = null;
  const args = {
    check: false,
    dryRun: false,
    force: false,
    json: false,
    help: false,
    repoRoot: resolvedRepoRoot,
    envFile: path.join(resolvedRepoRoot, '.env'),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (typeof raw !== 'string' || !raw || raw === '--') continue;

    if (raw === '-h' || raw === '--help') {
      args.help = true;
      continue;
    }
    if (raw === '--check') {
      args.check = true;
      continue;
    }
    if (raw === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    if (raw === '--force') {
      args.force = true;
      continue;
    }
    if (raw === '--json') {
      args.json = true;
      continue;
    }
    if (raw === '--env-file' || raw.startsWith('--env-file=')) {
      let value;
      if (raw.startsWith('--env-file=')) {
        value = raw.slice('--env-file='.length);
      } else {
        value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          throw new Error('Missing path value for --env-file.');
        }
        i += 1;
      }
      if (!value || !value.trim() || hasNullByte(value)) {
        throw new Error('Invalid path value for --env-file.');
      }
      explicitEnvFile = path.resolve(value.trim());
      continue;
    }
    if (raw === '--repo-root' || raw.startsWith('--repo-root=')) {
      let value;
      if (raw.startsWith('--repo-root=')) {
        value = raw.slice('--repo-root='.length);
      } else {
        value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          throw new Error('Missing path value for --repo-root.');
        }
        i += 1;
      }
      if (!value || !value.trim() || hasNullByte(value)) {
        throw new Error('Invalid path value for --repo-root.');
      }
      resolvedRepoRoot = path.resolve(value.trim());
      continue;
    }

    throw new Error(`Unsupported argument: "${raw}". Run with --help for usage.`);
  }

  args.repoRoot = resolvedRepoRoot;
  args.envFile = explicitEnvFile || path.join(resolvedRepoRoot, '.env');
  return args;
}

export function getHelpText() {
  return [
    'KidsGuard Local Bootstrap & Readiness Workflow',
    '',
    'Usage:',
    '  npm run workflow:init -- [options]    (from server/)',
    '  node -- scripts/workflows/bootstrap-local.mjs [options]',
    '',
    'Options:',
    '  --check            Read-only readiness probe (writes nothing; exits non-zero if not ready)',
    '  --dry-run          Preview local .env bootstrap without writing any files',
    '  --force            Overwrite existing .env with newly generated 32-byte random secrets',
    '  --env-file <path>  Target .env file path (default: <repo-root>/.env)',
    '  --repo-root <dir>  Override repository root directory (default: detected repo root)',
    '  --json             Emit structured JSON report (secrets are never printed)',
    '  --help, -h         Show this help text',
  ].join('\n');
}

export function parseEnvText(rawText) {
  const parsed = {};
  if (typeof rawText !== 'string') return parsed;
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

export function generateSecretHex(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function renderLocalEnv(templateText, { csrfSecret, connectorEncryptionKey } = {}) {
  const secretCsrf = csrfSecret || generateSecretHex(32);
  const secretConnector = connectorEncryptionKey || generateSecretHex(32);
  const lineEnding = templateText.includes('\r\n') ? '\r\n' : '\n';
  const lines = templateText.split(/\r?\n/);

  let sawCsrf = false;
  let sawConnectorKey = false;
  let sawAllowPrivate = false;

  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (/^CSRF_SECRET\s*=/.test(trimmed)) {
      sawCsrf = true;
      return `CSRF_SECRET=${secretCsrf}`;
    }
    if (/^#?\s*CONNECTOR_ENCRYPTION_KEY\s*=/.test(trimmed)) {
      sawConnectorKey = true;
      return `CONNECTOR_ENCRYPTION_KEY=${secretConnector}`;
    }
    if (/^#?\s*ALLOW_PRIVATE_CONNECTORS\s*=/.test(trimmed)) {
      sawAllowPrivate = true;
      return 'ALLOW_PRIVATE_CONNECTORS=true';
    }
    return line;
  });

  if (!sawCsrf) {
    updated.push(`CSRF_SECRET=${secretCsrf}`);
  }
  if (!sawConnectorKey) {
    updated.push(`CONNECTOR_ENCRYPTION_KEY=${secretConnector}`);
  }
  if (!sawAllowPrivate) {
    updated.push('ALLOW_PRIVATE_CONNECTORS=true');
  }

  let output = updated.join(lineEnding);
  if (!output.endsWith(lineEnding)) {
    output += lineEnding;
  }
  return output;
}

function isStrongNonPlaceholderSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || hasNullByte(trimmed)) return false;
  if (trimmed === EXAMPLE_SECRET_PLACEHOLDER) return false;
  return Buffer.byteLength(trimmed, 'utf8') >= 32;
}

export function inspectEnvFile(filePath, { fsImpl = fs } = {}) {
  if (!filePath || hasNullByte(filePath)) {
    return {
      path: filePath,
      exists: false,
      valid: false,
      issues: ['Invalid .env path'],
      csrfSecretStrong: false,
      connectorKeyStrong: false,
      allowPrivateConnectors: false,
      hasDatabaseUrl: false,
    };
  }

  if (!fsImpl.existsSync(filePath)) {
    return {
      path: filePath,
      exists: false,
      valid: false,
      issues: ['File does not exist'],
      csrfSecretStrong: false,
      connectorKeyStrong: false,
      allowPrivateConnectors: false,
      hasDatabaseUrl: false,
    };
  }

  const raw = fsImpl.readFileSync(filePath, 'utf8');
  const env = parseEnvText(raw);
  const csrfSecretStrong = isStrongNonPlaceholderSecret(env.CSRF_SECRET);
  const rawConnectorKey = (env.CONNECTOR_ENCRYPTION_KEY || '').trim();
  const connectorKeyStrong = rawConnectorKey
    ? isStrongNonPlaceholderSecret(rawConnectorKey)
    : csrfSecretStrong;
  const hasDatabaseUrl = Boolean((env.DATABASE_URL || '').trim() && !hasNullByte(env.DATABASE_URL));
  const allowPrivateConnectors = ['true', '1'].includes(
    String(env.ALLOW_PRIVATE_CONNECTORS || '').trim().toLowerCase()
  );

  const issues = [];
  if (!csrfSecretStrong) {
    issues.push('CSRF_SECRET is missing, shorter than 32 bytes, or still uses the example placeholder');
  }
  if (rawConnectorKey && !isStrongNonPlaceholderSecret(rawConnectorKey)) {
    issues.push(
      'CONNECTOR_ENCRYPTION_KEY is shorter than 32 bytes or still uses the example placeholder'
    );
  }
  if (!hasDatabaseUrl) {
    issues.push('DATABASE_URL is missing');
  }

  return {
    path: filePath,
    exists: true,
    valid: issues.length === 0,
    issues,
    csrfSecretStrong,
    connectorKeyStrong,
    allowPrivateConnectors,
    hasDatabaseUrl,
  };
}

export function writeFileAtomicSecure(filePath, content, { mode = 0o600, fsImpl = fs } = {}) {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fsImpl.mkdirSync(dir, { recursive: true });

  const suffix = `${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = `${resolved}.${suffix}`;

  try {
    fsImpl.writeFileSync(tmpPath, content, {
      encoding: 'utf8',
      mode,
      flag: 'wx',
    });
    try {
      fsImpl.chmodSync(tmpPath, mode);
    } catch {
      // Windows ACLs do not support POSIX chmod bits directly
    }

    try {
      fsImpl.renameSync(tmpPath, resolved);
    } catch (renameErr) {
      if (
        renameErr &&
        (renameErr.code === 'EPERM' ||
          renameErr.code === 'EACCES' ||
          renameErr.code === 'EBUSY' ||
          renameErr.code === 'EEXIST')
      ) {
        fsImpl.copyFileSync(tmpPath, resolved);
        try {
          fsImpl.unlinkSync(tmpPath);
        } catch {
          // Best-effort cleanup
        }
      } else {
        throw renameErr;
      }
    }

    try {
      fsImpl.chmodSync(resolved, mode);
    } catch {
      // Graceful fallback on Windows
    }
  } catch (err) {
    try {
      if (fsImpl.existsSync(tmpPath)) {
        fsImpl.unlinkSync(tmpPath);
      }
    } catch {
      // Never leave temporary secret files behind
    }
    throw err;
  }
}

async function probeNpm({ execFileImpl = execFile, fsImpl = fs, env = process.env, platform = process.platform } = {}) {
  const candidateJs = [];
  if (env.npm_execpath && /\.(?:[cm]?js)$/i.test(env.npm_execpath)) {
    candidateJs.push(env.npm_execpath);
  }
  const nodeDir = path.dirname(process.execPath);
  candidateJs.push(
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  );

  for (const scriptPath of candidateJs) {
    if (!fsImpl.existsSync(scriptPath)) continue;
    const res = await execFileSafe(process.execPath, [scriptPath, '--version'], { execFileImpl });
    if (res.ok) {
      return {
        available: true,
        version: firstNonEmptyLine(res.stdout),
        path: scriptPath,
      };
    }
  }

  if (platform !== 'win32') {
    const res = await execFileSafe('npm', ['--version'], { execFileImpl });
    if (res.ok) {
      return {
        available: true,
        version: firstNonEmptyLine(res.stdout),
        path: 'npm',
      };
    }
  }

  // Windows fallback: scan PATH entries for npm.cmd and invoke sibling npm-cli.js via node.exe
  if (platform === 'win32' && typeof env.PATH === 'string') {
    for (const dir of env.PATH.split(path.delimiter).filter(Boolean)) {
      const siblingCli = path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (fsImpl.existsSync(siblingCli)) {
        const res = await execFileSafe(process.execPath, [siblingCli, '--version'], { execFileImpl });
        if (res.ok) {
          return {
            available: true,
            version: firstNonEmptyLine(res.stdout),
            path: siblingCli,
          };
        }
      }
    }
  }

  return { available: false, version: null, path: null };
}

async function probeBinary(
  name,
  versionArgs,
  extraPaths = [],
  { execFileImpl = execFile, fsImpl = fs } = {}
) {
  const direct = await execFileSafe(name, versionArgs, { execFileImpl });
  if (direct.ok) {
    return {
      available: true,
      version: firstNonEmptyLine(direct.stdout || direct.stderr),
      path: name,
    };
  }

  for (const candidate of extraPaths) {
    if (!candidate || !fsImpl.existsSync(candidate)) continue;
    const res = await execFileSafe(candidate, versionArgs, { execFileImpl });
    if (res.ok) {
      return {
        available: true,
        version: firstNonEmptyLine(res.stdout || res.stderr),
        path: candidate,
      };
    }
  }

  return { available: false, version: null, path: null };
}

function getAdbCandidatePaths(platform, env, homeDir) {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    return [
      path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
      path.join(homeDir, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
      'C:\\platform-tools\\adb.exe',
    ];
  }
  if (platform === 'darwin') {
    return [
      path.join(homeDir, 'Library', 'Android', 'sdk', 'platform-tools', 'adb'),
      '/opt/homebrew/bin/adb',
      '/usr/local/bin/adb',
    ];
  }
  return [
    path.join(homeDir, 'Android', 'Sdk', 'platform-tools', 'adb'),
    '/usr/bin/adb',
    '/usr/local/bin/adb',
  ];
}

async function discoverBrowsers({
  platform = process.platform,
  env = process.env,
  homeDir = os.homedir(),
  execFileImpl = execFile,
  fsImpl = fs,
} = {}) {
  const candidates = { chrome: [], edge: [] };

  if (platform === 'win32') {
    const pf = env.ProgramFiles || 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    candidates.chrome.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
    );
    candidates.edge.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    );
  } else if (platform === 'darwin') {
    candidates.chrome.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(homeDir, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
    );
    candidates.edge.push(
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      path.join(homeDir, 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge')
    );
  } else {
    candidates.chrome.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium'
    );
    candidates.edge.push(
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable'
    );
  }

  let chromePath = candidates.chrome.find((p) => fsImpl.existsSync(p)) || null;
  let edgePath = candidates.edge.find((p) => fsImpl.existsSync(p)) || null;

  if (platform !== 'win32') {
    if (!chromePath) {
      for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
        const res = await execFileSafe('which', [bin], { execFileImpl });
        if (res.ok && firstNonEmptyLine(res.stdout)) {
          chromePath = firstNonEmptyLine(res.stdout);
          break;
        }
      }
    }
    if (!edgePath) {
      for (const bin of ['microsoft-edge', 'microsoft-edge-stable']) {
        const res = await execFileSafe('which', [bin], { execFileImpl });
        if (res.ok && firstNonEmptyLine(res.stdout)) {
          edgePath = firstNonEmptyLine(res.stdout);
          break;
        }
      }
    }
  }

  return {
    chrome: { available: Boolean(chromePath), path: chromePath },
    edge: { available: Boolean(edgePath), path: edgePath },
  };
}

export function discoverTokenFiles(repoRoot, { fsImpl = fs } = {}) {
  let entries;
  try {
    entries = fsImpl.readdirSync(repoRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const found = [];
  for (const entry of entries) {
    if (!entry.isFile() || !TOKEN_FILE_RE.test(entry.name)) continue;
    const fullPath = path.join(repoRoot, entry.name);
    let parsed = null;
    let valid = false;
    try {
      parsed = JSON.parse(fsImpl.readFileSync(fullPath, 'utf8'));
      valid = Boolean(
        parsed &&
          typeof parsed.agentToken === 'string' &&
          parsed.agentToken.trim().length > 0 &&
          !hasNullByte(parsed.agentToken)
      );
    } catch {
      valid = false;
    }
    // Strictly metadata only — NEVER include agentToken!
    found.push({
      file: entry.name,
      valid,
      platform: typeof parsed?.platform === 'string' ? parsed.platform : null,
      deviceName: typeof parsed?.deviceName === 'string' ? parsed.deviceName : null,
      deviceId: parsed?.deviceId !== undefined && parsed?.deviceId !== null ? String(parsed.deviceId) : null,
      childId: parsed?.childId !== undefined && parsed?.childId !== null ? String(parsed.childId) : null,
    });
  }

  found.sort((a, b) => a.file.localeCompare(b.file));
  return found;
}

export async function discoverEnvironment({
  repoRoot = REPO_ROOT,
  platform = process.platform,
  nodeVersion = process.versions.node,
  env = process.env,
  homeDir = os.homedir(),
  execFileImpl = execFile,
  fsImpl = fs,
} = {}) {
  const major = Number.parseInt(String(nodeVersion).split('.')[0], 10);
  const nodeCheck = {
    version: String(nodeVersion),
    major: Number.isInteger(major) ? major : 0,
    ok: Number.isInteger(major) && major >= MIN_NODE_MAJOR,
    execPath: process.execPath,
  };

  const [npm, adb, git, gh, browsers] = await Promise.all([
    probeNpm({ execFileImpl, fsImpl, env, platform }),
    probeBinary('adb', ['version'], getAdbCandidatePaths(platform, env, homeDir), {
      execFileImpl,
      fsImpl,
    }),
    probeBinary('git', ['--version'], [], { execFileImpl, fsImpl }),
    probeBinary('gh', ['--version'], [], { execFileImpl, fsImpl }),
    discoverBrowsers({ platform, env, homeDir, execFileImpl, fsImpl }),
  ]);

  const serverNodeModules = path.join(repoRoot, 'server', 'node_modules');
  const clientNodeModules = path.join(repoRoot, 'client', 'node_modules');
  const dependencies = {
    serverInstalled:
      fsImpl.existsSync(serverNodeModules) &&
      fsImpl.existsSync(path.join(serverNodeModules, 'fastify')),
    clientInstalled:
      fsImpl.existsSync(clientNodeModules) &&
      fsImpl.existsSync(path.join(clientNodeModules, 'vite')),
  };

  const tokenFiles = discoverTokenFiles(repoRoot, { fsImpl });

  return {
    platform,
    repoRoot,
    node: nodeCheck,
    tools: { npm, adb, git, gh },
    browsers,
    dependencies,
    tokenFiles,
  };
}

export async function runBootstrap(
  args,
  {
    repoRoot = REPO_ROOT,
    templatePath = path.join(repoRoot, '.env.example'),
    platform = process.platform,
    nodeVersion = process.versions.node,
    env = process.env,
    homeDir = os.homedir(),
    execFileImpl = execFile,
    fsImpl = fs,
    log = console.log,
  } = {}
) {
  const discovery = await discoverEnvironment({
    repoRoot,
    platform,
    nodeVersion,
    env,
    homeDir,
    execFileImpl,
    fsImpl,
  });

  const readOnly = Boolean(args.check || args.dryRun);
  const envFilePath = path.resolve(args.envFile || path.join(repoRoot, '.env'));
  const before = inspectEnvFile(envFilePath, { fsImpl });

  let envAction = 'kept';
  let envStatus = before;
  let templateMissing = false;

  const shouldWrite = !before.exists || Boolean(args.force);
  if (shouldWrite) {
    if (!fsImpl.existsSync(templatePath)) {
      templateMissing = true;
      envAction = 'error-missing-template';
    } else if (readOnly) {
      envAction = before.exists ? 'would-overwrite' : 'would-create';
    } else {
      const templateText = fsImpl.readFileSync(templatePath, 'utf8');
      const rendered = renderLocalEnv(templateText);
      writeFileAtomicSecure(envFilePath, rendered, { mode: 0o600, fsImpl });
      envAction = before.exists ? 'overwritten' : 'created';
      envStatus = inspectEnvFile(envFilePath, { fsImpl });
    }
  }

  const coreReady =
    discovery.node.ok &&
    discovery.tools.npm.available &&
    discovery.dependencies.serverInstalled &&
    discovery.dependencies.clientInstalled;

  const envReady = args.dryRun && !args.check ? !templateMissing : envStatus.valid && !templateMissing;
  const ready = coreReady && envReady;

  const report = {
    mode: args.check ? 'check' : args.dryRun ? 'dry-run' : 'init',
    ready,
    platform: discovery.platform,
    node: discovery.node,
    tools: discovery.tools,
    browsers: discovery.browsers,
    dependencies: discovery.dependencies,
    env: {
      path: envFilePath,
      action: envAction,
      exists: envStatus.exists,
      valid: envStatus.valid,
      csrfSecretStrong: envStatus.csrfSecretStrong,
      connectorKeyStrong: envStatus.connectorKeyStrong,
      allowPrivateConnectors: envStatus.allowPrivateConnectors,
      hasDatabaseUrl: envStatus.hasDatabaseUrl,
      issues: templateMissing
        ? [`Template not found: ${templatePath}`]
        : envStatus.issues,
    },
    tokenFiles: discovery.tokenFiles,
  };

  if (args.json) {
    log(JSON.stringify(report, null, 2));
  } else {
    log('=== KidsGuard Local Bootstrap & Readiness ===');
    log(
      `[${discovery.node.ok ? 'OK' : 'ERROR'}] Node.js: v${discovery.node.version} (required >= ${MIN_NODE_MAJOR})`
    );
    log(
      `[${discovery.tools.npm.available ? 'OK' : 'ERROR'}] npm: ${discovery.tools.npm.version || 'not found'}`
    );
    log(
      `[${discovery.tools.git.available ? 'OK' : 'WARN'}] git: ${discovery.tools.git.version || 'not found'}`
    );
    log(
      `[${discovery.tools.gh.available ? 'OK' : 'INFO'}] gh CLI: ${discovery.tools.gh.version || 'not installed (optional)'}`
    );
    log(
      `[${discovery.tools.adb.available ? 'OK' : 'INFO'}] adb: ${discovery.tools.adb.version || 'not installed (optional, for Android USB/Wi-Fi bridge)'}`
    );
    log(
      `[${discovery.browsers.chrome.available ? 'OK' : 'INFO'}] Chrome: ${discovery.browsers.chrome.path || 'not detected'}`
    );
    log(
      `[${discovery.browsers.edge.available ? 'OK' : 'INFO'}] Edge: ${discovery.browsers.edge.path || 'not detected'}`
    );
    log(
      `[${discovery.dependencies.serverInstalled ? 'OK' : 'WARN'}] server/node_modules: ${discovery.dependencies.serverInstalled ? 'installed' : 'missing (run: Set-Location server; npm install)'}`
    );
    log(
      `[${discovery.dependencies.clientInstalled ? 'OK' : 'WARN'}] client/node_modules: ${discovery.dependencies.clientInstalled ? 'installed' : 'missing (run: Set-Location client; npm install)'}`
    );
    log(
      `[${report.env.valid || (args.dryRun && !args.check && !templateMissing) ? 'OK' : 'WARN'}] Local .env (${report.env.path}): action=${report.env.action}, csrfSecret=${report.env.csrfSecretStrong ? 'strong-32B+' : 'unset/weak'}, connectorKey=${report.env.connectorKeyStrong ? 'strong-32B+' : 'unset/weak'}, allowPrivateConnectors=${report.env.allowPrivateConnectors}`
    );
    if (report.env.issues.length > 0 && !(args.dryRun && !args.check && !templateMissing)) {
      for (const issue of report.env.issues) {
        log(`  - ${issue}`);
      }
    }
    if (discovery.tokenFiles.length === 0) {
      log('[INFO] Paired device tokens: none yet (pair via Settings or ChildDetail)');
    } else {
      log(`[OK] Paired device tokens (${discovery.tokenFiles.length}):`);
      for (const tf of discovery.tokenFiles) {
        log(
          `  - ${tf.file} [${tf.valid ? 'valid' : 'invalid'}]${tf.platform ? ` platform=${tf.platform}` : ''}${tf.deviceName ? ` device=${tf.deviceName}` : ''}`
        );
      }
    }
    log(`Status: ${ready ? 'READY' : 'ACTION REQUIRED'}`);
  }

  return report;
}

async function main() {
  const effectiveArgv = resolveCliArgv(process.argv.slice(2));
  let args;
  try {
    args = parseCliArgs(effectiveArgv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    console.log(getHelpText());
    return;
  }

  try {
    const report = await runBootstrap(args, { repoRoot: args.repoRoot });
    if (!report.ready) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(`Bootstrap failed: ${err.message}`);
    process.exitCode = 1;
  }
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  await main();
}
