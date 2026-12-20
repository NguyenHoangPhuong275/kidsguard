# KidsGuard — Cấu trúc project

> Parental monitoring dashboard for viewing children's device and app usage.
> Nền tảng hỗ trợ phụ huynh theo dõi thời gian sử dụng thiết bị và ứng dụng của trẻ.

Chốt tên: `KidsGuard` (20/12/2026, thay cho tên KidGuard đã chọn trước đó trong cùng ngày).
Chốt stack và rà soát kiến trúc: 20/12/2026.
Trạng thái: sẵn sàng dựng khung MVP, chưa tạo repo, chưa code.

Lưu ý định vị: KidsGuard đo **thời gian và ứng dụng trên thiết bị của trẻ**. Nó không đọc được
toàn bộ hoạt động tài khoản Google như Search, YouTube hay Gmail, và không tự nhận là sản phẩm
chính thức của Google.

## 1. Định vị, giới hạn kỹ thuật và rủi ro

KidsGuard là dashboard cho **phụ huynh** xem và quản lý việc sử dụng thiết bị của trẻ:
thời gian sử dụng, ứng dụng đã dùng, giới hạn theo ngày, giờ ngủ/giờ học, cảnh báo và lịch sử thay đổi.

Google **không công bố API Family Link chính thức** cho bên thứ ba để đọc screen time, khóa thiết bị
hay đổi giới hạn. Các thư viện cộng đồng dùng API nội bộ (private/unofficial) của
familylink.google.com với phiên đăng nhập của phụ huynh; API này có thể đổi, ngừng hoạt động,
kích hoạt xác minh/checkpoint hoặc vi phạm điều khoản sử dụng Google. Vì vậy lõi dashboard không
phụ thuộc vào Family Link, và nguồn dữ liệu được tách rõ theo mô hình tích hợp:

| Nguồn dữ liệu | Mô hình tích hợp | Vai trò | Độ tin cậy / Giới hạn |
|---|---|---|---|
| Mock / seed | Ghi trực tiếp PostgreSQL qua seed service | Demo, phát triển UI, test | Cao, dùng cho MVP |
| Android agent trên máy trẻ | **Push** (`POST /api/usage`) | Đọc app usage bằng `UsageStatsManager`, gửi về server | Trung bình–cao; cần cài app + Usage Access; bị ảnh hưởng bởi tối ưu pin OEM; **chỉ giám sát, không tự khóa máy/chặn app** |
| Family Link connector (unofficial) | **Pull + command** qua phiên phụ huynh | Đọc/điều khiển qua API nội bộ | Thử nghiệm riêng ngoài roadmap chính, dễ vỡ, có rủi ro ToS/checkpoint; mặc định tắt, không nằm trong migration MVP |

Nguyên tắc an toàn và quyền riêng tư:
- Không bao giờ lưu mật khẩu Google của phụ huynh hay của trẻ.
- Đăng nhập phụ huynh chỉ dùng OpenID Connect / Google OAuth 2.0 với scope tối thiểu
  (`openid email profile`); **không lưu Google access_token/refresh_token** vì KidsGuard không gọi
  thêm Google API sau đăng nhập.
- Nếu làm Family Link connector ở phase thử nghiệm, cookie/payload nhạy cảm phải mã hóa AEAD
  (`AES-256-GCM`, nonce/IV riêng mỗi bản ghi, auth tag, `key_version`, khóa lấy từ biến môi trường,
  không lưu trong DB); cho phép ngắt kết nối và xóa ngay bản ghi đã lưu.
- Mọi thao tác thay đổi dữ liệu/điều khiển đều ghi `audit_logs` (ai làm, đối tượng nào, lúc nào,
  giá trị trước/sau) và **bắt buộc lọc bỏ (redact)** token, cookie, hash, payload mã hóa.
- Xóa trẻ phải redact `before`/`after` trong `audit_logs` của trẻ đó (thay bằng `{ "redacted": true }`)
  trước khi FK đặt `child_id = NULL`; không để audit log thành bản sao dữ liệu cá nhân đã xóa.
- Dữ liệu trẻ em: hỗ trợ xóa toàn bộ dữ liệu theo phụ huynh/trẻ, giới hạn thời hạn lưu trữ
  (retention), tuyệt đối không dùng dữ liệu thật của trẻ trong repo public hoặc bản demo.
- Minh bạch với trẻ: đây là công cụ giám sát của phụ huynh, không phải phần mềm theo dõi bí mật.

## 2. Tech stack và tiêu chuẩn kỹ thuật

Mục tiêu phiên bản: Node.js 22 LTS, PostgreSQL 16/17. Dashboard nằm sau đăng nhập, không cần
SEO/SSR, nên tách gọn frontend/backend và phục vụ **cùng origin** qua reverse proxy để đơn giản
hóa cookie/CSRF:

- **Frontend:** React + Vite, JavaScript (JSX), React Router.
- **CSS:** CSS thuần, biến màu dùng chung (`tokens.css`), mỗi trang và mỗi component có file CSS
  riêng, class đặt tiền tố `kds-` theo kiểu BEM để tránh đụng tên trong CSS global.
  Dark pro, nền phẳng, không gradient/glassmorphism, nút tối thiểu 44px; hỗ trợ responsive
  (mobile cho phụ huynh), `focus-visible`, tương phản WCAG AA.
- **Backend:** Node.js + Fastify, JavaScript, REST API.
  - Chỉ tin header proxy (`X-Forwarded-For`, `X-Forwarded-Proto`) khi `TRUST_PROXY=true` và API
    không expose trực tiếp ra Internet; Nginx là điểm duy nhất gọi vào API.
  - Error handler tập trung trả JSON lỗi thống nhất, không lộ stack trace hay chi tiết SQL ở production.
  - Header bảo mật (`@fastify/helmet`) và giới hạn tốc độ (`@fastify/rate-limit`), tối thiểu cho
    auth, pairing và `POST /api/usage`.
  - Tác vụ nền định kỳ (in-process scheduler ở MVP): dọn `oauth_flows` và `sessions` hết hạn.
    Kiểm tra thiết bị offline >24h và dọn `device_pairing_codes` làm ở `[Phase 2]`.
