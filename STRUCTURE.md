# KidsGuard — Cấu trúc project

> Parental monitoring dashboard for viewing children's device and app usage.
> Nền tảng hỗ trợ phụ huynh theo dõi thời gian sử dụng thiết bị và ứng dụng của trẻ.

Chốt tên: `KidsGuard` (20/12/2026). Rà soát cuối trước khi code MVP: 20/12/2026. Trạng thái: sẵn sàng dựng khung MVP, chưa tạo repo, chưa code.

## 1. Định vị, giới hạn kỹ thuật và phạm vi MVP

KidsGuard là dashboard cho **phụ huynh** xem thời gian sử dụng thiết bị/ứng dụng của trẻ,
đặt quy tắc cảnh báo theo ngày/app, nhận cảnh báo trong dashboard và lưu lịch sử thay đổi.
Tài liệu **không** hứa đọc hoạt động nội bộ của tài khoản Google.

Google **không công bố API Family Link chính thức** cho bên thứ ba để đọc screen time,
khóa thiết bị hay đổi giới hạn. Vì vậy MVP chỉ tập trung vào dashboard + dữ liệu mock;
nguồn dữ liệu được tách rõ theo mô hình tích hợp:

| Nguồn dữ liệu | Mô hình tích hợp | Trạng thái | Độ tin cậy / Giới hạn |
|---|---|---|---|
| Mock / seed | Đọc/ghi trực tiếp PostgreSQL | **MVP** | Cao; dùng demo, phát triển UI, test |
| Android agent trên máy trẻ | **Push** (`POST /api/usage`) | Phase 2 | Trung bình–cao; cần cài app + Usage Access; bị ảnh hưởng bởi tối ưu pin OEM; **chỉ đọc usage, không tự khóa máy/chặn app** |
| Family Link connector (unofficial) | **Pull + command** qua phiên phụ huynh | Ngoài roadmap chính (backlog) | Thử nghiệm, dễ vỡ, rủi ro ToS/checkpoint tài khoản phụ huynh; **không nằm trong migration MVP** |

Nguyên tắc an toàn và quyền riêng tư:
- Không bao giờ lưu mật khẩu Google của phụ huynh hay của trẻ.
- Đăng nhập phụ huynh chỉ dùng OpenID Connect / Google OAuth 2.0 với scope tối thiểu (`openid email profile`); **không lưu Google `access_token`/`refresh_token`**.
- Mọi thao tác thay đổi dữ liệu đều ghi `audit_logs` ở backend (ai làm, đối tượng nào, lúc nào, giá trị trước/sau) và **bắt buộc lọc bỏ (redact)** token, cookie, hash, payload nhạy cảm.
- Dữ liệu trẻ em: hỗ trợ xóa riêng dữ liệu demo, xóa từng trẻ hoặc xóa toàn bộ tài khoản; giới hạn thời hạn lưu trữ (retention); tuyệt đối không dùng dữ liệu thật của trẻ trong repo public hoặc bản demo.
- Minh bạch với trẻ: đây là công cụ giám sát của phụ huynh, không phải phần mềm theo dõi bí mật.

## 2. Tech stack và quyết định đã chốt

Mục tiêu phiên bản: Node.js 22 LTS, PostgreSQL 16/17. Phục vụ **cùng origin** qua reverse proxy để đơn giản hóa cookie/CSRF:

- **Tên project / repo:** `KidsGuard` / `kidsguard`.
- **Phạm vi MVP:** web dashboard + dữ liệu mock/demo (chưa làm Android agent và chưa làm Family Link connector).
- **Khóa chính / API prefix / lịch / heatmap:** `BIGINT GENERATED ALWAYS AS IDENTITY`; `/api`; ISO weekday (`1` = Thứ Hai .. `7` = Chủ Nhật); heatmap theo **ngày** (`DailyHeatmap` dạng calendar grid từ `app_usage_daily`).
- **Frontend:** React + Vite, JavaScript (JSX), React Router.
- **CSS:** CSS thuần, biến màu dùng chung (`tokens.css`), mỗi trang và mỗi component có file CSS riêng. Dark pro, nền phẳng, không gradient/glassmorphism, nút tối thiểu 44px; responsive (mobile), `focus-visible`, tương phản WCAG AA.
- **Backend:** Node.js + Fastify, JavaScript, REST API.
  - Bật `trustProxy` theo biến môi trường khi chạy sau reverse proxy/Cloudflare Tunnel.
  - Error handler tập trung trả JSON lỗi thống nhất, không lộ stack trace hay chi tiết SQL ở production.
  - Header bảo mật (`@fastify/helmet`) và `@fastify/rate-limit` (tối thiểu cho auth, pairing và `POST /api/usage`).
  - Scheduler in-process kiểm tra thiết bị offline >24h (phase 2) và dọn session/pairing code hết hạn.
