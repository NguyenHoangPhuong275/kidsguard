# KidsGuard

Parental monitoring dashboard for viewing children's device and app usage (Phase 1 MVP web dashboard + Phase 2 real Android device pairing, usage ingestion, and ADB Bridge sync).

## Stack

- **Frontend:** React 19 + Vite 6, plain JavaScript (JSX), React Router 7, plain CSS (`kds-` BEM, v6 **Luminous Bento & Frosted Tactile Light** theme), custom SVG charts, self-hosted WOFF2 fonts (`Be Vietnam Pro` + `JetBrains Mono Variable`)
- **Backend:** Node.js 22 LTS + Fastify 5, JavaScript (ESM), JSON Schema validation, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`, zero-dependency Android ADB Bridge CLI (`server/src/scripts/adb-bridge.js`)
- **Database:** PostgreSQL 16/17 (`pg`, pure SQL migrations `001_init.sql` + `002_device_pairing.sql` under `pg_advisory_lock`)
- **Tests:** `node:test` (`59` server tests / `19` suites) + `vitest` (`70` client tests / `6` files)

## Quick Start (Không cần Docker / PostgreSQL hệ thống)

Chạy ngay toàn bộ KidsGuard trên máy chưa cài Docker hay PostgreSQL (tự khởi chạy PostgreSQL 16 nhúng lưu bền vững tại `.local-pgdata/`, tự chạy migration, tự khởi chạy Fastify API `:3000` và Vite `:5173`):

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

1. Copy `.env.example` sang `.env` và điền `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, và `CSRF_SECRET` ngẫu nhiên tối thiểu 32 byte.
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
# Edit .env (set NODE_ENV=production, DEMO_MODE=false, strong CSRF_SECRET, URL-safe
# POSTGRES_PASSWORD, Google OAuth credentials, and DOCKER_APP_ORIGIN /
# DOCKER_GOOGLE_REDIRECT_URI / DOCKER_TRUST_PROXY)
docker compose up --build -d
```

Only the unprivileged `web` Nginx service (container port `8080`) exposes HTTP (`${WEB_PORT:-8080}:8080`) and proxies `/api` to `api`. PostgreSQL (`db`) and `api` are kept internal to the Docker network. `docker-compose.yml` derives the internal container `DATABASE_URL` from `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` (`@db:5432`) and reads `DOCKER_APP_ORIGIN` / `DOCKER_TRUST_PROXY` / `DOCKER_GOOGLE_REDIRECT_URI` so local-dev defaults in `.env` do not break container networking, CSRF origin validation, OAuth redirects, or rate limiting.

## Đồng bộ dữ liệu sử dụng thực từ thiết bị Android (ADB Bridge)

KidsGuard tích hợp sẵn công cụ **ADB Bridge** (`server/src/scripts/adb-bridge.js`, không cần cài thêm thư viện ngoài) để đọc dữ liệu `dumpsys usagestats` và trạng thái pin từ điện thoại Android 10–15 qua USB/ADB và đồng bộ trực tiếp vào hồ sơ trẻ thật (`is_demo = false`).

### Yêu cầu trước khi chạy

- Đã bật **USB Debugging** trên thiết bị Android và cài `adb` (Android Platform Tools) trong `PATH`.
- Máy chủ KidsGuard đang chạy (ví dụ `http://127.0.0.1:3000` và giao diện tại `http://localhost:5173`).
- Đã tạo ít nhất một **hồ sơ trẻ thật** đang hoạt động (không phải hồ sơ demo, không bị lưu trữ).

### Các bước ghép nối & đồng bộ (PowerShell)

1. Mở KidsGuard -> vào **Cài đặt** -> mục **Ghép nối thiết bị Android** (hoặc bấm **Ghép thiết bị** trên trang chi tiết trẻ) -> chọn hồ sơ trẻ thật -> bấm **Tạo mã ghép nối** để nhận mã 8 ký tự `XXXX-XXXX` (dùng 1 lần, hiệu lực 10 phút).
2. Cắm thiết bị Android qua USB và chạy trong PowerShell (luôn tách lệnh bằng `;`):