- **Database:** PostgreSQL, truy vấn bằng `pg` (parameterized query 100%, không nối chuỗi SQL).
  Schema quản lý bằng file SQL thuần trong `database/migrations/` + script
  `server/src/scripts/migrate.js` ghi trạng thái vào bảng `schema_migrations`, chạy dưới
  advisory lock để hai tiến trình không migrate cùng lúc.
- **Auth & CSRF:**
  - Google OAuth 2.0 Authorization Code flow kèm `state`, `nonce` và PKCE
    (`code_verifier`/`code_challenge`). Lưu tạm `state_hash`, `nonce`, `code_verifier` ở server
    trong bảng `oauth_flows` (TTL 10 phút); callback xóa nguyên tử bằng
    `DELETE ... WHERE state_hash = $1 AND expires_at > now() RETURNING ...` để dùng đúng 1 lần,
    bản ghi bỏ dở do `jobs/cleanup.js` dọn.
  - Session lưu phía server: cookie chứa session token CSPRNG >= 256-bit, DB chỉ lưu
    `token_hash` SHA-256 của token, không lưu token thô. Session có hạn tuyệt đối
    (`SESSION_TTL_DAYS`), không tự gia hạn; `last_seen_at` chỉ cập nhật tối đa 1 lần/5 phút.
  - Cookie: `httpOnly`, `SameSite=Lax`, `Path=/`, `Secure` (bắt buộc ở production/HTTPS).
  - CSRF token **suy ra bằng HMAC**: `HMAC-SHA256(CSRF_SECRET, session_token_hash)`, trả về
    qua `GET /api/me`, client gửi lại bằng header `X-CSRF-Token` cho mọi request
    `POST`/`PUT`/`PATCH`/`DELETE`, so sánh bằng `crypto.timingSafeEqual`. DB không lưu CSRF token
    hay hash của nó. Kiểm tra thêm `Origin` (fallback `Referer` nếu thiếu `Origin`) trùng
    `APP_ORIGIN`; thiếu cả hai thì trả `403`.
  - Môi trường dev: Vite proxy `/api` về Fastify để giữ cùng origin.
  - Không mở CORS wildcard (`*`); chỉ bật CORS tường minh nếu tách origin.
- **Validation:** JSON Schema của Fastify cho `params`, `querystring`, `body` (kể cả giới hạn
  `days`, kích thước mảng batch ở `POST /api/usage`, và schema `config` của từng loại `rule`).
- **Charts:** tự vẽ SVG cho biểu đồ thời gian sử dụng theo ngày/tuần, xếp hạng app và heatmap
  theo ngày (calendar grid); responsive `viewBox`, `aria-label`, trạng thái rỗng và tooltip đơn giản.
- **Android agent (phase 2):** Kotlin, tính thời gian foreground từ
  `UsageStatsManager.queryEvents()` (cặp sự kiện resumed/paused theo từng package, xử lý trường
  hợp thiếu sự kiện do khởi động lại máy), `WorkManager` đồng bộ định kỳ, lưu device token bằng
  Android Keystore, chỉ gọi API qua HTTPS với `Authorization: Bearer <device_token>`.
  Nhiều ROM OEM tắt tác vụ nền khi tối ưu pin, nên cần hướng dẫn cấp ngoại lệ pin.
- **Tests:** `node:test` cho server (dùng `fastify.inject()` + PostgreSQL test riêng, reset bằng
  migration) và `vitest` cho client; kịch bản bắt buộc ở mục 8.
- **Deploy:** Docker Compose gồm:
  - `web`: build static React bằng multi-stage Dockerfile, phục vụ bằng Nginx
    (SPA fallback + proxy `/api` sang `api`, truyền `X-Forwarded-For`/`X-Forwarded-Proto`).
  - `api`: Fastify backend (chạy `migrate.js` trước khi mở cổng).
  - `db`: PostgreSQL có healthcheck và named volume bền vững.
  - Reverse proxy ra Internet qua Cloudflare Tunnel (chỉ expose `web`, không expose trực tiếp
    cổng PostgreSQL và `api`).

### Phạm vi MVP (lát cắt đầu tiên, làm đúng phần này trước)

Đăng nhập Google, CRUD hồ sơ trẻ, seed demo gắn với **mỗi phụ huynh đăng nhập lần đầu**,
`Overview` + `ChildDetail` với biểu đồ/heatmap/xếp hạng app, CRUD rules, alerts và rule evaluator,
audit log ghi ở backend (xem qua `GET /api/audit-logs`, có phân trang và lọc `parent_id`).
**Chưa làm ở MVP:** Android agent, `POST /api/usage`, pairing (`device_pairing_codes`),
job `offline-check`, Family Link connector, `device_commands`, trang AuditLog riêng,
retention job tự động (chỉ ghi chính sách, dọn tay bằng script).

## 3. Cấu trúc thư mục

