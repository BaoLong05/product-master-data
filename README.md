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

Cần .NET 10 SDK, Bun 1.3+, Docker Desktop. Bản phát triển chạy được **cùng lúc** với server văn phòng trên cùng một máy, và hoàn toàn tách rời nó:

| | Server văn phòng (`start-lan.cmd`) | Bản phát triển (`dev.cmd`) |
|---|---|---|
| `.env` | `.env.example` | `.env.dev.example` |
| Docker (project / container) | `product-master-data` / `product-master-data-postgres` | `pmd-dev` / `pmd-dev-postgres` |
| PostgreSQL | cổng 15432, `product_master_data_v2` | cổng 15433, `product_master_data_dev` |
| Web | `https://<IP>:8443` (cả mạng LAN) | `http://localhost:5173` → API `https://localhost:8444` (chỉ máy này) |
| Ảnh | `C:\ProductMasterData\photos` | `.local/photos` |

```powershell
dev.cmd        # lần đầu tự tạo .env từ .env.dev.example, bật database dev, tạo tài khoản dev, mở 2 cửa sổ API + web
```

Tài khoản bản dev nằm trong `.local/TAI-KHOAN-DEV.txt`.

**Dùng chung database của server:** nếu `.env` của thư mục dev là bản của server (không có `COMPOSE_PROJECT_NAME`), `dev.cmd` không tạo database riêng mà làm việc thẳng trên database và thư mục ảnh của server (dữ liệu thật, đăng nhập bằng tài khoản của server). Container của server phải đang chạy; `dev.cmd` không bật hay sửa nó. Vì mỗi bản có project Docker riêng, `bun run db:down` (hay `docker compose down -v`) ở thư mục dev chỉ xóa database dev.

Quy trình: làm và thử trên bản dev → commit vào nhánh tính năng → merge vào `develop` → trên thư mục của server, `git pull` nhánh `develop` rồi chạy `start-lan.cmd`.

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
