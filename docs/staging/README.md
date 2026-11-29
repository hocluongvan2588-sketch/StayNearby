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
2. Mở `02-app-role.sql`, thay `<SET_A_STRONG_PASSWORD>`, Run. (Nếu tên database **không** phải `postgres`, sửa dòng `GRANT CONNECT ON DATABASE postgres` cho khớp.) Kỳ vọng ở câu verify cuối: `rolsuper=false`, `rolbypassrls=false`, `can_truncate=false`, `can_create=false`.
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
| `02-app-role.sql` | `app_rw`: `rolsuper=false`, `rolbypassrls=false`, `can_truncate=false`, `can_create=false`, `can_select/insert=true` |
| `03-verify.sql` | **13/13 PASS** |
| `04-rollback.sql` → 22 dòng, rồi chạy lại `01`+`02` | về **27** dòng, mọi câu lệnh idempotent |
| `npm run db:seed` + `scripts/p9c-verify.ts` trên DB vừa migrate | **37/37 PASS** — code mới chạy được trên schema do bộ SQL này tạo ra |

Đó là lý do em tin bộ file này chạy được trên staging 17.12 (17 > 16, không dùng tính năng riêng của major nào).
