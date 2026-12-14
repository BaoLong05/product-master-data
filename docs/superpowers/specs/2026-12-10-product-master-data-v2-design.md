# Product Master Data v2 — Bản thiết kế

Ngày: 2026-12-10 · Trạng thái: chờ duyệt

## 1. Mục đích

Thay Google Form + Google Sheet + Google Drive hiện tại bằng một web chạy trên máy tính của công ty (máy này làm server), dùng trong mạng wifi nội bộ để:

- lưu và tra cứu toàn bộ dữ liệu mẫu (sample) đang có trong sheet `DATA` (~14.800 dòng, 27 cột);
- nhập mẫu mới bằng điện thoại, chụp 2 ảnh cho mỗi item (ảnh lệnh + ảnh mẫu), ảnh lưu vào một thư mục trên ổ đĩa của máy server;
- sau này: tự đọc ảnh lệnh bằng OCR để điền form.

Bản v2 viết lại code hiện tại (đang dư thừa, khó mở rộng) nhưng giữ những phần nền đã làm tốt.

## 2. Mục tiêu / Không làm / Thất bại nếu

**Mục tiêu**
- Màn hình chính là bảng có đủ 27 cột, bên dưới là từng item; tìm kiếm, lọc, sắp xếp nhanh.
- Form nhập dùng tốt trên điện thoại, giống form hiện tại về trường và luật tự sinh mã.
- Mỗi item có đúng 2 ô ảnh: **ảnh lệnh** và **ảnh mẫu**; in lại được ảnh lệnh khổ A4.
- Có cột Giá: chọn loại tiền (danh mục do admin tự thêm) + nhập số tiền; không bắt buộc.
- M.CODE duy nhất với mọi dữ liệu nhập/sửa trên hệ thống; tự sinh khi để trống.
- Nhập toàn bộ dữ liệu cũ từ Excel; đồng bộ ảnh cũ từ thư mục tải về từ Drive.

**Không làm (ở v2)**
- OCR (làm ở giai đoạn sau; v2 chỉ chừa chỗ gắn).
- Nhập chi tiết bảng chỉ SOI/MASO/DENIER nhiều dòng — ảnh lệnh đã chứa đủ thông tin.
- Truy cập từ internet; hệ thống phân quyền chi tiết nhiều vai trò.

**Thất bại nếu**
- Hai item mới có cùng M.CODE hoặc mất ảnh đã chụp.
- Nhập liệu trên điện thoại chậm/khó hơn Google Form hiện tại (hiện ~12–15 giây/lần gửi).
- Dữ liệu cũ bị mất dòng hoặc bị âm thầm sửa giá trị khi nhập.

## 3. Ràng buộc

- Server là một máy Windows của công ty; điện thoại cùng wifi truy cập qua LAN.
- Stack giữ nguyên: ASP.NET Core (.NET 10), React + TypeScript + Vite (Bun), PostgreSQL 17 trong Docker.
- Đăng nhập dùng cookie bảo mật (Secure) → web phải chạy HTTPS trong LAN.
- Không tự tải link bên ngoài từ server (giữ nguyên tắc chống SSRF của bản cũ).

## 4. Các hướng đã cân nhắc

| Hướng | Đánh đổi | Kết quả |
|---|---|---|
| **A. Viết bản mới cùng stack, chia theo tính năng** | Tốn công lúc đầu, test viết lại; đổi lại code gọn, 27 cột khai báo một chỗ, có kiểu dữ liệu rõ | **Đã chọn** |
| B. Refactor dần trên code cũ | Rủi ro từng bước thấp, nhưng phải kéo theo nhiều test bám chi tiết cài đặt (test đọc CSS bằng regex…), khó gọn bằng A | Không chọn |
| C. Đổi sang stack khác nhẹ hơn | .NET chạy tốt trên Windows, phần bảo mật đã ổn → không có lợi | Không chọn |

Mang sang từ bản cũ: đăng nhập cookie + CSRF + giới hạn đăng nhập sai, nhật ký audit chỉ-ghi-thêm, chống ghi đè bằng `version`, lõi đọc Excel (Open XML, không chạy công thức).

## 5. Quyết định của chủ dự án

