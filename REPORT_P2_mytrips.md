# P2 — My Trips theo từng giai đoạn (báo cáo triển khai)

Nhánh `arena/944d102e-staynearby`, chưa merge, chưa deploy, migration vẫn local-only.
Phạm vi P2: My Trips thành trung tâm quản lý kỳ lưu trú + 2 việc anh chốt từ P1 (form no-show, retry notification).

## 1. My Trips: 3 tab theo giai đoạn

Giai đoạn lấy từ trạng thái journey do khách/chủ nhà **xác nhận thủ công** (`src/lib/trip-stage.ts`), không suy ra từ ngày:

| Tab | Điều kiện | Hành động hiển thị |
| --- | --- | --- |
| **Sắp tới** | chưa check-in (gồm cả đơn chờ trả phí) | Tôi đã nhận phòng · Báo giờ đến · Quanh chỗ ở · Nhắn tin chủ nhà · Báo sự cố/Hỗ trợ · Hủy (đơn chờ phí: Thanh toán + Hỗ trợ + Hủy) |
| **Đang lưu trú** | `checked_in` hoặc `in_house` | Xác nhận nhận phòng (nếu khách chưa xác nhận) · Quanh chỗ ở · Gặp gỡ cộng đồng · Nhắn tin chủ nhà · Báo sự cố/Hỗ trợ · "Chưa thấy cập nhật trả phòng?" |
| **Đã hoàn thành** | `checked_out`, no-show, đã hủy/hoàn tiền | Viết đánh giá · Báo sự cố/Hỗ trợ · Đặt lại chỗ này |

Chi tiết triển khai:
- Tab dính đầu trang (sticky), có số lượng, chạy tốt trên mobile (mỗi tab cao 40px, cuộn ngang không cần thiết với 3 tab).
- Thẻ chuyến đi **action-first**: hàng nút hành động nằm ngay dưới tiêu đề, trước phần chi tiết; ảnh bìa ẩn trên mobile để nút hiện trong màn hình đầu.
- Dải 5 trục lifecycle chỉ còn ở tab **Đã hoàn thành** (bản ghi), tab đang chạy giữ tối giản.
- Nhãn giai đoạn thay cho nhãn trạng thái cũ khi chuyến đã kết thúc, tránh cảnh "Đã hoàn thành" mà chip vẫn ghi "Đã nhận phòng".

## 2. Tái sử dụng module, không xây mới

| Nhu cầu | Dùng lại |
| --- | --- |
| Xác nhận nhận phòng / giờ đến | API P1 `POST /api/bookings/[id]/checkin` và `/arrival` |
| Nhắn tin chủ nhà | thread sẵn có `GET/POST /api/stays/[slug]/contact` (module `host-inbox`), mở ngay trong thẻ |
| Dịch vụ bổ sung | `TripExtrasSection` (chỉ tab Sắp tới / Đang lưu trú) |
| Địa phương | `/stays/[slug]#neighborhood` (Stay Neighborhood Explore) + `/community` |
| Hỗ trợ / sự cố | Support Center sẵn có (tạo phiếu, SLA, phản hồi) |
| Đánh giá | `/stays/[slug]#guest-reviews` (thêm id neo vào section có sẵn) |

Không thêm module, không bảng mới cho P2.

## 3. Hai việc anh chốt từ P1

**a) Form no-show trong drawer (bỏ `window.prompt`)**
- Panel xác nhận ngay trong drawer, cùng design system (nền `#FAEDE5`, viền `#C25E28`).
- Nêu rõ 3 hậu quả trước khi xác nhận: kỳ lưu trú đóng ở trạng thái "Không nhận phòng" (không tính đã lưu trú), khách nhận email ngay + đội vận hành có bản ghi để đối soát tranh chấp, và chỉ dùng khi khách thực sự không đến.
- Trường lý do **bắt buộc** (≥ 4 ký tự, tối đa 500), báo lỗi ngay dưới ô nhập; nút "Quay lại" để hủy.
- Script kiểm thử xác nhận `window.prompt` **không** bị gọi.

