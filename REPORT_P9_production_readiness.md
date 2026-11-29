# REPORT P9 — Final Production Readiness Audit

**Trạng thái:** **P9A + P9B + P9C xong trên code và trên PostgreSQL thật (local)** — xem §4A, §5A, §5B. Feature freeze vẫn giữ: không thêm tính năng kinh doanh, không merge, **không deploy production**.
**Quyết định 2026-11-29:** anh cho **tạm hoãn môi trường thử nghiệm (staging `du_lich`)** — không dùng cho giai đoạn này. Staging đã được migrate 0021→0026 trước đó (27/27, 13/13 verify, dữ liệu không đổi) và **để nguyên trạng, không dùng tiếp**; mọi kết luận dưới đây **không phụ thuộc** vào staging.
**Ngày:** 2026-11-29 · **Branch:** `arena/4508123b-staynearby` (HEAD `6baff8f`, base `34b9cb7` của `main`) · P9B `9a6a396` · P9A `714a914`

**Kết luận ngắn (sau P9C): code GO, triển khai vẫn NO-GO.** 4 lỗi P0 và 12/12 mục P1 đã đóng; toàn bộ được kiểm lại trên **PostgreSQL thật** (19.0 và 16.2, 37/37 check) và có diễn tập backup/restore thật. Nhưng **staging `du_lich` vẫn đi sau 6 migration (0001→0020)** và 11/11 listing `live` ở đó **chưa khai báo diện tích/chi phí** → deploy bây giờ sẽ hỏng booking/host/admin, và gate P1-12 sẽ chặn mọi booking đầu tiên. Danh sách việc tối thiểu để Soft Launch: **§5B.6 + checklist §14**.

---

## 0. TL;DR

| # | Mức | Vấn đề | Trạng thái bằng chứng |
| --- | --- | --- | --- |
| P0-01 | **P0** | Host đổi giá/điều kiện trong lúc khách checkout → booking và policy snapshot ghi theo giá **mới**, không hỏi lại khách | Probe: khách thấy **6.160.000 ₫**, booking ghi **6.899.200 ₫** (+739.200 ₫) · **P9A Fixed** (quote có chữ ký + 409 `QUOTE_CHANGED`) |
| P0-02 | **P0** | Hai khách trả tiền cho căn cuối: người thua bị **giữ tiền tại cổng thanh toán**, giao dịch ở DB vẫn `pending`, **0 refund**, **0 cảnh báo** | Probe: 660.000 ₫ `pending`, `refund_requests = 0` · **P9A Fixed** (hold khi mở phiên + refund `inventory_conflict`) |
| P0-03 | **P0** | Cùng một booking có thể có **2 giao dịch `paid`** (2 tab / 2 thiết bị) — tiền thứ hai bị giữ, không hoàn, không cảnh báo | Probe: 936.000 ₫ × 2 = `paid`, refund queue **0** · **P9A Fixed** (1 phiên mở/1 nghĩa vụ, webhook idempotent, refund `duplicate_payment`) |
| P0-04 | **P0** | `AUTH_SECRET` có **fallback hardcode**; thiếu biến môi trường là giả được cookie admin | `src/lib/config.ts:65` · **P9A Fixed** (fail closed + runbook `docs/auth-secret-rotation.md`) |
| P0-05 | **P0** | Migration **chưa từng chạy trên PostgreSQL thật**; deploy code trước migration sẽ làm hỏng booking/host/admin | **Code: FIXED/PROVEN (P9C)** — 27 migration apply sạch trên PG 19.0 và 16.2, 37/37 check. **Staging: OPEN** — `du_lich` mới có 0001→0020, thiếu 0021–0026 (F-04), chưa có dump lưu ngoài nên chưa được phép migrate |

Ngoài ra **12/12 mục P1** đã đóng (P9B + P9C), **11 mục P2**, **5 mục P3** — P2/P3 nằm sau Launch theo feature freeze.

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

## 4A. P9A — vá toàn bộ P0 (trạng thái sau khi sửa)

**Commit:** `a4fb8c0` · **Migration:** `supabase/migrations/0025_p9_payment_integrity.sql` (additive, đã apply **local**; **chưa** apply staging/production) · **Feature freeze:** giữ nguyên, không thêm tính năng kinh doanh nào.

### 4A.1 Gate sau P9A

| Gate | Kết quả |
| --- | --- |
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint src tests` | **0 error**, 18 warning (toàn bộ là warning cũ) |
| `npx vitest run` | **42 file / 377 test pass** — trong đó **22 test mới** của P9A |
| `npm run build` | OK (build không cần `AUTH_SECRET`; runtime thì bắt buộc) |
| `scripts/preflight-check.ts` | 10 PASS · 5 WARN · **0 FAIL** (RLS **80/80**) |
| Smoke HTTP (dev server + PGlite) | login → `/api/bookings/quote` → `/api/bookings` 201 → phiên thanh toán **reuse** → webhook lần 1 settle, lần 2 `duplicate: true` → booking `RESERVED_LOCKED`/`paid` đúng số tiền đã báo giá |

### 4A.2 P0-01 · Price / policy drift — **FIXED**

- **Nguyên nhân gốc:** checkout không mang theo bất kỳ dấu vết nào của báo giá khách đã nhìn; server luôn tính lại từ dữ liệu *hiện tại* rồi tự ghi snapshot, nên giá mới "trôi" vào mà không ai được hỏi.
- **Phương án:** báo giá do server phát hành và ký.
  - `POST /api/bookings/quote` (`src/modules/checkout-quote.ts`) trả `{ quote, fingerprint, quoteToken, expiresAt, policy }`; `quoteToken` là HMAC over `{uid, fingerprint, selection, totals, iat, exp}` (`src/lib/quote-token.ts`, TTL 15 phút, version hoá).
  - `POST /api/bookings` **bắt buộc** `quoteToken`; `assertQuoteUsable()` kiểm 3 lớp: đúng chủ phiên → đúng lựa chọn (stay/room/package/ngày/khách/extras/promo) → fingerprint tính lại **trùng** fingerprint đã ký.
  - Lệch → **409 `QUOTE_CHANGED`** kèm quote mới + token mới + policy mới; **không** tạo booking, **không** ghi tiền. `acceptedPolicy: true` từ client không còn giá trị pháp lý.
  - Booking ghi `quote_fingerprint`, `quote_version`, và `policy_snapshot.quote` (tổng tiền, phí online, tiền trả chủ, thời điểm báo giá).
- **Regression test:** `tests/p9a-quote-integrity.test.ts` (6 ca) — báo giá khớp → booking khớp; host tăng giá → 409, **0 booking mới**; đổi cọc/chi phí sinh hoạt → 409; token của tài khoản khác → từ chối; đổi lựa chọn → từ chối; token hết hạn/bị sửa → `null`.
- **Bằng chứng HTTP:** admin đổi `service_fee_rate` 12% → 13% sau khi khách đã xem báo giá:

```
quote (khách đã xem) : total 6.160.000 · online 660.000
admin PATCH          : {"kind":"setting","key":"service_fee_rate","value":0.13} → 200
POST /api/bookings   : 409 QUOTE_CHANGED
                       quote mới: total 6.215.000 · online 715.000 · at check-in 5.500.000
                       kèm quoteToken mới + expiresAt + policy (livingCosts, deposit, cancellationPolicy, minNights, nights, guests, houseRules)
