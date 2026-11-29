# P7 — Những điều cần biết (Stay Detail policy sections)

**Branch**: `arena/170760b8-staynearby` · base `b28bc09` (P6 đã merge `main`)
**Phạm vi**: chỉ chỉnh section "Những điều cần biết" ở Stay Detail + các nơi đọc/ghi cùng dữ liệu nội quy (Host Editor, Host Wizard, Checkout, My Trips, Booking 360).
**Trạng thái**: code xong, gate xanh, chờ duyệt. **Chưa deploy, chưa apply migration production.**

---

## 1. Kết quả so với 9 yêu cầu

| # | Yêu cầu | Kết quả |
|---|---|---|
| 1 | Giữ nguyên vị trí/phong cách section cuối trang, không tạo section trùng | Section 10 giữ nguyên chỗ và kiểu "open section" (không card, không nền). Nội dung bên trong thay bằng component dùng chung. |
| 2 | Tách 3 nhóm | **Nội quy chỗ ở** · **Điều kiện thuê dài ngày** · **Chính sách hủy & Thanh toán** (đúng 3 cột desktop, xếp dọc mobile). |
| 3 | Chuyển "Cấu hình phòng" lên trên | Danh sách phòng nằm ở **Section 3 Property Overview** (icon giường, mỗi phòng 1 dòng: tên · khách · giường · m²). Không còn là cột 3 của section cuối. |
| 4 | Bổ sung trường thiếu | Thêm 8 khoá JSONB: `visitorsAllowed`, `overnightGuestsAllowed`, `utilitiesIncluded`, `utilitiesNote`, `securityDepositVnd`, `depositNote`, `cleaningSchedule`, `additionalRules`. Thú cưng dùng `stays.pet_friendly` (đã có sẵn, không tạo cột mới). |
| 5 | Tóm tắt + modal khi dài | Cột hiển thị tối đa 8 dòng (text dài cắt 2 dòng) + nút **Xem đầy đủ / Show all details** mở `role="dialog"` (đóng bằng ✕, click nền, `Escape`). Chỉ hiện nút khi thật sự có nội dung bị cắt. |
| 6 | Audit trước khi sửa | Đã có `AUDIT_stay_policies.md`: nguồn dữ liệu, mức nối 6 màn hình, snapshot booking, 5 điểm trùng lặp, 7 trường thiếu. |
| 7 | Không fake data, không module mới | Không có giá trị mặc định nào được render: bỏ fallback `'22:00 - 07:00'` của `parseHouseRules`; trường trống thì không có dòng. Tận dụng `stays.house_rules`, `stays.pet_friendly`, `listing-form-schema`, `BosPrimitives.SideDrawer`, `listing-form` primitives. Chỉ thêm 1 **lib thuần** (`src/lib/stay-policy.ts`) và 1 **component** (`StayPolicyGroups.tsx`) — không tạo module nghiệp vụ mới. |
| 8 | Icon từng dòng, không emoji | lucide outline 18×18px, `stroke-width: 1.5` (đo bằng computed style trong E2E), màu `#53635D`, không nền. Riêng nhóm hủy & thanh toán **không icon** — chỉ chữ. |
| 9 | Tham khảo phong cách Airbnb | 3 cột thoáng, tiêu đề 16px semibold, dòng 15px/leading-6, phụ chú 14px `#53635D`, không viền/không card; mobile xếp dọc, không tràn ngang. |

---

## 2. Một nguồn sự thật cho vocab nội quy

`src/lib/stay-policy.ts` (pure, dùng được cả server & client):

- `parseHouseRules` / `serializeHouseRules` — 14 khoá, tri-state `boolean | null` (`null` = chủ nhà chưa đặt ⇒ không render), bỏ khoá rỗng khi lưu.
- `buildPolicyGroups(policy, locale)` — sinh 3 nhóm: `rules`, `conditions`, `payment`. Chỉ thêm dòng khi dữ liệu thật có.
- `describeCancellationPolicy` + `formatCancellationPolicyLabel` — copy hủy duy nhất (trước đây mỗi màn hình tự viết một bản).
- `buildPolicySnapshot` / `parsePolicySnapshot` — ảnh chụp nội quy theo booking.
- `policyGroupHeadings(locale)` — tiêu đề 3 nhóm, dùng chung cho detail/checkout/my trips/360.

Nhờ vậy: Stay Detail, Checkout, My Trips, Booking 360 và form host không thể lệch nhau về từ ngữ.

## 3. Snapshot nội quy theo booking

- Migration **`0022_booking_policy_snapshot.sql`**: `bookings.policy_snapshot JSONB` (nullable, additive, không backfill).
- `createStayBooking` ghi snapshot ngay trong transaction tạo booking: house rules, `pet_friendly`, giờ nhận/trả phòng, min nights, mức hủy, **và split tiền thật của booking** (`fee_online_vnd`, `pay_at_checkin_vnd`) + `capturedAt`.
- `getMemberDashboard` trả `policySnapshot` → My Trips có nút **"Nội quy đã đồng ý / Agreed house rules"** mở modal đúng bản đã chốt.
- `getBookingDetail360` trả `policy: { source: 'snapshot' | 'live', snapshot }` → drawer có khối **"Guest-agreed conditions"** kèm nhãn "(frozen at booking)" hoặc "(live listing — booking predates snapshots)".
- Booking tạo trước P7 không có snapshot → fallback đọc nội quy hiện tại của stay, minh bạch bằng nhãn `live`.

Hệ quả kiểm chứng: sửa nội quy sau khi khách đặt **không** làm thay đổi thứ khách đã đồng ý (có test).

