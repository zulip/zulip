# Checklist tính năng giao diện chat mới

Danh sách này phải phủ 100% tính năng hiện có của Uway Chat (web Zulip,
phân quyền, cài đặt, ứng dụng Việc, tính năng riêng của fork). Giao
diện mới viết lại bằng React (mockup: sidebar kiểu Slack, khung chat
bong bóng, chủ đề mở dạng luồng) và thay hẳn web Zulip cũ. Chỉ đổi giao
diện: tính năng, luồng thao tác, logic và phân quyền giữ y như cũ.

Nguồn: tài liệu [Kiểm kê tính năng Uway Chat](https://claude.ai/artifact/KGDky8nqJWsQ1MS2FQdaG6)
(kiểm kê ngày 2026-12-09 từ code trong repo). Khi tài liệu đổi, cập nhật
file này theo.

## Quyết định đã chốt (2026-12-09)

- **Giao diện phải theo đúng mockup đã thống nhất:**
  [Uway Chat Mashup](https://claude.ai/artifact/R9ShCTBnnVLYu7Tnsy22d1).
  Đây là lý do chính để viết lại bằng React, nên là điều kiện bắt buộc
  của mọi dòng trong checklist: bộ màu, font, sidebar (logo tổ chức, nút
  "Tin nhắn mới", ô tìm kiếm, hàng có biểu tượng, chủ đề lồng dưới nhóm
  đang mở, avatar tin nhắn riêng, ô người dùng ở cuối), đầu khung chat
  có các tab dạng viên thuốc, nền chat xanh xám với bong bóng (tin của
  mình bên phải màu xanh, tin người khác nền trắng có viền, tên và nhãn
  chủ đề nằm trong bong bóng, giờ ở góc dưới), nút "N trả lời", khung
  chủ đề bên phải, ô soạn có thanh công cụ và nút "Giao việc". Mockup
  chỉ là bố cục và style; tính năng vẫn theo các mục bên dưới. Chỗ nào
  mockup chưa vẽ thì làm cùng phong cách, và hỏi trước nếu phải tự
  quyết thiết kế.
- Viết lại bằng React, không chạy song song giao diện cũ.
- React build chung trong webpack hiện có, chạy trên chính server chat
  (không dùng Vercel). Cách deploy giữ nguyên, không đổi nginx hay
  script deploy trên VPS.
- Trong lúc làm, React chạy ở đường dẫn ẩn `/moi/` để xem dần trên VPS.
  Khi đủ mục 7 thì đổi: React về `/`, web cũ sang `/cai-dat`. Việc đổi
  chỉ là sửa khai báo đường dẫn rồi deploy như thường, không chuyển dữ
  liệu.
- Không sửa API và logic backend của Zulip. Chỉ thêm khai báo đường dẫn
  trong `zproject/urls.py` cho `/moi/`, `/cai-dat` và `/huong-dan`.
- Cài đặt cá nhân và tổ chức: trước mắt dùng lại trang cài đặt cũ ở
  `/cai-dat` (ẩn sidebar và khung chat cũ, chỉnh CSS cho giống giao diện
  React). Viết lại bằng React hay không sẽ quyết sau.
- Trang `/viec` viết lại bằng React, làm sau phần chat.
- Không hiện chữ "Zulip" ở bất cứ đâu người dùng thấy: thay bằng
  "Uway Chat". Tên trong code, package, đường dẫn API giữ nguyên.
- Hai ngôn ngữ: tiếng Việt (mặc định) và tiếng Anh, cho cả React,
  `/cai-dat` và trang đăng nhập.
- Trang đăng nhập, đăng ký và quên mật khẩu (template Django, nằm ngoài
  web app) giữ code cũ, chỉ chỉnh CSS cho giống giao diện React.
- Tab "Tin nhắn" hiện mọi tin của nhóm, mỗi tin kèm nhãn chủ đề.
- Avatar chữ cái vẽ phía giao diện; bỏ commit sửa `zerver/lib/avatar.py`.
- Chỉ làm giao diện sáng.
- Điện thoại: giao diện riêng kiểu app di động (một cột, thanh tab dưới,
  vuốt quay lại), không chỉ co nhỏ bản máy tính.
- **Thiết kế điện thoại đã chốt (2026-12-10):**
  [Uway Chat điện thoại](https://claude.ai/artifact/B7dSRK8t7bkePvnNJRwVB2).
  Làm theo đúng các màn trong đó:
  - Thanh tab dưới 5 tab: Tin nhắn · Nhóm · Danh bạ · Việc · Tôi.
  - Tab Tin nhắn là màn đầu: một danh sách gom cả nhóm và tin riêng, xếp
    theo tin mới nhất, nút lọc Tất cả / Chưa đọc / @ Nhắc / Gắn sao.
  - Nút "+" góc trên mở menu tạo mới: Tin nhắn mới, Tạo nhóm mới, Giao
    việc mới, Mời người vào Uway; chỉ hiện mục người dùng có quyền.
  - Tab Nhóm: bấm nhóm thì chủ đề xổ ra bên dưới (số chưa đọc, mã việc,
    dấu ✓ đã giải quyết, "Xem tất cả N chủ đề").
  - Chủ đề mở thành màn riêng, có "Đang theo dõi" và "Đánh dấu đã giải
    quyết", ô soạn "Trả lời trong chủ đề…".
  - Chat với Trợ lý: nút "Có / Không" khi hỏi xác nhận và nút lệnh nhanh
    (chỉ gửi giúp đúng chữ đó, server không đổi).
  - Tab Tôi: trạng thái, ẩn online, link sang `/cai-dat`, Cài đặt AI và
    Thông báo của Việc, đăng xuất.
  - Việc: "Việc của tôi" theo nhóm Quá hạn / Hôm nay / Tuần này; Kanban
    hiện từng cột, vuốt ngang đổi cột; chi tiết việc và tạo việc dạng màn
    / khung trượt như trong thiết kế.
- Việc có thêm chế độ xem Gantt (máy tính và điện thoại), xem mục 5.
- Dùng ngay cho cả team khi đủ điều kiện ở mục 7, không có giai đoạn
  dùng thử song song.
- Làm theo thứ tự mục trong file này; cứ 3–4 việc xong thì dừng báo.
- Trang hướng dẫn cho người dùng ở `/huong-dan` (không cần đăng nhập):
  bên trái là danh sách tính năng, bên phải là hướng dẫn kèm ảnh chụp
  màn hình. Chỉ tiếng Việt, viết đơn giản, dễ hiểu, để gửi thẳng cho
  người dùng đọc.

## Chờ quyết (2026-12-12)

Việc chưa rõ thì ghi vào đây, làm các việc rõ trước, rồi quyết một lượt.

- **Thao tác với tin trên điện thoại**: đã làm (2026-12-14) theo màn "Nhấn giữ vào tin" trong
  [Uway Chat điện thoại](https://claude.ai/artifact/B7dSRK8t7bkePvnNJRwVB2): nhấn giữ nửa giây mở bảng từ
  dưới lên, hàng 5 emoji nhanh và nút "+", rồi Trích dẫn, Tạo việc từ tin này, Sửa, Di chuyển, Xóa; khung thứ
  hai là các mục còn lại của menu ⋯ (thiết kế không vẽ, giữ để không mất tính năng). Trên màn cảm ứng không bôi
  đen chữ trong tin được nữa (nhấn giữ dành cho bảng này). Thiết kế vẽ tin được nhấc lên trên lớp tối; React chưa
  làm. Cần duyệt.
- **Nút "Tạo việc từ tin này"**: đã làm trên máy tính (2026-12-13) theo đề xuất: tiêu đề lấy từ nội
  dung tin (bỏ ảnh, spoiler, code; cắt ở 100 ký tự), mô tả "Từ tin của …" kèm link tới tin, tin riêng thì
  chọn bảng việc, khung là hộp thoại "Việc mới". Cần duyệt lại nếu muốn khác.
- **Dấu ✓✓ trên tin của mình** (mockup vẽ ở chân bong bóng): web cũ không
  có dấu này, chỉ có mục "Xem xác nhận đã đọc" trong menu ⋯ (đã làm). Muốn
  hiện ✓✓ thì phải hỏi server từng tin ai đã đọc, tốn nhiều yêu cầu. Cần
  quyết: bỏ dấu này, hay chỉ hiện ở vài tin mới nhất của mình.
- **Màu nhóm hiện ở đâu**: mockup chưa vẽ. Đã tô màu dấu `#` của nhóm ở thanh
  bên (như web cũ tô ô màu cạnh tên nhóm). Cần duyệt, hoặc chỉ định chỗ khác
  (avatar đầu khung chat, viền trái...).
- **Nút "Mời người vào Uway" trên máy tính**: mockup chưa vẽ. Đã đặt ở đầu
  màn Danh bạ (trên điện thoại sẽ nằm trong menu "+" như thiết kế). Cần duyệt.
- **Avatar người dùng mới (Jdenticon)**: Zulip mới tạo sẵn ảnh hoa văn cho người chưa có ảnh và lưu như
  ảnh tải lên, nên React không vẽ chữ cái cho họ được (máy dev: mọi người đều vậy). Đề xuất: đặt
  "Avatar mặc định" của tổ chức thành Gravatar và đổi người đang dùng hoa văn về mặc định (sửa dữ liệu,
  cần đồng ý), hoặc chấp nhận ảnh hoa văn.
- **Ô "Giao diện" (sáng/tối/tự động) trong `/cai-dat/` mục Tùy chọn**: đã chốt chỉ làm giao diện
  sáng, React không đổi theo ô này. Cần quyết: ẩn ô này, hay để nguyên.
- **Trang `/viec` cũ chỉ có tiếng Việt**: tab Việc của React đã có cả hai ngôn ngữ. Cần quyết: bỏ
  `/viec` cũ khi đổi sang React (đề xuất), hay dịch nó sang tiếng Anh.
- **Hộp thoại "Xóa tin nhắn?" và "Di chuyển tin nhắn"**: mockup chưa vẽ, đã
  làm theo màu và bo góc của mockup; cần duyệt.

- **Số trên tab "Chủ đề 6", "Việc 5"** (mockup vẽ ở đầu khung chat): React chưa có. Cần quyết số đó là
  tổng chủ đề hay số chủ đề chưa đọc, và tổng việc hay việc chưa xong; phải tải thêm dữ liệu mỗi khi mở nhóm.
- **Nút Tìm trong nhóm, Gọi video, Thông tin nhóm ở đầu khung chat** (mockup vẽ cạnh nút thêm người): React
  chưa có. Cần quyết mỗi nút làm gì (tìm có sẵn ở ô tìm kiếm, gọi video có ở nút "+" của ô soạn).

- **Cài đặt "Khi bấm vào nhóm"**: web cũ cho chọn bấm tên nhóm thì mở chủ đề mới nhất, mọi tin của nhóm, danh
  sách chủ đề, hay chủ đề chưa đọc đầu tiên. React luôn mở mọi tin của nhóm (tab "Tin nhắn") theo mockup. Cần
  quyết: theo cài đặt này như web cũ, hay giữ theo mockup và ẩn cài đặt này ở `/cai-dat`.

## Góp ý của anh Pop (2026-12-16)

Anh Pop thử bằng tài khoản thành viên thường mới vào. Bản điện thoại được khen giống Zalo; bản
máy tính thì chưa. Giữ nguyên các điểm được khen: danh sách hội thoại có tin cuối và giờ, bộ lọc,
thanh tab dưới, form "Giao việc", tab đầu nhóm, nút lệnh nhanh của Trợ lý, form tạo nhóm, trạng
thái trong Danh bạ, Cài đặt AI chỉ cho quản trị.

### Lỗi

- [x] Đăng xuất không chạy: menu đóng ngay khi bấm nên form bị gỡ trước khi gửi; nay gửi form
  ngay trong lúc bấm
- [x] Màu chữ sai trong `/cai-dat` (chữ xám nhạt, không đọc được): máy bật giao diện tối thì
  `/cai-dat` lấy màu chữ của giao diện tối trên nền trắng; nay `/cai-dat` luôn dùng giao diện sáng
- [x] Người giao bị @nhắc bởi chính việc mình giao: thẻ việc ghi "Người giao" bằng nhắc im lặng
  (`@_**…**`), không còn gắn cờ "được nhắc"
- [x] Biểu tượng thông báo bị "dính": Pop giao việc cho Thắng, Thắng đánh dấu xong; Pop thấy thông
  báo, chuyển sang nhóm khác vẫn thấy thông báo ở Chat. Nguyên nhân: React chỉ đóng thông báo của
  trình duyệt khi bấm vào nó; nay như web cũ, quay lại cửa sổ thì đóng hết, tin đã đọc (ở máy này hay
  máy khác) thì đóng thông báo của tin đó. Đã chạy thử lại trên máy dev (giao việc, `xong`, xem nhóm,
  chủ đề, chi tiết việc; máy tính và điện thoại): số chưa đọc đều về đúng
- [ ] Phân quyền có vấn đề: chưa rõ chỗ nào, cần hỏi lại anh Pop (thành viên thường thấy/làm được
  gì không nên, hay bị chặn gì lẽ ra được làm)

### Cập nhật

- [x] Giảm cỡ chữ của thanh bên (cột giữa, danh sách nhóm và chủ đề) xuống 1px; tab Nhóm trên điện
  thoại giữ nguyên
- [x] Bỏ hẳn mục "Chế độ xem" ở thanh bên: Bảng tin tổng hợp đã có ở nút Chat trên thanh trái; Tin
  hẹn giờ và Lời nhắc chuyển vào menu Công cụ (chỉ hiện khi có)
- [x] Làm rõ cách tạo chủ đề trong nhóm: Pop không biết tạo, phải tự đoán là gõ tên vào ô "chủ đề".
  Nay có dòng "+ Chủ đề mới" dưới các chủ đề của nhóm đang mở ở thanh bên (chỉ hiện khi được tạo chủ
  đề): mở nhóm, xóa trống ô Chủ đề và đặt con trỏ vào đó
- [x] Khi @nhắc người chưa ở trong nhóm, nếu người nhắc đủ quyền thêm người thì sau khi gửi, ô soạn
  gợi ý "… chưa ở trong nhóm này" với nút "Mời vào nhóm" và "Bỏ qua" (chỉ là gợi ý, vì có thể nhắc
  nhầm). Chủ đề không có thành viên riêng nên chỉ mời vào nhóm. Nhắc im lặng (`@_`) không tính
- [ ] Thay "mỗi việc một chủ đề" bằng "chủ đề là chuyện gì, việc là thẻ trong chủ đề" (thay đổi
  lớn, cần lên kế hoạch và thống nhất với anh Pop trước khi làm):
  - Việc tạo trong chủ đề/luồng nơi nó được giao, không mở chủ đề mới; giao từ "chung" thì nằm ở
    "chung"
  - Thẻ việc tự cập nhật (đổi hạn, chuyển cột, "Đang làm", "Xong ✓") ngay trên thẻ, không sinh
    tin "đã chuyển sang cột…"
  - Thảo luận về việc mở từ thẻ ("3 bình luận") ở khung bên phải, đồng bộ với bình luận trong
    ứng dụng Việc; không tạo chủ đề
  - Danh sách việc chỉ ở tab "Việc" và cột "Việc của nhóm"; thanh bên chỉ còn chủ đề thật
  - Mỗi nhóm một bản tổng hợp mỗi ngày trong chủ đề "Tóm tắt hằng ngày": việc mới, việc xong, việc
    quá hạn, thay cho các tin lẻ
  - Dữ liệu cũ: các chủ đề "#11…", "#19…" tự đánh dấu "đã giải quyết" khi việc xong và mặc định
    ẩn khỏi thanh bên
  - Về sau: cùng kiểu thẻ cho đơn hàng, hoá đơn, đề nghị duyệt, gắn chủ đề với khách hàng trong
    CRM hay đơn trong kho

## Tài khoản thử trên máy dev (2026-12-14)

Chỉ có trên máy dev, không dùng trên VPS. Mọi tài khoản đăng nhập được không cần mật khẩu ở
`/devlogin/`; các tài khoản có mật khẩu dưới đây dùng để thử trang `/login/`.

| Email | Tên | Vai trò | Mật khẩu |
| --- | --- | --- | --- |
| nhatnguyen@uway.asia | Nguyễn Nhật | Chủ sở hữu | (dùng `/devlogin/`) |
| le.thu.ha@uway.asia | Lê Thu Hà | Chủ sở hữu | (dùng `/devlogin/`) |
| tran.minh.quan@uway.asia | Trần Minh Quân | Quản trị | (dùng `/devlogin/`) |
| pham.ngoc.anh@uway.asia | Phạm Ngọc Anh | Điều phối viên | (dùng `/devlogin/`) |
| dang.mai.linh@uway.asia | Đặng Mai Linh | Thành viên | `MatKhauMoi#2026x` (đổi qua luồng quên mật khẩu) |
| vo.duc.thang@uway.asia, hoang.gia.bao@uway.asia, bui.thanh.tam@uway.asia | | Thành viên | (dùng `/devlogin/`) |
| nguoi.moi.thu@uway.asia | Người Mới Thử | Thành viên | `MatKhauMoi#2026x` (tạo khi thử đăng ký) |
| nguoi.duoc.moi@uway.asia | Người Mới Thử | Thành viên | `MatKhauMoi#2026x` (tạo khi thử link mời) |
| ngo.quoc.huy@uway.asia | Ngô Quốc Huy | Khách | (dùng `/devlogin/`) |

Ảnh cho `/huong-dan` cần quyền quản trị (xóa chủ đề, mời người) chụp bằng
`GUIDE_USER=nhatnguyen@uway.asia`.

## Còn để lại (2026-12-13)

Việc đã biết là chưa làm hoặc chưa kiểm tra xong, ghi lại để không sót:

- **Nút bớt người khỏi nhóm chat** (`can_remove_subscribers_group`): React chưa có, bớt người làm ở
  `/cai-dat` (Quản lý nhóm). Nút thêm người đã có.
- **Nút tạo tổ, emoji, bot**: React chưa có nút (dùng `/cai-dat`). Nút tạo nhóm đã có, ẩn theo
  quyền tạo nhóm công khai/riêng tư.
- **Chưa xem trên giao diện**: ẩn `@all` trong nhóm hơn 15 người, ẩn tổ
  không được nhắc trong gợi ý, nút "Tham gia" trong Duyệt nhóm. Mới có test
  node, cần dựng nhóm đông người và tài khoản không có quyền để thử.
- **Chưa chụp ảnh mới cho `/huong-dan`** cho các mẹo về quyền vừa thêm
  (ô soạn bị khóa, ổ khóa nhóm riêng tư).
- **Nhóm thử "Thông báo công ty"** trên máy dev (chỉ admin gửi tin): tạo để
  thử, xóa khi không cần.
- **Commit `0f567f23d2`** gộp 3 việc (khóa ô soạn, ổ khóa, nút Tham gia);
  tách ra nếu cần đúng quy tắc mỗi commit một việc.

- **Ảnh `/huong-dan` chưa chụp lại** (2026-12-14): xóa chủ đề, mời người (cần chạy với tài khoản quản
  trị), lịch sử sửa, xem ảnh, tắt tiếng (script lỗi với dữ liệu dev hiện tại), việc cần làm (tin có
  danh sách việc đã trôi khỏi 100 tin mới nhất). Đang dùng ảnh cũ.
- **Hai test backend hỏng sẵn** (có từ trước, không do giao diện mới):
  `RealmLogoTest.test_upload_limited_plan_type`,
  `PermissionTest.test_change_guest_user_role_with_manual_license_plan`.
- **Chủ đề và chi tiết việc mở thay khung giữa** (đã quyết 2026-12-14: mỗi lúc một màn hình), không còn
  khung thứ ba bên phải; mũi tên ← ở đầu khung để quay lại. Ảnh `/huong-dan` của chủ đề và chi tiết việc
  vẫn là ảnh cũ có khung bên phải, cần chụp lại.

Cách dùng: mỗi dòng là một việc, tick `[x]` khi xong và đã kiểm tra
trên giao diện (máy tính và điện thoại). Dòng ghi **[Không đổi]** là
server tự lo, chỉ cần kiểm tra vẫn chạy. Mọi dòng còn lại phải làm lại
trong React với hành vi y như bản cũ.

Mỗi khi xong một dòng, trong cùng việc đó:

1. Tick `[x]` dòng đó trong file này.
2. Cập nhật trang `/huong-dan` (`web/src/huong_dan/content.ts`): thêm
   hoặc sửa mục của tính năng, viết như nói với người không rành máy
   tính (bấm vào đâu, thấy gì, dùng để làm gì), câu ngắn, không dùng từ
   kỹ thuật.
3. Chụp lại ảnh minh họa bằng `tools/nosa/guide-screenshots.cjs` (thêm
   ảnh mới vào script nếu cần) và commit ảnh cùng nội dung.

## 1. Tính năng chat của web Zulip

### Điều hướng

- [x] Hộp thư, hội thoại gần đây — `/register`, `GET /messages`
- [x] Lượt nhắc đến, tin gắn sao — `GET /messages` (is:mentioned, is:starred)
- [x] Bảng tin tổng hợp, xem theo cảm xúc — `GET /messages`
- [x] Danh sách nhóm, tin nhắn riêng, số chưa đọc — `/register` + events
- [x] Thư mục nhóm (channel folders) — `/channel_folders`
- [x] Ghim mục vào sidebar (navigation views) — `/navigation_views`: bỏ qua, web cũ
  không có giao diện cho tính năng này (chỉ có API)
- [x] Danh sách người, chấm online — `POST /users/me/presence`, `/realm/presence`
- [x] Tìm kiếm cơ bản — `GET /messages` (narrow)
- [x] Tìm kiếm có toán tử nâng cao (người gửi, has:link, is:unread…)
- [x] Phím tắt: bộ cơ bản
- [x] Đánh dấu đã đọc cả nhóm/chủ đề — `POST /messages/flags/narrow`
- [x] Tự đánh dấu đã đọc khi xem tin, theo cài đặt "Tự động đánh dấu tin nhắn là đã đọc" — `POST /messages/flags`

### Soạn tin

- [x] Gửi vào nhóm, chủ đề, tin riêng, nhóm riêng — `POST /messages`
- [x] Gợi ý khi gõ @người, @nhóm, #nhóm, :emoji: — `/register`, `/users/me/{id}/topics`
- [x] Lệnh /poll, /todo — `POST /messages`
- [x] Lệnh gạch chéo khác (/me, /ping, /light; /dark chỉ báo là không có giao diện tối)
- [x] Xem trước markdown, nút định dạng (Aa) — `POST /messages/render`
- [x] Đính kèm, dán ảnh, kéo thả file — `POST /user_uploads`
- [x] Giữ chữ gõ dở của từng cuộc trò chuyện khi chuyển qua lại (chỉ trong bộ nhớ, tải lại trang thì mất)
- [ ] Bản nháp, làm sau (đã chốt 2026-12-10 là chưa cần): lưu qua lần tải lại trang, màn
  hình danh sách bản nháp (mở lại, xóa), tự xóa sau 30 ngày, đồng bộ lên server theo cài
  đặt "Đồng bộ bản nháp" — `/drafts`
- [x] Hẹn giờ gửi — `/scheduled_messages`
- [x] Nhắc lại tin, làm cùng thanh thao tác của tin (nút "Nhắc tôi về tin này" nằm trong
  menu đó) — `/reminders`
- [x] Bình chọn, danh sách việc trong tin — `POST /messages` + `/json/submessage` (chưa công khai)
- [x] Gọi video, gọi thoại (Jitsi) — link phía giao diện, `/calls/*`
- [x] Giờ toàn cầu, mẫu câu lưu sẵn — `/saved_snippets`
- [x] GIF: bỏ (đã chốt 2026-12-13 là chưa cần; server cũng chưa có khóa GIPHY/Tenor/KLIPY)
- [x] Trả lời trích dẫn — `GET /messages/{id}`
- [x] Đang gõ… — `POST /typing`, event typing

### Tin nhắn

- [x] Hiển thị (markdown, emoji, công thức, code, link xem trước) — HTML từ `GET /messages`
- [x] Sửa, xóa — `PATCH`/`DELETE /messages/{id}`
- [x] Dời sang chủ đề/nhóm khác, đánh dấu đã giải quyết — `PATCH /messages/{id}`
- [x] Cảm xúc — `/messages/{id}/reactions`
- [x] Gắn sao, đánh dấu chưa đọc, thu gọn — `POST /messages/flags`
- [x] Ai đã xem (✓✓) — `GET /messages/{id}/read_receipts`
- [x] Lịch sử sửa, xem nguồn — `GET /messages/{id}/history`
- [x] Báo cáo tin vi phạm — `POST /messages/{id}/report`
- [x] Tắt tiếng người dùng — `/users/me/muted_users`: ẩn tin, danh bạ, tin riêng như web cũ;
  nút "Tắt tiếng" đặt trong thẻ hồ sơ người dùng (làm cùng mục đó), trước mắt tắt/bỏ ở `/cai-dat`
- [x] Xem ảnh phóng to, video, spoiler, copy code
- [x] Từ khóa cảnh báo: hiển thị — `/users/me/alert_words`
- [x] Thanh thao tác nổi khi rê chuột (cảm xúc, trả lời, sửa, sao, thêm; nút tạo việc làm ở mục 5)

### Chủ đề và nhóm

- [x] Chủ đề dưới nhóm đang mở ở sidebar — `/users/me/{id}/topics`
- [x] Nhãn chủ đề và "N trả lời" trên tin, mở chủ đề ở khung phải (số trả lời đếm trong các tin đã tải, tối đa 100 tin mới nhất)
- [x] Tab "Chủ đề" có lọc Mới nhất / Chưa đọc / Đang theo dõi / Đã giải quyết
- [x] Theo dõi / tắt tiếng chủ đề — `POST /user_topics`
- [x] Tham gia/rời nhóm, duyệt nhóm — `/users/me/subscriptions`, `GET /streams`
- [x] Ghim nhóm, tắt tiếng nhóm — `POST /users/me/subscriptions/properties`
- [x] Màu nhóm, thông báo riêng từng nhóm
- [x] Xóa chủ đề — `POST /streams/{id}/delete_topic`
- [x] Tab "File & link" — `GET /messages` (has:attachment, has:link)

### Thông báo

- [x] Thông báo trình duyệt, âm thanh, số trên tab
- [x] Email, push di động vẫn gửi bình thường [Không đổi] (code gửi email và push không bị sửa ngoài việc đổi tên người gửi thành Uway Chat)

### Khác

- [x] Trạng thái (emoji + lời), ẩn online — `POST /users/me/status`, `PATCH /settings`
- [x] Thẻ hồ sơ người dùng (kể cả trường tùy chỉnh) — `GET /users/{id}`, `/realm/profile_fields`
- [x] Avatar chữ cái cho người chưa có ảnh (vẽ phía giao diện)
- [x] Mời người dùng, link mời — `/invites`, `/invites/multiuse`
- [x] Cỡ chữ, độ rộng, giãn dòng (không làm chế độ tối)
- [x] Khách xem nhóm công khai không cần đăng nhập: bỏ (đã chốt 2026-12-13); `/moi/` vẫn
  bắt đăng nhập như trang chính hiện tại

### Bổ sung sau khi rà help center (2026-12-14)

Rà 259 trang `starlight_help/` và đối chiếu với code React; các tính năng dưới đây web cũ có mà React chưa
có. Trang về app máy tính/điện thoại, thanh toán, nhập dữ liệu, bot, tích hợp, cấu hình tổ chức (đã có ở
`/cai-dat`) không tính.

- [x] Sao chép link tới tin, tới chủ đề, tới nhóm (menu ⋯ của tin, menu chủ đề, menu nhóm ở thanh bên) — link phía giao diện
- [x] Rê chuột vào giờ của tin thì hiện ngày giờ đầy đủ
- [x] Thẻ hồ sơ có nút "Xem tin đã gửi" (tìm `sender:`)
- [x] Xem danh sách thành viên của nhóm chat (bấm "N thành viên" ở đầu khung chat) — `GET /streams/{id}/members`
- [x] Chuyển tiếp tin (trích dẫn tin sang cuộc trò chuyện khác; menu ⋯ → "Chuyển tiếp tin", chọn nhóm/chủ đề hoặc người)
- [x] Phóng to ô soạn tin (nút cạnh nút xem trước; tự thu lại khi gửi). Kéo đổi chiều cao: không làm, ô soạn tự giãn theo nội dung
- [x] Tự đổi mặt cười `:)` thành emoji khi gửi, theo cài đặt "Đổi mặt cười" [Không đổi] (server đổi khi hiển thị tin, theo cài đặt của người gửi; đã thử 2026-12-14)
- [x] Đổi tên chủ đề ngay trong menu chủ đề (mục "Đổi tên hoặc di chuyển chủ đề" mở hộp thoại di chuyển, chọn sẵn cả chủ đề, như web cũ; hiện theo quyền dời tin trong nhóm)
- [x] Đi tới một ngày trong lịch sử tin (bấm vào nhãn ngày: Hôm nay / Hôm qua / Tuần trước hoặc chọn ngày; thanh "Đang xem tin từ …" có nút "Về tin mới nhất"; trong lúc xem ngày cũ, tin mới không tự hiện)
- [x] Màn hình mặc định khi mở app trên máy tính, theo cài đặt "Màn hình mặc định" (Hộp thư / Hội thoại gần
  đây / Bảng tin tổng hợp); điện thoại vẫn mở tab Tin nhắn như thiết kế đã chốt
- [ ] Nơi rơi vào khi bấm tên nhóm, theo cài đặt "Khi bấm vào nhóm" (chủ đề mới nhất, mọi tin của nhóm, danh
  sách chủ đề, chủ đề chưa đọc đầu tiên): React luôn mở mọi tin của nhóm như mockup; xem "Chờ quyết"

### Điện thoại lệch mockup (so ngày 2026-12-14)

So 10 màn của [Uway Chat điện thoại](https://claude.ai/artifact/B7dSRK8t7bkePvnNJRwVB2) với React. Không tính chỗ khác do
dữ liệu (số việc, ngày) hay do quy tắc của Việc (4 mức ưu tiên, cột "Chờ duyệt" của bảng, việc chỉ có hạn vẽ hình thoi).

- [x] Menu "+": thiếu "Giao việc mới" và đường kẻ trước "Mời người vào Uway" (mục "Giao việc mới" đã có, hiện khi đã tải xong bảng việc; thêm đường kẻ)
- [x] Tab Nhóm: thiếu ô "Tìm nhóm" và mục "Nhóm đã ghim" (thêm ô Tìm nhóm; mục "Nhóm đã ghim" đã có, hiện khi có nhóm được ghim)
- [x] Chủ đề mở thành màn riêng: dòng phụ thiếu số người; nút "Đang theo dõi" khi đang theo dõi phải là nền xanh đặc (thêm số người; nút theo dõi vốn đã nền xanh khi đang theo dõi)
- [x] Chat với Trợ lý: nhãn BOT và dòng mô tả ở đầu màn, không có hàng tab; nút "việc của tôi", "giao việc…", "trợ giúp"
  phía trên ô soạn, đổi thành "đồng ý" / "hủy" khi Trợ lý hỏi xác nhận (có cả trên máy tính). "giao việc…" mở hộp
  thoại "Việc mới" vì Trợ lý chỉ nhận lệnh giao việc trong nhóm
- [x] Việc của tôi: thiếu nút chuyển "Việc của tôi | Bảng việc", hàng lọc "Tôi phụ trách / Đang theo dõi / Đã xong", nhóm
  "Hôm nay" và "Tuần này", nút tìm và nút "+" ("Đang theo dõi" và "Đã xong" lấy từ `GET /my-tasks?show=`; "Đã xong" hiện 100 việc xong gần nhất; "Bảng việc" liệt kê bảng của các nhóm)
- [x] Bảng việc (Kanban, Gantt) là màn riêng có nút quay lại như thiết kế; cột bên cạnh ló ra và chấm trang; nút "Việc mới" nổi
- [x] Chi tiết việc: thuộc tính hiện dạng chữ (bấm mới sửa) thay vì ô chọn; tab "Bình luận | Lịch sử" và ô soạn ở đáy (Bình luận là các tin trong chủ đề của việc; ô soạn nằm cuối các tin, cuộn cùng chi tiết; áp dụng cả máy tính)
- [x] Tạo việc: Hủy / Việc mới / Tạo việc ở trên cùng; thuộc tính trong một khung có mũi tên
- Không đổi, chờ duyệt: ô soạn trên điện thoại (mockup chỉ có nút "+", ô nhập, nút gửi; React giữ đủ công cụ, ô chủ đề và nút
  hẹn giờ của web cũ), 4 nút ở đầu khung chat (mockup chỉ có "⋯"), màu dấu # của nhóm

## 2. Phân quyền

Server luôn kiểm tra quyền; giao diện mới ẩn hoặc làm mờ nút người dùng
không có quyền, dựa trên dữ liệu trong `/register`, còn màn hình
cấu hình quyền nằm ở `/cai-dat`.

- [x] Vai trò (Chủ sở hữu, Quản trị, Điều phối viên, Thành viên, Khách): ẩn nút theo vai trò (đổi vai trò ở `/cai-dat`);
  đổi vai trò thì nút đổi theo ngay, không cần tải lại
- [x] Nhóm hệ thống (role:owners … nobody): đọc
- [x] Quyền thành viên và nhắn tin (xem mọi người, thêm người vào nhóm, mời, link mời, nhắc @all, tin riêng): áp ở nút
  (thêm người vào nhóm chưa có nút trong React, sẽ áp khi làm mục 4)
- [x] Quyền tạo mới (emoji, bot, nhóm người dùng, nhóm công khai/riêng tư/web công khai): áp ở nút
  (React chưa có nút tạo nào, các nút này nằm ở `/cai-dat` và đã kiểm quyền ở đó; áp khi làm nút tạo nhóm ở mục 4)
- [x] Quyền tin nhắn và chủ đề (xóa, dời, giải quyết, chính sách chủ đề, tóm tắt): áp ở nút
  (xóa chủ đề chỉ Quản trị như web cũ; ô soạn báo trước khi nhóm bắt buộc có chủ đề hoặc không
  được tạo chủ đề mới; tóm tắt chủ đề bằng AI: React chưa có nút, web cũ chỉ hiện khi server bật AI)
- [x] Giới hạn thời gian sửa/xóa/dời, khóa đổi tên/email/avatar: ẩn nút khi hết hạn (hết hạn sửa thì
  nút Sửa thành Xem nguồn; đổi tên/email/avatar chỉ có ở `/cai-dat`, đã khóa ở đó)
- [x] Quyền từng nhóm chat (gửi tin, tạo chủ đề, tham gia, thêm/bớt người, quản trị, xóa, dời, giải quyết): áp ở nút, khóa ô soạn tin khi không được gửi
  (tạo chủ đề mới khi không có quyền: ô soạn báo trước và tắt nút Gửi, như web cũ)
- [x] Kiểu riêng tư nhóm chat: biểu tượng ổ khóa
- [x] Quyền nhóm người dùng (thêm/bớt, tham gia, rời, quản lý, nhắc tên): nhắc tên áp ở ô gợi ý;
  quản lý tổ nằm ở `/cai-dat`
- [x] Quyền đặc biệt của server (is_staff, can_forge_sender…) [Không đổi]
- [x] Quyền ứng dụng Việc: xem theo quyền xem nhóm nhà; hoàn thành/mở lại chỉ người được giao, người tạo, Điều phối viên trở lên; Cài đặt AI chỉ Chủ sở hữu, Quản trị: ẩn nút tương ứng
  (quyền xem do server lọc; nút Hoàn thành/Mở lại và mục "Cài đặt AI" ẩn theo quyền)

## 3. Cài đặt cá nhân

Dùng trang cài đặt cũ ở `/cai-dat`, chỉnh style cho giống giao diện
React; giao diện React có link mở đúng trang và áp các tùy chọn khi
hiển thị. Viết lại bằng React quyết sau.

Đã làm (2026-12-13): `/cai-dat/` mở cài đặt của web cũ chiếm cả cửa sổ, màu theo
React, đóng (× hoặc Esc) thì về `/moi/`; nút bánh răng ở thanh bên mở menu tới các trang
này. Đã xem từng mục trên máy tính; trên điện thoại vài mục bị tràn ngang (lỗi sẵn có của
web cũ ở khổ hẹp, xem "Còn để lại").

- [x] Hồ sơ (tên, avatar, trường tùy chỉnh, trạng thái, múi giờ), kèm đặt trạng thái nhanh
- [x] Tài khoản và riêng tư (email, mật khẩu, API key, xóa tài khoản, thông báo đang gõ, xác nhận đã xem, hiện online, ai thấy email, xuất dữ liệu)
- [x] Tùy chọn hiển thị (ngôn ngữ, giờ 24h, tương phản cao, độ rộng, cỡ chữ, giãn dòng)
- [x] Tùy chọn điều hướng (màn hình mặc định, Esc, đánh dấu đã đọc khi cuộn, Enter để gửi, đồng bộ bản nháp, đi tới tin vừa gửi)
- [x] Tùy chọn sidebar (ẩn nhóm ít hoạt động, cách đếm chưa đọc, thứ tự chủ đề, thư mục nhóm, kiểu danh sách người)
- [x] Emoji (bộ emoji, đổi mặt cười, hiện tên người thả cảm xúc)
- [x] Thông báo (nhóm, chủ đề theo dõi, tin riêng, nhắc tên, email tổng hợp, tự theo dõi chủ đề, ghi đè từng nhóm, gửi thử push)
- [x] Bot của tôi
- [x] Từ khóa cảnh báo
- [x] File đã tải lên
- [x] Chủ đề đã tắt tiếng / theo dõi
- [x] Người dùng đã tắt tiếng

## 4. Cài đặt tổ chức và quản trị

Dùng trang cài đặt cũ ở `/cai-dat`, chỉnh style như mục 3; link chỉ
hiện cho người có quyền. Viết lại bằng React quyết sau.

Đã xem (2026-12-13) các mục đã tick trên máy tính và điện thoại với tài khoản quản trị: mở
đúng trang ở `/cai-dat/#organization/…`, màu theo React, chữ tiếng Việt (đã dịch nốt các chuỗi
còn sót). Link "Cài đặt tổ chức" và "Người dùng" trong menu bánh răng chỉ hiện cho quản trị viên; "Quản
lý tổ" hiện cho mọi người trừ khách. Trang Nhóm và Tổ (hai cột) cũng đã đổi sang màu React.

- [x] Hồ sơ tổ chức (tên, mô tả, loại, biểu tượng, logo, ngừng hoạt động)
- [x] Cài đặt tổ chức (ngôn ngữ, email tổng hợp, lời chào, sửa/xóa/dời tin, chính sách chủ đề, lưu tin, xác nhận đã xem, xem trước ảnh và link, gọi video, kênh thông báo, kênh báo cáo vi phạm)
- [x] Quyền tổ chức (bắt buộc lời mời, tên miền email, thời gian chờ, khóa đổi tên/email/avatar, `can_*_group`)
- [x] Mặc định cho người dùng mới
- [x] Cách đăng nhập
- [x] Nhóm mặc định
- [x] Thư mục nhóm 
- [x] Emoji tùy chỉnh
- [x] Linkifier
- [x] Code playground
- [x] Trường hồ sơ tùy chỉnh
- [x] Người dùng (danh sách, vai trò, sửa, ngừng/kích hoạt, lời mời, bot tổ chức)
- [x] Xuất dữ liệu
- [x] Quản lý nhóm chat: tạo nhóm, thêm người ngay trong giao diện React; sửa, quyền, lưu trữ ở `/cai-dat`
  (nút + cạnh "Nhóm" và nút thêm người ở đầu khung chat, theo mockup; bớt người ở `/cai-dat`)
- [x] Quản lý nhóm người dùng (tổ)
- [ ] Thanh toán, nhập dữ liệu, tạo tổ chức, tên miền phụ [Không đổi]

## 5. Ứng dụng Việc và Trợ lý

Viết lại toàn bộ `/viec` bằng React (làm sau phần chat), giữ y luồng,
logic và quyền; dùng API `/viec/api` sẵn có. Trợ lý chạy phía server
nên không đổi.

- [x] Tab "Việc" tìm bảng theo nhóm — `GET /boards`
- [x] Tab "Việc": danh sách + lọc (Tất cả / Của tôi / Quá hạn / Đã xong) — `GET /boards/{id}/tasks`
- [x] Kanban kéo thả (và Shift + phím mũi tên như web Việc cũ; điện thoại: mỗi lần một cột, vuốt ngang hoặc bấm tên cột)
- [x] Gantt (tính năng mới): thanh từ ngày bắt đầu tới hạn, màu theo trạng thái, việc chỉ có hạn là hình thoi, vạch hôm nay, xem 2 tuần / tháng (điện thoại: 1 tuần); việc chưa có hạn liệt kê riêng; bấm thanh mở chi tiết. Kéo thả đổi ngày: chưa quyết
- [x] Nút "Giao việc", "Tạo việc từ tin này" — `POST /boards/{id}/tasks`
  ("Giao việc" ở ô soạn tin, "Việc mới" ở tab Việc; "Tạo việc từ tin này" ở thanh thao tác của tin trên máy
  tính, tự quyết 2026-12-13 theo đề xuất: tiêu đề lấy từ nội dung tin, mô tả ghi "Từ tin của …" kèm link,
  tin riêng thì chọn bảng; trên điện thoại chờ quyết nhấn giữ vào tin)
- [x] Mục "Việc của tôi" ở sidebar — `GET /my-tasks`
- [x] Chi tiết việc (sửa tiêu đề, mô tả, ngày, ưu tiên, lặp lại; cả cột và người phụ trách)
  (mô tả đang là ô chữ thường, chưa xem trước markdown như web Việc cũ)
- [x] Tích hoàn thành / mở lại trong tab "Việc" (nút trong chi tiết việc, như web Việc cũ; mockup không vẽ ô tích trên thẻ) — `/tasks/{id}/complete`, `/reopen`, `/assign`
- [x] Người theo dõi, lịch sử, lời nhắc
- [x] Bấm thẻ việc mở trao đổi của việc (chủ đề): tab "Trao đổi" trong chi tiết việc, kèm link "Trao đổi trong chat"
- [x] Tab "Việc" tự cập nhật — `GET /boards/{id}/events` (SSE)
- [x] Cài đặt thông báo việc (menu bánh răng → "Thông báo của Việc")
- [x] Cài đặt AI (chỉ Chủ sở hữu, Quản trị)
- [x] Hiển thị đẹp tin của Trợ lý: thẻ việc, trả lời lệnh, tóm tắt hằng ngày, nhắc hạn
  (thẻ việc có khung như mockup, bấm mở chi tiết việc; nhãn BOT cạnh tên; các tin khác là markdown thường)
- [x] Trợ lý vẫn chạy: giao việc, `việc của tôi`, `xong`, thả ✅, `trợ giúp`, AI có xác nhận, đồng bộ chủ đề, việc lặp lại, nhắc hạn, tóm tắt 08:00, tin tổng hợp [Không đổi]
  (2026-12-13: code `nosa_agent` không đổi so với nhánh gốc; 283 test Python và 17 test giao diện của Trợ lý đều qua)

## 6. Tính năng riêng của fork

- [x] Thương hiệu Uway Chat (logo, tiêu đề trang, link uway.asia)
  (logo tổ chức đã tải lên hiện ở thanh bên, không có thì chữ cái đầu; tiêu đề tab đổi theo tên tổ chức;
  menu bánh răng có "Về Uway Chat" tới uway.asia, "Hướng dẫn sử dụng" và "Đăng xuất")
- [x] Đa ngôn ngữ trong React: tiếng Việt và tiếng Anh, mặc định tiếng Việt; không còn chuỗi viết cứng trong code
  (mọi chuỗi qua `t()` trong `web/src/moi/i18n.ts`; bản tiếng Anh thiếu khóa nào thì `tsc` báo lỗi)
- [x] Chuỗi tiếng Việt đúng thuật ngữ (Nhóm, Tổ, Chủ đề), chuỗi tiếng Anh tương ứng (channel, user group, topic)
- [x] Đổi ngôn ngữ trong cài đặt cá nhân thì React đổi theo ngay (vẽ lại cả app, hộp thoại đang mở sẽ đóng)
- [x] `/cai-dat`, trang đăng nhập và `/viec` theo cùng ngôn ngữ của người dùng
  (`/cai-dat` và đăng nhập do server dịch; tab Việc của React theo ngôn ngữ; trang `/viec` cũ
  chỉ có tiếng Việt, xem "Chờ quyết")
- [x] Ngôn ngữ của tổ chức ưu tiên hơn trình duyệt, đọc từ `/register` (React không đọc ngôn ngữ
  trình duyệt; trang chưa đăng nhập dùng ngôn ngữ tổ chức nhờ `LocaleMiddleware` của fork)
- [x] Form tạo nhóm mới mặc định chỉ có chat chung (hộp "Tạo nhóm mới" của React chọn sẵn `empty_topic_only` khi người dùng được đổi chính sách chủ đề)
- [x] "Việc của tôi" mở từ nút "Việc tôi" ở thanh xanh; sidebar không lặp lại mục này
- [x] Sắp nhóm theo tin mới nhất (đọc `NOSA_SIDEBAR_RECENT_FIRST`, `/moi/` truyền qua trang vì API không có)
- [x] Mục "Tin nhắn riêng" + nút mở danh bạ thay danh sách người ở sidebar (nút hình hai người ở đầu mục)
- [x] Tab "Việc" của nhóm thay khung "Việc của tôi" bên phải (tab "Việc" ở đầu khung chat, chi tiết việc mở ở khung phải)
- [x] Link "Cài đặt AI" trong menu (menu bánh răng, chỉ hiện cho Chủ sở hữu, Quản trị)
- [x] Ô soạn luôn mở trong hội thoại; không thừa khoảng trống cuối danh sách tin
- [x] Nút "+" và "Aa" gom nút ô soạn tin (Ảnh, File hiện sẵn như mockup; nút định dạng mở các nút định dạng,
  "+" mở gọi video, gọi thoại, giờ toàn cầu, mẫu câu; mỗi lần mở một nhóm)
- [x] Revert commit sửa `zerver/lib/avatar.py`; avatar chữ cái do React vẽ (người dùng Jdenticon vẫn hiện
  ảnh hoa văn, xem "Chờ quyết")
- [x] Bộ biến màu, font Be Vietnam Pro dùng chung cho React (chat, `/viec`) và `/cai-dat`
  (`web/styles/uway_theme.css`, dùng cả cho `/huong-dan` và trang đăng nhập)
- [x] PWA: manifest, biểu tượng, cài lên màn hình điện thoại (Chrome báo cài được ở `/moi/`; app cài
  vẫn mở `/` cho tới khi đổi ở mục 7)
- [x] Giao diện điện thoại kiểu app: một cột, thanh tab dưới, vuốt quay lại, bàn phím không che ô soạn
  (5 tab, menu "+", lọc Tin nhắn, chủ đề xổ dưới nhóm, tab Tôi; nút ‹ quay lại; vuốt từ mép trái chỉ khi
  cài lên màn hình, vì trong trình duyệt cử chỉ đó đã là quay lại; `/cai-dat` không còn tràn ngang.
  Chưa có: ô "Tìm nhóm" ở tab Nhóm, thao tác nhấn giữ vào tin (chờ quyết))
- [x] Trang hướng dẫn `/huong-dan`: danh sách tính năng bên trái, hướng dẫn có ảnh bên phải, dùng được trên điện thoại; đủ mục cho mọi tính năng đã làm
  (thêm mục "Dùng trên điện thoại"; ảnh chụp lại 2026-12-14)
- [x] Tên tiếng Việt cho bot hệ thống vẫn đúng [Không đổi] (Thông báo, Chào mừng, Cổng email, Trợ lý)

## 6b. Đăng nhập và tài khoản

Các trang này là template Django, không thuộc web app. Giữ nguyên code
và luồng, chỉ chỉnh CSS cho giống giao diện React; có tiếng Việt và
tiếng Anh. Mọi cách đăng nhập đang hiện trên trang đăng nhập đều phải
chạy đúng và không lộ chữ "Zulip" (kể cả trang trung gian của Google).

- [x] Đăng nhập bằng email và mật khẩu (`EmailAuthBackend`) (đã thử: đúng, sai mật khẩu, giữ link `next=`)
- [ ] Đăng nhập bằng Google (`GoogleAuthBackend`), khả năng cao là cách team đang dùng
  (máy dev chưa cấu hình Google nên chưa thử được; cần thử trên VPS, và xem tên ứng dụng trên màn
  đồng ý của Google trong Google Cloud Console không phải "Zulip")
- [ ] Các cách khác nếu có bật: GitHub, GitLab, Apple, Microsoft (Azure AD), Discord, SAML, OpenID Connect, LDAP, Remote user (SSO qua nginx)
  (nút đã theo style mới; cần xem `AUTHENTICATION_BACKENDS` trên VPS để biết cách nào đang bật rồi thử)
- [x] Đăng nhập ở máy dev (`DevAuthBackend`): vẫn chạy để test
- [x] Đăng ký tài khoản mới, nhận lời mời, xác nhận email, chọn tên khi đăng ký (đã thử cả đăng ký
  thường và link mời)
- [x] Quên mật khẩu, đặt lại mật khẩu (nút "Submit" chưa được dịch, đã sửa)
- [x] Đăng xuất (từ menu React; trên điện thoại ở tab Tôi)
- [x] Đăng nhập trên app di động (luồng cho app) vẫn chạy [Không đổi] (code đăng nhập không đổi so với nhánh gốc)
- [x] Trang tìm tài khoản, tổ chức bị ngừng, link hết hạn
- [x] Sau khi đăng nhập chuyển đúng vào giao diện React (và giữ link `next=` tới tin/chủ đề)
  (link `/moi/#…` quay lại đúng chỗ; đăng nhập không có `next=` vào `/`, tức React sau khi đổi ở mục 7)

## 6c. Bỏ chữ "Zulip" khỏi mọi chỗ người dùng thấy

Thay bằng "Uway Chat" (hoặc bỏ hẳn), cả tiếng Việt và tiếng Anh. Rà
bằng `git grep -i zulip` trên template, chuỗi dịch và file tĩnh; tên
biến, module, API giữ nguyên.

- [x] Giao diện React: chuỗi, tiêu đề tab, logo, favicon (rà 2026-12-14: không còn chuỗi nào)
- [x] `/cai-dat`: chuỗi cài đặt, link "Zulip help", thông tin phiên bản, "Powered by Zulip"
  (bản dịch vi/en không còn chữ Zulip; nút "?" đã ẩn)
- [x] Trang đăng nhập, đăng ký, quên mật khẩu, lỗi 404/500, tổ chức bị ngừng (tiêu đề "… | Uway Chat", chân trang ẩn)
- [x] Email gửi đi: tiêu đề, nội dung, chân email, tên người gửi (chuỗi qua bản dịch; thẻ `<title>` sửa 2026-12-14)
- [x] Thông báo trình duyệt và push di động (rà 2026-12-14: thông báo trình duyệt của React chỉ có tên người gửi, nhóm, chủ đề; lỗi dịch vụ push đã dịch thành "Uway Chat" ở vi và en; nội dung push lấy tên tổ chức và người gửi)
- [x] Tin hệ thống của bot (Notification Bot, Welcome Bot…) (chuỗi qua bản dịch, tên bot tiếng Việt)
- [x] Ẩn mọi link trợ giúp (zulip.com/help, "?", "Trợ giúp" trong menu, link trong lỗi và email)
  (2026-12-14: nút "?" ẩn; link giữa câu ở `/cai-dat`, trang đăng nhập, trang lỗi và email thành chữ thường, theo quyết định "bỏ link, giữ chữ")
- [x] PWA manifest, meta tag, tiêu đề trang khi chia sẻ link
- [x] `/viec` và tin của Trợ lý
- [x] Không làm app máy tính; team dùng web
- [ ] App điện thoại: ngoài phạm vi checklist này. Sau sẽ là dự án riêng: fork app Zulip (mã nguồn mở), đổi tên và biểu tượng, đăng bằng tài khoản Apple/Google của Uway, tự cấu hình thông báo đẩy. Trước đó người dùng điện thoại dùng web/PWA

## 7. Điều kiện thay giao diện cũ

- [ ] Mọi màn hình React khớp mockup đã thống nhất (so ảnh chụp từng màn hình với mockup)
  (2026-12-14: đã so màn chat nhóm có chủ đề mở. Thêm nút "Tin nhắn mới" và dòng "N thành viên · mô tả";
  thanh bên rộng hơn và chữ to hơn mockup là theo yêu cầu đã chốt. Còn số trên tab và 3 nút đầu khung, xem
  "Chờ quyết"; chưa so các hộp thoại và tab Việc)
  (2026-12-14, máy tính: đã thêm số trên tab, 3 nút đầu khung, nút × và nhãn ô của hộp thoại, link "Xem N thành viên",
  thẻ chủ đề ở tab Chủ đề; tab Việc khớp. Khác còn lại: mockup có ô soạn dưới tab Việc và tab Chủ đề.
  Điện thoại: còn lệch, xem "Điện thoại lệch mockup" dưới đây)
- [x] Trang `/cai-dat` chạy đủ, style khớp giao diện React
  (2026-12-14: duyệt cả 23 mục cài đặt, không lỗi JS, không còn chữ hay link Zulip; ô "Khi bấm vào nhóm" đã ẩn theo quyết định)
- [ ] Mọi dòng ở mục 1–6 đã làm, có test, chạy đúng trên máy tính và điện thoại
- [ ] So từng luồng với bản cũ: cùng kết quả, cùng quyền
  (2026-12-14, lần 2: mở thử 18 màn ở cả máy tính và điện thoại, tất cả tải xong, không lỗi JS, không lỗi 5xx.
  Hộp thoại "Tạo nhóm mới" và "Thêm người vào nhóm" khớp mockup; mở hộp thoại thì con trỏ vào ô đầu tiên như mockup)
  (2026-12-14: React gọi đúng API như web cũ; đã chạy thử gửi, gắn sao, thả cảm xúc, sửa, xóa và đối chiếu kết quả trên server, đều đúng. Quyền đã kiểm với 5 vai trò. Chưa chạy hết mọi luồng một lượt)
- [x] Kiểm tra quyền với cả 5 vai trò
  (2026-12-14, máy dev, mỗi vai trò một tài khoản trong bảng ở đầu file: menu bánh răng, nút tạo nhóm, nút
  mời người, nút thêm người vào nhóm, ô soạn, "Xóa chủ đề" trong từng nhóm đều khớp với kiểm quyền của
  server. Chủ sở hữu và Quản trị có thêm Người dùng, Cài đặt tổ chức, Cài đặt AI, Xóa chủ đề; Khách không
  tạo nhóm, không mời, không thêm người; Thành viên bị khóa ô soạn ở "Thông báo công ty")
- [ ] Deploy lên VPS bằng đúng cách cũ, không sửa gì trên server
- [ ] Thử cập nhật Zulip mới nhất một lần, giao diện mới vẫn chạy
- [x] `git grep -i zulip` trên phần hiển thị không còn kết quả nào người dùng thấy được
  (2026-12-14: chuỗi trong template đều qua bản dịch đã đổi tên; chân trang "© Kandra Labs" có trong HTML nhưng bị ẩn; `/devtools/` chỉ có ở máy dev)
- [x] Rà 259 trang help center (`starlight_help/`), bổ sung tính năng nhỏ còn thiếu vào checklist này
  (2026-12-14: thêm mục "Bổ sung sau khi rà help center" ở phần 1)

## 8. Mã hóa dữ liệu khi lưu (GDPR, làm sau)

Hiện trạng (2026-12-16): tin nhắn, thông tin người dùng và file đính kèm lưu dạng rõ trong PostgreSQL và
`/home/zulip/uploads`. Mật khẩu đã băm bằng Argon2, đường truyền đã có TLS. GDPR (Điều 32) không bắt buộc
chuẩn mã hóa cụ thể; cách đơn giản nhất mà vẫn đủ là mã hóa ổ chứa dữ liệu (LUKS2, AES-256-XTS) và mã hóa
file backup. Không sửa code.

Lưu ý: cần downtime 15–60 phút và backup trước (`manage.py backup`). Sau mỗi lần VPS khởi động lại phải SSH
vào gõ passphrase (không để file khóa trên VPS). Cách này chống lộ ổ đĩa, snapshot, backup; không chống nhà
cung cấp VPS khi server đang chạy.

- [ ] Mã hóa dữ liệu Postgres và uploads trên VPS bằng LUKS (chạy bằng root):

  ```bash
  apt install cryptsetup
  # Ưu tiên volume rời của nhà cung cấp (vd DEV=/dev/vdb); không có thì dùng file:
  fallocate -l 50G /encrypted.img && DEV=/encrypted.img   # ≥ 2 lần dữ liệu hiện tại
  cryptsetup luksFormat --type luks2 $DEV                 # passphrase mạnh, cất trong trình quản lý mật khẩu
  cryptsetup open $DEV securedata
  mkfs.ext4 /dev/mapper/securedata
  mkdir /secure && mount /dev/mapper/securedata /secure

  /home/zulip/deployments/current/scripts/stop-server
  systemctl stop postgresql
  rsync -aHAX /var/lib/postgresql/ /secure/postgresql/
  rsync -aHAX /home/zulip/uploads/ /secure/uploads/
  mv /var/lib/postgresql /var/lib/postgresql.old
  mv /home/zulip/uploads /home/zulip/uploads.old
  ln -s /secure/postgresql /var/lib/postgresql
  ln -s /secure/uploads /home/zulip/uploads
  systemctl start postgresql
  /home/zulip/deployments/current/scripts/start-server
  ```

  Chạy ổn thì xóa `*.old` và `systemctl disable postgresql` (chưa mở khóa thì không có dữ liệu).
- [ ] Script `/root/unlock.sh` chạy sau mỗi lần reboot:

  ```bash
  cryptsetup open /encrypted.img securedata && mount /dev/mapper/securedata /secure
  systemctl start postgresql && /home/zulip/deployments/current/scripts/start-server
  ```
- [ ] Mã hóa backup trước khi đưa ra khỏi VPS: `gpg --symmetric --cipher-algo AES256 file.tar.gz`
  (hoặc `WALG_LIBSODIUM_KEY` nếu dùng wal-g, SSE nếu lưu S3)
- [ ] Phần GDPR còn lại: bật chính sách lưu tin (message retention), ghi quy trình xóa và xuất dữ liệu người
  dùng (Zulip có sẵn), chính sách quyền riêng tư, hợp đồng DPA với nhà cung cấp VPS
