# P4: Host Operations (bảng điều hành hoạt động lưu trú)

Branch: `arena/944d102e-staynearby` · Ngày: 29/11/2026 · Trạng thái: hoàn thành, chờ duyệt

Mục tiêu: biến trang chủ Host Console từ **dashboard thống kê** thành **trung tâm điều hành**: đăng nhập là biết hôm nay phải làm gì, mỗi việc có hành động thật hoặc link đúng nơi xử lý, không có dữ liệu giả và không có nguồn dữ liệu song song.

---

## 1. Audit dashboard cũ (trước khi sửa)

| Hạng mục | Hiện trạng trước P4 | Vấn đề | Quyết định P4 |
|---|---|---|---|
| `/host` | `HostOverviewClient` (595 dòng): 4 thẻ KPI doanh thu/đêm bán, biểu đồ cột doanh thu, bảng "Today" 4 tab (check-ins / check-outs / pending / unread), drawer đặt phòng | Trang thống kê, không trả lời "hôm nay cần làm gì". Bảng Today lặp lại dữ liệu của trang Reservations và Messages. Không có việc quá hạn, không có dịch vụ bổ sung, không có gia hạn, không có support ticket | Thay bằng Host Operations; xóa `HostOverviewClient` và route `/api/host/overview` (dead code, không còn nơi nào import) |
| Nav | Mục đầu tiên tên "Overview / Tổng quan" | Tên cũ mô tả sai mục đích | Đổi thành "Today / Hôm nay" |
| Dữ liệu | `getHostOverviewData` (host-console.ts) tự tính lại booking, unread, doanh thu | Nguy cơ tạo nguồn song song | Giữ nguyên hàm cho báo cáo/insights (có test riêng), nhưng dashboard không dùng nữa; Host Operations đọc thẳng bảng nghiệp vụ qua các module đã có |
| Lifecycle | `src/modules/booking-lifecycle.ts`: `assertActionable` chỉ nhận legacy status `RESERVED_LOCKED`/`confirmed`, giữ nguyên status trong suốt kỳ ở, chỉ đổi thành `CHECKED_IN_COMPLETED` khi trả phòng | Dễ hiểu sai trạng thái "đang ở" | Host Operations đọc cả hai trục (`status`, `booking_status`, `stay_status`), không tự suy diễn trạng thái mới |

Kết luận audit: dữ liệu nghiệp vụ đã đủ để tổng hợp công việc. **Không tạo bảng task mới**, task được suy ra từ booking, service request, conversation, support ticket, extension request.

---

## 2. Kiến trúc P4

| Tệp | Vai trò |
|---|---|
| `src/modules/host-ops.ts` | `getHostOperationsData(user, { stayId })`: một truy vấn booking theo phạm vi chủ nhà, một lần lấy dịch vụ, hội thoại, support ticket, gia hạn; dựng task queue + 4 nhóm khách |
| `src/app/api/host/operations/route.ts` | `GET /api/host/operations?stayId=` cho role `host`/`admin`, 401/403 theo middleware sẵn có |
| `src/app/host/page.tsx` | Server page, truyền session + `?stay=` xuống client |
| `src/components/host/HostOperationsClient.tsx` | UI: hàng đợi việc, khách sắp đến, đang lưu trú, sắp trả phòng, hành động thật |

Nguồn dữ liệu tái dùng (không có bảng/route mới cho nghiệp vụ):

| Khu vực | Nguồn |
|---|---|
| Booking, giờ đến, chuyến bay, hướng dẫn nhận/trả phòng, nội quy | `bookings`, `stays`, `stay_rooms` (cùng nguồn với Booking Lifecycle) |
| Xác nhận nhận phòng 2 phía, xác nhận trả phòng | `guest_checkin_confirmed_at`, `host_checkin_confirmed_at`, `checkout_confirmed_at` |
| Yêu cầu dịch vụ bổ sung | `listHostServiceRequests()` (module Stay Extras), hành động qua `POST /api/host/service-requests/{id}` |
| Tin nhắn chưa trả lời | `conversations.host_unread_count`, `last_message_at` (module Messaging), link `/host/messages?c=` |
| Support ticket thuộc chủ nhà | `support_tickets` theo `host_id`, dùng `sla_due_at` để biết quá hạn |
| Gia hạn | `stay_extension_requests` (migration 0018, dữ liệu thật do khách gửi) |
| Hành động nhận phòng/trả phòng | `POST /api/bookings/{id}/checkin` (`side=host`), `POST /api/bookings/{id}/checkout` (Booking Lifecycle, có phân quyền và email outbox) |