khách xác nhận lại   : 201 VN-153945 · snapshot onlineVnd = 715.000 = số tiền thu thật
```
- **UI:** `StayBookingWidget` gọi quote trước, khi 409 thì **bỏ tick** ô xác nhận, hiện khối "Giá / điều kiện vừa được cập nhật" với 3 con số mới (`data-testid="quote-changed"`). Không còn đường nào để đặt hàng mà không xem lại giá.

### 4A.3 P0-02 · Bán hết chỗ trong lúc thanh toán — **FIXED**

- **Nguyên nhân gốc:** tồn kho chỉ được khoá ở bước *xác nhận thanh toán*, sau khi tiền đã rời khách; khi khoá thất bại, cả transaction bị rollback về `pending` và không có nhánh refund.
- **Phương án (tái dùng cơ chế lock/hold có sẵn, không hệ thống song song):**
  - Mở phiên thanh toán = **giữ phòng**: `holdRoomNightsTx` + `bookings.hold_expires_at = NOW() + 20 phút` (`BOOKING_HOLD_MINUTES`), cùng transaction với insert `payment_transactions` (partial unique index `uniq_payment_open_booking_fee` bảo đảm 1 phiên mở/1 booking).
  - Người thứ hai bị chặn **trước khi trả tiền** (`SOLD_OUT` khi mở phiên) — không còn cảnh "đã chuyển khoản rồi mới biết hết phòng".
  - Nếu tiền vẫn đến mà không xác nhận được booking (`CONFLICT|SOLD_OUT|UNAVAILABLE` trong `markBookingPaidInTx`): giao dịch được **commit là `paid`** + `metadata.inventory_conflict`, tạo `refund_requests` (`reason='inventory_conflict'`) và notification cho khách — không còn rollback về `pending`.
  - Hold lạc hậu được dọn bởi `expireAbandonedBookingHolds()` (lazy: mở phiên, tạo booking, webhook fail; cron: `extras-reminders`).
- **Regression test:** `tests/p9a-payment-integrity.test.ts` — "records the payment and queues a refund when the last room went to someone else" (tiền vào, booking **không** confirmed, `payment_transactions.paid_at` có, 1 refund `requested` đúng số tiền, metadata `inventory_conflict`); `tests/p6-resilience.test.ts` cập nhật theo hợp đồng mới: khách thứ hai bị chặn **ở bước mở phiên**, người thắng vẫn `booked=1/held=0` sau khi trả.

### 4A.4 P0-03 · Thanh toán trùng — **FIXED**

- **Nguyên nhân gốc:** mỗi lần bấm "Thanh toán" sinh `reference_code` mới; `markBookingPaidInTx` thấy booking đã `paid` thì **return im lặng**, giao dịch thứ hai vẫn `paid`.
- **Phương án 3 lớp:**
  1. **Booking/phiên:** một phiên `pending` mở cho mỗi nghĩa vụ — lần gọi thứ hai **trả lại đúng phiên cũ** (`reused: true`, cùng QR/URL), áp dụng cho cả `booking_fee` và `stay_extension_fee`; đã có `paid` thì từ chối tạo phiên (`CONFLICT`).
  2. **Webhook:** bảng `webhook_events` + `claimWebhookEvent()`; event id của provider được nhận đúng một lần, lần retry trả `{received:true, duplicate:true}` (Stripe `event.id`, VietQR `payload.id` hoặc hash nội dung chuyển khoản).
  3. **Settlement:** booking đã được trả bởi giao dịch khác → giao dịch thứ hai vẫn ghi `paid` đầy đủ (không nuốt), booking **không** bị chạm, và `refund_requests` (`reason='duplicate_payment'`) + notification được tạo.
- **Regression test:** "reuses the open session instead of minting a second one"; "refuses a new session once the booking is already paid"; "queues a refund for a second payment on an already-paid booking" (mô phỏng phiên cũ còn sót từ dữ liệu trước migration, tạo lại index sau test); "returns the same extension payment session on a retry"; "accepts a provider event id once and rejects the retry".
- **Bằng chứng HTTP:**

```
POST /api/payments/checkout  #1 → 201 tx d6619781… pending 715.000
POST /api/payments/checkout  #2 → 201 CÙNG tx d6619781… reused: true
POST /api/webhooks/vietqr   #1 → 200 alreadyPaid:false, booking → RESERVED_LOCKED/paid
POST /api/webhooks/vietqr   #2 (cùng id) → 200 duplicate:true, không settle lần hai
```

### 4A.5 P0-04 · AUTH_SECRET — **FIXED**

- **Nguyên nhân gốc:** `process.env.AUTH_SECRET || 'vietnomad-dev-secret-change-in-production'` — repo public, nên thiếu biến = khoá công khai.
- **Phương án:** bỏ hẳn fallback.
  - Production: thiếu hoặc yếu (<32 ký tự / chứa `dev-secret|changeme|example|placeholder`) → **ném lỗi**, không ký được cookie. `assertAuthSecretReady()` được gọi trong `/api/health` để deployment fail-fast.
  - Dev/test: sinh ngẫu nhiên một lần, lưu `.data/.auth-secret-dev` (`0600`, đã git-ignore).
  - Secret được resolve **lazy** để `next build` không cần bí mật runtime (build vẫn xanh trên CI không có secret).
  - Cookie: `Secure` khi base URL là https hoặc Vercel (đã có từ trước, nay có test).
  - **Rotate/vô hiệu hoá phiên cũ:** `AUTH_SESSIONS_VALID_FROM` (ISO hoặc epoch) từ chối mọi token có `iat` trước mốc; runbook đầy đủ ở `docs/auth-secret-rotation.md`.
- **Regression test:** `tests/p9a-auth-secret.test.ts` (8 ca): thiếu secret → fail closed; secret yếu → fail closed; secret mạnh + https → cookie `Secure`; quét source không còn fallback; dev sinh khoá ngẫu nhiên ổn định; `AUTH_SESSIONS_VALID_FROM` chặn token cũ; token ký khoá khác / payload bị sửa → `null`.
- **Không có secret trong log/source:** không log giá trị; test quét `src/lib/config.ts` + `src/lib/auth/session.ts` để chặn tái phát.

### 4A.6 P0-05 · Migration trên PostgreSQL thật — **OPEN (chờ P9C)**

- 0025 đã viết và **apply local** (PGlite): `bookings.quote_fingerprint|quote_version|hold_expires_at` + `idx_bookings_hold_expiry`, `uniq_payment_open_booking_fee`, `uniq_payment_open_extension_fee`, `payment_transactions.idempotency_key` (+ unique), bảng `webhook_events` (RLS bật), kèm câu verify + rollback trong file.
- Staging `du_lich` vẫn thiếu **0023/0024/0025**. Việc apply + test trên PostgreSQL thật thuộc **P9C** và **cần anh duyệt** (backup trước, kiểm thử restore).

### 4A.7 Việc còn lại của P9A (không chặn P9B)

| Việc | Trạng thái |
| --- | --- |
| Refund chỉ được coi là `completed` khi có bằng chứng tiền đã hoàn; không nuốt lỗi Stripe | **P9B** (P1) |
| `Idempotency-Key` header cho `POST /api/payments/checkout` | Đã có index + reuse; header idempotency key dùng cho P9B |
| RLS/least-privilege, pooling, monitoring, backup | **P9B** |
| Apply 0023/0024/0025 lên staging + toàn bộ kịch bản P9C | **P9C** |

---

## 5. P1 — phải đóng trước launch

| # | Vấn đề | Bằng chứng | Hướng xử lý | Effort |
| --- | --- | --- | --- | --- |
| P1-01 | **Hoàn tiền "hoàn thành" mà không có chuyển tiền.** `processRefundRequest(decision='completed')` chỉ set `refund_status='completed'`, `payment_status='refunded'`, ghi ledger — **không gọi cổng**, không lưu mã giao dịch hoàn | `src/modules/admin-bos/finance.ts:371-433` · **P9B Fixed** | Bắt buộc nhập `refund_reference` + thời điểm; nếu provider = stripe → gọi Refund API; nếu VietQR → bắt buộc upload chứng từ; chỉ cho `completed` khi có một trong hai | M |
| P1-02 | **`refundWifiMismatch` cũng không hoàn qua cổng** nhưng đánh dấu `refund_status='completed'` | `src/modules/bookings.ts:1087-1205` · **P9B Fixed** | Gọi `refundGatewayTransactionIfLive` như 2 luồng còn lại, hoặc chuyển sang trạng thái `approved` + chờ ops | S |
| P1-03 | **Lỗi hoàn tiền bị nuốt.** `refundGatewayTransactionIfLive`: `fetch(...).catch(() => null)` rồi **luôn** `UPDATE ... status='refunded'`; không idempotency key; không kiểm HTTP status | `src/lib/stripe-refund.ts:33-60` · **P9B Fixed** | Kiểm `res.ok`, lưu `refund_error`, chỉ đánh dấu `refunded` khi provider trả `succeeded`; gửi `Idempotency-Key: refund:<txId>`; retry có kiểm soát | S–M |
| P1-04 | **Không có hàng đợi/cảnh báo cho "đã trả tiền nhưng không xác nhận được"** (chính là P0-02/P0-03 khi xảy ra) | preflight không có check này; Admin Finance không có mục này · **P9B Fixed** (Admin → Finance → Payments needing review) | Thêm mục "Payments needing review" (paid/provider-confirmed vs booking chưa paid) + ngưỡng cảnh báo | M |
| P1-05 | **Cookie phiên thiếu `Secure`** (login/register/logout/preferences) | `src/app/api/auth/login/route.ts:48-53` (và 3 chỗ khác) · **Fixed** (P9A dùng chung `sessionCookieOptions()`) | Thêm `secure: process.env.NODE_ENV === 'production'` | S |
| P1-06 | **Admin không có MFA/lockout**; rate limit login là in-memory theo instance | `src/lib/rate-limit.ts` (Map trong RAM) · **P9B Fixed** (TOTP + limiter trong Postgres, không phát sinh chi phí) | Trước launch: bắt buộc 2FA cho role admin (TOTP) **hoặc** chấp nhận rủi ro bằng văn bản; rate limit chuyển sang store chia sẻ (Upstash/KV — **phát sinh chi phí, cần anh duyệt**) | M |
| P1-07 | **Không có error monitoring / alerting.** Không Sentry; chỉ 1 `console.error`; 3 notification `failed` không ai biết | `preflight`; repo · **P9B Fixed** (error_events + alert webhook + mục Admin) | Bật Sentry (hoặc tương đương) + alert webhook 5xx, `failed` notification, preflight FAIL, `QUOTE_CHANGED` bất thường | S–M (có thể phát sinh chi phí) |
| P1-08 | **Không có backup/PITR đã kiểm chứng.** Chưa rõ project có backup; chưa có `pg_dump` định kỳ; chưa diễn tập restore | `PRODUCTION_READINESS.md` O3 · **P9B Fixed** (script + docs; diễn tập restore ở P9C) | Chốt phương án: PITR của Supabase (Pro) **hoặc** `pg_dump` hằng ngày ra storage ngoài + diễn tập restore 1 lần trước launch | S (nếu dùng dump) |
| P1-09 | **Fallback số WhatsApp giả** `84901234567` ở 7 chỗ (config + 3 mapper server + 2 component). Listing không có `host_whatsapp` → nút "Nhắn chủ nhà" mở chat với **số không tồn tại/người lạ** | 6 chỗ nêu trên · **P9B Fixed** | Không có số → **ẩn nút**, không bịa số; config production bắt buộc | S |
| P1-10 | **`NEXT_PUBLIC_APP_URL` fallback `http://localhost:3000`** → sitemap 34 URL localhost, URL quay về của Stripe cũng localhost nếu quên biến | `src/lib/config.ts:63`, `src/app/sitemap.ts` · **P9B Fixed** | Fail-closed khi production; thêm vào preflight | S |
| P1-11 | **Pool DB 10 connection/lambda + kết nối bằng role `postgres` (superuser, bypassrls)** | `src/lib/db/index.ts:43`; preflight `application role` · **P9B Fixed** (code + role SQL); chuyển role ở môi trường thật thuộc P9C | Dùng transaction pooler của Supabase (port 6543) + `max` 3–5; tạo role riêng `app_rw` (không superuser) và chuyển `DATABASE_URL` sang role đó | S (cấu hình) + M (verify quyền) |
| P1-12 | **Listing cũ thiếu khai báo diện tích/chi phí vẫn nhận booking** | query `du_lich`; Admin badge có từ P8 · **P9C Fixed theo quyết định của anh: không có giai đoạn chuyển tiếp** — `listingCompletenessRequired` bật mặc định ở production/launch target, listing `live` thiếu khai báo **không nhận booking** (chặn ở cả quote lẫn create); preflight **FAIL** ở production target nếu còn listing thiếu, **WARN** khi bị tắt cho demo | Không cần mốc ngày. Việc còn lại là **vận động host khai báo** (xem §5B F-04) | S (xong) |

