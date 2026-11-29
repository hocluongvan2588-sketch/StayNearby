# AUDIT — Guest Journey & Host Operations (VietNam Stays)

> **Phạm vi:** Toàn bộ booking → chuẩn bị → nhận phòng → lưu trú → trả phòng → đánh giá, kèm My Trips, Host Dashboard, Admin Operations, sự cố, thông báo tự động.
> **Phương pháp:** Rà trực tiếp codebase (`src/modules`, `src/app/api`, `src/components`), schema (`supabase/migrations0001–0017`), cron (`vercel.json`). Không code trong giai đoạn này.
> **Kết luận rút gọn:** *Nền tảng đã có ~65% hạ tầng cần thiết (booking 5-trục trạng thái, messaging, extras, support+SLA, email engine, audit). Việc còn lại chủ yếu là **kết nối các module sẵn có theo hành trình** + xây **scheduler thông báo** + **tách trạng thái nhận/trả phòng** — hầu như KHÔNG cần hệ thống mới song song.*

---

##1. Chức năng hiện tại ĐÃ đáp ứng (tái sử dụng nguyên vẹn)

###1.1 Hạt nhân Booking & Tài chính (nguồn dữ liệu chính)
| Thành phần | Vị trí | Ghi chú |
|---|---|---|
| Booking lifecycle | `src/modules/bookings.ts` (~1.4k dòng) | Tạo → giữ chỗ (`RESERVED_LOCKED`) → duyệt chủ nhà (`PENDING_HOST_APPROVAL`) → hoàn thành/hủy |
| **5-trục trạng thái (đúng yêu cầu phân biệt)** | migration `0006` | `booking_status` (pending_payment/pending_approval/confirmed/cancelled/expired) · `payment_status` (unpaid→paid→refunded…) · **`stay_status` (upcoming/checked_in/in_house/checked_out/no_show)** · `payout_status` · `refund_status` |
| Mô hình doanh thu "đóng băng" trong schema | `0006` | `applied_service_fee_rate DEFAULT0.1200` (12% khách) · `applied_host_commission_rate DEFAULT0` (0% chủ nhà) · thu tiền thuê trực tiếp tại check-in |
| Giữ chỗ / thanh toán / hoàn | `POST /api/bookings`, `/pay`, `/cancel`, `/mismatch-refund` | Pay-at-checkin, gateway framework (`0003`), VietQR |
| Phê duyệt của chủ nhà | `respondToPendingBooking` | approve/decline + ghi chú |
| Audit trail | `booking_events` (`0005`) + `admin_audit_logs` (`0006`) | Đủ cho "lưu lịch sử xử lý" |
| Thay đổi ngày / điều chỉnh | `booking_adjustments` (`0005`) | Nền sẵn cho gia hạn (xem §4) |

###1.2 Communication & Dịch vụ bổ sung
| Thành phần | Vị trí | Ghi chú |
|---|---|---|
| Kênh liên lạc khách–chủ nhà | `/api/stays/[slug]/contact`, `host-inbox`, `/api/host/messages` (+ quick-replies, unread counts) | Đúng "cung cấp kênh liên lạc" |
| **Stay Extras đầy đủ** | `0017` + `src/modules/stay-extras.ts` + `ReservationExtrasPanel` | Catalog (airport_pickup, đưa đón, màn hình làm việc…) · lifecycle `pending→awaiting_guest→confirmed→preparing→completed/declined/cancelled` · báo giá · `service_request_events` (lịch sử) · **nhắc việc đã có cron** |
| Support tickets | `support_tickets` + `support_ticket_messages` (`0006`) + `/api/support/tickets` | category, priority, **`sla_due_at`**, `assigned_staff_id`, internal note, đính kèm |
| Tranh sự / an toàn | `safety_reports` (`0006`) + Admin Trust & Safety | severity, assigned staff |
| Nhắn tin & RSVP sự kiện | `host/messages`, `/api/events/rsvp` | Hoạt động |

###1.3 Hạ tầng thông báo & lịch chạy
| Thành phần | Vị trí | Ghi chú |
|---|---|---|
| **Engine gửi email** | `maybeSendResendEmail` (`notifications.ts`) | Gọi Resend API; thiếu key thì fallback "logged in DB" (an toàn khi chưa cấu hình) |
| Gửi khi booking lock | `dispatchBookingLockedNotifications` | Guest + Host + webhook admin · ghi `booking_notifications` (log + `is_read`) |
| **Mẫu scheduler** | `/api/cron/extras-reminders` (`15 2 * * *`) | Pattern **một lần chạy daily, quét mọi việc đến hạn** với cờ `reminder_*_sent` chống trùng — đúng constraint Hobby cron |
| `booking_notifications` | `0002`+`0005` | Bảng lịch sử gửi (email/webhook/whatsapp) sẵn để mở rộng |