**b) Notification gửi ngay: retry + không rollback giao dịch**
- Tách outbox `src/modules/notification-outbox.ts`. Transaction nghiệp vụ chỉ **ghi hàng đợi** (`status='pending'`, `dedupe_key` unique); email gửi **sau khi commit**.
- Gửi lỗi: lưu `attempts`, `last_error`, đẩy `scheduled_for` theo backoff 5 phút → 30 phút; tối đa 3 lần rồi `failed`.
- Retry chạy trong cron daily sẵn có (`/api/cron/extras-reminders`, `15 2 * * *`) — không thêm cron, không đổi hạ tầng Hobby.
- Lỗi provider không bao giờ ném ra ngoài transaction: có test khẳng định dispatch trả `failed` và row giữ `last_error`.
- Claim bằng `UPDATE ... WHERE status='pending' AND attempts < 3 RETURNING` để hai lần chạy không gửi trùng.

Độ trễ thực tế (cần báo rõ):
| Loại | Độ trễ |
| --- | --- |
| Hành động người dùng (check-in, bàn giao, trả phòng, no-show) | ~0, gửi ngay sau commit |
| Retry khi provider lỗi | lần 1 sau 5 phút, lần 2 sau 30 phút, sau đó chờ cron daily (trễ tối đa ~24h cho lần thử kế tiếp) |
| Mốc theo lịch (9 mốc) | P3, dự kiến 0–24h (trung bình ~12h) với 2 cron/ngày |

## 4. Trường hợp khách quên xác nhận trên hệ thống

- **Không chặn vận hành**: chủ nhà vẫn xác nhận bàn giao được (chuyển `checked_in`), khách xác nhận sau vẫn lên `in_house`; chủ nhà trả phòng được ngay cả khi khách chưa bấm xác nhận.
- **Khách tự xử lý**: nút "Đã nhận phòng nhưng không xác nhận được?" mở sẵn phiếu hỗ trợ điền trước nội dung và đơn liên quan.
- **Admin can thiệp**: `POST /api/bookings/[id]/checkin` với `{ side }` (admin chọn phía), mọi lần đều ghi `booking_events` (audit) + thông báo hành động cho bên còn lại.

## 5. Kiểm thử

| Gate | Kết quả |
| --- | --- |
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint src tests` | 0 error |
| `npx vitest run` | **212/212 pass** (28 file), thêm `tests/my-trips-stage.test.ts` (5) và `tests/notification-outbox.test.ts` (6) |
| `npm run build` | thành công |
| `node scripts/screenshot-p2-mytrips.cjs` | **17/17 UI check pass** |

Test mới đáng chú ý:
- Phân loại giai đoạn: không dùng ngày; no-show/hủy/hoàn tiền → Đã hoàn thành; đơn chờ phí → Sắp tới; danh sách hành động đúng từng giai đoạn (không có "Hủy" ở Đang lưu trú, không có "Đánh giá" trước khi xong).
- Outbox: chưa gửi trong transaction; dedupe; gửi thành công; lỗi → pending + `last_error` + backoff rồi cron gửi lại; không ném exception; dừng sau 3 lần.

Ảnh (trong `artifacts/`):
- `p2-mytrips-upcoming-desktop.png`, `p2-mytrips-upcoming-mobile.png`
- `p2-mytrips-arrival-form-desktop.png`
- `p2-mytrips-in-stay-desktop.png`, `p2-mytrips-message-panel-desktop.png`
- `p2-mytrips-completed-desktop.png`, `p2-mytrips-completed-mobile.png`
- `p2-host-no-show-form-desktop.png`

## 6. Ghi chú phạm vi
- Đơn **đã hủy/hoàn tiền** nằm ở tab "Đã hoàn thành" (3 tab đúng như chốt, không thêm tab thứ 4); thẻ có nhãn trạng thái hủy để không nhầm với kỳ lưu trú thật.
- Chưa làm ở P2 (đúng thứ tự anh chốt): scheduler 9 mốc (P3), Host Dashboard task-oriented (P4), Admin Operations exception-based (P5), kiểm thử toàn hành trình + báo cáo cuối (P6).
- Migration `0018` chỉ được bổ sung cột outbox (`sent_at`, `updated_at`, index pending) và **vẫn chỉ chạy local**.
- Dữ liệu demo local đã được reset về `upcoming` sạch sau khi chụp ảnh; không có dữ liệu giả nào đi vào production.
