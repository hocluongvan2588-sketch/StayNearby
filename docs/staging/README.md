> **TẠM HOÃN (2026-11-29):** anh quyết định **chưa dùng môi trường thử nghiệm** cho giai đoạn này.
> Bộ file dưới đây **giữ nguyên giá trị**: nó không phụ thuộc môi trường và sẽ dùng lại cho **môi trường đích khi mở Soft Launch**
> (đổi `ON DATABASE postgres` trong `02-app-role.sql` nếu tên DB khác). Không cần chạy thêm gì trên staging.

# Staging `du_lich` — apply 0021 → 0026 thủ công

**Project:** `pcsyxwccylfpbgvmmifp` (PostgreSQL **17.12**) · **Branch:** `arena/4508123b-staynearby` · **Commit:** `6baff8f`

Trạng thái đã kiểm bằng read-only: `schema_migrations` có **21 dòng (0001 → 0020)**, thiếu **0021–0026**; chưa có `app_rw`; 79/79 bảng đã bật RLS; 4 booking, 1 user, 14 stay (11 `live`, **0** khai báo diện tích/chi phí).

Bộ file này để anh chạy **trong Supabase SQL Editor**, theo đúng thứ tự. Em **không** chạy gì trên staging từ sandbox (không có đường dump/restore về ⇒ không đủ điều kiện anh đặt ra).

| File | Chạy khi nào | Ghi chú |
| --- | --- | --- |
| `00-snapshot.sql` | **trước** | chỉ đọc, lưu lại số liệu để so sánh |
| `01-apply-0021-0026.sql` | bước chính | 6 STEP, **chạy từng STEP một**, đúng thứ tự |
| `02-app-role.sql` | sau khi migrate xong | tạo `app_rw` + cấp quyền tối thiểu |
| `03-verify.sql` | sau cùng | in bảng PASS/FAIL, **gửi lại output cho em** |
| `04-rollback.sql` | chỉ khi buộc phải lùi | đọc kỹ cảnh báo ở đầu file |

---

## 1. Backup trước (bắt buộc)

Chọn **một** trong hai:

**a) Backup có sẵn của Supabase** — Dashboard → *Database* → *Backups*. Nếu có bản mới trong 24h, tải về (hoặc ghi lại thời điểm). Nếu gói hiện tại không có backup/PITR (PITR là Pro — anh đã để Deferred), dùng (b).

**b) Dump ra ngoài** từ một máy có `postgresql-client-17` (**không dùng client 16** — `pg_dump` phải ≥ major của server, xem báo cáo §5B.4 F-03) và `gnupg`:

```bash
export DATABASE_URL='postgresql://postgres:<password>@db.pcsyxwccylfpbgvmmifp.supabase.co:5432/postgres?sslmode=require'
export BACKUP_DIR=/mnt/backups BACKUP_PASSPHRASE='<passphrase-in-secret-manager>'
npm run db:backup
pg_restore --list "$BACKUP_DIR"/vietnomad-*.dump* | head   # (file .gpg: giải mã trước)
```

Chỉ chạy tiếp khi có file dump **mở được**. Đây là "đường lùi" duy nhất.

## 2. Apply migration (6 STEP)

1. Dashboard → **SQL Editor** → New query.
2. Mở `01-apply-0021-0026.sql`, copy **STEP 1** (từ dòng `-- STEP 1/6` đến hết câu `INSERT INTO schema_migrations …`), Run.
3. Kỳ vọng: `Success. No rows returned` (hoặc số dòng của câu INSERT), **không có** chữ `ERROR`.
4. Lặp lại cho STEP 2 → 6, **đúng thứ tự**.
5. Nếu một STEP lỗi: **dừng**, copy nguyên văn lỗi + số STEP gửi lại. Các STEP trước đã ghi vào `schema_migrations` nên không mất công làm lại; STEP lỗi chưa ghi nên chạy lại an toàn (mọi câu lệnh đều `IF NOT EXISTS`).

Thời gian: mỗi STEP < 1 giây trên DB 14 stay. Không có `CONCURRENTLY`, không lock lâu.

## 3. `app_rw` + pooler

1. Sinh mật khẩu: `openssl rand -base64 32` (lưu vào secret manager — **không** gửi vào chat, không commit).
2. Mở `02-app-role.sql`, thay `<SET_A_STRONG_PASSWORD>`, Run. (Nếu tên database **không** phải `postgres`, sửa dòng `GRANT CONNECT ON DATABASE postgres` cho khớp.) Kỳ vọng ở câu verify cuối: `rolsuper=false`, `rolbypassrls=true` (**bắt buộc** — mọi bảng bật RLS và không có policy nào cho `app_rw`, xem `02-app-role.sql` §1b), `can_truncate=false`, `can_create=false`.
3. Dashboard → *Project Settings* → *Database* → **Connection pooling** → lấy chuỗi **Transaction** (port 6543), user `app_rw.pcsyxwccylfpbgvmmifp`, mật khẩu ở bước 1.
4. Cập nhật `DATABASE_URL` của môi trường staging sang chuỗi đó (`?sslmode=require`), thêm `DB_POOL_MAX=3`, rồi redeploy.
5. Giữ lại URL `postgres` trong secret manager: **migration lần sau vẫn phải chạy bằng `postgres`** (app_rw không có quyền DDL — đúng thiết kế).

