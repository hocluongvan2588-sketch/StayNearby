# REPORT P6 — End-to-End Testing & Production Readiness

**Trạng thái:** hoàn thành phần kiểm thử và sửa lỗi trên branch; **chưa merge, chưa deploy, chưa apply migration production** (theo yêu cầu).
**Branch:** `arena/60c80903-staynearby` (base `ebcdda3` = merge PR #34).
**Ngày:** 2026-11-29 · **Feature Freeze:** chỉ sửa lỗi + hoàn thiện nghiệp vụ đã thống nhất, không thêm tính năng.

---

## 1. Kết luận nhanh

| Câu hỏi | Trả lời |
| --- | --- |
| Hành trình Guest/Host/Admin có chạy end-to-end không? | **Có.** 22 kịch bản API-level (Guest 11, Host+Admin 11) + 34 kiểm tra UI thật trên trình duyệt, tất cả PASS. |
| 11 tình huống bất thường §4 có được xử lý? | **Có, 12/12 nhóm có test** (thêm nhóm "chuyển khoản thiếu" phát hiện trong P6). |
| Có lỗi nghiêm trọng phát hiện trong P6? | **Có 3 lỗi P0 về tiền** (thanh toán đến sau khi huỷ, chuyển khoản thiếu, extension trả thiếu) và 8 lỗi P1/P2. **Đã sửa hết**, đều có test hồi quy. |
| Toàn vẹn tiền – tồn phòng – trạng thái booking? | **Đạt trên PGlite.** Hoá đơn = phí online, sổ cái = hoá đơn, tổng khách = tiền mặt + phí, tồn phòng không âm, không overbook (preflight 0 fail). |
| Có thể go-live ngay? | **Chưa.** Xem §15: còn 5 hạng mục cấu hình/hạ tầng (secrets, backup drill, Postgres staging, cron cadence, email domain) — không phải lỗi code. |
| Đề xuất | **Go cho staging**, **No-Go cho production công khai** cho tới khi hết 5 hạng mục ở §15. |

---

## 2. Phạm vi & cách kiểm thử

| Lớp | Công cụ | Số lượng | Kết quả |
| --- | --- | --- | --- |
| Unit/integration (Vitest, PGlite thật) | `npx vitest run` | **37 file / 326 test** | **326/326 PASS** (~142s) |
| Trong đó P6 mới | 5 file | 11 + 11 + 15 + 3 + 7 = **47 test** | PASS |
| Type check | `npx tsc --noEmit` | toàn repo | **0 lỗi** |
| Lint | `npx eslint .` | toàn repo | **0 error**, 29 warning (không chặn) |
| Build production | `npm run build` | Next 16.4.6 Turbopack | **PASS** (`Compiled successfully`) |
| Preflight dữ liệu | `npx tsx scripts/preflight-check.ts` | 15 hạng mục | **10 pass · 5 warn · 0 fail** |
| E2E UI thật (Chromium headless) | `node scripts/screenshot-p6-e2e.cjs` | 34 kiểm tra + 11 ảnh | **34/34 PASS**, 0 page error |
| Migration | `npm run db:reset` | 0001 → 0021 (22 file) | PASS, chạy lại không lỗi |
| RLS | preflight | `public` schema | **79/79 bảng bật RLS** |

Thứ tự chạy lại (mọi bước đã chạy trong phiên này):

```bash
npm install
npm run db:reset                      # 0001..0021
npx tsx scripts/seed-p4-demo.ts && npx tsx scripts/seed-p5-demo.ts && npx tsx scripts/seed-p5b-demo.ts
npm run dev                           # cổng 3000
PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-p6-e2e.cjs
npx vitest run && npx tsc --noEmit && npx eslint . && npm run build
npx tsx scripts/preflight-check.ts
```

---

## 3. Danh sách chức năng đã có (P1 → P5B)

| Phase | Chức năng | Trạng thái |
| --- | --- | --- |
| P1 | Tách check-in/check-out thành state machine 2 phía (guest/host), audit, `stay_status` chuẩn (`upcoming → checked_in → checked_out`), không cho nhảy trạng thái | Đã merge (`4c03c57`) |
| P2 | My Trips theo 3 giai đoạn (Upcoming / In stay / Completed), outbox notification có retry, tab hành động đúng ngữ cảnh | Đã merge (`11483a6`) |
| P3 | Scheduler 9 mốc thông báo (nhắc nhận phòng, hỏi thăm, nhắc trả phòng, xin đánh giá…), tuỳ chọn nhận tin, admin retry, đo độ trễ thực tế | Đã merge (`0e037e8`, `0416418`) |
| P4 | Host Operations: việc hôm nay, 4 nhóm khách (đến / đang ở / đi / cần chăm sóc), hạn xử lý, phân quyền nhiều chỗ ở | Đã merge (`8cec15e`) |
| P5 | Admin Operations: hàng đợi ngoại lệ 10 nhóm, SLA, phân công, audit, chỉ can thiệp khi có ngoại lệ | Đã merge (`9906577`) |
| P5B | Stay Extension: báo giá → chủ duyệt → khách xác nhận giá → trả phí 12% → gia hạn, hoàn tiền khi quá hạn, admin ngoại lệ | Đã merge (`d2cda76`) |
| P0 (nền) | Booking + phí nền tảng online + hoá đơn + sổ cái; Stay Extras; Local Discovery; Community; Reviews; Support inbox; Auth | Có từ trước P1 |

---

## 4. Ma trận kiểm thử

### 4.1 Guest journey (14 hạng mục)

| # | Hạng mục theo yêu cầu §1 | Kịch bản kiểm chứng | Bằng chứng | KQ |
| --- | --- | --- | --- | --- |
| G1 | Tìm kiếm / chọn chỗ ở | Search theo ngày + số khách trả về ≥3 stay, có giá | `p6-guest-journey#1`, E2E "search returns stay cards" | PASS |
| G2 | Trang chi tiết + phòng đặt được | Detail hiển thị phòng, gói, phí nền tảng, tổng tiền | `p6-guest-journey#1`, E2E "booking CTA / platform fee" | PASS |
| G3 | Đăng ký / đăng nhập | Login 3 vai trò qua API thật rồi dùng session | E2E "guest/host/admin login", `auth-password.test` | PASS |
| G4 | Đặt phòng + trả phí nền tảng | Booking `intent` → session VietQR sandbox → xác nhận → giữ phòng, booking `confirmed`, hoá đơn + sổ cái | `p6-guest-journey#2`, `p6-money-integrity#1` | PASS |
| G5 | Yêu cầu dịch vụ bổ sung | `createGuestServiceRequest` → xuất hiện trong Host Operations đúng booking | `p6-guest-journey#3` | PASS |
| G6 | Thông báo xác nhận | Outbox tạo đúng 1 bản ghi cho booking, gửi sau commit | `p6-guest-journey#2`, `notification-outbox.test` | PASS |
| G7 | Cập nhật giờ đến | `recordArrivalInfo` (HH:MM) hiện ở host console | `p6-guest-journey#4` | PASS |
| G8 | Liên hệ chủ nhà | Tin nhắn vào đúng conversation của booking | `p6-guest-journey#4` | PASS |
| G9 | Nhận phòng 2 phía | Guest xác nhận → host xác nhận → `checked_in`, mỗi bên 1 thông báo, gọi lặp không nhân đôi | `p6-guest-journey#5` | PASS |
| G10 | Thông báo hỏi thăm sau nhận phòng | Mốc care tạo 1 notification, nội dung song ngữ | `p6-guest-journey#6` | PASS |
| G11 | Gửi yêu cầu hỗ trợ | Ticket gắn booking, hiện ở admin queue khi quá SLA | `p6-guest-journey#6`, `p6-host-admin-journey#6` | PASS |
| G12 | Khám phá địa phương / cộng đồng | Places + events theo destination, dùng được trong thời gian lưu trú | `p6-guest-journey#7` | PASS |
| G13 | Gia hạn + trả phí phát sinh | Quote → host duyệt → khách xác nhận giá → trả phí → `check_out`/`nights`/tổng tiền đổi đúng, milestone tính lại | `p6-guest-journey#8`, `p6-money-integrity#2` | PASS |
| G14 | Trả phòng + viết đánh giá | Host xác nhận trả phòng → booking `completed` → guest review → host trả lời | `p6-guest-journey#9`, `p6-host-admin-journey#4` | PASS |
| — | Hành trình sạch không sinh ngoại lệ | Sau G1–G14: admin queue **không** có item nào của booking này, task host tự sạch | `p6-guest-journey#10` | PASS |
| — | Cách ly dữ liệu | Guest khác không đọc/không hành động được trên booking, payment, host data | `p6-guest-journey#11`, `p6-resilience#12/#13` | PASS |

### 4.2 Host journey (8 hạng mục)

| # | Hạng mục §2 | Kịch bản | Bằn chứng | KQ |
| --- | --- | --- | --- | --- |
| H1 | Tiếp nhận booking | Booking đã trả phí xuất hiện **đúng 1 lần** trong ngày đến của host | `p6-host-admin-journey#1` | PASS |
| H2 | Chuẩn bị chỗ ở + xử lý dịch vụ bổ sung | Host xác nhận dịch vụ, đổi trạng thái request, khách thấy cập nhật | `p6-host-admin-journey#2` | PASS |
| H3 | Xác nhận nhận phòng | Host phía còn lại hoàn tất check-in, stay sang in-stay | `p6-host-admin-journey#2` | PASS |
| H4 | Hỗ trợ khách đang ở | Trả lời inbox, thấy arrival info, thấy yêu cầu dịch vụ | `p6-host-admin-journey#2`, `p6-guest-journey#4` | PASS |
| H5 | Duyệt / từ chối gia hạn | Duyệt → tạo **1** task; khách trả phí → task tự biến mất | `p6-host-admin-journey#3` | PASS |
| H6 | Xác nhận trả phòng + payout | Check-out đóng stay, payout status cập nhật, không còn task tồn | `p6-host-admin-journey#4` | PASS |
| H7 | Phản hồi đánh giá | Review của khách được chủ trả lời, hiển thị lại cho khách | `p6-host-admin-journey#4` | PASS |
| H8 | Không task trùng / không tồn sai trạng thái | 7 task trên màn hình host: không có 2 card trùng nội dung; task biến mất khi việc thật xong | E2E "no duplicate task card", `p6-host-admin-journey#1/#3` | PASS |

### 4.3 Admin journey (9 hạng mục)

| # | Hạng mục §3 | Kịch bản | Bằng chứng | KQ |
| --- | --- | --- | --- | --- |
| A1 | Giám sát booking | Stay bình thường **không** sinh item nào trong queue | `p6-host-admin-journey#5` | PASS |
| A2 | Khách không nhận được phòng | Ticket smart-lock → 1 item `checkin_blocked`, severity urgent, SLA breached | `p6-host-admin-journey#6` | PASS |
| A3 | No-show | Report no-show → item vào queue → đóng booking, có audit | `p6-host-admin-journey#8` | PASS |
| A4 | Ticket quá hạn | Item quá `created_at + 24h` xuất hiện, hiện "Overdue" | `p6-host-admin-journey#6`, E2E "summary counters" | PASS |
| A5 | Tranh chấp | Item dispute + refund case hiển thị kèm số tiền (dữ liệu P5 demo) | E2E admin queue 34 items, `p6-host-admin-journey#10` | PASS |
| A6 | Lỗi thanh toán & hoàn tiền | Refund `requested` quá 24h → item `payment_issue` kèm số tiền; thanh toán muộn/thiếu → refund tự sinh rồi vào queue | `p6-host-admin-journey#10`, `p6-resilience#3/#7` | PASS |
| A7 | Notification thất bại | Notification hết 3 lần thử → item `notification_failed`, retry tay được | `p6-host-admin-journey#9`, `p6-resilience#11` | PASS |
| A8 | Phân công nhân viên | Assign item cho staff + note, owner hiển thị đúng | `p6-host-admin-journey#6` | PASS |
| A9 | Can thiệp + audit log | Mọi action ghi audit (actor, entity, thời điểm), timeline đọc lại được | `p6-host-admin-journey#7/#11` | PASS |

---

## 5. Mười một tình huống bất thường (§4) — đối chiếu

| # | Bất thường | Xử lý đã kiểm chứng | Bằng chứng |
| --- | --- | --- | --- |
| 1 | Double booking | 1 phòng 1 unit: 2 khách cùng tới bước thanh toán → **chỉ 1** giao dịch thành công, cái kia `sold-out`; instant booking chặn ngay từ lúc tạo | `p6-resilience#1` |
| 2 | Webhook chậm / lặp | Gửi lại webhook: `alreadyPaid: true`, **1** hoá đơn, **1** ledger entry; không đổi trạng thái phòng | `p6-resilience#2` |
| 3 | Thanh toán sau hết hạn giữ phòng | Booking đã huỷ/hết hạn: tiền vào → tạo `refund_requests` + notification, booking **không** thành `confirmed`, webhook trả 200 (không retry vô hạn) | `p6-resilience#3` |
| 4 | Khách/chủ quên xác nhận | Check-in 2 phía: chỉ cần 1 phía xác nhận vẫn hiện "Host side not confirmed" cho admin; hết hạn thì mốc `expired`, không gửi muộn | `p6-guest-journey#5`, E2E admin item "Host side not confirmed", `journey-notifications.test` |
| 5 | Khách huỷ | Huỷ booking → release inventory, refund theo policy, admin thấy refund đúng số | `p6-resilience#3`, `p6-guest-journey#10` |
| 6 | Chủ nhà không phản hồi | Extension không được trả lời sau 48h → `expired`, `cancelled_reason='host_unresponsive'`, đúng **1** notification cho khách | `p6-resilience#14` |
| 7 | Gia hạn nhiều lần / replay thanh toán | Trả lại phí extension đã xác nhận → không đổi `check_out`/`nights`, không tạo hoá đơn thứ 2 | `p6-resilience#15` |
| 8 | Cron không chạy / chạy lặp | Chạy sweep 2 lần: lần 2 `expiredUnpaid=0`, `expiredUnanswered=0`, `created=0`; không có `dedupe_key` trùng | `p6-resilience#10` |
| 9 | Email provider lỗi | Notification lỗi quá 3 lần → `failed`, dừng retry, hiện item cho admin | `p6-resilience#11`, `notification-outbox.test` |
| 10 | Mất kết nối khi thanh toán | Phiên bỏ dở không giữ tồn kho; hold hết hạn được giải phóng **ngay khi đọc** (không chờ cron daily) | `p6-resilience#4/#5/#6` |
| 11 | Truy cập dữ liệu ngoài quyền | Guest khác / host khác bị chặn ở booking, payment, số tiền escrow; admin thiếu quyền bị chặn | `p6-resilience#12/#13`, `p6-guest-journey#11` |
| 12 | **Chuyển khoản thiếu (mới phát hiện)** | Ghi `underpayment` vào metadata, giao dịch `failed`/`refunded`, hoàn **đúng số đã nhận**, webhook lặp không tạo refund thứ 2; extension thiếu tiền → release hold + expire + hoàn | `p6-resilience#7/#8` |

---

## 6. Lỗi phát hiện trong P6 và đã sửa

| # | Mức | Lỗi | Ảnh hưởng thực tế | Sửa | Test |
| --- | --- | --- | --- | --- | --- |
| B1 | **P0** | Phí nền tảng đến **sau khi booking đã huỷ/hết hạn** → `finalizeTransactionPaid` ném lỗi, webhook 500 lặp vô hạn, tiền khách treo, không có dấu vết kế toán | Mất tiền khách + provider retry storm | Ghi `refund_requests` + notification `booking_fee_refund_required`, trả `refundRequiredBookingId`, webhook 200 | `p6-resilience#3` |
| B2 | **P0** | **Chuyển khoản thiếu** (partial) → throw ngay trong transaction, rollback sạch nhưng không ghi nhận tiền đã nhận | Không đối soát được, khách mất tiền im lặng | `metadata.underpayment`, trạng thái `failed`/`refunded`, refund đúng số nhận, idempotent khi webhook lặp; membership ghi nhận anomaly (xem P2) | `p6-resilience#7` |
| B3 | **P0** | Extension trả **thiếu phí** → throw, hold còn treo tới khi hết hạn tự nhiên | Phòng bị khoá oan, khách chờ vô ích | Release hold + `expired` + hoàn phần đã nhận (`underpaid_on_payment`) | `p6-resilience#8` |
| B4 | P1 | Hold hết hạn **chỉ** được giải phóng bởi cron daily | Khoá phòng thêm tới ~24h (đúng điều §6 cảnh báo) | Lazy release ở mọi điểm đọc/ghi + `releaseExpiredExtensionHolds` / `releaseExpiredHoldsTouchingDates` + sweep on-demand | `p6-resilience#5/#6` |
| B5 | P1 | Cron endpoint không xác thực → ai biết URL cũng gọi được sweep | Lạm dụng gửi mail/đổi trạng thái | `assertCronAuthorized` fail-closed (production thiếu secret → 503), so sánh constant-time | `p6-readiness` |
| B6 | P1 | `public` schema không có RLS (Supabase PostgREST lộ bảng nếu lộ anon key) | Rò rỉ toàn bộ dữ liệu | `0021_rls_hardening.sql`: RLS deny-all 79/79, revoke grant, default privileges | preflight RLS 79/79 |
| B7 | P1 | Bootstrap DB tự migrate + seed demo ở mọi môi trường | Dữ liệu demo lọt production | `resolveBootstrapFlags`: production tắt seed & auto-migrate; thiếu bảng → `DB_NOT_MIGRATED` | `p6-readiness` |
| B8 | P2 | Health probe chỉ đếm stays, không biết DB đã migrate | Deploy nửa vời vẫn báo "healthy" | Kiểm tra `to_regclass` cho `bookings` + `room_night_locks`, 503 khi chưa migrate, không lộ PII/secret | `p6-readiness` |
| B9 | P2 | So sánh token webhook/cron bằng `!==` | Rò rỉ timing | `secureCompare` (SHA-256 + `timingSafeEqual`) | `p6-readiness` |
| B10 | P2 | Log lỗi API in nguyên error object (Postgres in cả email/số điện thoại trong message) | PII vào log platform | `errJson` → `logServerError` → `redactForLog` che email/số điện thoại/số thẻ, chỉ giữ 6 dòng stack | `p6-readiness` |
| B11 | P2 | Ngày giờ hiển thị lẫn lộn: ISO thô (`2026-12-06`) trên My Trips, booking widget, review, giờ đến của dịch vụ, header Admin Ops; My Trips card khác panel | Khách hiểu sai định dạng, không đồng nhất §5 | Một formatter dùng chung `formatStayDateLabel` / `formatDateTimeLabel` (giờ VN) | E2E "no raw ISO" (4 màn hình) |
| B12 | P3 | `eslint` báo 16 error giả cho `scripts/*.cjs` (dùng `require`) | Gate lint nhiễu, dễ bỏ qua lỗi thật | Override cho `**/*.cjs` | `npx eslint .` 0 error |

---

## 7. Rà lại các điểm P5B (§6)

| # | Yêu cầu §6 | Kết quả rà |
| --- | --- | --- |
| 6.1 | Notification trong transaction chỉ ghi outbox, không gọi email provider | **Đạt.** `queueBookingNotificationTx` / `queueExtensionNotificationTx` chỉ `INSERT booking_notifications`; `dispatchBookingNotifications` chạy **sau** commit (kiểm tra trong `payments.ts`, `stay-extension-settlement.ts`). Test: webhook gấp đôi vẫn 1 bản ghi outbox. |
| 6.2 | Tiền ở đơn vị nhỏ nhất + quy tắc làm tròn thống nhất | **Đạt.** Mọi cột tiền là `BIGINT` VND; làm tròn `Math.round` **một lần cho mỗi dòng** (rent, fee, per-night), không chia lại. Test `p6-money-integrity`: `guest_total = fee_online + pay_at_checkin`, `fee_online = service_fee − reward_used`, hoá đơn = phí, sổ cái = hoá đơn, không có số lẻ; phí extension = `round(rent × 12%)` khớp DB, hoá đơn `extension_fee`, doanh thu tăng đúng bằng phí. |
| 6.3 | Hold hết hạn giải phóng đúng lúc, không phụ thuộc cron daily | **Đạt (đã sửa ở P6).** Lazy release trong `quoteStayExtension`, `createStayExtensionRequest`, `confirmStayExtensionQuote`, `settleExtensionPaymentTx`; `catalog.ts` và `bookings.ts` cũng giải phóng hold quá hạn trước khi tính tồn; có hàm release theo ngày và theo phòng để gọi on-demand. Test: hết hạn → `held_units` 1→0 ngay lần đọc kế tiếp. |

---

## 8. Rà PRODUCTION_READINESS.md (§5)

| # | Hạng mục §5 | Hiện trạng sau P6 | Bằng chứng |
| --- | --- | --- | --- |
| 1 | RLS / RBAC / bảo mật API | RLS bật 79/79 bảng (deny-all cho anon/authenticated), revoke grant + default privileges; mọi route admin dùng `requireAdminPageAccess`/`getAdminActorContext`; rate limit theo IP cho mọi mutation; CSP + nonce ở `proxy.ts` | `0021_rls_hardening.sql`, preflight, `p6-resilience#12/#13` |
| 2 | Bảo vệ PII | Log API redact email/số điện thoại/số thẻ; không log payload webhook; health không lộ secret; admin xem dữ liệu qua quyền `*_view` | `redactForLog` + test |
| 3 | Webhook auth + idempotency | Stripe HMAC verify, VietQR token constant-time, 503 khi chưa cấu hình; state machine giao dịch đảm bảo idempotent | `p6-resilience#2`, `p6-readiness` |
| 4 | Đối soát payment / invoice / refund | Preflight: 4 kiểm tra tiền + hoá đơn extension (0 vi phạm); refund queue admin có số tiền và hạn xử lý | preflight, `p6-money-integrity`, `p6-host-admin-journey#10` |
| 5 | Scheduler, retry, độ trễ notification | Retry 5'/30', tối đa 3 lần, sau đó `failed` + item admin; cron có auth; **độ trễ daily vẫn là hạn chế đã biết (S1)** | `notification-outbox.test`, `p6-resilience#11` |
| 6 | Giải phóng inventory hold hết hạn | Không còn phụ thuộc cron | `p6-resilience#5/#6` |
| 7 | Migration / backup / rollback | Migration 0001→0021 chạy sạch, chạy lại idempotent; kế hoạch backup + rollback ở §10–§11; **chưa diễn tập restore** | `npm run db:reset` |
| 8 | Env & secrets | Danh sách bắt buộc + fail-closed khi thiếu (`CRON_SECRET` 503, webhook 503); production không auto-migrate/seed | `p6-readiness`, preflight WARN secrets |
| 9 | Error monitoring / logging | Log lỗi server có redaction; `/api/health` kiểm tra schema; **chưa có Sentry/alert (backlog P1)** | `redactForLog`, health test |
| 10 | Hiệu năng truy vấn | Có index cho inventory, notification pending, payment theo user/booking; **chưa đo trên Postgres thật** | §9 T6 |
| 11 | Responsive desktop/mobile | 6 màn hình chính × 2 viewport: **0px** tràn ngang; ảnh chụp kèm báo cáo | `p6-0x-*.png`, E2E "no horizontal overflow" |
| 12 | Đồng nhất ngôn ngữ – tiền – ngày | Một formatter ngày, tiền theo preference (`$` hoặc `₫`) với phân cách nghìn; EN/VI đổi được bằng preference, không vỡ layout | E2E "money uses thousands separators", "switches to Vietnamese" |
| 13 | Dữ liệu demo không lên production | Khoá bằng code ở production (không seed, không auto-migrate), script demo chỉ chạy tay | `p6-readiness` |
| 14 | Test trên PostgreSQL/Supabase staging | **Chưa chạy** (chỉ PGlite). Đề xuất chi tiết ở §9, không tạo hạ tầng trả phí | §9 |

---

## 9. Đề xuất kiểm thử trên PostgreSQL / Supabase staging (không tạo hạ tầng trả phí)

PGlite là Postgres nhúng một tiến trình, nên **không** kiểm chứng được: isolation level, row lock giữa 2 kết nối, deadlock, RLS của PostgREST, migration trên dữ liệu lớn, `EXPLAIN` thật. Đề xuất 3 bước, đều miễn phí:

### Bước 1 — Postgres 16 local (Docker, miễn phí)

```bash
docker run -d --name sn-pg -p 5433:5432 -e POSTGRES_PASSWORD=devpass postgres:16
export DATABASE_URL="postgres://postgres:devpass@localhost:5433/postgres"
npm run db:migrate          # 0001..0021 trên PG thật
npm test                    # toàn bộ 325 test
npx tsx scripts/preflight-check.ts
```

Tiêu chí đạt: 326/326 test PASS trên PG, preflight 0 fail, migration chạy lại lần 2 không lỗi.

### Bước 2 — Test đồng thời & khoá (script mới, chạy trên PG local)

| Kịch bản | Kỳ vọng |
| --- | --- |
| 2 tiến trình cùng `confirmSandboxTransaction` cho 1 unit | 1 thành công, 1 `CONFLICT sold-out`; `booked_units = 1` |
| 2 tiến trình cùng `toggleHostRoomBlock` xen kẽ booking | Không deadlock; 1 trong 2 nhận lỗi nghiệp vụ rõ ràng |
| 2 cron cùng chạy `expireStaleStayExtensions` | Không có hold âm, không notification trùng |
| Kill connection giữa transaction thanh toán | Không có booking `confirmed` mà thiếu ledger; không có ledger mồ côi |
| Timeout `lock_timeout = 3s` | Request trả lỗi có kiểm soát, không treo |

### Bước 3 — Supabase free tier (chỉ để test RLS/PostgREST)

1. Tạo project free `staynearby-staging` (free tier, có thể xoá sau test).
2. `supabase link` + `supabase db push` (apply 0020, 0021).
3. Từ máy local, dùng **anon key** gọi `https://<ref>.supabase.co/rest/v1/bookings?select=*` → kỳ vọng `[]` hoặc `permission denied`.
4. Lặp cho 79 bảng (script kiểm tra danh sách bảng từ `pg_class`).
5. Đăng nhập bằng magic link test → kiểm tra `authenticated` cũng bị deny (deny-all, không policy).

Tiêu chí đạt: 79/79 bảng không trả dữ liệu cho `anon` và `authenticated`; app (role owner qua `DATABASE_URL`) vẫn hoạt động bình thường.

**Không tạo hạ tầng trả phí**: cả 3 bước dùng Docker local + Supabase free tier. Nếu anh muốn staging chạy song song lâu dài, cần quyết định gói (ngoài phạm vi P6).

---

## 10. Migration cần triển khai

| File | Nội dung | Ghi chú |
| --- | --- | --- |
| `0020_stay_extension_flow.sql` | `room_night_locks.held_units`; `payment_transactions.purpose` thêm `stay_extension_fee`; `invoices.invoice_type` thêm `extension_fee`; cột lifecycle cho `stay_extension_requests`; unique index "1 extension active / booking"; index hold | Additive, idempotent (`IF NOT EXISTS`, `DROP CONSTRAINT ... ADD`) |
| `0021_rls_hardening.sql` | Bật RLS toàn bộ bảng `public` (deny-all), revoke grant `anon`/`authenticated`, chặn default privileges | Additive; app dùng role owner nên không ảnh hưởng |
| `0018`, `0019` | Nếu production còn ở 0017 thì phải apply theo thứ tự | Đều additive |

Thứ tự: **0018 → 0019 → 0020 → 0021**. Ứng dụng P6 không phụ thuộc cột mới nào ngoài 0018–0021 nên có thể deploy code trước, migrate sau trong cùng cửa sổ (khuyến nghị: migrate trước, deploy sau).

### Xác minh sau khi apply

```sql
-- RLS
SELECT c.relname, c.relrowsecurity FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity;   -- 0 dòng

-- Extension flow
SELECT column_name FROM information_schema.columns
WHERE table_name='room_night_locks' AND column_name='held_units';      -- 1 dòng
SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='payment_transactions_purpose_check';  -- có stay_extension_fee

-- Toàn vẹn tiền (kỳ vọng 0 dòng mỗi câu)
SELECT id FROM bookings WHERE guest_total_vnd <> booking_fee_online_vnd + pay_at_checkin_vnd;
SELECT id FROM refund_requests WHERE amount_vnd <= 0;
```

### Rollback SQL

**0021** (chỉ cần nếu buộc phải mở lại PostgREST cho role khác — không cần cho app):

```sql
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity
  LOOP EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', t.relname); END LOOP;
END $$;
```

**0020** (chỉ rollback nếu đồng thời revert code P5B; nếu không, giữ nguyên vì additive):

```sql
DROP INDEX IF EXISTS uniq_extension_active_per_booking;
DROP INDEX IF EXISTS idx_extension_hold;
DROP INDEX IF EXISTS idx_payment_tx_extension;
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_type_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_type_check
  CHECK (invoice_type IN ('guest_service_fee','host_statement','refund_credit_note'));
ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS payment_transactions_purpose_check;
ALTER TABLE payment_transactions ADD CONSTRAINT payment_transactions_purpose_check
  CHECK (purpose IN ('booking_fee','membership_pass'));
ALTER TABLE room_night_locks DROP COLUMN IF EXISTS held_units;
-- Cột mở rộng của stay_extension_requests giữ lại (DEFAULT 0/NULL), không gây lỗi.
```

> Nguyên tắc: rollback **code trước** (Vercel/Turbopack deploy trước đó), rollback schema sau và chỉ khi thật cần. Migration trong P6 không xoá/đổi kiểu cột nào.

---

## 11. Kế hoạch deploy & rollback

### Deploy (khi được duyệt)

1. **Chuẩn bị:** tag commit hiện tại; thông báo cửa sổ bảo trì; `pg_dump` toàn bộ DB + lưu ảnh chụp PITR.
2. **Env production:** `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `VIETQR_WEBHOOK_TOKEN`, `VIETQR_BANK_BIN`, `VIETQR_ACCOUNT_NO`, `RESEND_API_KEY`, `DB_AUTO_MIGRATE=0`, `DB_SEED_DEMO=0`.
3. **Migration:** `npm run db:migrate` (0020, 0021) → chạy câu xác minh §10.
4. **Deploy app** → `GET /api/health` phải `{status:'ok', schema:'migrated'}`.
5. **Smoke test 3 vai trò:** đăng nhập guest/host/admin, mở `/stays`, `/dashboard`, `/host`, `/admin`, `/admin/finance/refunds`.
6. **Cron:** đặt lịch `ical-sync` + `extras-reminders`; gọi thử có token → 200, không token → 401/503.
7. **Theo dõi 24h:** health, `booking_notifications.status='failed'`, refund queue, webhook 4xx/5xx, số item admin tăng bất thường.
8. **Preflight production:** `npx tsx scripts/preflight-check.ts --target=production` kỳ vọng 0 fail.

### Rollback

| Tầng | Cách làm | Thời gian |
| --- | --- | --- |
| App | Rollback về deployment trước (Vercel instant rollback / `git revert` + deploy) | < 2 phút |
| Dữ liệu | Restore `pg_dump` hoặc PITR về mốc trước migration | 10–30 phút |
| Schema | Chỉ khi buộc: chạy rollback SQL §10 (0021 → 0020) | 5 phút |
| Cron | Vô hiệu hoá 2 cron (đổi schedule hoặc bỏ `CRON_SECRET` → 503 fail-closed) | < 1 phút |

Điều kiện rollback: `/api/health` != 200 liên tục 5 phút; webhook lỗi > 5% trong 15 phút; số booking `paid` mà thiếu ledger > 0; overbook phát hiện trên production.

---

## 12. Tồn đọng phân loại

### P0 — chặn go-live (không còn lỗi code)

| # | Hạng mục | Ghi chú |
| --- | --- | --- |
| P0-1 | Chưa apply 0020/0021 + chưa diễn tập restore | Cần anh duyệt cửa sổ triển khai |
| P0-2 | Chưa có bộ test trên PostgreSQL/Supabase staging | §9, chưa chạy |
| P0-3 | Secrets production chưa đặt (OAuth, Resend domain, Stripe/VietQR, CRON_SECRET) | Cấu hình, không phải code |
| P0-4 | Cron chỉ daily → trễ tới 23,3h (S1) | Quyết định gói/kinh doanh |

### P1 — trước khi mở rộng

| # | Hạng mục |
| --- | --- |
| P1-1 | Sentry + alert (webhook 5xx, notification `failed`, preflight fail, health) |
| P1-2 | Backup tự động + lịch diễn tập restore định kỳ |
| P1-3 | Đo tải: 500 booking đang hoạt động, host > 20 chỗ, `EXPLAIN ANALYZE` các query inventory/notification |
| P1-4 | Ảnh/asset bên thứ ba: thay bằng ảnh có license (D3) |
| P1-5 | Google/Apple OAuth credentials + kiểm tra redirect URI |
| P1-6 | Load test claim notification khi chạy > 1 instance (S5) |

### P2 — cải thiện nghiệp vụ

| # | Hạng mục |
| --- | --- |
| P2-1 | Membership trả thiếu: hiện chỉ ghi `metadata.underpayment` (không có booking để tạo `refund_requests`). Đề xuất: bảng refund không gắn booking hoặc credit vào ví — **cần quyết định nghiệp vụ** |
| P2-2 | Đối soát tự động với sao kê ngân hàng / Stripe payout (hiện chỉ có sổ `reconciliation_records` thủ công) |
| P2-3 | Rate limit hiện in-memory theo instance → cần Redis/Upstash khi scale > 1 instance |
| P2-4 | Kênh thông báo phụ (Zalo/WhatsApp) |
| P2-5 | Trang admin: cột "Due" hiển thị ngày không năm (ổn trong ngữ cảnh ops, nhưng nên thống nhất khi có nhiều năm dữ liệu) |
| P2-6 | i18n: rà lại copy tiếng Việt của một số nhãn mới (extension, refund) với người bản ngữ |

### P3 — vệ sinh kỹ thuật

| # | Hạng mục |
| --- | --- |
| P3-1 | Dọn 29 warning eslint (unused import, exhaustive-deps) |
| P3-2 | Thêm axe/Lighthouse accessibility vào CI |
| P3-3 | Đưa `scripts/screenshot-p6-e2e.cjs` vào CI (snapshot + overflow check) |
| P3-4 | `formatDateTimeLabel` hiển thị thêm nhãn múi giờ khi cần (hiện luôn giờ VN ngầm định) |
| P3-5 | Tách `payments.ts` (đang > 900 dòng) thành `payments/underpayment`, `payments/finalize` khi có dịp refactor |

---

## 13. Kiểm tra lịch sử Git (bàn giao)

Đã đối chiếu remote `hocluongvan2588-sketch/StayNearby` (100 commit gần nhất) — **đủ** commit P1–P5B trên `main`:

| Phase | Commit | Nội dung |
| --- | --- | --- |
| P1 | `4c03c57` | tách check-in/check-out thành state machine có audit |
| P2 | `11483a6` | My Trips theo giai đoạn + outbox notification có retry |
| P3 | `0e037e8`, `0416418` | scheduler + 9 mốc thông báo, care check-in, preferences, admin retry |
| P4 | `8cec15e` (merge `8fd156c`, PR #33) | Host Operations |
| P5 | `9906577` | Admin Operations thay admin overview |
| P5B | `d2cda76` (merge `ebcdda3`, PR #34) | Stay extension flow |
| P6 | branch `arena/60c80903-staynearby` (chưa merge) | kiểm thử E2E, sửa lỗi, readiness |

Clone làm việc chỉ có 1 commit nên đã dùng GitHub API để xác minh thay vì `git log`.

---

## 14. Bằng chứng (artifacts)

| File | Nội dung |
| --- | --- |
| `tests/p6-guest-journey.test.ts` | 11 kịch bản guest end-to-end trên PGlite thật |
| `tests/p6-host-admin-journey.test.ts` | 11 kịch bản host + admin |
| `tests/p6-resilience.test.ts` | 15 kịch bản bất thường (tiền, tồn phòng, cron, phân quyền, chuyển khoản thiếu, block lịch) |
| `tests/p6-money-integrity.test.ts` | 3 test đối chiếu booking ↔ hoá đơn ↔ sổ cái ↔ extension |
| `tests/p6-readiness.test.ts` | 7 test health probe, cron auth, constant-time compare, redaction PII (helper + wiring `errJson`), chặn demo data production |
| `scripts/preflight-check.ts` | 15 kiểm tra dữ liệu/môi trường trước deploy (10 pass · 5 warn · 0 fail) |
| `scripts/screenshot-p6-e2e.cjs` | 34 kiểm tra UI thật + 11 ảnh, xuất `artifacts/p6-e2e-report.json` |
| `artifacts/p6-01…p6-11*.png` | Search (desktop/mobile), stay detail, My Trips (desktop/mobile/VI), Host Ops (desktop/mobile), Admin Ops (desktop/mobile), refunds |
| `supabase/migrations/0021_rls_hardening.sql` | RLS hardening + câu verify + ghi chú rollback |

Kết quả gate cuối cùng trên branch:

```
npx vitest run          → 37 file / 326 test PASS
npx tsc --noEmit        → 0 lỗi
npx eslint .            → 0 error, 29 warning
npm run build           → Compiled successfully
preflight-check         → 10 pass · 5 warn · 0 fail
screenshot-p6-e2e.cjs   → 34/34 PASS, 0 page error
npm run db:reset        → 0001…0021 applied
```

---

## 15. Go / No-Go

**Kết luận: NO-GO cho production công khai tại thời điểm này; GO cho staging.**

### Vì sao chưa Go

1. Chưa chạy bộ test trên PostgreSQL/Supabase staging (§9) — PGlite không chứng minh được transaction/lock/RLS của môi trường thật.
2. Chưa apply migration 0020/0021 và **chưa diễn tập restore** trên bản sao dữ liệu production.
3. Secrets production chưa đặt (OAuth, Resend domain + SPF/DKIM, Stripe/VietQR, `CRON_SECRET`).
4. Cron chỉ chạy daily (S1) → thông báo có thể trễ tới 23,3 giờ; cần quyết định gói hoặc cam kết.
5. Chưa có error monitoring/alerting (P1-1) — sự cố sẽ không ai biết ngay.

### Điều kiện để chuyển sang GO (checklist ngắn)

- [ ] Chạy §9 bước 1–3, ghi lại kết quả (326/326 trên PG, 79/79 RLS trên Supabase, 5 kịch bản đồng thời đạt)
- [ ] Backup + restore drill thành công, ghi thời gian
- [ ] Apply 0020, 0021 trên staging → preflight 0 fail
- [ ] Đặt đủ secrets, gửi thử email qua domain thật
- [ ] Quyết định cron cadence (hourly hoặc chấp nhận trễ)
- [ ] Bật Sentry + ít nhất 3 alert (webhook 5xx, notification failed, health != 200)
- [ ] Smoke test 3 vai trò trên staging với dữ liệu thật (không demo)

Khi 7 mục trên xong, rủi ro còn lại chủ yếu là cấu hình, không phải logic nghiệp vụ: **toàn vẹn tiền – tồn phòng – trạng thái booking đã được chứng minh bằng test tự động và có preflight canh mỗi lần deploy.**
