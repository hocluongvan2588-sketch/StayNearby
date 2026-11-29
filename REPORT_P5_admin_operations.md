# Báo cáo P5 — Admin Operations (hàng đợi ngoại lệ cho admin)

Branch: `arena/90e46f1c-staynearby` · Base: `8fd156c` (P4 đã merge)
Trạng thái: **hoàn thành phần code + kiểm thử, chờ anh duyệt để sang P5B – Stay Extension**
Ngày: 2026-11-27

---

## 1. Nguyên tắc đã thực hiện

**Exception-based Operations**: màn hình vận hành của admin chỉ hiển thị những booking/giao dịch **đang cần con người quyết định**. Booking bình thường (đã xác nhận, đang ở đúng trạng thái, không quá hạn, thông báo gửi thành công) **không xuất hiện** trong hàng đợi.

Hệ quả thiết kế:

- Không có bảng "task" riêng, không có loại việc mới. Mỗi dòng trong hàng đợi là **một view dẫn xuất (derived)** từ dữ liệu đang có: `bookings`, `stays`, `support_tickets`, `safety_reports`, `refund_requests`, `service_requests`, `booking_notifications`, `stay_extension_requests`.
- Việc "giao người / ghi chú / đóng" **tái dùng** `admin_tasks` + `admin_task_comments` (Task Center đã có), nên lịch sử xử lý của một ngoại lệ nằm cùng chỗ với các task khác, không sinh nguồn dữ liệu thứ hai.
- Mọi can thiệp nghiệp vụ đều đi qua `logAdminAudit` (bảng `admin_audit_logs`) với `entity_type/entity_id`, `action`, `before/after`, `reason`.

## 2. Audit trước khi sửa (đã làm, read-only)

Đã đọc và ghi nhận trước khi viết code:

| Khu vực | Kết luận dùng để ra quyết định |
|---|---|
| `src/modules/admin-bos/*` (`overview/operations/finance/crm/growth/community/system/shared`) | Đã có Booking 360, Support Tickets, Notification delivery, Refund, Trust & Safety. **Không viết lại**, chỉ thêm lớp tổng hợp ngoại lệ. |
| `admin_tasks`, `admin_task_comments` | Đủ để làm owner + work log; **không** thêm bảng mới (migration mới: không có). |
| `src/modules/admin-rbac.ts` | Có `canPerform`, `requireAdminPermission`, `assertAdminActorHasPermission`, `logAdminAudit`, `hasPiiAccess` → dùng lại toàn bộ, không tạo cơ chế quyền riêng. |
| `booking-lifecycle.ts` (`confirmStayCheckIn/Out`, `reportNoShow`) | Dùng được nhưng **không tự ghi audit** → module mới gọi cùng logic rồi tự ghi audit để đảm bảo "mọi can thiệp đều có log". |
| `AdminShell.tsx` + `/admin` (Overview cũ) | Overview cũ là dashboard thẻ/chỉ số. Theo yêu cầu "ưu tiên hàng đợi công việc, hạn chế card/badge/chart", đã **thay** Overview bằng Operations. |
| `/api/admin/overview`, `OverviewClient.tsx` | Không còn consumer sau khi thay `/admin` → **xoá** (`git rm`) để không còn nguồn số liệu tổng quan song song. |
| `payment_transactions` (schema 0003) | Phát hiện query Booking 360 dùng cột không tồn tại (`method`) → xem §8. |

## 3. Kiến trúc đã thêm

| File | Vai trò |
|---|---|
| `src/modules/admin-ops.ts` (1.195 dòng) | Nguồn duy nhất dựng hàng đợi: `getAdminOperationsData`, `getAdminOperationItem`, `applyAdminOperationAction`. Không migration mới. |
| `src/app/api/admin/operations/route.ts` | `GET` (danh sách + `?item=` chi tiết) và `POST` (hành động). Kiểm quyền theo từng action. |
| `src/components/admin/bos/AdminOpsClient.tsx` (778 dòng) | Hàng đợi: bộ lọc, bảng (desktop) / danh sách thẻ gọn (điện thoại), drawer chi tiết + work log. |
| `src/app/admin/page.tsx` | Server page: guard `requireAdminPageAccess('overview','view')`, truyền `initialData` + `permissions`. |
| `src/app/admin/layout.tsx` | Badge điều hướng = `summary.open` lấy từ chính module này (không tính lại bằng query riêng). |
| `scripts/seed-p5-demo.ts` | 6 booking + 3 ticket + service/refund/notification/extension/safety demo (idempotent). |
| `tests/admin-operations.test.ts` | 13 test cho truy vấn hàng đợi, sort, lọc, quyền, audit, hành động. |
| `scripts/screenshot-p5-admin-ops.cjs` | 25 kiểm tra UI thật trên Chromium (gồm cả deep-link). |