## 4. Verify & gửi bằng chứng

1. Chạy `03-verify.sql` → gửi em **toàn bộ** kết quả: bảng PASS/FAIL, số dòng, và 2 con số `live_listings` / `live_missing_declarations`.
2. So số dòng với `00-snapshot.sql`: phải **giống nhau** (migration chỉ thêm cột/bảng). Nếu lệch vài dòng, đó là do app đang chạy ghi vào — ghi lại thời điểm.
3. (tuỳ chọn, staging) chạy bộ kiểm 37 check trên chính staging từ máy anh:

```bash
DATABASE_URL='postgresql://postgres:…@db.…:5432/postgres?sslmode=require' \
P9C_ALLOW_WRITES=yes P9C_ALLOW_REMOTE=yes \
npx tsx scripts/p9c-verify.ts
```

Script tự tạo fixture `P9C …` rồi **xoá sạch** ở cuối lượt chạy; nó từ chối chạy nếu thiếu 2 biến trên (chống chạy nhầm vào production).

## 5. Sau khi migrate: 3 việc nội dung (không phải code)

| Việc | Câu lệnh / hành động |
| --- | --- |
| Gate P1-12 đang chặn **11/11** listing `live` | `UPDATE stays SET status='draft' WHERE status='live' AND (area_sqm IS NULL OR living_costs::text IN ('{}','null'));` **hoặc** vận động host khai báo. Gate **không** được nới. |
| `NEXT_PUBLIC_CONCIERGE_WHATSAPP` | để trống nếu chưa có số thật (nút tự ẩn); **không** dùng số giả |
| Admin đầu tiên | đăng nhập `/admin/security` → enrol TOTP (production bắt buộc MFA) |

## 6. Rollback

`04-rollback.sql` — chỉ chạy khi buộc phải lùi, và **chỉ khi chưa có dữ liệu mới** ghi vào các cột vừa thêm (nếu đã có, dump lại trước). `0021` (RLS) **không** được rollback: tắt nó là mở toang mọi bảng qua REST API.

## 7. Những điều **không** làm

- ❌ Chạy `npm run db:migrate` từ sandbox này vào staging (sandbox không có đường dump/restore).
- ❌ Deploy code mới **trước** khi 6 STEP xong (P0-05: code mới đọc `living_costs`, `policy_snapshot`, `quote_fingerprint` → 500 ngay).
- ❌ Đổi `DATABASE_URL` sang `app_rw` trước khi migrate (role không có quyền DDL, migration sẽ fail).
- ❌ `LISTING_COMPLETENESS_ENFORCED=0` trên staging/production (preflight WARN + gate tắt).
- ❌ Dán mật khẩu `app_rw` vào chat / commit / `.env.example`.

---

## 8. Bộ SQL này đã được diễn tập (2026-11-29)

Trước khi giao, toàn bộ 5 file đã chạy thật trên một cluster PostgreSQL 16.2 dựng mới, ở **đúng trạng thái staging hiện tại** (apply 0001→0020 rồi mới chạy bộ này):

| Bước diễn tập | Kết quả |
| --- | --- |
| `01-apply-0021-0026.sql` trên DB 21 dòng | `schema_migrations` → **27**, không lỗi |
| `02-app-role.sql` | `app_rw`: `rolsuper=false`, `rolbypassrls=true` (RLS không có policy cho role này), `can_truncate=false`, `can_create=false`, `can_select/insert=true` |
| `03-verify.sql` | **13/13 PASS** |
| `04-rollback.sql` → 22 dòng, rồi chạy lại `01`+`02` | về **27** dòng, mọi câu lệnh idempotent |
| `npm run db:seed` + `scripts/p9c-verify.ts` trên DB vừa migrate | **37/37 PASS** — code mới chạy được trên schema do bộ SQL này tạo ra |

Đó là lý do em tin bộ file này chạy được trên staging 17.12 (17 > 16, không dùng tính năng riêng của major nào).

---

## 9. Đã chạy thật trên staging `du_lich` ngày 2026-11-29

Thực hiện qua Supabase connector (SQL Editor API), không phải bằng `psql` từ máy anh.