1. Chọn hướng A.
2. **Giá**: danh mục loại tiền cấu hình riêng, admin tự thêm; khi nhập chọn loại tiền rồi nhập số tiền; không bắt buộc.
3. **Ảnh**: chụp bằng điện thoại qua cùng wifi, ngay trên web; ảnh lưu vào thư mục trên ổ đĩa máy server.
4. **Mỗi item 2 ảnh**: 1 ảnh chụp rõ tờ lệnh (Lệnh Sample Glorytex hoặc Lệnh Sản Xuất), 1 ảnh chụp con mẫu ghim trên tờ lệnh.
5. **Form nhập** tương đối như form hiện tại; không nhập chi tiết bảng chỉ — cần gì thì xem/in lại ảnh lệnh.
6. **M.CODE** là mã duy nhất, tự sinh khi để trống (như bản test `ZZ-TMP-101226-01`).
7. **Dữ liệu cũ trùng M.CODE** (148 dòng): vẫn nhập hết; dữ liệu nhập mới từ hệ thống không được trùng.
8. **Ảnh cũ trên Drive**: chủ dự án tự tải toàn bộ về ổ đĩa; hệ thống có công cụ đồng bộ vào item.
9. **OCR** làm sau khi phần mềm xong; chỉ có 2 mẫu lệnh cần đọc.

## 6. Thiết kế

### 6.1 Dữ liệu

**`products`** — một dòng = một item.
- Khóa: `id` (uuid). Hệ thống: `created_at`, `updated_at`, `created_by`, `version`, `is_deleted`.
- Các trường nhập của form (có kiểu):
  - `entered_at` timestamptz — cột DATE, hệ thống tự ghi lúc lưu.
  - `customer_id` → `customers`; `customer_name` text (giữ tên gốc của dữ liệu cũ).
  - `customer_letter` text(2) — cột "Tên Công Ty Chữ Cái"/Học.
  - `item_name` text, `product_type_id` → `product_types`.
  - `m_code` text, `m_code_legacy_duplicate` bool.
  - `item_code` text, `disc_name` text (Tên Đĩa), `status` text (mặc định `Sample`).
  - `region` text (A/B/C, mặc định C), `sample_saved_date` date.
  - `internal_item`, `request`, `note` text.
  - `price_amount` numeric(18,4) null, `price_currency_id` → `currencies` null; ràng buộc: có số tiền thì phải có loại tiền.
- Các cột còn lại của Excel (chỉ hiển thị/sửa ở trang chi tiết, không có trên form nhập): `approved` bool null (KH Duyệt), `sample_order_ref` (Lệnh Sample/SX), `old_region`, `po`, `production_order_ref` (Lệnh SX PDF), `printed_at_text`, `soi`, `maso`, `denier`, `quantity` int null, `legacy_pic_url`.
- `legacy_source` jsonb — 27 giá trị gốc + số dòng Excel của dòng cũ, để truy vết và để không mất các giá trị không hợp lệ (vd 10 ô "Ngày lưu mẫu" sai: cột có kiểu để null, giá trị gốc nằm ở đây).

**Danh mục do admin cấu hình**
- `customers`: tên (duy nhất), **tiền tố mã** (vd `AS`, `ZZ`), chữ cái Học. Tiền tố dùng chung cho cả M.CODE và Item Code (hết lệch kiểu `CN-TMP…`/`CO-HT-089`; dữ liệu cũ có 843 dòng lệch, giữ nguyên).
- `product_types`: tên + mã loại dùng trong Item Code. Khởi tạo từ dữ liệu: Woven Label `WL`, Print Label `PL`, Heat Transfer `HTR`, Hangtag `HT`, Ruban Trắng `RBW`, Satin Trắng `SATW`, Sticker `ST`.
- `item_names`: danh sách Item Name (WOVEN LABEL, PRINT LABEL, HANGTAG…).
- `currencies`: mã, tên, đang dùng. Loại tiền đã có item dùng chỉ được ẩn, không xóa.

**`product_photos`**: `product_id`, `kind` (`order` | `sample` | `legacy`), đường dẫn tương đối, bản thu nhỏ, tên file gốc, kích thước, sha256, người chụp, thời điểm. Mỗi item tối đa 1 ảnh đang dùng cho `order` và 1 cho `sample`; chụp lại thì ảnh cũ chuyển sang trạng thái thay thế (không xóa ngay).

**`code_sequences`**: (`key`, `next_value`) — cấp số tự tăng an toàn khi nhiều người lưu cùng lúc (`UPDATE … RETURNING` trong cùng transaction lưu item).

**Định danh & audit**: giữ ASP.NET Identity + bảng audit chỉ-ghi-thêm của bản cũ.

### 6.2 Luật mã

- **M.CODE**
  - Để trống → tự sinh `<tiền tố khách>-TMP-<ddMMyy>-<NN>`, NN đếm theo (tiền tố, ngày).
  - Nhập tay được (mã của khách), hệ thống kiểm tra trùng.
  - Unique index một phần: `m_code` duy nhất cho mọi dòng **trừ** dòng `m_code_legacy_duplicate = true`. Khi tạo/sửa, M.CODE mới phải không trùng với **bất kỳ** dòng nào (kiểm tra trong ứng dụng + index). Sửa dòng cũ trùng sang mã duy nhất → cờ tự tắt.
- **Item Code**: tự sinh `<tiền tố khách>-<mã loại>-<NNN>`, NNN đếm theo (tiền tố, mã loại), bắt đầu sau số lớn nhất đang có trong dữ liệu cũ. Item Code không bắt buộc duy nhất (dữ liệu cũ có trùng).
- **Chữ cái Học**: chữ cái đầu của tên khách sau khi bỏ các từ CÔNG TY / CTY / TNHH / CP…; sửa tay được.

### 6.3 Ảnh

- **Chụp**: trên form và trang chi tiết có 2 nút "Chụp ảnh lệnh" / "Chụp ảnh mẫu", dùng `<input type="file" accept="image/*" capture="environment">` — mở camera gốc của điện thoại, chất lượng tốt nhất. Xem lại trước khi lưu, chụp lại được.
- **Lưu**: thư mục gốc cấu hình được (vd `D:\ProductPhotos`), cấu trúc `<năm>/<tháng>/<product-id>/<kind>-<thời điểm>.jpg`. Server xoay đúng chiều theo EXIF, giữ bản gốc, tạo bản thu nhỏ (~400px) cho bảng và bản xem (~1600px).
- **Xem**: ảnh chỉ phục vụ qua endpoint có đăng nhập, không mở thư mục ra web.
- **In**: trang chi tiết có nút "In ảnh lệnh" — trang in riêng, ảnh vừa khổ A4 kèm M.CODE / Item Code / khách hàng ở đầu trang.

### 6.4 Màn hình

1. **Đăng nhập.**
2. **Danh mục (bảng)**: đủ 27 cột + giá + ảnh thu nhỏ; ẩn/hiện cột (lưu theo người dùng); tìm nhanh toàn bảng; lọc theo cột; sắp xếp; phân trang; lọc nhanh "M.CODE trùng – cần kiểm tra", "Chưa có ảnh". Trên điện thoại hiển thị dạng danh sách gọn.
3. **Chi tiết item**: toàn bộ trường, 2 ảnh, in ảnh lệnh, lịch sử thay đổi, sửa.
4. **Nhập mới / Sửa** (ưu tiên điện thoại): các trường như form hiện tại + Giá + 2 ảnh; hiện trước M.CODE / Item Code sẽ được cấp; sau khi lưu có nút "Nhập mẫu tiếp".
5. **Cấu hình (admin)**: khách hàng & tiền tố, Item Name, Product Type & mã loại, loại tiền, tài khoản.
6. **Nhập Excel (admin)**: chọn file → xem trước + báo cáo (số dòng, dòng trùng M.CODE, ô ngày không hợp lệ) → xác nhận nhập.
7. **Đồng bộ ảnh cũ (admin)**: chọn thư mục ảnh tải từ Drive trên máy server → chạy thử → báo cáo khớp / nhiều ứng viên / không khớp → xác nhận.

### 6.5 Vai trò

- **Admin**: mọi thao tác.
- **Nhân viên**: xem, nhập mới, sửa, chụp ảnh, in. Không xóa, không cấu hình, không nhập Excel.

