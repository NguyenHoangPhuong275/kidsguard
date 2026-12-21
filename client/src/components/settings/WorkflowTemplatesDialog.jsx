import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Icon } from '../ui/Icon.jsx';
import { useToast } from '../ui/Toast.jsx';

const COPIED_RESET_MS = 2000;

const N8N_WORKFLOW_PATH = 'workflows/n8n-kidsguard-alerts.json';
const HA_WORKFLOW_PATH = 'workflows/home-assistant-kidsguard.yaml';
const IOS_WORKFLOW_PATH = 'workflows/ios-shortcut-sync.json';
const IOS_SHORTCUT_CMD = 'npm run ios:sync -- --print-shortcut';

const BACKGROUND_COMMANDS = [
  {
    id: 'windows-install',
    label: 'Windows Task Scheduler (chạy trong thư mục server)',
    command: 'npm run workflow:windows -- -Action install',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh tự chạy nền Windows.',
  },
  {
    id: 'workflow-init',
    label: 'Khởi tạo môi trường cục bộ (chạy trong thư mục server)',
    command: 'npm run workflow:init',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh khởi tạo môi trường.',
  },
  {
    id: 'ext-package',
    label: 'Đóng gói tiện ích trình duyệt (chạy trong thư mục server)',
    command: 'npm run ext:package',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh đóng gói tiện ích trình duyệt.',
  },
  {
    id: 'macos-install',
    label: 'macOS LaunchAgent (chạy từ thư mục gốc)',
    command: 'bash scripts/workflows/install-macos.sh install',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh tự chạy nền macOS.',
  },
  {
    id: 'linux-install',
    label: 'Linux systemd người dùng (chạy từ thư mục gốc)',
    command: 'bash scripts/workflows/install-linux.sh install',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh tự chạy nền Linux.',
  },
];

const BACKGROUND_STEPS = [
  {
    lead: 'Khởi tạo môi trường một lần:',
    body: 'Chạy npm run workflow:init trong thư mục server để tự tạo khóa bảo mật cục bộ an toàn.',
  },
  {
    lead: 'Ghép nối thiết bị trước khi chạy nền:',
    body: 'Mở mục Kết nối thiết bị đa nền tảng để cấp mã một lần cho máy Windows, macOS, Linux hoặc Android.',
  },
  {
    lead: 'Bật tiến trình tự khởi động:',
    body: 'Chạy đúng lệnh theo hệ điều hành ở trên; nhật ký đồng bộ được lưu gọn trong thư mục .local-logs/.',
  },
];