```text
kidsguard/
├── README.md
├── docker-compose.yml
├── .dockerignore
├── .env.example
├── client/
│   ├── package.json
│   ├── Dockerfile
│   ├── nginx.conf               # SPA fallback + reverse proxy /api -> api
│   ├── index.html
│   ├── vite.config.js           # dev proxy /api -> Fastify
│   └── src/
│       ├── main.jsx
│       ├── App.jsx
│       ├── api/
│       │   └── client.js        # fetch wrapper, gửi X-CSRF-Token, xử lý lỗi/401
│       ├── pages/
│       │   ├── Login.jsx
│       │   ├── Overview.jsx     # tổng hợp hôm nay của mọi trẻ + cảnh báo mới
│       │   ├── Children.jsx     # danh sách trẻ, thêm/sửa/xóa hồ sơ
│       │   ├── ChildDetail.jsx  # usage, app, nguồn dữ liệu, tóm tắt rules, lịch sử usage 7/14/30 ngày của 1 trẻ
│       │   ├── Rules.jsx        # CRUD giới hạn ngày, giờ ngủ/giờ học (lịch tham chiếu), app_block ("App cần cảnh báo"), app_limit
│       │   ├── Alerts.jsx       # danh sách cảnh báo, lọc, đánh dấu đã đọc
│       │   └── Settings.jsx     # múi giờ, nguồn dữ liệu mặc định, xóa dữ liệu demo/tài khoản (+ ghép nối thiết bị ở [Phase 2])
│       ├── components/
│       │   ├── layout/          # sidebar, header, child switcher
│       │   ├── charts/          # UsageChart, AppRanking, DailyHeatmap (SVG)
│       │   └── ui/              # button, card, table, dialog, badge
│       └── styles/
│           ├── tokens.css       # biến màu, khoảng cách, bo góc, font
│           ├── base.css         # reset, layout nền, typography
│           ├── components/      # CSS riêng từng component
│           └── pages/           # CSS riêng từng trang
├── server/
│   ├── package.json
│   ├── Dockerfile
│   └── src/
│       ├── index.js             # khởi tạo Fastify, plugins (helmet, rate-limit, cookie), routes, jobs
│       ├── config.js            # đọc & validate biến môi trường (fail-fast khi thiếu/sai)
│       ├── db.js                # pool PostgreSQL + helper transaction
│       ├── auth/
│       │   ├── google.js        # OAuth 2.0 + OIDC (state, nonce, PKCE)
│       │   └── session.js       # verify session token_hash, CSRF HMAC, guard parent_id, device token auth
│       ├── schemas/             # JSON Schema dùng chung (children, usage, rules, alerts, devices, common error)
│       ├── routes/
│       │   ├── health.js        # GET /api/health (trạng thái tiến trình + DB, không lộ chi tiết)
│       │   ├── auth.js
│       │   ├── overview.js      # GET /api/overview (tránh N+1 từ UI, không cộng trộn is_demo)
│       │   ├── children.js
│       │   ├── devices.js       # [Phase 2] placeholder: thiết bị + mã ghép nối
│       │   ├── usage.js         # query biểu đồ/app (+ POST /api/usage ingest ở [Phase 2])
│       │   ├── rules.js
│       │   ├── alerts.js
│       │   └── audit.js
│       ├── services/            # children, devices [Phase 2], usage, rules, rule-evaluator, alerts, audit, overview, demo-seed
│       ├── jobs/
│       │   ├── offline-check.js # [Phase 2] phát hiện thiết bị offline >24h + dedupe alert
│       │   └── cleanup.js       # dọn oauth_flows, sessions (+ device_pairing_codes ở [Phase 2]) hết hạn
│       ├── connectors/
│       │   ├── README.md        # giao ước từng loại nguồn dữ liệu (mock/push/pull)
│       │   └── mock.js          # adapter demo/seed
│       ├── scripts/
│       │   ├── migrate.js       # chạy SQL migrations dưới advisory lock, lưu schema_migrations
│       │   └── seed.js          # CLI gọi lại services/demo-seed.js cho một parent cụ thể (idempotent)
│       └── lib/
│           ├── crypto.js        # SHA-256 token hash, HMAC CSRF, timingSafeEqual
│           ├── errors.js        # chuẩn lỗi API + error handler
│           ├── timezone.js      # chuẩn hóa ngày & validate IANA timezone
│           └── audit.js         # ghi audit_logs có redaction field nhạy cảm
├── database/
│   ├── migrations/
│   │   └── 001_init.sql         # chỉ tạo bảng MVP (không tạo device_pairing_codes, connector_accounts, device_commands)
│   └── seed.sql                 # dữ liệu mẫu tham chiếu: 2 trẻ demo, 2 thiết bị mock, usage 14 ngày
├── android-agent/               # [Phase 2] app Kotlin riêng
└── tests/
    ├── server/                  # auth, CSRF, IDOR, usage upsert, rules/alerts, audit redaction
    └── client/                  # component & chart empty/error states
```

Ghi chú thiết kế nguồn dữ liệu:
- **Push ingestion** (`android-agent` gửi vào `POST /api/usage` -> `services/usage.js`) tách khỏi
  **pull/command connector**. Family Link, nếu làm, là module thử nghiệm riêng thêm sau, không
  nằm trong cây thư mục MVP.
- Giao ước cho pull/command connector (`connectors/README.md`): `getStatus()`,
  `fetchChildren(account)`, `fetchUsage(account, childRef, range)`,
  `applyRule(account, childRef, rule)`, `disconnect(account)`. Nguồn nào không hỗ trợ thao tác
  nào phải trả lỗi có mã rõ ràng (`UNSUPPORTED_OPERATION`), không giả lập thành công.
- `mock.js` chỉ tạo dữ liệu nguồn `mock` khi chạy seed hoặc khi `DEMO_MODE=true`.

### Luồng demo/seed

`config.js` bắt buộc **fail-fast** nếu `NODE_ENV=production` mà `DEMO_MODE=true`.
Khi `DEMO_MODE=true` ở dev/demo, **mỗi phụ huynh đăng nhập lần đầu**
(`parents.demo_seeded_at IS NULL`) được `demo-seed` service tạo 2 trẻ demo (`is_demo = true`)
kèm thiết bị mock và usage 14 ngày trong một transaction, chống trùng đồng thời bằng
`SELECT ... FROM parents WHERE id = $1 FOR UPDATE` + kiểm tra `demo_seeded_at IS NULL`,
partial unique index `children_demo_unique_idx` với `ON CONFLICT DO NOTHING`, rồi cập nhật
`parents.demo_seeded_at = now()` (xóa dữ liệu demo xong đăng nhập lại không tự seed lại).
Settings có nút xóa toàn bộ dữ liệu demo. Dữ liệu demo không bao giờ trộn với trẻ thật
trong cùng một biểu đồ tổng.

### Luật chuyển nguồn dữ liệu và thời điểm chạy rule evaluator