```powershell
# (Tùy chọn) Xem trước dữ liệu thực từ thiết bị mà không gọi API hay ghi token
Set-Location server; npm run adb:sync -- --dry-run --days 7

# Lần đầu: ghép nối bằng mã XXXX-XXXX và đồng bộ ngay
Set-Location server; npm run adb:sync -- --pair-code XXXX-XXXX

# Các lần đồng bộ tiếp theo (tự đọc token đã lưu ở .local-agent-token.json)
Set-Location server; npm run adb:sync

# Chế độ tự động đồng bộ định kỳ mỗi 300 giây (>= 30s, bấm Ctrl+C để dừng)
Set-Location server; npm run adb:sync -- --watch 300
```

### Tùy chọn chính của `adb:sync`

- `--pair-code <XXXX-XXXX>`: Ghép nối thiết bị mới với mã từ giao diện và lưu token vào tệp token (`.local-agent-token.json` tại thư mục gốc repo, quyền `0600`, đã có trong `.gitignore`).
- `--api <url>`: Địa chỉ máy chủ KidsGuard (mặc định `http://127.0.0.1:3000`).
- `--serial <id>`: Chỉ định serial thiết bị ADB khi kết nối nhiều máy cùng lúc.
- `--token-file <path>`: Đường dẫn tệp lưu token (mặc định `.local-agent-token.json`).
- `--days <1..14>`: Số ngày lịch gần nhất cần đồng bộ (mặc định `7`).
- `--watch <giây>`: Lặp lại đồng bộ sau mỗi `N` giây (`>= 30`).
- `--dry-run`: Chỉ đọc và in thống kê từ ADB, không gửi dữ liệu lên máy chủ.
- `--include-system`: Bao gồm cả các gói hệ thống/launcher/bàn phím (mặc định đã lọc gọn).
- `--help`: Xem đầy đủ hướng dẫn dòng lệnh.

### Hành vi hệ thống khi có dữ liệu thực

- Khi thiết bị gửi bản ghi hợp lệ đầu tiên, hồ sơ trẻ tự động chuyển nguồn dữ liệu chính từ `Dữ liệu mẫu` sang `Thiết bị trẻ` (nếu không bị khóa thủ công `primary_source_locked`) và tự động kiểm tra các quy tắc (`daily_limit`, `app_limit`, `app_block`) để tạo cảnh báo thật.
- Để ngắt kết nối một thiết bị bất kỳ, bấm **Thu hồi** trong mục **Thiết bị đã ghép** trên trang chi tiết trẻ — token cũ lập tức bị từ chối (`401 INVALID_AGENT_TOKEN`).
- Tác vụ nền `offline-check.js` tự kiểm tra mỗi 30 phút và tạo cảnh báo `device_offline` nếu thiết bị thật đang hoạt động ngừng đồng bộ quá 24 giờ.

## Tests & Verification

```powershell
# Backend syntax check + 59 tests across 19 suites (unit, ADB bridge, HTTP, real PostgreSQL 16 integration for 001 + 002)
# (embedded-postgres runs PostgreSQL 16 integration tests automatically without needing TEST_DATABASE_URL)
Set-Location server; npm run check; npm test

# Frontend 70 tests across 6 files (API client, pairing dialog, charts, hooks/overlays, child detail, pages) + 142-module production build
Set-Location client; npm test; npm run build
```

## Documentation

- [AGENTS.md](AGENTS.md) — Hướng dẫn làm việc, lệnh kiểm thử và quy tắc kỹ thuật cho AI coding agents
- [brain/index.md](brain/index.md) — Obsidian knowledge vault lưu nguyên tắc kỹ thuật, bài học kiểm toán và gotchas dự án
