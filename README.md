# 🤖 Hướng dẫn Hệ thống Quản lý Kho Vận TGB - Texas Prep

Hệ thống này bao gồm **Local Dashboard** quản lý tồn kho và **Discord Bot** tự động đồng bộ thực nhận từ kho Prep Center.

---

## 📍 Kiến trúc & Trạng thái hiện tại

### 1. Phân tách Tab Đơn đặt hàng (Inbound)
*   **Phần 1: 📋 Đơn Mua (TGB Nhập)**
    *   Do nhân viên TGB chủ động nhập hàng đặt mua kèm mã Tracking.
    *   Có **Menu thả xuống (Dropdown Select)** để tùy chỉnh trạng thái: `Đang vận chuyển`, `Hàng sắp đến`, hoặc `Hàng đã đến kho`.
    *   *Mẹo*: Nếu chọn `Hàng đã đến kho`, hệ thống sẽ tự động ghi nhận Thực nhận và cộng dồn tồn kho thực tế ngay lập tức.
*   **Phần 2: 📦 Thực Nhận Kho (Bot Discord Báo Về)**
    *   Chỉ hiển thị các đơn hàng mà **Bot Discord** đã báo nhận từ kho Prep về.
    *   Tự động đối chiếu Số lượng mua vs Thực tế nhận, tính toán **Chênh lệch (Mismatch)**.
    *   **Cảnh báo thông minh**: Tự động nhận diện tin nhắn của kho nếu có lỗi (ví dụ: *móp, hỏng, thiếu, rách, bể, vỡ, sai*) để hiển thị Badge đỏ/cam nổi bật và bôi đỏ ô ghi chú có cảnh báo `⚠️`.

### 2. Quản lý Đơn Lẻ FBM (BM) & Tách Gói Hàng (Multi-Tracking)
*   **Mã Order (Order ID)**: Bổ sung ô nhập Mã Order riêng cho đơn FBM (ví dụ: `114-1234567-8901234`) và cột Mã Order riêng biệt trong bảng quản lý.
*   **Tách Gói Hàng (Nhiều Mã Tracking cho 1 Order)**: Ô nhập tracking dạng Textarea hỗ trợ nhập/dán nhiều mã tracking (mỗi mã 1 dòng hoặc cách nhau dấu phẩy). Hệ thống tự động chia thành các Badge tra cứu cho từng gói hàng (`Gói 1: 1Z...`, `Gói 2: 1Z...`) kèm đếm tổng số gói.
*   **Chỉnh sửa Đơn FBM (Edit Modal)**: Hỗ trợ nút 📝 Sửa để cập nhật lại Mã Order, Tên KH, ASIN, SKU, Số lượng, Trạng thái, Danh sách Tracking và Ghi chú.

### 3. Theo dõi Vận đơn (Direct Tracking Link) & Multi-Warehouse
*   Tự động nhận diện định dạng mã vận đơn của các hãng phổ biến (**UPS, FedEx, USPS**) hoặc chuyển hướng qua **17Track** làm mặc định.
*   Hỗ trợ quản lý phân quyền theo 3 kho Prep Center: **Texas Prep (TX)**, **Washington Prep (WA)**, **Georgia Prep (GA)** và giao diện **Admin View**.

---

## 🛠️ Cấu trúc thư mục

*   `server.js`: API Server & Local Web UI Dashboard.
*   `bot.js`: Bot Discord lắng nghe tin nhắn từ kho Prep, gửi Webhook về Dashboard.
*   `config.js`: File cấu hình API keys, Token Bot, và Cấu hình Kênh Discord.
*   `db.json`: Cơ sở dữ liệu nội bộ lưu trữ danh mục sản phẩm, đơn hàng (PO), xuất kho lẻ (FBM) và tồn kho thực tế.
*   `public/`: Giao diện Dashboard (HTML/CSS/JS).

---

## 🚀 Cách Khởi động & Vận hành

### Khởi động Hệ thống
Chạy lệnh sau tại thư mục dự án để khởi động cả Dashboard và Discord Bot cùng lúc:
```powershell
npm start
```
*   **Local Web UI**: [http://localhost:3000](http://localhost:3000)
*   **Bot Webhook Target**: `http://localhost:3000/api/webhook`

---

## 📝 Luồng Vận Hành Chuẩn

1. **Bạn mua hàng TGB**: Vào tab **Đơn đặt hàng (Inbound)** -> Nhập mã ASIN, số lượng đặt mua, và mã Tracking từ nhà cung cấp -> Bấm **Tạo đơn đặt hàng**.
2. **Theo dõi hành trình**: Người quản lý click trực tiếp vào mã Tracking trên bảng để xem trạng thái vận chuyển thực tế.
3. **Kho Prep nhận hàng & Báo cáo**:
   * Kho Prep đăng ảnh nhãn và số lượng nhận thực tế kèm ghi chú lên kênh Discord chung.
   * Bot Discord phân tích, tự động gửi Webhook về Dashboard cập nhật số lượng thực nhận, ngày nhận, và ghi chú từ kho.
   * Đơn hàng tự động xuất hiện ở **Phần 2: Thực Nhận Kho** để đối chiếu. Nếu có lệch số lượng hoặc hỏng hàng, cảnh báo đỏ sẽ nhấp nháy trên màn hình.