- **Chuyển `primary_source` (`mock` → `agent`):** khi thiết bị Android agent thật đầu tiên của
  một trẻ gửi `POST /api/usage` thành công (phase 2) và
  `primary_source = 'mock' AND primary_source_locked = false`, backend tự chuyển sang `'agent'`
  trong cùng transaction, ghi audit log `child.primary_source_auto_switched` và hiển thị thông báo
  rõ trên UI. Phụ huynh đổi thủ công qua `PATCH /api/children/:id` (kể cả đổi ngược
  `agent` → `mock`) thì backend đặt `primary_source_locked = true`, các lần ingest sau không
  ghi đè lựa chọn của phụ huynh.
- **Rule evaluator chạy khi:** tạo/sửa/bật lại rule (`POST`/`PATCH /api/rules`) cho **ngày hiện tại**
  theo timezone của trẻ/phụ huynh, và khi usage mới được ghi (seed demo ở MVP, `POST /api/usage`
  ở phase 2) cho các ngày bị ảnh hưởng. Cảnh báo dùng `dedupe_key` duy nhất theo rule/ngày:
  `<type>:<child_id>:<rule_id>:<YYYY-MM-DD>` (và `device_offline:<device_id>:<YYYY-MM-DD>` ở
  phase 2) với `ON CONFLICT DO NOTHING`.

## 4. Mô hình dữ liệu (PostgreSQL)

Quy ước chung đã chốt:
- PK: `BIGINT GENERATED ALWAYS AS IDENTITY`. UUID không tự làm hệ thống an toàn hơn;
  an toàn nằm ở kiểm tra ownership theo `parent_id`.
- API base path: `/api`. Agent gửi kèm `payload_version` trong body để nâng cấp giao thức sau này.
- Heatmap: theo **ngày** (calendar grid) từ `app_usage_daily`. Không làm heatmap thứ × giờ ở MVP.
- Thời gian sự kiện: `TIMESTAMPTZ NOT NULL DEFAULT now()`; ngày sử dụng: `DATE` tính theo
  `timezone` của trẻ/phụ huynh (mặc định `Asia/Ho_Chi_Minh`, tránh lệch ngày do UTC).
- Chuỗi: `TEXT` + `CHECK` (không dùng `VARCHAR(n)` / `CHAR(n)` / `TIMESTAMP` không múi giờ / `SERIAL`).
- Mọi FK có hành động `ON DELETE` rõ ràng và **index riêng** trên cột FK (PostgreSQL không tự index FK).
- Nhất quán quan hệ cha-con bằng composite FK: `children` có `UNIQUE (id, parent_id)`,
  `devices` có `UNIQUE (id, child_id)`, `rules` có `UNIQUE (id, child_id)`; các bảng con tham chiếu
  cặp khóa này để không thể ghi `parent_id`/`child_id` lệch nhau.
- Mọi truy vấn dữ liệu con phải lọc theo `parent_id` lấy từ session (hoặc join qua
  `children.parent_id`), không bao giờ tin `parent_id`/`child_id` từ client nếu chưa xác minh
  quyền sở hữu.

Các bảng chính:

- `schema_migrations`: `version TEXT PRIMARY KEY`, `applied_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
- `oauth_flows`: `state_hash TEXT PRIMARY KEY`, `nonce TEXT NOT NULL`, `code_verifier TEXT NOT NULL`,
  `expires_at TIMESTAMPTZ NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`. Index: `(expires_at)`.
- `parents`: `id`, `google_sub TEXT NOT NULL UNIQUE`, `email TEXT NOT NULL`
  (unique index `LOWER(email)`), `name TEXT NOT NULL`, `avatar_url TEXT`,
  `timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'`, `demo_seeded_at TIMESTAMPTZ`,
  `created_at`, `updated_at`.
- `sessions`: `id` (PK), `token_hash TEXT NOT NULL UNIQUE` (SHA-256 của session token trong cookie),
  `parent_id` FK -> `parents` (`ON DELETE CASCADE`), `expires_at TIMESTAMPTZ NOT NULL`,
  `last_seen_at TIMESTAMPTZ`, `revoked_at TIMESTAMPTZ`, `created_at`.
  Index: `(parent_id)`, `(expires_at)`. Không lưu CSRF token/hash; CSRF suy ra bằng HMAC.
- `children`: `id`, `parent_id` FK -> `parents` (`ON DELETE CASCADE`),
  `display_name TEXT NOT NULL`, `google_email TEXT` (chỉ nhận diện, không lưu mật khẩu),
  `birth_year INT CHECK (birth_year >= 1990)` (backend validate thêm `<= năm hiện tại` để tránh hardcode năm dễ lỗi thời),
  `avatar_url TEXT`, `timezone TEXT` (nullable, fallback về `parents.timezone`),
  `primary_source TEXT NOT NULL DEFAULT 'mock' CHECK (primary_source IN ('mock','agent'))`
  (tránh cộng trùng khi trẻ có dữ liệu từ nhiều nguồn),
  `primary_source_locked BOOLEAN NOT NULL DEFAULT false` (đặt `true` khi phụ huynh chọn thủ công
  qua `PATCH /api/children/:id`, backend không tự ghi đè nữa),
  `is_demo BOOLEAN NOT NULL DEFAULT false`,
  `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived'))`,
  `created_at`, `updated_at`, `UNIQUE (id, parent_id)`. Index: `(parent_id, status)`.
  Khóa chống trùng demo seed khi 2 request đăng nhập đồng thời:
  `CREATE UNIQUE INDEX children_demo_unique_idx ON children (parent_id, display_name) WHERE is_demo = true;`
- `devices`: `id`, `child_id` FK -> `children` (`ON DELETE CASCADE`), `name TEXT NOT NULL`,
  `platform TEXT NOT NULL CHECK (platform IN ('android','ios','web','mock'))`, `os_version TEXT`,
  `agent_version TEXT`, `battery_level INT CHECK (battery_level BETWEEN 0 AND 100)`,
  `is_charging BOOLEAN`, `agent_token_hash TEXT UNIQUE` (nullable với thiết bị `mock`;
  hash SHA-256 của token >= 256-bit), `is_demo BOOLEAN NOT NULL DEFAULT false`,
  `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked'))`,
  `last_seen_at TIMESTAMPTZ`, `revoked_at TIMESTAMPTZ`, `created_at`, `updated_at`,
  `UNIQUE (id, child_id)`. Index: `(child_id)`, `(status, last_seen_at)`.
