# P1 — Journey Foundation (báo cáo triển khai)

Nhánh: `arena/944d102e-staynearby` (base `4a7cf33`). Phạm vi: **P1 trong 6 phase** đã duyệt ở `AUDIT_Guest_Journey_Host_Ops.md`.
Trạng thái: code xong, test xanh, migration **chỉ apply ở DB local** — chưa chạy production, chưa merge.

## 1. Đã làm gì

### 1.1 Migration `supabase/migrations/0018_journey_foundation.sql` (additive, local-only)
- `booking_notifications`: thêm `kind`, `scheduled_for`, `dedupe_key` (+ unique index partial), `attempts`, `last_error`, `locale` → đủ chỗ cho scheduler 9 mốc ở P3 mà không phải đổi bảng khác.
- `bookings`: mốc thời gian đến + xác nhận **hai phía** (`guest_checkin_confirmed_at`, `host_checkin_confirmed_at`), `checkout_confirmed_at`, no-show (`no_show_reported_at`, `no_show_note`), thông tin đến (`expected_arrival_time`, `arrival_note`, `flight_info`).
- `stay_extension_requests`: yêu cầu gia hạn tách khỏi booking (booking gốc chỉ đổi sau khi duyệt hợp lệ).
- `stay_care_checkins`: chỗ ghi care T+24 (P5 dùng).
- `stays.timezone` mặc định `Asia/Ho_Chi_Minh` (mốc notification P3 tính theo múi giờ cơ sở).
- Lưu ý kỹ thuật: `CHECK` không được tham chiếu bảng khác (PostgreSQL) → ràng buộc "gia hạn phải sau checkout" do service layer kiểm, ghi rõ trong file.

### 1.2 `src/modules/booking-lifecycle.ts` (mới)
State machine tách hẳn check-in và check-out, **không suy ra từ ngày**:

```
upcoming ──(guest xác nhận)──┐
   └──────(host bàn giao)────┴──> checked_in ──(cả hai xác nhận)──> in_house ──(host/admin)──> checked_out
upcoming ──(host/admin báo vắng, có ghi chú)──> no_show
```

- `confirmStayCheckIn(actor, id, side?)`: quyền suy ra từ role (nomad = phía khách, host = phía chủ nhà, admin được chọn phía, mặc định host). Gọi lặp lại của cùng một phía là **idempotent**, không ghi trùng.
- `confirmStayCheckOut(actor, id)`: chỉ host/admin, chỉ sau khi đã check-in; lặp lại idempotent.
- `reportNoShow(actor, id, note)`: bắt buộc ghi chú ≥4 ký tự, host chỉ báo được từ ngày check-in, admin báo được sớm hơn.
- `recordArrivalInfo(actor, id, {expectedArrivalTime, arrivalNote, flightInfo})`: chỉ khách của booking; **không gửi email**, chỉ ghi audit (tránh spam).
- `getStayJourney(actor, id)`: read-model giai đoạn + hành động khả dụng cho từng phía (My Trips P2 và host UI dùng lại).

Kiểm soát kỹ thuật trong mọi transition:
- `SELECT ... FOR UPDATE OF b` (khóa dòng booking, không khóa bảng users).
- UPDATE có guard `WHERE stay_status IN (...)` → 0 dòng = `CONFLICT` (chống thao tác đồng thời).
- Ghi `booking_events` (audit) cho từng hành động.
- Host xác nhận bàn giao = chốt phần tiền thu trực tiếp (`payout_status='paid'`, `host_payouts`), giữ nguyên mô hình 12% phí khách / 0% hoa hồng host.
- Check-out đồng bộ trạng thái cũ `status='CHECKED_IN_COMPLETED'` để review eligibility và `isActive` của Member Dashboard không bị phá.

### 1.3 API (mới/sửa)
| Route | Role | Ghi chú |
| --- | --- | --- |
| `POST /api/bookings/[id]/checkin` | nomad, host, admin | Sửa route cũ (trước chỉ host/admin). `side` chỉ admin dùng được; guest/host bị khóa về phía mình. |
| `POST /api/bookings/[id]/checkout` | host, admin | Mới. |
| `POST /api/bookings/[id]/no-show` | host, admin | Mới. Bắt buộc `note`. |
| `POST /api/bookings/[id]/arrival` | nomad, admin | Mới. Validate `HH:MM`. |

`confirmCheckInCompleted` (1 nút làm 4 việc, gộp nhận phòng + trả phòng + thu tiền) **đã xóa**; 2 caller đã chuyển sang lifecycle mới.

### 1.4 Host console
- `host-console.ts` → `getHostReservationsData` trả thêm `stayStatus`, `guestCheckinConfirmedAt`, `hostCheckinConfirmedAt`, `checkoutConfirmedAt`, `expectedArrivalTime`.
- `ReservationSideDrawer.tsx`: tách nút theo giai đoạn
  - `upcoming`: badge "Chưa nhận phòng" + "Xác nhận bàn giao & thu tiền" + "Báo không nhận phòng"
  - `checked_in`: "Đã bàn giao (chờ khách xác nhận)"
  - `in_house`: "Đang lưu trú" + "Xác nhận trả phòng"
  - `checked_out` / `no_show`: chỉ badge, không còn nút hành động
  - Chip ở header dùng nhãn journey khi kỳ lưu trú đã bắt đầu (tránh mâu thuẫn "Đã nhận phòng" + "Đã trả phòng").

