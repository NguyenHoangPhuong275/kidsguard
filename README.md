# KidsGuard

Parental monitoring dashboard for viewing children's device and app usage across multiple platforms (Phase 1 MVP web dashboard + Phase 2 real device pairing & usage ingestion + Phase 3 multi-platform bridges, Manifest V3 browser extension, and external platform connectors).

## Stack

- **Frontend:** React 19 + Vite 6, plain JavaScript (JSX), React Router 7, plain CSS (`kds-` BEM, v6 **Luminous Bento & Frosted Tactile Light** theme), custom SVG charts, self-hosted WOFF2 fonts (`Be Vietnam Pro` + `JetBrains Mono Variable`)
- **Backend:** Node.js 22 LTS + Fastify 5, JavaScript (ESM), JSON Schema validation (`coerceTypes: false` on JSON bodies), `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`, zero-dependency device bridge CLIs (`server/src/scripts/{adb,windows,desktop,ios}-bridge.js` + `lib/bridge-client.js`), and SSRF-guarded external connectors (`server/src/connectors/*`)
- **Browser Extension:** Chrome / Edge / Brave / Cốc Cốc Manifest V3 extension (`extensions/browser-tracker/`, `platform: 'web'`)
- **Database:** PostgreSQL 16/17 (`pg`, pure SQL migrations `001_init.sql` + `002_device_pairing.sql` + `003_multi_platform_connectors.sql` under `pg_advisory_lock`)
- **Operational Workflows:** GitHub Actions CI/CD (`.github/workflows/{ci,release-extension,security-audit}.yml`), zero-dep static gates (`scripts/verify-static-gates.mjs`), deterministic MV3 extension packager (`scripts/package-extension.mjs`), cross-OS autostart daemons (`scripts/workflows/`), and external automation templates (`workflows/`)
- **Tests:** `node:test` (`154` server tests / `52` suites) + `vitest` (`82` client tests / `8` files) + `15/15` static gates

## Quick Start (Không cần Docker / PostgreSQL hệ thống)

Chạy ngay toàn bộ KidsGuard trên máy chưa cài Docker hay PostgreSQL (tự khởi chạy PostgreSQL 16 nhúng lưu bền vững tại `.local-pgdata/`, tự chạy migration `001`–`003`, tự khởi chạy Fastify API `:3000` và Vite `:5173`):

```powershell
# 1. Cài dependencies (chỉ làm lần đầu)
cd server; npm install
cd ..\client; npm install

# 2. Chạy cả Backend + Embedded PostgreSQL 16 + Frontend trong 1 lệnh
cd ..\server; npm run dev:stack
```

Mở `http://localhost:5173` và bấm **Đăng nhập với Google**:
- Nếu chưa điền `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` trong `.env`, `dev:stack` tự chạy bộ giả lập OIDC RS256 nội bộ (`127.0.0.1`, chỉ cho môi trường `development`, chặn fail-fast nếu `NODE_ENV=production`) để đăng nhập và dùng ngay dữ liệu demo.
- Nếu đã có Google OAuth credentials thật, tạo `.env` từ `.env.example` và điền `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; `dev:stack` sẽ tự dùng Google OAuth thật.
- Muốn tách 2 terminal riêng: terminal 1 chạy `cd server; npm run dev:local`, terminal 2 chạy `cd client; npm run dev`.
- Xóa thư mục `.local-pgdata/` nếu muốn reset sạch DB local.

## Quick Start (Với PostgreSQL có sẵn)

1. Copy `.env.example` sang `.env` và điền `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, và `CSRF_SECRET` ngẫu nhiên tối thiểu 32 byte (tùy chọn thêm `CONNECTOR_ENCRYPTION_KEY`, `ALLOW_PRIVATE_CONNECTORS`, `CONNECTOR_SYNC_INTERVAL_MINUTES`).
2. Đảm bảo PostgreSQL 16/17 đang chạy và chạy migration:
   ```powershell
   cd server; npm install; npm run migrate; npm run dev
   ```
3. Khởi động Vite dev server (proxy `/api` sang Fastify cổng `3000`):
   ```powershell
   cd client; npm install; npm run dev
   ```
4. Mở `http://localhost:5173`.

## Docker Compose

