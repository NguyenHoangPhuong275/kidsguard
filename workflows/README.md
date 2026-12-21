# Hướng dẫn vận hành Quy trình Tự động hóa KidsGuard

Tài liệu này tổng hợp toàn bộ các quy trình tự động hóa đang hoạt động trong kho mã nguồn KidsGuard: CI/CD trên GitHub Actions, dịch vụ chạy nền đa hệ điều hành (Windows / macOS / Linux), đóng gói tiện ích trình duyệt Manifest V3, và tích hợp nền tảng tự động hóa bên ngoài (n8n, Home Assistant, Apple Shortcuts / iOS).

## 1. Chỉ mục nhanh các quy trình

| Nhóm quy trình | Tệp cấu hình / mã nguồn | Lệnh vận hành nhanh |
| --- | --- | --- |
| Khởi tạo `.env` & kiểm tra môi trường | `scripts/workflows/bootstrap-local.mjs` | `Set-Location server; npm run workflow:init` (chỉ đọc: `npm run workflow:init -- --check`) |
| Kiểm tra cổng chất lượng & bảo mật tĩnh | `scripts/verify-static-gates.mjs` | `Set-Location server; npm run workflow:gates` |
| GitHub Actions — CI toàn bộ dự án | `.github/workflows/ci.yml` | Tự chạy khi `push` / `pull_request` vào `main` hoặc `workflow_dispatch` |
| GitHub Actions — Phát hành tiện ích trình duyệt | `.github/workflows/release-extension.yml` | Tự chạy khi đẩy tag `v*` hoặc `workflow_dispatch` |
| GitHub Actions — Kiểm toán bảo mật định kỳ | `.github/workflows/security-audit.yml` | Chạy thứ Hai hằng tuần (`0 2 * * 1`) hoặc `workflow_dispatch` |
| Windows Task Scheduler (tự chạy nền) | `scripts/workflows/windows-autostart.ps1` | `Set-Location server; npm run workflow:windows -- -Action install` |
| macOS `launchd` (LaunchAgent) | `scripts/workflows/install-macos.sh`, `scripts/workflows/com.kidsguard.desktop-bridge.plist.template` | `bash scripts/workflows/install-macos.sh install` |
| Linux `systemd --user` | `scripts/workflows/install-linux.sh`, `scripts/workflows/kidsguard-desktop-bridge.service.template` | `bash scripts/workflows/install-linux.sh install` |
| Đóng gói Tiện ích trình duyệt (MV3 ZIP + SHA-256) | `scripts/package-extension.mjs` | `Set-Location server; npm run ext:package` |
| Tự động hóa n8n (xác thực chữ ký + phân tuyến) | `workflows/n8n-kidsguard-alerts.json` | Nhập trực tiếp vào n8n (`Import from File`) |
| Tự động hóa Home Assistant (Webhook -> thông báo) | `workflows/home-assistant-kidsguard.yaml` | Sao chép vào `automations.yaml` của Home Assistant |
| Đồng bộ tự động iPhone/iPad (Apple Shortcuts) | `workflows/ios-shortcut-sync.json` | `Set-Location server; npm run ios:sync -- --print-shortcut` |
| Lược đồ Payload & Chữ ký Webhook (Draft 2020-12) | `workflows/webhook-payload-schema.json` | Tham chiếu tích hợp & xác thực `X-KidsGuard-Signature` |

---

## 2. Khởi tạo môi trường & Cổng kiểm tra tĩnh

Trên Windows PowerShell 5.1 (luôn nối lệnh bằng `;`, không dùng `&&` hoặc `||`):

```powershell
# Kiểm tra độ sẵn sàng môi trường mà không ghi tệp
Set-Location server; npm run workflow:init -- --check

# Tạo tệp .env cục bộ (gitignored) với khóa ngẫu nhiên 32-byte cho CSRF và mã hóa kết nối
Set-Location server; npm run workflow:init

# Chạy toàn bộ cổng kiểm tra bảo mật backend, CSS/UX frontend và tiện ích trình duyệt
Set-Location server; npm run workflow:gates
```

---

## 3. GitHub Actions CI/CD