## 4. Các màn hình đã nối

| Màn hình | Trước P7 | Sau P7 |
|---|---|---|
| Stay Detail | 6 dòng, 3 icon, cột 3 sai nhóm, không modal | 3 nhóm chuẩn, icon từng dòng, modal, phòng chuyển lên Section 3 |
| Checkout (`StayBookingWidget`) | 1 câu chính sách hủy | + câu "bạn đồng ý với nội quy", 3 dòng nội quy thật, nút mở modal 3 nhóm (số tiền lấy từ quote hiện tại — chính là số sẽ được chụp vào snapshot) |
| My Trips | chỉ nhãn policy | + nút mở snapshot đã chốt |
| Booking 360 | không hiển thị gì | khối "Guest-agreed conditions" + nguồn snapshot/live + thời điểm chụp |
| Host Editor (section 9) | 5 trường | + khách đến thăm, khách qua đêm, nội quy bổ sung, điện & nước, ghi chú điện nước, tiền cọc, ghi chú cọc, vệ sinh định kỳ |
| Host Wizard (step 8) | 5 trường | cùng bộ trường, cùng zod schema (`houseRulesSchema`) nên 2 form không lệch |

## 5. Bỏ dữ liệu giả & bỏ trùng lặp

- `parseHouseRules` **không còn** trả `'22:00 - 07:00'` khi host chưa nhập (đây là nguồn của "nội quy ma" trước đây).
- Giờ nhận/trả phòng chỉ còn **một** nơi hiển thị (nhóm Nội quy chỗ ở). Section 3 đổi sang mô tả cơ chế xác nhận đặt phòng, không lặp giờ.
- `policyDescription` (bản copy hủy viết tay) đã xoá khỏi `StayGuestReviewsSection`; thay bằng `describeCancellationPolicy`.
- "Cấu hình phòng" không còn xuất hiện 2 lần.

## 6. Gate

| Gate | Kết quả |
|---|---|
| `npx tsc --noEmit` | 0 lỗi |
| `npx eslint .` | **0 error**, 29 warning (giảm 1 so với P6: bỏ import thừa) |
| `npx vitest run` | **38 file / 332 test PASS** (P6: 37/326; thêm `tests/p7-stay-policy.test.ts` 6 test) |
| `npm run build` | PASS |
| `npm run db:reset` | 23 migration (0001…0022) + seed OK |
| UI E2E `scripts/screenshot-p7-policy.cjs` | **41/41 PASS**, 8 ảnh `artifacts/p7-01..08-*.png` + `artifacts/p7-policy-report.json` |

Test P7 khoá các bất biến:
1. Không có default giả (parse rỗng = rỗng; legacy 5 khoá vẫn parse được).
2. Tri-state giữ `null`, khoá rỗng không bị lưu.
3. Nhóm render đúng dòng có dữ liệu; copy hủy dùng chung; số tiền trong nhóm thanh toán là số thật của quote.
4. Snapshot round-trip; `{}` ⇒ `null`.
5. Zod chặn `securityDepositVnd < 0`.
6. **Freeze**: đặt phòng → sửa nội quy → dashboard + 360 vẫn trả bản cũ; `online + atCheckin = guestTotal`.

## 7. Migration & triển khai

```sql
-- 0022_booking_policy_snapshot.sql (additive, nullable)
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS policy_snapshot JSONB;
```

- Không cần backfill: booking cũ đọc nội quy live và được gắn nhãn `live` trên 360.
- Thứ tự rollback nếu phải lùi: `0022` (drop column) là bước đầu tiên, sau đó mới tới 0021 → 0020 → 0019 → 0018.
- `stays.house_rules` chỉ thêm **khoá** trong JSONB, không đổi schema ⇒ host cũ không bị ảnh hưởng.
- **Cần anh đồng ý trước khi apply 0022 lên production và trước khi deploy.**

## 8. Việc còn lại / đề xuất

1. **Duyệt phase**: nếu anh cần chỉnh câu chữ (VI/EN) hay thứ tự dòng, sửa tập trung ở `src/lib/stay-policy.ts` là đủ.
2. **Ảnh hưởng UX host**: 8 trường mới nằm trong Editor/Wizard nhưng chưa có hướng dẫn "vì sao nên điền" — có thể thêm microcopy ở phase sau (không tự thêm).
3. **Thông báo cho khách khi host sửa nội quy**: hiện chưa gửi (chưa có yêu cầu, tránh thêm hạ tầng thông báo mới).
4. **Prep production**: apply `0022` + deploy (chờ duyệt).

## 9. Ảnh minh chứng

`artifacts/` (local, gitignored):

| File | Nội dung |
|---|---|
| `p7-01-policy-groups-desktop-en.png` | 3 nhóm desktop (EN), icon 18px |
| `p7-02-policy-modal-desktop-en.png` | Modal "House rules" với nội quy bổ sung đầy đủ |
| `p7-03-policy-groups-mobile-en.png` | Mobile 390px, xếp dọc, không tràn |
| `p7-04-policy-groups-desktop-vi.png` | Bản tiếng Việt |
| `p7-05-policy-sparse-desktop-en.png` | Stay thiếu dữ liệu: không bịa dòng nào |
| `p7-06-checkout-policy-dialog.png` | Checkout: tóm tắt + modal 3 nhóm |
| `p7-07-mytrips-policy-snapshot.png` | My Trips: snapshot đã chốt |
| `p7-08-booking360-agreed-policy.png` | Booking 360: điều kiện khách đã đồng ý |
