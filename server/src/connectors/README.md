# KidsGuard Data Source Connectors

KidsGuard tách rõ 3 mô hình tích hợp nguồn dữ liệu:

1. **Mock / Seed (`mock.js`):** sinh bộ dữ liệu mẫu cố định/ổn định cho MVP (`DEMO_MODE=true` ở môi trường dev/demo). Ghi qua `services/demo-seed.js`.
2. **Push Ingestion (`[Phase 2]` Android agent):** thiết bị chủ động gửi snapshot lũy kế vào `POST /api/usage` (`services/usage.js`), **không** ép vào giao ước pull.
3. **Pull / Command Connector (ngoài roadmap chính / backlog):** nếu triển khai nguồn pull trong tương lai, phải tuân theo giao ước hàm thuần JavaScript dưới đây và trả lỗi mã `UNSUPPORTED_OPERATION` cho mọi thao tác không hỗ trợ (không bao giờ giả lập thành công):
   - `getStatus()`
   - `fetchChildren(account)`
   - `fetchUsage(account, childRef, range)`
   - `applyRule(account, childRef, rule)`
   - `disconnect(account)`