- **Database:** PostgreSQL, truy vấn bằng `pg` (parameterized query 100%). Schema bằng SQL thuần trong `database/migrations/` + script `server/src/scripts/migrate.js` dùng `pg_advisory_lock`/`pg_advisory_unlock` (khóa cố định trong `try/finally`) trước khi kiểm tra và chạy từng file trong transaction, ghi trạng thái vào `schema_migrations`.
- **Auth & CSRF:**
  - Google OAuth 2.0 Authorization Code flow kèm `state`, `nonce` và PKCE. Lưu tạm `state_hash`, `nonce`, `code_verifier` ở server trong bảng `oauth_flows` (TTL 10 phút, xóa ngay nguyên tử bằng `DELETE ... WHERE state_hash = $1 AND expires_at > now() RETURNING ...` trong callback để đảm bảo dùng đúng 1 lần; bản ghi bỏ dở do `jobs/cleanup.js` dọn).
  - Session lưu phía server bằng `token_hash` (SHA-256 của session token CSPRNG >= 256-bit, không lưu token thô).
  - Cookie: `httpOnly`, `SameSite=Lax`, `Path=/`, `Secure` (bắt buộc ở production/HTTPS).
  - CSRF: sinh bằng `HMAC-SHA256(CSRF_SECRET, session.token_hash)`, trả qua `GET /api/me`, client gửi lại bằng header `X-CSRF-Token` cho mọi request `POST`/`PUT`/`PATCH`/`DELETE`, so sánh bằng `crypto.timingSafeEqual`; kiểm tra thêm `Origin`/`Referer` trùng `APP_ORIGIN`.
  - Môi trường dev: Vite proxy `/api` về Fastify để giữ cùng origin. Không mở CORS wildcard (`*`).
- **Validation:** JSON Schema của Fastify cho `params`, `querystring`, `body`.
- **Charts:** tự vẽ SVG (`UsageChart`, `AppRanking`, `DailyHeatmap`); yêu cầu tối thiểu: responsive `viewBox`, `aria-label`, trạng thái rỗng và tooltip đơn giản.
- **Tests:** `node:test` hoặc `vitest` cho server (`fastify.inject()` + PostgreSQL test) và `vitest` cho client.
- **Deploy:** Docker Compose gồm `web` (Nginx phục vụ React static + SPA fallback + proxy `/api` -> `api`), `api` (Fastify, chạy migration trước khi mở cổng), `db` (PostgreSQL có healthcheck và volume bền vững). Chỉ expose `web` qua Cloudflare Tunnel khi deploy VPS.

## 3. Cấu trúc thư mục

