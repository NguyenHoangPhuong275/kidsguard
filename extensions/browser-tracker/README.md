# KidsGuard Web Tracker (Tiện ích mở rộng trình duyệt)

Tiện ích **Manifest V3** chính thức cho **Google Chrome**, **Microsoft Edge**, **Brave** và **Cốc Cốc**, giúp ghi nhận thời lượng truy cập theo tên miền website và đồng bộ định kỳ về KidsGuard (`platform: "web"`).

## 1. Cài đặt tiện ích (Chế độ nhà phát triển)

1. Mở trang quản lý tiện ích của trình duyệt:
   - **Google Chrome:** `chrome://extensions`
   - **Microsoft Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
   - **Cốc Cốc:** `coccoc://extensions`
2. Bật công tắc **Chế độ dành cho nhà phát triển** (*Developer mode*) ở góc trên bên phải (hoặc thanh bên trái trên Edge).
3. Nhấn **Tải tiện ích đã giải nén** (*Load unpacked*).
4. Chọn thư mục `extensions/browser-tracker` trong mã nguồn KidsGuard.
5. Ghim biểu tượng **KidsGuard** lên thanh công cụ trình duyệt để tiện theo dõi.

## 2. Ghép nối với hồ sơ trẻ trên KidsGuard

1. Đăng nhập KidsGuard bằng tài khoản phụ huynh.
2. Mở **Cài đặt → Kết nối thiết bị** (hoặc trang chi tiết hồ sơ trẻ thật) và tạo **mã ghép nối 8 ký tự** (dạng `XXXX-XXXX`, có hiệu lực trong 10 phút).
3. Nhấp vào biểu tượng **KidsGuard Web Tracker** trên thanh công cụ trình duyệt:
   - **Địa chỉ máy chủ KidsGuard:** mặc định `http://127.0.0.1:3000` (hoặc nhập địa chỉ `https://...` của máy chủ triển khai thực tế).
   - **Tên thiết bị / trình duyệt:** tự động điền theo trình duyệt và hệ điều hành (có thể sửa lại cho dễ nhớ).
   - **Mã ghép nối:** dán mã 8 ký tự vừa tạo.
4. Nhấn **Ghép nối trình duyệt**. Tiện ích sẽ tự động đồng bộ ngay lập tức và duy trì đồng bộ định kỳ mỗi **5 phút**.

## 3. Cơ chế ghi nhận & quyền riêng tư

- **Chỉ ghi nhận theo tên miền (domain):** ví dụ `youtube.com` → `YouTube`, `docs.google.com` → `Google Docs`, `poki.com` → `Poki Games`. Không thu thập nội dung trang, từ khóa tìm kiếm, mật khẩu hay đường dẫn chi tiết.
- **Tự động loại trừ trang nội bộ:** bỏ qua hoàn toàn `chrome://`, `edge://`, `brave://`, `coccoc://`, `about:`, `chrome-extension://`, `file://` và chính địa chỉ máy chủ KidsGuard (tránh lẫn thời gian phụ huynh xem báo cáo vào thời lượng của trẻ).
- **Chính xác qua nửa đêm & khi nghỉ:** tự động tách thời lượng đúng 00:00 theo múi giờ máy, tạm dừng ngay khi cửa sổ mất tiêu điểm hoặc không có tương tác sau **60 giây**, và tự dọn lịch sử cục bộ quá **14 ngày**.
- **Thu hồi tức thì:** khi phụ huynh nhấn **Thu hồi** thiết bị trên KidsGuard, tiện ích sẽ tự xóa khóa xác thực cục bộ và hiển thị trạng thái **Đã thu hồi**.

## 4. Xử lý sự cố thường gặp

- **Không kết nối được máy chủ cục bộ:** đảm bảo KidsGuard đang chạy (`Set-Location server; npm run dev:stack`) và địa chỉ khớp cổng `http://127.0.0.1:3000`.
- **Thiết bị báo "Đã thu hồi":** tạo mã ghép nối mới trên KidsGuard và nhập lại trong cửa sổ tiện ích.
- **Mất mạng tạm thời:** thời lượng vẫn được lưu cục bộ trên trình duyệt và tự đồng bộ lại ở chu kỳ 5 phút tiếp theo hoặc khi nhấn **Đồng bộ ngay**.
