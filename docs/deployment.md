# Cài đặt lên máy server (Windows)

Máy server là một máy Windows trong công ty, bật suốt giờ làm việc. Điện thoại và máy tính khác truy cập qua wifi/LAN bằng HTTPS. Không mở ra internet.

## Chạy thử nhanh trong mạng nội bộ

Double-click `start-lan.cmd` ở thư mục gốc repo (hoặc `start-lan.cmd 172.16.11.181` để chỉ định IP). Script làm hết các bước bên dưới cho bản dùng thử: khởi động PostgreSQL, tạo database v2, build, chép vào `C:\ProductMasterData\server`, tạo chứng chỉ HTTPS cho IP máy, mở cổng 8443 (Windows hỏi quyền Administrator), tạo tài khoản `admin` và `nhanvien` với mật khẩu ngẫu nhiên lưu ở `C:\ProductMasterData\TAI-KHOAN-DUNG-THU.txt`, rồi mở server trong một cửa sổ riêng. Chạy lại an toàn; lần sau chỉ build và khởi động lại server.

Điện thoại sẽ cảnh báo chứng chỉ; để hết cảnh báo, cài `C:\ProductMasterData\cert\ThuVienMau-CA.cer` làm chứng chỉ CA trên điện thoại (cách cài ở mục 4).

## 1. Chuẩn bị máy

1. Cài **Docker Desktop** (bật "Start Docker Desktop when you sign in"), **.NET 10 ASP.NET Core Runtime** (Hosting Bundle) và **Bun** (chỉ cần trên máy build).
2. Đặt IP cố định cho máy server (đặt trước DHCP trên router), ví dụ `192.168.1.50`.
3. Tạo thư mục:
   - `C:\ProductMasterData\server` — chương trình
   - `D:\ProductPhotos` — ảnh (`Photos:Root`)
   - `D:\DriveExport` — nơi chép ảnh tải từ Google Drive (`Photos:ImportRoot`)
   - `E:\Backup\ProductMasterData` — sao lưu (nên là ổ khác hoặc ổ ngoài)

## 2. Database

Trong thư mục repo:

```powershell
copy .env.example .env     # đặt POSTGRES_PASSWORD dài, ngẫu nhiên
bun run db:up
```

Máy đã chạy bản 1 (database `product_master_data` có sẵn): giữ nguyên `.env`, chạy thêm `bun run db:create-v2` để tạo database `product_master_data_v2`. Bản 2 không dùng chung database với bản 1 (app sẽ báo lỗi nếu trỏ nhầm). Dữ liệu cũ được đưa vào bằng chức năng **Nhập Excel**.

PostgreSQL chỉ nghe trên `127.0.0.1:15432`; không mở cổng này ra mạng.

## 3. Build và cấu hình

Trên máy có mã nguồn:

```powershell
bun install
bun run publish            # ra thư mục publish\server
```

Chép `publish\server\*` vào `C:\ProductMasterData\server` và thư mục `scripts` vào `C:\ProductMasterData\scripts`, rồi tạo `C:\ProductMasterData\server\appsettings.Production.json` (file này chứa mật khẩu, không commit):

```json
{
  "ConnectionStrings": {
    "Postgres": "Host=127.0.0.1;Port=15432;Database=product_master_data_v2;Username=product_master_data;Password=<POSTGRES_PASSWORD>"
  },
  "Photos": { "Root": "D:\\ProductPhotos", "ImportRoot": "D:\\DriveExport" },
  "Kestrel": {
    "Endpoints": {
      "Https": {
        "Url": "https://0.0.0.0:8443",
        "Certificate": {
          "Path": "C:\\ProductMasterData\\cert\\server.pem",
          "KeyPath": "C:\\ProductMasterData\\cert\\server-key.pem"
        }
      }
    }
  }
}
```

## 4. Chứng chỉ HTTPS cho mạng nội bộ