Ghi chú phạm vi: các mục đánh dấu `[Phase 2]` chỉ tạo placeholder hoặc bỏ qua khi dựng khung MVP, tránh phình scope.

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
│       │   ├── ChildDetail.jsx  # usage, app, nguồn dữ liệu, tóm tắt rules của 1 trẻ
│       │   ├── Rules.jsx        # CRUD daily_limit, app_block ("App cần cảnh báo"), app_limit; cấu hình lịch bedtime/school_time (chưa cảnh báo ở MVP)
│       │   ├── Alerts.jsx       # danh sách cảnh báo, lọc, đánh dấu đã đọc
│       │   └── Settings.jsx     # múi giờ, nguồn dữ liệu mặc định, xóa dữ liệu demo/tài khoản (+ ghép nối thiết bị ở [Phase 2])
│       ├── components/
│       │   ├── layout/          # sidebar, header, child switcher
│       │   ├── charts/          # UsageChart, AppRanking, DailyHeatmap (SVG)
│       │   └── ui/              # button, card, table, dialog, badge
│       └── styles/
│           ├── tokens.css
│           ├── base.css
│           ├── components/
│           └── pages/
├── server/
│   ├── package.json
│   ├── Dockerfile
│   └── src/
│       ├── index.js
│       ├── config.js            # đọc & validate biến môi trường (fail-fast, chặn DEMO_MODE=true khi NODE_ENV=production)
│       ├── db.js                # pool PostgreSQL + helper transaction
│       ├── auth/
│       │   ├── google.js        # OAuth 2.0 + OIDC (state, nonce, PKCE)
│       │   └── session.js       # verify token_hash, CSRF HMAC, guard parent_id (+ device token auth ở [Phase 2])
│       ├── schemas/             # JSON Schema (children, usage, rules, alerts, common error)
│       ├── routes/
│       │   ├── health.js        # GET /api/health
│       │   ├── auth.js
│       │   ├── overview.js      # GET /api/overview (tránh N+1)
│       │   ├── children.js
│       │   ├── usage.js         # query biểu đồ/app (+ POST /api/usage ingest ở [Phase 2])
│       │   ├── rules.js
│       │   ├── alerts.js
│       │   ├── audit.js         # backend API tra cứu audit_logs (UI riêng đưa vào backlog)
│       │   └── devices.js       # [Phase 2] placeholder: thiết bị & mã ghép nối
│       ├── services/            # children, usage, rules, rule-evaluator, alerts, audit, overview, demo-seed
│       ├── jobs/
│       │   ├── offline-check.js # [Phase 2] phát hiện thiết bị offline >24h + dedupe alert
│       │   └── cleanup.js       # dọn oauth_flows, sessions (+ device_pairing_codes ở [Phase 2]) hết hạn
│       ├── scripts/
│       │   ├── migrate.js       # pg_advisory_lock + chạy SQL migrations trong transaction, lưu schema_migrations
│       │   └── seed.js          # nạp/cập nhật dữ liệu demo (idempotent)
│       └── lib/
│           ├── crypto.js        # SHA-256 token hash, HMAC-SHA256 CSRF, timingSafeEqual
│           ├── errors.js        # chuẩn lỗi API + error handler
│           ├── timezone.js      # chuẩn hóa ngày theo timezone của gia đình/trẻ
│           └── audit.js         # ghi audit_logs có redaction field nhạy cảm
├── database/
│   ├── migrations/
│   │   └── 001_init.sql         # chỉ gồm các bảng MVP (không tạo bảng Family Link)
│   └── seed.sql                 # mẫu seed tham chiếu cho dev/test
├── android-agent/               # [Phase 2] app Kotlin riêng, chưa dựng ở MVP
└── tests/
    ├── server/                  # auth, CSRF, IDOR, demo seed race, usage snapshot, rule evaluator, audit redaction
    └── client/                  # component & chart empty/error states