- **`.github/workflows/ci.yml`**: chạy 5 tác vụ song song/tuần tự — `static-gates` (kèm kiểm tra không sửa `MVP.md`), `backend-pg16` (PostgreSQL 16 thật + `npm run check` + `npm run migrate` + `npm test`), `frontend` (`npm test` + `npm run build` + kiểm tra 7 phông WOFF2 & `manifest.webmanifest`), `extension-package` (tạo và kiểm thử tệp ZIP tiện ích), và `docker-build` (`docker compose config` + build `server/Dockerfile` & `client/Dockerfile`).
- **`.github/workflows/release-extension.yml`**: chạy cổng tĩnh và kiểm thử tiện ích, sau đó đóng gói `dist/kidsguard-browser-tracker-v<version>.zip` kèm `.sha256` và đính kèm lên GitHub Release.
- **`.github/workflows/security-audit.yml`**: kiểm toán lỗ hổng phụ thuộc (`npm audit --omit=dev --audit-level=high`) cho cả `server/` và `client/`, kết hợp `verify-static-gates.mjs`.

---

## 4. Dịch vụ đồng bộ chạy nền đa hệ điều hành

Trước khi bật tự chạy nền, hãy ghép nối thiết bị 1 lần với mã 8 ký tự tạo từ trang **Cài đặt** hoặc trang chi tiết hồ sơ trẻ.

### Windows Task Scheduler (không cần quyền Administrator)

```powershell
# Ghép nối thiết bị Windows 1 lần
Set-Location server; npm run windows:sync -- --pair-code XXXX-XXXX

# Cài đặt tác vụ chạy nền khi đăng nhập (mặc định cầu nối Windows)
Set-Location server; npm run workflow:windows -- -Action install

# Kiểm tra trạng thái, khởi chạy, dừng hoặc gỡ bỏ
Set-Location server; npm run workflow:windows -- -Action status
Set-Location server; npm run workflow:windows -- -Action stop
Set-Location server; npm run workflow:windows -- -Action uninstall

# Tùy chọn chạy nền cho cầu nối Android ADB
Set-Location server; npm run workflow:windows -- -Action install -Bridge adb
```

Nhật ký chạy nền được lưu theo ngày trong `.local-logs/` (tự động dọn log quá 14 ngày, đã thêm vào `.gitignore`). Token thiết bị không bao giờ được nhúng vào tham số của Task Scheduler.

### macOS (`launchd` LaunchAgent)

```bash
cd server && npm run desktop:sync -- --pair-code XXXX-XXXX
cd ..
bash scripts/workflows/install-macos.sh install
bash scripts/workflows/install-macos.sh status
bash scripts/workflows/install-macos.sh uninstall
```

Tệp cấu hình được cài tại `~/Library/LaunchAgents/com.kidsguard.desktop-bridge.plist` từ mẫu `scripts/workflows/com.kidsguard.desktop-bridge.plist.template`.

### Linux (`systemd --user`)

```bash
cd server && npm run desktop:sync -- --pair-code XXXX-XXXX
cd ..
bash scripts/workflows/install-linux.sh install
bash scripts/workflows/install-linux.sh status
bash scripts/workflows/install-linux.sh uninstall
```

Tệp dịch vụ người dùng được cài tại `~/.config/systemd/user/kidsguard-desktop-bridge.service` từ mẫu `scripts/workflows/kidsguard-desktop-bridge.service.template`.

---

## 5. Đóng gói Tiện ích trình duyệt (Manifest V3)

```powershell
Set-Location server; npm run ext:package
```

Lệnh tạo ra hai tệp trong thư mục `dist/` (đã nằm trong `.gitignore`):
- `dist/kidsguard-browser-tracker-v<version>.zip`
- `dist/kidsguard-browser-tracker-v<version>.zip.sha256`

Có thể giải nén tệp `.zip` và nạp vào Chrome / Edge / Brave / Cốc Cốc qua `chrome://extensions` -> **Developer mode** -> **Load unpacked**.

---

## 6. Tích hợp n8n (`workflows/n8n-kidsguard-alerts.json`)

Quy trình n8n mẫu gồm chuỗi:
`Nhận Webhook KidsGuard` (`POST /webhook/kidsguard-alerts`, bật `rawBody`) -> `Xác thực chữ ký HMAC-SHA256` (so khớp `X-KidsGuard-Signature` bằng `crypto.timingSafeEqual` trên chuỗi `"${X-KidsGuard-Timestamp}.${rawBody}"` và chặn gói tin lệch quá `300` giây) -> `Phân tuyến theo sự kiện & mức độ` (`critical` / `warning` / `info` / `connector.test`) -> gửi Telegram + leo thang Email SMTP cho mức `critical` -> `Phản hồi Webhook 200 OK`.