---

## 3. Công việc hôm nay: quy tắc ưu tiên và hạn xử lý

Mỗi việc có `priority` (critical / high / normal), `dueAt` và cờ `overdue` (tính tại thời điểm đọc). Sắp xếp: ưu tiên giảm dần, sau đó hạn xử lý tăng dần.

| Việc | Điều kiện | Ưu tiên | Hạn xử lý | Hành động |
|---|---|---|---|---|
| `support_overdue` | Ticket của chủ nhà có `sla_due_at` đã qua | critical | `sla_due_at` | Mở hội thoại khách, hoặc Help Center |
| `support_open` | Ticket mở, chưa quá SLA | critical nếu ticket high/urgent, còn lại high | `sla_due_at` | như trên |
| `message_unread` | `host_unread_count > 0` | critical nếu tin cuối ≥ 12 giờ, còn lại high | tin cuối + 24 giờ | `/host/messages?c=` |
| `service_needs_reply` | Yêu cầu dịch vụ `pending` | high | tạo + 24 giờ | Xác nhận ngay trên hàng đợi |
| `service_handover` | Dịch vụ `confirmed/preparing` | normal | `desired_at`, hoặc 12:00 ngày nhận phòng | Đánh dấu đã bàn giao |
| `arrival_unconfirmed` | Sắp đến (≤ 1 ngày) nhưng khách chưa báo giờ và chưa xác nhận | high nếu đến hôm nay | 05:00 ngày nhận phòng | Mở hội thoại |
| `room_prepare` | Chủ nhà chưa xác nhận chỗ ở sẵn sàng | critical nếu đến hôm nay | 05:00 ngày nhận phòng | Xác nhận phòng sẵn sàng |
| `checkout_confirm` | Đang ở và trả phòng hôm nay, chưa xác nhận | high | 05:00 ngày trả phòng | Xác nhận trả phòng |
| `stay_overrun` | Đang ở, quá ngày trả phòng, chưa đóng kỳ | critical | 05:00 ngày trả phòng | Xác nhận trả phòng |
| `extension_request` | Có yêu cầu gia hạn `requested` | high | không có (chờ quyết định) | Nhắn khách (xem mục 6) |

Giới hạn hiển thị: 7 việc đầu, nút "Xem tất cả N việc".

---

## 4. Bốn nhóm khách

| Nhóm | Nội dung | Ghi chú chống trùng lặp |
|---|---|---|
| Khách sắp đến (≤ 14 ngày) | Ngày nhận phòng (có nhãn "hôm nay"), giờ đến dự kiến, chuyến bay, ghi chú của khách, tình trạng chỗ ở (đã sẵn sàng / chưa), dịch vụ đã xác nhận, hướng dẫn nhận phòng, email + điện thoại, nút nhắn khách và xác nhận sẵn sàng | Chỉ card này hiển thị dữ liệu đến; hàng đợi chỉ nhắc việc |
| Đang lưu trú | Kỳ ở, số đêm còn lại (hoặc "quá hạn N đêm"), tiền thu khi nhận phòng, dịch vụ đang xử lý kèm hành động, số support ticket mở, liên hệ khách | Khách còn ≤ 2 đêm được chuyển sang nhóm "sắp trả phòng" nên không xuất hiện hai nơi |
| Sắp trả phòng (≤ 2 ngày) | Ngày trả phòng, đã/chưa xác nhận, yêu cầu gia hạn (nếu có), checklist trả phòng, nút xác nhận trả phòng | Sau khi xác nhận, khách rời danh sách (đã kiểm chứng bằng test) |
| Công việc cần xử lý | Hàng đợi mục 3 | Không lặp bảng "hôm nay" như dashboard cũ |

Đã bỏ hai danh sách "Nhận phòng hôm nay / Trả phòng hôm nay" của bản nháp đầu vì trùng thông tin với hai nhóm trên; số lượng vẫn hiện ở dòng tóm tắt và nhãn "hôm nay" trên card.

