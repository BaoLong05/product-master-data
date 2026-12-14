# Product Master Data v2 — Thư viện mẫu

Web chạy trên một máy tính của công ty (máy server) để lưu, tra cứu và nhập dữ liệu mẫu (sample), thay cho Google Form + Google Sheet + Google Drive. Nhân viên dùng điện thoại trong cùng wifi để nhập mẫu và chụp 2 ảnh cho mỗi item (ảnh lệnh, ảnh mẫu); ảnh lưu vào một thư mục trên ổ đĩa của máy server.

- Thiết kế đã duyệt: [`docs/superpowers/specs/2026-12-10-product-master-data-v2-design.md`](docs/superpowers/specs/2026-12-10-product-master-data-v2-design.md)
- Cấu trúc code và quy tắc dữ liệu: [`docs/architecture.md`](docs/architecture.md)
- Cài đặt lên máy server, HTTPS cho điện thoại, sao lưu: [`docs/deployment.md`](docs/deployment.md)

## Stack

- ASP.NET Core / C# trên .NET 10 — một project chia theo tính năng (`src/ProductMasterData.Api/Features/*`), SQL viết tay với Dapper + Npgsql, migration SQL nhúng trong app.
- React 19 + TypeScript + Vite (Bun), React Router, TanStack Query/Table. Bản build được API phục vụ luôn.
- PostgreSQL 17 trong Docker Compose (chỉ mở cho máy server).

## Chạy khi phát triển

Cần .NET 10 SDK, Bun 1.3+, Docker Desktop.

```powershell
copy .env.example .env      # sửa POSTGRES_PASSWORD
bun install
bun run db:up
# Máy đã từng chạy bản 1: tạo thêm database cho bản 2
bun run db:create-v2

$env:ConnectionStrings__Postgres = "Host=127.0.0.1;Port=15432;Database=product_master_data_v2;Username=product_master_data;Password=<mật khẩu trong .env>"
dotnet run --project src/ProductMasterData.Api -- create-admin admin "Quản trị"   # tạo admin đầu tiên, nhập mật khẩu khi được hỏi
bun run dev:api            # API: https://localhost:8443 (tự áp dụng migration)
bun run dev:web            # cửa sổ khác: Vite, gọi API qua proxy /api
```

Ảnh khi phát triển lưu ở `.local/photos`, thư mục quét ảnh cũ là `.local/drive-export` (xem `appsettings.Development.json`).

## Lệnh

| Lệnh | Việc |
|---|---|
| `bun run check` | build + lint + test frontend, build + test backend |
| `bun run test:web` | test frontend (Vitest) |
| `bun run api:test` | test backend trên PostgreSQL thật (xem dưới) |
| `bun run publish` | build frontend vào API rồi `dotnet publish` ra `publish/server` |
| `bun run db:up` / `db:down` / `db:logs` | PostgreSQL trong Docker |

Test backend tạo một database tạm `pmd_test_*` cho mỗi lớp test rồi xóa đi. Mặc định dùng `Host=127.0.0.1;Port=15432;Username=postgres;Password=postgres`; đặt biến `PMD_TEST_POSTGRES` thành chuỗi kết nối có quyền `create database` (ví dụ user trong `.env`). Đặt thêm `PMD_SAMPLE_WORKBOOK` trỏ tới file Excel thật để chạy thử nhập toàn bộ file (file không được commit).

## Tình trạng

Đã có: đăng nhập (Admin / Nhân viên), danh mục dạng bảng 27 cột + giá + ảnh, tìm kiếm không dấu, lọc/sắp xếp theo cột, nhập mẫu trên điện thoại kèm 2 ảnh, mã M.CODE / Item Code tự sinh, giá theo danh mục loại tiền, in ảnh lệnh, lịch sử thay đổi, cấu hình danh mục, quản lý tài khoản, nhập Excel cũ, đồng bộ ảnh cũ từ Drive.

Chưa làm (theo thiết kế): OCR đọc ảnh lệnh.