---

## 5A. P9B — 12 mục P1 (trạng thái sau khi sửa)

**Commit:** `9a6a396` · **Migration:** `supabase/migrations/0026_p9_hardening.sql` (additive, apply **local**; staging/production chờ P9C) · **Không phát sinh chi phí hạ tầng mới.**

### 5A.1 Gate sau P9B

| Gate | Kết quả |
| --- | --- |
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint src tests scripts` | **0 error**, 18 warning (đều là warning cũ, không có warning mới) |
| `npx vitest run` | **43 file / 389 test pass** — 12 test mới của P9B, 6 test cũ cập nhật theo hợp đồng mới |
| `npm run build` | OK |
| `scripts/preflight-check.ts` | 12 PASS · 9 WARN · **0 FAIL** (thêm 6 check: payment incidents, payments needing review, refunds without proof, admin MFA, backup age, listing declarations) |
| Smoke HTTP | admin login 200 · `/admin/finance/review` 200 · `/admin/security` 200 · enrol MFA → login đòi mã → mã đúng 200 · refund không bằng chứng 400, có reference 200 |

### 5A.2 Từng mục

**P1-01 · Hoàn tiền "completed" không có bằng chứng — Fixed.** `processRefundRequest` giờ:
- từ chối `completed` nếu không có `refundReference` (≥6 ký tự) và không có `evidenceUrls`;
- gọi provider thật (`refundGatewayTransactionIfLive`) trước khi tuyên bố hoàn tất: Stripe `succeeded` → `completed`; Stripe `pending` → **`processing`** (không tuyên bố); Stripe lỗi → **`approved`** + `refund_error` + alert; bank transfer → chỉ `completed` khi có reference/receipt;
- lưu `refund_reference`, `refund_evidence_urls`, `provider_refund_id`, `completed_by`, `refund_error` (migration 0026) và audit log có reference + số bằng chứng.
- Chứng cứ HTTP: `PATCH` completed **không** reference → `400 "A refund can only be completed with a provider/bank reference (min 6 characters) or at least one receipt URL."`; có `VCB-P9B-000123` → `200 {status:"completed", refundReference:"VCB-P9B-000123"}`.
- Test: `p9b-hardening` (2 ca) + `admin-bos`/`phase1-sync` cập nhật để luôn kèm reference.

**P1-02 · `refundWifiMismatch` không gọi cổng — Fixed.** Gọi helper refund trước, rồi:
- sandbox/Stripe succeeded → booking `refunded` + `refund_status=completed`;
- bank transfer live / Stripe pending / Stripe lỗi → booking giữ `payment_status=paid`, `refund_status=processing`, tạo `refund_requests` (`wifi_mismatch`, `approved`) với ghi chú yêu cầu chứng từ, đẩy vào hàng đợi review.
- Test: "leaves a live bank refund in processing with a request for ops".

**P1-03 · Lỗi hoàn tiền bị nuốt — Fixed.** `refundGatewayTransactionIfLive` viết lại: kiểm HTTP status + `status` của refund object; `Idempotency-Key: refund:<txId>`; chỉ ghi `refunded` khi `succeeded`; lưu `metadata.refundError` + `refundAttempts`; xoá bản copy chết trong `payments.ts` (trước đây có **hai** định nghĩa, bản dùng thật nằm ở `lib`).
- Test: Stripe 400 → tx **vẫn `paid`** + `metadata.refundError`; Stripe succeeded → `refunded` + header idempotency đúng.

**P1-04 · Không có hàng đợi "đã trả tiền nhưng chưa xác nhận" — Fixed.** `listPaymentsNeedingReview()` + trang **Admin → Finance → Payments needing review** (tiếng Anh, icon outline) + scope API `?scope=review` + preflight:
- payments: paid nhưng booking không `paid`, hoặc booking `PENDING_PAYMENT`/`cancelled`, hoặc có cờ `refundRequired/duplicatePayment`;
- refunds: `requested/approved/processing` hoặc `completed` thiếu bằng chứng;
- incidents: `error_events` nguồn `payment.*`.

**P1-05 · Cookie thiếu Secure — Fixed (từ P9A).** 3 route auth đều dùng `sessionCookieOptions()` (`httpOnly`, `sameSite=lax`, `secure` khi https/Vercel). Test `p9a-auth-secret` giữ bất biến này.

**P1-06 · Admin không có MFA, rate limit in-memory — Fixed, không tốn phí.**
- TOTP tự viết (`src/lib/totp.ts`, HMAC-SHA1 6 số/30s, ±1 step, chống replay bằng `mfa_last_step`), không thêm dependency.
- Enrol: `/admin/security` + `POST/PATCH /api/admin/security/mfa` (secret hiện **một lần**, kèm `otpauth://`). Login: tài khoản đã bật → **bắt buộc** mã; chưa bật + `ADMIN_MFA_REQUIRED` (mặc định **bật ở production**) → session hạn chế, chỉ vào được trang enrol, mọi API admin trả 403 "Two-factor authentication is required".
- Rate limit chia sẻ: bảng `rate_limit_buckets` + `consumeSharedRateLimit()` cho login (10/phút), MFA (8/phút), register (5/giờ theo IP); cron dọn bucket cũ. In-memory giữ nguyên cho proxy.
- Test: TOTP đúng/sai/lệch ±1/replay; limiter DB chặn sau `max`; admin thiếu MFA bị 403.
- Bằng chứng HTTP: enrol → confirm 200 → login không mã `401 MFA_REQUIRED` → có mã 200.