```

## 4. Mô hình dữ liệu (PostgreSQL — MVP)

Quy ước chung:
- PK: `BIGINT GENERATED ALWAYS AS IDENTITY`.
- Thời gian sự kiện: `TIMESTAMPTZ NOT NULL DEFAULT now()`; ngày sử dụng: `DATE` tính theo `timezone` của trẻ/phụ huynh (mặc định `Asia/Ho_Chi_Minh`).
- Chuỗi: `TEXT` + `CHECK` (không dùng `VARCHAR(n)` / `CHAR(n)` / `TIMESTAMP` không múi giờ / `SERIAL`).
- Mọi FK có `ON DELETE` rõ ràng và index trên cột FK. Sử dụng **composite FK** cho các quan hệ phụ thuộc (`child_id`, `device_id`, `rule_id`, `parent_id`) để khóa cứng tính toàn vẹn chéo giữa các trẻ/phụ huynh ngay ở tầng DB.
- Mọi truy vấn dữ liệu con lọc theo `parent_id` lấy từ session, không tin ID từ client.

Các bảng MVP:

- `schema_migrations`: `version TEXT PRIMARY KEY`, `applied_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
- `oauth_flows`: `state_hash TEXT PRIMARY KEY`, `nonce TEXT NOT NULL`, `code_verifier TEXT NOT NULL`, `expires_at TIMESTAMPTZ NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`. Index: `(expires_at)`.
- `parents`: `id`, `google_sub TEXT NOT NULL UNIQUE`, `email TEXT NOT NULL` (unique index `LOWER(email)`), `name TEXT NOT NULL`, `avatar_url TEXT`, `timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'`, `demo_seeded_at TIMESTAMPTZ`, `created_at`, `updated_at`.
- `sessions`: `id`, `token_hash TEXT NOT NULL UNIQUE`, `parent_id` FK -> `parents(id)` (`ON DELETE CASCADE`), `expires_at TIMESTAMPTZ NOT NULL`, `last_seen_at TIMESTAMPTZ`, `revoked_at TIMESTAMPTZ`, `created_at`. Index: `(parent_id)`, `(expires_at)`.
- `children`: `id`, `parent_id` FK -> `parents(id)` (`ON DELETE CASCADE`), `display_name TEXT NOT NULL`, `google_email TEXT` (phụ huynh nhập tay để nhận diện, không lưu mật khẩu), `birth_year INT CHECK (birth_year >= 1990)` (kiểm tra thêm `birth_year <= năm hiện tại` ở backend để tránh hardcode năm dễ lỗi thời và tránh `CHECK` non-immutable), `avatar_url TEXT`, `timezone TEXT` (fallback `parents.timezone`), `primary_source TEXT NOT NULL DEFAULT 'mock' CHECK (primary_source IN ('mock','agent'))`, `primary_source_locked BOOLEAN NOT NULL DEFAULT false` (đặt `true` khi phụ huynh chọn thủ công qua `PATCH /api/children/:id`), `is_demo BOOLEAN NOT NULL DEFAULT false`, `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived'))`, `created_at`, `updated_at`.
  - Ràng buộc cho composite FK: `UNIQUE (parent_id, id)`.
  - Khóa chống trùng demo seed khi 2 request đăng nhập đồng thời: `CREATE UNIQUE INDEX children_demo_unique_idx ON children (parent_id, display_name) WHERE is_demo = true;`.
  - Index: `(parent_id, status)`.
- `devices`: `id`, `child_id` FK -> `children(id)` (`ON DELETE CASCADE`), `name TEXT NOT NULL`, `platform TEXT NOT NULL CHECK (platform IN ('android','ios','web','mock'))`, `os_version TEXT`, `agent_version TEXT`, `battery_level INT CHECK (battery_level BETWEEN 0 AND 100)`, `is_charging BOOLEAN`, `agent_token_hash TEXT UNIQUE` (`NULL` với thiết bị `mock`; SHA-256 của token >= 256-bit), `is_demo BOOLEAN NOT NULL DEFAULT false`, `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked'))`, `last_seen_at TIMESTAMPTZ`, `revoked_at TIMESTAMPTZ`, `created_at`, `updated_at`.
  - Ràng buộc cho composite FK: `UNIQUE (child_id, id)`.
  - Index: `(child_id)`, `(status, last_seen_at)`.
