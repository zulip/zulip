# Đóng gói thương mại NOSA — checklist

Mục tiêu: bán theo bảng giá 4 gói (Starter / Growth / Business / Enterprise),
mỗi khách được triển khai một server riêng trên cloud của họ (single-tenant).

## Bảng giá tham chiếu

| Quyền lợi | Starter | Growth | Business | Enterprise |
|---|---|---|---|---|
| Quy mô người dùng | 10–29 | 30–49 | 50–99 | 100+ |
| Giá/người dùng/tháng | 99.000 đ | 79.000 đ | 69.000 đ | 59.000 đ* |
| Trò chuyện, nhóm, kênh & chủ đề | ✓ | ✓ | ✓ | ✓ |
| Tệp, tìm kiếm & thông báo | ✓ | ✓ | ✓ | ✓ |
| Quản lý thành viên & phân quyền | Cơ bản | Nâng cao | Nâng cao | Tùy chỉnh |
| Quản lý công việc & bảng tiến độ | — | ✓ | ✓ | ✓ |
| Trợ lý trí tuệ nhân tạo | — | Cơ bản | Nâng cao | Tùy chỉnh |
| Hạ tầng đám mây riêng | ✓ | ✓ | ✓ | ✓ |
| Cơ sở dữ liệu riêng & sao lưu | ✓ | ✓ | ✓ | ✓ |
| Giám sát & quản trị truy cập | Cơ bản | Tiêu chuẩn | Nâng cao | Theo cam kết |
| Cập nhật & hỗ trợ kỹ thuật | Tiêu chuẩn | Ưu tiên | Ưu tiên cao | Cam kết riêng |
| Chuyển đổi dữ liệu & tích hợp | Bổ sung | Bổ sung | Bổ sung | Theo yêu cầu |
| Phí triển khai | 3 triệu đ | 5 triệu đ | 7 triệu đ | Báo giá riêng |

## Hiện trạng code

- Repo giữ nguyên cơ chế gói của Zulip, chưa sửa gì:
  - `Realm.plan_type` trong `zerver/models/realms.py` giới hạn tính năng theo gói.
  - App `corporate/` (Stripe, `CustomerPlan`, `LicenseLedger`, `/billing`) lo phần tính tiền.
- Hai cơ chế này phục vụ mô hình multi-tenant thu tiền online (Zulip Cloud).
  Server tự host dùng `PLAN_TYPE_SELF_HOSTED` thì không bị giới hạn gì.
- Vì vậy NOSA **không dùng** `corporate/` và để realm ở `PLAN_TYPE_SELF_HOSTED`.
  Gói NOSA là cấu hình cấp server, cài sẵn lúc triển khai.

## Hướng triển khai đề xuất

- [ ] **Setting chọn gói** trong `/etc/zulip/settings.py`, ví dụ `NOSA_PLAN = "growth"`.
  Đi kèm một bảng ánh xạ trong code: gói → giới hạn user, quản lý công việc,
  mức AI, mức phân quyền, mức giám sát.
- [ ] **Giới hạn số người dùng.** Kiểm tra lúc mời, đăng ký và kích hoạt lại user.
  Chỉ đếm user đang hoạt động, không tính bot. Gói Enterprise không giới hạn.
- [ ] **Chặn tính năng theo gói.**
  - Backend: API trả lỗi khi gói không có tính năng đó.
  - Frontend: nhận cờ qua `page_params`. Tính năng thuộc gói cao hơn vẫn hiện
    nhưng ở trạng thái disabled kèm lý do (vd. "Có trong gói Growth"), không ẩn đi.
- [ ] **License key có chữ ký** (tuỳ câu trả lời Q4).
  - Key chứa gói, số user tối đa và ngày hết hạn.
  - NOSA giữ khóa bí mật; server chỉ có khóa công khai để kiểm tra.
- [ ] **Trang admin "Gói dịch vụ"** cho khách xem gói hiện tại, số user đã dùng
  trên tổng được phép, và ngày hết hạn.
- [ ] **Thu tiền ngoài hệ thống** bằng hóa đơn theo hợp đồng. Không tích hợp cổng thanh toán.
- [ ] **Rà thương hiệu.** Giữ file LICENSE/NOTICE của Apache 2.0, đồng thời
  rà các chỗ còn sót chữ "Zulip" trong giao diện. "Zulip" là thương hiệu,
  không được dùng làm tên sản phẩm.
- [ ] Cập nhật tài liệu hướng dẫn và trang `/huong-dan` cho phần gói.

## Câu hỏi cần trả lời trước khi code

**Q1. Định nghĩa các mức "Cơ bản / Nâng cao / Tùy chỉnh / Tiêu chuẩn / Theo cam kết".**
Mỗi mức cụ thể bật/tắt những gì?
- Phân quyền:
- Trợ lý AI (vd. số lượt/tháng, model, tính năng nào):
- Giám sát & quản trị truy cập (vd. audit log, SSO, 2FA bắt buộc, IP whitelist):

> Trả lời:

**Q2. Khi vượt số user của gói thì chặn cứng hay chỉ cảnh báo?**
Nếu chỉ cảnh báo thì mục đích là để báo giá lên gói.

> Trả lời:

**Q3. Khi license hết hạn thì xử lý thế nào?**
Khóa hẳn, chỉ cho đọc, hay chỉ hiện nhắc nhở?

> Trả lời:

**Q4. Dùng license key có chữ ký hay chỉ cần một setting thường và dựa vào hợp đồng?**
Lưu ý: khách có quyền root trên server của họ nên không có cách chống sửa tuyệt đối.
License key chỉ làm việc sửa gói khó hơn.

> Trả lời:
