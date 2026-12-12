# Kiến trúc v2

## Thành phần

```text
Điện thoại / máy tính (trình duyệt, cùng mạng LAN)
        │ HTTPS
ASP.NET Core (Kestrel, Windows service) ── phục vụ frontend đã build (wwwroot) + /api
        │ Npgsql + Dapper                  │ file
PostgreSQL 17 (Docker, chỉ 127.0.0.1)      Thư mục ảnh (Photos:Root)
```

Một ứng dụng, một project backend. Không có tầng Domain/Application/Infrastructure riêng: mỗi tính năng tự chứa endpoint, kiểm tra dữ liệu và SQL.

```text
src/ProductMasterData.Api/
  Program.cs                 cấu hình: cookie auth, CSRF, rate limit, phục vụ frontend
  Common/                    lỗi chuẩn (Problem Details + code), audit, tiện ích chuỗi
  Database/                  migration runner + Migrations/NNNN_*.sql (nhúng vào dll)
  Features/
    Auth/                    đăng nhập, đăng xuất, đổi mật khẩu, kiểm tra phiên, create-admin
    Users/                   quản lý tài khoản (admin)
    Catalogs/                khách hàng, Product Type, Item Name, loại tiền
    Products/                danh mục, chi tiết, tạo/sửa/xóa, sinh mã, lịch sử
    Photos/                  lưu ảnh lên đĩa + bản xem/bản thu nhỏ, phục vụ ảnh
    Imports/                 đọc Excel (Open XML, không chạy công thức), nhập sheet DATA
    LegacyPhotos/            ghép ảnh tải từ Drive vào item (chạy nền)
frontend/src/
  api/                       kiểu dữ liệu, gọi API (CSRF), React Query hooks
  pages/                     Danh mục, Chi tiết, Nhập/Sửa, In ảnh lệnh, Tài khoản, admin/*
  components/, lib/          ô ảnh, bảng, định dạng số/ngày, quy tắc tên khách hàng
```

## Dữ liệu (xem `Database/Migrations/0001_initial.sql`)

- `products`: 27 cột của sheet DATA, có kiểu khi nghĩa rõ ràng (ngày, đúng/sai, số lượng, giá `numeric(18,4)` + `price_currency`). Dòng nhập từ Excel giữ toàn bộ giá trị gốc trong `legacy_source` (jsonb) và `legacy_row`, nên ô không hợp lệ không bị mất.
- `search_text`: cột sinh tự động, chữ thường bỏ dấu của mọi cột chữ, có index trigram → tìm "ep giua" ra "ÉP GIỮA".
- `customers` (tên, tiền tố mã, chữ cái Học), `product_types` (tên, mã loại), `item_names`, `currencies`.
- `product_photos`: `order` / `sample` (mỗi loại tối đa 1 ảnh hiện hành) và `legacy` (ảnh cũ). Chụp lại tạo ảnh mới, ảnh cũ được giữ.
- `code_counters`: số thứ tự cho mã tự sinh. `imports`: lịch sử nhập Excel. `audit_events`: nhật ký chỉ-ghi-thêm (trigger chặn sửa/xóa).
- `users`: tài khoản, vai trò `admin` | `staff`, `security_stamp` để thu hồi phiên.

Thay đổi schema: thêm file `Database/Migrations/0002_*.sql`; app tự áp dụng khi khởi động (khóa advisory, mỗi file một transaction). Không sửa file migration đã chạy trên máy server.

## Quy tắc nghiệp vụ

- **M.CODE** duy nhất. Để trống → `{tiền tố}-TMP-{ddMMyy}-{NN}` (giờ Việt Nam). Mã nhập tay không được trùng với bất kỳ dòng nào (kể cả dòng đã xóa, dòng cũ trùng). Unique index một phần chừa riêng các dòng cũ bị trùng (`m_code_legacy_duplicate`), chỉ dòng nhập từ Excel mới có cờ này; đổi sang mã duy nhất thì cờ tắt.
- **Item Code** tự sinh `{tiền tố}-{mã loại}-{NNN}` khi có khách hàng và Product Type; số tiếp theo không bao giờ nhỏ hơn số lớn nhất đang có (kể cả mã nhập từ Excel). Chỉ admin sửa được.
- **Tiền tố** thuộc về khách hàng (danh mục), dùng chung cho cả 2 loại mã. Khách mới gõ trên form được tạo luôn, tiền tố gợi ý từ tên (bỏ CÔNG TY/CTY/TNHH/CP…).
- **Giá**: số tiền phải có loại tiền trong danh mục; tối đa 4 số lẻ; loại tiền không xóa được, chỉ ẩn.
- **Sửa**: phải gửi `version` đang có; lệch → `409 version_conflict`. Xóa là xóa mềm, chỉ admin.