- `device_pairing_codes` (phase 2): `id`, `child_id` FK -> `children` (`ON DELETE CASCADE`),
  `created_by` FK -> `parents` (`ON DELETE SET NULL`), `code_hash TEXT NOT NULL UNIQUE`,
  `expires_at TIMESTAMPTZ NOT NULL`, `used_at TIMESTAMPTZ`, `created_at`.
  Mã ghép nối 12 ký tự base32, TTL 10 phút, dùng một lần bằng update nguyên tử
  (`UPDATE ... WHERE used_at IS NULL AND expires_at > now()`), endpoint đổi mã có rate limit.
  Index: `(child_id)`, `(expires_at)`.
- `app_usage_daily`: `id`, `child_id` FK -> `children` (`ON DELETE CASCADE`),
  `device_id NOT NULL` (mọi nguồn `mock`/`agent` đều gắn thiết bị; composite FK
  `(device_id, child_id)` -> `devices (id, child_id)`, `ON DELETE CASCADE`),
  `date DATE NOT NULL`, `package_name TEXT NOT NULL`, `app_name TEXT NOT NULL`,
  `foreground_seconds BIGINT NOT NULL CHECK (foreground_seconds BETWEEN 0 AND 90000)`
  (chặn số liệu lỗi từ agent, vẫn đủ cho ngày đổi giờ DST 25h),
  `launch_count INT NOT NULL DEFAULT 0 CHECK (launch_count >= 0)`,
  `source TEXT NOT NULL CHECK (source IN ('mock','agent'))`,
  `reported_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
  - Ràng buộc idempotent upsert: `UNIQUE (child_id, device_id, date, package_name, source)`.
  - Index truy vấn biểu đồ: `(child_id, source, date DESC)`.
  - Xóa thiết bị sẽ xóa usage của thiết bị đó; muốn giữ lịch sử thì dùng `status = 'revoked'`
    thay vì xóa cứng.
- `rules`: `id`, `child_id` FK -> `children` (`ON DELETE CASCADE`),
  `type TEXT NOT NULL CHECK (type IN ('daily_limit','bedtime','school_time','app_block','app_limit'))`,
  `target_package TEXT` (bắt buộc với `app_block`/`app_limit`, `NULL` với rule toàn thiết bị;
  `config` **không** lặp lại `package_name`),
  `config JSONB NOT NULL CHECK (jsonb_typeof(config) = 'object')`,
  `enabled BOOLEAN NOT NULL DEFAULT true`, `updated_by` FK -> `parents` (`ON DELETE SET NULL`),
  `CHECK ((type IN ('app_block','app_limit') AND target_package IS NOT NULL) OR (type NOT IN ('app_block','app_limit') AND target_package IS NULL))`,
  `created_at`, `updated_at`, `UNIQUE (id, child_id)`. Index: `(child_id, enabled)`, `(child_id, type)`.
  - Schema `config` validate ở backend theo từng `type`; `days` dùng ISO weekday
    (**1 = thứ Hai … 7 = Chủ nhật**):
    - `daily_limit`: `{ "minutes": 120, "days": [1,2,3,4,5,6,7] }` — **đánh giá cảnh báo ở MVP**.
    - `bedtime` / `school_time`: `{ "start": "21:30", "end": "06:30", "days": [1,2,3,4,5] }`
      (`end < start` nghĩa là qua nửa đêm) — **chỉ lưu lịch cấu hình tham chiếu ở MVP, chưa đánh
      giá và chưa sinh cảnh báo**, vì `app_usage_daily` chỉ có tổng theo ngày, không biết thời
      điểm dùng máy. Chỉ bật đánh giá khi Phase 2+ thêm `app_usage_hourly`/`app_usage_sessions`.
    - `app_block` (nhãn UI MVP: **"App cần cảnh báo"**, chưa chặn thật): `{}` (package nằm ở
      `target_package`) — **đánh giá cảnh báo ở MVP** khi `foreground_seconds > 0`.
    - `app_limit` (package nằm ở `target_package`): `{ "minutes": 30 }` — **đánh giá cảnh báo ở MVP**.
  - Chống rule đang bật bị trùng:
    - `CREATE UNIQUE INDEX rules_active_daily_limit_idx ON rules (child_id) WHERE type = 'daily_limit' AND enabled;`
    - `CREATE UNIQUE INDEX rules_active_app_rule_idx ON rules (child_id, type, target_package) WHERE type IN ('app_block','app_limit') AND enabled;`
  - Ý nghĩa thực thi: MVP/phase 2 rules **không chặn thiết bị**; rule evaluator chỉ tạo cảnh báo
    cho `daily_limit`, `app_limit` và `app_block` ("App cần cảnh báo").
- `alerts`: `id`, `parent_id NOT NULL`, `child_id NOT NULL`, `device_id` (nullable),
  `rule_id` (nullable), composite FK (PG15+):
  - `(child_id, parent_id)` -> `children (id, parent_id)` (`ON DELETE CASCADE`),
  - `(device_id, child_id)` -> `devices (id, child_id)` (`ON DELETE SET NULL (device_id)`),
  - `(rule_id, child_id)` -> `rules (id, child_id)` (`ON DELETE SET NULL (rule_id)`),
  `type TEXT NOT NULL CHECK (type IN ('daily_limit_exceeded','app_limit_exceeded','blocked_app_used','device_offline'))`,
  `severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical'))`,
  `message TEXT NOT NULL`, `metadata JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `dedupe_key TEXT` (unique partial index: `CREATE UNIQUE INDEX alerts_dedupe_key_idx ON alerts (dedupe_key) WHERE dedupe_key IS NOT NULL;`;
  mẫu: `<type>:<child_id>:<rule_id>:<YYYY-MM-DD>`, `device_offline:<device_id>:<YYYY-MM-DD>`),
  `is_read BOOLEAN NOT NULL DEFAULT false`, `read_at TIMESTAMPTZ`, `created_at`.
  Index: `(parent_id, is_read, created_at DESC)`, `(child_id, created_at DESC)`.
- `audit_logs`: `id`, `parent_id` FK -> `parents` (`ON DELETE CASCADE`),
  `child_id` FK -> `children` (`ON DELETE SET NULL`),
  `target_type TEXT NOT NULL CHECK (target_type IN ('parent','child','device','rule'))`
  (chỉ mở thêm `'connector'`, `'command'` khi làm migration Phase 3),
  `target_id TEXT`, `action TEXT NOT NULL`, `before JSONB`, `after JSONB`, `created_at`.
  Index: `(parent_id, created_at DESC)`, `(child_id, created_at DESC)`.
  Không bao giờ lưu bí mật trong `before`/`after`; khi xóa trẻ, service redact `before`/`after`
  của các dòng có `child_id = $1` thành `{ "redacted": true }` trong cùng transaction trước khi FK
  đặt `child_id = NULL`.
- Bảng phase thử nghiệm / phase 2 (migration riêng, **không** tạo ở `001_init.sql`):
  `device_pairing_codes` (phase 2), `connector_accounts` và `device_commands` (phase 3).

Chính sách lưu trữ dữ liệu (retention đề xuất, cấu hình qua env, dọn bằng script/job):
- `app_usage_daily`: 90–365 ngày.
- `alerts` đã đọc: 90 ngày.
- `audit_logs`: 180 ngày (xóa tài khoản thì xóa cascade theo `parent_id`).
- `oauth_flows`, `sessions` (+ `device_pairing_codes` ở phase 2) hết hạn: xóa định kỳ bởi `jobs/cleanup.js`.
- Bản backup database cũng chứa dữ liệu trẻ em: đặt thời hạn giữ backup và không đưa backup
  lên repo public.

## 5. Biến môi trường tối thiểu (`.env.example`)

```text
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:5173
TRUST_PROXY=false
DATABASE_URL=postgres://kidsguard:change-me@localhost:5432/kidsguard
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:5173/api/auth/google/callback
CSRF_SECRET=                     # >= 32 bytes ngẫu nhiên (HMAC-SHA256 CSRF token)
SESSION_TTL_DAYS=7
RETENTION_USAGE_DAYS=180
DEMO_MODE=true                   # dev/demo only; config.js fail-fast nếu NODE_ENV=production và DEMO_MODE=true
```

## 6. Tính năng theo phase

### Phase 1 — MVP dashboard (làm trước, đúng lát cắt ở mục 2)
- Đăng nhập phụ huynh bằng Google OAuth (OIDC, `state`/`nonce`/PKCE), đăng xuất, xóa dữ liệu/tài khoản.
- CRUD hồ sơ trẻ; chọn múi giờ và `primary_source` (chống tính trùng); seed demo gắn với
  **mỗi phụ huynh đăng nhập lần đầu** khi `DEMO_MODE=true`, xóa được dữ liệu demo trong Settings.
- Trang `Overview` (1 request tổng hợp, tách riêng trẻ thật và trẻ demo) + trang `ChildDetail`
  với dữ liệu seed/mock.
- Biểu đồ thời gian sử dụng 7/14/30 ngày, xếp hạng app dùng nhiều nhất, heatmap theo ngày.
  Mặc định chỉ đọc `primary_source`; tham số `source` chỉ dùng khi phụ huynh chủ động xem nguồn khác,
  không bao giờ cộng các nguồn với nhau.
- CRUD rules (`POST` tạo, `PATCH` sửa, `DELETE` xóa). Rule evaluator chạy **khi tạo/sửa/bật lại
  rule** (cho ngày hiện tại) **và khi usage mới được ghi** (seed/ingest), tạo alerts có `dedupe_key`
  cho `daily_limit`, `app_limit` và `app_block` (nhãn UI: "App cần cảnh báo"). `bedtime`/`school_time`
  chỉ lưu lịch cấu hình tham chiếu, **chưa sinh cảnh báo ở MVP**.
- Alerts trong dashboard (`daily_limit_exceeded`, `app_limit_exceeded`, `blocked_app_used`); lọc và
  đánh dấu đã đọc. (Job `offline-check` >24h chuyển sang Phase 2.)
- Audit log ghi ở backend cho mọi thay đổi rules, trẻ, thiết bị; xem qua `GET /api/audit-logs`.

### Phase 2 — Android agent
- Phụ huynh tạo mã ghép nối TTL 10 phút (`POST /api/children/:id/pairing-codes`),
  app Kotlin quét QR/nhập mã để nhận `device_token`.
- Đọc app usage bằng `UsageStatsManager.queryEvents()` (cần quyền Usage Access) và
  `WorkManager` đồng bộ định kỳ về `POST /api/usage`.
- Lưu token bằng Android Keystore, giao tiếp HTTPS, thu hồi token từ dashboard
  (muốn cấp lại thì ghép nối lại, không có endpoint xoay token riêng).
- Hiển thị trạng thái thiết bị: lần đồng bộ cuối, pin (`battery_level`, `is_charging`),
  `agent_version`, `os_version`.
- Job `offline-check.js` phát hiện thiết bị offline >24h + `dedupe_key` (`device_offline:<device_id>:<YYYY-MM-DD>`).
- Agent giai đoạn này chỉ **giám sát**, không khóa thiết bị hay chặn app.

### Phase 3 — Family Link connector (thử nghiệm riêng, có thể bỏ hẳn)
- Cảnh báo rõ trong UI trước khi kết nối: nguồn unofficial, có rủi ro ngừng hoạt động,
  checkpoint hoặc vi phạm điều khoản Google.
- Kết nối bằng phiên phụ huynh (mã hóa `AES-256-GCM`), đọc danh sách trẻ/usage từ API nội bộ,
  hỗ trợ ngắt kết nối và xóa payload ngay.
- Gửi lệnh tức thời qua `device_commands` và đổi giới hạn.
- Chỉ bắt đầu phase này sau khi MVP + agent chạy ổn và có quyết định riêng về rủi ro ToS.

## 7. API chính

Quy ước chung:
- Base path: `/api`. Agent gửi `payload_version` trong body.
- Mọi endpoint dashboard kiểm tra session (`parent_id`) và trả `404` khi truy cập ID thuộc
  phụ huynh khác (tránh dò ID).
- Mọi endpoint thay đổi dữ liệu dùng session cookie bắt buộc có header `X-CSRF-Token` và
  `Origin` hợp lệ.
- Format lỗi thống nhất: `{ "error": { "code": "...", "message": "...", "details": [...] } }`.
- Phân trang cho danh sách dài (`alerts`, `audit-logs`): `?page=1&limit=20`
  (giới hạn `limit <= 100`), trả `{ data, pagination: { page, limit, total, pages } }`.
- `POST /api/usage` xác thực bằng `Authorization: Bearer <device_token>`; server suy ra
  `device_id` và `child_id` từ DB, bỏ qua/không tin `child_id` trong body. Giới hạn batch
  tối đa 500 bản ghi/request.
- **Ngữ nghĩa usage payload:** mỗi bản ghi là **tổng lũy kế (snapshot)** của một package trong
  một ngày theo timezone của trẻ, kèm `reported_at` của thiết bị. Server từ chối `reported_at`
  vượt giờ server quá 5 phút (`CLOCK_SKEW_REJECTED`). Khi upsert, chỉ cập nhật nếu
  `EXCLUDED.reported_at >= app_usage_daily.reported_at` **và**
  `EXCLUDED.foreground_seconds >= app_usage_daily.foreground_seconds`, nên gửi lại cùng payload,
  snapshot cũ đến muộn hoặc tổng bị lùi (agent mất quyền/events bị xóa) đều không nhân đôi và
  không làm lùi số liệu. `date` không được ở tương lai quá 1 ngày so với giờ server.

```text
# Health & Auth
GET    /api/health                          trạng thái tiến trình + DB (không lộ chi tiết)
GET    /api/auth/google                     bắt đầu OAuth (tạo state/nonce/PKCE)
GET    /api/auth/google/callback            verify state/nonce/code, tạo session
POST   /api/auth/logout                     thu hồi session + xóa cookie
GET    /api/me                              thông tin phụ huynh + csrf_token
PATCH  /api/me                              cập nhật name, timezone (validate IANA; cấm sửa email/google_sub)
DELETE /api/me                              xóa tài khoản và toàn bộ dữ liệu