const N8N_SIGNATURE_CODE = [
  "const crypto = require('node:crypto');",
  '',
  'const MAX_REPLAY_WINDOW_SECONDS = 300;',
  "const SUPPORTED_EVENTS = new Set(['connector.test', 'alert.created']);",
  "const VALID_SEVERITIES = new Set(['critical', 'warning', 'info']);",
  'const SEVERITY_LABELS = {',
  "  critical: 'KHẨN CẤP',",
  "  warning: 'CẢNH BÁO',",
  "  info: 'THÔNG BÁO',",
  '};',
  'const ALERT_TYPE_LABELS = {',
  "  daily_limit_exceeded: 'Vượt giới hạn thời gian ngày',",
  "  app_limit_exceeded: 'Vượt giới hạn ứng dụng',",
  "  blocked_app_used: 'Mở ứng dụng cần cảnh báo',",
  "  device_offline: 'Thiết bị ngừng đồng bộ',",
  '};',
  'const SIGNATURE_RE = /^sha256=([0-9a-f]{64})$/i;',
  'const TIMESTAMP_RE = /^[0-9]{10,12}$/;',
  '',
  'function escapeHtml(text) {',
  "  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');",
  '}',
  '',
  'const secret =',
  "  (typeof $env !== 'undefined' && $env && $env.KIDSGUARD_WEBHOOK_SECRET) ||",
  "  process.env.KIDSGUARD_WEBHOOK_SECRET || '';",
  "if (!secret || typeof secret !== 'string') {",
  "  throw new Error('Thiếu biến môi trường KIDSGUARD_WEBHOOK_SECRET để xác thực chữ ký KidsGuard.');",
  '}',
  '',
  'const nowMs = Date.now();',
  'const nowSeconds = Math.floor(nowMs / 1000);',
  'const verifiedItems = [];',
  '',
  'for (const item of $input.all()) {',
  "  const rawHeaders = item?.json?.headers && typeof item.json.headers === 'object' ? item.json.headers : {};",
  '  const headers = {};',
  '  for (const [k, v] of Object.entries(rawHeaders)) {',
  "    headers[String(k).toLowerCase()] = Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');",
  '  }',
  "  const tsHeader = (headers['x-kidsguard-timestamp'] || '').trim();",
  '  if (!TIMESTAMP_RE.test(tsHeader)) {',
  "    throw new Error('Thiếu hoặc sai định dạng header X-KidsGuard-Timestamp.');",
  '  }',
  '  const tsSec = Number.parseInt(tsHeader, 10);',
  '  if (!Number.isFinite(tsSec) || Math.abs(nowSeconds - tsSec) > MAX_REPLAY_WINDOW_SECONDS) {',
  '    throw new Error(`Dấu thời gian vượt ngưỡng chống phát lại (${MAX_REPLAY_WINDOW_SECONDS} giây).`);',
  '  }',
  "  const sigHeader = (headers['x-kidsguard-signature'] || '').trim();",
  '  if (!SIGNATURE_RE.test(sigHeader)) {',
  "    throw new Error('Thiếu hoặc sai định dạng header X-KidsGuard-Signature.');",
  '  }',
  '  let rawBody = null;',
  "  if (typeof item?.json?.rawBody === 'string') rawBody = item.json.rawBody;",
  "  else if (Buffer.isBuffer(item?.json?.rawBody)) rawBody = item.json.rawBody.toString('utf8');",
  "  else if (item?.binary?.data?.data && typeof item.binary.data.data === 'string') rawBody = Buffer.from(item.binary.data.data, 'base64').toString('utf8');",
  "  else if (typeof item?.json?.body === 'string') rawBody = item.json.body;",
  "  else if (item?.json?.body && typeof item.json.body === 'object') rawBody = JSON.stringify(item.json.body);",
  "  if (typeof rawBody !== 'string' || rawBody.length === 0) {",
  "    throw new Error('Không đọc được nội dung gốc để xác thực chữ ký SHA-256.');",
  '  }',
  "  const expectedHex = crypto.createHmac('sha256', String(secret)).update(`${tsHeader}.${rawBody}`, 'utf8').digest('hex');",
  "  const expectedSig = Buffer.from(`sha256=${expectedHex}`, 'utf8');",
  "  const providedSig = Buffer.from(sigHeader.toLowerCase(), 'utf8');",
  '  if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {',
  "    throw new Error('Chữ ký X-KidsGuard-Signature không khớp.');",
  '  }',
  '  const payload = JSON.parse(rawBody);',
  "  if (!payload || typeof payload !== 'object' || payload.source !== 'kidsguard') {",
  "    throw new Error('Nguồn gói tin không hợp lệ.');",
  '  }',
  "  const eventName = typeof payload.event === 'string' ? payload.event : '';",
  '  if (!SUPPORTED_EVENTS.has(eventName)) {',
  '    throw new Error(`Sự kiện KidsGuard không được hỗ trợ: ${eventName}`);',
  '  }',
  "  const headerEvent = (headers['x-kidsguard-event'] || '').trim();",
  '  if (headerEvent && headerEvent !== eventName) {',
  "    throw new Error('Header X-KidsGuard-Event không khớp với trường event.');",
  '  }',
  "  if (eventName === 'connector.test') {",
  '    verifiedItems.push({',
  '      json: {',
  "        verified: true, routeKey: 'connector.test', event: 'connector.test',",
  '        timestamp: payload.timestamp || new Date(nowMs).toISOString(),',
  "        source: payload.source, text: payload.text || '',",
  "        connector: payload.connector || { name: 'Webhook', type: 'webhook' },",
  "        alert: null, severity: 'info', alertType: null, alertTypeLabel: null, childName: null,",
  "        telegramHtml: `<b>KidsGuard</b>: ${escapeHtml(payload.text || 'Kiểm tra kết nối thành công.')}`,",
  '        verifiedAt: new Date(nowMs).toISOString(),',
  '      },',
  '    });',
  '    continue;',
  '  }',
  "  if (!payload.alert || typeof payload.alert !== 'object') {",
  "    throw new Error('Gói tin alert.created thiếu đối tượng alert.');",
  '  }',
  "  const severity = VALID_SEVERITIES.has(payload.alert.severity) ? payload.alert.severity : 'info';",
  "  const alertType = payload.alert.type || 'alert';",
  "  const alertTypeLabel = ALERT_TYPE_LABELS[alertType] || 'Cảnh báo hoạt động';",
  "  const severityLabel = SEVERITY_LABELS[severity] || 'THÔNG BÁO';",
  '  const childName = payload.alert.child_name || null;',
  '  const createdAt = payload.alert.created_at || payload.timestamp || new Date(nowMs).toISOString();',
  '  const htmlLines = [',
  '    `<b>[${escapeHtml(severityLabel)}] KidsGuard — ${escapeHtml(alertTypeLabel)}</b>`,',
  "    escapeHtml(payload.alert.message || payload.text || 'Có cảnh báo mới từ KidsGuard.'),",
  '  ];',
  '  if (childName) htmlLines.push(`Hồ sơ: <b>${escapeHtml(childName)}</b>`);',
  '  htmlLines.push(`Thời điểm: ${escapeHtml(createdAt)}`);',
  '  verifiedItems.push({',
  '    json: {',
  "      verified: true, routeKey: severity, event: 'alert.created',",
  '      timestamp: payload.timestamp || new Date(nowMs).toISOString(),',
  "      source: payload.source, text: payload.text || '', connector: null,",
  '      alert: payload.alert, severity, alertType, alertTypeLabel, childName,',
  "      telegramHtml: htmlLines.join('\\n'),",
  '      verifiedAt: new Date(nowMs).toISOString(),',
  '    },',
  '  });',
  '}',
  '',
  'return verifiedItems;',
].join('\n');