(Đề xuất của Claude, chủ dự án chưa xác nhận.)

### 6.6 Nhập dữ liệu cũ và đồng bộ ảnh cũ

- **Excel**: đọc sheet `DATA` theo tên cột. Chuyển kiểu có kiểm soát: ngày/giờ hợp lệ → cột có kiểu; không hợp lệ → null + giữ gốc trong `legacy_source`. Công thức `=IMAGE(...)` không chạy, chỉ trích link làm text. Khách hàng: tạo danh mục từ tên khác nhau (408 tên), tiền tố lấy từ Item Code phổ biến nhất của khách. Dòng trùng M.CODE: nhập cả, đặt `m_code_legacy_duplicate = true`. Giới hạn file nâng lên ≥ 50 MB (file hiện tại 9,2 MB). Nhập lại cùng file không tạo dòng đôi.
- **Ảnh cũ**: ghép theo tên file với cột "Lệnh Sample/SX" (vd `AS-WL-095_MPD_1.jpg`); không khớp thì thử theo Item Code. Item Code cũ có trùng nên ca nhiều ứng viên **không tự gắn**, đưa vào báo cáo để xử lý tay. Ảnh gắn với `kind = legacy`.

### 6.7 Cấu trúc code

- **Backend**: một project web ASP.NET Core chia thư mục theo tính năng (`Features/Products`, `Photos`, `Catalogs`, `Imports`, `Auth`), mỗi tính năng tự chứa endpoint + logic + DTO; EF Core DbContext dùng trực tiếp. Bỏ 4 tầng Domain/Application/Infrastructure/API vì tầng Application hiện rỗng. Định nghĩa 27 cột một chỗ để không lặp. **Lưu ý:** điều này khác `.hermes/product-master-data-engineering-standard.md`, cần cập nhật tài liệu đó nếu duyệt.
- **Frontend**: React Router, TanStack Query (gọi API), TanStack Table (bảng lớn), form tách component. Giao diện tiếng Việt.
- **Test**: backend test tích hợp với PostgreSQL thật (Testcontainers); frontend test hành vi (Vitest + Testing Library). Không viết test đọc CSS/TSX như chuỗi.
- **Repo**: nhánh mới `v2`; thêm `.gitattributes` để hết lỗi khác ký tự xuống dòng; tài liệu gom lại còn vài file.

### 6.8 Chạy trên máy server

- API phục vụ luôn frontend đã build → một địa chỉ duy nhất, vd `https://<tên-máy>.local:8443` hoặc theo IP LAN.
- HTTPS bằng chứng chỉ nội bộ (CA riêng); mỗi điện thoại cài chứng chỉ CA một lần (có hướng dẫn kèm).
- PostgreSQL trong Docker chỉ mở cho máy server; API chạy như Windows Service, tự khởi động.
- Sao lưu: hằng đêm `pg_dump` + sao chép thư mục ảnh sang ổ/thư mục khác (có tài liệu khôi phục).

### 6.9 Chừa chỗ cho OCR (giai đoạn sau)

Ảnh `order` đã lưu riêng; sau này thêm endpoint "đọc ảnh lệnh" trả về gợi ý cho từng trường, form điền sẵn và người nhập xác nhận trước khi lưu. Hai mẫu lệnh cần nhận dạng: Lệnh Sample Glorytex (song ngữ Việt–Hàn) và Lệnh Sản Xuất. Phần viết tay (bảng chỉ, ghi chú) dự kiến độ chính xác thấp.

## 7. Để người xây dựng tự quyết

- Thư viện xử lý ảnh (gợi ý SkiaSharp – MIT), cách tạo chứng chỉ nội bộ, chi tiết phân trang/index tìm kiếm (gợi ý `pg_trgm` cho tìm chuỗi con).
- Kích thước ảnh nén cụ thể, tên service, cổng.

## 8. Còn chờ chủ dự án xác nhận

- Vai trò Admin / Nhân viên (mục 6.5).
- Danh sách mã loại Product Type (mục 6.1) có đúng không.
- Gộp backend thành một project theo tính năng, khác engineering standard hiện tại (mục 6.7).
