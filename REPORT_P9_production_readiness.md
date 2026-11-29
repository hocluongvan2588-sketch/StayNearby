# REPORT P9 — Final Production Readiness Audit

**Trạng thái:** audit **read-only**, feature freeze được giữ nguyên. Không sửa code, không thêm tính năng, không apply migration, không merge, không deploy.
**Ngày:** 2026-11-29 · **Branch:** `arena/4508123b-staynearby` (HEAD `2ea0e6b`, base `34b9cb7` của `main`)

**Kết luận ngắn: NO-GO.** Có **4 lỗi P0** chặn launch, trong đó **3 lỗi đã tái hiện được bằng probe** trên chính code hiện tại (tiền bị giữ lại không hoàn, thu tiền hai lần, khách bị tính giá khác mức đã đồng ý). Không lỗi P0 nào nằm ở phần giao diện P7–P8; tất cả nằm ở **đường tiền** (price/quote lock + hoàn tiền) và **cấu hình bí mật**.

---

## 0. TL;DR

| # | Mức | Vấn đề | Trạng thái bằng chứng |
| --- | --- | --- | --- |
| P0-01 | **P0** | Host đổi giá/điều kiện trong lúc khách checkout → booking và policy snapshot ghi theo giá **mới**, không hỏi lại khách | Probe: khách thấy **6.160.000 ₫**, booking ghi **6.899.200 ₫** (+739.200 ₫) |
| P0-02 | **P0** | Hai khách trả tiền cho căn cuối: người thua bị **giữ tiền tại cổng thanh toán**, giao dịch ở DB vẫn `pending`, **0 refund**, **0 cảnh báo** | Probe: 660.000 ₫ `pending`, `refund_requests = 0` |
| P0-03 | **P0** | Cùng một booking có thể có **2 giao dịch `paid`** (2 tab / 2 thiết bị) — tiền thứ hai bị giữ, không hoàn, không cảnh báo | Probe: 936.000 ₫ × 2 = `paid`, refund queue **0** |
| P0-04 | **P0** | `AUTH_SECRET` có **fallback hardcode**; thiếu biến môi trường là giả được cookie admin | `src/lib/config.ts:65` |
| P0-05 | **P0** | 0023/0024 **chưa từng chạy trên PostgreSQL thật**; deploy code trước migration sẽ làm hỏng booking/host/admin | Đọc schema thật: thiếu `stays.living_costs`, `stays.shared_area_sqm`, `stay_extension_requests.policy_snapshot` |

Ngoài ra **12 mục P1** phải đóng trước launch (hoàn tiền không kiểm chứng được, thiếu Secure cookie, thiếu monitoring, thiếu backup, pool DB, fallback số WhatsApp giả…), **11 mục P2**, **5 mục P3**.

---

## 1. Phạm vi & phương pháp

- **Phạm vi:** toàn hệ thống, không chỉ P7–P8. 66 page, 133 API route, 29 module, 25 migration, 38 file test / 355 test, ~94k dòng TS/TSX.
- **Cách làm:** đọc code theo đường tiền và đường quyền; chạy lại toàn bộ gate; crawl 82 tổ hợp (page × role × locale) bằng tài khoản demo; **viết 3 probe tái hiện** đúng các kịch bản anh yêu cầu (đổi giá giữa checkout, bán hết chỗ, thanh toán trùng).
- **Read-only:** không sửa file nguồn nào. Probe chỉ ghi vào **DB PGlite local** rồi dọn sạch (xoá booking/transaction/lock, khôi phục `units_total` và giá gói). Trên Supabase chỉ chạy **SELECT**.
- Artifact: `artifacts/p9-crawl.json` (82 dòng), `artifacts/p9-host-calendar-mobile.png`; script tái lập: `scripts/audit-p9-crawl.cjs`, `scripts/audit-p9-price-drift.ts`, `scripts/audit-p9-sold-out-payment.ts`, `scripts/audit-p9-duplicate-payment.ts`, `scripts/audit-p9-money-consistency.cjs`.

---

## 2. Môi trường & ancestry

### 2.1 Git ancestry — ĐẠT
Bản clone là **shallow** (chỉ có `34b9cb7` + 2 commit P8), nên không kiểm được đồ thị commit ở local; kiểm bằng GitHub (read-only):

| PR | Nội dung | Merge |
| --- | --- | --- |
| #33 | Guest journey (P1–P3) + Host Operations (P4) | 2026-11-29 09:21Z |
| #34 | P5 Admin Operations + P5B Stay Extension | 2026-11-29 10:51Z |
| #35 | P6 end-to-end & production readiness | 2026-11-29 11:43Z |
| #36 | P7 policy groups + policy snapshot | 2026-11-29 12:31Z |