const N8N_WORKFLOW_TEMPLATE = {
  name: 'KidsGuard — Nhận & Điều phối Cảnh báo Phụ huynh',
  active: false,
  nodes: [
    {
      id: 'kg-node-webhook',
      name: 'Nhận Webhook KidsGuard',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [240, 360],
      webhookId: 'kidsguard-alerts-webhook',
      parameters: {
        httpMethod: 'POST',
        path: 'kidsguard-alerts',
        responseMode: 'responseNode',
        options: { rawBody: true },
      },
    },
    {
      id: 'kg-node-verify-signature',
      name: 'Xác thực chữ ký SHA-256',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [480, 360],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: N8N_SIGNATURE_CODE,
      },
    },
    {
      id: 'kg-node-switch',
      name: 'Phân tuyến theo sự kiện & mức độ',
      type: 'n8n-nodes-base.switch',
      typeVersion: 3.2,
      position: [740, 360],
      parameters: {
        rules: {
          values: [
            {
              outputKey: 'critical',
              renameOutput: true,
              conditions: {
                combinator: 'and',
                conditions: [
                  {
                    leftValue: '={{ $json.event }}',
                    rightValue: 'alert.created',
                    operator: { type: 'string', operation: 'equals' },
                  },
                  {
                    leftValue: '={{ $json.alert.severity }}',
                    rightValue: 'critical',
                    operator: { type: 'string', operation: 'equals' },
                  },
                ],
              },
            },
            {
              outputKey: 'warning',
              renameOutput: true,
              conditions: {
                combinator: 'and',
                conditions: [
                  {
                    leftValue: '={{ $json.event }}',
                    rightValue: 'alert.created',
                    operator: { type: 'string', operation: 'equals' },
                  },
                  {
                    leftValue: '={{ $json.alert.severity }}',
                    rightValue: 'warning',
                    operator: { type: 'string', operation: 'equals' },
                  },
                ],
              },
            },
            {
              outputKey: 'info',
              renameOutput: true,
              conditions: {
                combinator: 'and',
                conditions: [
                  {
                    leftValue: '={{ $json.event }}',
                    rightValue: 'alert.created',
                    operator: { type: 'string', operation: 'equals' },
                  },
                  {
                    leftValue: '={{ $json.alert.severity }}',
                    rightValue: 'info',
                    operator: { type: 'string', operation: 'equals' },
                  },
                ],
              },
            },
            {
              outputKey: 'connector.test',
              renameOutput: true,
              conditions: {
                combinator: 'and',
                conditions: [
                  {
                    leftValue: '={{ $json.event }}',
                    rightValue: 'connector.test',
                    operator: { type: 'string', operation: 'equals' },
                  },
                ],
              },
            },
          ],
        },
        options: { fallbackOutput: 'extra' },
      },
    },
    {
      id: 'kg-node-telegram-critical',
      name: 'Gửi Telegram Khẩn cấp',
      type: 'n8n-nodes-base.telegram',
      typeVersion: 1.2,
      position: [1020, 140],
      parameters: {
        chatId: '={{ $env.TELEGRAM_PARENT_CHAT_ID }}',
        text: '={{ $json.telegramHtml }}',
        additionalFields: { parse_mode: 'HTML', disable_web_page_preview: true },
      },
    },
    {
      id: 'kg-node-email-escalation',
      name: 'Leo thang cảnh báo qua Email (SMTP)',
      type: 'n8n-nodes-base.emailSend',
      typeVersion: 2.1,
      position: [1280, 140],
      continueOnFail: true,
      parameters: {
        fromEmail: "={{ $env.KIDSGUARD_SMTP_FROM || 'alerts@kidsguard.local' }}",
        toEmail: '={{ $env.PARENT_ESCALATION_EMAIL }}',
        subject:
          "={{ `[KidsGuard KHẨN CẤP] ${$('Xác thực chữ ký SHA-256').item.json.alert.child_name || 'Hồ sơ trẻ'} — ${$('Xác thực chữ ký SHA-256').item.json.alertTypeLabel || $('Xác thực chữ ký SHA-256').item.json.alert.type}` }}",
        emailFormat: 'text',
        text: "={{ `Cảnh báo khẩn cấp từ KidsGuard\\n\\nNội dung: ${$('Xác thực chữ ký SHA-256').item.json.alert.message}\\nHồ sơ trẻ: ${$('Xác thực chữ ký SHA-256').item.json.alert.child_name || 'Không rõ'} (ID: ${$('Xác thực chữ ký SHA-256').item.json.alert.child_id || 'N/A'})\\nLoại cảnh báo: ${$('Xác thực chữ ký SHA-256').item.json.alert.type}\\nMức độ: ${$('Xác thực chữ ký SHA-256').item.json.alert.severity}\\nThời điểm: ${$('Xác thực chữ ký SHA-256').item.json.alert.created_at}` }}",
      },
    },
    {
      id: 'kg-node-telegram-warning',
      name: 'Gửi Telegram Cảnh báo',
      type: 'n8n-nodes-base.telegram',
      typeVersion: 1.2,
      position: [1020, 300],
      parameters: {
        chatId: '={{ $env.TELEGRAM_PARENT_CHAT_ID }}',
        text: '={{ $json.telegramHtml }}',
        additionalFields: { parse_mode: 'HTML', disable_web_page_preview: true },
      },
    },
    {
      id: 'kg-node-log-info',
      name: 'Ghi nhật ký Thông báo (Info)',
      type: 'n8n-nodes-base.set',
      typeVersion: 3.4,
      position: [1020, 460],
      parameters: {
        assignments: {
          assignments: [
            { name: 'handled_event', value: '={{ $json.event }}', type: 'string' },
            { name: 'handled_route', value: 'info', type: 'string' },
          ],
        },
      },
    },
    {
      id: 'kg-node-handle-test',
      name: 'Ghi nhận Kiểm tra kết nối',
      type: 'n8n-nodes-base.set',
      typeVersion: 3.4,
      position: [1020, 620],
      parameters: {
        assignments: {
          assignments: [
            { name: 'handled_event', value: 'connector.test', type: 'string' },
            { name: 'handled_route', value: 'connector.test', type: 'string' },
          ],
        },
      },
    },
    {
      id: 'kg-node-respond-ok',
      name: 'Phản hồi Webhook 200 OK',
      type: 'n8n-nodes-base.respondToWebhook',
      typeVersion: 1.1,
      position: [1560, 360],
      parameters: {
        respondWith: 'json',
        responseBody:
          "={{ JSON.stringify({ ok: true, verified: true, event: $('Xác thực chữ ký SHA-256').item.json.event || 'processed', route: $('Xác thực chữ ký SHA-256').item.json.routeKey || 'handled', received_at: $now.toISO() }) }}",
        options: { responseCode: 200 },
      },
    },
  ],
  connections: {
    'Nhận Webhook KidsGuard': {
      main: [[{ node: 'Xác thực chữ ký SHA-256', type: 'main', index: 0 }]],
    },
    'Xác thực chữ ký SHA-256': {
      main: [[{ node: 'Phân tuyến theo sự kiện & mức độ', type: 'main', index: 0 }]],
    },
    'Phân tuyến theo sự kiện & mức độ': {
      main: [
        [{ node: 'Gửi Telegram Khẩn cấp', type: 'main', index: 0 }],
        [{ node: 'Gửi Telegram Cảnh báo', type: 'main', index: 0 }],
        [{ node: 'Ghi nhật ký Thông báo (Info)', type: 'main', index: 0 }],
        [{ node: 'Ghi nhận Kiểm tra kết nối', type: 'main', index: 0 }],
        [{ node: 'Phản hồi Webhook 200 OK', type: 'main', index: 0 }],
      ],
    },
    'Gửi Telegram Khẩn cấp': {
      main: [[{ node: 'Leo thang cảnh báo qua Email (SMTP)', type: 'main', index: 0 }]],
    },
    'Leo thang cảnh báo qua Email (SMTP)': {
      main: [[{ node: 'Phản hồi Webhook 200 OK', type: 'main', index: 0 }]],
    },
    'Gửi Telegram Cảnh báo': {
      main: [[{ node: 'Phản hồi Webhook 200 OK', type: 'main', index: 0 }]],
    },
    'Ghi nhật ký Thông báo (Info)': {
      main: [[{ node: 'Phản hồi Webhook 200 OK', type: 'main', index: 0 }]],
    },
    'Ghi nhận Kiểm tra kết nối': {
      main: [[{ node: 'Phản hồi Webhook 200 OK', type: 'main', index: 0 }]],
    },
  },
  settings: {
    executionOrder: 'v1',
    timezone: 'Asia/Ho_Chi_Minh',
  },
};

