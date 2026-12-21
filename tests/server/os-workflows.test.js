import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadConfig, parseEnvFile } from '../../server/src/config.js';
import {
  DEFAULT_ENV_TEMPLATE_PATH,
  EXAMPLE_SECRET_PLACEHOLDER,
  REPO_ROOT,
  discoverTokenFiles,
  inspectEnvFile,
  parseCliArgs,
  renderLocalEnv,
  resolveCliArgv,
  runBootstrap,
} from '../../scripts/workflows/bootstrap-local.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = path.join(REPO_ROOT, 'scripts', 'workflows');
const BOOTSTRAP_SCRIPT = path.join(WORKFLOWS_DIR, 'bootstrap-local.mjs');
const WINDOWS_PS1 = path.join(WORKFLOWS_DIR, 'windows-autostart.ps1');
const MACOS_SH = path.join(WORKFLOWS_DIR, 'install-macos.sh');
const MACOS_PLIST_TEMPLATE = path.join(WORKFLOWS_DIR, 'com.kidsguard.desktop-bridge.plist.template');
const LINUX_SH = path.join(WORKFLOWS_DIR, 'install-linux.sh');
const LINUX_SERVICE_TEMPLATE = path.join(WORKFLOWS_DIR, 'kidsguard-desktop-bridge.service.template');

function runProcess(cmd, args, { cwd = REPO_ROOT, timeoutMs = 15_000, env } = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        env: env || process.env,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        resolve({
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          error: err || null,
        });
      }
    );
  });
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeHermeticRepoRoot({ withServer = true, withClient = true } = {}) {
  const dir = makeTempDir('kg-bootstrap-root-');
  fs.copyFileSync(DEFAULT_ENV_TEMPLATE_PATH, path.join(dir, '.env.example'));
  if (withServer) {
    fs.mkdirSync(path.join(dir, 'server', 'node_modules', 'fastify'), { recursive: true });
  }
  if (withClient) {
    fs.mkdirSync(path.join(dir, 'client', 'node_modules', 'vite'), { recursive: true });
  }
  return dir;
}

function findRealBash() {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ];
    return candidates.find((p) => fs.existsSync(p)) || null;
  }
  return fs.existsSync('/bin/bash') ? '/bin/bash' : null;
}