---

## 5. Phân quyền và phạm vi nhiều chỗ ở

- Mọi truy vấn lọc theo `stays.host_id = user.id`; `admin` xem được toàn bộ, `nomad` bị từ chối ở tầng API.
- Bộ lọc "Property" (chỉ hiện khi chủ nhà có từ 2 chỗ ở) truyền `stayId` xuống cả booking, dịch vụ và gia hạn.
- Support ticket chỉ lấy ticket có `host_id` là chủ nhà.
- Test khẳng định: chủ nhà B không thấy chỗ ở của chủ nhà A, và dữ liệu lọc theo `stayId` không rò rỉ việc của chỗ ở khác.

---

## 6. Gia hạn: dữ liệu có thật, quyết định chưa có

- Bảng `stay_extension_requests` tồn tại (migration 0018) và đã có luồng phía khách (nhắc gia hạn trong Journey Notifications). Vì vậy hiển thị **yêu cầu gia hạn là dữ liệu thật**, không phải trạng thái giả.
- **Chưa có API/màn hình để chủ nhà duyệt hoặc từ chối**, nên P4 **không** tạo nút "Duyệt / Từ chối". Việc hiện tại: hiện "Yêu cầu gia hạn đến <ngày> · chờ quyết định" trong card sắp trả phòng, và việc `extension_request` trong hàng đợi chỉ có hành động "Nhắn khách" (đúng khả năng hiện có).
- Yêu cầu gia hạn của kỳ đã đóng không còn nằm trong hàng đợi (đã sửa và có test).
- **Đề xuất triển khai**: phase P6 "Stay Extension decision" gồm `POST /api/host/extensions/{id}/decision` (approve/reject, khoá dòng, cập nhật `bookings.check_out` + giá theo đêm, hoàn tiền nếu cần), màn hình quyết định trong Reservations, và email cho khách. Khi đó mới thêm nút vào hàng đợi.

---

## 7. Lỗi phát hiện trong quá trình làm và cách xử lý

| Lỗi | Ảnh hưởng | Sửa |
|---|---|---|
| Truy vấn booking cắt `check_out >= hôm nay - 1 ngày` | Khách ở quá hạn 3 ngày biến mất khỏi dashboard, dù vẫn đang ở | Thêm nhánh giữ kỳ đang ở chưa đóng, giới hạn 30 ngày |
| Khách quá hạn không thuộc nhóm nào | Chỉ có việc trong hàng đợi, không có card | Đưa vào "Đang lưu trú" với nhãn "quá hạn N đêm" |
| Fixture dùng legacy status `CHECKED_IN_COMPLETED` cho kỳ đang ở | Trái với Booking Lifecycle, làm API trả phòng trả 409 | Sửa fixture và seed demo về `RESERVED_LOCKED`; ghi chú trong test |
| Task gia hạn còn treo sau khi đã đóng kỳ | Việc "ma" | Chỉ tạo task khi kỳ chưa đóng và còn hiệu lực |
| Task support luôn có nút "Xem hướng dẫn" dù đã có hội thoại | Hành động không đúng nơi xử lý | Ưu tiên mở hội thoại khách, Help Center chỉ là phương án khi không có hội thoại |
| Bản nháp đầu lặp danh sách "hôm nay" và trùng thông tin giữa các khu vực | Rối mắt | Bỏ hai danh sách, thêm nhãn "hôm nay" |

---

## 8. Kiểm thử hồi quy