`34b9cb7` = merge của #36 → nhánh hiện tại = P1…P7 + `498fbda` (P8) + `2ea0e6b` (chốt P8). **Đủ P1–P8.**

### 2.2 Môi trường thật tìm thấy
Supabase org có 7 project; **chỉ một** project khớp schema StayNearby: `du_lich` (`pcsyxwccylfpbgvmmifp`, PG 17.12, us-east-1, ACTIVE_HEALTHY).

| Hạng mục | Giá trị (đọc bằng SELECT) |
| --- | --- |
| Bảng trong `public` | 79 |
| RLS bật | **79/79** |
| `anon`/`authenticated` SELECT trên `users`, `bookings` | `false` (đã revoke đúng như 0021) |
| Dữ liệu | **1 user (admin), 14 listing (11 live), 4 booking, 3 payment** |
| Tài khoản demo `@vietnomad.demo` | **0** |
| Schema level | có `bookings.policy_snapshot` (0022), `room_night_locks.held_units` (0020), `booking_notifications.dedupe_key` (0019) |
| Thiếu | `stays.living_costs`, `stays.shared_area_sqm`, `stay_extension_requests.policy_snapshot` (**0023/0024**) |
| `stays.area_sqm` | có, nhưng **14/14 listing đang NULL** |

→ Đây là môi trường **ngang P7**, dữ liệu thử, **rất phù hợp làm staging** cho 0023/0024. Tôi **không** coi nó là nơi thử tự do: chỉ SELECT, không apply gì.

---

## 3. Gate kỹ thuật (chạy lại toàn bộ sau chốt P8)