const N8N_WORKFLOW_JSON = JSON.stringify(N8N_WORKFLOW_TEMPLATE, null, 2);

const N8N_PREVIEW_JSON = JSON.stringify(
  {
    name: N8N_WORKFLOW_TEMPLATE.name,
    webhook_path: '/webhook/kidsguard-alerts',
    headers: ['X-KidsGuard-Event', 'X-KidsGuard-Timestamp', 'X-KidsGuard-Signature'],
    env_vars: [
      'KIDSGUARD_WEBHOOK_SECRET',
      'TELEGRAM_PARENT_CHAT_ID',
      'PARENT_ESCALATION_EMAIL',
    ],
    routes: ['critical', 'warning', 'info', 'connector.test'],
    nodes: N8N_WORKFLOW_TEMPLATE.nodes.map((n) => n.name),
  },
  null,
  2
);

const N8N_STEPS = [
  {
    lead: 'Nhập tệp mẫu vào n8n:',
    body: 'Nhấn Tải mẫu JSON hoặc mở tệp workflows/n8n-kidsguard-alerts.json rồi chọn Import from File trong n8n.',
  },
  {
    lead: 'Đặt biến môi trường & khóa xác thực chữ ký:',
    body: 'Khai báo KIDSGUARD_WEBHOOK_SECRET (trùng khóa ký của Webhook), TELEGRAM_PARENT_CHAT_ID và PARENT_ESCALATION_EMAIL trong n8n.',
  },
  {
    lead: 'Kết nối vào KidsGuard:',
    body: 'Bật quy trình trong n8n, dán địa chỉ Production URL vào mục Thêm kết nối > Webhook và nhấn Kiểm tra.',
  },
];