## Đọc ảnh lệnh (OCR)

Chạy hoàn toàn trong trình duyệt (`frontend/src/ocr/`), không cần internet:

1. `quality.ts`: kiểm tra ảnh quá nhỏ (cạnh ngắn < 720 px), mờ (phương sai Laplacian < 150) hoặc quá tối.
2. `engine.ts`: tesseract.js (WebAssembly) đọc toàn trang ở 1600 px để tìm các nhãn in sẵn của mẫu.
   Engine và model tiếng Việt (`frontend/ocr-model/`, tessdata_fast) được server phục vụ ở `/ocr/`.
3. `match.ts` + `homography.ts`: RANSAC khớp nhãn tìm được với nhãn của ảnh tham chiếu (`templates.ts`),
   cần ít nhất 10 nhãn để nhận là một trong hai mẫu lệnh.
4. `readOrder.ts`: cắt và nắn thẳng từng vùng đã khoanh, làm phẳng sáng, đọc; nếu chưa chắc thì đọc thêm bản
   đen trắng đã xóa đường kẻ bảng rồi ghép từng dòng.
5. `fields.ts`: làm sạch theo từng ô (ngày, tên đĩa, Item Name), khớp khách hàng với danh mục (bỏ dấu, chấp nhận sai nhẹ).

Form chỉ điền ô còn trống (hoặc giá trị giữ lại từ mẫu trước), tô xanh ô đọc chắc, tô vàng ô cần kiểm tra,
và có nút “Bỏ kết quả đọc”. Thêm mẫu lệnh mới: chụp ảnh tham chiếu, tạo lại `templates.ts` (nhãn + vùng).

## Bảo mật

- Cookie phiên `HttpOnly`, `Secure`, `SameSite=Strict`; mỗi request kiểm tra tài khoản còn hoạt động và `security_stamp` khớp (đăng xuất, đổi mật khẩu, đổi vai trò, khóa tài khoản → các phiên cũ hết hiệu lực).
- Mọi request ghi (`POST/PUT/DELETE /api/*`) phải có header `X-CSRF-TOKEN`.
- Đăng nhập giới hạn 5 lần/phút/IP (`Auth:LoginAttemptsPerMinute`). Mật khẩu băm bằng PasswordHasher của ASP.NET Core Identity.
- Mặc định mọi endpoint yêu cầu đăng nhập; quản trị yêu cầu vai trò admin.
- Sắp xếp/lọc chỉ theo danh sách cột cố định (`ProductFields`); chuỗi tìm kiếm được escape ký tự `%`, `_`.
- Excel: không chạy công thức/macro/liên kết; link trong `=IMAGE(...)` chỉ lưu dạng chữ, server không bao giờ tải link ngoài. Frontend chỉ cho bấm link `http/https`.
- Ảnh: chỉ nhận JPEG/PNG/WebP giải mã được; phục vụ qua endpoint có đăng nhập, đường dẫn luôn nằm trong `Photos:Root`. Quét ảnh cũ chỉ trong `Photos:ImportRoot`.

## Kiểm thử

- Backend: `tests/ProductMasterData.Api.Tests` chạy app thật (WebApplicationFactory) trên database PostgreSQL tạm: đăng nhập/phân quyền/CSRF, sinh mã kể cả khi nhiều người lưu cùng lúc, trùng M.CODE, giá, tìm kiếm, ảnh, nhập Excel, đồng bộ ảnh cũ.
- Frontend: Vitest + Testing Library kiểm tra hành vi (form nhập, danh mục, đăng nhập, định dạng số/ngày), không kiểm tra CSS.