| Gate | Kết quả |
| --- | --- |
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint src tests scripts` | **0 error**, 28 warning |
| `npx vitest run` | **39 file / 355 test pass** (116s) |
| `npm run build` | OK |
| `scripts/preflight-check.ts` | 10 PASS · 5 WARN · **0 FAIL** |
| Screenshot P8 (27 check) | **27/27** |
| Crawl P9 (82 tổ hợp) | 82/82 trả 200 (trừ `/robots.txt` 404), không page error thật, không mất alt, không nút không tên ở Guest |

Chi tiết preflight: RLS 79/79 · inventory âm=0, overbook=0 · hold hết hạn=0 · tổng tiền booking lệch=0 · hoá đơn extension thiếu=0 · cấu hình thiếu: `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`, `RESEND_API_KEY`, `STRIPE_*`, `VIETQR_*` (đúng như môi trường dev) · **3 notification ở trạng thái `failed`**.

---

## 4. P0 — chi tiết

### P0-01 · Khách bị tính giá khác mức đã đồng ý (price/policy drift)

**Đường code:** `POST /api/bookings` (`src/app/api/bookings/route.ts`) nhận `stayId/roomId/packageId/checkIn/nights/...` — **không** nhận tổng tiền hay phiên bản nội quy mà khách đang nhìn. `createStayBooking` (`src/modules/bookings.ts:330`) đọc lại `stay_packages` **hiện tại** rồi tự tính quote và tự dựng `policy_snapshot` từ `stays.living_costs / house_rules` **hiện tại**. Không có kiểm tra "giá đã đổi", không có 409, không có màn hình xác nhận lại.

**Tái hiện** (`scripts/audit-p9-price-drift.ts`):

```
shown to guest   : 6160000 VND total · 660000 VND online
booking charged  : 6899200 VND total · 739200 VND online
difference       : 739200 VND
server returned  : PENDING_PAYMENT (no re-confirmation requested)
snapshot payment : {"onlineVnd":739200,"atCheckinVnd":6160000}
```

**Tác động:** khách tích ô "Tôi đồng ý" với 6.160.000 ₫, hệ thống ghi 6.899.200 ₫ và **thu online 739.200 ₫ thay vì 660.000 ₫**. Đúng điều anh yêu cầu chặn: *"snapshot không được khác nội dung khách đã đồng ý"*. Rủi ro pháp lý (giá niêm yết) + tranh chấp CC.

**Hướng xử lý (đề xuất, chưa làm):**
1. Checkout gửi kèm `expectedQuote: { totalVnd, onlineVnd, atCheckinVnd, policyHash }`.
2. Server tính lại quote + hash snapshot; lệch → **409 `QUOTE_CHANGED`** kèm quote mới, **không tạo booking**.
3. UI hiện khối "Giá/điều kiện vừa thay đổi" + **bắt tích lại** checkbox (checkbox hiện đã không tích sẵn — giữ nguyên nguyên tắc này).
4. Ghi `quote_version` vào booking để đối soát về sau.
**Effort:** M. **Test:** thêm 4 ca (giá lên, giá xuống, đổi chi phí sinh hoạt, đổi nội quy) — bắt buộc có trước khi launch.

### P0-02 · Trả tiền cho căn đã hết → tiền bị treo, không hoàn, không cảnh báo

**Đường code:** `finalizeTransactionPaid` (`src/modules/payments.ts:385`) chạy trong **một** `dbTransaction`: set `payment_transactions.status='paid'` → `markBookingPaidInTx` → `lockRoomNightsTx` (`bookings.ts:226`) **throw `CONFLICT`** khi hết phòng. Rollback → **cả** dòng `payment_transactions` trở về `pending`. Không có nhánh nào tạo `refund_requests` hay cảnh báo cho trường hợp này (khác với nhánh underpaid/booking đã huỷ — hai nhánh đó **có** xử lý tốt).

**Tái hiện** (`scripts/audit-p9-sold-out-payment.ts`, phòng 1 unit, 2 khách, cùng ngày):

```
guest 1 got the room
loser rejection     : AppError: Selected dates include sold-out or blocked inventory (2027-06-17).
loser transaction   : pending · 660000 VND
loser booking       : PENDING_PAYMENT / pending
refund rows queued  : 0
```

**Tác động:** với Stripe, tiền đã capture ở provider; với VietQR, khách **đã chuyển khoản**. Webhook trả 5xx → provider retry → vẫn fail. Tiền chỉ được phát hiện nếu có người tự đối soát sao kê. Đây là lỗi mất tiền của khách, mức P0.

**Hướng xử lý:**
- Bọc riêng bước giữ tồn kho: khi `CONFLICT`, **commit** trạng thái `paid` + `metadata.inventory_conflict`, tạo `refund_requests` (auto, `admin_goodwill`) + notification cho khách + item trong Admin Operations, rồi trả webhook **200** (để provider thôi retry).
- Hoặc, nếu muốn chặn từ đầu: ở chế độ `intent`, tạo **hold** (`held_units`) ngay khi mở phiên thanh toán, TTL 15–20 phút — khi đó người thứ hai không vào được bước trả tiền. Cách này cũng giải quyết P2-04 (booking treo).
**Effort:** S–M (cách 1) / M–L (cách 2, phải sửa cả search & host calendar).

### P0-03 · Thanh toán trùng cho cùng một booking

**Đường code:** `createGatewayCheckoutSession` không giới hạn số phiên cho một booking (mỗi lần một `reference_code` mới). Lần trả thứ hai: booking đã `RESERVED_LOCKED` → `markBookingPaidInTx` **return sớm** (không lỗi) → giao dịch vẫn được đánh `paid`.

**Tái hiện** (`scripts/audit-p9-duplicate-payment.ts`):

```
booking             : RESERVED_LOCKED / paid
payment transaction : VN23813654 paid 936000 VND
payment transaction : VN23813667 paid 936000 VND
refund queued (VND) : 0
```

**Tác động:** khách mở 2 tab (hoặc bấm "Thanh toán" lại, hoặc thanh toán trên điện thoại rồi trên laptop) → **mất 936.000 ₫**, hệ thống coi như bình thường.

**Hướng xử lý:**
1. Chặn tạo phiên mới khi booking đã có giao dịch `paid`/`pending` còn hiệu lực (trả lại phiên đang mở thay vì tạo mới).
2. Trong `finalizeTransactionPaid`: nếu booking đã `paid` bởi giao dịch khác → đánh dấu `paid_duplicate` + tạo refund ngay (idempotent theo `payment_transaction_id`).
3. Thêm `Idempotency-Key` cho `POST /api/payments/checkout`.
**Effort:** S. **Test:** 3 ca (2 phiên cùng booking, webhook lặp sau khi đã refund, refund không nhân đôi).

### P0-04 · `AUTH_SECRET` có fallback hardcode → giả được phiên admin

`src/lib/config.ts:65`: `authSecret: process.env.AUTH_SECRET?.trim() || 'vietnomad-dev-secret-change-in-production'`.
Nếu deploy thiếu biến này, bất kỳ ai đọc repo (repo này **public**) tự ký cookie `vietnomad_session` với `uid` của admin → toàn quyền.
Hiện chỉ có `scripts/preflight-check.ts` cảnh báo; **app không fail-closed**.

**Hướng xử lý:** `if (isProduction && (!AUTH_SECRET || AUTH_SECRET.includes('dev-secret') || length < 32)) throw` ngay khi khởi động (`getConfig`), cộng thêm bước preflight bắt buộc trong checklist deploy. **Effort:** S. Đây là mục duy nhất trong P0 mà sửa rất rẻ.

### P0-05 · 0023/0024 chưa từng chạy trên PostgreSQL thật + thứ tự deploy

Code P8 đọc trực tiếp các cột mới: `stays.living_costs` (`bookings.ts`, `host.ts`, `catalog.ts`, `admin-bos/operations.ts`), `stays.shared_area_sqm`, `stay_extension_requests.policy_snapshot`.
Trên Supabase thật các cột này **chưa tồn tại** (mục 2.2). Nếu deploy code trước migration thì:
- `POST /api/bookings` → mọi booking tạo mới **lỗi 500** (`column s.living_costs does not exist`);
- Host console & Admin BOS listings **lỗi**, extension **lỗi**;
- trang search/detail vẫn chạy (`SELECT s.*` + `parseLivingCosts(undefined)` an toàn) → **hỏng một nửa, khó phát hiện ngay**.

Ngoài ra: PGlite không kiểm chứng được isolation/lock/RLS/DDL trên dữ liệu lớn (đã ghi ở `PRODUCTION_READINESS.md` §6, T1–T6 vẫn "chờ").

**Hướng xử lý:** theo kế hoạch ở §9. **Effort:** S để chạy, nhưng **cần anh duyệt môi trường**.

---

## 5. P1 — phải đóng trước launch

| # | Vấn đề | Bằng chứng | Hướng xử lý | Effort |
| --- | --- | --- | --- | --- |
| P1-01 | **Hoàn tiền "hoàn thành" mà không có chuyển tiền.** `processRefundRequest(decision='completed')` chỉ set `refund_status='completed'`, `payment_status='refunded'`, ghi ledger — **không gọi cổng**, không lưu mã giao dịch hoàn | `src/modules/admin-bos/finance.ts:371-433` | Bắt buộc nhập `refund_reference` + thời điểm; nếu provider = stripe → gọi Refund API; nếu VietQR → bắt buộc upload chứng từ; chỉ cho `completed` khi có một trong hai | M |
| P1-02 | **`refundWifiMismatch` cũng không hoàn qua cổng** nhưng đánh dấu `refund_status='completed'` | `src/modules/bookings.ts:1087-1205` | Gọi `refundGatewayTransactionIfLive` như 2 luồng còn lại, hoặc chuyển sang trạng thái `approved` + chờ ops | S |
| P1-03 | **Lỗi hoàn tiền bị nuốt.** `refundGatewayTransactionIfLive`: `fetch(...).catch(() => null)` rồi **luôn** `UPDATE ... status='refunded'`; không idempotency key; không kiểm HTTP status | `src/lib/stripe-refund.ts:33-60` | Kiểm `res.ok`, lưu `refund_error`, chỉ đánh dấu `refunded` khi provider trả `succeeded`; gửi `Idempotency-Key: refund:<txId>`; retry có kiểm soát | S–M |
| P1-04 | **Không có hàng đợi/cảnh báo cho "đã trả tiền nhưng không xác nhận được"** (chính là P0-02/P0-03 khi xảy ra) | preflight không có check này; Admin Finance không có mục này | Thêm mục "Payments needing review" (paid/provider-confirmed vs booking chưa paid) + ngưỡng cảnh báo | M |
| P1-05 | **Cookie phiên thiếu `Secure`** (login/register/logout/preferences) | `src/app/api/auth/login/route.ts:48-53` (và 3 chỗ khác) | Thêm `secure: process.env.NODE_ENV === 'production'` | S |
| P1-06 | **Admin không có MFA/lockout**; rate limit login là in-memory theo instance | `src/lib/rate-limit.ts` (Map trong RAM) | Trước launch: bắt buộc 2FA cho role admin (TOTP) **hoặc** chấp nhận rủi ro bằng văn bản; rate limit chuyển sang store chia sẻ (Upstash/KV — **phát sinh chi phí, cần anh duyệt**) | M |
| P1-07 | **Không có error monitoring / alerting.** Không Sentry; chỉ 1 `console.error`; 3 notification `failed` không ai biết | `preflight`; repo | Bật Sentry (hoặc tương đương) + alert webhook 5xx, `failed` notification, preflight FAIL, `QUOTE_CHANGED` bất thường | S–M (có thể phát sinh chi phí) |
| P1-08 | **Không có backup/PITR đã kiểm chứng.** Chưa rõ project có backup; chưa có `pg_dump` định kỳ; chưa diễn tập restore | `PRODUCTION_READINESS.md` O3 | Chốt phương án: PITR của Supabase (Pro) **hoặc** `pg_dump` hằng ngày ra storage ngoài + diễn tập restore 1 lần trước launch | S (nếu dùng dump) |
| P1-09 | **Fallback số WhatsApp giả** `84901234567` ở 7 chỗ (config + 3 mapper server + 2 component). Listing không có `host_whatsapp` → nút "Nhắn chủ nhà" mở chat với **số không tồn tại/người lạ** | `src/lib/config.ts:71`, `modules/bookings.ts:1647`, `modules/catalog.ts:1115`, `modules/host.ts:314`, `MemberDashboardClient.tsx:694`, `StayBookingWidget.tsx:57` | Không có số → **ẩn nút**, không bịa số; config production bắt buộc | S |
| P1-10 | **`NEXT_PUBLIC_APP_URL` fallback `http://localhost:3000`** → sitemap 34 URL localhost, URL quay về của Stripe cũng localhost nếu quên biến | `src/lib/config.ts:63`, `src/app/sitemap.ts`; crawl: `<loc>http://localhost:3000</loc>` | Fail-closed khi production; thêm vào preflight | S |
| P1-11 | **Pool DB 10 connection/lambda + kết nối bằng role `postgres` (superuser, bypassrls)** | `src/lib/db/index.ts:43`; preflight: `application role postgres (superuser=true)` | Dùng transaction pooler của Supabase (port 6543) + `max` 3–5; tạo role riêng `app_rw` (không superuser) và chuyển `DATABASE_URL` sang role đó | S (cấu hình) + M (verify quyền) |
| P1-12 | **Chưa có mốc chuyển tiếp cho listing cũ thiếu khai báo** (đúng điểm anh yêu cầu chốt trước launch). Trên Supabase thật: **14/14 listing `area_sqm` NULL** | query `du_lich`; Admin badge đã có từ chốt P8 | Anh chốt deadline (ví dụ "từ D+30: tạm dừng nhận booking mới"); em thêm cờ + job nhắc + màn hình cho Admin | S (sau khi có ngày) |