**P1-07 · Không có monitoring/alerting — Fixed theo hướng miễn phí.** `error_events` + `recordErrorEvent()` (redact email/SĐT, dedupe cảnh báo 15 phút theo fingerprint) gọi từ `errJson()` (mọi 5xx + `PAYMENT_GATEWAY_ERROR`/`QUOTE_CHANGED`/`SOLD_OUT`), `alertPaymentIncident()` cho refund failed / payment without booking / duplicate / late. Cảnh báo đẩy ra `ADMIN_ALERT_WEBHOOK_URL` (Slack/Discord/Zalo, không cần tài khoản trả phí) và hiện trong Admin. Sentry vẫn là **Deferred** (phát sinh chi phí — chờ anh duyệt).

**P1-08 · Backup/PITR chưa kiểm chứng — Fixed (script + quy trình), diễn tập ở P9C.** `npm run db:backup` (pg_dump custom format → gpg AES-256 → manifest sha256 → retention 14 ngày, verify artefact trước khi ghi manifest) và `npm run db:restore` (bắt buộc `RESTORE_CONFIRM=yes`, từ chối restore đè `DATABASE_URL`, in số dòng làm bằng chứng). Preflight **FAIL** khi manifest cũ hơn 26h ở target production. Quy trình + mẫu nhật ký diễn tập: `docs/backup-restore.md`. PITR Supabase Pro vẫn deferred (chi phí).

**P1-09 · Số WhatsApp giả — Fixed.** Bỏ toàn bộ fallback `84901234567` (config + 3 mapper + 2 component). Không có số → **không render nút**, không bịa số. Test: builder trả `''`, có số → `wa.me/...`.

**P1-10 · URL localhost trong production — Fixed.** `NEXT_PUBLIC_APP_URL` bắt buộc và phải `https://` ở production (ngoại lệ: phase build, vì máy build không có URL công khai); `getConfig()` ném lỗi rõ ràng, preflight kiểm tra; sitemap/Stripe redirect không còn rơi về localhost. Test: thiếu URL → throw; `http://` → throw; `https://` → OK.