- `device_pairing_codes` (`[Phase 2]` — tạo khi triển khai Phase 2): `id`, `child_id` FK -> `children(id)` (`ON DELETE CASCADE`), `created_by` FK -> `parents(id)` (`ON DELETE SET NULL`), `code_hash TEXT NOT NULL UNIQUE`, `expires_at TIMESTAMPTZ NOT NULL`, `used_at TIMESTAMPTZ`, `created_at`. Index: `(child_id)`, `(expires_at)`.
- `app_usage_daily`: `id`, `child_id NOT NULL`, `device_id NOT NULL`, `date DATE NOT NULL`, `package_name TEXT NOT NULL`, `app_name TEXT NOT NULL`, `foreground_seconds BIGINT NOT NULL CHECK (foreground_seconds >= 0)`, `launch_count INT NOT NULL DEFAULT 0 CHECK (launch_count >= 0)`, `source TEXT NOT NULL CHECK (source IN ('mock','agent'))`, `reported_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
  - Composite FK: `FOREIGN KEY (child_id, device_id) REFERENCES devices(child_id, id) ON DELETE CASCADE`.
  - **Ngữ nghĩa snapshot:** mỗi bản ghi là **snapshot tổng lũy kế trong ngày** của cặp `(device_id, date, package_name, source)` tại thời điểm `reported_at`.
  - Ràng buộc idempotent upsert: `UNIQUE (child_id, device_id, date, package_name, source)`.
  - Chống snapshot cũ đến muộn và chống làm lùi dữ liệu:
    - API `POST /api/usage` từ chối `reported_at` vượt giờ server quá `5 phút` (`CLOCK_SKEW_REJECTED`).
    - Khi upsert (`ON CONFLICT ... DO UPDATE`), chỉ cập nhật nếu `EXCLUDED.reported_at >= app_usage_daily.reported_at` **và** `EXCLUDED.foreground_seconds >= app_usage_daily.foreground_seconds` (không cho giảm số lũy kế cùng ngày khi agent mất quyền hoặc events bị xóa).
  - Index: `(child_id, source, date DESC)`.
- `rules`: `id`, `child_id` FK -> `children(id)` (`ON DELETE CASCADE`), `type TEXT NOT NULL CHECK (type IN ('daily_limit','bedtime','school_time','app_block','app_limit'))`, `target_package TEXT`, `config JSONB NOT NULL CHECK (jsonb_typeof(config) = 'object')`, `enabled BOOLEAN NOT NULL DEFAULT true`, `updated_by` FK -> `parents(id)` (`ON DELETE SET NULL`), `created_at`, `updated_at`.
  - Ràng buộc cho composite FK: `UNIQUE (child_id, id)`.
  - Ràng buộc nguồn sự thật duy nhất cho package: `CHECK ((type IN ('app_block','app_limit') AND target_package IS NOT NULL) OR (type NOT IN ('app_block','app_limit') AND target_package IS NULL))` (không lặp `package_name` trong `config`).
  - Schema `config` (ISO weekday `1..7` với `1` = Thứ Hai, `7` = Chủ Nhật):
    - `daily_limit`: `{ "minutes": 120, "days": [1..7] }` — **đánh giá cảnh báo ở MVP**.
    - `app_block` (nhãn UI MVP: **"App cần cảnh báo"**, chưa chặn thật; dùng cột `target_package`): `{}` — **đánh giá cảnh báo ở MVP** nếu `foreground_seconds > 0`.
    - `app_limit` (dùng cột `target_package`): `{ "minutes": 30 }` — **đánh giá cảnh báo ở MVP**.
    - `bedtime` / `school_time`: `{ "start": "21:30", "end": "06:30", "days": [1..7] }` — **bỏ khỏi rule evaluator / alerts của MVP**, vì `app_usage_daily` chỉ lưu tổng theo ngày, không biết trẻ dùng lúc 14h hay 23h. Chỉ bật đánh giá khi Phase 2+ bổ sung bảng `app_usage_hourly` hoặc `app_usage_sessions`.
  - Index: `(child_id, enabled)`, `(child_id, type)`.
- `alerts`: `id`, `parent_id NOT NULL`, `child_id NOT NULL`, `device_id` (nullable), `rule_id` (nullable), `type TEXT NOT NULL CHECK (type IN ('daily_limit_exceeded','app_limit_exceeded','blocked_app_used','device_offline'))`, `severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical'))`, `message TEXT NOT NULL`, `metadata JSONB NOT NULL DEFAULT '{}'::jsonb`, `dedupe_key TEXT`, `is_read BOOLEAN NOT NULL DEFAULT false`, `read_at TIMESTAMPTZ`, `created_at`.
  - Composite FK (yêu cầu PG15+ cho `ON DELETE SET NULL (col)`):
    - `FOREIGN KEY (parent_id, child_id) REFERENCES children(parent_id, id) ON DELETE CASCADE`
    - `FOREIGN KEY (child_id, device_id) REFERENCES devices(child_id, id) ON DELETE SET NULL (device_id)`
    - `FOREIGN KEY (child_id, rule_id) REFERENCES rules(child_id, id) ON DELETE SET NULL (rule_id)`
  - Unique partial index: `UNIQUE (dedupe_key) WHERE dedupe_key IS NOT NULL`.
  - Index: `(parent_id, is_read, created_at DESC)`, `(child_id, created_at DESC)`.
