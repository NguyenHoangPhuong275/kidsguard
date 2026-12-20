# KidsGuard

Parental monitoring dashboard for viewing children's device and app usage (Phase 1 MVP: web dashboard + mock/demo data).

## Stack

- **Frontend:** React 19 + Vite 6, plain JavaScript (JSX), React Router 7, plain CSS (`kds-` BEM, v6 **Luminous Bento & Frosted Tactile Light** theme), custom SVG charts, self-hosted WOFF2 fonts (`Be Vietnam Pro` + `JetBrains Mono Variable`)
- **Backend:** Node.js 22 LTS + Fastify 5, JavaScript (ESM), JSON Schema validation, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`
- **Database:** PostgreSQL 16/17 (`pg`, pure SQL migrations under `pg_advisory_lock`)
- **Tests:** `node:test` (server) + `vitest` (client)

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

## Tests & Verification

```powershell
# Backend syntax check + unit, HTTP, and PostgreSQL 16 integration tests
# (embedded-postgres runs PostgreSQL 16 integration tests automatically without needing TEST_DATABASE_URL)
cd server; npm run check; npm test

# Frontend unit, chart, and page tests + production build verification
cd client; npm test; npm run build
```

## Documentation

- [AGENTS.md](AGENTS.md) — Hướng dẫn làm việc, lệnh kiểm thử và quy tắc kỹ thuật cho AI coding agents
- [brain/index.md](brain/index.md) — Obsidian knowledge vault lưu nguyên tắc kỹ thuật, bài học kiểm toán và gotchas dự án