Các bước triển khai:
1. Nhập `workflows/n8n-kidsguard-alerts.json` vào n8n và thiết lập biến môi trường:
   - `KIDSGUARD_WEBHOOK_SECRET`: khóa bí mật trùng với trường **Khóa ký xác thực** khi tạo kết nối Webhook trong KidsGuard.
   - `TELEGRAM_PARENT_CHAT_ID`: Chat ID nhận cảnh báo Telegram của phụ huynh.
   - `PARENT_ESCALATION_EMAIL` (tùy chọn): email nhận cảnh báo leo thang khi mức độ là `critical`.
2. Gắn thông tin xác thực Telegram Bot và SMTP trong các node tương ứng rồi bật workflow.
3. Trong KidsGuard (**Cài đặt -> Kết nối nền tảng ngoài -> Thêm Webhook**), nhập URL webhook HTTPS của n8n cùng khóa bí mật ở bước 1 và nhấn **Kiểm tra kết nối**.

---

## 7. Tích hợp Home Assistant (`workflows/home-assistant-kidsguard.yaml`)

1. Sao chép nội dung `workflows/home-assistant-kidsguard.yaml` vào tệp `automations.yaml` của Home Assistant.
2. Thay `notify.mobile_app_parent_phone` bằng tên dịch vụ thông báo di động thực tế của phụ huynh, sau đó tải lại Automations.
3. Thêm kết nối Webhook trong KidsGuard trỏ tới `https://<home-assistant-domain>/api/webhook/kidsguard_parent_alerts`.
4. Tự động hóa phân loại đầy đủ cả 4 loại cảnh báo thực tế (`blocked_app_used`, `daily_limit_exceeded`, `app_limit_exceeded`, `device_offline`) và sự kiện `connector.test`, gửi đồng thời thông báo điện thoại lẫn `persistent_notification.create`.

---

## 8. Tự động đồng bộ iPhone / iPad qua Apple Shortcuts (`workflows/ios-shortcut-sync.json`)

1. Ghép nối thiết bị iOS một lần để lấy `agentToken`:
   ```powershell
   Set-Location server; npm run ios:sync -- --pair-code XXXX-XXXX --device-name "iPhone của trẻ"
   ```
   (Xem nhanh hướng dẫn đầy đủ ngay trên terminal với `npm run ios:sync -- --print-shortcut`.)
2. Trên iPhone/iPad, tạo phím tắt **KidsGuard Sync** theo danh sách hành động trong `workflows/ios-shortcut-sync.json`:
   `Get Battery Level` -> `Get Device Details (System Version)` -> `Get Current Date` -> `Format Date` (`yyyy-MM-dd'T'HH:mm:ss'Z'` UTC và `yyyy-MM-dd`) -> `Get Contents of URL` (`POST /api/usage` kèm header `Authorization: Bearer <AGENT_TOKEN>`).
3. Mở tab **Automation** trong Apple Shortcuts -> tạo **Personal Automation** chạy hằng ngày lúc **21:00**, bật **Run Immediately** và tắt **Notify When Run**.

---

## 9. Quy chuẩn Payload & Chữ ký Webhook (`workflows/webhook-payload-schema.json`)

Mọi yêu cầu `POST` từ `server/src/connectors/webhook.js` đều mang:
- `Content-Type: application/json; charset=utf-8`
- `User-Agent: KidsGuard-Webhook/1.0`
- `X-KidsGuard-Event`: `connector.test` hoặc `alert.created`
- `X-KidsGuard-Timestamp`: dấu thời gian Unix tính bằng giây
- `X-KidsGuard-Signature` (khi cấu hình khóa ký): `sha256=<64 ký tự hex>` tính từ `HMAC-SHA256(secret, "${timestamp}.${rawBody}")`

Xem chi tiết lược đồ Draft 2020-12 cùng đoạn mã xác thực mẫu bằng Node.js và Python tại `workflows/webhook-payload-schema.json`.

---

## 10. Kiểm thử tự động các quy trình

```powershell
# Kiểm thử n8n (chạy trực tiếp mã xác thực HMAC trên gói tin thật từ webhook.js),
# Home Assistant YAML, Apple Shortcuts payload và Webhook JSON Schema
Set-Location server; node --test ../tests/server/automation-workflows.test.js
```