```powershell
Copy-Item .env.example .env
# Edit .env (set NODE_ENV=production, DEMO_MODE=false, strong CSRF_SECRET,
# optional CONNECTOR_ENCRYPTION_KEY / ALLOW_PRIVATE_CONNECTORS / CONNECTOR_SYNC_INTERVAL_MINUTES,
# URL-safe POSTGRES_PASSWORD, Google OAuth credentials, and DOCKER_APP_ORIGIN /
# DOCKER_GOOGLE_REDIRECT_URI / DOCKER_TRUST_PROXY)
docker compose up --build -d
```

Only the unprivileged `web` Nginx service (container port `8080`) exposes HTTP (`${WEB_PORT:-8080}:8080`) and proxies `/api` to `api`. PostgreSQL (`db`) and `api` are kept internal to the Docker network. `docker-compose.yml` derives the internal container `DATABASE_URL` from `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` (`@db:5432`) and reads `DOCKER_APP_ORIGIN` / `DOCKER_TRUST_PROXY` / `DOCKER_GOOGLE_REDIRECT_URI` so local-dev defaults in `.env` do not break container networking, CSRF origin validation, OAuth redirects, or rate limiting.

## Kết nối thiết bị đa nền tảng

KidsGuard hỗ trợ đồng bộ dữ liệu sử dụng thực (`is_demo = false`) cho **7 nền tảng**: `android`, `ios`, `windows`, `macos`, `linux`, `web` (tiện ích trình duyệt MV3) và `router` (NextDNS / AdGuard Home). Tất cả công cụ cầu nối không dùng thư viện npm ngoài, chỉ chạy lệnh hệ thống qua `execFile` với mảng tham số (không nối chuỗi shell), và tự chia lô đồng bộ `<= 48 KiB` / `<= 500` bản ghi.

### Tạo mã ghép nối

Mở KidsGuard -> vào **Cài đặt** -> mục **Kết nối thiết bị đa nền tảng** (hoặc bấm **Ghép thiết bị** trên trang chi tiết trẻ) -> chọn hồ sơ trẻ thật -> bấm **Tạo mã ghép nối** để nhận mã 8 ký tự `XXXX-XXXX` (dùng 1 lần, hiệu lực 10 phút) cùng hướng dẫn và lệnh cho từng nền tảng.

### 1. Android — ADB Bridge (`adb:sync`)

Yêu cầu bật **USB Debugging** (hoặc Wireless ADB) và cài `adb` (Android Platform Tools) trong `PATH`.

```powershell
# Kiểm tra môi trường ADB, thiết bị kết nối, /api/health và token
Set-Location server; npm run adb:sync -- --diagnose

# Xem trước dữ liệu thực từ thiết bị (không gọi API hay ghi token)
Set-Location server; npm run adb:sync -- --dry-run --days 7

# Ghép nối lần đầu (hỗ trợ Wireless ADB qua --connect <ip:port>) và đồng bộ ngay
Set-Location server; npm run adb:sync -- --pair-code XXXX-XXXX

# Đồng bộ các lần tiếp theo hoặc tự động theo chu kỳ (>= 30 giây)
Set-Location server; npm run adb:sync
Set-Location server; npm run adb:sync -- --watch 300
```

### 2. Windows 10/11 — Windows Bridge (`windows:sync`)

Đọc trực tiếp phiên bản Windows, mức pin (`Win32_Battery`, tự bỏ qua trên máy bàn), cửa sổ đang mở (`GetForegroundWindow`) và ứng dụng người dùng, lưu cộng dồn theo ngày tại `.local-windows-usage.json`.

```powershell
Set-Location server; npm run windows:sync -- --diagnose
Set-Location server; npm run windows:sync -- --dry-run
Set-Location server; npm run windows:sync -- --pair-code XXXX-XXXX
Set-Location server; npm run windows:sync -- --watch 300 --sample 5
```

### 3. macOS & Linux — Desktop Bridge (`desktop:sync`)

- **macOS:** đọc `sw_vers`, `pmset -g batt`, `osascript` hoặc `knowledgeC.db` Screen Time (khi có Full Disk Access), hỗ trợ `--import <file.json>`.
- **Linux:** đọc `/etc/os-release`, `/sys/class/power_supply/BAT*`, cửa sổ đang mở qua `xdotool`/`xprop` + `/proc/<pid>/comm`, lưu cộng dồn tại `.local-desktop-usage.json`.

```powershell
Set-Location server; npm run desktop:sync -- --diagnose
Set-Location server; npm run desktop:sync -- --pair-code XXXX-XXXX --watch 300 --sample 15
```

### 4. iOS — Shortcuts / Screen Time CSV Bridge (`ios:sync`)

