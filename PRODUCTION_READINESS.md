# Production Readiness Checklist

Sổ theo dõi các điểm phải xử lý trước khi vận hành chính thức. Không phải danh sách tính năng.
Mỗi dòng ghi rõ trạng thái, phụ thuộc và phase dự kiến, để không có hạng mục nào bị bỏ quên khi deploy.

Cập nhật lần cuối: **P6** (End-to-End Testing & Production Readiness). Chi tiết bằng chứng: `REPORT_P6_production_readiness.md`.

## 1. Scheduler và retry (từ P3, rà lại ở P6)

| # | Hạng mục | Hiện trạng | Rủi ro nếu bỏ qua | Cách xử lý | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| S1 | Cron chỉ chạy daily (Hobby) | Mốc rơi sau 02:15 UTC bị trễ tới 23,3 giờ (đo thực tế ở P3) | Khách nhận nhắc nhận phòng / trả phòng muộn, giảm giá trị chăm sóc | Đổi `vercel.json` sang hourly khi lên gói trả phí, hoặc chấp nhận trễ và ghi rõ trong cam kết dịch vụ | **Chặn go-live** (quyết định kinh doanh) |
| S2 | Cửa sổ gửi mốc (windowHours) | Đã có, mốc quá hạn thành `expired`, không gửi muộn | Nếu cấu hình window quá hẹp trên production thì nhiều mốc bị `expired` | Đối chiếu bảng window ở P3 với giờ địa phương từng thị trường | Chờ rà trước go-live |
| S3 | Retry provider email | 5 phút, 30 phút, tối đa 3 lần, sau đó `failed` và hiện ở Admin | Hộp thư khách mất thông báo nghiệp vụ nếu provider lỗi kéo dài | Bật cảnh báo khi số `failed` trong 24 giờ vượt ngưỡng (P6 để ở backlog P1) | Đã có retry, chờ alerting |
| S4 | Kênh gửi | Hiện chỉ email (Resend hoặc ghi DB khi chưa có key) | Khách ít đọc email có thể bỏ lỡ mốc nhận phòng | Bổ sung kênh phụ (Zalo/WhatsApp) sau khi có pháp lý và mẫu tin | Ngoài phạm vi P1–P6 |
| S5 | Chống gửi trùng khi mở rộng hạ tầng | Dedupe key + claim `pending AND attempts < 3` ở DB; P6 đã test cron chạy 2 lần → 0 bản ghi trùng | Hai worker chạy song song có thể gửi 2 lần nếu bỏ claim | Giữ claim trong mọi scheduler mới, load test trước go-live | Đã test idempotency |
| S6 | Ưu tiên khi một lượt có nhiều mốc | Nghiệp vụ không bao giờ bị suppress; chăm sóc/gợi ý nhường chỗ, lý do ở `last_error` | Nếu đảo logic này, thông báo quan trọng có thể bị bỏ | Có test riêng ở P3, phải giữ khi refactor | Đã chốt |
| S7 | Cron có xác thực | P6: mọi endpoint cron bắt buộc `Authorization: Bearer $CRON_SECRET`, so sánh constant-time; production thiếu secret → 503 (fail-closed) | Endpoint sweep công khai bị gọi tự do | Đặt `CRON_SECRET` khi deploy | **Đã sửa ở P6** |
| S8 | Giải phóng hold hết hạn | P6: không còn phụ thuộc cron daily — lazy release ở mọi điểm đọc/ghi inventory + sweep on-demand | Phòng bị khoá thêm tới ~24 giờ sau khi phiên thanh toán hết hạn | Giữ nguyên cơ chế lazy release; cron chỉ là lưới an toàn | **Đã sửa + có test** |

## 2. Dữ liệu và migration

| # | Hạng mục | Hiện trạng | Cách xử lý | Trạng thái |
| --- | --- | --- | --- | --- |
| D1 | Migration 0018–0021 | Mới chạy local/PGlite | Review DDL, backup, apply 0020 → 0021 theo cửa sổ bảo trì, có rollback plan | Chờ duyệt |
| D2 | Dữ liệu demo | Chỉ tồn tại trong seed và script local; P6 khoá cứng: `NODE_ENV=production` → `allowDemoSeed=false`, `autoMigrate=false` (có test) | Không chạy script demo trên production | **Đã khoá bằng code** |
| D3 | Ảnh bên thứ ba | Đã ghi cờ ở báo cáo trước | Thay bằng ảnh có license trước go-live | Chờ |
| D4 | RLS cho PostgREST | P6 thêm `0021_rls_hardening.sql`: bật RLS mọi bảng `public` (deny-all, không policy), revoke grant `anon`/`authenticated`, chặn default privileges. Preflight: 79/79 bảng | Apply 0021 và chạy câu verify trong file migration | **Đã sửa, chờ apply** |
| D5 | Bootstrap DB khi deploy | P6: production không tự migrate/seed; thiếu bảng → lỗi `DB_NOT_MIGRATED` rõ ràng thay vì chạy nửa vời | Set `DB_AUTO_MIGRATE=0` (mặc định ở production) và chạy `npm run db:migrate` như bước deploy | **Đã sửa** |
| D6 | Health probe | P6: `/api/health` kiểm tra schema đã migrate, trả 503 khi DB chưa sẵn sàng; không lộ secret/PII | Dùng làm health check của nền tảng deploy | **Đã sửa + có test** |