# Dashboard Overview & Children
GET    /api/overview                        tổng hợp hôm nay tách riêng nhóm trẻ thật và is_demo + cảnh báo chưa đọc
GET    /api/children                        danh sách trẻ của phụ huynh
POST   /api/children                        tạo hồ sơ trẻ
GET    /api/children/:id                    chi tiết trẻ + tóm tắt thiết bị/rules
PATCH  /api/children/:id                    sửa hồ sơ trẻ (đổi primary_source sẽ bật primary_source_locked = true)
DELETE /api/children/:id                    xóa hồ sơ trẻ, dữ liệu liên quan, redact audit log
DELETE /api/me/demo-data                    xóa riêng dữ liệu demo (is_demo = true)

# Usage & Apps
GET    /api/children/:id/usage?days=14&source=...   days ∈ {7,14,30} hoặc range from/to (tối đa 90 ngày); mặc định primary_source
GET    /api/children/:id/apps?date=YYYY-MM-DD&source=...
POST   /api/usage                           [Phase 2] agent gửi snapshot usage + pin/version (device token, upsert idempotent)

# Devices & Pairing [Phase 2]
GET    /api/children/:id/devices
POST   /api/children/:id/pairing-codes      tạo mã ghép nối 10 phút (hash lưu DB)
POST   /api/devices/pair                    agent đổi mã ghép nối lấy device_token (rate limited)
POST   /api/devices/:id/revoke              thu hồi device token