- `audit_logs`: `id`, `parent_id` FK -> `parents(id)` (`ON DELETE CASCADE`), `child_id` FK -> `children(id)` (`ON DELETE SET NULL`), `target_type TEXT NOT NULL CHECK (target_type IN ('parent','child','device','rule'))`, `target_id TEXT`, `action TEXT NOT NULL`, `before JSONB`, `after JSONB`, `created_at`. Index: `(parent_id, created_at DESC)`, `(child_id, created_at DESC)`. Khi xóa trẻ (`DELETE /api/children/:id`), trong cùng transaction backend phải **redact** `before`/`after` của các bản ghi `audit_logs` gắn với `child_id` đó (xóa các trường PII của trẻ như `display_name`, `google_email`, `avatar_url`, thay bằng `{ "redacted": true }`) trước khi FK đặt `child_id = NULL`.

### Luật demo seed, chuyển nguồn dữ liệu và thời điểm chạy rule evaluator

1. **Quy tắc seed demo:** `config.js` bắt buộc **fail-fast** nếu `NODE_ENV=production` mà `DEMO_MODE=true` (tránh quên tắt demo khi deploy public). Khi `DEMO_MODE=true` ở môi trường dev/demo, **mỗi phụ huynh đăng nhập lần đầu** (tức `parents.demo_seeded_at IS NULL`) được seed bộ dữ liệu mẫu (2 trẻ `is_demo = true`, 2 thiết bị `mock`, usage 14 ngày) trong một transaction. Chống trùng đồng thời bằng:
   - khóa cập nhật `SELECT ... FROM parents WHERE id = $1 FOR UPDATE` + kiểm tra `demo_seeded_at IS NULL`,
   - `UNIQUE (parent_id, display_name) WHERE is_demo = true` với `ON CONFLICT DO NOTHING`,
   - cập nhật `parents.demo_seeded_at = now()` sau khi seed xong (không tự seed lại nếu phụ huynh đã xóa dữ liệu demo).
2. **Quy tắc chuyển `primary_source` (`mock` → `agent`):** khi thiết bị Android agent thật đầu tiên của một trẻ gửi `POST /api/usage` thành công (ở Phase 2) và `children.primary_source = 'mock' AND children.primary_source_locked = false`, backend tự động chuyển `primary_source` sang `'agent'` trong cùng transaction, ghi `audit_logs` (`child.primary_source_auto_switched`, `before: { primary_source: 'mock' }`, `after: { primary_source: 'agent' }`), và hiển thị thông báo rõ trên UI. Khi phụ huynh đổi thủ công `primary_source` qua `PATCH /api/children/:id` (kể cả đổi ngược `agent` → `mock`), backend đặt `primary_source_locked = true` để các lần `POST /api/usage` sau **không ghi đè** lựa chọn của phụ huynh.
3. **Thời điểm chạy `rule-evaluator`:**
   - Chạy ngay khi **tạo, sửa hoặc bật lại rule** (`POST /api/rules`, `PATCH /api/rules/:id`) cho **ngày hiện tại** (theo `timezone` của trẻ/phụ huynh).
   - Chạy ngay khi **usage mới được ghi** (trong transaction seed demo ở MVP, hoặc sau khi `POST /api/usage` upsert ở Phase 2) cho các ngày bị ảnh hưởng.
   - Mọi cảnh báo sinh ra dùng `dedupe_key` (ví dụ `<type>:<child_id>:<rule_id>:<YYYY-MM-DD>`) và `ON CONFLICT DO NOTHING` để chạy lại không tạo bản trùng.

Chính sách lưu trữ dữ liệu (retention đề xuất): `app_usage_daily` 90–365 ngày; `alerts` đã đọc 90 ngày; `audit_logs` 180 ngày (hoặc xóa ngay khi phụ huynh xóa tài khoản); `oauth_flows` và `sessions` hết hạn dọn định kỳ bởi `jobs/cleanup.js`.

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

