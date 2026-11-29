# REPORT P5B — Stay Extension (gia hạn kỳ lưu trú)

**Branch:** `arena/90e46f1c-staynearby` · base P5 `9906577` · **chưa merge, chưa deploy, chưa apply migration lên production**
**Phạm vi:** P5B theo 7 nhóm yêu cầu gộp trong giai đoạn P5 (backend, API, payment hook, UI Guest/Host/Admin, test, screenshot).
**Nguyên tắc:** không dựng payment engine hay booking engine song song — tái sử dụng `payments.ts`, inventory (`room_night_locks`), journey notifications và Admin Operations hiện có.

---

## 1. Tóm tắt kết quả

| Hạng mục | Kết quả |
| --- | --- |
| Migration | `supabase/migrations/0020_stay_extension_flow.sql` (chỉ áp dụng local PGlite; **chưa** apply production) |
| Module backend | 4 module mới: `stay-extension-core`, `stay-extensions`, `stay-extension-settlement`, `stay-extension-notify` |
| API | 6 route mới (5 nghiệp vụ + 1 host) + mở rộng `POST /api/payments/checkout` với `purpose='stay_extension_fee'` |
| UI | `StayExtensionPanel` (Guest, trong My Trips) · `HostExtensionDecisions` (Host Operations) · mục ngoại lệ trong Admin Operations |
| Test | `tests/stay-extension.test.ts` **19/19 PASS**; toàn repo **279/279 PASS (32 file)** — gồm regression P1–P5 |
| Gates | `tsc --noEmit` PASS · `eslint src tests` **0 error / 17 warning** · `vitest run` PASS · `npm run build` PASS |
| Screenshot | 13 ảnh `artifacts/p5b-extension-*.png` (desktop + mobile), kịch bản end-to-end **43/43 bước PASS** |

---

## 2. Luồng nghiệp vụ đã triển khai (đúng thứ tự yêu cầu §1)

1. Khách mở **My Trips → Extend this stay**, chọn ngày trả phòng mới.
2. `GET /api/bookings/[id]/extension/quote` → kiểm tra tồn phòng thật (inventory engine), trả về: số đêm gia hạn, tiền thuê bổ sung, phí nền tảng 12% **chỉ trên tiền thuê phát sinh**, tổng, danh sách đêm không còn trống. Quote **read-only**, không đụng booking.
3. Khách bấm **Send extension request** → `POST /api/bookings/[id]/extension` tạo `stay_extension_requests` trạng thái `pending_host`, đặt `host_response_due_at = NOW() + EXTENSION_HOST_RESPONSE_HOURS` (**48h**), phát thông báo `extension_requested_host:{id}` cho chủ nhà.
4. Chủ nhà thấy yêu cầu trong **Host Operations → Extension requests** (kèm giá khách đã thấy, ghi chú của khách). Duyệt → `POST /api/host/extensions/[id]/decision` `{decision:'approve'}`:
   - giữ phòng bằng `room_night_locks.held_units` cho **từng đêm** gia hạn, hạn `hold_expires_at = NOW() + EXTENSION_HOLD_HOURS` (**24h**),
   - chuyển `awaiting_payment`, thông báo khách.
   - Từ chối → `rejected`, nhả hold, booking gốc không đổi.
5. Khách **xác nhận mức giá cuối cùng** (`POST .../extension/[extensionId]/confirm`) rồi mới được tạo phiên thanh toán. Thanh toán qua `POST /api/payments/checkout` với `purpose:'stay_extension_fee'` (VietQR/Stripe, sandbox hoạt động).
6. Webhook/sandbox confirm → `settleExtensionPaymentTx` chạy **trong cùng transaction** với việc cập nhật booking: `check_out`, `nights`, `wholesale_total_vnd`, `service_fee_vnd`, `booking_fee_online_vnd`, `guest_total_vnd`, chuyển lock `held_units → booked_units`, ghi invoice `extension_fee` + bút toán `platform_revenue`, thông báo `extension_confirmed_guest` / `extension_confirmed_host`.
7. **Không tự động gia hạn, không tự động thu tiền**: mọi bước đều do khách/chủ nhà bấm; tiền thuê bổ sung chủ nhà thu trực tiếp (chỉ phí 12% đi qua cổng thanh toán).