###1.4 Giao diện hiện có (đầu ra cho từng vai trò)
- **My Trips** (`MemberDashboardClient`,1.275 dòng): danh sách booking theo trạng thái, `TripExtrasSection`, trung tâm hỗ trợ (mở ticket ngay trong trang), RSVP sự kiện, gating đánh giá (`/api/stays/[slug]/reviews` chỉ cho booking confirmed/completed) ✓.
- **Host Console**: `HostOverview` = **"Today's Action Queue"** (check-ins hôm nay / check-outs hôm nay / chờ duyệt / tin nhắn chưa đọc) · Reservations (tab trạng thái + drawer) · Calendar · Messages · **Extras panel đủ7 nút xử lý** · Reviews (có **phản hồi đánh giá** `/api/host/reviews/[id]/reply`) · Earnings.
- **Admin**: `/admin/operations` (bookings filter theo booking/payment status, **hàng đợi SLA support**, **overdue tasks** `/api/admin/tasks` với `assignedStaffId` — phân công sẵn), CRM, Finance, Trust-Safety, RBAC (`admin-rbac`).
- **Khám phá địa phương / Cộng đồng / Sự kiện**: `0013` Local Discovery, `0015` Community Events (đã có rail ở trang chi tiết) — dữ liệu thật, theo thành phố.
- **i18n vi/en** nền (`formatBookingStatusLabel`, preferences locale) · **RBAC** guest/host/admin · session đã có (modal đăng nhập mới ở PR #32).

---

##2. Chức năng còn THIẾU (gap theo7 giai đoạn)

| # | Gap | Bằng chứng | Mức độ |
|---|---|---|---|
| **G1** | **Trạng thái lưu trú không được vận hành**: `stay_status` có `checked_in`/`in_house` nhưng **code không bao giờ chuyển vào**; nút check-in hiện tại (`POST /api/bookings/[id]/checkin` → `confirmCheckInCompleted`) nhảy **một phát `upcoming → checked_out`** (trộn nhận phòng + trả phòng + thu tiền trong1 hành động) | `bookings.ts:904` set `stay_status='checked_out'`; chỉ16 chỗ đụng `stay_status` (chủ yếu admin) | **Cao — lõi** |
| **G2** | **Không có luồng xác nhận nhận phòng hai phía** (khách tự xác nhận + chủ nhà xác nhận) và **không tự động "đã nhận phòng" chỉ vì tới ngày** — hiện đúng là không tự động (tốt) nhưng cũng **không có cơ chế xác nhận nào** | grep `checkin_confirmed` =0 | **Cao** |
| **G3** | **Toàn bộ lịch chăm sóc (timeline) chưa có**: T-7, T-24 trước nhận phòng; T+24 hỏi thăm (2 nút "Ổn / Cần hỗ trợ"); T-7/T-24 trước trả phòng; mời đánh giá sau hoàn thành. Chỉ có reminder cho **extras** | `vercel.json` chỉ2 job; không có module journey reminders | **Cao** |
| **G4** | **Thông tin đến (arrival)**: giờ đến dự kiến, thông tin chuyến bay, yêu cầu đưa đón gắn với booking — **không có cột/ API** (catalog extras có `airport_pickup` nhưng không gắn data booking) | grep `arrival_time` trong migrations =0 | Trung bình |
| **G5** | **My Trips chưa phải trung tâm hành trình**: chưa có3 tab **Sắp tới / Đang lưu trú / Đã hoàn thành**; thiếu "Đang lưu trú" (khám phá quanh chỗ ở theo thành phố đang ở, coworking, sự kiện thành phố, hướng dẫn trả phòng, gợi ý điểm đến tiếp theo, gia hạn) | `MemberDashboardClient` =1 danh sách + `isActive` heuristic | **Cao (UI)** |
| **G6** | **Gia hạn lưu trú**: không có request → duyệt chủ nhà → kiểm phòng/giá/phí nền tảng. (Không tự đổi booking trước khi duyệt — đúng yêu cầu, nhưng nút cũng chưa tồn tại) | grep extend/renewal ngoài editor =0 | **Cao** |
| **G7** | **Host Dashboard thiếu nhóm việc**: khách sắp đến (7 ngày), khách **đang lưu trú**, yêu cầu extras (panel có nhưng **không nổi lên overview**), yêu cầu gia hạn, sự cố/ticket liên quan, **ưu tiên theo khẩn cấp + thời gian** (hiện chỉ4 tab flat) | `HostOverviewClient` tabs: checkins/checkouts/pending/unread | Trung bình |
| **G8** | **Admin Operations thiếu "journey cohorts"**: booking sắp check-in / đang lưu trú / sắp check-out, khách **chưa xác nhận nhận phòng**, chủ nhà chưa phản hồi, extras chưa xử lý, ticket quá hạn — mảng đã có **rải rác** (overdue tasks ✓, SLA queue ✓) nhưng **chưa gom theo hành trình** | `admin-bos/overview.ts` có overdue_task; chưa có cohort view | Trung bình |
| **G9** | **Phân loại sự cố chưa khớp7 nhóm của anh** + thiếu nhóm **khẩn cấp** + **hướng dẫn gọi cơ quan khẩn cấp** + **luồng tự chuyển chủ nhà trước** cho vấn đề sinh hoạt | Enum API đang trộn2 bộ cũ (7 +10 giá trị) `support/tickets/route.ts` | Trung bình |
| **G10** | **Thông báo hành trình thiếu**: chưa có bảng/ cờ dedupe cho từng mốc, chưa có cấu hình mốc (hard-code sẽ vi phạm yêu cầu "cấu hình, không rải rác"), chưa có timezone chỗ ở, chưa retry/attempt, chưa gửi in-app theo mốc | Chỉ `booking_notifications` log + extras flags | **Cao** |
| **G11** | **Mời đánh giá tự động** sau completed (gating đã có, lời mời chưa gửi) · **gợi ý điểm đến tiếp theo** sau lưu trú | Không có thư mời review nào được gửi | Thấp |
| **G12** | **Hỏi thăm T+24** (2 nút phản hồi, chuyển hỗ trợ nếu cần) — chưa có | — | Trung bình |

**Không phải gap (đã có, chỉ cần nối):** kênh liên lạc ✓ · hướng dẫn nhận phòng (stay có `checkin` instructions, cần **kênh gửi đúng hạn** qua My Trips/notifications) ✓ · dịch vụ bổ sung ✓ · support ticket ✓ · audit ✓.

---

##3. Chức năng cần ĐIỀU CHỬI / KẾT NỐI LẠI

| # | Hiện tại | Cần đổi | Vì sao |
|---|---|---|---|
| **C1** | `confirmCheckInCompleted` =1 nút làm4 việc (check-in + check-out + thu tiền + payout) | **Tách2 hành động**: `checkIn` (host bàn giao + khách xác nhận → `stay_status: checked_in → in_house`, thu tiền thuê ghi `payout=paid`) và `checkOut` (→ `checked_out`) | Đúng phân đoạn Giai đoạn3/7; cho phép "khách chưa nhận phòng" được thấy |
| **C2** | Enum support trộn2 bộ, không khớp7 nhóm | Giữ DB enum (tránh migration rủi ro) → **map7 nhóm ở tầng API/UI** bằng `category` + `issue_sub_category` (đã tồn tại) | Ít migration nhất, vẫn hiện đúng7 nhóm |
| **C3** | My Trips list phẳng, `isActive = status∈{RESERVED_LOCKED,confirmed}` | Đọc **`stay_status` làm trục chính** cho3 tab; giữ nguyên các section con (extras/support/review) | Một nguồn sự thật cho hành trình |
| **C4** | Host Overview4 tab flat | Bổ sung cohort + sắp xếp theo **khẩn cấp → thời gian**, gộp extras/vé sự cố vào "công việc cần làm" | Đúng mục tiêu "đăng nhập là biết làm gì" |
| **C5** | UI đọc hỗn hợp `status` legacy và5-axis | Một helper read-model duy nhất (đã có `formatBookingStatusLabel` — mở rộng đọc5-axis) ; ghi song song cả2 khi transition (pattern sẵn trong `0006` backfill) | Tránh lệch dữ liệu |
| **C6** | `booking_notifications` chỉ log gửi | Mở rộng thành **bảng lịch trình** (xem §4) | Tái dùng thay vì bảng mới song song |

---

##4. Database schema & API cần bổ sung (additive, tối giản)

###4.1 Migration đề xuất (1 file, chỉ ADD — KHÔNG sửa dữ liệu cũ)
```sql
-- A. Journey notifications (mở rộng bảng có sẵn)
ALTER TABLE booking_notifications
  ADD COLUMN IF NOT EXISTS kind TEXT, -- 'booking_confirmed','precheckin_7d',... 'review_invite'
  ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dedupe_key TEXT UNIQUE,        -- chống trùng tuyệt đối
  ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'en';

-- B. Arrival info (G4)
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS expected_arrival_time TIME,
  ADD COLUMN IF NOT EXISTS arrival_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS flight_info TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS guest_checkin_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS host_checkin_confirmed_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS checkout_confirmed_at      TIMESTAMPTZ;

-- C. Extension request (G6) — KHÔNG tự đổi booking khi chưa duyệt
CREATE TABLE stay_extension_requests (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  requested_check_out DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested','approved','rejected','cancelled')),
  quoted_total_vnd BIGINT NOT NULL DEFAULT 0,
  fee_vnd BIGINT NOT NULL DEFAULT 0,
  host_note TEXT NOT NULL DEFAULT '',
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- D. Care check-in T+24 (G12)
CREATE TABLE stay_care_checkins (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  response TEXT CHECK (response IN ('ok','need_help')),
  ticket_id UUID REFERENCES support_tickets(id),
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, kind) -- kind cố định 'post_checkin_24h'
);

-- E. Timezone chỗ ở (yêu cầu dùng múi giờ chỗ ở)
ALTER TABLE stays ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh';
```
Cấu hình mốc thời gian: **không tạo bảng mới** → tái dùng `platform-settings` (JSONB) với key `journey_notifications` (offset ngày, bật/tắt, cadence gợi ý trong kỳ).

###4.2 API bổ sung (reuse pattern hiện có)
| API | Việc |
|---|---|
| `POST /api/bookings/[id]/checkin` *(mở rộng)* | Tách: `{actor:'host'|'guest', phase:'checkin'}` → set cột tương ứng; **chỉ `checked_in→in_house` khi cả2 xác nhận** (hoặc host xác nhận = chủ động, guest xác nhận để hiện "Ổn rồi") |
| `POST /api/bookings/[id]/checkout` *(mới)* | Host nhận lại phòng → `stay_status='checked_out'` + gợi ý đánh giá |
| `POST /api/bookings/[id]/arrival` *(mới)* | Khách cập nhật giờ đến / chuyến bay / ghi chú (chỉ booking `upcoming`) |
| `POST /api/bookings/[id]/extension` *(mới)* | Khách yêu cầu; `POST .../extension/decision` chủ nhà approve/reject → approve = UPDATE `check_out` + ghi `booking_adjustments` + tính lại phí12% trên phần phát sinh |
| `POST /api/journey/care` *(mới)* | Phản hồi2 nút T+24 (`ok` / `need_help` → tự tạo support ticket đúng nhóm) |
| `GET /api/cron/journey-reminders` *(mới)* | Quét daily mọi booking theo mốc (xem §7) — **gộp vào job `15 2 * * *` hiện có** nếu giới hạn cron (xem R2) |

---

##5. Luồng trạng thái nghiệp vụ (mục tiêu)

```
booking_status : pending_payment → pending_approval → confirmed → cancelled/expired
payment_status : unpaid → pending → paid → (partially_refunded|refunded)
stay_status    : upcoming → checked_in → in_house → checked_out
                    │                              └→ no_show (chủ nhà báo, admin duyệt)
payout_status  : direct_at_checkin → paid   (thu tiền thuê tại check-in — giữ nguyên)
refund_status  : none → requested → … → completed|rejected
extras         : pending → awaiting_guest → confirmed → preparing → completed (|declined|cancelled)
extension      : requested → approved (cập nhật booking) | rejected
support        : open → in_progress → waiting_user → resolved → closed  (+ sla_due_at, assigned_staff)
```
**Bất biến nghiệp vụ (đúng nguyên tắc anh đặt):**
1. **Không bao giờ** tự set `checked_in/in_house` chỉ vì tới ngày — phải có xác nhận.
2. Gia hạn **không** đụng booking khi chưa `approved`.
3. Phí nền tảng12% từ khách,0% hoa hồng chủ nhà, thuê trả trực tiếp — **không đổi**.
4. Không thu hộ tiền extras (extras chỉ điều phối — đúng hiện tại).
5. Mọi chuyển trạng thái nghiệp vụ quan trọng → `booking_events` / `admin_audit_logs`.

---

##6. Phương án tự động hóa thông báo

**Kiến trúc (tái dùng100%):**1 cron daily → `journeyReminders()` quét booking có ngày đến hạn → với mỗi mốc: kiểm `dedupe_key` chưa gửi → render template vi/en (locale từ `users.preferred_locale`) → `maybeSendResendEmail` + insert `booking_notifications` (kind, scheduled_for, attempts) → in-app (host notifications API sẵn). **Retry:** nếu status≠sent thì `attempts+1`, gửi lại lần sau (tối đa5). **Huỷ khi booking đổi:** khi check_in/check_out đổi hoặc cancel → xóa mọi notification chưa gửi có `scheduled_for` lệch (cập nhật lại lịch).

| Mốc | Người nhận | Ghi chú |
|---|---|---|
| Booking confirmed | Guest + Host | **Đã có** (`dispatchBookingLockedNotifications`) |
| T-7 ngày nhận phòng | Guest + Host | Bổ sung; gợi ý cập nhật giờ đến, chuyến bay, extras |
| T-24 giờ nhận phòng | Guest + Host | Nhắc hướng dẫn nhận phòng + xác nhận giờ đến |
| Ngày check-in | Guest + Host | Hướng dẫn + checklist |
| T+24 giờ sau nhận phòng | Guest | **2 nút** "Mọi thứ ổn" / "Cần hỗ trợ" → care_checkins |
| Trong kỳ (giới hạn) | Guest | Gợi ý địa phương/sự kiện **theo thành phố +1 lần/tuần tối đa**, chỉ nội dung mới (chống phiền) |
| T-7 ngày trả phòng (kỳ dài; ngắn hơn = theo cấu hình) | Guest | Gợi ý gia hạn / tìm chỗ khác / hướng dẫn trả phòng |
| T-24 giờ trả phòng | Guest + Host | Nhắc chuẩn bị trả phòng |
| Sau hoàn thành | Guest | Mời đánh giá (gating đã có) + gợi ý điểm đến tiếp theo |

**Cấu hình:** JSON trong `platform-settings` (`journey_notifications`): offset từng mốc, bật/tắt, cadence gợi ý trong kỳ. **Múi giờ:** tính theo `stays.timezone` (default `Asia/Ho_Chi_Minh`). **Booking sát ngày:** mốc đã qua → gộp thành1 tin "chào mừng/đến nơi" duy nhất (không gửi chồng). **Không hard-code rải rác:** mọi offset đọc từ config集中 trong1 module `journey-notifications`.

---

##7. Kế hoạch triển khai theo Phase

> Nguyên tắc mỗi phase: **gate xanh** (`tsc`0 · eslint0 · vitest195+ · `build`) + test browser + screenshot desktop/mobile. **Không apply migration lên production / không deploy / không merge khi chưa anh đồng ý.** Migration chỉ chạy local (`.data/vietnomad-pglite`) để kiểm thử.

| Phase | Nội dung | Kết quả bàn giao |
|---|---|---|
| **P0** | Báo cáo này (audit) | Anh duyệt phạm vi |
| **P1 — Hạt nhân hành trình** | Migration §4.1 (A,B,C,E…) local · tách check-in/check-out (C1) · API arrival · read-model5-axis (C5) | Trạng thái stay chuyển đúng; booking_events ghi nhận |
| **P2 — Thông báo** | `journey-notifications` module + config + cron quét (gộp/extras job) + templates vi/en + dedupe/retry | Gửi đủ9 mốc, test được bằng trigger thủ công |
| **P3 — My Trips trung tâm** |3 tab theo `stay_status` + nút theo giai đoạn (hướng dẫn, liên hệ, extras, khám phá quanh chỗ ở, sự kiện TP, gia hạn, hỗ trợ, đánh giá, điểm đến kế tiếp) | Screenshot desktop+mobile3 tab |
| **P4 — Host Dashboard** | Cohort: sắp đến7 ngày / nhận phòng hôm nay / đang lưu trú / sắp trả / extras chờ / gia hạn chờ / ticket sự cố / chưa trả lời — sắp xếp khẩn cấp→thời gian | Screenshot host |
| **P5 — Admin Ops** | Gom journey cohorts + "chưa xác nhận nhận phòng" + chủ nhà chưa phản hồi + map7 nhóm support (C2) + hướng dẫn khẩn cấp (nội dung CMS/config) | Screenshot admin |
| **P6 — Kiểm thử toàn hành trình** | Booking thường · sát ngày · hủy · đổi ngày · gia hạn · không nhận được phòng · sự cố trong kỳ · hoàn thành + mời đánh giá | **Báo cáo test chi tiết + screenshot** |

---

##8. Rủi ro & trường hợp ngoại lệ

| # | Rủi ro | Xử lý |
|---|---|---|
| **R1** | Song song `status` legacy và5-axis → lệch | Ghi cả2 khi transition (pattern `0006` đã có) +1 helper read duy nhất; migration nào cũng kèm backfill |
| **R2** | **Vercel Hobby: cron giới hạn daily** (đang dùng2 job) | **Gộp** journey sweep vào job `15 2 * * *` hiện tại (`extras-reminders` → mở rộng thành `daily-ops-reminders`) — không thêm job mới |
| **R3** | Chưa có timezone chỗ ở | Default `Asia/Ho_Chi_Minh` (không DST) + cho host setting sau |
| **R4** | Booking sát ngày / cùng ngày | Mốc quá khứ → gộp1 tin duy nhất; dedupe theo `kind+booking_id` |
| **R5** | Đổi ngày / hủy / gia hạn | Tự xóa-cập nhật mọi notification chưa gửi khi `check_in/check_out` đổi hoặc `cancelled` |
| **R6** | Resend chưa cấu hình env | Fallback "logged in DB" (đã có) → in-app vẫn chạy; không lỗi |
| **R7** | No-show & hoàn tiền | `stay_status=no_show` chỉ do chủ nhà báo + admin duyệt; ghép `refund_status` hiện có |
| **R8** | **Bảo mật PII**: hướng dẫn nhận phòng, địa chỉ chính xác | Chỉ trả cho guest của booking confirmed + host; không出现在 public API (kiểm lại khi implement P3) |
| **R9** | Gia hạn vỡ `nights>=7` CHECK | Gia hạn = **UPDATE `check_out`** trên booking cũ + `booking_adjustments` (không insert booking mới) → không đụng CHECK |
| **R10** | Gửi trùng do cron song song | `dedupe_key UNIQUE` — chèn thứ2 tự fail và được nuốt |
| **R11** | Scope creep | **Không** đụng AI Concierge, app native, CRM/ticketing mới (module support hiện tại đã đủ); không thu hộ tiền extras |
| **R12** | Data giả lên production | Seed chỉ local; notification test bằng booking thật trong môi trường test |

---

## Phụ lục — Bảng đối chiếu nhanh "Yêu cầu → Hiện trạng"

| Yêu cầu (trích) | Hiện trạng |
|---|---|
| Xác nhận booking → My Trips + kênh liên lạc + extras + lịch nhắc | ✅ có (reminders mới thiếu — P2) |
| Nhắc T-7 / T-24 trước nhận phòng, điều chỉnh khi sát ngày | ❌ → P2 |
| Khách cập nhật giờ đến / chuyến bay / đưa đón | ❌ → P1 (API) + P3 (UI) |
| Chủ nhà xác nhận chuẩn bị + hướng dẫn | ⚠️ một phần (extras panel ✓, prep status ✗) → P4 |
| Xác nhận nhận phòng hai phía, không tự động | ❌ (hiện1 nút trộn) → **P1** |
| Hỏi thăm T+24 với2 nút phản hồi | ❌ → P2+P3 |
| My Trips = trung tâm theo3 giai đoạn | ⚠️ đủ module, sai cấu trúc → **P3** |
| Gia hạn có kiểm tra + không tự đổi booking | ❌ → P1 (schema) + P3/P4 (UI) |
| Host dashboard "biết ngay hôm nay làm gì" | ⚠️4 tab → **P4** |
| Admin theo dõi hành trình + phân công + lịch sử | ⚠️ phân công ✓, SLA ✓, audit ✓, cohort ✗ → P5 |
|7 nhóm sự cố + khẩn cấp + chuyển chủ nhà trước | ⚠️ ticket ✓ nhưng map nhóm ✗ → P5 |
|9 mốc thông báo cấu hình được, vi/en, không trùng, có retry | ⚠️ engine ✓, scheduler ✗ → **P2** |
| Phí12%/0% hoa hồng, không song song booking | ✅ đã đóng băng trong schema |
