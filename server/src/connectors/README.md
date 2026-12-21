# KidsGuard Data Source & External Platform Connectors

KidsGuard tách rõ 4 mô hình tích hợp nguồn dữ liệu và kênh cảnh báo, với ranh giới nghiêm ngặt giữa hồ sơ trẻ thật (`is_demo = false`) và dữ liệu mẫu (`is_demo = true`):

## 1. Mock / Seed (`mock.js`)
- Sinh bộ dữ liệu mẫu cố định 14 ngày cho môi trường phát triển/demo (`DEMO_MODE=true`, bị chặn fail-fast khi `NODE_ENV=production`).
- Ghi vào PostgreSQL qua `server/src/services/demo-seed.js` dưới dạng `is_demo = true`, `platform = 'mock'`, `source = 'mock'`.

## 2. Push Ingestion (7 nền tảng thiết bị thật)
- Hỗ trợ toàn bộ 7 nền tảng thiết bị thật (`android`, `ios`, `windows`, `macos`, `linux`, `web`, `router`) qua mã ghép nối một lần (`POST /api/children/:id/pairing-code` + `POST /api/devices/pair`, trả về `agent_token` 256-bit lưu dạng SHA-256).
- Thiết bị / bridge CLI (`adb-bridge.js`, `windows-bridge.js`, `desktop-bridge.js`, `ios-bridge.js`) và tiện ích trình duyệt (`extensions/browser-tracker/`) chủ động đẩy snapshot lũy kế vào `POST /api/usage` (`server/src/services/usage.js`, `Authorization: Bearer <token>` trong `onRequest`).
- Chống ghi đè ngược thời gian (`WHERE EXCLUDED.reported_at >= app_usage_daily.reported_at` + `GREATEST(...)`), chia batch theo kích thước byte `<= 48 KiB` để tương thích `bodyLimit: 64 KiB`, và **không** ép vào giao ước pull.

## 3. Outbound Alert Channels (`telegram.js`, `discord.js`, `webhook.js`)
- Gửi cảnh báo thật theo thời gian thực qua `dispatchAlertsToConnectors` (`server/src/services/connectors.js`) sau khi xác nhận bản ghi cảnh báo đã commit trong bảng `alerts` và thuộc hồ sơ trẻ thật (`c.is_demo = false`).
- Khóa bí mật mã hóa tại chỗ bằng AES-256-GCM + HKDF (`server/src/lib/crypto.js`), không bao giờ trả nguyên văn qua API hay ghi vào `audit_logs` / `connector_deliveries`.
- Tóm tắt lịch sử gửi (`connector_deliveries.summary`) dùng nhãn tiếng Việt thân thiện cho phụ huynh (không rò mã enum nội bộ).
- Các driver đang hoạt động:
  - **`telegram.js`**: xác thực qua Bot API `/getMe`, gửi cảnh báo HTML qua `/sendMessage` tới `chat_id` cấu hình.
  - **`discord.js`**: gửi Embed theo mức độ (`critical`/`warning`/`info`) tới `discord.com` / `discordapp.com`; toàn bộ URL Webhook chứa token được lưu trong `secret_encrypted` và chỉ giữ `webhook_id` sinh từ server trong `config`.
  - **`webhook.js`**: gửi JSON sự kiện `connector.test` / `alert.created` kèm header `X-KidsGuard-Event`, `X-KidsGuard-Timestamp`, và chữ ký HMAC-SHA256 tùy chọn `X-KidsGuard-Signature: sha256=<hex>` trên `${timestamp}.${rawBody}`.

## 4. Pull DNS Connectors (`nextdns.js`, `adguard.js`)
- Đồng bộ thống kê/nhật ký DNS vào thiết bị `router` do connector quản lý (`agent_version = 'connector:<id>'`, `agent_token_hash IS NULL`, phạm vi theo từng `parent_id`, chỉ gắn hồ sơ trẻ thật đang hoạt động) thông qua `POST /api/connectors/:id/sync` và bộ lập lịch nền `server/src/jobs/connector-sync.js`.
- Mọi pull connector đều tuân thủ đầy đủ giao ước 5 hàm thuần JavaScript và trả lỗi `400 UNSUPPORTED_OPERATION` cho thao tác không hỗ trợ (không bao giờ giả lập thành công):
  - `getStatus(account, options)`
  - `fetchChildren(account, options)`
  - `fetchUsage(account, childRef, range, options)`
  - `applyRule(account, childRef, rule)` → ném `400 UNSUPPORTED_OPERATION`
  - `disconnect(account)`
- Các driver đang hoạt động:
  - **`nextdns.js`**: gọi `https://api.nextdns.io/profiles/:id/analytics/domains`, chuẩn hóa tên miền chặt chuẩn RFC-1123 thành `web:<domain>` (tương thích `PACKAGE_NAME_RE`, lọc nhiễu `.arpa`/`.local`/captive portal), chạy đồng bộ đa ngày với giới hạn song song (`concurrency = 4`) và ngân sách thời gian tổng (`maxTotalMs = 20000`) kèm hủy đồng bộ qua `AbortController` để đồng bộ 14 ngày luôn hoàn tất an toàn dưới ngưỡng 30 giây của Fastify/Nginx.
  - **`adguard.js`**: kết nối AdGuard Home trong mạng LAN (`allowPrivateNetwork: true`, khóa loopback trên production với `allowLoopback: false`), hỗ trợ Basic Auth và lọc thiết bị theo `client_filter` (IP hoặc tên máy khách) trên `/control/status`, `/control/clients`, `/control/querylog`.

## 5. Registry & Lớp bảo vệ SSRF (`index.js`, `ssrf.js`)
- **`index.js`**: điều phối hợp nhất cho 5 loại kết nối (`telegram`, `discord`, `webhook`, `nextdns`, `adguard_home`), xác thực cấu hình theo loại và chặn `applyRule` / đồng bộ trên kênh chỉ gửi cảnh báo bằng `400 UNSUPPORTED_OPERATION`.
- **`ssrf.js`**:
  - Kiểm tra URL đồng bộ (`validateConnectorUrlSync`) và phân giải DNS (`assertSafeUrl`), tách bạch rõ `allowPrivateNetwork` (RFC1918/ULA LAN cho AdGuard Home) với `allowLoopback` (`127.0.0.0/8`, `::1`, `localhost`, `*.localhost`, `ip6-localhost` bị chặn trên production), luôn chặn tuyệt đối cloud metadata / link-local / unspecified (`169.254.0.0/16`, `fe80::/10`, `fd00:ec2::254`, `0.0.0.0/8`, `::`, IPv4-mapped/NAT64/Teredo).
  - **`safeFetch`**: ghim kết nối `node:http`/`node:https` trực tiếp vào địa chỉ IP đã xác thực sau một lần phân giải DNS duy nhất (loại bỏ lỗ hổng DNS rebinding TOCTOU), chặn mọi phản hồi chuyển hướng `3xx`, giới hạn thân phản hồi `256 KiB` (kể cả sau giải nén), hỗ trợ `AbortSignal` ngoài và xóa sạch bộ hẹn giờ/socket, đồng thời che giấu mọi khóa bí mật qua `sanitizeErrorMessage`.