## 2. Notification: hành động gửi ngay, và độ trễ của scheduled

- Hành động người dùng (khách xác nhận đến, host bàn giao, host trả phòng, no-show) → gửi **ngay trong cùng transaction**, ghi `booking_notifications` với `kind=action_*`, `dedupe_key=action:{kind}:{side}:{id}`, `scheduled_for=NOW`, `attempts=1`. Không chờ cron.
- Dedupe bằng unique index partial → bấm lại/gọi lặp không gửi trùng mail.
- Nếu chưa cấu hình Resend, `maybeSendResendEmail` trả `logged_in_db` và vẫn ghi vết → không mất dấu.
- **Độ trễ scheduled (P3, sẽ đo bằng số liệu thật khi làm):** trên Hobby chỉ có 2 cron/ngày (`0 2 * * *`, `15 2 * * *` giờ UTC), nên một mốc đặt `scheduled_for=T` sẽ được gửi ở lần chạy cron kế tiếp ⇒ **trễ 0–24h, trung bình ~12h** so với thời điểm mong muốn; trường hợp xấu nhất khi T rơi ngay sau lần chạy là gần 24h. Vì vậy P1 cố tình **không** đẩy các thông báo quan trọng (khách đến, bàn giao, trả phòng, no-show, sự cố, yêu cầu hỗ trợ) qua đường cron.
- Kiến trúc để tăng tần suất sau này: scheduler đọc `booking_notifications` theo `status='pending' AND scheduled_for <= NOW()` + `dedupe_key` unique, chạy theo `attempts/last_error`. Tăng tần suất (VD 15 phút/lần qua cron của platform khác hoặc worker) chỉ cần **đổi lịch gọi cùng một hàm sweep**, không refactor.

## 3. Kiểm thử

| Gate | Kết quả |
| --- | --- |
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint src tests` | 0 error (16 warning cũ có sẵn) |
| `npx vitest run` | **201/201 pass** (26 file), gồm 6 test mới `tests/booking-lifecycle.test.ts` và test DB cũ đã cập nhật |
| `npm run build` | thành công |
| `node scripts/e2e-journey-api.cjs` (thật, qua dev server) | **16/16 pass** — phân quyền + state machine |
| `LD_LIBRARY_PATH=... node scripts/screenshot-journey.cjs` | **10/10 UI check pass** |

Test DB thật (`tests/booking-lifecycle.test.ts`, PGlite tạm):
1. arrival: khách lưu giờ đến + chuyến bay; khách khác bị `FORBIDDEN`; giờ sai bị `VALIDATION_ERROR`.
2. checkout trước check-in bị `CONFLICT`; guest khác không xác nhận được phía guest/host; không báo no-show hộ.
3. chỉ tiến khi **cả hai phía** xác nhận: host → `checked_in`, guest → `in_house`; gọi lặp idempotent.
4. notification hành động: có `dedupe_key` riêng cho từng phía, không trùng, `attempts=1`.
5. checkout: `checked_out`, đồng bộ `status`, `payout_status='paid'`, lặp idempotent, không mở lại được.
6. no-show: host báo trước ngày nhận phòng bị chặn, admin báo được, có `no_show_note` + audit `no_show_reported`.

E2E HTTP (16 check): ẩn danh 401, khách không liên quan 403, khách không xác nhận phía host 403, checkout trước check-in 409, no-show thiếu ghi chú 400, sửa arrival hộ 403, arrival hợp lệ 200, giờ sai 400, guest check-in 200 → `checked_in`, lặp lại idempotent, guest checkout 403, host check-in → `in_house`, host checkout → `checked_out`, lặp idempotent, mở lại 409, no-show trên đơn đã xong 409.

Ảnh chụp (trong `artifacts/`):
- `journey-host-upcoming-desktop.png`, `journey-host-upcoming-mobile.png` — badge + 2 nút đúng giai đoạn
- `journey-host-in-house-desktop.png` — "Đang lưu trú" + "Xác nhận trả phòng", không còn nút check-in/no-show
- `journey-host-checked-out-desktop.png` — "Đã trả phòng", không còn nút hành động
- `journey-drawer-text.txt` — text của từng trạng thái (dùng cho assert tự động)

## 4. Giới hạn còn lại (đúng phạm vi, sang P2–P6)
- My Trips 3 tab và trung tâm hỗ trợ theo giai đoạn: P2.
- Scheduler 9 mốc + retry + lịch sử gửi + vi/en: P3 (P1 mới có hạ tầng cột + thông báo hành động).
- Gia hạn lưu trú (yêu cầu → duyệt có kiểm tồn phòng/giá/phí): P4. Bảng `stay_extension_requests` đã sẵn.
- Care check-in T+24 và luồng sự cố/tranh chấp đầy đủ: P5.
- Admin Operations dạng exception-based trên dữ liệu journey: P6.

## 5. Việc cần anh xác nhận trước khi đi tiếp
1. Migration `0018` mới chạy **local**; có đồng ý apply khi lên môi trường thật không (P1 chưa cần cho production bug nào).
2. Hai nút phụ "Báo không nhận phòng" (dùng `window.prompt` ghi chú) — anh muốn giữ nhanh gọn vậy, hay P2 chuyển thành form trong drawer?
3. Có muốn P2 làm luôn phần guest hiển thị giai đoạn trong My Trips bằng `getStayJourney` (đã có read-model) không, hay ưu tiên P3 notification trước?