## 4. Mười nhóm công việc (theo yêu cầu)

`category` → điều kiện xuất hiện → nguồn dữ liệu:

| # | Category | Điều kiện xuất hiện | Nguồn |
|---|---|---|---|
| 1 | `checkin_blocked` | Ticket check-in/access còn mở, hoặc booking tới ngày nhận phòng mà khách báo không vào được | `support_tickets`, `bookings` |
| 2 | `host_unresponsive` | Ticket/không phản hồi; booking sắp check-in mà chỗ ở chưa sẵn sàng (`room_not_ready`) | `support_tickets`, `bookings` |
| 3 | `stay_overdue` | Đã qua ngày trả phòng mà chưa check-out (`overdue_checkout`); đã qua ngày nhận phòng mà chưa check-in (`overdue_arrival`) / `no_show` | `bookings` |
| 4 | `dispute` | Tranh chấp trên booking (cờ dispute) hoặc `safety_reports` dạng tranh chấp/khiếu nại | `bookings`, `safety_reports` |
| 5 | `support_sla` | Ticket đã quá `sla_due_at` (mốc SLA đặt khi tạo ticket theo mức ưu tiên) | `support_tickets` |
| 6 | `service_issue` | `service_requests` chờ chủ nhà quá 24h | `service_requests` |
| 7 | `payment_issue` | `refund_requests` ở trạng thái `requested`, hoặc ticket chủ đề thanh toán/hoàn tiền | `refund_requests`, `support_tickets` |
| 8 | `notification_failed` | `booking_notifications` gửi thất bại (chưa retry thành công) | `booking_notifications` |
| 9 | `extension_issue` | `stay_extension_requests` đang chờ quyết định quá hạn phản hồi | `stay_extension_requests` |
| 10 | `stay_verification` | Cần xác minh trạng thái lưu trú (chủ nhà chưa xác nhận phía host, dữ liệu check-in/out lệch) | `booking_notifications`/`bookings` (`host_side_missing`) |

Quy tắc chống trùng: **mỗi booking chỉ sinh tối đa một dòng** (ưu tiên theo thứ tự ngoại lệ nặng nhất), ticket/safety/refund/extension/service/notification là dòng riêng vì bản chất khác đối tượng.

## 5. Phân loại: ưu tiên · thời hạn · người phụ trách

- **Ưu tiên**: `urgent | high | medium` (`SEVERITY`) — urgent: khách không vào được chỗ, đã quá giờ trả phòng, SLA breach; high: chủ nhà chưa phản hồi/sắp tới giờ nhận phòng, tiền/hoàn tiền, gia hạn, dịch vụ quá hạn; medium: thông báo lỗi, xác minh trạng thái.
- **Thời hạn xử lý (`dueAt`)**: tính từ mốc thực tế của từng loại (giờ nhận/trả phòng, SLA ticket, 24h của service request, hạn phản hồi gia hạn). `overdue = now > dueAt` hiển thị đỏ, có bộ lọc "Chỉ quá hạn".
- **Người phụ trách**: lấy từ `admin_tasks.owner_id` của task gắn với ngoại lệ; nếu chưa có → "Chưa phân công". Lọc: `Tất cả / Của tôi / Chưa phân công / <nhân sự>`.
- **Thứ tự hàng đợi** (đã chốt sau khi so sánh với dữ liệu thật): `severity` → `overdue` → `dueAt` → `createdAt`.

## 6. Năng lực & phân quyền (mỗi action = 1 quyền + 1 audit)

| Hành động | Quyền yêu cầu | Audit `action` | Ghi chú |
|---|---|---|---|
| `assign` — phân công nhân sự | `tasks.assign` | `assign` | Cập nhật `admin_tasks.owner_id`, ghi owner cũ/mới |
| `note` — ghi chú nội bộ | `tasks.edit` | `note` | Ghi vào `admin_task_comments` (nội bộ) |
| `resolve_ticket` — đóng yêu cầu hỗ trợ | `support.view` | `resolve_ticket` | Chỉ ticket; lưu `resolution_summary` |
| `resolve_safety` — đóng báo cáo an toàn | `support.view` | `resolve_safety` | Chỉ `safety_reports` |
| `confirm_checkout` — can thiệp check-out | `bookings.edit` | `confirm_checkout` | Dùng lifecycle hiện có + audit bắt buộc lý do |
| `report_no_show` — báo khách không đến | `bookings.edit` | `report_no_show` | Idem |
| `retry_notification` — gửi lại thông báo lỗi | `notifications.edit` | `retry_delivery` | Idempotent, không gửi trùng |

