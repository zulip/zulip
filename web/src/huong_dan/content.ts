// The user guide at /huong-dan, written for people who are not used
// to computers. Each finished item of docs/nosa/ui-feature-checklist.md
// adds or updates a topic here, with screenshots taken by
// tools/nosa/guide-screenshots.cjs.
//
// Text may use **bold** and `keys`.

import binh_chon from "../../images/huong-dan/binh-chon.webp";
import cai_dat_ai from "../../images/huong-dan/cai-dat-ai.webp";
import cai_dat_to_chuc from "../../images/huong-dan/cai-dat-to-chuc.webp";
import cai_dat from "../../images/huong-dan/cai-dat.webp";
import cam_xuc from "../../images/huong-dan/cam-xuc.webp";
import chi_tiet_viec from "../../images/huong-dan/chi-tiet-viec.webp";
import co_chu from "../../images/huong-dan/co-chu.webp";
import composer from "../../images/huong-dan/composer.webp";
import danh_ba from "../../images/huong-dan/danh-ba.webp";
import danh_dau_da_doc from "../../images/huong-dan/danh-dau-da-doc.webp";
import dien_thoai_nhan_giu from "../../images/huong-dan/dien-thoai-nhan-giu.webp";
import dien_thoai_nhom from "../../images/huong-dan/dien-thoai-nhom.webp";
import dien_thoai_tao_moi from "../../images/huong-dan/dien-thoai-tao-moi.webp";
import dien_thoai_tin_nhan from "../../images/huong-dan/dien-thoai-tin-nhan.webp";
import dien_thoai_toi from "../../images/huong-dan/dien-thoai-toi.webp";
import dinh_dang from "../../images/huong-dan/dinh-dang.webp";
import duyet_nhom from "../../images/huong-dan/duyet-nhom.webp";
import file_va_link from "../../images/huong-dan/file-va-link.webp";
import gantt from "../../images/huong-dan/gantt.webp";
import giao_viec from "../../images/huong-dan/giao-viec.webp";
import gio_toan_cau from "../../images/huong-dan/gio-toan-cau.webp";
import goi_video from "../../images/huong-dan/goi-video.webp";
import goi_y from "../../images/huong-dan/goi-y.webp";
import gui_file from "../../images/huong-dan/gui-file.webp";
import hen_gio from "../../images/huong-dan/hen-gio.webp";
import hien_thi from "../../images/huong-dan/hien-thi.webp";
import hoi_thoai_gan_day from "../../images/huong-dan/hoi-thoai-gan-day.webp";
import hop_thu from "../../images/huong-dan/hop-thu.webp";
import kanban from "../../images/huong-dan/kanban.webp";
import khung_chu_de from "../../images/huong-dan/khung-chu-de.webp";
import lenh from "../../images/huong-dan/lenh.webp";
import lich_su_sua from "../../images/huong-dan/lich-su-sua.webp";
import lich_su_viec from "../../images/huong-dan/lich-su-viec.webp";
import mau_cau from "../../images/huong-dan/mau-cau.webp";
import mau_thong_bao_nhom from "../../images/huong-dan/mau-thong-bao-nhom.webp";
import menu_cai_dat from "../../images/huong-dan/menu-cai-dat.webp";
import moi_nguoi from "../../images/huong-dan/moi-nguoi.webp";
import nhac_lai from "../../images/huong-dan/nhac-lai.webp";
import nhom from "../../images/huong-dan/nhom.webp";
import tab_chu_de from "../../images/huong-dan/tab-chu-de.webp";
import tab_viec from "../../images/huong-dan/tab-viec.webp";
import tao_nhom from "../../images/huong-dan/tao-nhom.webp";
import tao_viec_tu_tin from "../../images/huong-dan/tao-viec-tu-tin.webp";
import tat_tieng from "../../images/huong-dan/tat-tieng.webp";
import the_ho_so from "../../images/huong-dan/the-ho-so.webp";
import them_nguoi from "../../images/huong-dan/them-nguoi.webp";
import thong_bao_viec from "../../images/huong-dan/thong-bao-viec.webp";
import thong_bao from "../../images/huong-dan/thong-bao.webp";
import tim_kiem from "../../images/huong-dan/tim-kiem.webp";
import tin_tro_ly from "../../images/huong-dan/tin-tro-ly.webp";
import tong_quan from "../../images/huong-dan/tong-quan.webp";
import trang_thai_cong_viec from "../../images/huong-dan/trang-thai-cong-viec.webp";
import trang_thai from "../../images/huong-dan/trang-thai.webp";
import trao_doi_viec from "../../images/huong-dan/trao-doi-viec.webp";
import trich_dan from "../../images/huong-dan/trich-dan.webp";
import viec_can_lam from "../../images/huong-dan/viec-can-lam.webp";
import viec_cua_toi from "../../images/huong-dan/viec-cua-toi.webp";
import xem_anh from "../../images/huong-dan/xem-anh.webp";
import xoa_chu_de from "../../images/huong-dan/xoa-chu-de.webp";
import type {IconName} from "../moi/Icon.tsx";

export type Block =
    | {type: "text"; text: string}
    | {type: "steps"; items: string[]}
    | {type: "list"; items: string[]}
    | {type: "image"; src: string; alt: string}
    | {type: "tip"; text: string}
    | {type: "table"; head: [string, string]; rows: [string, string][]};

export type Topic = {
    id: string;
    title: string;
    icon: IconName;
    // One line shown under the title.
    summary: string;
    blocks: Block[];
};

export type Group = {title: string; topics: Topic[]};