| Cổng | Kết quả |
|---|---|
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint src tests` | 0 lỗi (16 warning có sẵn từ trước) |
| `npx vitest run` | **247/247 pass**, 30 file (thêm 12 test mới cho Host Operations) |
| `npm run build` | Thành công, `/host` render động |
| `scripts/screenshot-p4-host-ops.cjs` | **17/17 PASS** (desktop, mobile, mở rộng hàng đợi, mobile nav, và 2 hành động thật) |

12 test mới (`tests/host-operations.test.ts`):

1. Phạm vi theo chủ nhà và chỗ ở thứ hai.
2. Khách đến hôm nay hiện đủ giờ đến, chuyến bay, ghi chú, hướng dẫn nhận phòng; sinh việc chuẩn bị phòng mức critical.
3. Xác nhận phòng sẵn sàng thì việc chuẩn bị biến mất, việc "khách chưa báo giờ" xuất hiện.
4. Tách "đang lưu trú" và "sắp trả phòng", không trùng khách.
5. Việc xác nhận trả phòng hôm nay và việc quá hạn (critical, overdue).
6. Kỳ đã đóng không sinh việc và không nằm trong danh sách trả phòng.
7. Yêu cầu dịch vụ `pending` sinh việc high, chuyển `completed` thì hết; card đang ở hiển thị dịch vụ.
8. Support ticket quá SLA là critical, ticket thường là high, card đếm đúng số ticket mở.
9. Hội thoại chưa đọc 30 giờ thành việc critical có hạn xử lý.
10. Gia hạn chỉ hiện khi có yêu cầu thật, và biến mất khi kỳ đã đóng.
11. Sắp xếp hàng đợi theo ưu tiên rồi hạn xử lý.
12. Lọc theo chỗ ở không rò rỉ booking của chỗ ở khác.

Hành động thật đã được kiểm chứng bằng trình duyệt (không mock): bấm "Mark room ready" gọi `POST /api/bookings/{id}/checkin` với `side=host`, trạng thái chuyển sang "Room ready"; bấm "Confirm check-out" gọi `POST /api/bookings/{id}/checkout` và card rời danh sách trả phòng.

---

## 9. Ảnh chụp

| Tệp | Nội dung |
|---|---|
| `artifacts/p4-host-ops-desktop.png` | Bảng điều hành 1440px: tóm tắt, hàng đợi 7 việc, 3 nhóm khách |
| `artifacts/p4-host-ops-tasks-expanded-desktop.png` | Mở rộng toàn bộ 9 việc, gồm việc gia hạn |
| `artifacts/p4-host-ops-mobile.png` | Toàn trang ở 390px, không tràn ngang |
| `artifacts/p4-host-nav-mobile.png` | Điều hướng mobile của Host Console |
| `artifacts/p4-host-ops-after-actions.png` | Sau khi xác nhận phòng sẵn sàng và trả phòng |

Dữ liệu ảnh chụp tạo bằng `npx tsx scripts/seed-p4-demo.ts` (chỉ chạy local): 4 booking thật với 4 khách khác nhau, 1 yêu cầu dịch vụ, 1 support ticket quá SLA, 1 yêu cầu gia hạn, 1 hội thoại chưa đọc.

---

## 10. Rủi ro còn lại và đề xuất

| Rủi ro | Đề xuất |
|---|---|
| Chủ nhà chưa có màn hình xử lý support ticket | P5: trang chi tiết ticket phía chủ nhà (trả lời, đính kèm, đóng) và API tương ứng; hiện tại Help Center chỉ là hướng dẫn |
| Gia hạn chưa có quyết định phía chủ nhà | P6: API + màn hình quyết định (mục 6) |
| `checkout_confirm` dựa trên ngày trả phòng, chưa có giờ trả phòng thực tế | Cần trường `checkout_time`/xác nhận giờ nếu muốn nhắc theo giờ; ghi vào backlog, chưa thêm cột khi chưa có nhu cầu |
| Chủ nhà chưa cập nhật được giờ đến dự kiến thay khách | Hiện chỉ đọc; nếu cần, thêm `PATCH /api/bookings/{id}/arrival` cho host |
| Cron daily vẫn là giới hạn hạ tầng | Đã ghi trong `PRODUCTION_READINESS.md` (S1, S6) |

---

## 11. Thay đổi mã nguồn

Thêm: `src/modules/host-ops.ts`, `src/app/api/host/operations/route.ts`, `src/components/host/HostOperationsClient.tsx`, `tests/host-operations.test.ts`, `scripts/seed-p4-demo.ts`, `scripts/screenshot-p4-host-ops.cjs`.

Sửa: `src/app/host/page.tsx` (dùng Host Operations), `src/components/host/HostShell.tsx` (nhãn nav "Today / Hôm nay").

Xóa: `src/components/host/HostOverviewClient.tsx`, `src/app/api/host/overview/route.ts` (dead code sau khi thay trang; `getHostOverviewData` vẫn giữ cho insights và test riêng).