---

## 3. Sơ đồ chuyển trạng thái

```mermaid
stateDiagram-v2
    [*] --> pending_host: khách gửi yêu cầu (quote đã kiểm tra tồn)
    pending_host --> awaiting_payment: host duyệt → giữ phòng 24h
    pending_host --> rejected: host từ chối
    pending_host --> expired: quá host_response_due_at
    awaiting_payment --> awaiting_payment: khách xác nhận giá (guest_confirmed_at)
    awaiting_payment --> confirmed: thanh toán thành công (trong 1 transaction)
    awaiting_payment --> cancelled: khách huỷ / admin huỷ
    awaiting_payment --> expired: quá hold_expires_at (nhả held_units)
    awaiting_payment --> refund_required: tiền về SAU khi hết hạn
    refund_required --> cancelled: admin xử lý hoàn tiền (refund_requests)
    rejected --> [*]
    cancelled --> [*]
    expired --> [*]
    confirmed --> [*]
```

Trạng thái lưu ở `stay_extension_requests.status`:
`pending_host · awaiting_payment · confirmed · rejected · cancelled · expired` (+ cờ `refund_required` cho nhánh tiền về muộn).
Booking gốc **chỉ bị thay đổi** khi status chuyển `confirmed`; mọi nhánh còn lại giữ nguyên ngày/tiền.

### Ma trận xử lý sự cố (§4)

| Tình huống | Hành vi hệ thống |
| --- | --- |
| Thanh toán thành công nhưng cập nhật booking lỗi | Thanh toán + cập nhật booking + lock + invoice + notify nằm trong **một transaction**; lỗi → rollback, transaction giữ `pending`, retry an toàn, khách không bị mất tiền mà không có gia hạn |
| Webhook gửi lặp | `settleExtensionPaymentTx` idempotent: trả `already_confirmed` / `alreadyPaid:true`, không cộng tiền 2 lần, không tạo 2 invoice |
| Thanh toán đến sau khi hết hạn | `outcome='refund_required'` → tạo `refund_requests(status='requested', refund_type='admin_goodwill')`, đặt `refund_required=true`, đẩy item **urgent** `extension_refund_required` vào Admin Operations + thông báo khách |
| 2 yêu cầu cạnh tranh cùng tồn phòng | Request thua bị `rejected` với `cancelled_reason='no_availability'`, không tạo được phiên thanh toán; inventory kiểm tra lại ở bước xác nhận thanh toán |
| Khách không thanh toán | Hết 24h giữ phòng → `expired`, `held_units` về 0, phòng mở lại; admin thấy item `extension_pending` sau grace 2h |
| Host không phản hồi | Hết `host_response_due_at` (48h) → `expired` (`cancelled_reason='host_unresponsive'`), admin thấy item từ giờ thứ 24 |

---

## 4. Tệp thay đổi