export const groups: Group[] = [
    {
        title: "Bắt đầu",
        topics: [
            {
                id: "gioi-thieu",
                title: "Làm quen với màn hình",
                icon: "home",
                summary: "Màn hình Uway Chat gồm những phần nào.",
                blocks: [
                    {type: "image", src: tong_quan, alt: "Màn hình chính của Uway Chat"},
                    {
                        type: "text",
                        text: "Màn hình chia làm hai phần. **Bên trái** là thanh bên, nơi bạn chọn xem gì. **Bên phải** là nội dung bạn đang xem.",
                    },
                    {
                        type: "list",
                        items: [
                            "Trên cùng thanh bên là **tên công ty** và số người đang hoạt động.",
                            "Ô **Tìm kiếm** để tìm lại tin nhắn cũ.",
                            "Thanh màu xanh ngoài cùng bên trái: trên cùng là **logo công ty**, rồi **Hộp thư** (kèm số tin chưa đọc), **Chat** (mở Bảng tin tổng hợp: mọi tin nhắn từ mọi nhóm), **Việc tôi** (kèm số việc quá hạn hoặc đến hạn hôm nay), **Bảng việc** và **Trợ lý**. Biểu tượng **Ảnh** ở phía dưới mở mọi ảnh đã gửi, lọc được theo người gửi, nhóm và ngày. Biểu tượng **Công cụ** ngay dưới mở Lượt nhắc đến, Tin nhắn gắn sao và các mục khác.",
                            "Mục **Nhóm**: các nhóm chat bạn đang tham gia.",
                            "Mục **Tin nhắn riêng**: các cuộc nhắn tin với từng người.",
                            "Dưới cùng thanh màu xanh là **ảnh của bạn**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Số màu đỏ cho biết có bao nhiêu tin bạn chưa đọc.",
                    },
                ],
            },
            {
                id: "dien-thoai",
                title: "Dùng trên điện thoại",
                icon: "phone",
                summary: "Mở Uway Chat trên điện thoại và cài lên màn hình chính.",
                blocks: [
                    {
                        type: "text",
                        text: "Trên điện thoại, mở trang Uway Chat bằng trình duyệt (Safari hoặc Chrome) và đăng nhập như trên máy tính. Màn hình hiện từng trang một, với **5 nút ở dưới cùng**:",
                    },
                    {
                        type: "list",
                        items: [
                            "**Tin nhắn**: mọi nhóm và tin nhắn riêng, mới nhất ở trên. Bấm **Chưa đọc**, **@ Nhắc** hoặc **Gắn sao** để lọc.",
                            "**Nhóm**: các nhóm bạn tham gia. Gõ vào ô **Tìm nhóm** để tìm nhanh. Bấm vào một nhóm để xem các chủ đề bên dưới, bấm chủ đề để mở.",
                            "**Danh bạ**: mọi người trong công ty. Bấm vào một người để nhắn riêng.",
                            "**Việc**: các việc được giao cho bạn.",
                            "**Tôi**: đặt trạng thái, mở cài đặt, đăng xuất.",
                        ],
                    },
                    {
                        type: "image",
                        src: dien_thoai_tin_nhan,
                        alt: "Trang Tin nhắn trên điện thoại",
                    },
                    {type: "image", src: dien_thoai_nhom, alt: "Trang Nhóm, chủ đề hiện dưới nhóm"},
                    {
                        type: "text",
                        text: "Bấm nút **+** màu xanh ở góc trên để nhắn tin mới, tạo nhóm, giao việc hoặc mời người vào Uway. Bạn chỉ thấy những mục mình được phép làm.",
                    },
                    {type: "image", src: dien_thoai_tao_moi, alt: "Menu của nút +"},
                    {type: "image", src: dien_thoai_toi, alt: "Trang Tôi"},
                    {
                        type: "text",
                        text: "**Nhấn giữ vào một tin** để làm việc với tin đó: thả cảm xúc ở hàng emoji trên cùng (bấm **+** để chọn emoji khác), trích dẫn, tạo việc từ tin, sửa, di chuyển, xóa, gắn sao, nhắc, chép link, chuyển tiếp… Bạn chỉ thấy những mục mình được phép làm. Chạm ra ngoài bảng để đóng.",
                    },
                    {
                        type: "image",
                        src: dien_thoai_nhan_giu,
                        alt: "Bảng thao tác khi nhấn giữ vào một tin",
                    },
                    {
                        type: "tip",
                        text: "Trong một cuộc trò chuyện, bấm **mũi tên ‹** ở góc trên bên trái để quay lại.",
                    },
                    {
                        type: "text",
                        text: "Để mở Uway Chat nhanh như một ứng dụng, hãy cài nó lên màn hình chính:",
                    },
                    {
                        type: "steps",
                        items: [
                            "**iPhone (Safari)**: bấm nút **Chia sẻ** ở dưới màn hình, chọn **Thêm vào MH chính**, rồi bấm **Thêm**.",
                            "**Android (Chrome)**: bấm **⋮** ở góc trên, chọn **Cài đặt ứng dụng** (hoặc **Thêm vào màn hình chính**).",
                            "Từ nay bấm biểu tượng Uway Chat trên màn hình chính để mở. Khi mở theo cách này, bạn có thể **vuốt từ mép trái sang** để quay lại.",
                        ],
                    },
                ],
            },
        ],
    },
    {
        title: "Đọc tin nhắn",
        topics: [
            {
                id: "hop-thu",
                title: "Hộp thư",
                icon: "home",
                summary: "Xem tất cả tin chưa đọc ở một chỗ.",
                blocks: [
                    {type: "image", src: hop_thu, alt: "Hộp thư với các cuộc trò chuyện chưa đọc"},
                    {
                        type: "text",
                        text: "**Hộp thư** gom mọi cuộc trò chuyện còn tin chưa đọc. Đây là chỗ nên mở đầu tiên mỗi ngày.",
                    },
                    {
                        type: "steps",
                        items: [
                            "Bấm **Hộp thư** ở thanh bên.",
                            "Bấm vào một dòng để mở cuộc trò chuyện đó và đọc.",
                            "Khi bạn đã xem tới tin mới nhất, cuộc trò chuyện tự được đánh dấu đã đọc và biến khỏi Hộp thư.",
                        ],
                    },
                    {type: "tip", text: "Hộp thư trống nghĩa là bạn đã đọc hết."},
                ],
            },
            {
                id: "hoi-thoai-gan-day",
                title: "Hội thoại gần đây",
                icon: "chat",
                summary: "Các cuộc trò chuyện mới có tin, kể cả đã đọc.",
                blocks: [
                    {
                        type: "image",
                        src: hoi_thoai_gan_day,
                        alt: "Danh sách hội thoại gần đây",
                    },
                    {
                        type: "text",
                        text: "**Hội thoại gần đây** liệt kê các cuộc trò chuyện có tin mới nhất ở trên cùng, dù bạn đã đọc hay chưa. Dùng khi muốn quay lại một cuộc trò chuyện vừa nói. Mở bằng phím `t`.",
                    },
                    {
                        type: "text",
                        text: "Mỗi dòng cho biết tên nhóm hoặc người, chủ đề, ai nhắn gần nhất và lúc nào.",
                    },
                ],
            },
            {
                id: "che-do-xem",
                title: "Nhắc đến, gắn sao và các chế độ xem khác",
                icon: "at",
                summary: "Xem nhanh tin nhắc tên bạn, tin đã gắn sao…",
                blocks: [
                    {
                        type: "text",
                        text: "Bấm biểu tượng **Công cụ** trên thanh màu xanh bên trái để mở:",
                    },
                    {
                        type: "list",
                        items: [
                            "**Lượt nhắc đến**: các tin có gọi tên bạn (@tên bạn).",
                            "**Cảm xúc**: các tin của bạn được người khác thả cảm xúc.",
                            "**Tin nhắn gắn sao**: những tin bạn đã đánh dấu sao để xem lại sau.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Nên xem **Lượt nhắc đến** thường xuyên để không bỏ sót việc người khác nhờ bạn.",
                    },
                ],
            },
            {
                id: "nhom-va-tin-rieng",
                title: "Nhóm, chủ đề và tin nhắn riêng",
                icon: "chat",
                summary: "Cách tìm đúng chỗ để đọc và nhắn tin.",
                blocks: [
                    {type: "image", src: nhom, alt: "Thanh bên với nhóm và chủ đề"},
                    {
                        type: "text",
                        text: "Mỗi **nhóm** là một nơi trao đổi chung, ví dụ #Kinh doanh. Trong nhóm, tin nhắn được chia theo **chủ đề** để mỗi việc nói riêng một chỗ, không lẫn vào nhau.",
                    },
                    {
                        type: "steps",
                        items: [
                            "Bấm tên nhóm ở thanh bên để xem mọi tin của nhóm.",
                            "Ba chủ đề mới nhất của nhóm hiện ngay bên dưới (chủ đề bạn đã tắt tiếng được ẩn đi). Bấm một chủ đề để mở nó thay cho tin của cả nhóm: bạn đọc và trả lời ngay tại đó. Bấm mũi tên **←** ở đầu khung để quay lại nhóm.",
                            "Dưới tin đầu của mỗi chủ đề có nút **N trả lời**. Bấm vào đó cũng mở chủ đề đó.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Mục **Tin nhắn riêng** là các cuộc nhắn tin với một người hoặc một nhóm nhỏ người. Chỉ những người trong cuộc mới đọc được.",
                    },
                    {
                        type: "text",
                        text: "Muốn nhắn riêng cho ai, bấm nút xanh **Tin nhắn mới** ở đầu thanh bên trái, rồi bấm vào tên người đó.",
                    },
                    {
                        type: "tip",
                        text: "Bấm chữ **N thành viên** dưới tên nhóm (ở đầu khung chat) để xem ai đang trong nhóm. Bấm vào một người để xem hồ sơ, và bấm **Xem tin đã gửi** để xem mọi tin người đó đã gửi.",
                    },
                    {
                        type: "tip",
                        text: "Muốn gửi ai đó đường dẫn tới một tin, một chủ đề hay một nhóm: bấm dấu **⋯** của tin (hoặc của chủ đề, của nhóm ở thanh bên), chọn **Sao chép link**, rồi dán vào tin nhắn. Rê chuột vào giờ của tin để xem ngày giờ đầy đủ.",
                    },
                    {
                        type: "tip",
                        text: "Muốn gửi một tin sang nhóm hoặc người khác: bấm dấu **⋯** của tin, chọn **Chuyển tiếp**, chọn nơi gửi rồi bấm **Chuyển tiếp**. Tin hiện sẵn trong ô soạn ở nơi đó để bạn viết thêm trước khi gửi.",
                    },
                    {
                        type: "tip",
                        text: "Viết tin dài thì bấm nút **hai mũi tên chéo** trên ô soạn để phóng to ô soạn. Bấm lần nữa để thu nhỏ; gửi tin xong ô soạn tự thu lại.",
                    },
                    {
                        type: "tip",
                        text: "Muốn đổi tên một chủ đề: bấm dấu **⋮** cạnh tên chủ đề ở thanh bên, chọn **Đổi tên hoặc di chuyển chủ đề**, sửa tên rồi bấm **Xác nhận**. Mọi tin trong chủ đề sẽ sang tên mới.",
                    },
                    {
                        type: "tip",
                        text: "Muốn xem lại tin của một ngày cũ: bấm vào nhãn ngày (như **Hôm qua**) giữa các tin, chọn **Tuần trước** hoặc chọn một ngày, rồi bấm **Đi tới**. Xem xong, bấm **Về tin mới nhất** ở thanh trên cùng.",
                    },
                    {
                        type: "tip",
                        text: "Biểu tượng ổ khóa cạnh tên nhóm (ở thanh bên, hội thoại gần đây và khung chủ đề) nghĩa là nhóm riêng tư, chỉ thành viên mới thấy.",
                    },
                    {
                        type: "tip",
                        text: "Nhóm có tin nhắn mới nhất luôn nằm trên cùng, nên nhóm đang bàn sôi nổi dễ thấy ngay. Nhóm bạn ghim lên đầu thì nằm riêng ở mục **Nhóm đã ghim**.",
                    },
                ],
            },
            {
                id: "tab-chu-de",
                title: "Xem tất cả chủ đề của nhóm",
                icon: "chat",
                summary: "Danh sách mọi chủ đề, lọc theo chưa đọc, đang theo dõi, đã giải quyết.",
                blocks: [
                    {
                        type: "text",
                        text: "Thanh bên chỉ hiện ba chủ đề mới nhất. Muốn xem hết, bấm **Xem … chủ đề** dưới tên nhóm, hoặc bấm tab **Chủ đề** ở đầu khung chat.",
                    },
                    {type: "image", src: tab_chu_de, alt: "Tab Chủ đề của một nhóm"},
                    {
                        type: "list",
                        items: [
                            "**Mới nhất**: mọi chủ đề, chủ đề có tin mới nhất nằm trên cùng.",
                            "**Chưa đọc**: chỉ những chủ đề còn tin chưa đọc. Số màu đỏ bên phải là số tin chưa đọc.",
                            "**Đang theo dõi**: những chủ đề bạn đã chọn theo dõi.",
                            "**Đã giải quyết**: những chủ đề đã được đánh dấu xong (có dấu ✔ đầu tên).",
                        ],
                    },
                    {
                        type: "text",
                        text: "Bấm một dòng để mở chủ đề đó. Bấm mũi tên **←** để quay lại nhóm.",
                    },
                    {type: "image", src: khung_chu_de, alt: "Một chủ đề đang mở"},
                ],
            },
            {
                id: "tab-viec",
                title: "Xem việc của nhóm",
                icon: "list",
                summary: "Xem các việc đã giao trong nhóm, ai làm và khi nào phải xong.",
                blocks: [
                    {type: "image", src: tab_viec, alt: "Tab Việc của một nhóm"},
                    {
                        type: "steps",
                        items: [
                            "Mở nhóm cần xem.",
                            "Bấm tab **Việc** ở đầu khung chat.",
                            "Bấm **Của tôi** để xem việc giao cho bạn, **Quá hạn** để xem việc đã trễ hạn, **Đã xong** để xem việc đã làm xong.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Mỗi việc có số thứ tự, người làm và hạn. Hạn hiện chữ đỏ là việc đã trễ.",
                    },
                ],
            },
            {
                id: "kanban",
                title: "Xem việc dạng bảng cột (Kanban)",
                icon: "list",
                summary: "Thấy ngay việc nào cần làm, việc nào đang làm, việc nào xong.",
                blocks: [
                    {type: "image", src: kanban, alt: "Bảng Kanban của một nhóm"},
                    {
                        type: "steps",
                        items: [
                            "Mở tab **Việc** của nhóm.",
                            "Bấm **Kanban** ở góc phải.",
                            "Kéo một việc sang cột khác để đổi trạng thái, hoặc kéo lên xuống để đổi thứ tự.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Trên điện thoại, bảng việc mở thành màn riêng: bấm biểu tượng cột ở góc phải. Mỗi lần hiện một cột, mép cột kế bên ló ra ở cạnh phải và các chấm ở dưới cho biết bạn đang ở cột nào. Vuốt ngang hoặc bấm tên cột ở trên để xem cột khác. Nút **Việc mới** nổi ở góc dưới.",
                    },
                    {
                        type: "tip",
                        text: "Không dùng chuột: bấm phím Tab tới việc cần chuyển, giữ Shift và bấm phím mũi tên.",
                    },
                ],
            },
            {
                id: "gantt",
                title: "Xem việc theo lịch (Gantt)",
                icon: "calendar",
                summary: "Xem việc trải theo ngày: bắt đầu khi nào, hạn khi nào.",
                blocks: [
                    {type: "image", src: gantt, alt: "Việc của nhóm theo lịch"},
                    {
                        type: "steps",
                        items: [
                            "Mở tab **Việc** của nhóm.",
                            "Bấm **Gantt** ở góc phải.",
                            "Bấm **‹** hoặc **›** để xem tuần trước, tuần sau. Bấm **Hôm nay** để quay về. Bấm **2 tuần** hoặc **Tháng** để xem ngắn hay dài.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Mỗi việc là một thanh từ ngày bắt đầu tới hạn. Việc chỉ có hạn hiện thành hình thoi. Màu vàng là cần làm, xanh dương là đang làm, xanh lá là xong, đỏ là quá hạn. Vạch đỏ dọc là lúc này.",
                    },
                    {
                        type: "tip",
                        text: "Việc chưa có hạn không hiện trên lịch. Bấm dòng **… việc chưa có hạn · Xem** ở dưới để xem chúng. Trên điện thoại lịch hiện từng tuần; bấm biểu tượng thanh ngang ở góc phải để mở.",
                    },
                ],
            },
            {
                id: "giao-viec",
                title: "Giao việc mới",
                icon: "check",
                summary: "Tạo một việc trong nhóm và giao cho người làm.",
                blocks: [
                    {type: "image", src: giao_viec, alt: "Hộp tạo việc mới"},
                    {
                        type: "steps",
                        items: [
                            "Trong nhóm, bấm **Giao việc** ở góc phải ô soạn tin. Hoặc mở tab **Việc** rồi bấm **Việc mới**.",
                            "Gõ việc cần làm, chọn người phụ trách và mức ưu tiên.",
                            "Chọn ngày bắt đầu và hạn nếu có, rồi bấm **Tạo việc**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Trợ lý sẽ đăng việc vào một chủ đề mới trong nhóm để mọi người trao đổi. Nút chỉ hiện ở nhóm có bảng việc.",
                    },
                ],
            },
            {
                id: "tao-viec-tu-tin",
                title: "Tạo việc từ một tin nhắn",
                icon: "check",
                summary: "Biến một tin nhắn thành việc, không phải gõ lại.",
                blocks: [
                    {type: "image", src: tao_viec_tu_tin, alt: "Hộp tạo việc từ tin nhắn"},
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột lên tin nhắn. Thanh nút nhỏ hiện ở góc tin.",
                            "Bấm nút có dấu ✓ (**Tạo việc từ tin này**).",
                            "Tên việc được điền sẵn từ nội dung tin. Sửa lại cho gọn nếu cần, chọn người phụ trách, hạn, rồi bấm **Tạo việc**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Tin trong nhóm thì việc vào bảng việc của nhóm đó. Tin nhắn riêng thì bạn chọn bảng việc ở ô **Bảng việc**.",
                    },
                    {
                        type: "tip",
                        text: 'Phần mô tả của việc tự ghi "Từ tin của …" kèm link về tin nhắn gốc.',
                    },
                ],
            },
            {
                id: "chi-tiet-viec",
                title: "Xem và sửa một việc",
                icon: "edit",
                summary: "Đổi tiêu đề, người làm, hạn, ưu tiên, lặp lại và mô tả.",
                blocks: [
                    {type: "image", src: chi_tiet_viec, alt: "Chi tiết một việc"},
                    {
                        type: "steps",
                        items: [
                            "Bấm vào một việc. Chi tiết việc mở ở khung bên phải (trên điện thoại mở thành màn riêng).",
                            "Các ô hiện dạng chữ. Bấm vào chữ cần đổi, rồi chọn hoặc gõ giá trị mới. Thay đổi được lưu ngay.",
                            "Bấm **Trao đổi trong chat** để mở chủ đề của việc này trong nhóm.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Nếu người khác vừa sửa cùng việc, bạn sẽ thấy thông báo và bản mới nhất. Hãy sửa lại nếu cần.",
                    },
                    {
                        type: "tip",
                        text: "Không cần tải lại trang: khi người khác hoặc Trợ lý đổi việc, danh sách và chi tiết tự cập nhật.",
                    },
                ],
            },
            {
                id: "hoan-thanh-viec",
                title: "Hoàn thành hoặc mở lại việc",
                icon: "check",
                summary: "Đánh dấu một việc là xong, hoặc mở lại việc đã xong.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Bấm vào việc để mở chi tiết.",
                            "Bấm nút xanh **Hoàn thành**. Việc chuyển sang cột Xong và hiện chữ **Xong**.",
                            "Muốn làm tiếp việc đã xong, bấm **Mở lại**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Chỉ người phụ trách, người giao việc và Điều phối viên trở lên mới thấy hai nút này.",
                    },
                    {
                        type: "tip",
                        text: "Việc có lặp lại: bấm Hoàn thành thì Trợ lý tự tạo lần kế tiếp.",
                    },
                ],
            },
            {
                id: "theo-doi-viec",
                title: "Theo dõi việc, xem lời nhắc và lịch sử",
                icon: "eye",
                summary: "Nhận tin khi việc thay đổi, xem khi nào Trợ lý nhắc, ai đã đổi gì.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Trong chi tiết việc, bấm vào dòng **Theo dõi**, rồi bấm **Theo dõi** để nhận tin khi việc thay đổi. Bấm **Bỏ theo dõi** để thôi.",
                            "Bấm vào dòng **Theo dõi**, rồi chọn **Thêm người…** để cho người khác cùng theo dõi. Bấm dấu × cạnh tên để bỏ một người, bấm **Xong** khi đã đổi xong.",
                            "Dòng **Nhắc** cho biết khi nào Trợ lý đã nhắc hoặc sẽ nhắc người phụ trách: ngày bắt đầu, sắp đến hạn, quá hạn.",
                            "Kéo xuống dưới phần mô tả, bấm tab **Lịch sử** để xem ai đã làm gì với việc, lúc nào.",
                        ],
                    },
                    {type: "image", src: lich_su_viec, alt: "Lịch sử của một việc"},
                    {
                        type: "tip",
                        text: "Người phụ trách luôn được báo, không cần theo dõi.",
                    },
                ],
            },
            {
                id: "trao-doi-viec",
                title: "Trao đổi về một việc",
                icon: "chat",
                summary: "Nhắn tin về việc ngay trong khung chi tiết.",
                blocks: [
                    {type: "image", src: trao_doi_viec, alt: "Tab Bình luận trong chi tiết việc"},
                    {
                        type: "steps",
                        items: [
                            "Mở chi tiết việc và kéo xuống dưới phần mô tả. Tab **Bình luận** mở sẵn.",
                            "Bạn thấy các tin trong chủ đề của việc. Gõ tin ở ô cuối khung rồi bấm **Gửi**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Tin gửi ở đây cũng hiện trong chủ đề của việc ở nhóm, nên ai cũng đọc được.",
                    },
                ],
            },
            {
                id: "tin-tro-ly",
                title: "Tin của Trợ lý",
                icon: "chat",
                summary: "Thẻ việc Trợ lý đăng khi có việc mới.",
                blocks: [
                    {type: "image", src: tin_tro_ly, alt: "Tin của Trợ lý với thẻ việc"},
                    {
                        type: "text",
                        text: "Tin của Trợ lý có chữ **BOT** cạnh tên. Khi có việc mới, Trợ lý đăng một thẻ việc có khung: tên việc, người phụ trách, người giao, hạn và ưu tiên.",
                    },
                    {
                        type: "steps",
                        items: [
                            "Bấm vào thẻ việc để mở chi tiết việc.",
                            "Thả ✅ vào tin, hoặc gõ `xong` trong chủ đề, để báo việc đã xong.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Khi nhắn riêng với Trợ lý, phía trên ô soạn có sẵn các nút **việc của tôi**, **giao việc…** và **trợ giúp**: bấm là xong, không cần gõ. Khi Trợ lý hỏi bạn xác nhận, các nút đổi thành **đồng ý** và **hủy**.",
                    },
                ],
            },
            {
                id: "thong-bao-viec",
                title: "Chọn thông báo của Việc",
                icon: "bell",
                summary: "Chọn Trợ lý báo cho bạn những việc nào.",
                blocks: [
                    {type: "image", src: thong_bao_viec, alt: "Hộp chọn thông báo của Việc"},
                    {
                        type: "steps",
                        items: [
                            "Bấm hình bánh răng ở góc dưới thanh bên trái, chọn **Thông báo của Việc**.",
                            "Chọn một trong ba cách. Lựa chọn được lưu ngay.",
                        ],
                    },
                    {
                        type: "list",
                        items: [
                            "**Việc tôi phụ trách hoặc theo dõi**: báo khi đổi hạn, đổi cột, đổi người phụ trách, có bình luận mới.",
                            "**Chỉ việc tôi phụ trách**: bỏ qua các việc bạn chỉ theo dõi.",
                            "**Tắt**: chỉ nhận tin khi được giao việc, không nhận nhắc hạn.",
                        ],
                    },
                ],
            },
            {
                id: "cai-dat-ai",
                title: "Cài đặt AI (quản trị viên)",
                icon: "settings",
                summary: "Bật, tắt và chọn nhà cung cấp AI cho cả công ty.",
                blocks: [
                    {type: "image", src: cai_dat_ai, alt: "Trang Cài đặt AI"},
                    {
                        type: "steps",
                        items: [
                            "Bấm hình bánh răng ở góc dưới thanh bên trái, chọn **Mở rộng**, rồi chọn **Cài đặt AI** ở cột bên trái. Mọi người xem được AI đang bật hay tắt; chỉ chủ sở hữu và quản trị viên sửa được.",
                            "Chọn **Tắt**, **Nội bộ** hoặc **Cloud**.",
                            "Với Nội bộ hoặc Cloud: điền Base URL, tên model và API key mà nhà cung cấp đưa cho bạn.",
                            "Bấm **Kiểm tra kết nối** để thử, rồi bấm **Lưu**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Khi AI tắt hoặc bị lỗi, Trợ lý và Việc vẫn chạy bình thường.",
                    },
                ],
            },
            {
                id: "trang-thai-cong-viec",
                title: "Trạng thái công việc (điều phối viên)",
                icon: "list",
                summary: "Thêm, đổi tên, đổi màu và sắp xếp các cột của mọi bảng việc.",
                blocks: [
                    {
                        type: "image",
                        src: trang_thai_cong_viec,
                        alt: "Trang Trạng thái công việc",
                    },
                    {
                        type: "steps",
                        items: [
                            "Bấm hình bánh răng ở góc dưới thanh bên trái, chọn **Mở rộng**, rồi chọn **Trạng thái công việc**. Mọi người xem được; chỉ quản trị viên và điều phối viên sửa được.",
                            "Để thêm: gõ tên ở **Thêm trạng thái**, chọn vị trí và màu, rồi bấm **Thêm trạng thái**.",
                            "Bấm **Đổi tên**, các nút mũi tên hoặc một ô màu để sửa một trạng thái.",
                            "Bấm **Xóa** và chọn trạng thái sẽ nhận các việc đang ở đó, rồi bấm **Xóa trạng thái**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Bốn trạng thái gốc (Cần làm, Đang làm, Chờ duyệt, Xong) không đổi được. Việc mới luôn vào Cần làm.",
                    },
                ],
            },
            {
                id: "viec-cua-toi",
                title: "Việc của tôi",
                icon: "check",
                summary:
                    "Việc giao cho bạn, việc bạn theo dõi và các bảng việc, ở tất cả các nhóm.",
                blocks: [
                    {type: "image", src: viec_cua_toi, alt: "Danh sách Việc của tôi"},
                    {
                        type: "steps",
                        items: [
                            "Bấm **Việc tôi** ở thanh xanh bên trái (trên điện thoại: tab **Việc** ở dưới cùng).",
                            "Bấm **Tôi phụ trách** để xem việc giao cho bạn, **Đang theo dõi** để xem việc bạn theo dõi, **Đã xong** để xem việc bạn vừa làm xong.",
                            "Việc đang làm được xếp theo hạn: Quá hạn, Hôm nay, Tuần này, Sau này và Không có hạn.",
                            "Bấm kính lúp để tìm việc theo tên hoặc số. Bấm dấu **+** để giao việc mới.",
                            "Bấm **Bảng việc** để xem danh sách bảng việc của các nhóm. Bấm một bảng để mở nó, bấm mũi tên quay lại để về.",
                            "Bấm một việc để xem chi tiết.",
                        ],
                    },
                ],
            },
            {
                id: "file-va-link",
                title: "Tìm file và link của nhóm",
                icon: "clip",
                summary: "Xem lại mọi file và đường link đã gửi trong một nhóm.",
                blocks: [
                    {type: "image", src: file_va_link, alt: "Tab File & link của một nhóm"},
                    {
                        type: "steps",
                        items: [
                            "Mở nhóm cần tìm.",
                            "Bấm tab **File & link** ở đầu khung chat.",
                            "Bấm **File** hoặc **Link** để chỉ xem một loại. Bấm tên để mở, bấm **Xem tin** để quay về tin đã gửi nó.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Danh sách chỉ lấy từ các tin mới nhất của nhóm, tin mới hiện trước.",
                    },
                ],
            },
            {
                id: "theo-doi-chu-de",
                title: "Theo dõi hoặc tắt tiếng một chủ đề",
                icon: "bell",
                summary: "Chọn chủ đề nào bạn muốn được báo, chủ đề nào muốn im.",
                blocks: [
                    {
                        type: "list",
                        items: [
                            "**Theo dõi**: bạn luôn được báo khi chủ đề có tin mới, kể cả khi bạn đã tắt tiếng cả nhóm. Chủ đề đang theo dõi có hình **cái chuông** ở thanh bên.",
                            "**Tắt tiếng**: không báo, số chưa đọc không tính vào Hộp thư, và chủ đề ẩn khỏi thanh bên.",
                        ],
                    },
                    {
                        type: "steps",
                        items: [
                            "Mở chủ đề ở khung bên phải rồi bấm nút **Theo dõi chủ đề**. Khi đang theo dõi, nút đổi thành **Đang theo dõi**; bấm lần nữa để thôi.",
                            "Hoặc đưa chuột vào chủ đề ở thanh bên, bấm **⋯** rồi chọn **Theo dõi chủ đề**, **Bỏ theo dõi chủ đề**, **Tắt tiếng chủ đề** hay **Bật lại tiếng chủ đề**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Chủ đề đã tắt tiếng vẫn xem được trong tab **Chủ đề** của nhóm. Danh sách đầy đủ ở Cài đặt cá nhân, mục **Chủ đề đã tắt tiếng**.",
                    },
                ],
            },
            {
                id: "tao-nhom",
                title: "Tạo nhóm mới",
                icon: "plus",
                summary: "Mở một nhóm mới cho dự án hay phòng ban, và chọn người vào luôn.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Bấm dấu **+** cạnh chữ **Nhóm** ở thanh bên trái.",
                            "Gõ **Tên nhóm**. Muốn thì ghi thêm **Mô tả** để mọi người biết nhóm dùng làm gì.",
                            "Chọn **Công khai** (ai trong công ty cũng tìm thấy và tự vào được) hoặc **Riêng tư** (chỉ thành viên mới thấy).",
                            "Ở ô **Thành viên**, gõ tên người, tên tổ hoặc tên một nhóm khác rồi bấm vào gợi ý để thêm. Chọn một tổ hay một nhóm là thêm tất cả người trong đó.",
                            "Bấm **Tạo nhóm**. Nhóm mới mở ra ngay.",
                        ],
                    },
                    {type: "image", src: tao_nhom, alt: "Hộp thoại Tạo nhóm mới"},
                    {
                        type: "tip",
                        text: "Nhóm mới chỉ có một cuộc trò chuyện chung, giống nhóm chat thông thường. Muốn nhóm có nhiều chủ đề, vào **Quản lý nhóm** trong menu bánh răng để đổi.",
                    },
                    {
                        type: "tip",
                        text: "Không thấy dấu **+**? Tổ chức của bạn chỉ cho một số người tạo nhóm. Hãy nhờ quản trị viên.",
                    },
                ],
            },
            {
                id: "them-nguoi",
                title: "Thêm người vào nhóm",
                icon: "users",
                summary: "Mời đồng nghiệp vào một nhóm đang có.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Mở nhóm, bấm **hình người có dấu +** ở góc trên bên phải khung chat.",
                            "Gõ tên người, tổ hoặc nhóm khác rồi bấm vào gợi ý. Người đã ở trong nhóm hiện mờ với chữ **Đã ở trong nhóm**.",
                            "Bấm **Thêm … người**. Người được thêm nhận một tin báo.",
                        ],
                    },
                    {type: "image", src: them_nguoi, alt: "Hộp thoại Thêm người vào nhóm"},
                    {
                        type: "tip",
                        text: "Không thấy nút này nghĩa là bạn không được thêm người vào nhóm đó. Muốn bớt người khỏi nhóm, vào Cài đặt, **Quản lý nhóm**.",
                    },
                ],
            },
            {
                id: "tham-gia-roi-nhom",
                title: "Tham gia và rời nhóm",
                icon: "chat",
                summary: "Tìm các nhóm trong công ty, vào nhóm mới hoặc rời nhóm không cần nữa.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Ở thanh bên, bấm **Duyệt nhóm** (dưới danh sách nhóm).",
                            "Gõ vài chữ vào ô **Tìm nhóm** để lọc theo tên.",
                            "Bấm **Tham gia** ở nhóm muốn vào. Nhóm hiện ngay ở thanh bên. Bấm **Rời nhóm** ở nhóm bạn không muốn theo nữa.",
                        ],
                    },
                    {type: "image", src: duyet_nhom, alt: "Hộp thoại Duyệt nhóm"},
                    {
                        type: "text",
                        text: "Cũng có thể rời nhóm nhanh: đưa chuột vào tên nhóm ở thanh bên, bấm **⋯** rồi chọn **Rời nhóm**.",
                    },
                    {
                        type: "tip",
                        text: "Nhóm có biểu tượng ổ khóa là nhóm riêng tư. Bạn không tự vào lại được, chỉ khi có người mời, nên Uway Chat sẽ hỏi lại trước khi bạn rời.",
                    },
                    {
                        type: "tip",
                        text: "Nhóm riêng tư mà bạn chưa tham gia sẽ không hiện trong danh sách. Nhóm nào không có nút **Tham gia** là nhóm bạn không tự vào được, phải nhờ người quản lý nhóm thêm vào. Tài khoản khách cũng không có nút Duyệt nhóm.",
                    },
                ],
            },
            {
                id: "mau-thong-bao-nhom",
                title: "Màu và thông báo riêng của từng nhóm",
                icon: "bell",
                summary: "Đổi màu dấu # của nhóm, và chọn nhóm này có báo cho bạn hay không.",
                blocks: [
                    {type: "image", src: mau_thong_bao_nhom, alt: "Hộp cài đặt riêng của một nhóm"},
                    {
                        type: "steps",
                        items: [
                            "Rê chuột vào tên nhóm ở thanh bên trái, bấm nút **ba chấm**.",
                            "Chọn **Màu và thông báo của nhóm**.",
                            "Bấm một **ô màu** để đổi màu dấu **#** của nhóm. Với từng loại thông báo, chọn **Luôn bật**, **Luôn tắt**, hoặc **Theo cài đặt chung của tôi**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Mọi thay đổi được lưu ngay, không cần bấm lưu. Cài đặt riêng của nhóm luôn được ưu tiên hơn cài đặt chung của bạn.",
                    },
                    {
                        type: "tip",
                        text: "Chỉ muốn nhóm im lặng hẳn thì dùng **Tắt tiếng nhóm** trong cùng menu.",
                    },
                ],
            },
            {
                id: "xoa-chu-de",
                title: "Xóa một chủ đề",
                icon: "trash",
                summary: "Xóa hẳn một chủ đề cùng mọi tin trong đó (chỉ quản trị viên).",
                blocks: [
                    {type: "image", src: xoa_chu_de, alt: "Hộp hỏi xác nhận xóa chủ đề"},
                    {
                        type: "steps",
                        items: [
                            "Mở nhóm có chủ đề cần xóa, để chủ đề hiện ở thanh bên trái.",
                            "Rê chuột vào chủ đề, bấm nút **ba chấm**.",
                            "Chọn **Xóa chủ đề**, rồi bấm **Xóa** để xác nhận.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Chủ đề và mọi tin trong đó bị xóa vĩnh viễn với tất cả mọi người, không lấy lại được. Chỉ quản trị viên mới thấy mục này. Nếu bạn chỉ muốn chủ đề không làm phiền mình, hãy **tắt tiếng** chủ đề thay vì xóa.",
                    },
                ],
            },
            {
                id: "ghim-tat-tieng-nhom",
                title: "Ghim và tắt tiếng nhóm",
                icon: "chat",
                summary: "Đưa nhóm quan trọng lên đầu, hoặc cho nhóm ồn ào im lặng.",
                blocks: [
                    {
                        type: "image",
                        src: danh_dau_da_doc,
                        alt: "Menu của một nhóm ở thanh bên",
                    },
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột vào tên nhóm ở thanh bên.",
                            "Bấm nút **⋯** hiện ra ở cuối dòng.",
                            "Chọn **Ghim nhóm lên đầu** để nhóm nằm ở mục **Nhóm đã ghim** trên cùng. Chọn **Bỏ ghim nhóm** để trả về chỗ cũ.",
                            "Chọn **Tắt tiếng nhóm** nếu không muốn bị làm phiền. Chọn **Bật lại tiếng nhóm** để nghe lại.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Nhóm đã tắt tiếng không báo, chữ mờ đi và nằm trong mục nhóm tắt tiếng ở cuối danh sách. Nhóm ghim vẫn hiện dù đã tắt tiếng. Riêng chủ đề bạn **theo dõi** vẫn được báo.",
                    },
                ],
            },
            {
                id: "trang-thai",
                title: "Đặt trạng thái của bạn",
                icon: "smile",
                summary: "Cho mọi người biết bạn đang bận gì, hoặc ẩn việc bạn đang online.",
                blocks: [
                    {type: "image", src: trang_thai, alt: "Hộp đặt trạng thái"},
                    {
                        type: "steps",
                        items: [
                            "Bấm vào **ảnh của bạn** ở góc dưới thanh màu xanh bên trái.",
                            "Chọn một dòng có sẵn (ví dụ **Đang họp**), hoặc tự gõ vài chữ. Bấm hình mặt cười để chọn biểu tượng.",
                            "Bấm **Lưu**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Trạng thái hiện cạnh tên bạn ở thanh bên trái và trong **Danh bạ**. Muốn bỏ, bấm **Xóa trạng thái**.",
                    },
                    {
                        type: "tip",
                        text: "Tick vào **Ẩn trạng thái online** nếu không muốn mọi người thấy bạn đang hoạt động. Khi đó bạn hiện là ngoại tuyến, nhưng vẫn đọc và gửi tin bình thường.",
                    },
                ],
            },
            {
                id: "the-ho-so",
                title: "Xem hồ sơ một người",
                icon: "at",
                summary:
                    "Xem tên, vai trò, giờ địa phương của đồng nghiệp, rồi nhắn tin hoặc tắt tiếng.",
                blocks: [
                    {type: "image", src: the_ho_so, alt: "Thẻ hồ sơ của một người"},
                    {
                        type: "steps",
                        items: [
                            "Bấm vào **ảnh** hoặc **tên** người gửi trên một tin nhắn.",
                            "Thẻ hồ sơ hiện ra: vai trò, trạng thái, email, giờ đang là ở chỗ họ, ngày tham gia và các thông tin công ty đặt thêm.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Trên thẻ có hai nút: **Nhắn tin** mở cuộc trò chuyện riêng với người đó, và **Tắt tiếng người này** để không phải đọc tin của họ nữa (bấm **Bỏ tắt tiếng** để đọc lại).",
                    },
                ],
            },
            {
                id: "moi-nguoi",
                title: "Mời người vào Uway",
                icon: "mail",
                summary: "Gửi lời mời qua email, hoặc tạo một link cho nhiều người dùng.",
                blocks: [
                    {type: "image", src: moi_nguoi, alt: "Hộp mời người vào Uway"},
                    {
                        type: "steps",
                        items: [
                            "Bấm vào dòng **đang hoạt động** ngay dưới tên công ty ở đầu thanh bên trái để mở **Danh bạ**.",
                            "Bấm nút **Mời người vào Uway** (chỉ hiện nếu bạn được phép mời).",
                            "Gõ email người cần mời, cách nhau bằng dấu phẩy. Chọn vai trò, thời gian lời mời còn hiệu lực, và các nhóm họ sẽ vào.",
                            "Bấm **Gửi lời mời**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Muốn mời nhiều người cùng lúc mà không biết email, bấm **Tạo link mời** rồi **Tạo link**. Gửi link đó cho mọi người, ai bấm vào cũng đăng ký được cho đến khi link hết hạn.",
                    },
                    {
                        type: "tip",
                        text: "Bạn chỉ chọn được những vai trò mình được phép mời. Thành viên thường chỉ mời được **Thành viên** hoặc **Khách**.",
                    },
                ],
            },
            {
                id: "cai-dat",
                title: "Cài đặt cá nhân",
                icon: "settings",
                summary:
                    "Đổi tên, ảnh, mật khẩu, ngôn ngữ, thông báo và các tùy chọn khác của bạn.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Bấm **hình bánh răng** cạnh tên bạn ở góc dưới thanh bên trái.",
                            "Chọn **Cài đặt cá nhân**. Quản trị viên còn thấy thêm **Người dùng** và **Cài đặt tổ chức**.",
                        ],
                    },
                    {type: "image", src: menu_cai_dat, alt: "Menu mở từ hình bánh răng"},
                    {
                        type: "text",
                        text: "Trang cài đặt mở ra, bên trái là các mục. Bấm một mục để xem bên phải:",
                    },
                    {type: "image", src: cai_dat, alt: "Trang Cài đặt cá nhân"},
                    {
                        type: "list",
                        items: [
                            "**Hồ sơ**: tên, ảnh đại diện, múi giờ và các thông tin khác về bạn.",
                            "**Bảo mật và tài khoản**: email, mật khẩu, ai được thấy email của bạn, có cho người khác thấy bạn đang gõ hay đã đọc tin không.",
                            "**Tùy chọn**: ngôn ngữ, giờ 24 tiếng, cỡ chữ, bộ emoji, phím Enter để gửi.",
                            "**Thông báo**: khi nào bạn được báo, báo bằng tiếng, trên điện thoại hay qua email.",
                            "**Bot**, **Từ cảnh báo**, **Tệp đã tải lên**, **Chủ đề**, **Người dùng bị tắt tiếng**: quản lý các thứ bạn đã tạo hoặc đã chọn.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Mọi thay đổi được lưu ngay. Xong thì bấm dấu **×** ở góc trên bên phải (hoặc phím `Esc`) để quay về màn hình chat.",
                    },
                    {
                        type: "tip",
                        text: "Đổi **Ngôn ngữ** trong mục **Tùy chọn** (tiếng Việt hoặc tiếng Anh) thì màn hình chat đổi theo ngay, kể cả ở các tab khác đang mở.",
                    },
                ],
            },
            {
                id: "cai-dat-to-chuc",
                title: "Cài đặt tổ chức",
                icon: "settings",
                summary:
                    "Dành cho quản trị viên: tên và logo công ty, ai được làm gì, emoji riêng, cách đăng nhập.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Bấm **hình bánh răng** cạnh tên bạn ở góc dưới thanh bên trái.",
                            "Chọn **Cài đặt tổ chức**. Mục này chỉ hiện với quản trị viên và chủ sở hữu.",
                        ],
                    },
                    {type: "image", src: cai_dat_to_chuc, alt: "Trang Quyền của tổ chức"},
                    {
                        type: "list",
                        items: [
                            "**Hồ sơ tổ chức**: tên, mô tả, biểu tượng và logo của công ty.",
                            "**Cài đặt tổ chức**: ngôn ngữ, lời chào người mới, ai được sửa hay xóa tin và trong bao lâu, gọi video, xem trước ảnh và link.",
                            "**Quyền của tổ chức**: ai được mời người, tạo nhóm, thêm người vào nhóm, đổi tên hay ảnh của mình.",
                            "**Emoji tùy chỉnh**: thêm emoji riêng của công ty.",
                            "**Bộ tạo liên kết** và **Sân chơi mã**: tự biến chữ như mã phiếu thành link, mở đoạn code ra trang chạy thử.",
                            "**Cài đặt mặc định người dùng**: tùy chọn sẵn cho người mới vào.",
                            "**Thư mục nhóm** và **Nhóm mặc định**: xếp nhóm vào thư mục, chọn nhóm người mới được thêm vào sẵn.",
                            "**Phương thức xác thực**: cho đăng nhập bằng Google, email… (chỉ chủ sở hữu đổi được).",
                            "**Người dùng**: xem mọi người, đổi vai trò, vô hiệu hóa hay mở lại tài khoản, xem và hủy lời mời. Menu bánh răng có lối tắt **Người dùng** tới thẳng đây.",
                            "**Trường hồ sơ tùy chỉnh**: thêm ô như số điện thoại, phòng ban vào hồ sơ của mọi người.",
                            "**Xuất dữ liệu**: tải về toàn bộ tin nhắn và tệp của công ty để lưu trữ.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Muốn chia người theo phòng ban để nhắc cả phòng bằng một chữ @? Bấm **hình bánh răng** → **Quản lý tổ**. Ở đó bạn tạo tổ, thêm hay bớt người, và chọn ai được nhắc tên tổ.",
                    },
                    {
                        type: "tip",
                        text: "Ô nào mờ đi là bạn không có quyền đổi. Đổi xong một phần thì bấm **Lưu thay đổi** hiện ra ngay dưới phần đó.",
                    },
                ],
            },
            {
                id: "co-chu",
                title: "Chữ to, chữ nhỏ",
                icon: "format",
                summary:
                    "Chỉnh cỡ chữ, độ thoáng giữa các dòng và độ rộng của màn hình cho dễ đọc.",
                blocks: [
                    {
                        type: "text",
                        text: "Chữ trong các tin nhắn tự to lên hay nhỏ đi theo cài đặt của bạn, ngay khi bạn đổi, không cần tải lại trang.",
                    },
                    {type: "image", src: co_chu, alt: "Phần chỉnh cỡ chữ trong Cài đặt"},
                    {
                        type: "steps",
                        items: [
                            "Bấm **hình bánh răng** cạnh tên bạn ở góc dưới thanh bên trái, chọn **Cài đặt cá nhân**.",
                            "Chọn mục **Tùy chọn**.",
                            "Bấm nút **+** hoặc **−** cạnh **Cỡ chữ** và **Khoảng cách dòng**. Thay đổi được lưu ngay.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Màn hình lớn mà Uway Chat chỉ nằm ở giữa? Bật **Sử dụng toàn bộ chiều rộng trên màn hình rộng** trong cùng mục đó.",
                    },
                ],
            },
            {
                id: "thong-bao",
                title: "Thông báo khi có tin mới",
                icon: "bell",
                summary:
                    "Uway Chat báo cho bạn bằng cửa sổ nhỏ, âm thanh và số trên tab trình duyệt.",
                blocks: [
                    {
                        type: "text",
                        text: "Khi có tin mới đáng chú ý, Uway Chat báo cho bạn theo 3 cách:",
                    },
                    {
                        type: "list",
                        items: [
                            "**Cửa sổ thông báo** hiện ở góc màn hình, ghi tên người gửi và nội dung tin. Bấm vào đó để mở đúng cuộc trò chuyện.",
                            "**Âm thanh** nhẹ khi có tin.",
                            "**Con số trong ngoặc** ở đầu tên tab, ví dụ **(3) Uway Chat**, cho biết bạn còn bao nhiêu tin chưa đọc, kể cả khi bạn đang xem tab khác.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Lần đầu dùng, trình duyệt sẽ hỏi bạn có cho Uway Chat gửi thông báo không. Hãy bấm **Cho phép**. Nếu lỡ bấm chặn, bạn mở lại ở phần cài đặt của trình duyệt (bấm vào hình ổ khóa cạnh địa chỉ trang).",
                    },
                    {
                        type: "text",
                        text: "Mặc định bạn được báo khi có **tin nhắn riêng**, khi có người **@nhắc tên bạn**, và khi có tin trong chủ đề bạn **đang theo dõi**. Muốn nhận thêm hay bớt, bấm **hình bánh răng** cạnh tên bạn ở góc dưới thanh bên trái, chọn **Cài đặt cá nhân**, rồi chọn mục **Thông báo**. Từng nhóm cũng có cài đặt riêng, xem phần **Màu và thông báo riêng của từng nhóm**.",
                    },
                    {type: "image", src: thong_bao, alt: "Phần cài đặt thông báo"},
                    {
                        type: "tip",
                        text: "Khi bạn đang mở đúng cuộc trò chuyện có tin mới, Uway Chat không báo nữa vì bạn đã thấy tin rồi. Nhóm hoặc chủ đề đã **tắt tiếng** cũng không báo, trừ khi có người @nhắc tên bạn.",
                    },
                    {
                        type: "text",
                        text: "Khi bạn không mở Uway Chat, tin mới vẫn được gửi qua **email** và **thông báo trên điện thoại** như trước.",
                    },
                ],
            },
            {
                id: "danh-ba",
                title: "Danh bạ và ai đang online",
                icon: "chat",
                summary: "Xem ai đang hoạt động và nhắn riêng cho họ.",
                blocks: [
                    {type: "image", src: danh_ba, alt: "Danh bạ với chấm xanh online"},
                    {
                        type: "steps",
                        items: [
                            "Bấm dòng **… người đang hoạt động** dưới tên công ty ở trên cùng thanh bên.",
                            "Danh bạ hiện ra, người đang hoạt động ở trên.",
                            "Bấm vào một người để nhắn tin riêng cho họ.",
                        ],
                    },
                    {
                        type: "list",
                        items: [
                            "**Chấm xanh**: đang dùng Uway Chat.",
                            "**Chấm vàng**: tạm vắng (không dùng máy vài phút).",
                            "Không có chấm: đang không online.",
                        ],
                    },
                ],
            },
            {
                id: "tim-kiem",
                title: "Tìm kiếm tin nhắn",
                icon: "search",
                summary: "Tìm lại tin nhắn cũ theo chữ, người gửi, file…",
                blocks: [
                    {type: "image", src: tim_kiem, alt: "Kết quả tìm kiếm"},
                    {
                        type: "steps",
                        items: [
                            "Bấm vào ô **Tìm kiếm** ở thanh bên (hoặc bấm `Ctrl` + `K`, trên Mac là `⌘` + `K`).",
                            "Gõ chữ cần tìm rồi bấm `Enter`.",
                            "Các tin có chữ đó hiện ra, chữ tìm được tô vàng.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Muốn tìm chính xác hơn, gõ thêm các từ đặc biệt dưới đây vào ô tìm kiếm (có thể gõ nhiều từ cùng lúc):",
                    },
                    {
                        type: "table",
                        head: ["Gõ", "Để tìm"],
                        rows: [
                            ["`sender:email@congty.vn`", "Tin của một người"],
                            ["`channel:Kinh doanh`", "Tin trong một nhóm"],
                            ["`topic:báo giá`", "Tin trong một chủ đề"],
                            ["`has:link`", "Tin có đường link"],
                            ["`has:image`", "Tin có ảnh"],
                            ["`has:attachment`", "Tin có file đính kèm"],
                            ["`is:unread`", "Tin chưa đọc"],
                            ["`is:starred`", "Tin đã gắn sao"],
                        ],
                    },
                    {
                        type: "tip",
                        text: 'Ví dụ: `channel:Kinh doanh has:attachment hợp đồng` tìm các file có chữ "hợp đồng" trong nhóm Kinh doanh.',
                    },
                ],
            },
            {
                id: "xem-anh",
                title: "Xem ảnh và video",
                icon: "image",
                summary: "Bấm vào ảnh hay video trong tin để xem lớn.",
                blocks: [
                    {
                        type: "image",
                        src: xem_anh,
                        alt: "Một ảnh đang mở lớn, có nút Mở, Tải về và dãy ảnh bên dưới",
                    },
                    {
                        type: "list",
                        items: [
                            "Bấm vào **ảnh** trong tin. Ảnh mở to, che cả màn hình.",
                            "Lăn chuột (hoặc chụm hai ngón tay trên điện thoại) để **phóng to**. Khi đã phóng to, giữ chuột và kéo để xem chỗ khác. Bấm **Đặt lại cỡ** để về như cũ.",
                            "Dãy ảnh nhỏ ở dưới là các ảnh khác trong cuộc trò chuyện. Bấm vào một ảnh, hoặc bấm mũi tên trái phải, để xem ảnh đó.",
                            "Bấm **Mở** để mở ảnh ở tab mới, **Tải về** để lưu ảnh vào máy.",
                            "**Video** và link YouTube, Vimeo cũng mở như vậy và phát ngay.",
                            "Bấm **X** ở góc trên, bấm vào chỗ trống, hoặc bấm phím **Esc** để đóng.",
                        ],
                    },
                ],
            },
            {
                id: "hien-thi",
                title: "Tin nhắn hiện ra thế nào",
                icon: "chat",
                summary: "Chữ đậm, trích dẫn, đoạn mã, công thức toán và link trong tin.",
                blocks: [
                    {
                        type: "image",
                        src: hien_thi,
                        alt: "Một tin nhắn có trích dẫn, đoạn mã, công thức và bảng",
                    },
                    {
                        type: "text",
                        text: "Tin của bạn nằm **bên phải, nền xanh**. Tin của người khác nằm **bên trái, nền trắng**, có tên người gửi ở trên. Tin có nhắc đến bạn có **nền vàng**.",
                    },
                    {
                        type: "list",
                        items: [
                            "**Trích dẫn** hiện thành một khung có vạch xanh bên trái.",
                            "**Đoạn mã** hiện trong khung riêng, có tô màu cho dễ đọc.",
                            "**Công thức toán** hiện đúng như viết tay.",
                            "**Ảnh** hiện thu nhỏ ngay trong tin, nhiều ảnh liền nhau thì xếp thành một hàng. **Link** tới một nhóm hay chủ đề trong Uway Chat sẽ mở ngay trong Uway Chat, link khác mở ở tab mới.",
                            "**Nội dung ẩn** hiện thành một khung có mũi tên. Bấm vào khung để xem, bấm lần nữa để ẩn lại.",
                            "Rê chuột vào **đoạn mã** sẽ thấy nút chép ở góc phải. Bấm nút đó để chép cả đoạn mã.",
                            "Tên được **@nhắc** luôn là tên mới nhất, kể cả khi người đó đã đổi tên sau khi tin được gửi. Nếu tin nhắc đến bạn, tên được tô đậm hơn.",
                        ],
                    },
                ],
            },
            {
                id: "danh-dau-da-doc",
                title: "Đánh dấu đã đọc",
                icon: "checks",
                summary: "Xóa số chưa đọc mà không cần mở từng tin.",
                blocks: [
                    {
                        type: "image",
                        src: danh_dau_da_doc,
                        alt: "Menu đánh dấu đã đọc của một nhóm",
                    },
                    {
                        type: "text",
                        text: "Khi bạn mở một nhóm, chủ đề hay tin nhắn riêng và xem tới tin mới nhất, các tin tự được đánh dấu đã đọc. Nếu có nhiều tin không cần đọc, bạn có thể đánh dấu đã đọc cả nhóm hay cả chủ đề mà không cần mở:",
                    },
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột vào tên nhóm hoặc chủ đề ở thanh bên.",
                            "Bấm nút **⋯** hiện ra ở cuối dòng.",
                            "Chọn **Đánh dấu tất cả các tin nhắn là đã đọc**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Trong Hộp thư, bấm vào **số màu đỏ** của một dòng cũng đánh dấu cả dòng đó là đã đọc.",
                    },
                    {
                        type: "tip",
                        text: "Lỡ tay? Mở lại menu **⋯** và chọn **Đánh dấu tất cả tin nhắn là chưa đọc**.",
                    },
                    {
                        type: "tip",
                        text: "Không muốn tin tự đánh dấu đã đọc? Vào Cài đặt cá nhân, mục **Tùy chọn**, phần **Điều hướng**, đổi **Tự động đánh dấu tin nhắn là đã đọc**.",
                    },
                ],
            },
            {
                id: "gan-sao",
                title: "Gắn sao, đánh dấu chưa đọc, ai đã đọc",
                icon: "star",
                summary: "Lưu tin quan trọng, đọc lại sau, ẩn bớt tin dài.",
                blocks: [
                    {
                        type: "text",
                        text: "Đưa chuột vào tin. Bấm nút **ngôi sao** ở góc tin để gắn sao hoặc bỏ sao. Các việc khác nằm trong nút **⋯**; bấm **Hiển thị thêm** để thấy thêm mục, **Thu gọn** để ẩn lại.",
                    },
                    {
                        type: "list",
                        items: [
                            "**Gắn sao** (nút ngôi sao): tin có ngôi sao nhỏ cạnh giờ gửi. Xem lại mọi tin đã gắn sao ở mục **Tin nhắn gắn sao** trên thanh bên. Chỉ mình bạn thấy sao của bạn.",
                            "**Đánh dấu chưa đọc**: tin này và các tin sau nó trở lại chưa đọc, để nhớ đọc lại sau. Trong lúc bạn còn ở màn đó, các tin không tự đánh dấu đã đọc nữa.",
                            "**Xem xác nhận đã đọc**: xem danh sách những ai đã đọc tin. Danh sách tự cập nhật mỗi phút khi đang mở. Mục này chỉ có khi công ty bật xác nhận đã đọc.",
                            "**Báo cáo**: báo một tin không phù hợp (spam, quấy rối...) cho quản trị viên. Chọn lý do, viết thêm nếu cần, rồi bấm **Gửi báo cáo**. Người gửi tin không biết bạn đã báo cáo. Mục này chỉ có khi công ty đã chọn nhóm nhận báo cáo.",
                        ],
                    },
                ],
            },
            {
                id: "tat-tieng",
                title: "Tin của người đã tắt tiếng",
                icon: "eye",
                summary: "Không phải đọc tin của người bạn đã tắt tiếng.",
                blocks: [
                    {
                        type: "text",
                        text: "Khi bạn tắt tiếng một người, tin của họ bị che lại: không hiện tên, ảnh, nội dung và cảm xúc, chỉ còn dòng **Tin nhắn từ người dùng đã tắt tiếng**. Bạn cũng không nhận thông báo và tin của họ không tính là chưa đọc.",
                    },
                    {
                        type: "image",
                        src: tat_tieng,
                        alt: "Tin nhắn bị che vì người gửi đã bị tắt tiếng",
                    },
                    {
                        type: "list",
                        items: [
                            "Muốn đọc một tin bị che, bấm **Hiện** ở cuối dòng đó.",
                            "Muốn che lại, đưa chuột vào tin, bấm **⋯** rồi chọn **Ẩn lại tin của người đã tắt tiếng**.",
                            "Người đã tắt tiếng không hiện trong **Danh bạ**, và cuộc trò chuyện riêng chỉ với họ không hiện ở thanh bên và trong **Hội thoại gần đây**.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Để tắt tiếng, bấm vào tên người đó trên tin nhắn rồi chọn **Tắt tiếng người này**. Xem và bỏ tắt tiếng cả danh sách ở Cài đặt cá nhân, mục **Người dùng đã tắt tiếng**. Người bị tắt tiếng không biết bạn đã tắt tiếng họ.",
                    },
                ],
            },
            {
                id: "tu-khoa-canh-bao",
                title: "Từ khóa cảnh báo",
                icon: "eye",
                summary: "Tô sáng và báo cho bạn khi có người nhắc tới từ bạn quan tâm.",
                blocks: [
                    {
                        type: "text",
                        text: "Bạn có thể đặt vài từ khóa (ví dụ tên khách hàng, tên dự án). Mỗi khi ai đó viết từ đó trong tin, bạn nhận thông báo như khi được nhắc tên, và từ đó được **tô nền sáng** trong tin để bạn thấy ngay.",
                    },
                    {
                        type: "list",
                        items: [
                            "Từ khóa không phân biệt chữ hoa, chữ thường.",
                            "Chỉ tô khi đó là cả một từ, không tô nếu nằm giữa từ khác.",
                            "Tin do chính bạn viết không gửi thông báo cho bạn.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Thêm hoặc xóa từ khóa ở Cài đặt cá nhân, mục **Từ khóa cảnh báo**.",
                    },
                ],
            },
            {
                id: "phim-tat",
                title: "Phím tắt",
                icon: "feed",
                summary: "Di chuyển nhanh bằng bàn phím.",
                blocks: [
                    {
                        type: "text",
                        text: "Nếu quen dùng bàn phím, các phím sau giúp làm nhanh hơn (khi không gõ trong ô soạn tin):",
                    },
                    {
                        type: "table",
                        head: ["Phím", "Để làm gì"],
                        rows: [
                            ["`Shift` + `I`", "Mở Hộp thư"],
                            ["`t`", "Mở Hội thoại gần đây"],
                            ["`a`", "Mở Bảng tin tổng hợp"],
                            ["`*`", "Mở Tin nhắn gắn sao"],
                            ["`Ctrl` + `Shift` + `2`", "Mở Lượt nhắc đến"],
                            ["`n`", "Sang chủ đề chưa đọc tiếp theo"],
                            ["`p`", "Sang tin nhắn riêng chưa đọc tiếp theo"],
                            ["`Shift` + `A` / `Shift` + `D`", "Sang nhóm trước / nhóm sau"],
                            ["`Ctrl` + `K`", "Tìm kiếm"],
                            ["`Ctrl` + `[`", "Về màn hình chính"],
                            ["`Page Up` / `Page Down`", "Cuộn danh sách tin"],
                        ],
                    },
                    {type: "tip", text: "Trên máy Mac, dùng `⌘` thay cho `Ctrl`."},
                ],
            },
        ],
    },
    {
        title: "Gửi tin nhắn",
        topics: [
            {
                id: "gui-tin",
                title: "Gửi tin nhắn",
                icon: "send",
                summary: "Nhắn vào nhóm, vào chủ đề hoặc nhắn riêng.",
                blocks: [
                    {type: "image", src: composer, alt: "Ô soạn tin ở cuối màn hình"},
                    {
                        type: "steps",
                        items: [
                            "Mở nhóm, chủ đề hoặc người bạn muốn nhắn.",
                            "Gõ tin vào ô soạn tin ở cuối màn hình.",
                            "Bấm **Gửi** hoặc phím `Enter`.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Khi mở cả nhóm (chưa chọn chủ đề), ô soạn có thêm ô **Chủ đề**. Gõ tên chủ đề có sẵn để nói tiếp, hoặc tên mới để mở chủ đề mới. Để trống thì tin vào chủ đề **chung**.",
                    },
                    {
                        type: "text",
                        text: "Muốn mở chủ đề mới cho nhanh, bấm **+ Chủ đề mới** ngay dưới danh sách chủ đề của nhóm ở thanh bên. Ô **Chủ đề** sẽ được xóa trống và con trỏ nằm sẵn ở đó: gõ tên chủ đề, rồi gõ tin như thường.",
                    },
                    {
                        type: "tip",
                        text: "Nếu bạn @nhắc một người chưa ở trong nhóm, họ sẽ không thấy tin. Sau khi gửi, ô soạn hiện dòng báo kèm nút **Mời vào nhóm**. Lỡ nhắc nhầm thì bấm **Bỏ qua**. Dòng này chỉ hiện với người được thêm người vào nhóm.",
                    },
                    {
                        type: "text",
                        text: "Đang gõ dở mà cần xem chỗ khác? Cứ chuyển đi. Khi quay lại, chữ bạn gõ dở vẫn còn trong ô soạn. Lưu ý: tải lại trang hoặc đóng trình duyệt thì chữ gõ dở sẽ mất.",
                    },
                    {
                        type: "tip",
                        text: "Muốn xuống dòng mà không gửi, bấm `Shift` + `Enter`. Bạn có thể đổi cách này trong Cài đặt cá nhân.",
                    },
                    {
                        type: "tip",
                        text: "Có nhóm chỉ cho một số người gửi tin, ví dụ nhóm thông báo của công ty. Khi đó ô soạn tin được thay bằng dòng **Bạn không có quyền gửi tin trong nhóm này.** Bạn vẫn đọc tin bình thường. Nhóm đã lưu trữ cũng vậy.",
                    },
                    {
                        type: "tip",
                        text: "Có nhóm bắt buộc phải ghi chủ đề, hoặc chỉ cho một số người mở chủ đề mới. Khi đó, nếu bạn để trống ô **Chủ đề** hoặc gõ một chủ đề chưa có, dòng chữ đỏ dưới ô sẽ báo lý do và nút **Gửi** bị mờ. Hãy chọn một chủ đề có sẵn trong danh sách hiện ra khi bấm vào ô Chủ đề.",
                    },
                    {
                        type: "text",
                        text: "Khi ai đó đang gõ tin trong chủ đề hoặc cuộc nhắn riêng bạn đang mở, dòng chữ nhỏ **… đang gõ…** hiện ngay trên ô soạn tin. Người khác cũng thấy như vậy khi bạn đang gõ.",
                    },
                    {
                        type: "tip",
                        text: "Không muốn người khác thấy bạn đang gõ? Vào Cài đặt cá nhân, mục **Bảo mật và tài khoản**, tắt hai ô **Cho phép người nhận thấy khi một người dùng đang nhập tin nhắn riêng** và **… trong nhóm**.",
                    },
                ],
            },
            {
                id: "trich-dan",
                title: "Trả lời trích dẫn",
                icon: "reply",
                summary: "Trả lời một tin cụ thể, kèm nội dung tin đó.",
                blocks: [
                    {
                        type: "image",
                        src: trich_dan,
                        alt: "Tin được trích dẫn trong ô soạn tin",
                    },
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột vào tin muốn trả lời. Một thanh nút nhỏ hiện ra ở góc tin.",
                            "Bấm nút **mũi tên quay lại** (Trích dẫn tin nhắn).",
                            "Nội dung tin đó hiện trong ô soạn tin, kèm tên người gửi. Gõ câu trả lời bên dưới rồi bấm **Gửi**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Người đọc sẽ thấy tin được trích dẫn trong một khung có vạch xanh. Bấm chữ **đã nói** trong khung để mở lại cuộc trò chuyện có tin gốc.",
                    },
                    {
                        type: "tip",
                        text: "Đang ở Bảng tin tổng hợp hay Lượt nhắc đến? Bấm trích dẫn sẽ mở luôn chủ đề hoặc tin nhắn riêng có tin đó, để câu trả lời gửi đúng chỗ.",
                    },
                ],
            },
            {
                id: "sua-xoa",
                title: "Sửa và xóa tin nhắn",
                icon: "edit",
                summary: "Sửa lỗi chính tả hoặc xóa tin đã gửi.",
                blocks: [
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột vào tin của bạn. Một thanh nút nhỏ hiện ra ở góc tin.",
                            "Bấm nút **cây bút** để sửa, hoặc nút **⋯** (Thêm) rồi chọn **Sửa**. Tin biến thành ô chữ, sửa xong bấm **Lưu** (hoặc `Enter`). Bấm **Hủy** hoặc `Esc` để thôi.",
                            "Muốn xóa thì bấm **⋯**, chọn **Xóa**, rồi bấm **Xóa** để xác nhận.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Tin đã sửa có chữ **Đã sửa** cạnh giờ gửi. Tin đã xóa biến mất với tất cả mọi người, không lấy lại được.",
                    },
                    {
                        type: "text",
                        text: "Bấm chữ **Đã sửa** (hoặc **Đã chuyển**) để xem lịch sử: tin lúc mới gửi và từng lần sửa. Chữ mới thêm tô xanh, chữ bị bỏ tô đỏ và gạch ngang.",
                    },
                    {type: "image", src: lich_su_sua, alt: "Lịch sử chỉnh sửa của một tin nhắn"},
                    {
                        type: "text",
                        text: "Muốn xem tin của người khác được gõ thế nào (chữ đậm, link, biểu tượng)? Bấm **⋯** rồi chọn **Xem bản gốc**.",
                    },
                    {
                        type: "tip",
                        text: "Không thấy nút sửa hoặc xóa? Công ty có thể chỉ cho sửa, xóa tin trong một khoảng thời gian sau khi gửi, hoặc chỉ quản trị viên mới được xóa. Bình chọn và danh sách việc thì không sửa được nội dung.",
                    },
                ],
            },
            {
                id: "doi-tin",
                title: "Dời tin và đánh dấu đã giải quyết",
                icon: "move",
                summary: "Chuyển tin sang chủ đề hay nhóm khác, đóng chủ đề đã xong.",
                blocks: [
                    {
                        type: "text",
                        text: "Tin gửi nhầm chỗ? Bạn có thể dời tin sang chủ đề khác, hoặc sang nhóm khác:",
                    },
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột vào tin, bấm nút **⋯**, chọn **Di chuyển**.",
                            "Chọn **Nhóm** mới, hoặc gõ tên **Chủ đề** mới.",
                            "Chọn dời **chỉ tin này**, **tin này và các tin sau**, hay **cả chủ đề**.",
                            "Bấm **Xác nhận**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Khi việc trong một chủ đề đã xong, mở chủ đề đó và bấm **✓ Đánh dấu là đã giải quyết** ở góc trên bên phải. Tên chủ đề sẽ có dấu **✔** ở đầu để mọi người biết. Bấm **Bỏ đánh dấu đã giải quyết** nếu cần bàn tiếp.",
                    },
                    {
                        type: "tip",
                        text: "Không thấy các nút này? Công ty có thể chỉ cho một số người dời tin hoặc đánh dấu đã giải quyết, hoặc chỉ cho dời tin trong một khoảng thời gian sau khi gửi.",
                    },
                ],
            },
            {
                id: "cam-xuc",
                title: "Thả cảm xúc",
                icon: "smile",
                summary: "Trả lời nhanh một tin bằng emoji.",
                blocks: [
                    {type: "image", src: cam_xuc, alt: "Bảng chọn emoji để thả cảm xúc"},
                    {
                        type: "steps",
                        items: [
                            "Đưa chuột vào tin, bấm nút **mặt cười** ở góc tin.",
                            "Chọn một emoji, hoặc gõ tên tiếng Anh của emoji vào ô tìm (ví dụ `tada`, `heart`, `ok`).",
                        ],
                    },
                    {
                        type: "text",
                        text: "Cảm xúc hiện thành ô nhỏ dưới tin, kèm số người đã thả. Đưa chuột vào ô để xem ai đã thả. Bấm vào ô để thả cùng emoji đó; ô của bạn có viền xanh, bấm lại để bỏ.",
                    },
                ],
            },
            {
                id: "nhac-ten",
                title: "Nhắc tên, nhắc nhóm và emoji",
                icon: "at",
                summary: "Gọi tên người khác để họ nhận được thông báo.",
                blocks: [
                    {type: "image", src: goi_y, alt: "Gợi ý tên khi gõ @"},
                    {
                        type: "text",
                        text: "Khi bạn gõ một trong các ký tự dưới đây, Uway Chat gợi ý để bạn chọn, không cần gõ hết:",
                    },
                    {
                        type: "table",
                        head: ["Gõ", "Để làm gì"],
                        rows: [
                            [
                                "`@` + tên",
                                "Nhắc một người hoặc một tổ. Người đó nhận được thông báo.",
                            ],
                            ["`@_` + tên", "Ghi tên người đó mà không gửi thông báo cho họ."],
                            ["`#` + tên nhóm", "Chèn link tới một nhóm hoặc chủ đề."],
                            ["`:` + tên emoji", "Chèn emoji, ví dụ `:thumbs` ra 👍."],
                        ],
                    },
                    {
                        type: "text",
                        text: "Dùng phím mũi tên lên/xuống để chọn, rồi bấm `Enter` hoặc `Tab`. Hoặc bấm thẳng vào gợi ý.",
                    },
                    {
                        type: "tip",
                        text: "`@all` hoặc `@nhóm` nhắc tất cả thành viên. Chỉ dùng khi thật cần, để không làm phiền mọi người.",
                    },
                    {
                        type: "tip",
                        text: "Không thấy `@all` hoặc tên một tổ trong gợi ý? Tổ chức chỉ cho một số người nhắc cả nhóm đông người (hơn 15 người) hoặc nhắc tổ đó. Bạn vẫn nhắc được từng người.",
                    },
                ],
            },
            {
                id: "binh-chon",
                title: "Bình chọn và danh sách việc",
                icon: "checks",
                summary: "Hỏi ý kiến cả nhóm hoặc lập danh sách việc chung.",
                blocks: [
                    {type: "image", src: lenh, alt: "Gợi ý lệnh khi gõ /"},
                    {
                        type: "text",
                        text: "Gõ dấu `/` ở đầu ô soạn tin để thấy các lệnh:",
                    },
                    {
                        type: "list",
                        items: [
                            "**/poll**: tạo bình chọn. Dòng đầu là câu hỏi, mỗi dòng sau là một lựa chọn.",
                            "**/todo**: tạo danh sách việc mà ai trong nhóm cũng đánh dấu xong được.",
                            '**/me**: viết tin dạng hành động, ví dụ "/me đang họp" hiện thành "**Tên bạn** đang họp".',
                        ],
                    },
                    {
                        type: "text",
                        text: "Ví dụ một bình chọn:",
                    },
                    {
                        type: "list",
                        items: ["`/poll Trưa nay ăn gì?`", "`Phở`", "`Bún chả`", "`Cơm văn phòng`"],
                    },
                    {type: "image", src: binh_chon, alt: "Một bình chọn trong tin nhắn"},
                    {
                        type: "text",
                        text: "Khi bình chọn đã gửi, ai trong nhóm cũng có thể:",
                    },
                    {
                        type: "list",
                        items: [
                            "Bấm vào **ô số** bên trái một lựa chọn để chọn nó. Ô chuyển sang màu xanh. Bấm lại để bỏ chọn.",
                            "Xem ai đã chọn gì: tên người chọn hiện ngay sau lựa chọn.",
                            "Gõ vào ô **Lựa chọn mới** rồi bấm **Thêm lựa chọn** để thêm ý mới.",
                        ],
                    },
                    {
                        type: "image",
                        src: viec_can_lam,
                        alt: "Một danh sách việc cần làm trong tin nhắn",
                    },
                    {
                        type: "text",
                        text: "Với danh sách việc, bấm vào **ô vuông** trước mỗi việc để đánh dấu đã xong (chữ bị gạch ngang). Bấm lại để bỏ đánh dấu. Muốn thêm việc, gõ tên vào ô **Việc mới**, thêm mô tả nếu cần, rồi bấm **Thêm việc**.",
                    },
                    {
                        type: "text",
                        text: "Người gửi bình chọn hoặc danh sách có thể bấm **hình cây bút** cạnh tiêu đề để sửa câu hỏi hoặc tên danh sách.",
                    },
                    {
                        type: "tip",
                        text: "Thấy Uway Chat chạy chậm? Gõ **/ping** rồi bấm **Gửi**. Uway Chat cho biết máy chủ trả lời mất bao lâu, và không gửi tin nào cho ai.",
                    },
                ],
            },
            {
                id: "dinh-dang",
                title: "Định dạng chữ và xem trước",
                icon: "format",
                summary: "In đậm, in nghiêng, danh sách… và xem trước khi gửi.",
                blocks: [
                    {type: "image", src: dinh_dang, alt: "Các nút định dạng trên ô soạn tin"},
                    {
                        type: "steps",
                        items: [
                            "Bấm nút **T** (Định dạng) trên ô soạn tin để hiện các nút định dạng.",
                            "Bôi đen chữ cần định dạng, rồi bấm nút: đậm, nghiêng, gạch ngang, link, danh sách, trích dẫn, ẩn nội dung, mã, công thức toán.",
                            "Bấm nút **hình con mắt** để xem trước tin sẽ hiện ra thế nào. Bấm lại để quay về sửa.",
                        ],
                    },
                    {
                        type: "table",
                        head: ["Phím tắt", "Để làm gì"],
                        rows: [
                            ["`Ctrl` + `B`", "In đậm"],
                            ["`Ctrl` + `I`", "In nghiêng"],
                            ["`Ctrl` + `Shift` + `L`", "Chèn link"],
                            ["`Alt` + `P`", "Xem trước / quay về sửa"],
                        ],
                    },
                ],
            },
            {
                id: "hen-gio",
                title: "Hẹn giờ gửi tin",
                icon: "clock",
                summary: "Soạn trước, để Uway Chat tự gửi vào giờ bạn chọn.",
                blocks: [
                    {type: "image", src: hen_gio, alt: "Menu hẹn giờ gửi tin"},
                    {
                        type: "steps",
                        items: [
                            "Gõ tin vào ô soạn tin như bình thường.",
                            "Bấm **mũi tên nhỏ** ngay cạnh nút **Gửi**.",
                            "Chọn **Hẹn giờ gửi**, rồi chọn một giờ có sẵn (ví dụ **Ngày mai lúc 09:00**). Muốn giờ khác thì bấm **Tùy chọn thời gian…**, chọn ngày giờ rồi bấm **Hẹn giờ**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Tin chưa gửi ngay mà nằm chờ. Một dòng màu xanh báo giờ tin sẽ được gửi. Bấm **Hoàn tác** nếu đổi ý, chữ sẽ quay lại ô soạn.",
                    },
                    {
                        type: "text",
                        text: "Để xem các tin đang chờ, bấm biểu tượng **Công cụ** trên thanh màu xanh bên trái rồi chọn **Tin hẹn giờ** (chỉ hiện khi bạn có tin hẹn giờ). Ở đó bạn có thể:",
                    },
                    {
                        type: "list",
                        items: [
                            "Bấm **hình cây bút** để sửa tin. Tin quay về ô soạn của cuộc trò chuyện đó và tạm thôi hẹn giờ. Sửa xong, bấm **Hẹn gửi lúc…** để hẹn lại đúng giờ cũ.",
                            "Bấm **hình thùng rác** để xóa tin, tin sẽ không được gửi nữa.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Tin phải hẹn sau ít nhất 5 phút. Nếu chọn giờ sớm hơn, Uway Chat tự dời đến 5 phút sau.",
                    },
                    {
                        type: "tip",
                        text: "Cũng trong menu mũi tên đó, bạn chọn được bấm `Enter` để gửi hay để xuống dòng.",
                    },
                ],
            },
            {
                id: "nhac-lai-tin",
                title: "Nhắc lại một tin",
                icon: "bell",
                summary: "Nhờ Uway Chat nhắc bạn đọc lại một tin vào giờ bạn chọn.",
                blocks: [
                    {type: "image", src: nhac_lai, alt: "Hộp đặt lời nhắc"},
                    {
                        type: "steps",
                        items: [
                            "Rê chuột vào tin cần nhắc, bấm nút **ba chấm** (Thêm).",
                            "Chọn **Nhắc tôi**.",
                            "Chọn giờ nhắc. Muốn giờ khác thì chọn **Tùy chọn thời gian…** rồi chọn ngày giờ. Có thể gõ thêm ghi chú.",
                            "Bấm **Đặt lời nhắc**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Đến giờ, Uway Chat gửi cho bạn một tin riêng có link về tin đó. Để xem hoặc xóa các lời nhắc chưa đến giờ, bấm biểu tượng **Công cụ** trên thanh màu xanh bên trái rồi chọn **Lời nhắc** (chỉ hiện khi bạn có lời nhắc). Bấm **hình thùng rác** để xóa.",
                    },
                ],
            },
            {
                id: "goi-video",
                title: "Gọi video, gọi thoại",
                icon: "video",
                summary: "Mời mọi người vào cuộc gọi bằng một đường link.",
                blocks: [
                    {type: "image", src: goi_video, alt: "Link cuộc gọi trong ô soạn tin"},
                    {
                        type: "steps",
                        items: [
                            "Mở nhóm, chủ đề hoặc người bạn muốn gọi.",
                            "Bấm nút **+** trên ô soạn tin, rồi bấm nút **máy quay** để gọi video, hoặc nút **điện thoại** để gọi thoại (chỉ có tiếng).",
                            "Ô soạn tin hiện dòng **Tham gia cuộc gọi video.** (hoặc **thoại**). Bạn có thể gõ thêm lời nhắn, rồi bấm **Gửi**.",
                            "Bấm vào link trong tin vừa gửi để vào cuộc gọi. Người khác cũng bấm vào link đó để vào cùng.",
                        ],
                    },
                    {
                        type: "tip",
                        text: "Lần đầu dùng, trình duyệt sẽ hỏi cho phép dùng micro và camera. Hãy bấm **Cho phép**.",
                    },
                    {
                        type: "tip",
                        text: "Không thấy hai nút này? Công ty đã tắt tính năng gọi. Hãy hỏi quản trị viên.",
                    },
                ],
            },
            {
                id: "gio-toan-cau",
                title: "Hẹn giờ cho người ở múi giờ khác",
                icon: "clock",
                summary: "Ghi một giờ mà ai cũng thấy đúng theo giờ nơi họ ở.",
                blocks: [
                    {type: "image", src: gio_toan_cau, alt: "Ô chọn giờ toàn cầu"},
                    {
                        type: "steps",
                        items: [
                            "Bấm nút **+** trên ô soạn tin, rồi bấm nút **đồng hồ**.",
                            "Chọn ngày và giờ, rồi bấm **Xác nhận**.",
                            "Ô soạn tin hiện một đoạn mã như `<time:2026-12-11T15:00:00+07:00>`. Đừng sửa đoạn này. Gõ tiếp tin nhắn rồi bấm **Gửi**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Trong tin đã gửi, giờ hiện trong một ô xám có hình đồng hồ. Mỗi người thấy giờ đã đổi sang múi giờ của mình. Ví dụ bạn ở Việt Nam ghi 15:00, đồng nghiệp ở Nhật sẽ thấy 17:00.",
                    },
                    {
                        type: "tip",
                        text: "Đưa chuột lên ô giờ để xem múi giờ đang dùng.",
                    },
                ],
            },
            {
                id: "mau-cau",
                title: "Mẫu câu lưu sẵn",
                icon: "snippet",
                summary: "Lưu những câu hay gõ lại để chèn nhanh.",
                blocks: [
                    {type: "image", src: mau_cau, alt: "Tạo mẫu câu mới"},
                    {
                        type: "text",
                        text: "Hay phải gõ đi gõ lại một câu, như lời chào khách hay hướng dẫn chuyển khoản? Lưu nó thành mẫu câu.",
                    },
                    {
                        type: "steps",
                        items: [
                            "Gõ câu đó vào ô soạn tin (hoặc để trống và gõ sau).",
                            "Bấm nút **+** trên ô soạn tin, rồi bấm nút **Mẫu câu** (hình khung chat có dòng chữ) và bấm **Tạo mẫu câu mới**.",
                            "Đặt **Tiêu đề** cho dễ tìm, kiểm tra **Nội dung**, rồi bấm **Lưu**.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Lần sau, bấm **+** rồi nút **Mẫu câu**, bấm vào mẫu cần dùng: nội dung được chèn vào ô soạn tin. Có nhiều mẫu thì gõ vài chữ vào ô **Lọc** để tìm.",
                    },
                    {
                        type: "tip",
                        text: "Bấm **hình cây bút** cạnh một mẫu để sửa, **hình thùng rác** để xóa. Mẫu câu là của riêng bạn, người khác không thấy.",
                    },
                ],
            },
            {
                id: "gui-file",
                title: "Gửi ảnh và file",
                icon: "clip",
                summary: "Gửi ảnh, tài liệu kèm tin nhắn.",
                blocks: [
                    {type: "image", src: gui_file, alt: "Đang tải file lên"},
                    {type: "text", text: "Có ba cách gửi ảnh hoặc file:"},
                    {
                        type: "list",
                        items: [
                            "Bấm nút **Ảnh** hoặc **File** trên ô soạn tin, rồi chọn file trong máy. Chọn được nhiều file cùng lúc.",
                            "**Dán** ảnh vừa chụp hoặc vừa copy vào ô soạn tin (`Ctrl` + `V`).",
                            "**Kéo** file từ máy tính **thả** vào cửa sổ Uway Chat.",
                        ],
                    },
                    {
                        type: "text",
                        text: "Trong lúc tải, một thanh màu xanh cho biết đã tải được bao nhiêu. Bấm **Hủy** nếu chọn nhầm. Tải xong, bấm **Gửi** như tin nhắn thường. Ảnh sẽ hiện ngay trong tin, file khác hiện thành link để tải về.",
                    },
                    {
                        type: "tip",
                        text: "Mỗi file có giới hạn dung lượng do công ty đặt. File quá lớn sẽ hiện thông báo màu đỏ.",
                    },
                ],
            },
        ],
    },
];
