# AUDIT — "Những điều cần biết" & nội quy chỗ ở (read-only)

Phạm vi: Stay Detail (section "Things to know"), `stays.house_rules`, Host Listing Editor + Wizard,
Checkout, My Trips, Booking 360 (admin), cơ chế snapshot nội quy theo booking.
Thời điểm audit: branch `arena/170760b8-staynearby` (base `b28bc09`). Chưa sửa file nào.

## 1. Nguồn dữ liệu hiện tại

| Hạng mục | Hiện trạng | Ghi chú |
| --- | --- | --- |
| Nơi lưu | `stays.house_rules JSONB` (migration `0005`), cùng `checkin_from`, `checkout_before`, `default_min_nights`, `cancellation_policy` | Không có bảng riêng, không có nội quy theo phòng |
| Khoá đang dùng | `quietHours`, `smokingAllowed`, `partiesAllowed`, `petsNote`, `extraGuestNote` | 5 khoá |
| Kiểu & parse | `HostHouseRules` + `parseHouseRules()` trong `src/modules/host.ts` (dòng 27–54) | `quietHours` mặc định `22:00 - 07:00`, các khoá còn lại rỗng/false |
| Thú cưng | `stays.pet_friendly` (amenity) + `houseRules.petsNote` | **Đã có nguồn dữ liệu cho "thú cưng"**, không cần tạo cột mới |
| Phòng | `stay_rooms`: `max_guests`, `beds_count`, `bedrooms`, `bathrooms`, `area_sqm`, `units_total`, `description_*` | `bedrooms/bathrooms/area_sqm` **không** sửa được từ Host Editor (chỉ đọc) |

## 2. Kết nối giữa các màn hình

| Màn hình | Có hiển thị nội quy? | Chi tiết |
| --- | --- | --- |
| Stay Detail — section 3 (Property Overview) | Một phần | Chỉ giờ nhận/trả phòng + thống kê chỗ ở. **Không** có cấu hình phòng, không có nội quy |
| Stay Detail — "Những điều cần biết" (cuối trang) | Có | 3 cột: Nội quy chỗ ở / Hủy & Thanh toán / **Cấu hình phòng** |
| Host Listing Editor (section 9 "House Rules") | Có | 5 trường: giờ yên tĩnh, hút thuốc, tiệc, ghi chú thú cưng, ghi chú khách thêm |
| Host Wizard (bước "House rules") | Có | Cùng 5 trường, dùng chung zod schema với Editor |
| Checkout (StayBookingWidget) | Một phần | Chỉ 1 dòng chính sách hủy + câu "trả tiền thuê tại check-in". **Không** hiển thị nội quy |
| My Trips | Một phần | Chỉ nhãn chính sách hủy (`Cancellation: Flexible`) trong chi tiết chuyến đi |
| Booking 360 (admin) | **Không** | Drawer chỉ có 5 trục trạng thái, tiền, giao dịch, sổ cái, audit — không có nội quy/chính sách |

## 3. Snapshot nội quy theo booking

- `bookings.cancellation_policy` là **bản sao duy nhất** được chụp lúc tạo booking (`createStayBooking` lấy
  `s.cancellation_policy` tại thời điểm đặt — `src/modules/bookings.ts:635`).
- **Không có** snapshot cho `house_rules`, `checkin_from`, `checkout_before`, `default_min_nights`, `pet_friendly`.
- Hệ quả: chủ nhà sửa nội quy sau khi khách đặt → khách nhìn lại chuyến đi thấy nội quy mới, không có
  bằng chứng nội quy tại thời điểm họ đồng ý. Admin cũng không xem được khách đã đồng ý gì.
- → **Cần bổ sung snapshot** (cột JSONB trên `bookings`, additive), ghi đúng 1 lần khi tạo booking.

## 4. Trùng lặp & thiếu nhất quán phát hiện được

1. **Giờ nhận/trả phòng** xuất hiện 2 lần trên cùng trang: Section 3 (overview) và cột "Nội quy chỗ ở".
2. **Cấu hình phòng** nằm ở cột thứ 3 của "Những điều cần biết" (cuối trang) — không thuộc nhóm chính sách,
   trong khi khu thông tin chỗ ở phía trên chỉ có thống kê tổng.
3. **Icon không đồng nhất**: 3 dòng đầu có icon (`Clock`/`Shield`) 16px, các dòng còn lại (hút thuốc,
   tiệc, giờ yên tĩnh, ghi chú thú cưng) không có icon; màu icon `#17221E` (đậm hơn chữ).
4. **Không có modal**: nội quy bổ sung / ghi chú dài sẽ làm vỡ bố cục cột.
5. Nội dung "Hủy & Thanh toán" trộn 3 ý (nhãn chính sách, mô tả, điều kiện thanh toán) nhưng không phân cấp.

## 5. Trường còn thiếu so với yêu cầu

| Nhóm | Trường yêu cầu | Hiện có? | Ghi chú |
| --- | --- | --- | --- |
| Nội quy | Thú cưng | ✅ (pet_friendly + petsNote) | Chỉ cần hiển thị đúng, không thêm cột |
| Nội quy | Khách đến thăm (ban ngày) | ❌ | Cần khoá mới, tri-state (chưa đặt/cho phép/không) |
| Nội quy | Khách ở qua đêm | ❌ | Cần khoá mới, tri-state |
| Nội quy | Nội quy bổ sung | ❌ | Text dài → cần modal |
| Điều kiện thuê | Điện nước | ❌ | Cần "đã bao gồm?" + ghi chú đơn giá |
| Điều kiện thuê | Tiền cọc | ❌ | Số tiền VND + ghi chú |
| Điều kiện thuê | Vệ sinh định kỳ | ❌ | Text (vd "Hàng tuần") |
| Điều kiện thuê | Thời gian thuê tối thiểu | ✅ (`default_min_nights`) | Dùng lại |
| Điều kiện thuê | Ghi chú khách thêm | ✅ (`extraGuestNote`) | Chuyển sang nhóm điều kiện thuê |

## 6. Kết luận audit & hướng sửa (không tạo module mới)

1. Giữ nguyên `stays.house_rules JSONB` — **không migration cho nội quy**; chỉ thêm khoá mới, parse
   tri-state để không bịa giá trị mặc định.
2. Tách phần thuần (type + parse + build nhóm hiển thị + mô tả chính sách hủy) về `src/lib/stay-policy.ts`
   để server (catalog/bookings/admin) và client (detail/checkout/my trips/360) dùng chung một nguồn.
3. Một component hiển thị dùng chung `src/components/StayPolicyGroups.tsx` (3 nhóm + modal), tái sử dụng
   đúng kiểu modal đã có ở `StayAmenitiesSection` — không tạo design mới.
4. Chuyển danh sách phòng từ cột 3 lên Section 3 (thông tin chỗ ở), bỏ hẳn cột "Cấu hình phòng" ở cuối trang.
5. Thêm `bookings.policy_snapshot JSONB` (migration additive `0022`) ghi lúc tạo booking; hiển thị ở
   My Trips và Booking 360, xem trước ở Checkout.
6. Bổ sung trường vào Host Editor + Host Wizard + zod schema (dùng chung), không thêm form riêng.

Chi tiết thay đổi & bằng chứng: `REPORT_P7_stay_policy_sections.md`.