### Mới
| Tệp | Vai trò |
| --- | --- |
| `supabase/migrations/0020_stay_extension_flow.sql` | Bảng `stay_extension_requests` (6 status, cờ refund, mốc thời gian), index, backfill legacy `requested/approved` → `pending_host/confirmed` |
| `src/modules/stay-extension-core.ts` | Hằng số (`EXTENSION_HOLD_HOURS=24`, `EXTENSION_HOST_RESPONSE_HOURS`), `computeExtensionQuote`, `defaultExtensionCheckOut` |
| `src/modules/stay-extensions.ts` | Nghiệp vụ chính: quote, tạo/huỷ, host decision, confirm price, list theo booking/host, `expireStaleStayExtensions`, admin cancel |
| `src/modules/stay-extension-settlement.ts` | `settleExtensionPaymentTx`: xác nhận, chống trùng, nhánh `refund_required` |
| `src/modules/stay-extension-notify.ts` | Thông báo outbox cho khách/chủ nhà ở từng mốc |
| `src/app/api/bookings/[id]/extension/route.ts` (+ `quote/`, `[extensionId]/confirm/`, `[extensionId]/cancel/`) | API phía khách |
| `src/app/api/host/extensions/route.ts` (+ `[id]/decision/`) | API phía chủ nhà |
| `src/components/StayExtensionPanel.tsx` | UI Guest trong My Trips: chọn ngày → báo giá → gửi → theo dõi → xác nhận giá → thanh toán → kết quả |
| `src/components/host/HostExtensionDecisions.tsx` | UI Host: danh sách chờ duyệt, giá khách thấy, ghi chú, duyệt/từ chối, dặn dò "duyệt không thu tiền" |
| `tests/stay-extension.test.ts` | 19 test (5 nhóm) |
| `scripts/seed-p5b-demo.ts` | Fixture local: phòng riêng + 3 booking demo (`P5B-EXT-DEMO`, `P5B-EXT-PENDING`, `P5B-EXT-REFUND`) |
| `scripts/screenshot-p5b-extension.cjs` | Kịch bản screenshot end-to-end thật (43 check) |

### Sửa
`payments.ts` (purpose `stay_extension_fee`, ref `VN`+8 số, settle extension, re-sweep journey), `payment-types.ts`, `api/payments/checkout/route.ts`, `GatewayCheckoutPanel.tsx`, `bookings.ts` (`held_units` khả dụng + `extensionsByBooking`), `catalog.ts`, `host.ts`, `host-console.ts`, `host-ops.ts` (`extensionRequests`, legacy mapping), `HostOperationsClient.tsx`, `admin-ops.ts` (`extension_pending` high / `extension_refund_required` urgent + `cancel_extension` + `cancelAdminOpsExtension`) + `api/admin/operations/route.ts` (zod + `requireAdminPermission('bookings','edit')`) + `AdminOpsClient.tsx`, `MemberDashboardClient.tsx`, `api/cron/extras-reminders/route.ts` (gọi `expireStaleStayExtensions` mỗi lượt cron), `tests/host-operations.test.ts`, `tests/admin-operations.test.ts`, `scripts/seed-p4-demo.ts`, `scripts/seed-p5-demo.ts`.

---

## 5. Kiểm thử

### 5.1 `tests/stay-extension.test.ts` — 19/19 PASS

| Nhóm | Test |
| --- | --- |
| **Quote maths** | phí 12% chỉ trên tiền thuê phát sinh · hỗ trợ 1/3/7/30 đêm + `custom_nightly_vnd` override |
| **Guest → host → payment** | quote read-only không đổi booking · `pending_host` + notify host + `host_response_due_at` · duyệt → hold 24h → thanh toán → ngày/đêm/tiền/lock/invoice/ledger/notify · webhook trùng idempotent · nhiều lần gia hạn trên cùng booking cộng dồn |
| **Inventory & concurrency** | đêm đã có khách đặt tiếp → quote `available=false`, tạo request bị chặn · 2 request cạnh tranh → 1 thắng, 1 `rejected/no_availability` · khách huỷ → nhả hold, được gửi lại |
| **Từ chối / hết hạn / chưa thanh toán** | host từ chối → booking không đổi · host không phản hồi trong 48h → `expired` · hết hạn thanh toán → `expired` + nhả hold + tiền về muộn → `refund_required` + `refund_requests` + item urgent · thanh toán fail → vẫn `awaiting_payment`, retry chỉ 1 invoice · chưa xác nhận giá → không tạo được phiên thanh toán |
| **Phân quyền & đồng bộ** | guest/host khác không quote/cancel được · milestone `checkout_24h` dời sang ngày mới, key cũ `cancelled` · host ops thấy `extensionRequests` + task `extension_request`, admin chỉ thấy khi quá 24h chưa được trả lời · admin huỷ request treo → `cancelled`, nhả hold, audit `cancel_extension`, chặn role chỉ có quyền `view` |