Hỗ trợ nhận diện USB tùy chọn qua `ideviceinfo`, nhập JSON từ Apple Shortcuts (`--import`), nhập CSV Screen Time (`--import-csv`), hoặc in mẫu tự động hóa Apple Shortcuts (`--print-shortcut`).

```powershell
Set-Location server; npm run ios:sync -- --diagnose
Set-Location server; npm run ios:sync -- --print-shortcut
Set-Location server; npm run ios:sync -- --pair-code XXXX-XXXX --import shortcuts.json
Set-Location server; npm run ios:sync -- --import-csv screentime.csv
```

### 5. Trình duyệt Web — Manifest V3 Extension (`extensions/browser-tracker/`)

Tương thích Chrome, Edge, Brave và Cốc Cốc (`platform: 'web'`). Xem hướng dẫn chi tiết tại [extensions/browser-tracker/README.md](extensions/browser-tracker/README.md):
1. Mở `chrome://extensions` (hoặc `edge://extensions`), bật **Developer mode**, chọn **Load unpacked** và trỏ vào thư mục `extensions/browser-tracker/`.
2. Mở popup **KidsGuard Web Tracker**, nhập địa chỉ máy chủ (mặc định `http://127.0.0.1:3000`), tên thiết bị và mã ghép nối `XXXX-XXXX`.

### Kết nối nền tảng ngoài (External Platform Connectors)

Quản lý trực tiếp trong **Cài đặt -> Kết nối nền tảng ngoài** (`/api/connectors`):
- **Kênh nhận cảnh báo ra (Outbound Alerts):** **Telegram Bot**, **Discord Webhook**, và **Webhook tùy chỉnh** (kèm chữ ký `HMAC-SHA256` qua `X-KidsGuard-Signature`). Khi quy tắc vượt ngưỡng hoặc thiết bị ngoại tuyến tạo cảnh báo mới cho hồ sơ trẻ thật, hệ thống gửi bất đồng bộ sau khi giao dịch DB commit và ghi nhật ký vào `connector_deliveries`.
- **Nguồn đồng bộ tên miền DNS (Pull Read-Only):** **NextDNS** và **AdGuard Home** (hỗ trợ lọc theo IP/tên thiết bị `client_filter`). Tạo thiết bị `router` được quản lý tự động, đồng bộ `web:<domain>` vào `app_usage_daily` (chạy thủ công hoặc theo lịch `CONNECTOR_SYNC_INTERVAL_MINUTES`), và tự thu hồi thiết bị `router` khi tắt/xóa kết nối.
- **Bảo mật:** Khóa bí mật mã hóa tại chỗ bằng HKDF-SHA256 + AES-256-GCM (`CONNECTOR_ENCRYPTION_KEY`, mặc định dùng `CSRF_SECRET`), không bao giờ trả khóa gốc ra API/log/audit, và kiểm tra chống SSRF (`ssrf.js`, chặn loopback/cloud metadata ở môi trường `production`).

### Hành vi hệ thống khi có dữ liệu thực

- Khi thiết bị gửi bản ghi hợp lệ đầu tiên, hồ sơ trẻ tự động chuyển nguồn dữ liệu chính từ `Dữ liệu mẫu` sang `Thiết bị trẻ` (nếu `primary_source_locked = false`) và tự động kiểm tra quy tắc (`daily_limit`, `app_limit`, `app_block`, hỗ trợ cả mã gói Android/iOS lẫn mã đa nền tảng như `web:youtube.com`, `win:chrome`, `mac:com.apple.Safari`).
- Nếu phụ huynh đã khóa nguồn thủ công, có thể bấm **Mở khóa tự động nguồn** ngay trên trang chi tiết trẻ (`PATCH /api/children/:id` với `{ primary_source_locked: false }`).
- Khi tạm dừng hồ sơ trẻ (`status = 'paused'`), API trả `403 CHILD_PAUSED` để cầu nối giữ nguyên token đã lưu; chỉ khi bấm **Thu hồi** thiết bị thì token mới bị từ chối vĩnh viễn (`401 INVALID_AGENT_TOKEN`).
- Tác vụ nền `offline-check.js` kiểm tra mỗi 30 phút và tạo cảnh báo `device_offline` nếu thiết bị thật đang hoạt động ngừng đồng bộ quá 24 giờ.

## Quy trình Tự động hóa & Vận hành

Xem hướng dẫn chi tiết đầy đủ tại [workflows/README.md](workflows/README.md) hoặc mở hộp thoại **Mẫu tự động hóa** ngay trong **Cài đặt -> Kết nối nền tảng ngoài** (`WorkflowTemplatesDialog.jsx`).