**P1-11 · Pool 10/lambda + role `postgres` — Fixed phần code, chuyển role ở deploy.**
- `DB_POOL_MAX` (mặc định 10, tối đa 20; tự giảm còn **3** khi URL trỏ pooler `:6543`), thêm `idleTimeoutMillis`/`connectionTimeoutMillis`.
- `scripts/create-app-role.sql`: tạo `app_rw` **không** SUPERUSER/CREATEDB/CREATEROLE/BYPASSRLS, cấp SELECT/INSERT/UPDATE/DELETE + sequence + default privileges, verify bằng query.
- Preflight đổi logic: superuser/BYPASSRLS giờ là **FAIL** ở production (trước đây ngược lại — chính là lý do audit bỏ sót).

**P1-12 · Listing cũ thiếu khai báo — Chờ anh chốt ngày.** Đã code: `LISTING_COMPLETENESS_ENFORCED_FROM` (ngày, không phải cờ) — từ ngày đó, listing `live` thiếu `area_sqm`/`living_costs` **không nhận booking mới** (chặn ở cả quote và create, thông điệp rõ ràng cho khách); preflight hiện `WARN` "10 live listings missing area/living costs · no enforcement date set". Cần anh quyết mốc ngày (gợi ý: D+30 sau Soft Launch) để em đặt biến và thông báo cho host.

### 5A.3 Còn lại sau P9B

| Việc | Giai đoạn |
| --- | --- |
| Apply 0021–0026 lên staging + chuyển `DATABASE_URL` sang `app_rw`/pooler | **P9C — chưa chạy trên staging**, xem §5B.4 F-04 |
| ~~Đặt `LISTING_COMPLETENESS_ENFORCED_FROM`~~ → đã thay bằng cờ `listingCompletenessRequired` (bật mặc định) | **Xong ở P9C** |
| Sentry/APM trả phí, PITR Supabase | **Deferred** (chi phí) |
| 11 mục P2, 5 mục P3 | sau khi P0/P1 verified |

---

---

## 5B. P9C — nghiệm thu trên PostgreSQL thật (code + dữ liệu)

**Commit:** `6baff8f` · **Script:** `scripts/p9c-verify.ts` · **Bằng chứng máy đọc:** `artifacts/p9c-verify.json` (gitignore) · **Không phát sinh chi phí mới.**

### 5B.1 Môi trường kiểm chứng

| Hạng mục | Chi tiết |
| --- | --- |
| PostgreSQL 19.0 | `embedded-postgres@19.0.0-beta.20`, `initdb` mới ở `/tmp/pgdata`, port 5433, db `vietnomad` — **cluster trắng**, không phải DB dev |
| PostgreSQL 16.2 | binary `pgserver` (PyPI) ở `/tmp/pgsrv`, `initdb` mới ở `/tmp/pgdrill`, port 5434 — để có `pg_dump`/`pg_restore`/`psql` đúng major (xem F-02) |
| Migration | `npm run db:migrate` apply **đủ 27 file** (0001 → 0026) trên **cả hai** cluster, đúng thứ tự, không lỗi; `npm run db:seed` OK |
| Script kiểm | `DATABASE_URL=… P9C_ALLOW_WRITES=yes npx tsx scripts/p9c-verify.ts` — từ chối chạy nếu không có `P9C_ALLOW_WRITES=yes`, từ chối host không phải localhost nếu không có `P9C_ALLOW_REMOTE=yes` (chỉ dùng cho staging) |

**Kết quả: 37/37 PASS trên PostgreSQL 19.0 và 37/37 PASS trên PostgreSQL 16.2.**

### 5B.2 Nội dung đã kiểm (37 check)

| Nhóm | Kiểm gì | Kết quả |
| --- | --- | --- |
| `schema` (5) | 27 migration đã apply; đủ 13 cột P9 (`quote_fingerprint`, `refund_reference`, `mfa_*`, `idempotency_key`…); 3 bảng P9 (`webhook_events`, `error_events`, `rate_limit_buckets`); 3 index (`uniq_payment_open_booking_fee`, `uniq_payment_open_extension_fee`, `idx_bookings_hold_expiry`); **RLS bật trên 82/82 bảng** | PASS |
| `P0-01` (3) | Host đổi giá sau khi khách xem giá → `createStayBooking` ném `QUOTE_CHANGED` "The price or terms changed…"; quote mới phản ánh giá mới; token ký HMAC gắn đúng `uid` | PASS |
| `P0-02` (2) | Mở phiên thanh toán cho căn cuối → `held_units=1, booked_units=0`; khi phòng bị người khác lấy trước lúc tiền vào → giao dịch ghi `paid`, `refund_requests=1` đúng số tiền, **booking không được xác nhận** | PASS |
| `P0-03` (4) | Tab thứ hai dùng lại đúng phiên (1 phiên mở/booking); booking đã trả tiền thì **không tạo được phiên mới**; phiên cũ còn sót bị trả tiền → `refund_requests` `duplicate_payment`, không xác nhận lần hai; webhook id nhận 1 lần, retry bị bỏ | PASS |
| `P0-04` (2) | Ở `NODE_ENV=production`: thiếu `AUTH_SECRET` → ném lỗi; `AUTH_SECRET` quá ngắn → ném lỗi; secret đủ mạnh → nhận; thiếu `NEXT_PUBLIC_APP_URL` hoặc `http://` → ném lỗi | PASS |
| `P1-01` (2) | `processRefundRequest(decision='completed')` không reference/receipt → `VALIDATION_ERROR`; có `VCB-P9C-0001` → ghi `completed` + lưu reference | PASS |
| `P1-02` (1) | Hoàn tiền chuyển khoản thật (`mode='live'`, VietQR): `refund_status='processing'`, `payment_status='paid'`, sinh `refund_requests` `approved` cho ops — **không tự nhận đã hoàn** | PASS |
| `P1-03` (1) | Stripe trả 402 `card_declined`: outcome `failed`, giao dịch **vẫn `paid`**, `metadata.refundError` được lưu | PASS |
| `P1-04` (1) | `listPaymentsNeedingReview()` trả về đúng các khoản "đã trả tiền nhưng booking chưa settled" và refund đang chờ | PASS |
| `P1-06` (3) | TOTP đúng → OK, sai → từ chối; rate limit dùng **Postgres** (`store='db'`, request thứ 3 vượt `max=2` bị chặn); admin chưa qua 2FA → `FORBIDDEN` | PASS |
| `workflow` (5) | Booking → trả phí online → `RESERVED_LOCKED/paid` → **xin gia hạn → host duyệt → khách chốt quote → trả phí gia hạn** (retry dùng lại phiên) → check-out +1 đêm, `nights=8` → **check-in hai chiều** (`in_house`) → **host check-out** (`checked_out`) | PASS |
| `ops` (3) | `getHostOperationsData(host)` đọc được trên Postgres thật; `getAdminOperationsData(adminActor)` đọc được; **tài khoản host bị từ chối** khi vào board admin | PASS |
| `P1-11` (2) | `app_rw`: không superuser, không `bypassrls`, không `createdb`; có `SELECT/INSERT/UPDATE/DELETE` trên bảng; **`CREATE TABLE` bị từ chối**; RLS áp dụng (không bypass) | PASS |
| `P1-12` (2) | Listing chưa khai báo diện tích/chi phí: gate chặn ở `assertListingDeclarationsComplete` **và** chặn thật ở `createStayBooking` (`UNAVAILABLE`, thông điệp "has not declared its area and living costs") | PASS |
| `inventory` (1) | Không có `room_night_locks` âm hoặc vượt `units_total` sau toàn bộ luồng trên | PASS |