# Rules
GET    /api/rules?childId=...
POST   /api/rules                           tạo rule (validate config, trả 409 nếu trùng active daily_limit/app rule, chạy evaluator, ghi audit log)
PATCH  /api/rules/:id                       sửa/bật/tắt rule (trả 409 nếu bật trùng, chạy evaluator, ghi audit log)
DELETE /api/rules/:id                       xóa rule (ghi audit log)

# Alerts & Audit
GET    /api/alerts?childId=...&isRead=...&page=1&limit=20
PATCH  /api/alerts/:id/read                 đánh dấu đã đọc
POST   /api/alerts/read-all                 đánh dấu tất cả đã đọc
GET    /api/audit-logs?childId=...&targetType=...&page=1&limit=20
```

Endpoint connector (`/api/connectors/...`) chỉ thêm ở phase 3 cùng migration của nó.

## 8. Kịch bản kiểm thử bắt buộc trước khi coi MVP đạt

**Bắt buộc ở MVP:**
- Auth, OAuth & CSRF: callback sai/hết hạn/dùng lại `state` trong `oauth_flows` bị từ chối;
  request `POST`/`PATCH`/`DELETE` thiếu hoặc sai `X-CSRF-Token`, hoặc thiếu cả `Origin` và
  `Referer`, trả `403`; `DEMO_MODE=true` ở production hoặc `CSRF_SECRET` ngắn hơn 32 bytes khiến
  server không khởi động.
- Cô lập dữ liệu (IDOR) & composite FK: phụ huynh A truy cập/sửa/xóa `child`, `rule`, `alert`,
  `device` của phụ huynh B nhận `404`; DB từ chối `app_usage_daily` hoặc `alerts` trỏ `device_id`,
  `rule_id`, `parent_id` lệch trẻ/phụ huynh.
- Overview & tách dữ liệu demo: `GET /api/overview` không cộng trộn thời gian sử dụng của trẻ
  `is_demo = true` vào tổng của trẻ thật.
- Rules & Alerts: validate sai `config` trả `400`; tạo/bật trùng `daily_limit` hoặc cùng
  `(type, target_package)` trả `409`; tạo/sửa/bật lại `daily_limit`, `app_limit`, `app_block`
  chạy `rule-evaluator` ngay cho ngày hiện tại và sinh đúng 1 cảnh báo theo `dedupe_key` dù chạy
  lặp; `bedtime`/`school_time` **không** sinh cảnh báo ở MVP; ranh giới ngày đúng theo
  `Asia/Ho_Chi_Minh`.
- Demo seed đồng thời & khóa nguồn: 2 request đăng nhập lần đầu song song cho cùng 1 phụ huynh
  chỉ tạo đúng 1 bộ trẻ demo; xóa dữ liệu demo xong đăng nhập lại không tự seed lại; đổi thủ công
  `primary_source` đặt `primary_source_locked = true`.
- Migration song song & ràng buộc DB: chạy 2 tiến trình `migrate.js` cùng lúc không xung đột nhờ
  `pg_advisory_lock`; DB từ chối `app_block`/`app_limit` thiếu `target_package`,
  `audit_logs.target_type` ngoài danh sách MVP và `foreground_seconds > 90000`.
- Audit log: thay đổi rule/child tạo dòng `audit_logs` đầy đủ `before`/`after`; không xuất hiện
  token/cookie/payload nhạy cảm trong log; xóa trẻ xong `before`/`after` của trẻ đó bị redact
  thành `{ "redacted": true }`.

**Bắt buộc khi làm `[Phase 2]` (Android agent):**
- Usage ingestion (`POST /api/usage`): gửi lại cùng snapshot 2 lần không đổi `foreground_seconds`;
  snapshot cũ (`reported_at` nhỏ hơn) hoặc tổng bị lùi (`foreground_seconds` nhỏ hơn) bị bỏ qua;
  `reported_at` vượt giờ server >5 phút trả `CLOCK_SKEW_REJECTED`; token sai/đã thu hồi trả `401`;
  body chứa `child_id` khác không ghi chéo sang trẻ khác; `primary_source_locked = true` không bị
  ghi đè; job `offline-check` >24h tạo đúng 1 cảnh báo theo `dedupe_key`.

## 9. Backlog sau MVP (chưa chặn code)

- **Thương hiệu & pháp lý:** kiểm tra trademark/domain nếu định thương mại hóa tên `KidsGuard`.
- **Giá trị sản phẩm:** thông báo đẩy / email / Telegram cho alerts; cơ chế chặn thật thay cho
  nhãn UI "App cần cảnh báo".
- **Minh bạch phía trẻ:** màn hình thông báo và đồng ý rõ ràng trên thiết bị trẻ ở Phase 2;
  xác minh quyền phụ huynh ngoài `google_email` nhập tay.
- **Độ chính xác Android `queryEvents()`:** test máy thật với split-screen, picture-in-picture,
  khóa màn hình, khởi động lại và khác biệt ROM.
- **Vận hành & chất lượng:** allowlist/invite khi deploy public, xuất dữ liệu trước khi xóa
  tài khoản, backup/restore PostgreSQL, CI/lint, mock Google OAuth khi test, trang UI AuditLog.
- **Cảnh báo theo khung giờ:** bảng `app_usage_hourly` hoặc `app_usage_sessions` để bật
  đánh giá `bedtime`/`school_time`.
- **Family Link connector (unofficial):** ngoài roadmap chính, chỉ xem xét riêng nếu chấp nhận
  rủi ro API nội bộ và ToS/checkpoint tài khoản phụ huynh.
- Chưa chốt: repo public hay private, deploy VPS + Cloudflare Tunnel hay chỉ local/demo.

## 10. Prompt dựng MVP bằng Antigravity

Dán nguyên văn đoạn dưới đây kèm file này khi bắt đầu build:

```text
Hãy dựng MVP KidsGuard đúng theo file MVP.md đính kèm. Đọc toàn bộ file trước khi code
và coi đó là nguồn sự thật duy nhất; chỗ nào mâu thuẫn thì ưu tiên các mục "đã chốt" và
"Phạm vi MVP".