### 5.2 Regression & gates

| Gate | Kết quả |
| --- | --- |
| `npx tsc --noEmit` | PASS (0 lỗi) |
| `npx eslint src tests` | 0 error · 17 warning (toàn bộ là warning cũ của P1–P5, không phát sinh từ P5B) |
| `npx vitest run` | **279/279 PASS**, 32 file (P1–P5 + P5B) |
| `npm run build` | PASS |
| `npm run db:reset` + migration `0020` | PASS trên PGlite local |

### 5.3 Kịch bản end-to-end thật (`scripts/screenshot-p5b-extension.cjs`) — 43/43 PASS
Chạy trên dev server thật, dữ liệu seed thật, thao tác qua UI:
guest quote → gửi yêu cầu → host duyệt → guest xác nhận giá → VietQR sandbox → xác nhận thanh toán → booking đổi ngày.
Các assertion chính: giá khớp `quote` (2 đêm, $79 thuê + $9 phí = $88), hold 24h, panel chuyển "Waiting for the host" → "Host approved — confirm the price…" → "Extension confirmed", **check-out 03 Dec 2026 = ngày mới**, không có banner hoàn tiền, Admin queue có cả `Extension fee paid after expiry — refund required` (P5B-EXT-REFUND) và `Extension request waits for a decision`, mobile 390px **overflow = 0px**.

---

## 6. Screenshot

Tất cả trong `artifacts/` (gitignored, sinh lại bằng lệnh ở §7).

| Ảnh | Nội dung |
| --- | --- |
| `p5b-extension-guest-idle.png` | My Trips: khối "Extend this stay", check-out hiện tại |
| `p5b-extension-guest-quote.png` | Báo giá: 2 đêm · Extra rent $79 · Platform fee $9 · Total $88, ghi chú cho host |
| `p5b-extension-guest-pending.png` | "Waiting for the host to reply" + hạn phản hồi + nút huỷ |
| `p5b-extension-guest-mobile.png` | Bản mobile 390px của trạng thái chờ host |
| `p5b-extension-host-decisions.png` | Host Operations "Extension requests" (3 yêu cầu, giá khách thấy, ghi chú, Approve/Decline, dặn dò không thu tiền khi duyệt) |
| `p5b-extension-host-approved.png` | Sau khi duyệt: "Approved — waiting for the guest to confirm and pay…" |
| `p5b-extension-host-mobile.png` | Bản mobile của hàng đợi host |
| `p5b-extension-guest-awaiting.png` | "Host approved — confirm the price and pay the platform fee" + "Room held until…" + nút xác nhận giá |
| `p5b-extension-guest-payment.png` | Panel thanh toán phí nền tảng (VietQR/Stripe) |
| `p5b-extension-guest-qr.png` | Phiên VietQR sandbox + transfer memo `VN…` |
| `p5b-extension-guest-confirmed.png` | "Extension confirmed"; card cập nhật **10 nights · 2026-11-23 → 2026-12-03**, Paid online $47, Pay at check-in $394, Total $441; dòng "reminders and the review request moved to the new date" |
| `p5b-extension-guest-confirmed-mobile.png` | Bản mobile của trạng thái đã xác nhận |
| `p5b-extension-admin-queue.png` | Admin Operations: URGENT "Extension fee paid after expiry — refund required" (P5B-EXT-REFUND) + HIGH "Extension request waits for a decision" |

---

## 7. Cách tái lập local

```bash
npm run db:reset                 # áp dụng 0001..0020 trên PGlite
npx tsx scripts/seed-p5b-demo.ts # fixture P5B (phòng riêng + 3 booking demo)
npx tsx scripts/seed-p5-demo.ts  # fixture P5 (để admin queue có ngoại lệ khác)
npm run dev                      # terminal riêng

PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib \
  node scripts/screenshot-p5b-extension.cjs    # 43 check + 13 ảnh

npx vitest run tests/stay-extension.test.ts
```