const HOME_ASSISTANT_YAML = `- id: kidsguard_parent_alerts_webhook
  alias: "KidsGuard — Nhận cảnh báo phụ huynh qua Webhook"
  description: >-
    Nhận sự kiện alert.created (daily_limit_exceeded, app_limit_exceeded,
    blocked_app_used, device_offline) và connector.test do KidsGuard Webhook gửi tới,
    sau đó phát thông báo tới điện thoại phụ huynh và bảng thông báo Home Assistant.
  mode: queued
  max: 25
  trigger:
    - platform: webhook
      webhook_id: kidsguard_parent_alerts
      allowed_methods:
        - POST
      local_only: false
  condition:
    - condition: template
      value_template: >-
        {{ trigger.json is mapping and trigger.json.get('source') == 'kidsguard' }}
  action:
    - choose:
        - alias: "Kiểm tra kết nối Webhook (connector.test)"
          conditions:
            - condition: template
              value_template: "{{ trigger.json.get('event') == 'connector.test' }}"
          sequence:
            - service: persistent_notification.create
              data:
                notification_id: kidsguard_webhook_test
                title: "KidsGuard — Kiểm tra kết nối thành công"
                message: >-
                  Kết nối "{{ trigger.json.get('connector', {}).get('name', 'Webhook') }}" đã hoạt động.
                  Nội dung: {{ trigger.json.get('text', '') }}
            - service: notify.mobile_app_parent_phone
              data:
                title: "KidsGuard — Kiểm tra kết nối"
                message: >-
                  {{ trigger.json.get('text', 'Kết nối Webhook KidsGuard tới Home Assistant thành công.') }}
                data:
                  tag: kidsguard-connector-test

        - alias: "Cảnh báo khẩn cấp — Mở ứng dụng bị chặn (blocked_app_used)"
          conditions:
            - condition: template
              value_template: >-
                {{ trigger.json.get('event') == 'alert.created'
                   and trigger.json.get('alert', {}).get('type') == 'blocked_app_used' }}
          sequence:
            - service: notify.mobile_app_parent_phone
              data:
                title: "KidsGuard [KHẨN CẤP] — Mở ứng dụng bị chặn"
                message: >-
                  {{ trigger.json.get('alert', {}).get('message') or trigger.json.get('text', 'Phát hiện mở ứng dụng bị chặn.') }}
                data:
                  tag: "kidsguard-blocked-{{ trigger.json.get('alert', {}).get('id', 'latest') }}"
                  priority: high
            - service: persistent_notification.create
              data:
                notification_id: "kidsguard_alert_{{ trigger.json.get('alert', {}).get('id', 'blocked') }}"
                title: "KidsGuard [KHẨN CẤP] — {{ trigger.json.get('alert', {}).get('child_name') or 'Hồ sơ trẻ' }}"
                message: "{{ trigger.json.get('alert', {}).get('message', '') }}"

        - alias: "Cảnh báo — Vượt giới hạn thời gian ngày (daily_limit_exceeded)"
          conditions:
            - condition: template
              value_template: >-
                {{ trigger.json.get('event') == 'alert.created'
                   and trigger.json.get('alert', {}).get('type') == 'daily_limit_exceeded' }}
          sequence:
            - service: notify.mobile_app_parent_phone
              data:
                title: "KidsGuard — Vượt giới hạn ngày"
                message: >-
                  {{ trigger.json.get('alert', {}).get('message') or trigger.json.get('text', 'Trẻ đã vượt giới hạn thời gian trong ngày.') }}
                data:
                  tag: "kidsguard-daily-{{ trigger.json.get('alert', {}).get('child_id', '0') }}"
            - service: persistent_notification.create
              data:
                notification_id: "kidsguard_alert_{{ trigger.json.get('alert', {}).get('id', 'daily') }}"
                title: "KidsGuard — Vượt giới hạn ngày ({{ trigger.json.get('alert', {}).get('child_name') or 'Hồ sơ trẻ' }})"
                message: "{{ trigger.json.get('alert', {}).get('message', '') }}"

        - alias: "Cảnh báo — Vượt giới hạn ứng dụng (app_limit_exceeded)"
          conditions:
            - condition: template
              value_template: >-
                {{ trigger.json.get('event') == 'alert.created'
                   and trigger.json.get('alert', {}).get('type') == 'app_limit_exceeded' }}
          sequence:
            - service: notify.mobile_app_parent_phone
              data:
                title: "KidsGuard — Vượt giới hạn ứng dụng"
                message: >-
                  {{ trigger.json.get('alert', {}).get('message') or trigger.json.get('text', 'Trẻ đã vượt giới hạn sử dụng ứng dụng.') }}
                data:
                  tag: "kidsguard-applimit-{{ trigger.json.get('alert', {}).get('id', 'latest') }}"
            - service: persistent_notification.create
              data:
                notification_id: "kidsguard_alert_{{ trigger.json.get('alert', {}).get('id', 'applimit') }}"
                title: "KidsGuard — Vượt giới hạn ứng dụng ({{ trigger.json.get('alert', {}).get('child_name') or 'Hồ sơ trẻ' }})"
                message: "{{ trigger.json.get('alert', {}).get('message', '') }}"

        - alias: "Cảnh báo — Thiết bị ngừng đồng bộ (device_offline)"
          conditions:
            - condition: template
              value_template: >-
                {{ trigger.json.get('event') == 'alert.created'
                   and trigger.json.get('alert', {}).get('type') == 'device_offline' }}
          sequence:
            - service: notify.mobile_app_parent_phone
              data:
                title: "KidsGuard — Thiết bị ngừng đồng bộ"
                message: >-
                  {{ trigger.json.get('alert', {}).get('message') or trigger.json.get('text', 'Thiết bị của trẻ đã ngừng đồng bộ.') }}
                data:
                  tag: "kidsguard-offline-{{ trigger.json.get('alert', {}).get('device_id', 'unknown') }}"
            - service: persistent_notification.create
              data:
                notification_id: "kidsguard_alert_{{ trigger.json.get('alert', {}).get('id', 'offline') }}"
                title: "KidsGuard — Thiết bị ngoại tuyến ({{ trigger.json.get('alert', {}).get('child_name') or 'Hồ sơ trẻ' }})"
                message: "{{ trigger.json.get('alert', {}).get('message', '') }}"

      default:
        - service: notify.mobile_app_parent_phone
          data:
            title: "KidsGuard — Thông báo mới ({{ trigger.json.get('alert', {}).get('severity', 'info') }})"
            message: >-
              {{ trigger.json.get('alert', {}).get('message') or trigger.json.get('text', 'Có thông báo mới từ KidsGuard.') }}
`;