Không có action nào "ẩn": nếu actor thiếu quyền, nút không render và API trả 403. Dữ liệu PII (email/SĐT khách) chỉ hiện khi `hasPiiAccess`; ngược lại bị mask.

## 7. UI

- `/admin` = **"Vận hành hôm nay / Operations today"**: một dải số liệu gọn (Đang mở · Quá hạn · Chưa phân công · Của tôi · SLA breached · Đã đóng hôm nay — tất cả tính từ hàng đợi thật), thanh lọc (tìm kiếm, category, severity, owner, chỉ quá hạn) và bảng 6 cột: **Ưu tiên · Việc cần xử lý · Booking · Người · Hạn · Phụ trách**.
- Không thêm menu mới: nav "Operations / Vận hành hôm nay" thay cho "Overview"; các module cũ (Bookings, Customer Support, Trust & Safety, Refunds) vẫn là nơi xử lý chi tiết.
- Drawer chi tiết: bối cảnh (chỗ ở, khách, chủ nhà, ngày), **"Mở hồ sơ liên quan"** deep-link thẳng tới đúng đối tượng (`/admin/operations/support?ticket=<code>`, `/admin/operations/bookings?booking=<id>`), phân công, can thiệp nghiệp vụ, ghi chú nội bộ, **work log** (audit + bình luận).
- Điện thoại: cùng dữ liệu dạng danh sách thẻ (không cuộn ngang), drawer toàn màn hình. Đã đo overflow = 0px.

## 8. Lỗi phát hiện & đã sửa trong quá trình làm

1. **Cột "Người" lẫn dữ liệu**: dòng ticket không có booking vẫn hiện tên host của booking khác → sửa map để chỉ lấy khách/chủ nhà **từ booking gắn với chính ticket đó**; ticket không gắn booking thì để trống (ảnh: `TK-2026-101` chỉ còn tên khách liên quan, không có dòng host thừa).
2. **Tiêu đề trùng** giữa dòng booking-based và ticket-based (cùng "Guest cannot access the property") → tiêu đề ticket-based kèm mã ticket + mô tả, phân biệt rõ.
3. **Nhãn "Notification :failed"** do cắt chuỗi sai offset → sửa thành "Notification failed / Thông báo gửi thất bại".
4. **"Mở hồ sơ liên quan" không mang theo ngữ cảnh** (`/admin/operations/bookings` bỏ qua query) → thêm deep-link thật: `BookingsOperationsView` đọc `?booking=` (mở sẵn drawer Booking 360 + lọc đúng mã), `SupportTicketsView` đọc `?ticket=` (mở sẵn ticket).
5. **Bug có sẵn (không do P5)**: `getBookingDetail360` truy vấn `payment_transactions.method` — cột không tồn tại → API Booking 360 trả 500 cho **mọi** booking. Đã sửa sang `provider, mode, status, reference_code`; kiểm tra lại: 200 + drawer hiển thị đúng. Lỗi này ảnh hưởng cả module Bookings cũ.
6. Mật độ bảng: mã booking/tên người bị ngắt dòng, cột hạn dài → thêm `whitespace-nowrap`, giãn bảng tối thiểu 1000px, ngày dạng `27 Nov`.

## 9. Dữ liệu thật để kiểm chứng (không fake trong UI)

`scripts/seed-p5-demo.ts` tạo tình huống thật trong DB (idempotent), rồi UI **đọc từ DB** như mọi booking khác:

| Booking | Tình huống |
|---|---|
| `P5-LOCKED-OUT` | Khách không mở được khoá, có ticket `SUP-P5-ACCESS` + notification gửi lỗi |
| `P5-HOST-LATE` | Sắp tới giờ nhận phòng, chủ nhà chưa phản hồi/chưa chuẩn bị |
| `P5-OVERSTAY` | Đang ở, đã quá giờ trả phòng + refund chờ xử lý + yêu cầu gia hạn chờ quyết định |
| `P5-NO-SHOW` | Quá giờ nhận phòng, khách không đến |
| `P5-SERVICE` | Service request quá 24h không phản hồi |
| `P5-DISPUTE` | Tranh chấp vệ sinh sau check-out + báo cáo an toàn + ticket `SUP-P5-LISTING` |
| — | Ticket `SUP-P5-REFUND`, service request 30h, extension request, safety report |