---

## 6. P2 — sau launch nếu kiểm soát được

| # | Vấn đề | Bằng chứng |
| --- | --- | --- |
| P2-01 | `booking_code` = `VN-` + 6 chữ số, UNIQUE nhưng **không retry khi trùng** → xác suất 1 booking lỗi ≈ 0,1% khi có 1.000 booking | `bookings_booking_code_key`; `bookings.ts:519` |
| P2-02 | `PENDING_PAYMENT` **không bao giờ hết hạn** (không có sweep). Booking bỏ dở nằm mãi trong My Trips/Host inbox, hiện "Awaiting online fee" | `grep PENDING_PAYMENT` — không có job expire; `markTransactionFailedOrExpired` chỉ set `payment_status='failed'` |
| P2-03 | **Seed tạo dữ liệu không nhất quán**: `VN-940218` là `RESERVED_LOCKED/confirmed` + `paid_at` nhưng `payment_status='pending'` → Guest/Host hiện "Confirmed", Admin hiện "Payment: Pending" | query local; admin probe |
| P2-04 | Preflight **không kiểm tra bất biến** `status ∈ (RESERVED_LOCKED, …) ⇒ payment_status='paid'` nên P2-03 lọt qua | `scripts/preflight-check.ts` |
| P2-05 | `/robots.txt` **404**; sitemap không có `hreflang` cho VI/EN | crawl: 2/2 locale 404 |
| P2-06 | `/host/calendar` **tràn ngang 133 px** (390 px), 237 px ở VI — thẻ legend và thẻ "New listing" bị cắt | `artifacts/p9-host-calendar-mobile.png` |
| P2-07 | React **duplicate key** ở `/host/reservations`, `/host/earnings`, `/host/insights`, `/host/reviews` (id `40000000-…-000…`) → có thể render thiếu/lặp dòng | crawl console |
| P2-08 | Icon-only link/button **không có accessible name** ở shell Host (logo mobile, nút filter Inbox) — Guest/Admin sạch | crawl `unnamedSample` |
| P2-09 | Admin BOS **chỉ tiếng Anh** (`bodyLen` VI = EN ở mọi trang `/admin/*`) — cần anh xác nhận đây là chủ ý (công cụ nội bộ) thì chuyển P3 | crawl |
| P2-10 | Rate limit in-memory: sau cold start hoặc trên nhiều instance, giới hạn login/booking bị nhân lên N lần | `src/lib/rate-limit.ts` |
| P2-11 | `images.unoptimized: true` toàn site → không có srcset/AVIF, ảnh stay tải nguyên bản trên mobile | `next.config.ts` |