## 3. Tài khoản và tích hợp

| # | Hạng mục | Hiện trạng | Cách xử lý | Trạng thái |
| --- | --- | --- | --- | --- |
| I1 | Google / Apple OAuth | Có scaffold, thiếu credentials | Anh cung cấp credentials, kiểm tra redirect URI production | Chờ |
| I2 | Resend API key và domain gửi | Chưa cấu hình trên production | Xác thực domain, kiểm tra SPF/DKIM, gửi thử tới Gmail/Outlook | Chờ |
| I3 | `CRON_SECRET` | Dev để trống, production bắt buộc | Đặt secret; request không Bearer bị 401/503 đã có test | Chờ đặt secret |
| I4 | Webhook auth + idempotency | Stripe: verify HMAC signature; VietQR: token so sánh constant-time. Cả hai dựa trên state machine `payment_transactions` nên webhook lặp không tạo giao dịch/hoá đơn thứ hai (có test) | Đặt `STRIPE_WEBHOOK_SECRET`, `VIETQR_WEBHOOK_TOKEN` | **Đã sửa + có test** |
| I5 | Thanh toán thiếu / đến muộn | P6: ghi `underpayment` vào metadata, chuyển giao dịch sang `failed`/`refunded`, tạo `refund_requests` + notification, trả webhook 200 (không treo tiền, không retry vô hạn) | Đối soát refund queue hằng ngày | **Đã sửa + có test** |

## 4. Vận hành

| # | Hạng mục | Cách xử lý | Trạng thái |
| --- | --- | --- | --- |
| O1 | Admin xử lý giao dịch lỗi | Dùng tab Delivery Issues + Retry, có audit | Đã có công cụ |
| O2 | Phân quyền Guest/Host/Admin | P6 có test phân quyền chéo (guest khác, host khác, admin thiếu quyền); regression mỗi phase | **Đã test** |
| O3 | Backup dữ liệu | Chốt lịch backup + diễn tập restore trước go-live (PITR của Postgres/Supabase) | Chờ |
| O4 | Đối soát payment/invoice/refund | Preflight kiểm tra: `guest_total <> rent + fee`, extension `total <> rent + fee`, extension invoice thiếu, extension xác nhận mà chưa có giao dịch paid — hiện 0 lỗi | **Đã có kiểm tra tự động** |
| O5 | Error monitoring | Hiện chỉ log server + redaction PII (`redactForLog`). Chưa có Sentry/alert | Bổ sung Sentry + alert webhook 5xx, `failed` notification, preflight fail (backlog P1) |
| O6 | Bảo vệ PII | P6: log API lỗi được redact email/số điện thoại/số thẻ; PII không nằm trong response public; admin xem dữ liệu qua quyền `*_view` | **Đã sửa** |
| O7 | Định dạng ngôn ngữ – tiền – ngày | P6 thống nhất một formatter ngày (`formatStayDateLabel`, `formatDateTimeLabel`), không còn ISO thô trên Guest/Host/Admin; tiền luôn `Intl` với ký hiệu theo preference | **Đã sửa + có kiểm tra E2E** |

## 5. Hiệu năng

| # | Hạng mục | Cách xử lý | Trạng thái |
| --- | --- | --- | --- |
| P1 | Sweep journey theo số booking | Giới hạn 200 booking/lượt, 100 row gửi/lượt; đo lại khi >500 booking đang hoạt động | Chờ đo tải trên staging Postgres |
| P2 | Dashboard host nhiều chỗ ở | Đo khi một chủ có >20 chỗ, bổ sung index nếu cần | Chờ đo tải |
| P3 | Index inventory/notification | Đã có `idx_room_lock_date`, `idx_booking_notifications_pending`, unique `(room_id, stay_date)`; P6 không thêm index mới | Đo `EXPLAIN (ANALYZE)` trên staging |

## 6. Kiểm thử trên PostgreSQL/Supabase staging

PGlite chỉ là Postgres nhúng một tiến trình: không kiểm chứng được transaction isolation, row lock, deadlock, RLS của PostgREST hay hành vi migration trên dữ liệu lớn.

| # | Hạng mục | Cách làm (không tạo hạ tầng trả phí) | Trạng thái |
| --- | --- | --- | --- |
| T1 | Postgres 16 local bằng Docker | `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=... postgres:16`, set `DATABASE_URL`, chạy `npm run db:migrate` rồi `npm test` | Chờ anh duyệt |
| T2 | Concurrency/locking | 2 tiến trình song song cùng giữ 1 unit: kỳ vọng 1 thắng, 1 nhận `sold-out`; kiểm tra `FOR UPDATE` không deadlock, timeout hợp lý | Chờ |
| T3 | RLS trên PostgREST | Dùng Supabase **free tier** project staging: `supabase db push`, gọi anon key vào `/rest/v1/bookings` → phải 0 row/permission denied với 79/79 bảng | Chờ |
| T4 | Migration idempotent + rollback | Chạy lại 0020/0021 lần 2 (không lỗi), chạy rollback đã ghi trong báo cáo P6, rồi apply lại | Chờ |
| T5 | Backup/restore drill | `pg_dump` → xoá schema → restore → preflight phải 0 fail | Chờ |
| T6 | Đo tải | Seed 500 booking + 1 host 25 chỗ, đo p95 trang `/host`, `/admin`, sweep journey | Chờ |