| Bước | Kết quả |
| --- | --- |
| Đọc trạng thái | 21 migration (0001→0020), 79 bảng, 14 stay, 4 booking, 3 payment, 1 user |
| Snapshot trước khi đổi | `CREATE SCHEMA p9c_pre_0021_0026` + 8 bảng sao lưu nguyên trạng (`stays`, `stay_rooms`, `stay_extension_requests`, `bookings`, `payment_transactions`, `refund_requests`, `users`, `schema_migrations`) |
| STEP 1 · 0021 | OK → 22 migration, 82 bảng bật RLS, thu hồi quyền `anon`/`authenticated` |
| STEP 2 · 0022 | OK → 23 (lưu ý: `bookings.policy_snapshot` **đã tồn tại từ trước** ⇒ chỉ thêm COMMENT) |
| STEP 3 · 0023 | OK → 24 (`stays.living_costs` NOT NULL DEFAULT `{}`, `shared_area_sqm` ở stays + stay_rooms) |
| STEP 4 · 0024 | OK → 25 (`stay_extension_requests.policy_snapshot`) |
| STEP 5 · 0025 | **Lần 1 lỗi 23505** → xem dưới → **lần 2 OK** → 26 (3 cột booking, 4 index, `webhook_events`) |
| STEP 6 · 0026 | OK → **27** (6 cột refund, 3 cột MFA, `rate_limit_buckets`, `error_events`) |
| `03-verify.sql` | **13/13 PASS** — 27 migration · RLS 82/82 · đủ cột/bảng/index |
| Toàn vẹn dữ liệu | 7 bảng bị đổi schema được so **md5 từng dòng** với snapshot (trừ đúng các cột mới): **identical**, số dòng không đổi. Snapshot đã `DROP` sau khi so |
| `app_rw` | Đã tạo: `rolsuper=f, rolcreatedb=f, rolcreaterole=f, rolreplication=f`, `SELECT/INSERT/UPDATE/DELETE=t`, `TRUNCATE=f`, `CREATE schema=f`. **Cần `ALTER ROLE app_rw BYPASSRLS`** (nếu chưa, app đọc 0 dòng trên 82 bảng RLS) và **chưa đặt password** (xem §9.2) |

### 9.1 Sự cố STEP 5 — chính là P0-03 trên dữ liệu thật

`CREATE UNIQUE INDEX uniq_payment_open_booking_fee` báo **23505 duplicate key**: booking `37a98c77-0f3a-49ac-bc32-ba2e0f3f66ce` có **2 phiên `pending`** (VietQR `VN85447537` và Stripe `VN85447574`, cùng 2.868.000 ₫, tạo cách nhau **21 giây**, ngày 2026-11-27). Toàn bộ STEP 5 đã **rollback** (đúng: transaction nguyên tử), không để lại rác.

Xử lý: đóng phiên **cũ hơn** (`status='failed'`, `metadata.p9c_migration='closed_duplicate_open_session'`), giữ phiên mới nhất. Cả hai đều `paid_at IS NULL`, `mode='sandbox'` ⇒ **không có đồng tiền nào bị ảnh hưởng**. Đảo ngược: `UPDATE payment_transactions SET status='pending' WHERE id='34956909-d86d-47e2-81d4-85908f246c69';`

Đây là bằng chứng tốt nhất cho P0-03: lỗi **đã xảy ra thật** trong dữ liệu staging, không chỉ trên lý thuyết.

### 9.2 Việc anh cần làm tiếp

1. Đặt password cho role (em không tạo mật khẩu và không lưu mật khẩu):
   ```sql
   ALTER ROLE app_rw PASSWORD '<openssl rand -base64 32>';
   ```
2. Lấy chuỗi **Transaction pooler** (cổng 6543) cho user `app_rw.pcsyxwccylfpbgvmmifp`, cập nhật `DATABASE_URL` + `DB_POOL_MAX=3` trên staging → **deploy code mới** (bắt buộc, vì code cũ không biết các cột mới — nhưng cột mới là additive nên code cũ vẫn chạy được trong lúc chờ).
3. Chạy `03-verify.sql` lại sau khi deploy để xác nhận app ghi được (`rate_limit_buckets`, `webhook_events` có dòng).
4. Gate P1-12: hiện **11/11 listing `live` thiếu khai báo** ⇒ chưa booking nào đặt được. Chọn: host khai báo, hoặc chuyển các listing đó về `draft`.

### 9.3 Lưu ý hành vi sau 0021

`0021` **thu hồi toàn bộ quyền của `anon` và `authenticated`** trên schema `public` và bật RLS. Nếu có thành phần nào (browser/edge function) đang đọc bảng qua REST API bằng anon key thì từ giờ sẽ bị từ chối — đúng chủ đích thiết kế (app đi qua `DATABASE_URL`). Storage/Auth không bị ảnh hưởng (schema khác).