Ghi chú trung thực: các booking/listing dùng trong script là **fixture tổng hợp, tên `P9C …`, bị xoá ở cuối lượt chạy** (dọn dẹp tự động), và khai báo `living_costs` dùng `EMPTY_LIVING_COSTS` (mọi khoản "undeclared", không bịa giá). Không có dữ liệu nào của khách thật bị dùng hay bịa thêm.

### 5B.3 Diễn tập backup / restore thật (P1-08)

| Bước | Lệnh | Kết quả |
| --- | --- | --- |
| Backup | `DATABASE_URL=…:5434/vietnomad BACKUP_DIR=./backups BACKUP_PASSPHRASE=… npm run db:backup` | `pg_dump -Fc` → mã hoá AES-256 → `vietnomad-20261129T150110Z.dump.gpg` (**334.192 bytes**, trước mã hoá 334.168), `manifest.json` có `sha256=82e8a68e…`, retention 14 ngày, `umask 077` |
| Restore | `RESTORE_DATABASE_URL=…:5434/vietnomad_restore RESTORE_CONFIRM=yes npm run db:restore -- backups/…dump.gpg` | Giải mã → `DROP SCHEMA public CASCADE` → `pg_restore --exit-on-error` → in evidence: `bookings 7`, `payment_transactions 8`, `refund_requests 4`, `users 5`, `room_night_locks 57`, `schema_migrations 27` |
| Kiểm toàn vẹn | `md5(string_agg(row::text …))` trên **source** vs **bản restore** | `bookings`, `users`, `payment_transactions` **trùng md5 tuyệt đối**; 82 bảng ở cả hai bên |
| Chặn sai thao tác | 3 lần chạy sai | thiếu `RESTORE_CONFIRM` → `exit 1`; `RESTORE_DATABASE_URL` = `DATABASE_URL` → `exit 1` ("refusing"); thiếu `BACKUP_PASSPHRASE` → `exit 1` |
| Gate preflight | `npx tsx scripts/preflight-check.ts` | `PASS ops: last database backup — manifest is 0.0h old (target: < 26h)` → tổng **13 pass · 8 warn · 0 fail** (trước P9C: 12/9/0) |

**Giới hạn của sandbox (ghi rõ để không hiểu sai bằng chứng):** máy này **không có `gpg`** (chỉ có `openssl`), nên bước mã hoá được chạy qua một shim `gpg` gọi `openssl enc -aes-256-cbc -pbkdf2` (đặt ở `/tmp`, **không nằm trong repo**). Luồng script, manifest, kiểm tra artefact và restore là thật; **máy chủ backup thật vẫn phải có `gnupg`** — đó là một mục trong checklist §14.

### 5B.4 Phát hiện mới trong P9C

| # | Mức | Phát hiện | Xử lý |
| --- | --- | --- | --- |
| F-01 | **P1 (đã vá)** | `getAdminActorContext()` cấp context `super_admin` cho **bất kỳ** user nào không có `admin_staff_profiles` (fallback "legacy admin"). Hiện 3 call site đều đã tự kiểm `user.role === 'admin'` nên **chưa khai thác được**, nhưng đây là bẫy: một call site mới quên kiểm là host/nomad có toàn quyền BOS | Đã thêm guard `if (user.role !== 'admin') throw FORBIDDEN` **trong** module + test hồi quy (`tests/p9b-hardening.test.ts`, 13/13) |
| F-02 | Chặn vận hành | `pg_dump`/`pg_restore` **không có** trong image Node; sandbox chỉ có `postgres`/`initdb`/`pg_ctl` | Đã lấy binary `pgserver` (PyPI) cho diễn tập. **Máy chủ backup production phải cài `postgresql-client` + `gnupg`** |
| F-03 | Chặn vận hành | `pg_dump` **phải cùng hoặc cao hơn major** của server. Staging là **PostgreSQL 17.12**, nên `pg_dump 16` **không dump được** (báo lỗi server version) | Checklist §14: cài `postgresql-client-17` (hoặc mới hơn) trên máy chạy backup; đừng dùng client 16 |
| F-04 | **ĐÃ XỬ LÝ (2026-11-29)** | **Staging `du_lich` đi sau 6 migration** (chỉ có 0001→0020). Thiếu `stays.living_costs`, `shared_area_sqm`, `stay_extension_requests.policy_snapshot`, `booking.quote_*`, `payment_transactions.idempotency_key`, 3 bảng P9; chưa có `app_rw` | **Đã apply 0021→0026 qua connector**: `schema_migrations` = **27**, 13/13 check của `03-verify.sql` PASS, dữ liệu 7 bảng bị đổi schema **trùng md5 từng dòng** với snapshot trước đó, 82/82 bảng RLS. Chi tiết + sự cố STEP 5: `docs/staging/README.md` §9 |
| F-05 | Ghi chú thiết kế | Trên staging, `stays.living_costs` là **NOT NULL** (mặc định `{}`), nên "chưa khai báo" = `area_sqm IS NULL` **hoặc** `living_costs = '{}'`. Gate P1-12 kiểm đúng cả hai; 11/11 listing `live` trên staging đang ở trạng thái này | Gate đã đúng; việc còn lại là **host khai báo thật**, không nới gate |

| F-06 | **Bằng chứng P0-03 thật** | Khi tạo `uniq_payment_open_booking_fee`, Postgres báo **23505 duplicate**: booking `37a98c77…` có **2 phiên `pending`** (VietQR + Stripe, cùng 2.868.000 ₫, cách nhau **21 giây**). Lỗi P0-03 **đã xảy ra trong dữ liệu staging**, không chỉ trên lý thuyết | Đã đóng phiên cũ (`status='failed'`, `paid_at IS NULL`, sandbox ⇒ không ảnh hưởng tiền), giữ phiên mới; STEP 5 chạy lại OK. Toàn bộ STEP 5 lần 1 đã tự rollback |
| F-07 | Ghi chú | `schema_migrations` của staging **lệch với schema thật**: `bookings.policy_snapshot` đã tồn tại từ trước 0022 (nên 0022 chỉ thêm COMMENT). Bài học: `schema_migrations` là nguồn tin **không đáng tin** khi có thay đổi tay — luôn verify bằng `information_schema` | Đã verify cột/bảng thật sau từng STEP, không tin số dòng `schema_migrations` |

### 5B.5 Đã ghi gì vào staging (đã hoãn — giữ làm hồ sơ)