Lưu ý PGlite single-writer: phải **stop dev server** trước khi `db:reset`/seed, và mỗi lần chạy lại kịch bản screenshot cần seed lại (kịch bản có mutate dữ liệu).

---

## 8. Quyết định thiết kế đáng chú ý

1. **Giá/đêm** = `room_night_locks.custom_nightly_vnd` nếu có, ngược lại `stay_packages.extra_night_vnd`; chặn `nights >= 1`, `nights + nights hiện tại <= 180`, mỗi booking chỉ 1 request đang hoạt động.
2. **Phí nền tảng** lấy từ `getPlatformFeeConfig(tx).serviceFeeRate` (12%) — cùng nguồn với booking flow, không hard-code.
3. **Inventory**: dùng đúng `room_night_locks` (`held_units` cho giữ phòng, `booked_units` sau khi trả tiền); không tạo bảng tồn kho thứ hai.
4. **Thanh toán**: mở rộng payment engine hiện có bằng `purpose='stay_extension_fee'`; ref code khớp regex VietQR `\b(VNM?\d{6,10})\b` để webhook hiện tại nhận diện được.
5. **Admin** chỉ thấy ngoại lệ: `pending_host` quá 24h, `awaiting_payment` quá hạn giữ phòng 2h, hoặc `refund_required`. Nút "Cancel extension" chỉ render khi `permissions.canIntervene`, route yêu cầu `requireAdminPermission('bookings','edit')`, mọi can thiệp ghi `admin_audit_logs` action `cancel_extension`.
6. **Đồng bộ sau gia hạn**: booking + `room_night_locks` + invoice + ledger + outbox notification + journey milestones (`checkout_24h`, review request) đều dựa trên `check_out` mới; milestone của ngày cũ bị `cancelled` (có test).
7. **UI**: một panel duy nhất trong My Trips (không card/badge thừa), host dùng chung design system của Host Operations, admin không thêm màn hình riêng.

---

## 9. Giới hạn & đề xuất cho giai đoạn sau (không làm trong P5B)

| Điểm | Trạng thái | Đề xuất |
| --- | --- | --- |
| Payment thật (không sandbox) | Chỉ sandbox ở local; hook settle đã sẵn cho webhook VietQR/Stripe | Khi có key production: bật webhook + đối soát `reconciliation_records` |
| Hoàn tiền tự động | Hiện tạo `refund_requests` + item urgent để admin xử lý thủ công (đúng nguyên tắc "admin can thiệp ngoại lệ") | Nếu muốn auto-refund qua Stripe: làm ở P6+ sau khi có quy trình tài chính |
| Cấu hình hạn giữ phòng / hạn host phản hồi | Hằng số `EXTENSION_HOLD_HOURS` (24h), `EXTENSION_HOST_RESPONSE_HOURS` (48h) | Đưa vào Platform Settings khi cần host tự cấu hình |
| Định dạng ngày ở card booking (ISO `2026-12-01`) vs panel (`01 Dec 2026`) | Khác nhau có từ trước, ngoài phạm vi P5B | Chuẩn hoá formatter toàn My Trips khi làm polish UI |
| Admin chi tiết 1 item (drawer) cho extension | Dùng item + action hiện có, không thêm màn hình | Gộp vào đợt polish Admin Operations nếu cần |

---

## 10. Cam kết phạm vi

- Không merge, không deploy, không apply migration `0020` lên production.
- Không tạo bảng/nguồn dữ liệu song song; không hard-code giá (đọc từ package/room/settings).
- Không thêm nút/trạng thái cho chức năng chưa tồn tại.
- Toàn bộ thay đổi nằm trên branch `arena/90e46f1c-staynearby`.

**Chờ anh duyệt P5B trước khi sang P6.**