const HOME_ASSISTANT_STEPS = [
  {
    lead: 'Thêm vào automations.yaml:',
    body: 'Nhấn Sao chép cấu hình hoặc Tải tệp YAML, dán vào cấu hình Home Assistant rồi tải lại Tự động hóa.',
  },
  {
    lead: 'Đổi mã Webhook và điện thoại nhận tin:',
    body: 'Thay kidsguard_parent_alerts bằng mã bí mật riêng và cập nhật notify.mobile_app_parent_phone theo thiết bị của phụ huynh.',
  },
  {
    lead: 'Gắn Webhook vào KidsGuard:',
    body: 'Tạo kết nối Webhook mới trỏ tới https://<home-assistant>/api/webhook/<ma-bi-mat> và nhấn Kiểm tra.',
  },
];

const IOS_SHORTCUT_STEPS = [
  {
    lead: 'Ghép nối iPhone hoặc iPad của trẻ:',
    body: 'Tạo mã 8 ký tự ở mục Kết nối thiết bị đa nền tảng và chạy lệnh ghép nối iOS một lần để nhận khóa thiết bị.',
  },
  {
    lead: 'Lấy hướng dẫn từng bước Phím tắt:',
    body: 'Chạy npm run ios:sync -- --print-shortcut hoặc xem tệp workflows/ios-shortcut-sync.json để lấy mẫu hành động sẵn dùng.',
  },
  {
    lead: 'Bật tự động hóa cá nhân 21:00 mỗi ngày:',
    body: 'Trong ứng dụng Phím tắt Apple, tạo lịch chạy hằng ngày (tắt Hỏi trước khi chạy) để tự gửi mức pin và thời lượng ứng dụng về KidsGuard.',
  },
];

const WORKFLOW_TABS = [
  { id: 'background', label: 'Tự chạy nền', icon: 'monitor' },
  { id: 'n8n', label: 'n8n', icon: 'zap' },
  { id: 'home-assistant', label: 'Home Assistant', icon: 'shield-check' },
  { id: 'ios-shortcut', label: 'Phím tắt iOS', icon: 'smartphone' },
];

function DownloadGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

async function copyTextToClipboard(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(temp);
      return ok;
    }
  } catch {
    return false;
  }
  return false;
}

function downloadTextFile(filename, content, mimeType) {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  let objectUrl = null;
  let link = null;
  try {
    const blob = new Blob([content], { type: mimeType });
    objectUrl = URL.createObjectURL(blob);
    link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    return true;
  } catch {
    return false;
  } finally {
    if (link && link.parentNode) {
      link.parentNode.removeChild(link);
    }
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      const urlToRevoke = objectUrl;
      window.setTimeout(() => {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(urlToRevoke);
        }
      }, 0);
    }
  }
}