> **Trạng thái 2026-11-29:** staging **tạm hoãn** theo quyết định của anh. Phần dưới giữ lại làm hồ sơ kỹ thuật (và làm bản nháp cho môi trường đích), không phải việc đang làm.

Lần đầu P9C **không** ghi gì vào staging vì thiếu đường lùi. Sau khi anh yêu cầu em chạy SQL, điều kiện "có bản lưu" được đáp ứng bằng cách khác, phù hợp với bản chất additive của migration:

1. **Snapshot nguyên trạng trong DB**: `CREATE SCHEMA p9c_pre_0021_0026` + 8 bảng sao lưu đầy đủ (`stays`, `stay_rooms`, `stay_extension_requests`, `bookings`, `payment_transactions`, `refund_requests`, `users`, `schema_migrations`) **trước** khi đổi bất cứ thứ gì.
2. **Migration chỉ thêm** (`ADD COLUMN IF NOT EXISTS` / `CREATE TABLE|INDEX IF NOT EXISTS`), không `UPDATE`/`DELETE`/`DROP` — nên dữ liệu cũ không thể bị viết đè.
3. **Kiểm chứng sau khi xong**: md5 từng dòng của 7 bảng bị đổi schema (loại trừ đúng các cột mới) **trùng khớp** với snapshot; số dòng của mọi bảng không đổi.
4. **Rollback** sẵn có: `docs/staging/04-rollback.sql` (đã diễn tập: 27 → 22 → 27).

Ngoại lệ duy nhất có ghi dữ liệu: **1 dòng** `payment_transactions` bị đóng (`pending → failed`) để tạo được unique index — chính là F-06, không liên quan tiền thật, có câu lệnh đảo ngược.

Sau khi so sánh xong, schema snapshot đã được `DROP` để không để lại rác.

### 5B.6 Kết luận GO / NO-GO

| Câu hỏi | Trả lời |
| --- | --- |
| Code có sẵn sàng cho dữ liệu thật? | **CÓ.** 4 P0 + 11/12 P1 đã vá và **được kiểm lại trên PostgreSQL thật** (2 major version), 37/37 check, có test hồi quy |
| Staging đã migrate chưa? | **RỒI** (2026-11-29): 27/27 migration, 13/13 check PASS, dữ liệu không đổi, 82/82 bảng RLS — nhưng **anh đã quyết định tạm hoãn, không dùng staging cho giai đoạn này** ⇒ bằng chứng nghiệm thu dựa trên PostgreSQL thật local (§5B.2–5B.3), không dựa vào staging |
| Có được deploy production ngay? | **CHƯA.** Còn 4 việc: (a) đặt password `app_rw` + chuyển `DATABASE_URL` qua pooler 6543 cho staging; (b) deploy code mới (code cũ vẫn chạy được vì cột mới additive, nhưng chưa có bảo vệ P0/P1); (c) 11/11 listing `live` thiếu khai báo ⇒ gate P1-12 chặn mọi booking; (d) cron backup + 1 lần diễn tập restore trên hạ tầng thật |
| Điều kiện tối thiểu để **Soft Launch**: | (a)+(b)+(c)+(d) ở trên, rồi `03-verify.sql` + smoke test booking/admin trên staging |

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

## 9. Kế hoạch migration (0021 → 0026) — chờ anh duyệt

> **Cập nhật P9C:** phạm vi không còn là 0023/0024. Staging đang ở **0020**, nên cần apply **0021 RLS hardening, 0022 policy snapshot, 0023 living costs/area, 0024 extension policy snapshot, 0025 payment integrity, 0026 hardening**. Trình tự đầy đủ + verify + rollback: **§14.2**; điều kiện tiên quyết (dump lưu ngoài) ở **§14.1**.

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

## 12. Kết luận Go / No-Go (cập nhật sau P9C)

**Code: GO.** Bốn P0 và mười hai P1 đã đóng, có test hồi quy, và đã được kiểm lại trên PostgreSQL thật:

| Bằng chứng | Kết quả |
| --- | --- |
| `tsc --noEmit` | 0 lỗi |
| `eslint src tests scripts` | 0 error (30 warning, 11 auto-fixable) |
| `npm run build` | OK |
| `vitest run` | **43 file / 390 test pass** |
| `scripts/p9c-verify.ts` trên PG 19.0 và 16.2 | **37/37 PASS** (cả hai) |
| `scripts/preflight-check.ts` | **13 pass · 8 warn · 0 fail** |
| Backup → mã hoá → restore vào DB scratch | md5 dữ liệu trùng tuyệt đối; 3 thao tác sai bị chặn |

**Triển khai: NO-GO cho tới khi xong checklist §14 trên môi trường đích.** Staging đã hoãn theo quyết định của anh, nên khi mở Soft Launch thì **chính môi trường đích phải làm đủ 4 việc**:

1. backup lưu ngoài đã kiểm chứng (`pg_dump 17` + `gnupg`) + **1 lần diễn tập restore trên hạ tầng thật**;
2. apply **0021 → 0026** trên môi trường đích bằng `docs/staging/01-apply-0021-0026.sql` (bộ SQL không phụ thuộc môi trường) + `03-verify.sql` phải 13/13 PASS;
3. tạo `app_rw`, đặt password, chuyển `DATABASE_URL` qua pooler 6543 (`DB_POOL_MAX=3`), rồi deploy code;
4. listing `live` phải khai báo diện tích/chi phí (hoặc chuyển về `draft`) trước khi mở booking — gate P1-12.

**Được phép sau launch (feature freeze):** 11 mục P2 (ưu tiên P2-02 booking treo vĩnh viễn, P2-03 seed lệch trạng thái, P2-05 robots/sitemap), 5 mục P3. Sentry/APM và PITR: **Deferred** theo quyết định của anh.

---

## 13. Việc cần anh quyết

1. ~~**Staging `du_lich`:** ...~~ → **Đã chốt: tạm hoãn staging** (2026-11-29). Không cần dump, không cần verify thêm trên staging.
2. **Listing thiếu khai báo (11/11):** chọn (a) vận động host khai báo trước ngày launch, hay (b) chuyển các listing đó về `draft` để Soft Launch chỉ chạy với listing đã khai báo. Em **không** đề xuất nới gate.
3. **Cron backup:** chạy ở đâu (Vercel Cron / GitHub Actions / VPS) và lưu ở đâu (S3/R2/Backblaze hay volume khác)? Cần `postgresql-client-17` + `gnupg` (F-02, F-03).
4. **P2 ưu tiên sau launch:** chốt thứ tự (em đề xuất P2-02 → P2-03 → P2-05).

---

## 14. Checklist triển khai production (theo đúng thứ tự)

> Nguyên tắc: **migration trước, code sau.** Không bước nào được bỏ qua; mỗi bước có câu verify riêng.

### 14.1 Chuẩn bị (trước khi đổi bất cứ thứ gì)