### Khởi tạo môi trường, Cổng kiểm tra tĩnh & Đóng gói Extension

```powershell
# Kiểm tra độ sẵn sàng môi trường (chỉ đọc, không ghi tệp hay in khóa bí mật)
Set-Location server; npm run workflow:init -- --check

# Khởi tạo tệp .env cục bộ (gitignored) với CSRF_SECRET & CONNECTOR_ENCRYPTION_KEY 32-byte ngẫu nhiên
Set-Location server; npm run workflow:init

# Chạy 15/15 cổng kiểm tra tĩnh (bảo mật route/bridge, CSS/UX/jargon frontend, MV3 extension)
Set-Location server; npm run workflow:gates

# Đóng gói tiện ích trình duyệt thành dist/kidsguard-browser-tracker-v1.0.0.zip + .sha256
Set-Location server; npm run ext:package
```

### Tự chạy nền đa hệ điều hành (không cần quyền Admin)

```powershell
# Windows Task Scheduler (mặc định cầu nối Windows; hỗ trợ -Bridge adb, status|start|stop|uninstall)
Set-Location server; npm run workflow:windows -- -Action install
Set-Location server; npm run workflow:windows -- -Action status
```

- **macOS (`launchd` LaunchAgent):** `bash scripts/workflows/install-macos.sh install` (`status` / `uninstall`)
- **Linux (`systemd --user`):** `bash scripts/workflows/install-linux.sh install` (`status` / `uninstall`)

### GitHub Actions CI/CD & Mẫu tích hợp nền tảng ngoài

- **GitHub Actions (`.github/workflows/`):** `ci.yml` (cổng tĩnh + bảo vệ đóng băng `MVP.md`, backend PostgreSQL 16 thật, frontend test/build + 7 phông WOFF2, đóng gói extension, build Docker), `release-extension.yml` (phát hành gói `.zip` + `.sha256` theo tag `v*`), và `security-audit.yml` (kiểm toán `npm audit` hằng tuần + cổng tĩnh).
- **Mẫu tích hợp ngoài (`workflows/`):** `n8n-kidsguard-alerts.json` (xác thực `X-KidsGuard-Signature` HMAC-SHA256 + chống phát lại `<= 300s` + phân tuyến Telegram/SMTP), `home-assistant-kidsguard.yaml` (Webhook `kidsguard_parent_alerts` cho cả 4 loại cảnh báo & `connector.test`), `ios-shortcut-sync.json` (tự động đồng bộ Apple Shortcuts lúc 21:00 hằng ngày), và `webhook-payload-schema.json` (JSON Schema Draft 2020-12 kèm mã mẫu xác thực Node.js & Python).

## Tests & Verification

```powershell
# Static security, CSS/a11y, parent-copy & MV3 extension gates (15/15 gates)
Set-Location server; npm run workflow:gates

# Backend syntax check + 154 tests across 52 suites (unit, HTTP, ADB/Windows/macOS/Linux/iOS bridges, MV3 extension, connectors/SSRF, CI/OS/automation workflows, real PostgreSQL 16 integration for 001 + 002 + 003)
# (embedded-postgres runs PostgreSQL 16 integration tests automatically without needing TEST_DATABASE_URL)
Set-Location server; npm run check; npm test

# Frontend 82 tests across 8 files (API client, multi-platform pairing, connectors, workflow templates, charts, hooks/overlays, child detail, pages) + 146-module production build (7 WOFF2 fonts)
Set-Location client; npm test; npm run build
```

## Documentation

- [AGENTS.md](AGENTS.md) — Hướng dẫn làm việc, lệnh kiểm thử và quy tắc kỹ thuật cho AI coding agents
- [brain/index.md](brain/index.md) — Obsidian knowledge vault lưu nguyên tắc kỹ thuật, bài học kiểm toán và gotchas dự án
- [workflows/README.md](workflows/README.md) — Hướng dẫn vận hành CI/CD, dịch vụ chạy nền Windows/macOS/Linux, đóng gói extension và tích hợp n8n / Home Assistant / iOS Shortcuts
- [extensions/browser-tracker/README.md](extensions/browser-tracker/README.md) — Hướng dẫn cài đặt và ghép nối tiện ích trình duyệt Web Tracker (Manifest V3)
- [server/src/connectors/README.md](server/src/connectors/README.md) — Kiến trúc nguồn dữ liệu, kênh cảnh báo và giao ước pull connector