Stack bắt buộc: React + Vite JavaScript (JSX) + React Router, CSS thuần dark pro,
Node.js + Fastify JavaScript, PostgreSQL qua pg + SQL migration thuần.
Tuyệt đối không dùng Next.js, Tailwind hay TypeScript.

Chỉ làm Phase 1 (web dashboard + dữ liệu mock/demo). Không làm Android agent,
không làm POST /api/usage, không làm pairing/offline-check, không làm Family Link
connector, không tạo bảng device_pairing_codes/device_commands/connector_accounts
trong migration 001_init.sql. audit_logs.target_type chỉ gồm parent/child/device/rule.
Bedtime/school_time chỉ lưu lịch cấu hình tham chiếu, không sinh cảnh báo.

Bắt buộc đúng các điểm: Google OAuth state/nonce/PKCE với oauth_flows dùng một lần,
session token_hash, CSRF HMAC (CSRF_SECRET >= 32 bytes) + kiểm tra Origin/Referer,
chống IDOR (404), composite FK cho cả app_usage_daily và alerts (device_id, rule_id,
parent_id), không lộ stack trace/SQL error ở production, demo seed idempotent theo
từng phụ huynh đăng nhập lần đầu (demo_seeded_at + FOR UPDATE + partial unique index),
DEMO_MODE fail-fast ở production, primary_source_locked, Overview không cộng trộn
is_demo, rule evaluator chạy khi tạo/sửa/bật lại rule và khi usage mới được ghi,
alerts có dedupe_key (gồm rule_id), audit log có redaction và redact PII khi xóa trẻ.

Làm xong phải tự kiểm chứng và báo cáo trung thực: cài dependencies, build client,
kiểm tra cú pháp server, chạy unit test logic thuần, và nếu có PostgreSQL thì chạy
migration + test các kịch bản MVP ở mục 8. Không tự khẳng định đã pass OAuth live nếu
chưa kiểm chứng bằng credential thật; phần nào chưa kiểm chứng được phải nói rõ.
Cuối cùng liệt kê cây thư mục, cách chạy local và các biến môi trường cần điền.
```