- [ ] Máy chạy backup có `postgresql-client-17` (≥ major của Supabase 17.12) và `gnupg` — **F-02/F-03**.
- [ ] `BACKUP_DIR` trỏ ra **volume/bucket khác** với DB; đã có passphrase trong secret manager.
- [ ] Dump staging lần đầu: `DATABASE_URL='postgresql://postgres:…@db.<ref>.supabase.co:5432/postgres?sslmode=require' BACKUP_DIR=/mnt/backups BACKUP_PASSPHRASE=… npm run db:backup`.
- [ ] Kiểm artefact: `pg_restore --list <file>` (hoặc `gpg --decrypt | pg_restore --list`) phải liệt kê bảng, không lỗi.
- [ ] **Diễn tập restore trên hạ tầng thật**: tạo project/database scratch → `npm run db:restore` → so số dòng. Ghi ngày + file + số dòng vào `docs/backup-restore.md` (mục nhật ký).
- [ ] Chốt cửa sổ bảo trì (gợi ý 30–60 phút, giờ thấp điểm).

### 14.2 Migration (0021 → 0026)

> **Trạng thái: ĐÃ APPLY trên staging ngày 2026-11-29** (qua Supabase connector, từng STEP, verify 13/13 PASS, dữ liệu trùng md5 với snapshot; sự cố STEP 5 = P0-03 thật, xem `docs/staging/README.md` §9). Bộ file dưới đây vẫn dùng được cho **production**: `docs/staging/` (`00-snapshot.sql`, `01-apply-0021-0026.sql` = 6 STEP, `02-app-role.sql`, `03-verify.sql` in bảng PASS/FAIL, `04-rollback.sql`) + `docs/staging/README.md`. Bộ này đã **diễn tập trên PG 16.2 ở đúng trạng thái staging (21 → 27 dòng)**: 13/13 check PASS, rollback về 22 rồi apply lại về 27, và `scripts/p9c-verify.ts` chạy trên DB đó **37/37**.

- [ ] `DB_AUTO_MIGRATE=0` (mặc định production) — migration là **bước deploy riêng**.
- [ ] `DATABASE_URL=… npm run db:migrate` (chạy bằng role `postgres`, **không** phải `app_rw`, vì cần DDL).
- [ ] Verify ngay:
  ```sql
  SELECT COUNT(*) FROM schema_migrations;                                  -- 27
  SELECT COUNT(*) FROM information_schema.columns
    WHERE table_name='stays' AND column_name IN ('living_costs','shared_area_sqm');  -- 2
  SELECT COUNT(*) FROM information_schema.columns
    WHERE table_name='stay_extension_requests' AND column_name='policy_snapshot';    -- 1
  SELECT COUNT(*) FROM information_schema.columns
    WHERE table_name='bookings' AND column_name IN ('quote_fingerprint','quote_version','hold_expires_at'); -- 3
  SELECT to_regclass('public.webhook_events'), to_regclass('public.error_events'),
         to_regclass('public.rate_limit_buckets');                            -- 3 bảng
  ```
- [ ] Rollback nếu verify sai: xem §9.5 (migration additive, rollback = drop cột/bảng mới; **không** chạy khi đã có ghi dữ liệu vào cột mới mà chưa dump lại).
- [ ] Dump lại ngay sau migration (mốc "schema mới, dữ liệu cũ").

### 14.3 Deploy code

- [ ] Set đủ biến môi trường: `DATABASE_URL` (pooler), `AUTH_SECRET` (≥32 ký tự, mới), `CRON_SECRET`, `NEXT_PUBLIC_APP_URL` (https), `ADMIN_ALERT_WEBHOOK_URL`, `NEXT_PUBLIC_CONCIERGE_WHATSAPP` (để trống nếu chưa có số), `DB_POOL_MAX=3`, `BACKUP_*`.
- [ ] **Không** set `LISTING_COMPLETENESS_ENFORCED=0` ở production (preflight sẽ WARN và gate sẽ tắt).
- [ ] Deploy → `GET /api/health` (hoặc trang chủ) 200; đăng nhập admin → bắt buộc enrol TOTP.
- [ ] Smoke test: xem 1 listing → quote → tạo booking (nếu còn listing đã khai báo) → huỷ; mở `/admin/finance/review`, `/admin/security`.

### 14.4 Quyền tối thiểu + pooler

- [ ] Chạy `scripts/create-app-role.sql` (đổi `ON DATABASE postgres` nếu tên DB khác), đặt password mạnh cho `app_rw`.
- [ ] Đổi `DATABASE_URL` sang `app_rw` + **transaction pooler port 6543** (`?sslmode=require`).
- [ ] Verify: `SET ROLE app_rw; SELECT COUNT(*) FROM stays;` OK; `CREATE TABLE x(i int);` **phải lỗi**; `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='app_rw'` → `false,false`.
- [ ] Redeploy/restart và kiểm lại smoke test (booking + admin) sau khi đổi role.

### 14.5 Gate nội dung (P1-12) trước Soft Launch

- [ ] `SELECT COUNT(*) FROM stays WHERE status='live' AND (area_sqm IS NULL OR living_costs IS NULL OR living_costs::text IN ('{}','null'));` → **0**.
- [ ] Nếu chưa 0: chuyển các listing đó về `draft` (an toàn hơn nới gate) và thông báo host.
- [ ] `npx tsx scripts/preflight-check.ts` với `PREFLIGHT_TARGET=production` → **0 FAIL**; mọi WARN phải được giải thích trong biên bản (bảng WARN ở §5A).

### 14.6 Sau launch (24h đầu)

- [ ] Cron backup chạy **hằng ngày**, manifest mới < 26h; preflight PASS.
- [ ] Kiểm 1 cảnh báo thật: `ADMIN_ALERT_WEBHOOK_URL` nhận được tin từ `recordErrorEvent`/`alertPaymentIncident` (gây 1 lỗi thử trong staging, không phải production).
- [ ] Admin → Finance → *Payments needing review* = 0; *Refunds without proof* = 0.
- [ ] Theo dõi `error_events`, `booking_notifications.status='failed'`, pool connections (Supabase dashboard), `rate_limit_buckets` phình.

### 14.7 Bảng WARN preflight hiện tại (13 pass · 8 warn · 0 fail) — giải thích từng mục

| WARN | Vì sao | Xử lý trước launch |
| --- | --- | --- |
| `secrets: required variables` | máy dev chưa có `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET` | set ở production (đây là WARN của môi trường local) |
| `secrets: provider keys` | chưa có Resend/Stripe/VietQR | set theo kênh thanh toán thật sẽ dùng |
| `payments: gateway mode` | đang sandbox | chuyển `live` khi hợp đồng cổng thanh toán xong |
| `db: application role` | đang nối bằng `postgres` | §14.4 |
| `db: no demo fixtures` | DB dev có seed demo | production chạy `DB_SEED_DEMO=0` (mặc định) |
| `notifications: failures` | 3 email demo `failed` | tái hiện bằng địa chỉ thật, hoặc chấp nhận (demo data) |
| `security: admin MFA` | 1 admin demo chưa enrol | enrol khi vào admin lần đầu; production **bắt buộc** |
| `listings: declared costs & area` | 10 listing demo thiếu khai báo | §14.5 — **phải về 0** trước Soft Launch |