Trình duyệt điện thoại chỉ cho đăng nhập an toàn (cookie Secure) và dùng camera ổn định qua HTTPS, nên máy server cần một chứng chỉ mà điện thoại tin cậy. Cách đơn giản là tạo một CA riêng bằng [mkcert](https://github.com/FiloSottile/mkcert):

```powershell
mkcert -install                                   # tạo CA riêng trên máy server
mkdir C:\ProductMasterData\cert
cd C:\ProductMasterData\cert
mkcert -cert-file server.pem -key-file server-key.pem 192.168.1.50 localhost
mkcert -CAROOT                                    # thư mục chứa rootCA.pem
```

Cài `rootCA.pem` lên **mỗi điện thoại một lần** (gửi file qua Zalo/USB):

- **Android**: Cài đặt → Bảo mật → Mã hóa & thông tin xác thực → Cài đặt chứng chỉ → Chứng chỉ CA → chọn `rootCA.pem`.
- **iPhone**: mở file → Cài đặt → Đã tải hồ sơ → Cài đặt; sau đó Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng nhận → bật cho CA vừa cài.

Giữ `rootCA-key.pem` (trong thư mục CAROOT) bí mật; không gửi file này đi.

## 5. Mở tường lửa và chạy như dịch vụ

PowerShell (Run as Administrator):

```powershell
New-NetFirewallRule -DisplayName "Thu vien mau (HTTPS)" -Direction Inbound -Protocol TCP -LocalPort 8443 -Action Allow -Profile Private

cd C:\ProductMasterData\server
$env:ASPNETCORE_ENVIRONMENT = "Production"
.\ProductMasterData.Api.exe create-admin admin "Quản trị"     # tạo admin đầu tiên, nhập mật khẩu

New-Service -Name ProductMasterData -DisplayName "Thư viện mẫu" -BinaryPathName "C:\ProductMasterData\server\ProductMasterData.Api.exe" -StartupType Automatic
sc.exe failure ProductMasterData reset= 0 actions= restart/60000/restart/60000/restart/60000
Start-Service ProductMasterData
```

Dịch vụ tự khởi động lại nếu Docker chưa sẵn sàng lúc bật máy. Mở `https://192.168.1.50:8443` trên điện thoại để kiểm tra; `https://192.168.1.50:8443/health` trả `{"status":"ok"}` khi kết nối được database.

## 6. Đưa dữ liệu cũ vào

1. Đăng nhập bằng admin → **Cấu hình**: kiểm tra Product Type (mã loại), loại tiền.
2. **Nhập Excel**: chọn file Sample_Input_Form.xlsx → xem trước (số dòng, dòng trùng M.CODE, dòng trống bỏ qua, ô không hợp lệ) → Nhập.
3. Tải toàn bộ thư mục ảnh trên Google Drive về `D:\DriveExport\...` → **Ảnh cũ** → nhập đường dẫn thư mục → Quét thử → Gắn ảnh. Việc gắn ảnh chạy nền trên server; có thể rời trang. Quét lại lần nữa an toàn: ảnh đã gắn được bỏ qua.

## 7. Sao lưu

Tạo tác vụ hằng đêm trong Task Scheduler (chạy dù không đăng nhập):

```powershell
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument '-ExecutionPolicy Bypass -File C:\ProductMasterData\scripts\backup.ps1 -BackupRoot E:\Backup\ProductMasterData -PhotoRoot D:\ProductPhotos'
$trigger = New-ScheduledTaskTrigger -Daily -At 22:30
Register-ScheduledTask -TaskName "ProductMasterData backup" -Action $action -Trigger $trigger -RunLevel Highest
```

`scripts\backup.ps1` ghi file `pg_dump` (giữ 30 bản gần nhất) và chép thêm ảnh mới sang thư mục sao lưu.

**Khôi phục** (dừng dịch vụ trước):

```powershell
Stop-Service ProductMasterData
docker cp E:\Backup\ProductMasterData\database\<file>.dump product-master-data-postgres:/tmp/restore.dump
docker exec product-master-data-postgres sh -c 'dropdb -U "$POSTGRES_USER" --if-exists product_master_data_v2 && createdb -U "$POSTGRES_USER" product_master_data_v2 && pg_restore -U "$POSTGRES_USER" -d product_master_data_v2 /tmp/restore.dump'
robocopy E:\Backup\ProductMasterData\photos D:\ProductPhotos /E
Start-Service ProductMasterData
```

Thử khôi phục vào một database khác (ví dụ `restore_test`) định kỳ để chắc bản sao lưu dùng được.

## 8. Cập nhật phiên bản

```powershell
Stop-Service ProductMasterData
# chép publish\server mới đè lên C:\ProductMasterData\server (giữ appsettings.Production.json)
Start-Service ProductMasterData
```

Migration mới (nếu có) tự chạy khi dịch vụ khởi động. Chạy sao lưu trước mỗi lần cập nhật.
