# P3 · Scheduler & Guest Journey Notifications

Branch: `arena/944d102e-staynearby`
Trạng thái: code xong, test xong, **chưa merge, chưa deploy, migration 0019 chưa apply production**.
Phạm vi: 9 mốc thông báo theo hành trình, múi giờ chỗ ở, phân loại nghiệp vụ / chăm sóc / gợi ý, hỏi thăm sau nhận phòng gắn Support Ticket, hàng đợi outbox dùng cron daily hiện có, và rà soát lại P2.

---

## 1. Chín mốc và cách tính giờ

Mọi mốc tính theo **múi giờ của chỗ ở** (`stays.timezone`, mặc định `Asia/Ho_Chi_Minh`), không theo giờ server và không theo giờ người đọc.

| # | Mốc | Loại | Neo thời gian | Giờ địa phương | Cửa sổ gửi | Ưu tiên |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `booking_confirmed` | nghiệp vụ | lúc thanh toán / chủ nhà duyệt | ngay | 48h | 90 |
| 2 | `prepare_7d` | nghiệp vụ | check-in − 7 ngày | 09:00 | 96h | 30 |
| 3 | `reminder_24h` | nghiệp vụ | check-in − 1 ngày | 09:00 | 24h | 40 |
| 4 | `checkin_day` | nghiệp vụ | ngày check-in | 07:00 | 15h | 50 |
| 5 | `care_24h` | chăm sóc | lúc khách xác nhận đã nhận phòng + 1 ngày | 10:00 | 72h | 60 |
| 6 | `discovery_in_stay` | gợi ý | check-in + 2 ngày (chỉ kỳ từ 2 đêm) | 10:00 | 24h | 20 |
| 7 | `extension_reminder` | nghiệp vụ | check-out − 3 ngày (kỳ từ 3 đêm) | 09:00 | 72h | 35 |
| 8 | `checkout_24h` | nghiệp vụ | check-out − 1 ngày | 09:00 | 24h | 55 |
| 9 | `review_invite` | nghiệp vụ | check-out + 1 ngày, **chỉ khi đã trả phòng thật** | 10:00 | 168h | 10 |

Mốc thời gian **cấu hình được**: `platform_settings.key = 'journey_milestones'`, mỗi mốc nhận `offsetDays`, `localTime`, `windowHours`, `enabled`. Thiếu row thì dùng mặc định trong code, nên không cần seed.

---

## 2. Kiến trúc scheduler

Một sweep duy nhất, chạy trong cron daily sẵn có (`/api/cron/extras-reminders`, `15 2 * * *`), không thêm hạ tầng mới.

Mỗi lượt chạy:

1. Đọc booking đang hoạt động kèm `stays.timezone` và ngôn ngữ khách.
2. Tính các mốc còn hợp lệ cho từng booking (hàm thuần `buildCandidates`, dễ test với clock giả).
3. **Reconcile trước khi enqueue**: row `pending` mà mốc không còn hợp lệ (hủy, no-show, đổi ngày, khách đã tự xác nhận nhận phòng) bị chuyển `cancelled` với lý do `milestone_no_longer_applicable`, không bao giờ gửi muộn.
4. Enqueue mốc đã tới giờ, `dedupe_key = journey:{kind}:{bookingId}:{anchorDate}`. Đổi ngày thì anchor đổi, nên mốc mới có row mới và row cũ bị hủy, không gửi trùng.
5. Dispatch row tới hạn, có claim `status = pending AND attempts < 3` nên hai lần cron chồng nhau không gửi hai lần.
6. Mốc quá cửa sổ: `expired`, lý do `window_missed` (hoặc `window_missed_before_enqueue` nếu cửa sổ đã trôi trước cả lúc enqueue).
7. Trong cùng một booking mỗi lượt chỉ gửi **một** email, ưu tiên cao thắng, phần còn lại `suppressed` với `merged_into:{id}`.

Điểm chống trùng và chống mất:

- `milestone_due_at` lưu giờ đến hạn gốc. Outbox dùng `scheduled_for` cho backoff, nên nếu không tách cột này thì một lần gửi lỗi sẽ làm mốc bị coi là "quá cửa sổ" oan.
- `attempts`, `last_error`, `sent_at`, `updated_at` ghi lại toàn bộ lần thử, Admin xem được.
- Row thất bại sau 3 lần thành `failed`, không tự xóa, chờ người xử lý.

