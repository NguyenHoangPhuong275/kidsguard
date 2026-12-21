import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  computeWebhookSignature,
  sendWebhookAlert,
  testWebhookConnection,
} from '../../server/src/connectors/webhook.js';
import { ingestUsageBodySchema } from '../../server/src/schemas/usage.js';
import { parseIosShortcutsJson } from '../../server/src/scripts/ios-bridge.js';
import { validateAndNormalizeUsageIngestion } from '../../server/src/services/usage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const WORKFLOWS_DIR = path.join(REPO_ROOT, 'workflows');

const serverRequire = createRequire(path.join(REPO_ROOT, 'server', 'package.json'));
const Ajv = serverRequire('ajv');
const Ajv2020 = serverRequire('ajv/dist/2020');

const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function createAjv2020Validator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addFormat('date-time', {
    type: 'string',
    validate: (val) => ISO_DATETIME_RE.test(val) && Number.isFinite(Date.parse(val)),
  });
  return ajv;
}

async function startWebhookCaptureServer() {
  const captured = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = JSON.parse(rawBody);
      } catch {
        json = null;
      }
      captured.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        rawBody,
        json,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/webhook/kidsguard-alerts`,
    captured,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function runN8nCodeNode(jsCode, { items, env = {} }) {
  const fn = new Function('require', '$input', '$env', jsCode);
  const $input = {
    all: () => items,
    first: () => items[0],
  };
  return fn(serverRequire, $input, env);
}

const TEST_WEBHOOK_SECRET = 'kg_live_test_signing_secret_32bytes_minimum_value';

const REAL_ALERT_FIXTURES = [
  {
    name: 'blocked_app_used (critical)',
    alert: {
      id: '101',
      child_id: '7',
      device_id: '14',
      rule_id: '9',
      type: 'blocked_app_used',
      severity: 'critical',
      message: 'Bé Minh đã mở ứng dụng cần cảnh báo TikTok (12 phút) trong ngày 2026-12-21.',
      metadata: {
        date: '2026-12-21',
        package_name: 'com.zhiliaoapp.musically',
        app_name: 'TikTok',
        used_seconds: 720,
      },
      created_at: '2026-12-21T03:29:55.000Z',
    },
    context: { childName: 'Bé Minh' },
  },
  {
    name: 'daily_limit_exceeded (warning, multi-device null device_id)',
    alert: {
      id: '102',
      child_id: '7',
      device_id: null,
      rule_id: '10',
      type: 'daily_limit_exceeded',
      severity: 'warning',
      message: 'Bé Minh đã dùng 2 giờ 15 phút trong ngày 2026-12-21, vượt giới hạn 120 phút.',
      metadata: {
        date: '2026-12-21',
        used_seconds: 8100,
        limit_minutes: 120,
      },
      created_at: '2026-12-21T03:30:00.000Z',
    },
    context: { childName: 'Bé Minh' },
  },
  {
    name: 'app_limit_exceeded (warning)',
    alert: {
      id: '103',
      child_id: '7',
      device_id: '14',
      rule_id: '11',
      type: 'app_limit_exceeded',
      severity: 'warning',
      message: 'Bé Minh đã dùng YouTube (1 giờ 10 phút), vượt giới hạn 60 phút trong ngày 2026-12-21.',
      metadata: {
        date: '2026-12-21',
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        used_seconds: 4200,
        limit_minutes: 60,
      },
      created_at: '2026-12-21T03:30:02.000Z',
    },
    context: { childName: 'Bé Minh' },
  },
  {
    name: 'device_offline (warning, null rule_id)',
    alert: {
      id: '104',
      child_id: '7',
      device_id: '14',
      rule_id: null,
      type: 'device_offline',
      severity: 'warning',
      message: 'Thiết bị Galaxy A54 của Bé Minh đã ngừng đồng bộ hơn 26 giờ.',
      metadata: {
        date: '2026-12-21',
        device_name: 'Galaxy A54',
        platform: 'android',
        last_seen_at: '2026-12-20T01:15:00.000Z',
        offline_hours_threshold: 24,
      },
      created_at: '2026-12-21T03:30:05.000Z',
    },
    context: { childName: 'Bé Minh' },
  },
];

describe('External Automation Workflows (real webhook.js & schemas/usage.js verification)', () => {
  let captureSrv;
  let capturedTestReq;
  let capturedAlertReqs;
  let capturedUnsignedReq;
  let capturedStalePastReq;
  let capturedStaleFutureReq;
  let capturedHtmlEscapeReq;
  let capturedMinimalAlertReq;

  before(async () => {
    captureSrv = await startWebhookCaptureServer();
    const commonOpts = {
      requireHttps: false,
      allowPrivateNetwork: true,
      allowLoopback: true,
    };

    const testRes = await testWebhookConnection(
      { config: { url: captureSrv.url }, secret: TEST_WEBHOOK_SECRET, name: 'n8n Gia đình' },
      { ...commonOpts, now: new Date() }
    );
    assert.equal(testRes.ok, true, `Expected testWebhookConnection ok: ${testRes.message}`);
    capturedTestReq = captureSrv.captured.at(-1);

    capturedAlertReqs = [];
    for (const fixture of REAL_ALERT_FIXTURES) {
      const alertRes = await sendWebhookAlert(
        {
          config: { url: captureSrv.url },
          secret: TEST_WEBHOOK_SECRET,
          alert: fixture.alert,
          context: fixture.context,
        },
        { ...commonOpts, now: new Date() }
      );
      assert.equal(alertRes.ok, true, `Expected sendWebhookAlert ok for ${fixture.name}`);
      capturedAlertReqs.push({ fixture, req: captureSrv.captured.at(-1) });
    }

    const unsignedRes = await sendWebhookAlert(
      {
        config: { url: captureSrv.url },
        secret: null,
        alert: REAL_ALERT_FIXTURES[0].alert,
        context: REAL_ALERT_FIXTURES[0].context,
      },
      { ...commonOpts, now: new Date() }
    );
    assert.equal(unsignedRes.ok, true);
    capturedUnsignedReq = captureSrv.captured.at(-1);

    const stalePastRes = await sendWebhookAlert(
      {
        config: { url: captureSrv.url },
        secret: TEST_WEBHOOK_SECRET,
        alert: REAL_ALERT_FIXTURES[0].alert,
        context: REAL_ALERT_FIXTURES[0].context,
      },
      { ...commonOpts, now: new Date(Date.now() - 310 * 1000) }
    );
    assert.equal(stalePastRes.ok, true);
    capturedStalePastReq = captureSrv.captured.at(-1);

    const staleFutureRes = await sendWebhookAlert(
      {
        config: { url: captureSrv.url },
        secret: TEST_WEBHOOK_SECRET,
        alert: REAL_ALERT_FIXTURES[0].alert,
        context: REAL_ALERT_FIXTURES[0].context,
      },
      { ...commonOpts, now: new Date(Date.now() + 310 * 1000) }
    );
    assert.equal(staleFutureRes.ok, true);
    capturedStaleFutureReq = captureSrv.captured.at(-1);

    const htmlEscapeRes = await sendWebhookAlert(
      {
        config: { url: captureSrv.url },
        secret: TEST_WEBHOOK_SECRET,
        alert: {
          ...REAL_ALERT_FIXTURES[0].alert,
          id: '105',
          message: 'Mở <script> & "App" cần cảnh báo.',
        },
        context: { childName: 'Bé <An> & Bình' },
      },
      { ...commonOpts, now: new Date() }
    );
    assert.equal(htmlEscapeRes.ok, true);
    capturedHtmlEscapeReq = captureSrv.captured.at(-1);

    const minimalRes = await sendWebhookAlert(
      {
        config: { url: captureSrv.url },
        secret: TEST_WEBHOOK_SECRET,
        alert: {
          type: 'daily_limit_exceeded',
          severity: 'info',
          message: 'Thông báo tối giản.',
        },
      },
      { ...commonOpts, now: new Date() }
    );
    assert.equal(minimalRes.ok, true);
    capturedMinimalAlertReq = captureSrv.captured.at(-1);
  });

  after(async () => {
    if (captureSrv) {
      await captureSrv.close();
    }
  });

  // ==========================================================================
  // 1. n8n Workflow JSON + Live Execution of Extracted Code Node JS
  // ==========================================================================

  describe('workflows/n8n-kidsguard-alerts.json', () => {
    const workflowPath = path.join(WORKFLOWS_DIR, 'n8n-kidsguard-alerts.json');
    const workflow = JSON.parse(fs.readFileSync(workflowPath, 'utf8'));

    it('has valid importable n8n workflow structure, nodes, Switch routing, and intact graph connections', () => {
      assert.equal(typeof workflow.name, 'string');
      assert.ok(Array.isArray(workflow.nodes) && workflow.nodes.length >= 8);
      assert.equal(typeof workflow.connections, 'object');
      assert.equal(workflow.settings?.executionOrder, 'v1');

      const nodeByName = new Map(workflow.nodes.map((n) => [n.name, n]));
      assert.equal(nodeByName.size, workflow.nodes.length, 'Node names must be unique');

      const webhookNode = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.webhook');
      assert.ok(webhookNode, 'Missing n8n Webhook node');
      assert.equal(webhookNode.parameters.httpMethod, 'POST');
      assert.equal(webhookNode.parameters.path, 'kidsguard-alerts');
      assert.equal(webhookNode.parameters.options?.rawBody, true);
      assert.equal(webhookNode.parameters.responseMode, 'responseNode');

      const codeNode = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.code');
      assert.ok(codeNode, 'Missing HMAC verification Code node');
      assert.match(codeNode.parameters.jsCode, /createHmac\(['"]sha256['"]/);
      assert.match(codeNode.parameters.jsCode, /timingSafeEqual/);
      assert.match(codeNode.parameters.jsCode, /300/);

      const switchNode = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.switch');
      assert.ok(switchNode, 'Missing Switch node');
      const outputKeys = switchNode.parameters.rules.values.map((r) => r.outputKey);
      assert.deepEqual(outputKeys, ['critical', 'warning', 'info', 'connector.test']);

      const telegramNodes = workflow.nodes.filter((n) => n.type === 'n8n-nodes-base.telegram');
      assert.ok(telegramNodes.length >= 2, 'Expected Telegram nodes for critical and warning');

      const escalationNode = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.emailSend');
      assert.ok(escalationNode, 'Missing SMTP email escalation node');
      // Downstream of Telegram node: must reference the HMAC Code node explicitly, never $json.alert
      assert.match(
        escalationNode.parameters.subject,
        /\$\('Xác thực chữ ký HMAC-SHA256'\)\.item\.json\.alert/
      );
      assert.match(
        escalationNode.parameters.text,
        /\$\('Xác thực chữ ký HMAC-SHA256'\)\.item\.json\.alert/
      );
      assert.equal(/\$json\.alert\b/.test(escalationNode.parameters.subject), false);
      assert.equal(/\$json\.alert\b/.test(escalationNode.parameters.text), false);

      const respondNode = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.respondToWebhook');
      assert.ok(respondNode, 'Missing Respond to Webhook node');
      assert.equal(respondNode.parameters.options?.responseCode, 200);
      assert.match(
        respondNode.parameters.responseBody,
        /\$\('Xác thực chữ ký HMAC-SHA256'\)\.item\.json\.event/
      );
      assert.match(
        respondNode.parameters.responseBody,
        /\$\('Xác thực chữ ký HMAC-SHA256'\)\.item\.json\.routeKey/
      );
      assert.equal(/\$json\.(?:event|routeKey)\b/.test(respondNode.parameters.responseBody), false);

      // Verify every connection edge points to an existing node
      for (const [sourceName, edgeDef] of Object.entries(workflow.connections)) {
        assert.ok(nodeByName.has(sourceName), `Connection source "${sourceName}" not found`);
        for (const branch of edgeDef.main || []) {
          for (const target of branch) {
            assert.ok(nodeByName.has(target.node), `Connection target "${target.node}" not found`);
          }
        }
      }
    });

    it('executes extracted Code node JS against REAL webhook.js signed payloads (accepts valid, rejects tampered/stale/missing)', () => {
      const codeNode = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.code');
      const jsCode = codeNode.parameters.jsCode;
      const env = { KIDSGUARD_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET };

      // 1. Sanity-check real signature produced by webhook.js matches computeWebhookSignature
      for (const { req } of capturedAlertReqs) {
        const expectedSig = computeWebhookSignature(
          req.rawBody,
          req.headers['x-kidsguard-timestamp'],
          TEST_WEBHOOK_SECRET
        );
        assert.equal(req.headers['x-kidsguard-signature'], expectedSig);
      }

      // 2. Valid signed alert.created (all 4 real alert types, via rawBody string)
      for (const { fixture, req } of capturedAlertReqs) {
        const output = runN8nCodeNode(jsCode, {
          items: [{ json: { headers: req.headers, body: req.json, rawBody: req.rawBody } }],
          env,
        });
        assert.equal(output.length, 1);
        assert.equal(output[0].json.verified, true);
        assert.equal(output[0].json.event, 'alert.created');
        assert.equal(output[0].json.routeKey, fixture.alert.severity);
        assert.equal(output[0].json.severity, fixture.alert.severity);
        assert.equal(output[0].json.alertType, fixture.alert.type);
        assert.ok(typeof output[0].json.alertTypeLabel === 'string' && output[0].json.alertTypeLabel.length > 0);
        assert.equal(output[0].json.childName, 'Bé Minh');
        assert.equal(output[0].json.alert.id, fixture.alert.id);
        assert.match(output[0].json.telegramHtml, /<b>\[(?:KHẨN CẤP|CẢNH BÁO|THÔNG BÁO)\] KidsGuard/);
      }

      // 3. Valid signed alert.created via n8n binary.data base64 rawBody representation
      const critReq = capturedAlertReqs[0].req;
      const binaryOut = runN8nCodeNode(jsCode, {
        items: [
          {
            json: { headers: critReq.headers, body: critReq.json },
            binary: { data: { data: Buffer.from(critReq.rawBody, 'utf8').toString('base64') } },
          },
        ],
        env,
      });
      assert.equal(binaryOut[0].json.verified, true);
      assert.equal(binaryOut[0].json.routeKey, 'critical');

      // 4. Valid signed connector.test
      const testOut = runN8nCodeNode(jsCode, {
        items: [
          {
            json: {
              headers: capturedTestReq.headers,
              body: capturedTestReq.json,
              rawBody: capturedTestReq.rawBody,
            },
          },
        ],
        env,
      });
      assert.equal(testOut.length, 1);
      assert.equal(testOut[0].json.verified, true);
      assert.equal(testOut[0].json.event, 'connector.test');
      assert.equal(testOut[0].json.routeKey, 'connector.test');
      assert.equal(testOut[0].json.connector.name, 'n8n Gia đình');

      // 5. Reject tampered rawBody
      const tamperedRawBody = critReq.rawBody.replace('TikTok', 'Roblox');
      assert.notEqual(tamperedRawBody, critReq.rawBody);
      assert.throws(
        () =>
          runN8nCodeNode(jsCode, {
            items: [{ json: { headers: critReq.headers, rawBody: tamperedRawBody } }],
            env,
          }),
        /Chữ ký X-KidsGuard-Signature không khớp/
      );

      // 6. Reject wrong secret
      assert.throws(
        () =>
          runN8nCodeNode(jsCode, {
            items: [{ json: { headers: critReq.headers, rawBody: critReq.rawBody } }],
            env: { KIDSGUARD_WEBHOOK_SECRET: 'wrong_secret_value_for_rejection_test' },
          }),
        /Chữ ký X-KidsGuard-Signature không khớp/
      );

      // 7. Reject stale timestamp > 300s in the past (real webhook.js signed request)
      assert.throws(
        () =>
          runN8nCodeNode(jsCode, {
            items: [
              {
                json: {
                  headers: capturedStalePastReq.headers,
                  rawBody: capturedStalePastReq.rawBody,
                },
              },
            ],
            env,
          }),
        /chống phát lại/
      );

      // 8. Reject timestamp > 300s in the future (real webhook.js signed request)
      assert.throws(
        () =>
          runN8nCodeNode(jsCode, {
            items: [
              {
                json: {
                  headers: capturedStaleFutureReq.headers,
                  rawBody: capturedStaleFutureReq.rawBody,
                },
              },
            ],
            env,
          }),
        /chống phát lại/
      );

      // 9. Reject missing signature header (real unsigned webhook.js request)
      assert.throws(
        () =>
          runN8nCodeNode(jsCode, {
            items: [
              {
                json: {
                  headers: capturedUnsignedReq.headers,
                  rawBody: capturedUnsignedReq.rawBody,
                },
              },
            ],
            env,
          }),
        /X-KidsGuard-Signature/
      );

      // 10. Reject mismatched X-KidsGuard-Event header vs body event
      assert.throws(
        () =>
          runN8nCodeNode(jsCode, {
            items: [
              {
                json: {
                  headers: {
                    ...critReq.headers,
                    'x-kidsguard-event': 'connector.test',
                  },
                  rawBody: critReq.rawBody,
                },
              },
            ],
            env,
          }),
        /X-KidsGuard-Event không khớp/
      );

      // 11. HTML-escapes special characters in telegramHtml to prevent Telegram HTML parse breakage
      const escOut = runN8nCodeNode(jsCode, {
        items: [
          {
            json: {
              headers: capturedHtmlEscapeReq.headers,
              body: capturedHtmlEscapeReq.json,
              rawBody: capturedHtmlEscapeReq.rawBody,
            },
          },
        ],
        env,
      });
      assert.equal(escOut[0].json.verified, true);
      assert.equal(escOut[0].json.telegramHtml.includes('<script>'), false);
      assert.ok(escOut[0].json.telegramHtml.includes('&lt;script&gt;'));
      assert.ok(escOut[0].json.telegramHtml.includes('Bé &lt;An&gt; &amp; Bình'));
    });
  });

  // ==========================================================================
  // 2. Home Assistant Automation YAML
  // ==========================================================================

  describe('workflows/home-assistant-kidsguard.yaml', () => {
    const yamlPath = path.join(WORKFLOWS_DIR, 'home-assistant-kidsguard.yaml');
    const yamlText = fs.readFileSync(yamlPath, 'utf8');

    it('has clean YAML structure, exact webhook trigger, notification targets, and all 4 real alert types', () => {
      assert.equal(yamlText.includes('\t'), false, 'YAML must use spaces, never tabs');

      // Validate indentation uses multiples of 2 spaces on non-empty, non-comment lines
      for (const [idx, line] of yamlText.split(/\r?\n/).entries()) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const leadingSpaces = line.match(/^ */)[0].length;
        // Continuation lines inside folded scalars (>-, ") may align on odd columns, so check YAML key lines
        if (/^ *-?\s*[a-zA-Z0-9_]+:/.test(line)) {
          assert.equal(
            leadingSpaces % 2,
            0,
            `Odd indentation at line ${idx + 1}: ${line}`
          );
        }
      }

      // Required Home Assistant trigger & routing keys
      assert.match(yamlText, /^- id:\s*kidsguard_parent_alerts_webhook$/m);
      assert.match(yamlText, /^\s+-\s*platform:\s*webhook$/m);
      assert.match(yamlText, /^\s+webhook_id:\s*kidsguard_parent_alerts$/m);
      assert.match(yamlText, /^\s+allowed_methods:\s*\r?\n\s+-\s*POST$/m);
      assert.match(yamlText, /^\s+local_only:\s*false$/m);
      assert.match(yamlText, /trigger\.json\.get\('source'\)\s*==\s*'kidsguard'/);
      assert.match(yamlText, /^\s+- choose:$/m);

      // Required notification targets
      assert.match(yamlText, /service:\s*notify\.mobile_app_parent_phone/);
      assert.match(yamlText, /service:\s*persistent_notification\.create/);

      // All 4 real alert types + connector.test
      for (const expectedType of [
        'connector.test',
        'daily_limit_exceeded',
        'app_limit_exceeded',
        'blocked_app_used',
        'device_offline',
      ]) {
        assert.ok(
          yamlText.includes(`'${expectedType}'`),
          `Home Assistant YAML missing route for ${expectedType}`
        );
      }
    });

    it('references ONLY real top-level, alert, connector, and metadata fields emitted by webhook.js', () => {
      const realTestKeys = new Set(Object.keys(capturedTestReq.json));
      const realConnectorKeys = new Set(Object.keys(capturedTestReq.json.connector));
      const realAlertTopKeys = new Set(Object.keys(capturedAlertReqs[0].req.json));
      const realAlertKeys = new Set(Object.keys(capturedAlertReqs[0].req.json.alert));
      const realMetadataKeys = new Set();
      for (const { req } of capturedAlertReqs) {
        for (const k of Object.keys(req.json.alert.metadata)) {
          realMetadataKeys.add(k);
        }
      }

      const validTopKeys = new Set([...realTestKeys, ...realAlertTopKeys]);
      for (const m of yamlText.matchAll(/trigger\.json\.get\('([a-z0-9_]+)'/g)) {
        assert.ok(validTopKeys.has(m[1]), `Unknown top-level field in YAML: ${m[1]}`);
      }
      for (const m of yamlText.matchAll(/get\('connector',\s*\{\}\)\.get\('([a-z0-9_]+)'/g)) {
        assert.ok(realConnectorKeys.has(m[1]), `Unknown connector field in YAML: ${m[1]}`);
      }
      for (const m of yamlText.matchAll(/get\('alert',\s*\{\}\)\.get\('([a-z0-9_]+)'/g)) {
        assert.ok(realAlertKeys.has(m[1]), `Unknown alert field in YAML: ${m[1]}`);
      }
      for (const m of yamlText.matchAll(/get\('metadata',\s*\{\}\)\.get\('([a-z0-9_]+)'/g)) {
        assert.ok(realMetadataKeys.has(m[1]), `Unknown metadata field in YAML: ${m[1]}`);
      }
    });
  });

  // ==========================================================================
  // 3. iOS Apple Shortcuts Sync Blueprint & Sample Payload
  // ==========================================================================

  describe('workflows/ios-shortcut-sync.json', () => {
    const iosPath = path.join(WORKFLOWS_DIR, 'ios-shortcut-sync.json');
    const blueprint = JSON.parse(fs.readFileSync(iosPath, 'utf8'));

    it('contains complete daily 21:00 Apple Shortcuts automation steps matching ios-bridge.js', () => {
      assert.equal(blueprint.platform, 'ios');
      assert.equal(blueprint.request?.method, 'POST');
      assert.equal(blueprint.request?.path, '/api/usage');
      assert.equal(blueprint.request?.headers?.Authorization, 'Bearer <AGENT_TOKEN>');
      assert.equal(blueprint.personal_automation?.schedule_time, '21:00');
      assert.equal(blueprint.personal_automation?.repeat, 'Daily');

      const actionNames = blueprint.shortcut_actions.map((a) => a.action);
      assert.ok(actionNames.includes('Get Battery Level'));
      assert.ok(actionNames.includes('Get Current Date'));
      assert.ok(actionNames.includes('Format Date'));
      assert.ok(actionNames.includes('Get Contents of URL'));
    });

    it('validates sample_payload 100% against real ingestUsageBodySchema, validateAndNormalizeUsageIngestion, and parseIosShortcutsJson', () => {
      const sample = blueprint.sample_payload;
      assert.ok(sample && typeof sample === 'object');

      // Body size strictly below Fastify 64 KiB bodyLimit
      assert.ok(Buffer.byteLength(JSON.stringify(sample), 'utf8') < 64 * 1024);

      // 1. Real AJV validation with coerceTypes: false & removeAdditional: false (same as server/src/index.js)
      const ajv = new Ajv({ allErrors: true, coerceTypes: false, removeAdditional: false });
      const validateBody = ajv.compile(ingestUsageBodySchema);
      const schemaOk = validateBody(sample);
      assert.equal(
        schemaOk,
        true,
        `sample_payload failed ingestUsageBodySchema: ${JSON.stringify(validateBody.errors)}`
      );

      // 2. Real service validator at sample's own reported_at clock
      const normalized = validateAndNormalizeUsageIngestion(sample, {
        timeZone: 'Asia/Ho_Chi_Minh',
        now: new Date(sample.reported_at),
      });
      assert.equal(normalized.batteryLevel, sample.battery_level);
      assert.equal(normalized.isCharging, sample.is_charging);
      assert.equal(normalized.osVersion, sample.os_version);
      assert.equal(normalized.agentVersion, sample.agent_version);
      assert.equal(normalized.snapshots.length, sample.snapshots.length);

      // 3. Real service validator refreshed to live current clock
      const liveNow = new Date();
      const liveDate = liveNow.toISOString().slice(0, 10);
      const refreshedSample = {
        ...sample,
        reported_at: liveNow.toISOString(),
        snapshots: sample.snapshots.map((s) => ({ ...s, date: liveDate })),
      };
      assert.equal(validateBody(refreshedSample), true);
      const normalizedLive = validateAndNormalizeUsageIngestion(refreshedSample, {
        timeZone: 'Asia/Ho_Chi_Minh',
        now: liveNow,
      });
      assert.equal(normalizedLive.snapshots.length, sample.snapshots.length);

      // 4. Compatible with ios-bridge.js --import JSON parser as well
      const imported = parseIosShortcutsJson(sample, {
        timeZone: 'Asia/Ho_Chi_Minh',
        now: new Date(sample.reported_at),
      });
      assert.equal(imported.snapshots.length, sample.snapshots.length);
      assert.equal(imported.metadata.battery.battery_level, sample.battery_level);
      assert.equal(imported.metadata.battery.is_charging, sample.is_charging);
      assert.equal(imported.metadata.osVersion, sample.os_version);
    });
  });

  // ==========================================================================
  // 4. Draft 2020-12 Outbound Webhook Payload JSON Schema
  // ==========================================================================

  describe('workflows/webhook-payload-schema.json', () => {
    const schemaPath = path.join(WORKFLOWS_DIR, 'webhook-payload-schema.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));

    it('compiles as Draft 2020-12 and validates real webhook.js connector.test, alert.created payloads, and HTTP headers', () => {
      assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');

      const ajv = createAjv2020Validator();
      const validatePayload = ajv.compile(schema);
      const validateHeaders = ajv.compile({
        $schema: schema.$schema,
        $defs: schema.$defs,
        $ref: '#/$defs/WebhookHeaders',
      });

      // Validate schema's own documented examples
      assert.ok(Array.isArray(schema.examples) && schema.examples.length >= 2);
      for (const ex of schema.examples) {
        assert.equal(
          validatePayload(ex),
          true,
          `Schema example failed validation: ${JSON.stringify(validatePayload.errors)}`
        );
      }

      // Validate REAL connector.test payload & headers captured from webhook.js
      assert.equal(
        validatePayload(capturedTestReq.json),
        true,
        `Real connector.test failed schema: ${JSON.stringify(validatePayload.errors)}`
      );
      assert.equal(
        validateHeaders(capturedTestReq.headers),
        true,
        `Real connector.test headers failed schema: ${JSON.stringify(validateHeaders.errors)}`
      );

      // Validate ALL 4 REAL alert.created payloads & headers captured from webhook.js
      for (const { fixture, req } of capturedAlertReqs) {
        assert.equal(
          validatePayload(req.json),
          true,
          `Real ${fixture.name} failed schema: ${JSON.stringify(validatePayload.errors)}`
        );
        assert.equal(
          validateHeaders(req.headers),
          true,
          `Real ${fixture.name} headers failed schema: ${JSON.stringify(validateHeaders.errors)}`
        );
      }

      // Validate minimal nullable alert.created (null id/child_id/child_name/device_id/rule_id, empty metadata)
      assert.equal(
        validatePayload(capturedMinimalAlertReq.json),
        true,
        `Minimal alert.created failed schema: ${JSON.stringify(validatePayload.errors)}`
      );

      // Validate unsigned headers (x-kidsguard-signature omitted when no secret)
      assert.equal(capturedUnsignedReq.headers['x-kidsguard-signature'], undefined);
      assert.equal(
        validateHeaders(capturedUnsignedReq.headers),
        true,
        `Unsigned headers failed schema: ${JSON.stringify(validateHeaders.errors)}`
      );

      // Negative cases must be rejected by the schema
      assert.equal(
        validatePayload({ ...capturedTestReq.json, event: 'unknown.event' }),
        false
      );
      assert.equal(
        validatePayload({ ...capturedTestReq.json, source: 'other' }),
        false
      );
      assert.equal(
        validatePayload({ ...capturedTestReq.json, unexpected_extra: true }),
        false
      );
      assert.equal(
        validatePayload({
          ...capturedAlertReqs[0].req.json,
          alert: { ...capturedAlertReqs[0].req.json.alert, severity: 'urgent' },
        }),
        false
      );
      assert.equal(
        validatePayload({
          ...capturedAlertReqs[0].req.json,
          alert: { ...capturedAlertReqs[0].req.json.alert, type: 'invalid_type' },
        }),
        false
      );
      assert.equal(
        validateHeaders({
          ...capturedTestReq.headers,
          'x-kidsguard-signature': 'md5=notvalid',
        }),
        false
      );

      // Verify HMAC documentation & verification snippets exist and execute cleanly against real webhook.js requests
      assert.equal(schema['x-kidsguard']?.hmac?.algorithm, 'HMAC-SHA256');
      assert.equal(schema['x-kidsguard']?.hmac?.header, 'X-KidsGuard-Signature');
      assert.equal(schema['x-kidsguard']?.hmac?.signed_input, '${timestamp}.${rawBody}');
      const nodeSnippet = schema['x-kidsguard']?.verification_snippets?.nodejs || '';
      const pythonSnippet = schema['x-kidsguard']?.verification_snippets?.python || '';
      assert.match(nodeSnippet, /timingSafeEqual/);
      assert.match(pythonSnippet, /import .*re/);
      assert.match(pythonSnippet, /re\.fullmatch\(r'\[0-9\]\{10,12\}'/);
      assert.match(pythonSnippet, /re\.fullmatch\(r'sha256=\[0-9a-f\]\{64\}'/);
      assert.match(pythonSnippet, /compare_digest/);
      assert.equal(/\.isdigit\(/.test(pythonSnippet), false);

      // Execute the documented Node.js snippet directly against real webhook.js captured requests
      const executableBody = nodeSnippet
        .replace(/^import crypto from 'node:crypto';\s*/m, '')
        .replace(/^export function verifyKidsGuardWebhook/m, 'function verifyKidsGuardWebhook')
        .concat('\nreturn verifyKidsGuardWebhook;');
      const verifyFn = new Function('crypto', executableBody)(serverRequire('node:crypto'));

      const validReq = capturedAlertReqs[0].req;
      assert.equal(
        verifyFn({
          rawBody: validReq.rawBody,
          timestamp: validReq.headers['x-kidsguard-timestamp'],
          signature: validReq.headers['x-kidsguard-signature'],
          secret: TEST_WEBHOOK_SECRET,
        }),
        true
      );
      assert.equal(
        verifyFn({
          rawBody: validReq.rawBody.replace('TikTok', 'Tampered'),
          timestamp: validReq.headers['x-kidsguard-timestamp'],
          signature: validReq.headers['x-kidsguard-signature'],
          secret: TEST_WEBHOOK_SECRET,
        }),
        false
      );
      assert.equal(
        verifyFn({
          rawBody: capturedStalePastReq.rawBody,
          timestamp: capturedStalePastReq.headers['x-kidsguard-timestamp'],
          signature: capturedStalePastReq.headers['x-kidsguard-signature'],
          secret: TEST_WEBHOOK_SECRET,
        }),
        false
      );
    });
  });

  // ==========================================================================
  // 5. Operational README Index
  // ==========================================================================

  describe('workflows/README.md', () => {
    it('indexes all repo CI/CD, cross-OS daemon, extension packaging, and external automation workflows', () => {
      const readme = fs.readFileSync(path.join(WORKFLOWS_DIR, 'README.md'), 'utf8');
      for (const expectedRef of [
        '.github/workflows/ci.yml',
        '.github/workflows/release-extension.yml',
        '.github/workflows/security-audit.yml',
        'npm run workflow:init',
        'npm run workflow:gates',
        'npm run workflow:windows',
        'scripts/workflows/install-macos.sh',
        'launchd',
        'scripts/workflows/install-linux.sh',
        'systemd',
        'npm run ext:package',
        'workflows/n8n-kidsguard-alerts.json',
        'workflows/home-assistant-kidsguard.yaml',
        'workflows/ios-shortcut-sync.json',
        'workflows/webhook-payload-schema.json',
        'X-KidsGuard-Signature',
      ]) {
        assert.ok(readme.includes(expectedRef), `workflows/README.md missing reference: ${expectedRef}`);
      }
    });
  });
});