### Phase 1 — MVP dashboard (làm ngay)
- Đăng nhập phụ huynh bằng Google OAuth (OIDC, `state`/`nonce`/PKCE), đăng xuất, xóa dữ liệu demo (`DELETE /api/me/demo-data`) và xóa tài khoản (`DELETE /api/me`).
- Seed dữ liệu demo idempotent cho mỗi phụ huynh đăng nhập lần đầu khi `DEMO_MODE=true`.
- CRUD hồ sơ trẻ (`timezone`, `primary_source`).
- Trang `Overview` (1 request tổng hợp) + trang `ChildDetail` với dữ liệu mock.
- Biểu đồ 7/14/30 ngày (`UsageChart`), xếp hạng app (`AppRanking`), heatmap theo ngày (`DailyHeatmap`).
- CRUD rules (`POST`, `PATCH`, `DELETE`) và `rule-evaluator` cho `daily_limit`, `app_limit`, `app_block` (hiển thị "App cần cảnh báo"). `bedtime`/`school_time` chỉ lưu lịch cấu hình tham chiếu, **chưa tạo cảnh báo ở MVP**.
- Alerts trong dashboard (`daily_limit_exceeded`, `app_limit_exceeded`, `blocked_app_used`), lọc và đánh dấu đã đọc.
- `audit_logs` ở backend (có `GET /api/audit-logs`, chưa làm trang UI riêng).

### Phase 2 — Android agent (sau khi MVP chạy ổn)
- Bảng `device_pairing_codes`, endpoint `devices`/`pairing-codes`, `POST /api/usage` (validate `reported_at <= now + 5m`, upsert snapshot tổng lũy kế không lùi, tự chuyển `primary_source` từ `'mock'` sang `'agent'` khi `primary_source_locked = false`).
- App Kotlin: màn hình thông báo minh bạch với trẻ, cấp quyền Usage Access, lưu token bằng Android Keystore, đọc bằng `UsageStatsManager.queryEvents()` (chấp nhận và ghi nhận sai số so với Digital Wellbeing), đồng bộ bằng `WorkManager`.
- Job `offline-check.js` phát hiện thiết bị offline >24h + `dedupe_key`.
- Chỉ bổ sung `app_usage_hourly` / `app_usage_sessions` nếu cần bật cảnh báo `bedtime`/`school_time`.

## 7. API chính

Quy ước chung: base path `/api`; dashboard kiểm tra session (`parent_id`), trả `404` khi ID thuộc phụ huynh khác; request thay đổi dữ liệu dùng session cookie phải có `X-CSRF-Token` và `Origin` hợp lệ; lỗi theo format `{ "error": { "code": "...", "message": "...", "details": [...] } }`; pagination `?page=1&limit=20` (`limit <= 100`).

```text
# Health & Auth
GET    /api/health
GET    /api/auth/google
GET    /api/auth/google/callback
POST   /api/auth/logout
GET    /api/me                              thông tin phụ huynh + csrf_token
PATCH  /api/me                              cập nhật name, timezone
DELETE /api/me/demo-data                    xóa riêng dữ liệu demo (is_demo = true)
DELETE /api/me                              xóa tài khoản và toàn bộ dữ liệu

# Overview & Children
GET    /api/overview
GET    /api/children
POST   /api/children
GET    /api/children/:id
PATCH  /api/children/:id                    bao gồm đổi thủ công primary_source
DELETE /api/children/:id

# Usage & Apps
GET    /api/children/:id/usage?days=14&source=...   days ∈ {7,14,30} hoặc range from/to
GET    /api/children/:id/apps?date=YYYY-MM-DD&source=...
POST   /api/usage                           [Phase 2] agent gửi snapshot (Bearer token, max 500 dòng, chặn clock skew > 5 phút)

# Devices & Pairing [Phase 2]
GET    /api/children/:id/devices
POST   /api/children/:id/pairing-codes
POST   /api/devices/pair                    rate limited
POST   /api/devices/:id/revoke

# Rules, Alerts & Audit
GET    /api/rules?childId=...
POST   /api/rules                           ghi audit log
PATCH  /api/rules/:id                       ghi audit log
DELETE /api/rules/:id                       ghi audit log
GET    /api/alerts?childId=...&isRead=...&page=1&limit=20
PATCH  /api/alerts/:id/read
POST   /api/alerts/read-all
GET    /api/audit-logs?childId=...&targetType=...&page=1&limit=20
```