describe('bootstrap-local.mjs (npm run workflow:init)', () => {
  it('parses CLI flags and recovers PowerShell 5.1 npm_config_* flags cleanly', () => {
    const parsed = parseCliArgs(['--check', '--json', '--env-file', 'custom.env']);
    assert.equal(parsed.check, true);
    assert.equal(parsed.dryRun, false);
    assert.equal(parsed.json, true);
    assert.equal(parsed.envFile, path.resolve('custom.env'));

    const withRoot = parseCliArgs(['--repo-root', 'alt-root']);
    assert.equal(withRoot.repoRoot, path.resolve('alt-root'));
    assert.equal(withRoot.envFile, path.join(path.resolve('alt-root'), '.env'));

    const recovered = resolveCliArgv([], {
      env: {
        npm_lifecycle_event: 'workflow:init',
        npm_config_check: 'true',
        npm_config_json: 'true',
        npm_config_env_file: '/tmp/recovered.env',
        npm_config_repo_root: '/tmp/alt-repo',
      },
    });
    assert.deepEqual(recovered, [
      '--check',
      '--json',
      '--env-file',
      '/tmp/recovered.env',
      '--repo-root',
      '/tmp/alt-repo',
    ]);

    assert.throws(() => parseCliArgs(['--unknown-flag']), /Unsupported argument/);
    assert.throws(() => parseCliArgs(['--env-file']), /Missing path value/);
    assert.throws(() => parseCliArgs(['--env-file', 'bad\0.env']), /Invalid path value/);
    assert.throws(() => parseCliArgs(['--repo-root']), /Missing path value/);
    assert.throws(() => parseCliArgs(['--repo-root', 'bad\0root']), /Invalid path value/);
  });

  it('renders strong distinct 64-hex secrets with ALLOW_PRIVATE_CONNECTORS=true passing config.js', () => {
    const template = fs.readFileSync(DEFAULT_ENV_TEMPLATE_PATH, 'utf8');
    const rendered = renderLocalEnv(template);
    const tmpDir = makeTempDir('kg-bootstrap-render-');
    try {
      const envPath = path.join(tmpDir, '.env');
      fs.writeFileSync(envPath, rendered, 'utf8');
      const parsed = parseEnvFile(envPath);

      assert.match(parsed.CSRF_SECRET, /^[0-9a-f]{64}$/);
      assert.match(parsed.CONNECTOR_ENCRYPTION_KEY, /^[0-9a-f]{64}$/);
      assert.notEqual(parsed.CSRF_SECRET, parsed.CONNECTOR_ENCRYPTION_KEY);
      assert.notEqual(parsed.CSRF_SECRET, EXAMPLE_SECRET_PLACEHOLDER);
      assert.notEqual(parsed.CONNECTOR_ENCRYPTION_KEY, EXAMPLE_SECRET_PLACEHOLDER);
      assert.equal(parsed.ALLOW_PRIVATE_CONNECTORS, 'true');

      const cfg = loadConfig(parsed, { loadDotEnv: false });
      assert.equal(cfg.csrfSecret, parsed.CSRF_SECRET);
      assert.equal(cfg.connectorEncryptionKey, parsed.CONNECTOR_ENCRYPTION_KEY);
      assert.equal(cfg.allowPrivateConnectors, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates temp .env, keeps it idempotently, rotates with --force, and never prints secrets', async () => {
    const hermeticRoot = makeHermeticRepoRoot({ withServer: true, withClient: true });
    const tmpEnv = path.join(hermeticRoot, '.env');
    try {
      // 1. --check on missing file must NOT write anything and exit non-zero
      // Note: pass '--' before script so Node 22's built-in --env-file pre-parser does not intercept our flag.
      const checkMissing = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--check',
        '--json',
        '--repo-root',
        hermeticRoot,
        '--env-file',
        tmpEnv,
      ]);
      assert.equal(checkMissing.exitCode, 1, checkMissing.stderr || checkMissing.stdout);
      assert.equal(fs.existsSync(tmpEnv), false);
      const missingJson = JSON.parse(checkMissing.stdout);
      assert.equal(missingJson.mode, 'check');
      assert.equal(missingJson.ready, false);
      assert.equal(missingJson.env.action, 'would-create');

      // 2. --dry-run on missing file must NOT write anything and exit 0
      const dryRun = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--dry-run',
        '--json',
        '--repo-root',
        hermeticRoot,
        '--env-file',
        tmpEnv,
      ]);
      assert.equal(dryRun.exitCode, 0, dryRun.stderr || dryRun.stdout);
      assert.equal(fs.existsSync(tmpEnv), false);
      const dryJson = JSON.parse(dryRun.stdout);
      assert.equal(dryJson.mode, 'dry-run');
      assert.equal(dryJson.env.action, 'would-create');

      // 3. Initial generation writes strong secrets and never leaks them to stdout/stderr
      const initRes = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--repo-root',
        hermeticRoot,
        '--env-file',
        tmpEnv,
      ]);
      assert.equal(initRes.exitCode, 0, initRes.stderr || initRes.stdout);
      assert.equal(fs.existsSync(tmpEnv), true);

      const firstEnv = parseEnvFile(tmpEnv);
      assert.match(firstEnv.CSRF_SECRET, /^[0-9a-f]{64}$/);
      assert.match(firstEnv.CONNECTOR_ENCRYPTION_KEY, /^[0-9a-f]{64}$/);
      assert.notEqual(firstEnv.CSRF_SECRET, firstEnv.CONNECTOR_ENCRYPTION_KEY);
      assert.equal(firstEnv.ALLOW_PRIVATE_CONNECTORS, 'true');

      const combinedInit = `${initRes.stdout}\n${initRes.stderr}`;
      assert.equal(combinedInit.includes(firstEnv.CSRF_SECRET), false);
      assert.equal(combinedInit.includes(firstEnv.CSRF_SECRET.slice(0, 16)), false);
      assert.equal(combinedInit.includes(firstEnv.CONNECTOR_ENCRYPTION_KEY), false);
      assert.equal(combinedInit.includes(firstEnv.CONNECTOR_ENCRYPTION_KEY.slice(0, 16)), false);

      // 4. --check on valid generated .env exits 0 and leaks zero secrets in --json mode
      const checkReady = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--check',
        '--json',
        '--repo-root',
        hermeticRoot,
        '--env-file',
        tmpEnv,
      ]);
      assert.equal(checkReady.exitCode, 0, checkReady.stderr || checkReady.stdout);
      assert.equal(checkReady.stdout.includes(firstEnv.CSRF_SECRET), false);
      assert.equal(checkReady.stdout.includes(firstEnv.CONNECTOR_ENCRYPTION_KEY), false);
      const readyJson = JSON.parse(checkReady.stdout);
      assert.equal(readyJson.ready, true);
      assert.equal(readyJson.env.valid, true);
      assert.equal(readyJson.env.action, 'kept');

      // 5. Re-running without --force preserves exact existing .env
      const beforeBytes = fs.readFileSync(tmpEnv, 'utf8');
      const keepRes = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--json',
        '--repo-root',
        hermeticRoot,
        '--env-file',
        tmpEnv,
      ]);
      assert.equal(keepRes.exitCode, 0, keepRes.stderr || keepRes.stdout);
      assert.equal(JSON.parse(keepRes.stdout).env.action, 'kept');
      assert.equal(fs.readFileSync(tmpEnv, 'utf8'), beforeBytes);

      // 6. Re-running with --force rotates secrets and leaks nothing
      const forceRes = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--force',
        '--json',
        '--repo-root',
        hermeticRoot,
        '--env-file',
        tmpEnv,
      ]);
      assert.equal(forceRes.exitCode, 0);
      const forceJson = JSON.parse(forceRes.stdout);
      assert.equal(forceJson.env.action, 'overwritten');
      const rotatedEnv = parseEnvFile(tmpEnv);
      assert.match(rotatedEnv.CSRF_SECRET, /^[0-9a-f]{64}$/);
      assert.notEqual(rotatedEnv.CSRF_SECRET, firstEnv.CSRF_SECRET);
      assert.notEqual(rotatedEnv.CONNECTOR_ENCRYPTION_KEY, firstEnv.CONNECTOR_ENCRYPTION_KEY);
      assert.equal(forceRes.stdout.includes(rotatedEnv.CSRF_SECRET), false);
      assert.equal(forceRes.stdout.includes(rotatedEnv.CONNECTOR_ENCRYPTION_KEY), false);
    } finally {
      fs.rmSync(hermeticRoot, { recursive: true, force: true });
    }
  });

  it('exits non-zero under --check when client/node_modules is missing in a repo root', async () => {
    const partialRoot = makeHermeticRepoRoot({ withServer: true, withClient: false });
    try {
      const rendered = renderLocalEnv(fs.readFileSync(DEFAULT_ENV_TEMPLATE_PATH, 'utf8'));
      fs.writeFileSync(path.join(partialRoot, '.env'), rendered, 'utf8');

      const res = await runProcess(process.execPath, [
        '--',
        BOOTSTRAP_SCRIPT,
        '--check',
        '--json',
        '--repo-root',
        partialRoot,
      ]);
      assert.equal(res.exitCode, 1, res.stderr || res.stdout);
      const json = JSON.parse(res.stdout);
      assert.equal(json.ready, false);
      assert.equal(json.dependencies.serverInstalled, true);
      assert.equal(json.dependencies.clientInstalled, false);
      assert.equal(json.env.valid, true);
    } finally {
      fs.rmSync(partialRoot, { recursive: true, force: true });
    }
  });

  it('discovers .local-*-token.json metadata without ever exposing agentToken', async () => {
    const tmpDir = makeTempDir('kg-bootstrap-tokens-');
    const secretToken = 'super-secret-agent-token-do-not-print-9876543210';
    try {
      fs.writeFileSync(
        path.join(tmpDir, '.local-windows-token.json'),
        JSON.stringify({
          apiUrl: 'http://127.0.0.1:3000',
          deviceId: '42',
          childId: '7',
          deviceName: 'Study-PC',
          platform: 'windows',
          agentToken: secretToken,
        }),
        'utf8'
      );

      const tokens = discoverTokenFiles(tmpDir);
      assert.equal(tokens.length, 1);
      assert.equal(tokens[0].file, '.local-windows-token.json');
      assert.equal(tokens[0].valid, true);
      assert.equal(tokens[0].deviceName, 'Study-PC');
      assert.equal(JSON.stringify(tokens).includes(secretToken), false);

      const logs = [];
      const report = await runBootstrap(
        { check: true, dryRun: false, force: false, json: false, envFile: path.join(tmpDir, '.env') },
        {
          repoRoot: tmpDir,
          templatePath: DEFAULT_ENV_TEMPLATE_PATH,
          log: (line) => logs.push(String(line)),
        }
      );
      assert.equal(JSON.stringify(report).includes(secretToken), false);
      assert.equal(logs.join('\n').includes(secretToken), false);

      const inspectedMissing = inspectEnvFile(path.join(tmpDir, '.env'));
      assert.equal(inspectedMissing.exists, false);
      assert.equal(inspectedMissing.valid, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('windows-autostart.ps1 (npm run workflow:windows)', () => {
  it('passes strict PowerShell AST parser with zero syntax errors and preserves non-admin/no-token-leak invariants', async () => {
    const content = fs.readFileSync(WINDOWS_PS1, 'utf8');
    assert.match(content, /New-ScheduledTaskTrigger\s+-AtLogOn\s+-User\s+\$env:USERNAME/);
    assert.match(
      content,
      /New-ScheduledTaskPrincipal\s+-UserId\s+\$env:USERNAME\s+-LogonType\s+Interactive\s+-RunLevel\s+Limited/
    );
    assert.match(content, /AddDays\(-14\)/);
    assert.equal(content.includes('agentToken'), false);
    assert.doesNotMatch(content, /Get-Content\s+.*TokenFile/i);

    if (process.platform === 'win32') {
      const parseCmd =
        "$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$t,[ref]$e);if($e.Count -gt 0){$e|ForEach-Object{Write-Error $_.Message};exit 1};Write-Output 'PARSE_OK'";
      const res = await runProcess('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `& { ${parseCmd} } '${WINDOWS_PS1.replace(/'/g, "''")}'`,
      ]);
      assert.equal(res.exitCode, 0, res.stderr || res.stdout);
      assert.match(res.stdout, /PARSE_OK/);
    }
  });

  it('supports live -Action status, -DryRun previews (windows & adb), and rejects injected arguments', async () => {
    if (process.platform !== 'win32') {
      return;
    }

    const statusRes = await runProcess('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      WINDOWS_PS1,
      '-Action',
      'status',
      '-TaskName',
      'KidsGuard-UnitTest-NotInstalled',
    ]);
    assert.equal(statusRes.exitCode, 0, statusRes.stderr || statusRes.stdout);
    assert.match(statusRes.stdout, /Installed\s*:\s*No/);

    const winDry = await runProcess('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      WINDOWS_PS1,
      '-Action',
      'install',
      '-Bridge',
      'windows',
      '-TaskName',
      'KidsGuard-UnitTest-DryWin',
      '-IntervalSeconds',
      '120',
      '-SampleSeconds',
      '10',
      '-DryRun',
    ]);
    assert.equal(winDry.exitCode, 0, winDry.stderr || winDry.stdout);
    assert.match(winDry.stdout, /\[Dry-Run\]/);
    assert.match(winDry.stdout, /SampleSeconds\s*:\s*10/);
    assert.match(winDry.stdout, /Interactive, Limited/);
    assert.equal(
      fs.existsSync(path.join(REPO_ROOT, '.local-logs', 'run-KidsGuard-UnitTest-DryWin.ps1')),
      false
    );

    const adbDry = await runProcess('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      WINDOWS_PS1,
      '-Action',
      'install',
      '-Bridge',
      'adb',
      '-Connect',
      '192.168.1.42:5555',
      '-TaskName',
      'KidsGuard-UnitTest-DryAdb',
      '-DryRun',
    ]);
    assert.equal(adbDry.exitCode, 0, adbDry.stderr || adbDry.stdout);
    assert.match(adbDry.stdout, /Connect\s*:\s*192\.168\.1\.42:5555/);
    assert.doesNotMatch(adbDry.stdout, /SampleSeconds/);

    // Negative / injection rejection checks
    const invalidCases = [
      ['-Action', 'install', '-Bridge', 'adb', '-Connect', '192.168.1.1:5555; calc.exe', '-DryRun'],
      ['-Action', 'install', '-Bridge', 'windows', '-Connect', '192.168.1.1:5555', '-DryRun'],
      ['-Action', 'install', '-TaskName', 'bad/name', '-DryRun'],
      ['-Action', 'install', '-IntervalSeconds', '10', '-DryRun'],
      ['-Action', 'install', '-SampleSeconds', '2', '-DryRun'],
      ['-Action', 'install', '-ApiUrl', 'ftp://127.0.0.1:3000', '-DryRun'],
    ];

    for (const badArgs of invalidCases) {
      const badRes = await runProcess('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        WINDOWS_PS1,
        ...badArgs,
      ]);
      assert.notEqual(
        badRes.exitCode,
        0,
        `Expected non-zero exit for invalid args: ${badArgs.join(' ')}`
      );
    }
  });
});

describe('macOS LaunchAgent & Linux systemd --user workflow templates & scripts', () => {
  it('uses LF line endings, strict bash safety, and never embeds token contents', () => {
    for (const scriptPath of [MACOS_SH, LINUX_SH]) {
      const raw = fs.readFileSync(scriptPath, 'utf8');
      assert.equal(raw.includes('\r\n'), false, `${path.basename(scriptPath)} must use LF line endings`);
      assert.match(raw, /^#!\/usr\/bin\/env bash\nset -euo pipefail/m);
      assert.equal(raw.includes('agentToken'), false);
      assert.doesNotMatch(raw, /\bsed\b/);
    }
  });

  it('renders com.kidsguard.desktop-bridge.plist.template into well-formed escaped XML without token leakage', () => {
    const template = fs.readFileSync(MACOS_PLIST_TEMPLATE, 'utf8');
    const xmlEscape = (v) =>
      String(v)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');

    const values = {
      __NODE_BIN__: '/opt/homebrew/bin/node',
      __BRIDGE_SCRIPT__: '/Users/Parent & Child/KidsGuard/server/src/scripts/desktop-bridge.js',
      __INTERVAL_SECONDS__: '300',
      __SAMPLE_SECONDS__: '15',
      __API_URL__: 'http://127.0.0.1:3000',
      __TOKEN_FILE__: '/Users/Parent & Child/KidsGuard/.local-desktop-agent-token.json',
      __SERVER_DIR__: '/Users/Parent & Child/KidsGuard/server',
      __LOG_OUT__: '/Users/Parent & Child/KidsGuard/.local-logs/macos-bridge.out.log',
      __LOG_ERR__: '/Users/Parent & Child/KidsGuard/.local-logs/macos-bridge.err.log',
      __PATH_ENV__: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    };

    let rendered = template;
    for (const [placeholder, val] of Object.entries(values)) {
      rendered = rendered.replaceAll(placeholder, xmlEscape(val));
    }

    assert.doesNotMatch(rendered, /__[A-Z0-9_]+__/);
    assert.match(rendered, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(rendered, /<!DOCTYPE plist PUBLIC/);
    assert.match(rendered, /<key>Label<\/key>\s*<string>com\.kidsguard\.desktop-bridge<\/string>/);
    assert.match(rendered, /<key>RunAtLoad<\/key>\s*<true\/>/);
    assert.match(rendered, /<key>KeepAlive<\/key>\s*<true\/>/);
    assert.match(rendered, /<key>StandardOutPath<\/key>\s*<string>[^<]*\.local-logs\/macos-bridge\.out\.log<\/string>/);
    assert.match(rendered, /<key>StandardErrorPath<\/key>\s*<string>[^<]*\.local-logs\/macos-bridge\.err\.log<\/string>/);
    assert.match(rendered, /Parent &amp; Child/);
    assert.equal(rendered.includes('Bearer '), false);
    assert.equal(rendered.includes('agentToken'), false);

    // Verify balanced XML tags (ignoring <?xml ...?>, <!DOCTYPE ...>, and self-closing <true/>)
    const tagMatches = [...rendered.matchAll(/<\/?([a-zA-Z]+)[^>]*>/g)];
    const stack = [];
    for (const match of tagMatches) {
      const full = match[0];
      const tag = match[1];
      if (full.endsWith('/>')) continue;
      if (full.startsWith('</')) {
        assert.equal(stack.pop(), tag, `Mismatched closing XML tag </${tag}>`);
      } else {
        stack.push(tag);
      }
    }
    assert.deepEqual(stack, [], 'Unclosed XML tags in rendered plist');
  });

  it('renders kidsguard-desktop-bridge.service.template into a valid systemd user unit without token leakage', () => {
    const template = fs.readFileSync(LINUX_SERVICE_TEMPLATE, 'utf8');
    const systemdEscape = (v) => String(v).replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%');

    const values = {
      __NODE_BIN__: '/usr/bin/node',
      __BRIDGE_SCRIPT__: '/home/parent/KidsGuard 100%/server/src/scripts/desktop-bridge.js',
      __INTERVAL_SECONDS__: '300',
      __SAMPLE_SECONDS__: '15',
      __API_URL__: 'http://127.0.0.1:3000',
      __TOKEN_FILE__: '/home/parent/KidsGuard 100%/.local-desktop-agent-token.json',
      __SERVER_DIR__: '/home/parent/KidsGuard 100%/server',
      __LOG_OUT__: '/home/parent/KidsGuard 100%/.local-logs/linux-bridge.out.log',
      __LOG_ERR__: '/home/parent/KidsGuard 100%/.local-logs/linux-bridge.err.log',
    };

    let rendered = template;
    for (const [placeholder, val] of Object.entries(values)) {
      const unquotedPathKey = placeholder === '__SERVER_DIR__' || placeholder.startsWith('__LOG_');
      rendered = rendered.replaceAll(
        placeholder,
        unquotedPathKey ? val.replaceAll('%', '%%') : systemdEscape(val)
      );
    }

    assert.doesNotMatch(rendered, /__[A-Z0-9_]+__/);
    assert.match(rendered, /^\[Unit\]/m);
    assert.match(rendered, /^\[Service\]/m);
    assert.match(rendered, /^\[Install\]/m);
    assert.match(rendered, /^WorkingDirectory=\/[^"]+$/m);
    assert.match(rendered, /^WorkingDirectory=\/home\/parent\/KidsGuard 100%%\/server$/m);
    assert.match(rendered, /^Restart=on-failure$/m);
    assert.match(rendered, /^RestartSec=15$/m);
    assert.match(rendered, /^ExecStart="\/usr\/bin\/node" ".*desktop-bridge\.js" --platform linux --watch 300 --sample 15 --api "http:\/\/127\.0\.0\.1:3000" --token-file ".*100%%\/\.local-desktop-agent-token\.json"$/m);
    assert.match(rendered, /^StandardOutput=append:.*\.local-logs\/linux-bridge\.out\.log$/m);
    assert.match(rendered, /^StandardError=append:.*\.local-logs\/linux-bridge\.err\.log$/m);
    assert.match(rendered, /^WantedBy=default\.target$/m);
    assert.equal(rendered.includes('Bearer '), false);
    assert.equal(rendered.includes('agentToken'), false);
  });

  it('passes bash syntax check and safe --dry-run rendering when bash is installed', async () => {
    const bashBin = findRealBash();
    if (!bashBin) return;

    const macSyntax = await runProcess(bashBin, ['-n', MACOS_SH]);
    assert.equal(macSyntax.exitCode, 0, macSyntax.stderr);

    const linSyntax = await runProcess(bashBin, ['-n', LINUX_SH]);
    assert.equal(linSyntax.exitCode, 0, linSyntax.stderr);

    // Explicitly test XML special chars (&, <) to catch Bash 5.2 patsub_replacement bugs!
    const macDry = await runProcess(bashBin, [
      MACOS_SH,
      'install',
      '--dry-run',
      '--token-file',
      '/tmp/A&B<C>/.local-desktop-agent-token.json',
    ]);
    assert.equal(macDry.exitCode, 0, macDry.stderr || macDry.stdout);
    assert.match(macDry.stdout, /A&amp;B&lt;C&gt;/);
    assert.doesNotMatch(macDry.stdout, /__[A-Z0-9_]+__/);

    // Explicitly test systemd % escaping and unquoted WorkingDirectory= in --dry-run
    const linDry = await runProcess(bashBin, [
      LINUX_SH,
      'install',
      '--dry-run',
      '--token-file',
      '/tmp/100%safe/.local-desktop-agent-token.json',
    ]);
    assert.equal(linDry.exitCode, 0, linDry.stderr || linDry.stdout);
    assert.match(linDry.stdout, /100%%safe/);
    assert.match(linDry.stdout, /^WorkingDirectory=\/[^"\r\n]+$/m);
    assert.doesNotMatch(linDry.stdout, /__[A-Z0-9_]+__/);
  });
});

describe('server/package.json & .gitignore workflow wiring', () => {
  it('registers workflow:init, workflow:windows, workflow:gates, and ext:package scripts', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'server', 'package.json'), 'utf8'));
    assert.equal(pkg.scripts['workflow:init'], 'node ../scripts/workflows/bootstrap-local.mjs');
    assert.equal(
      pkg.scripts['workflow:windows'],
      'powershell.exe -NoProfile -ExecutionPolicy Bypass -File ../scripts/workflows/windows-autostart.ps1'
    );
    assert.equal(pkg.scripts['workflow:gates'], 'node ../scripts/verify-static-gates.mjs');
    assert.equal(pkg.scripts['ext:package'], 'node ../scripts/package-extension.mjs');
    // Existing scripts untouched
    assert.equal(pkg.scripts['dev:stack'], 'node src/scripts/dev-local.js --with-client');
    assert.equal(pkg.scripts['windows:sync'], 'node src/scripts/windows-bridge.js');
  });

  it('gitignores .local-logs/, dist/, and .env', () => {
    const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
    const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
    assert.ok(lines.includes('.local-logs/'));
    assert.ok(lines.includes('dist/'));
    assert.ok(lines.includes('.env'));
    assert.ok(lines.includes('!.env.example'));
  });
});
