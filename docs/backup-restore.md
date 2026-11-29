# Backup & restore (P9B P1-08)

Mức cam kết giai đoạn đầu (đã thống nhất với anh): **`pg_dump` tự động, mã hoá, lưu nơi độc lập với DB, có retention và kiểm thử restore thật**. PITR của Supabase (Pro) sẽ được đánh giá lại trước khi nhận giao dịch thật — chưa bật vì phát sinh chi phí.

## 1. Chạy backup

```bash
DATABASE_URL='postgres://app_rw:***@host:5432/postgres' \
BACKUP_PASSPHRASE='<chuỗi dài, lưu trong secret manager>' \
BACKUP_DIR='/mnt/backup-volume/vietnomad' \
npm run db:backup
```

- `pg_dump --format=custom` (khôi phục bằng `pg_restore`), **không** kèm owner/privilege để restore sang môi trường khác được.
- Mã hoá `gpg --symmetric --cipher-algo AES256` khi có `BACKUP_PASSPHRASE`. Không có passphrase → cảnh báo rõ ràng và file **không được** coi là bản backup hợp lệ để lưu ngoài máy.
- Kiểm tra artefact ngay sau khi ghi (giải mã thử / `pg_restore --list`), rồi mới ghi `backups/manifest.json`.
- Retention: `BACKUP_RETENTION_DAYS` (mặc định 14). File cũ hơn bị xoá kèm log.
- `BACKUP_DIR` phải trỏ tới **volume/ổ/bucket khác** với nơi chứa database. Cùng ổ với DB thì mất ổ là mất cả hai.

### Lịch chạy

| Môi trường | Cách chạy | Tần suất |
| --- | --- | --- |
| Staging | cron của máy chủ / GitHub Actions scheduled job | 02:00 UTC hằng ngày |
| Production | cron của máy chủ chạy app (hoặc runner ngoài) | 02:00 UTC hằng ngày, giữ 14 ngày |

Preflight (`npm run preflight -- --target=production`) coi manifest cũ hơn **26 giờ** là FAIL, nên một đêm backup lỗi sẽ chặn deploy kế tiếp thay vì im lặng.

## 2. Diễn tập restore (bắt buộc trước launch)

```bash
# 1) Tạo database scratch (không bao giờ restore đè production)
# 2) Khôi phục
RESTORE_CONFIRM=yes \
RESTORE_DATABASE_URL='postgres://postgres:***@host:5432/vietnomad_restore_drill' \
BACKUP_PASSPHRASE='<như trên>' \
npm run db:restore -- backups/vietnomad-20261201T020000Z.dump.gpg
```

Script từ chối chạy nếu `RESTORE_DATABASE_URL` trùng `DATABASE_URL`, và in ra số dòng của `bookings / payment_transactions / refund_requests / users / room_night_locks / schema_migrations` làm bằng chứng.

Sau khi restore, chạy thêm trên DB scratch:

```bash
DATABASE_URL='postgres://...vietnomad_restore_drill' npm run preflight
```

Kỳ vọng: migrations "applied" đủ, inventory âm = 0, overbook = 0, tổng tiền booking lệch = 0, refund thiếu bằng chứng = 0. Nếu preflight trên bản restore xanh thì bản backup dùng được thật.

## 3. Nhật ký diễn tập

| Ngày | File | Kết quả | Người thực hiện |
| --- | --- | --- | --- |
| *(chưa chạy — cần môi trường staging, chờ duyệt P9C)* | | | |

## 4. Khi cần khôi phục thật

1. Chọn bản backup gần nhất **trước** sự cố; xác nhận `sha256` khớp manifest.
2. Tạo database mới, restore vào đó, chạy preflight trên database mới.
3. Chỉ sau khi preflight xanh: đổi `DATABASE_URL` của app sang database mới (hoặc promote), rồi kiểm `/api/health`.
4. Ghi lại thời điểm mất dữ liệu (RPO = thời điểm backup gần nhất) và thông báo cho khách bị ảnh hưởng nếu có giao dịch trong khoảng đó.