export function WorkflowTemplatesDialog({ open, onClose }) {
  const { showToast } = useToast();
  const tabBaseId = useId();
  const [selectedTab, setSelectedTab] = useState('background');
  const [copiedKey, setCopiedKey] = useState('');
  const copiedTimerRef = useRef(null);
  const tabRefs = useRef([]);

  const clearCopiedTimer = useCallback(() => {
    if (copiedTimerRef.current) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearCopiedTimer();
      setCopiedKey('');
      setSelectedTab('background');
    }
    return () => {
      clearCopiedTimer();
    };
  }, [open, clearCopiedTimer]);

  function handleSelectTab(tabId) {
    setSelectedTab(tabId);
    clearCopiedTimer();
    setCopiedKey('');
  }

  function handleTabKeyDown(e, index) {
    const total = WORKFLOW_TABS.length;
    let nextIndex = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % total;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + total) % total;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = total - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      handleSelectTab(WORKFLOW_TABS[nextIndex].id);
      tabRefs.current[nextIndex]?.focus?.();
    }
  }

  async function handleCopy(key, text, successToast) {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      clearCopiedTimer();
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedKey('');
        copiedTimerRef.current = null;
      }, COPIED_RESET_MS);
      showToast(successToast, 'success');
    } else {
      showToast('Không thể sao chép tự động. Vui lòng chọn nội dung để sao chép thủ công.', 'warn');
    }
  }

  function handleDownload(filename, content, mimeType, successToast) {
    const ok = downloadTextFile(filename, content, mimeType);
    if (ok) {
      showToast(successToast, 'success');
    } else {
      showToast('Không thể tải tệp tự động trên trình duyệt này.', 'danger');
    }
  }

  const activeTabId = `${tabBaseId}-tab-${selectedTab}`;
  const activePanelId = `${tabBaseId}-panel-${selectedTab}`;

  return (
    <Dialog
      open={open}
      title="Quy trình tự động hóa"
      onClose={onClose}
      footer={<Button onClick={onClose}>Đóng</Button>}
    >
      <div className="kds-workflow-dialog">
        <div
          className="kds-workflow-dialog__tabs"
          role="tablist"
          aria-label="Chọn mẫu quy trình tự động hóa"
        >
          {WORKFLOW_TABS.map((tab, idx) => {
            const isActive = tab.id === selectedTab;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`${tabBaseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`${tabBaseId}-panel-${tab.id}`}
                tabIndex={isActive ? 0 : -1}
                className={`kds-workflow-dialog__tab ${isActive ? 'kds-workflow-dialog__tab--active' : ''}`.trim()}
                onClick={() => handleSelectTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                <span className="kds-workflow-dialog__tab-icon" aria-hidden="true">
                  <Icon name={tab.icon} size={14} />
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div
          id={activePanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          className="kds-workflow-dialog__panel"
        >
          {selectedTab === 'background' && (
            <>
              <p className="kds-workflow-dialog__note">
                Thiết lập khởi tạo môi trường, đóng gói tiện ích trình duyệt và tự động chạy nền
                công cụ đồng bộ trên Windows, macOS hoặc Linux mà không cần mở cửa sổ dòng lệnh.
              </p>

              <div className="kds-workflow-dialog__cmd-list">
                {BACKGROUND_COMMANDS.map((item) => {
                  const isCopied = copiedKey === item.id;
                  return (
                    <div key={item.id} className="kds-workflow-dialog__cmd">
                      <span className="kds-workflow-dialog__cmd-label">{item.label}</span>
                      <div className="kds-workflow-dialog__cmd-row">
                        <code className="kds-workflow-dialog__cmd-code kds-mono">
                          {item.command}
                        </code>
                        <Button
                          size="compact"
                          className="kds-workflow-dialog__cmd-copy"
                          onClick={() => handleCopy(item.id, item.command, item.copyToast)}
                        >
                          <Icon name={isCopied ? 'check' : 'copy'} size={14} />
                          <span>{isCopied ? 'Đã chép' : item.copyLabel}</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="kds-workflow-dialog__steps-card">
                <p className="kds-workflow-dialog__steps-title">Các bước thiết lập chạy nền</p>
                <ol className="kds-workflow-dialog__steps">
                  {BACKGROUND_STEPS.map((step, idx) => (
                    <li key={step.lead} className="kds-workflow-dialog__step">
                      <span className="kds-workflow-dialog__step-num kds-num" aria-hidden="true">
                        {idx + 1}
                      </span>
                      <span className="kds-workflow-dialog__step-text">
                        <strong>{step.lead}</strong> {step.body}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}

          {selectedTab === 'n8n' && (
            <>
              <p className="kds-workflow-dialog__note">
                Nhận cảnh báo KidsGuard trực tiếp vào n8n, kiểm tra khóa xác thực chữ ký SHA-256
                và tự động phân luồng cảnh báo khẩn cấp tới Telegram hoặc email gia đình.
              </p>

              <div className="kds-workflow-dialog__cmd">
                <span className="kds-workflow-dialog__cmd-label">
                  Tệp mẫu quy trình n8n sẵn dùng
                </span>
                <code className="kds-workflow-dialog__cmd-code kds-mono">{N8N_WORKFLOW_PATH}</code>
                <div className="kds-workflow-dialog__actions">
                  <Button
                    size="compact"
                    className="kds-workflow-dialog__action-btn"
                    onClick={() =>
                      handleCopy(
                        'n8n-path',
                        N8N_WORKFLOW_PATH,
                        'Đã sao chép đường dẫn mẫu n8n.'
                      )
                    }
                  >
                    <Icon name={copiedKey === 'n8n-path' ? 'check' : 'copy'} size={14} />
                    <span>{copiedKey === 'n8n-path' ? 'Đã chép' : 'Sao chép đường dẫn'}</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="compact"
                    className="kds-workflow-dialog__action-btn"
                    onClick={() =>
                      handleDownload(
                        'n8n-kidsguard-alerts.json',
                        N8N_WORKFLOW_JSON,
                        'application/json;charset=utf-8',
                        'Đã tải mẫu n8n (n8n-kidsguard-alerts.json).'
                      )
                    }
                  >
                    <DownloadGlyph />
                    <span>Tải mẫu JSON</span>
                  </Button>
                </div>
              </div>

              <div className="kds-workflow-dialog__preview-box">
                <span className="kds-workflow-dialog__cmd-label">
                  Tóm tắt luồng xử lý trong tệp mẫu JSON
                </span>
                <pre
                  className="kds-workflow-dialog__preview kds-mono"
                  tabIndex={0}
                  aria-label="Xem trước cấu trúc mẫu n8n"
                >
                  {N8N_PREVIEW_JSON}
                </pre>
              </div>

              <div className="kds-workflow-dialog__steps-card">
                <p className="kds-workflow-dialog__steps-title">Các bước nhập mẫu vào n8n</p>
                <ol className="kds-workflow-dialog__steps">
                  {N8N_STEPS.map((step, idx) => (
                    <li key={step.lead} className="kds-workflow-dialog__step">
                      <span className="kds-workflow-dialog__step-num kds-num" aria-hidden="true">
                        {idx + 1}
                      </span>
                      <span className="kds-workflow-dialog__step-text">
                        <strong>{step.lead}</strong> {step.body}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}

          {selectedTab === 'home-assistant' && (
            <>
              <p className="kds-workflow-dialog__note">
                Chuyển cảnh báo vượt giới hạn và thiết bị ngoại tuyến về ứng dụng điện thoại Home
                Assistant hoặc loa, đèn thông báo trong nhà.
              </p>

              <div className="kds-workflow-dialog__cmd">
                <span className="kds-workflow-dialog__cmd-label">
                  Tệp cấu hình mẫu Home Assistant
                </span>
                <code className="kds-workflow-dialog__cmd-code kds-mono">{HA_WORKFLOW_PATH}</code>
                <div className="kds-workflow-dialog__actions">
                  <Button
                    size="compact"
                    className="kds-workflow-dialog__action-btn"
                    onClick={() =>
                      handleCopy(
                        'ha-yaml',
                        HOME_ASSISTANT_YAML,
                        'Đã sao chép cấu hình Home Assistant.'
                      )
                    }
                  >
                    <Icon name={copiedKey === 'ha-yaml' ? 'check' : 'copy'} size={14} />
                    <span>{copiedKey === 'ha-yaml' ? 'Đã chép' : 'Sao chép cấu hình'}</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="compact"
                    className="kds-workflow-dialog__action-btn"
                    onClick={() =>
                      handleDownload(
                        'home-assistant-kidsguard.yaml',
                        HOME_ASSISTANT_YAML,
                        'text/yaml;charset=utf-8',
                        'Đã tải tệp cấu hình Home Assistant (home-assistant-kidsguard.yaml).'
                      )
                    }
                  >
                    <DownloadGlyph />
                    <span>Tải tệp YAML</span>
                  </Button>
                </div>
              </div>

              <div className="kds-workflow-dialog__preview-box">
                <span className="kds-workflow-dialog__cmd-label">
                  Xem trước cấu hình tự động hóa (YAML)
                </span>
                <pre
                  className="kds-workflow-dialog__preview kds-mono"
                  tabIndex={0}
                  aria-label="Xem trước cấu hình Home Assistant YAML"
                >
                  {HOME_ASSISTANT_YAML}
                </pre>
              </div>

              <div className="kds-workflow-dialog__steps-card">
                <p className="kds-workflow-dialog__steps-title">
                  Các bước gắn vào Home Assistant
                </p>
                <ol className="kds-workflow-dialog__steps">
                  {HOME_ASSISTANT_STEPS.map((step, idx) => (
                    <li key={step.lead} className="kds-workflow-dialog__step">
                      <span className="kds-workflow-dialog__step-num kds-num" aria-hidden="true">
                        {idx + 1}
                      </span>
                      <span className="kds-workflow-dialog__step-text">
                        <strong>{step.lead}</strong> {step.body}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}

          {selectedTab === 'ios-shortcut' && (
            <>
              <p className="kds-workflow-dialog__note">
                Lên lịch Phím tắt Apple tự động gửi báo cáo hoạt động và tình trạng pin từ iPhone
                hoặc iPad của trẻ vào mỗi buổi tối.
              </p>

              <div className="kds-workflow-dialog__cmd-list">
                <div className="kds-workflow-dialog__cmd">
                  <span className="kds-workflow-dialog__cmd-label">
                    Lệnh in hướng dẫn Phím tắt (chạy trong thư mục server)
                  </span>
                  <div className="kds-workflow-dialog__cmd-row">
                    <code className="kds-workflow-dialog__cmd-code kds-mono">
                      {IOS_SHORTCUT_CMD}
                    </code>
                    <Button
                      size="compact"
                      className="kds-workflow-dialog__cmd-copy"
                      onClick={() =>
                        handleCopy(
                          'ios-cmd',
                          IOS_SHORTCUT_CMD,
                          'Đã sao chép lệnh tạo Phím tắt iOS.'
                        )
                      }
                    >
                      <Icon name={copiedKey === 'ios-cmd' ? 'check' : 'copy'} size={14} />
                      <span>{copiedKey === 'ios-cmd' ? 'Đã chép' : 'Sao chép lệnh'}</span>
                    </Button>
                  </div>
                </div>

                <div className="kds-workflow-dialog__cmd">
                  <span className="kds-workflow-dialog__cmd-label">
                    Tệp mẫu Phím tắt iOS trong kho mã nguồn
                  </span>
                  <div className="kds-workflow-dialog__cmd-row">
                    <code className="kds-workflow-dialog__cmd-code kds-mono">
                      {IOS_WORKFLOW_PATH}
                    </code>
                    <Button
                      size="compact"
                      className="kds-workflow-dialog__cmd-copy"
                      onClick={() =>
                        handleCopy(
                          'ios-path',
                          IOS_WORKFLOW_PATH,
                          'Đã sao chép đường dẫn mẫu Phím tắt iOS.'
                        )
                      }
                    >
                      <Icon name={copiedKey === 'ios-path' ? 'check' : 'copy'} size={14} />
                      <span>{copiedKey === 'ios-path' ? 'Đã chép' : 'Sao chép đường dẫn'}</span>
                    </Button>
                  </div>
                </div>
              </div>

              <div className="kds-workflow-dialog__steps-card">
                <p className="kds-workflow-dialog__steps-title">
                  Các bước thiết lập Phím tắt iOS hằng ngày
                </p>
                <ol className="kds-workflow-dialog__steps">
                  {IOS_SHORTCUT_STEPS.map((step, idx) => (
                    <li key={step.lead} className="kds-workflow-dialog__step">
                      <span className="kds-workflow-dialog__step-num kds-num" aria-hidden="true">
                        {idx + 1}
                      </span>
                      <span className="kds-workflow-dialog__step-text">
                        <strong>{step.lead}</strong> {step.body}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