---

## 3. Phân loại và quyền của khách

Ba loại: `business` (đơn, nhận/trả phòng, thanh toán, hỗ trợ), `care` (hỏi thăm trải nghiệm), `discovery` (địa điểm, sự kiện).

- `business`: luôn gửi, không tắt được, vì chứa thông tin kỳ lưu trú.
- `care` và `discovery`: khách tự bật/tắt trong My Trips (`#notification-preferences`).
- `discovery` có giới hạn tần suất kép: tối đa 1 lần mỗi kỳ lưu trú (`dedupe_key` theo booking) và tối đa 1 email mỗi khách trong 14 ngày (đo bằng `sent_at`). Gợi ý không dùng cho quảng cáo, không có mã giảm giá, không bán hàng.

API: `GET|PUT /api/preferences/notifications`. `business` không nhận từ client.

---

## 4. Hỏi thăm sau nhận phòng (mốc 5)

Email hỏi thăm có hai nút, cùng trỏ về `/care/{bookingId}` (trang riêng, mobile first, hai lựa chọn toàn chiều rộng):

- **Mọi thứ đều ổn**: ghi `stay_care_checkins.response = 'ok'`, ghi `booking_events`, **không tạo ticket**.
- **Tôi cần hỗ trợ**: tạo đúng **một** Support Ticket qua module support hiện có, tự gắn `booking_id`, `stay_id`, `host_id`, `guest_id`, priority/SLA theo module đó; `ticket_id` được lưu ngược vào `stay_care_checkins`; ghi `booking_events`.
- Bấm lại lần hai trả `alreadyResponded`, không sinh ticket thứ hai (UNIQUE `booking_id, kind` chặn ở DB).
- **Không trả lời không bị coi là hài lòng**: không có row, không ticket, không gửi gì thay thế. Trang và email đều nói rõ điều này.

Phân quyền: chỉ khách của booking đó (hoặc admin) trả lời; booking chưa check-in trả `CONFLICT`; booking người khác trả `FORBIDDEN`.

---

## 5. Rà soát P2

- Booking hủy hoặc no-show nằm ở tab "Đã hoàn thành" nhưng **không** mang nhãn kỳ lưu trú thành công và **không** có nút viết đánh giá nữa (trước P3 vẫn còn). `tripActionsFor` nhận `cancelled` / `noShow` / `completedStay`.
- Route tạo review kiểm tra thêm `stay_status`: chỉ `checked_out` mới được review; `no_show` trả 403 "kỳ lưu trú không diễn ra"; booking chưa trả phòng trả 400.
- Tab "Đang lưu trú" có thêm lối vào hỏi thăm (`/care/{id}`) để khách không phải mở lại email.

---

## 6. Độ trễ thực tế (đo, không phải cấu hình)

Cron daily chạy 02:15 UTC. Bảng dưới sinh bằng `scripts/p3-latency-report.ts`, dùng đúng các helper mà scheduler dùng, với booking demo (check-in 2026-12-09, check-out 2026-12-23, Asia/Ho_Chi_Minh).

| Mốc | Giờ đến hạn (UTC) | Lần cron kế tiếp | Độ trễ thực tế | Cửa sổ |
| --- | --- | --- | --- | --- |
| booking_confirmed | 2026-11-27 03:00 | không chờ cron | 0 (gửi ngay trong request) | 48h |
| prepare_7d | 2026-12-02 02:00 | 2026-12-02 02:15 | 15 phút | 96h |
| reminder_24h | 2026-12-08 02:00 | 2026-12-08 02:15 | 15 phút | 24h |
| checkin_day | 2026-12-09 00:00 | 2026-12-09 02:15 | 2,3 giờ | 15h |
| care_24h | 2026-12-10 03:00 | 2026-12-11 02:15 | 23,3 giờ | 72h |
| discovery_in_stay | 2026-12-11 03:00 | 2026-12-12 02:15 | 23,3 giờ | 72h |
| extension_reminder | 2026-12-20 02:00 | 2026-12-20 02:15 | 15 phút | 72h |
| checkout_24h | 2026-12-22 02:00 | 2026-12-22 02:15 | 15 phút | 24h |
| review_invite | 2026-12-24 03:00 | 2026-12-25 02:15 | 23,3 giờ | 168h |