Kết quả hàng đợi thực tế: **14 dòng** = 8 quá hạn · 10 chưa phân công · 1 SLA breached.

## 10. Kết quả kiểm thử

| Cổng | Kết quả |
|---|---|
| `npx tsc --noEmit` | PASS (0 lỗi) |
| `npx eslint src tests` | PASS (0 error, 17 warning có sẵn) |
| `npx vitest run` | **260/260 PASS** (31 file) — trong đó `tests/admin-operations.test.ts` **13/13** |
| `npm run build` | PASS |
| Screenshot E2E (`scripts/screenshot-p5-admin-ops.cjs`) | **25/25 PASS** |

Nội dung 13 unit test: dựng hàng đợi từ DB thật, mỗi booking 1 dòng, sort severity→overdue→dueAt, lọc category/owner/overdue, chi tiết item + timeline, phân công ghi audit, ghi chú, đóng ticket, retry notification (kèm assert audit `retry_delivery`), chặn actor thiếu quyền, mask PII.

Nội dung 25 kiểm tra UI: 14 dòng hiển thị; lọc category 14→2; lọc quá hạn = 8; drawer có bối cảnh/work log/nút phân công; "Assign to me" lưu thật và hàng đợi không đổi số dòng; deep-link ticket mở đúng ticket; deep-link booking mở đúng Booking 360; điện thoại 390px không tràn ngang.

Ảnh trong `artifacts/` (gitignored theo quy ước repo):

- `p5-admin-ops-desktop.png` — hàng đợi 14 dòng, bảng + bộ lọc
- `p5-admin-ops-filtered.png` — lọc theo category
- `p5-admin-ops-detail.png` — drawer chi tiết + work log
- `p5-admin-ops-mobile.png`, `p5-admin-ops-mobile-detail.png` — 390px
- `p5-admin-ops-after-assign.png` — sau khi phân công
- `p5-admin-ops-related-booking.png` — deep-link sang Booking 360

## 11. Thay đổi file

Thêm mới: `src/modules/admin-ops.ts`, `src/app/api/admin/operations/route.ts`, `src/components/admin/bos/AdminOpsClient.tsx`, `tests/admin-operations.test.ts`, `scripts/seed-p5-demo.ts`, `scripts/screenshot-p5-admin-ops.cjs`.
Sửa: `src/app/admin/page.tsx`, `src/app/admin/layout.tsx`, `src/components/admin/AdminShell.tsx` (nav), `src/components/admin/bos/OperationsClient.tsx` (deep-link), `src/modules/admin-bos/operations.ts` (fix cột payment_transactions).
Xoá: `src/components/admin/bos/OverviewClient.tsx`, `src/app/api/admin/overview/route.ts`.
**Không có migration mới. Không deploy. Không merge.**

## 12. Giới hạn đã biết / đề xuất (không làm trong P5)

1. Phân công và work log dùng `admin_tasks` gắn theo ngoại lệ; muốn "chuyển việc cho nhóm" cần khái niệm team trong RBAC — đề xuất làm khi có nhu cầu vận hành thật (>1 ca trực).
2. Retry notification hiện dựa trên outbox hiện có; chưa có hàng đợi gửi lại tự động theo exponential backoff — đề xuất khi có hàng đợi worker (hiện là hạn chế hạ tầng S1 trong `PRODUCTION_READINESS.md`).
3. Booking 360 drawer (module Bookings cũ) còn nhiều khoảng trống vì phần lớn panel nằm ở dưới fold; không thiết kế lại trong P5 để tránh ngoài phạm vi.
4. Cron hiện chạy daily nên `dueAt`/`overdue` tính theo ngày; muốn chính xác tới giờ cần scheduler dày hơn (S1/S6 đã ghi).

## 13. Chạy lại để kiểm chứng

```bash
npm run db:reset && npx tsx scripts/seed-p5-demo.ts
npm run dev            # PGlite single-writer: tắt dev server trước khi reset/seed
npx vitest run tests/admin-operations.test.ts
PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-p5-admin-ops.cjs
```

Đăng nhập admin: `admin@vietnomad.demo` / `AdminOps!2026`.

---

## 14. Cần anh quyết định

P5 đã xong theo phạm vi §1–§4. **P5B – Stay Extension (9 hạng mục) chưa bắt đầu** và sẽ chỉ làm sau khi anh duyệt báo cáo này. Nếu anh muốn điều chỉnh gì ở hàng đợi (thứ tự ưu tiên, ngưỡng SLA, bộ lọc mặc định), em sửa trước rồi mới sang P5B.