## 8. Kịch bản kiểm thử bắt buộc cho MVP

- Auth, OAuth & CSRF: callback sai/hết hạn/dùng lại `state` trong `oauth_flows` bị từ chối; `POST`/`PATCH`/`DELETE` thiếu hoặc sai `X-CSRF-Token` trả `403`; `NODE_ENV=production` + `DEMO_MODE=true` khiến server fail-fast khi khởi động.
- IDOR, composite FK & migration: phụ huynh A truy cập ID của phụ huynh B nhận `404`; DB từ chối `alerts` hoặc `app_usage_daily` trỏ `device_id`/`rule_id` thuộc trẻ khác; DB từ chối `app_block`/`app_limit` thiếu `target_package`; chạy 2 tiến trình `migrate.js` song song không xung đột nhờ `pg_advisory_lock`.
- Demo seed đồng thời & khóa nguồn dữ liệu: 2 request đăng nhập lần đầu chạy song song cho cùng 1 phụ huynh chỉ tạo đúng 1 bộ trẻ demo; sau khi gọi `DELETE /api/me/demo-data`, đăng nhập lại không tự seed lại; khi phụ huynh đổi thủ công `primary_source` (`primary_source_locked = true`), lần `POST /api/usage` sau không tự ghi đè.
- Usage snapshot (khi triển khai `POST /api/usage` và logic upsert): gửi trùng không cộng dồn; snapshot cũ (`reported_at` nhỏ hơn) hoặc tổng lùi (`foreground_seconds` nhỏ hơn) bị bỏ qua; `reported_at` vượt giờ server >5 phút bị từ chối.
- Rules & Alerts: validate sai `config` trả `400`; tạo/sửa/bật lại `daily_limit`/`app_limit`/`app_block` kích hoạt `rule-evaluator` ngay cho ngày hiện tại và sinh cảnh báo có `dedupe_key`; `bedtime`/`school_time` không sinh cảnh báo giả ở MVP; xử lý đúng ranh giới ngày `Asia/Ho_Chi_Minh`.
- Audit log & xóa trẻ: ghi đúng `before`/`after` và lọc sạch token/cookie/hash; khi xóa trẻ (`DELETE /api/children/:id`), các trường PII của trẻ trong `audit_logs.before`/`after` bị redact.

## 9. Backlog sau MVP (chưa chặn code)

- **Thương hiệu & pháp lý:** kiểm tra trademark/domain nếu định thương mại hóa tên `KidsGuard`.
- **Giá trị sản phẩm:** thông báo đẩy / email / Telegram cho alerts; cân nhắc đổi tên kỹ thuật `app_block` (hiện giải quyết bằng nhãn UI "App cần cảnh báo") hoặc cơ chế chặn thật.
- **Minh bạch phía trẻ:** màn hình thông báo và đồng ý rõ ràng trên thiết bị trẻ ở Phase 2; xác minh quyền phụ huynh ngoài `google_email` nhập tay.
- **Độ chính xác Android `queryEvents()`:** test máy thật với split-screen, picture-in-picture, khóa màn hình, khởi động lại và khác biệt ROM (chấp nhận sai số so với Digital Wellbeing).
- **Vận hành & chất lượng:** chính sách mở/giới hạn đăng ký khi deploy public (allowlist/invite), xuất dữ liệu trước khi xóa tài khoản, backup/restore PostgreSQL, CI/lint, chiến lược mock Google OAuth khi chạy test tự động, trang UI riêng cho `AuditLog`.
- **Cảnh báo theo khung giờ:** bảng `app_usage_hourly` hoặc `app_usage_sessions` để bật đánh giá `bedtime`/`school_time`.
- **Family Link connector (unofficial):** ngoài roadmap chính, chỉ xem xét lại riêng nếu chấp nhận rủi ro API nội bộ và ToS/checkpoint tài khoản phụ huynh.