Kết luận trung thực: mốc rơi đúng sát 02:15 UTC thì gần như tức thời, mốc rơi sau đó thì chờ tới lượt cron hôm sau, xấu nhất 23,3 giờ. Không có mốc nào bị gửi khi đã ra khỏi cửa sổ.

Hành động người dùng (xác nhận nhận/trả phòng, no-show, báo giờ đến) vẫn gửi **ngay trong request** qua outbox, không phụ thuộc cron. Đây là lý do mốc 1 và mọi email nghiệp vụ phát sinh từ hành động có độ trễ bằng 0.

Nếu cần dưới 1 giờ: chỉ đổi `vercel.json` sang cron hourly (gói trả phí). Không phải sửa code vì sweep đã idempotent, có claim, có reconcile. Chưa làm vì ràng buộc cron Hobby daily.

Retry khi provider lỗi: 5 phút, rồi 30 phút, tối đa 3 lần, sau đó `failed` và hiện ở Admin.

---

## 7. Kiểm thử

`npx vitest run`: **234/234 pass (29 file)**, gồm 21 test mới cho P3.

Các kịch bản P3 đã kiểm bằng clock giả (không chờ thời gian thực):

1. Giờ tính đúng theo múi giờ chỗ ở: 09:00 Việt Nam = 02:00Z, 09:00 New York = 14:00Z, timezone rác thì fallback về Việt Nam.
2. Mốc 7 ngày đúng thời điểm, chưa tới hạn thì không enqueue.
3. Booking sát ngày (đặt trước 2 ngày): chỉ gửi mốc còn hợp lệ, mốc đã trôi cửa sổ không được enqueue và được đếm là `expired`.
4. Hai mốc cùng rơi một lượt (chăm sóc + gợi ý): chỉ 1 email, cái còn lại `suppressed`.
5. Cron bị bỏ lỡ: row `pending` quá cửa sổ thành `expired`, không gửi muộn.
6. Cron chạy lặp: lượt hai `created 0, sent 0`, provider chỉ bị gọi một lần.
7. Booking bị hủy: không enqueue, row `pending` cũ thành `cancelled`, không gửi.
8. Đổi ngày (gia hạn): row neo ngày cũ thành `cancelled`, ngày mới có mốc riêng, không gửi sớm.
9. No-show: không mốc nào, kể cả lời mời đánh giá.
10. Lời mời đánh giá chỉ xuất hiện sau khi đã trả phòng.
11. Provider lỗi: row giữ `pending`, `attempts` tăng, `last_error` có mã lỗi, không sinh row trùng; khi provider hồi phục thì gửi lại được.
12. Lỗi kéo dài: hết 3 lần thành `failed`, vẫn hiện cho Admin.
13. Ngôn ngữ: khách `vi` nhận tiêu đề tiếng Việt, khách `en` nhận tiếng Anh.
14. Tắt chăm sóc/gợi ý: hai loại đó `suppressed` với `preference_disabled`, email nghiệp vụ vẫn đi.
15. Giới hạn tần suất gợi ý: kỳ thứ hai của cùng khách bị `rate_limited`.
16. Hỏi thăm "ổn": không tạo ticket. Hỏi thăm "cần hỗ trợ": đúng 1 ticket gắn booking, khách, chủ nhà; bấm lại không sinh ticket thứ hai.
17. Im lặng: không row, không ticket. Người khác trả lời hộ: bị chặn.
18. P2: booking hủy và no-show không còn nút đánh giá.

Test cũ vẫn xanh. Một fixture review cũ được cập nhật để phản ánh luật mới (chỉ `checked_out` mới review được).

Gate khác: `npx tsc --noEmit` 0 lỗi, `npx eslint src tests` 0 error (16 warning cũ, không phát sinh mới), `npm run build` thành công.

### Bằng chứng cron chạy thật trên DB local

Lượt 1:
```json
{"evaluated":1,"created":1,"cancelled":1,"due":1,"sent":1,"suppressed":0,"expired":0,"failed":0}
```
Lượt 2 ngay sau đó:
```json
{"evaluated":1,"created":0,"cancelled":0,"due":0,"sent":0,"suppressed":0,"expired":0,"failed":0}
```

### Ảnh kiểm tra (`scripts/screenshot-p3-journey.cjs`, 31/31 pass)

Email, bản desktop 760px và mobile 390px, tiếng Việt và tiếng Anh:

- `p3-email-booking_confirmed-desktop.png`
- `p3-email-prepare_7d-desktop.png`, `p3-email-prepare_7d-mobile.png`
- `p3-email-reminder_24h-desktop.png`
- `p3-email-checkin_day-desktop.png`, `p3-email-checkin_day-mobile.png`
- `p3-email-care_24h-desktop.png`, `p3-email-care_24h-mobile.png`, `p3-email-care_24h-en-mobile.png`
- `p3-email-discovery_in_stay-desktop.png`
- `p3-email-extension_reminder-desktop.png`
- `p3-email-checkout_24h-desktop.png`
- `p3-email-review_invite-desktop.png`

Giao diện:

- `p3-preferences-desktop.png`, `p3-preferences-mobile.png` (tùy chọn nhận, nghiệp vụ khóa, chăm sóc và gợi ý bật/tắt)
- `p3-care-desktop.png`, `p3-care-mobile.png` (hai lựa chọn), `p3-care-answered-mobile.png` (đã tạo ticket)
- `p3-instay-care-entry-desktop.png` (lối vào hỏi thăm trong tab Đang lưu trú)
- `p3-admin-delivery-issues.png` (tab Delivery Issues với lỗi thật, nút Retry)

Nhận diện email: nền giấy ấm, chữ xanh rêu `#164E3F`, không icon, không emoji, không gradient kiểu AI, không dấu ": ". Địa chỉ chính xác và hướng dẫn nhận phòng chỉ xuất hiện trong email ngày nhận phòng và trong My Trips của khách, các email trước đó chỉ nêu khu vực.

---

## 8. Admin

Trang `/admin/workspace/notifications` có tab **Delivery Issues**: mỗi dòng là một mốc lỗi hoặc quá hạn, hiện mã đơn, loại, số lần thử, hạn gốc, thông điệp lỗi provider. Nút **Retry** gọi `POST /api/admin/notifications/{id}/retry` (quyền `notifications.edit`), reset attempts và gửi lại ngay, có ghi `admin_audit_logs` (`retry_delivery`).

---

## 9. File thay đổi

Mới:

- `supabase/migrations/0019_journey_notifications.sql` (local only: `category`, `anchor_date`, `milestone_due_at`, `notification_preferences`, `stay_care_checkins.note`, index)
- `src/modules/journey-notifications.ts` (registry, tính giờ, sweep, care, preferences)
- `src/lib/email-templates.ts` (layout email thương hiệu)
- `src/app/api/bookings/[id]/care/route.ts`
- `src/app/api/preferences/notifications/route.ts`
- `src/app/api/admin/notifications/[id]/retry/route.ts`
- `src/app/care/[bookingId]/page.tsx`, `src/components/CareCheckinClient.tsx`, `src/components/NotificationPreferencesCard.tsx`
- `tests/journey-notifications.test.ts`
- `scripts/render-journey-emails.ts`, `scripts/screenshot-p3-journey.cjs`, `scripts/seed-p3-demo.ts`, `scripts/p3-latency-report.ts`

Sửa:

- `src/app/api/cron/extras-reminders/route.ts` (thêm journey sweep)
- `src/modules/notifications.ts` (email xác nhận dùng layout thương hiệu, gắn mốc 1)
- `src/modules/admin-bos/overview.ts`, `src/components/admin/bos/WorkspaceClient.tsx` (Delivery Issues, retry)
- `src/lib/trip-stage.ts`, `src/components/MemberDashboardClient.tsx` (luật review P2, lối vào care)
- `src/app/api/stays/[slug]/reviews/route.ts` (chặn review cho no-show/hủy)
- `next.config.ts` (`devIndicators: false`, chỉ ảnh hưởng dev)
- `tests/my-trips-stage.test.ts`, `tests/wifi-guest-reviews.test.ts` (fixture theo luật mới)

---

## 10. Cờ cần anh biết

1. **Migration 0019 chưa apply**, đang local. Chờ anh duyệt mới bàn kế hoạch.
2. Chưa merge, chưa deploy.
3. Cron Hobby chỉ daily nên mốc chăm sóc và gợi ý có thể trễ tới 23,3 giờ. Muốn dưới 1 giờ chỉ cần đổi lịch cron, không sửa code.
4. Gợi ý địa phương lấy từ dữ liệu local discovery và sự kiện hiện có trên site, không sinh nội dung mới, không dữ liệu giả.
5. Fixture demo `scripts/seed-p3-demo.ts` chỉ dùng DB local để chụp ảnh Admin, không đụng production.