---

## 7. P3 — để sau

- **P3-01** `/api/health` công khai trả `dbMode`, `liveStays` (thông tin nội bộ nhẹ).
- **P3-02** `registration_code` (mã đăng ký kinh doanh) bị render trong SVG công khai `/api/stays/[slug]/speedtest-proof`.
- **P3-03** `refundGatewayTransactionIfLive` **bị định nghĩa 2 lần** (`src/lib/stripe-refund.ts` và `src/modules/payments.ts:867`) — bản trong `payments.ts` là dead code, dễ sửa nhầm chỗ.
- **P3-04** `.env.example` thiếu `OPENAI_API_KEY`, `DB_AUTO_MIGRATE`, `DB_SEED_DEMO`, `LOCAL_UPLOADS_DIR`; còn comment nhắc `/admin/demo` (đã xoá từ PR #10); vẫn để `AUTH_SECRET=vietnomad-dev-secret-change-in-production` như giá trị mẫu.
- **P3-05** Sweep journey giới hạn 200 booking/lượt — cần đo lại khi >500 booking hoạt động (đã ghi ở `PRODUCTION_READINESS.md` P1).

---

## 8. Những gì đã kiểm chứng là ĐẠT

Không phải chỉ liệt kê lỗi; các điểm sau **đã kiểm bằng bằng chứng**, không cần làm lại:

1. **RLS + quyền PostgREST:** 79/79 bảng bật RLS trên Supabase thật; `anon`/`authenticated` **không** SELECT được `users`/`bookings` (đã revoke). Đúng thiết kế 0021.
2. **Khoá demo:** `NODE_ENV=production` → không auto-migrate, không seed demo (`resolveBootstrapFlags`, có test); DB thật có **0** tài khoản `@vietnomad.demo`, 0 route demo.
3. **RBAC:** 157 chỗ `requireAdminPermission`; mọi route `/api/admin/*` đều kiểm quyền (2 route dùng `requireUser` nhưng có check `role !== 'admin'` bên trong); page-level `requireAdminPageAccess`.
4. **Cách ly dữ liệu chéo:** test P6 phủ "guest khác không xem được booking/thanh toán/host data"; `getConversationMessages`, `respondToPendingBooking` đều kiểm `host_id`/`guest_id`.
5. **Webhook:** Stripe HMAC (cửa sổ 300 s, timing-safe); VietQR token constant-time; webhook lặp **không** tạo giao dịch thứ hai (có test).
6. **Chuyển tiền thiếu / đến muộn / sau khi huỷ:** đều ghi `underpayment`, tạo `refund_requests`, trả 200, có notification — **đúng** và có test. (Chỉ thiếu đúng 2 nhánh ở P0-02/P0-03.)
7. **Tồn kho:** `lockRoomNightsTx` dùng `FOR UPDATE` trên `room_night_locks`, test 2 khách song song → 1 thắng/1 nhận `sold-out`, `booked=1, held=0`; instant mode khoá ngay khi tạo.
8. **Hold extension:** lazy release + sweep + cron; test hết hạn hold giải phóng đúng.
9. **Snapshot chính sách:** ghi **tại thời điểm tạo booking** (không đọc lại sau), extension có snapshot riêng (0024); booking cũ không có snapshot hiện thông báo "historical record unavailable" thay vì bịa.
10. **Noti:** dedupe key + claim `pending AND attempts < 3`; cron chạy 2 lần → 0 trùng; quá budget → hiện ở Admin.
11. **Không lộ địa chỉ trước khi trả phí:** `exactAddress`/`checkinInstructions` chỉ trả khi `RESERVED_LOCKED/confirmed/…`.
12. **Không có phí ẩn:** 12% chỉ trên tiền thuê; cọc nằm ngoài tổng (27/27 check P8); cọc `required:false` vẫn là khai báo hợp lệ.
13. **i18n:** 82 tổ hợp crawl — VI chuyển đúng (`vn_locale`), không rò chuỗi tiếng Anh trên Stay Detail/Checkout/My Trips/Home/Stays (sau khi sửa probe), `<html lang>` khớp.
14. **CSP/header:** CSP nonce + `frame-ancestors 'none'`, HSTS, nosniff, Permissions-Policy; không có Stripe.js nên `connect-src 'self'` không chặn thanh toán.
15. **Uploads:** chống path traversal (`resolve` + `startsWith(base)`), chỉ phục vụ ảnh.
16. **Money consistency 4 bề mặt** (booking `VN-940218`): Guest `$450 = $48 + $402` (USD theo preference) · Host `10.200.000 ₫` · Host earnings `10.200.000 ₫` · Admin `1.224.000 ₫` + `11.424.000 ₫`. Quy đổi nhất quán, đúng bất biến "tổng = thuê + phí". *Duy nhất* badge Payment bị lệch do P2-03 (dữ liệu seed).

---

## 9. Kế hoạch migration (0023, 0024) — chờ anh duyệt

### 9.1 Blocker hiện tại
- 0023/0024 **chưa chạy** ở bất kỳ PostgreSQL thật nào.
- **Chưa có staging chính thức** do anh chỉ định. Ứng viên tốt nhất: project `du_lich` (PG 17, schema P7, RLS đã bật, dữ liệu thử).
- PGlite không chứng minh được: isolation, `FOR UPDATE` đa tiến trình, DDL trên bảng lớn, PostgREST/RLS.

### 9.2 Ba lựa chọn (không tạo chi phí nào khi chưa được duyệt)

| Lựa chọn | Được gì | Không được gì | Chi phí |
| --- | --- | --- | --- |
| **A. `du_lich` làm staging** (khuyến nghị chính) | Đúng Supabase, đúng RLS, đúng PG 17; apply 0023/0024 rồi chạy full test + smoke E2E | Không phải môi trường "trắng"; lịch sử migration trong project không đầy đủ (0016–0022 được apply ngoài `schema_migrations`) | 0 |
| **B. Docker `postgres:16` local** | Kiểm đúng ngữ nghĩa SQL/lock/isolation, chạy `npm test` trên PG thật | Không có PostgREST/RLS của Supabase | 0 |
| **C. Supabase branch (clone schema)** | Môi trường trắng, tách biệt hoàn toàn | Cần plan hỗ trợ branching (Pro) | **có phí — cần anh duyệt** |

Đề xuất: **B + A** (B ngay, A sau khi anh xác nhận `du_lich` được dùng làm staging). Không dùng project nào khác, không đụng production.

### 9.3 Thứ tự thực hiện (khi được duyệt)

1. **Precheck (read-only)** trên target: `select count(*)` các bảng lớn; `REVOKE`/`RLS` state; backup `pg_dump` **trước** khi đổi gì.
2. **B (Docker PG16):** database trắng → `npm run db:migrate` (25 migration) → `npx tsx scripts/seed.ts` → `npm test` (355 test). Kỳ vọng: toàn bộ xanh **trên PG thật**, không chỉ PGlite.
3. **B (repeat):** apply 0023 → 0024 → chạy lại full test; rồi apply **lần 2** để xác nhận idempotent (`IF NOT EXISTS`).
4. **A (`du_lich`, cần anh duyệt):** `pg_dump` trước → apply 0023 → 0024 theo đúng thứ tự → chạy câu verify §9.4 → smoke: tạo 1 booking, 1 extension, 1 listing có chi phí, xem 3 console → xoá dữ liệu smoke.
5. **Production:** migration **trước**, deploy code **sau** (bắt buộc — xem P0-05). Cửa sổ bảo trì ngắn; `DB_AUTO_MIGRATE=0` (mặc định production), chạy `npm run db:migrate` như một bước deploy riêng.
6. **Sau deploy:** `/api/health`, preflight, 1 booking thật giá nhỏ, kiểm tra Admin badge "Costs incomplete (14)".

### 9.4 Câu verify sau khi apply

```sql
-- 1. Cột mới tồn tại
SELECT table_name, column_name FROM information_schema.columns
WHERE table_schema='public'
  AND ((table_name='stays' AND column_name IN ('living_costs','shared_area_sqm'))
    OR (table_name='stay_rooms' AND column_name='shared_area_sqm')
    OR (table_name='stay_extension_requests' AND column_name='policy_snapshot'));

-- 2. Không backfill: mọi listing đều "chưa khai báo", không có phí bịa
SELECT COUNT(*) FILTER (WHERE living_costs = '{}'::jsonb) AS undeclared,
       COUNT(*) FILTER (WHERE living_costs <> '{}'::jsonb) AS declared
FROM stays;

-- 3. RLS không bị nới
SELECT COUNT(*) AS rls_on FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity;

-- 4. Không có booking cũ bị đổi snapshot
SELECT COUNT(*) FROM bookings WHERE policy_snapshot IS NULL;
```

### 9.5 Rollback
`0023`/`0024` đều **additive** (`ADD COLUMN IF NOT EXISTS`, default hằng → metadata-only, không rewrite bảng). Rollback theo thứ tự ngược:
1. Revert code P8 (deploy bản trước).
2. `ALTER TABLE stay_extension_requests DROP COLUMN policy_snapshot;`
3. `ALTER TABLE stays DROP COLUMN shared_area_sqm;` · `ALTER TABLE stay_rooms DROP COLUMN shared_area_sqm;`
4. `ALTER TABLE stays DROP COLUMN living_costs;`
5. `ALTER TABLE stays ALTER COLUMN house_rules SET DEFAULT <giá trị cũ trong 0022>` (ghi rõ giá trị trước khi apply).
Lưu ý: dữ liệu khai báo chi phí sẽ mất — nên export `stays.id, living_costs` trước khi drop. `bookings.policy_snapshot` (0022, đã có) **không** bị ảnh hưởng.

---

## 10. Backup / rollback / monitoring

| Hạng mục | Hiện trạng | Đề xuất |
| --- | --- | --- |
| Backup DB | Chưa xác nhận có backup/PITR; repo không có script dump | Nếu plan hiện tại không có PITR: cron `pg_dump` hằng ngày (GitHub Action hoặc Vercel cron) đẩy ra storage ngoài + giữ 7/30 ngày; diễn tập restore 1 lần |
| Restore drill | Chưa làm (T5) | Sau khi có dump: restore vào DB trắng → `preflight` phải 0 FAIL |
| Rollback app | Vercel instant rollback (cần xác nhận đã bật) | Kiểm tra 1 lần trước launch |
| Error logging | Chỉ log stdout Vercel | Sentry (P1-07) + alert 5xx |
| Alert nghiệp vụ | `ADMIN_ALERT_WEBHOOK_URL` có code nhưng chưa dùng cho sự kiện tiền | Đẩy cảnh báo: preflight FAIL, notification `failed`, thanh toán không khớp, refund lỗi |

---

## 11. Hiệu năng / responsive / SEO / i18n

- **Hiệu năng (dev):** `/` 190 ms · `/stays` 120 ms · stay detail 199 ms · `/dashboard` 63 ms (SSR dev, chưa có ý nghĩa production). Cần đo trên staging với 500 booking + host 25 chỗ (T6).
- **Ảnh:** `images.unoptimized` → P2-11.
- **Responsive:** 41 route × 2 locale ở 390 px — chỉ `/host/calendar` tràn (P2-06), còn lại 0 px.
- **SEO:** sitemap có (34 URL) nhưng phụ thuộc `NEXT_PUBLIC_APP_URL` (P1-10); `robots.txt` 404 (P2-05); metadata từng trang có title/description.
- **i18n:** Guest/Host phủ VI tốt trong crawl; **Admin BOS chỉ EN** (P2-09, cần anh xác nhận).
- **A11y:** 0 ảnh thiếu `alt`, 0 control không tên ở Guest/Admin; Host còn icon-only (P2-08).

---

## 12. Kết luận Go / No-Go

**NO-GO ở trạng thái hiện tại.** Điều kiện để Go:

**Bắt buộc (P0):**
1. Chặn drift giá/điều kiện khi checkout (P0-01) + test.
2. Không để tiền bị treo khi hết phòng (P0-02) + test.
3. Chặn & hoàn tiền thanh toán trùng (P0-03) + test.
4. `AUTH_SECRET` fail-closed (P0-04).
5. 0023/0024 chạy trên PostgreSQL thật + deploy migration trước code (P0-05).

**Phải đóng hoặc được anh chấp nhận bằng văn bản (P1):** P1-01…P1-12. Đặc biệt P1-01/P1-03 (hoàn tiền phải thật), P1-07 (monitoring), P1-08 (backup), P1-12 (deadline listing cũ).

**Có thể sau launch:** P2 (trừ P2-03/P2-05 nên sửa sớm vì rẻ), P3.

**Ước lượng:** P0 ≈ 2–3 ngày làm + test; P1 ≈ 3–4 ngày; P2 ≈ 1–2 ngày. Không có hạng mục nào cần thêm tính năng — tất cả là sửa/hardening, đúng feature freeze.

---

## 13. Việc cần anh quyết

1. **Staging:** đồng ý dùng `du_lich` làm staging cho 0023/0024? (hoặc chỉ Docker PG16; hoặc mở Supabase branch — có phí).
2. **Deadline chuyển tiếp** cho 14 listing cũ thiếu `area_sqm`/chi phí (P1-12).
3. **Admin MFA** (P1-06) và **rate limit chia sẻ / Sentry** (P1-07) — hai mục này có thể phát sinh chi phí hạ tầng, cần anh duyệt.
4. **Backup:** PITR của Supabase hay `pg_dump` tự động ra storage ngoài (P1-08).
5. **Admin BOS chỉ tiếng Anh** — chấp nhận (chuyển P3) hay cần VI (P2)?

Sau khi anh duyệt, em sửa theo đúng thứ tự P0 → P1, mỗi mục kèm test tái hiện, rồi báo cáo lại từng bước. **Chưa merge, chưa deploy, chưa apply migration.**
