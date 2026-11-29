# AUDIT — House Rules, Living Costs & Security Deposit (trước khi code)

**Branch**: `arena/170760b8-staynearby` (base `b28bc09`, đã có commit P7 `633d623` — **chưa merge, chưa deploy, migration 0022 chưa apply production**)
**Tính chất lượt này**: chỉ đọc mã nguồn + schema, **chưa sửa một dòng code nào**.
**Mục đích**: anh duyệt phương án trước khi em triển khai (theo đúng yêu cầu §9).

---

## 0. Kết luận ngắn (để anh quyết nhanh)

1. **Nền tảng đã có sẵn 70% hạ tầng đúng**: nội quy (`stays.house_rules`), phí dịch vụ 12% chỉ trên tiền thuê, thanh toán 2 chặng (online + trả chủ nhà), dịch vụ tùy chọn (`stay_services`), snapshot nội quy theo booking (P7 vừa làm), Messaging có gửi ảnh, Support Ticket có đính kèm.
2. **Thiếu hẳn một lớp dữ liệu**: khai báo **chi phí lưu trú có cấu trúc** (10 khoản × 5 chế độ × tiền/đơn vị/cách tính/thời điểm trả) và **chính sách đặt cọc có cấu trúc**. Hiện chỉ có 4 khoá text trong `house_rules` do P7 thêm tạm (`utilitiesIncluded`, `utilitiesNote`, `securityDepositVnd`, `depositNote`, `cleaningSchedule`) — **không đủ** cho yêu cầu mới.
3. **Đề xuất**: thêm **một cột JSONB** `stays.living_costs` (khai báo chi phí + cọc, có version) và mở rộng snapshot đã có; **không đổi pricing engine, không đổi payment engine, không thêm module nghiệp vụ**, giữ nguyên 12% trên tiền thuê.
4. **Chi phí sinh hoạt và tiền cọc do chủ nhà thu trực tiếp** ⇒ không vào GMV, không vào hóa đơn nền tảng, không chịu 12%, không đi qua cổng thanh toán. Đây là cách duy nhất giữ đúng yêu cầu §8 mà không phá money invariants đã test ở P6.
5. Cần anh chốt **6 quyết định** ở §10 trước khi em viết code.

---

## 1. Những gì đã có (audit hiện trạng)

### 1.1 Schema dữ liệu

| Vùng | Hiện trạng | Đánh giá |
|---|---|---|
| `stays` | `checkin_from`, `checkout_before`, `default_min_nights`, `cancellation_policy`, `is_instant_book`, `pet_friendly`, `kitchen_type`, `laundry_type`, `wifi_*`, `amenities JSONB`, `house_rules JSONB` (`0001_initial.sql:58-105`, `0005_host_and_admin_console_v2.sql:6-9`) | Có chỗ cho nội quy; **không có chỗ nào cho chi phí có cấu trúc** |
| `house_rules` default | DB đang default `{"quietHours":"22:00 - 07:00",...}` (`0005:6`) | ⚠️ **Default giả ở tầng DB**: stay mới tạo sẽ tự có giờ yên tĩnh 22:00 dù chủ nhà chưa nhập. P7 chỉ bỏ fallback ở code, default DB vẫn còn |
| `stay_rooms` | `max_guests`, `beds_count`, `bedrooms`, `bathrooms`, `area_sqm`, `units_total` (`0001:113+`) | Đủ dữ liệu để tính "khách ở thêm" nếu cần |
| `stay_packages` | `wholesale_7/14/21/30_vnd`, `extra_night_vnd`, `compare_30_vnd` | Chỉ có giá thuê; **không có phí nào khác** |
| `stay_services` + `service_catalog` (`0017_stay_extras.sql`) | 9 dịch vụ tùy chọn (xe máy, sân bay, màn hình, dọn phòng, giặt là…), `price_vnd`, `price_unit` (`day/week/month/trip/visit/quote`), `is_included`, `deposit_vnd`, `conditions_*`, `lead_time_hours` | **Đây là kênh "dịch vụ tùy chọn"** — tái dùng, không tạo thêm |
| `bookings` | `cancellation_policy`, `fee_online_vnd`, `pay_at_checkin_vnd`, `guest_total_vnd`, `policy_snapshot JSONB` (P7, `0022`), `extras_selection JSONB` | Có snapshot nội quy; **chưa có snapshot chi phí/cọc** |
| `stay_extension_requests` (`0020`) | `rent_vnd`, `fee_vnd`, `nightly_rate_vnd`, `guest_confirmed_at`… | **Không có snapshot điều kiện/chi phí khi gia hạn** |
| `payment_transactions` | `purpose ∈ (booking_fee, membership_pass, stay_extension_fee)` | ✅ Không có purpose "deposit" ⇒ cọc **không bao giờ** đi qua nền tảng |
| `invoices` | `guest_service_fee`, `host_statement`, `refund_credit_note`, `extension_fee` | Không có loại nào cho chi phí sinh hoạt (đúng: chủ nhà thu) |
| `messages` | `image_url` (`0005:101`) ⇒ gửi ảnh hiện trạng được | ✅ Dùng làm bằng chứng |
| `support_tickets` | `booking_id`, `stay_id`, `attachments JSONB`, `support_ticket_messages.attachments` (`0006:322+`, `0007:63`) | ✅ Dùng làm bằng chứng/khiếu nại |
| `bookings` check-in | `arrival_note`, `guest_checkin_confirmed_at`, `host_checkin_confirmed_at`, `checkout_confirmed_at` (`0018:28-32`) | ✅ Mốc thời gian hiện trạng, **không cần** cột ảnh mới |

### 1.2 Pricing engine — `src/lib/pricing.ts`

- `calculateStayQuote` (dòng 91–231): `baseBookingFeeVnd = round(wholesaleTotalVnd × feeRate)`, `feeRate` mặc định **0.12**, VAT 5% trừ vào phí, reward 4% trên tổng.
- **Chỉ tiền thuê đi vào phí nền tảng.** Không có chỗ nào cộng phí dọn dẹp/điện nước/cọc.
- `feeOnlineVnd = serviceFee − rewardUsed`; `payAtCheckinVnd = rent − promoHost`; `guestTotalVnd = feeOnline + payAtCheckin`.
- `calculateCancellationOutcome` (241+) tính hoàn theo mức hủy.

### 1.3 Payment engine — `src/modules/payments.ts` + `src/lib/payment-types.ts`

- 3 purpose cố định; mọi giao dịch gắn `booking_id` / `extension_request_id`.
- `finalizeTransactionPaid` ghi nhận, ledger 3 dòng: `gmv`, `platform_revenue`, `host_payable` (`src/modules/bookings.ts:143-175`).
- Không có luồng "thu hộ" ⇒ **không thể** thu cọc/điện nước qua nền tảng mà không phá mô hình.

### 1.4 Stay Extras — `src/modules/stay-extras.ts`

- Header ghi rõ: khách trả trực tiếp cho provider, nền tảng **không thu tiền, không hoa hồng**.
- Có `deposit_vnd` riêng cho từng dịch vụ ⇒ **đã có khái niệm cọc dịch vụ**, khác cọc tài sản.

### 1.5 Host Listing Editor / Wizard

- Editor: 12 section, nội quy ở **`9. House Rules`** (`HostListingEditorClient.tsx:72`), chính sách đặt/hủy ở **`10. Booking & Policies`** (`:73`).
- P7 đã thêm vào section 9: khách đến thăm, khách qua đêm, nội quy bổ sung, điện & nước (+note), cọc (+note), vệ sinh định kỳ.
- Zod dùng chung `houseRulesSchema` (`src/lib/listing-form-schema.ts:32-46`), Wizard dùng cùng schema (`listing-wizard-steps.ts`).
- Live listing: `cancellationPolicy/defaultMinNights/giá` là **protected** (phải duyệt lại), `house_rules` **không** protected ⇒ sửa là áp ngay (`listing-revisions.ts:27-38`).

### 1.6 Các màn hình khách / chủ / admin

| Màn hình | Đang hiển thị gì về chi phí |
|---|---|
| Stay Detail | `Chi phí kỳ lưu trú` = tiền thuê + phí dịch vụ; tách "Trả online hôm nay" / "Trả chủ nhà khi nhận phòng" (`StayBookingWidget.tsx:817-877`). **Không có** chi phí sinh hoạt, không có cọc |
| Stay Detail — section cuối | 3 nhóm P7 (Nội quy / Điều kiện thuê / Hủy & Thanh toán) |
| Checkout | Tóm tắt được 2 chặng tiền; phần cọc **chỉ có 1 câu**: "phí này không phải tiền đặt cọc" |
| My Trips | Snapshot nội quy (P7); không có chi phí/cọc |
| Host Reservation Drawer | Có `feeOnlineVnd`, `payAtCheckinVnd`, `cancellationPolicy` (`host-console.ts:864`), có `ReservationExtrasPanel`; **không có** điều kiện/chi phí đã thỏa thuận |
| Admin Booking 360 | Có khối "Guest-agreed conditions" (P7); chưa có bảng chi phí/cọc |
| Gia hạn (My Trips + host) | `StayExtensionView` chỉ có tiền thuê + phí 12% + tổng; **không công bố lại điều kiện/chi phí** |

---

## 2. Những gì còn thiếu (đối chiếu 9 yêu cầu)

### 2.1 §1 — Khai báo 10 khoản chi phí

| Khoản | Hiện trạng | Thiếu |
|---|---|---|
| Tiền điện | chỉ text `utilitiesNote` (P7, tạm) | khoản riêng + chế độ + đơn vị + giá + thời điểm trả |
| Tiền nước | gộp chung "điện & nước" | tách riêng |
| Internet | ❌ không có (chỉ `wifi_*` tốc độ) | khoản riêng (thường "đã bao gồm"/"miễn phí") |
| Vệ sinh định kỳ | `cleaningSchedule` text tự do | khoản phí có chế độ + chu kỳ + giá |
| Vệ sinh khi trả phòng | ❌ không có | khoản phí một lần, bắt buộc công bố trước |
| Phí gửi xe | ❌ không có | khoản phí (+ đơn vị tháng/xe) |
| Phụ phí thú cưng | chỉ `petsNote` + `pet_friendly` | khoản phí (theo con / theo kỳ) |
| Phụ phí khách ở thêm | chỉ `extraGuestNote` (và `max_guests` chặn cứng) | khoản phí theo người/đêm + ngưỡng "số khách đã gồm" |
| Tiền đặt cọc tài sản | `securityDepositVnd` + `depositNote` (P7, tạm) | đủ 5 trường bắt buộc: số tiền, thời điểm thu, phương thức, điều kiện khấu trừ, hạn hoàn |
| Khoản phí khác | ❌ không có | danh sách khoản tự đặt tên (có kiểm soát) |

**5 chế độ** (đã bao gồm / miễn phí / theo sử dụng / cố định / không áp dụng): ❌ chưa có mô hình nào. Hiện chỉ có 1 boolean `utilitiesIncluded` — **không phân biệt được "miễn phí" với "đã bao gồm" với "chưa khai báo"**.

**Ràng buộc bắt buộc khi thu phí** (số tiền, đơn vị, cách tính, thời điểm trả): ❌ chưa có validate nào.
**Cấm "liên hệ để biết giá"**: ❌ chưa có; `utilitiesNote`/`depositNote` là free-text 300 ký tự nên host gõ gì cũng được.

### 2.2 §2 — Hiển thị cho khách

Thiếu 8/8 nhóm thông tin yêu cầu: chi phí bắt buộc phát sinh, khoản theo sử dụng, cọc hoàn lại, dịch vụ tùy chọn (đang nằm rải ở section khác), và **tổng chi phí trọn kỳ** (hiện `Total stay cost` chỉ gồm tiền thuê + phí nền tảng).

### 2.3 §3 — Section "Những điều cần biết"

P7 đã làm đúng 3 nhóm + icon + modal. **Nhưng** 3 nhóm đang đọc chi phí từ `house_rules` (`utilitiesIncluded`, `securityDepositVnd`, `cleaningSchedule`) ⇒ khi có `living_costs` phải **chuyển nguồn**, tránh 2 nguồn sự thật. Nội quy (giờ giấc, hút thuốc, thú cưng, tiệc, khách thăm, khách qua đêm, giờ yên tĩnh, nội quy bổ sung) đã đủ.

### 2.4 §4 — Trách nhiệm bảo quản tài sản

❌ Chưa có ở bất kỳ đâu (không có trong `stay-policy.ts`, không có trong checkout, không có trong email/notification). Hạ tầng để "ghi nhận hiện trạng": **đã có** (`messages.image_url`, ticket attachments, 4 mốc check-in/out).

### 2.5 §5 — Chính sách đặt cọc

Chỉ có `securityDepositVnd` + `depositNote`. Thiếu: thời điểm thu, phương thức, điều kiện khấu trừ (có cấu trúc), thời hạn hoàn (số ngày). Cũng chưa nêu rõ ở UI "VietNomad không giữ cọc".

### 2.6 §6 — No Hidden Fees

Không có cơ chế nào: không kiểm tra "phí bắt buộc chưa công bố", không có chỗ để chủ nhà thêm phí sau khi khách đã đặt (điểm cộng: **hiện tại cũng không thể** thêm phí vào booking — nhưng cũng không có gì bảo vệ khách ngoài quy trình), không có cảnh báo cho host/admin.

### 2.7 §7 — Đồng bộ hành trình

| Điểm | Trạng thái |
|---|---|
| Editor khai báo | một phần (§2.1) |
| Stay Detail hiểu trước khi đặt | một phần |
| Checkout xem & đồng ý | thiếu |
| My Trips tra cứu | thiếu (chỉ có nội quy) |
| Host Drawer tra cứu | thiếu |
| Admin 360 làm căn cứ | một phần (nội quy) |
| Snapshot tại thời điểm xác nhận | có `policy_snapshot` cho nội quy; **thiếu chi phí/cọc** |
| Sửa sau đó không áp dụng booking cũ | ✅ đã đúng (P7 + test) |
| Gia hạn phải công bố & khách đồng ý lại | ❌ thiếu hoàn toàn |

### 2.8 §8 — Nguyên tắc kỹ thuật

| Nguyên tắc | Hiện trạng |
|---|---|
| Không tự gán default khi chưa khai báo | P7 đã bỏ fallback ở code; ⚠️ **còn default giả ở cột DB** (`house_rules`) |
| Phân biệt "chưa khai báo" vs "phí = 0" | `RuleFlag` tri-state có; **chi phí chưa có** (số 0 hiện không phân biệt được với chưa nhập) |
| Không tính trùng | ⚠️ rủi ro thật: `service_catalog` có `room_cleaning` (dọn định kỳ) và `laundry` — trùng với "vệ sinh định kỳ" nếu host khai cả 2 chỗ |
| 12% chỉ trên tiền thuê | ✅ đúng và có test (`p6-money-integrity`) |
| Đồng nhất tiền tệ / VI-EN / responsive | ✅ đã có `formatVndExact`, `pluralizeByLocale`, `usePreferences` |

---

## 3. Phương án bổ sung

### 3.1 Nguyên tắc

1. **Một cột JSONB mới** `stays.living_costs` = nguồn duy nhất cho chi phí lưu trú + cọc. Không tạo module mới, không bảng mới.
2. **Không đổi `pricing.ts`**: chi phí sinh hoạt & cọc **không** đi vào `calculateStayQuote`, không vào `feeOnlineVnd`/`payAtCheckinVnd`/`guestTotalVnd`, không vào ledger/GMV/hóa đơn.
3. **Một lib thuần** mở rộng `src/lib/stay-policy.ts` (đã là nơi chứa vocab nội quy) — thêm phần living costs + tính tổng hiển thị. Không tạo file module nghiệp vụ song song.
4. **Chuyển 4 khoá tạm của P7** (`utilitiesIncluded`, `utilitiesNote`, `securityDepositVnd`, `depositNote`, `cleaningSchedule`) khỏi `house_rules` sang `living_costs` để không có 2 nguồn. Vì P7 chưa merge/deploy ⇒ **không cần migrate dữ liệu**, chỉ sửa seed demo.

### 3.2 Shape dữ liệu đề xuất — `stays.living_costs JSONB NOT NULL DEFAULT '{}'`

```jsonc
{
  "version": 1,
  "items": {
    "electricity":     { "mode": "usage",   "unit": "kwh", "rateVnd": 4200, "calcNoteEn": "...", "calcNoteVi": "...", "payWhen": "monthly" },
    "water":           { "mode": "included" },
    "internet":        { "mode": "free" },
    "cleaningPeriodic":{ "mode": "fixed",   "amountVnd": 300000, "unit": "per_month", "payWhen": "monthly" },
    "cleaningCheckout":{ "mode": "fixed",   "amountVnd": 200000, "unit": "per_stay",  "payWhen": "at_checkout" },
    "parking":         { "mode": "fixed",   "amountVnd": 150000, "unit": "per_month", "payWhen": "monthly" },
    "pets":            { "mode": "fixed",   "amountVnd": 500000, "unit": "per_pet_stay", "payWhen": "at_checkin" },
    "extraGuest":      { "mode": "fixed",   "amountVnd": 200000, "unit": "per_person_night", "payWhen": "at_checkin", "includedGuests": 2 },
    "other": [
      { "labelEn": "Rooftop BBQ cleaning", "labelVi": "Dọn sân thượng BBQ",
        "mode": "fixed", "amountVnd": 100000, "unit": "per_stay", "payWhen": "at_checkout" }
    ]
  },
  "deposit": {
    "required": true,
    "amountVnd": 3000000,
    "payWhen": "at_checkin",              // at_booking(không dùng) | at_checkin | monthly
    "method": "cash"                       // cash | bank_transfer | momo | other
    "deductionNoteEn": "Damage beyond normal wear, missing items.",
    "deductionNoteVi": "Hư hỏng ngoài hao mòn, mất đồ.",
    "refundWithinDays": 3
  }
}
```

**5 chế độ** (`mode`): `included` · `free` · `usage` · `fixed` · `not_applicable`.

**Đơn vị** (`unit`): `per_stay` · `per_night` · `per_month` · `per_person_night` · `per_pet_stay` · `per_vehicle_month` · `kwh` · `m3` · `per_visit`.

**Thời điểm trả** (`payWhen`): `at_checkin` · `monthly` · `at_checkout`.

### 3.3 Validation (zod, dùng chung Editor + Wizard)

- `mode = fixed` ⇒ **bắt buộc** `amountVnd > 0`, `unit`, `payWhen`.
- `mode = usage` ⇒ **bắt buộc** `unit ∈ (kwh, m3, per_visit)` **và** (`rateVnd > 0` hoặc `calcNote*` mô tả cách tính cụ thể); bắt buộc `payWhen`.
- `mode ∈ (included, free, not_applicable)` ⇒ **cấm** `amountVnd`/`rateVnd` (tránh "vừa miễn phí vừa thu tiền").
- `deposit.required = true` ⇒ bắt buộc đủ 5 trường: `amountVnd`, `payWhen`, `method`, `deductionNote`, `refundWithinDays`.
- **Chặn câu chung chung**: blacklist (VI+EN) áp cho mọi ghi chú chi phí: `liên hệ`, `contact us`, `hỏi giá`, `thoả thuận`, `tùy thời điểm`, `ask host`, `by agreement`, `TBD`… ⇒ lỗi zod có message rõ: "Khoản phí bắt buộc phải có số tiền hoặc cách tính cụ thể".
- **Không chặn** khi `mode = not_applicable` hoặc mục chưa khai báo (null) — đây chính là phân biệt "chưa khai báo" vs "0 đồng".

### 3.4 Tính tổng để hiển thị (thuần, có test)

`computeLivingCostSummary(items, { nights, guests })` trả:

```
{
  includedKeys: [...],      // đã bao gồm trong giá thuê
  freeKeys: [...],          // miễn phí
  mandatoryFixedVnd,        // Σ khoản fixed quy đổi được:
                            //   per_stay × 1
                            //   per_night × nights
                            //   per_person_night × max(0, guests − includedGuests) × nights
                            //   per_month × ceil(nights/30)?? → KHÔNG quy đổi, xem dưới
  monthlyItems: [...],      // per_month: hiển thị đơn giá + "mỗi tháng", KHÔNG cộng vào tổng (không đoán số tháng)
  usageItems: [...],        // theo sử dụng: hiện đơn giá + cách tính, KHÔNG cộng
  deposit: {...} | null,    // luôn tách riêng, gắn nhãn "hoàn lại"
  estimateTotalVnd          // = booking total + mandatoryFixedVnd
}
```

Nguyên tắc: **chỉ cộng những gì tính được chắc chắn**; khoản theo tháng và theo sử dụng hiển thị riêng, không nhét vào tổng (đúng ý "chi phí chưa xác định phải hiển thị riêng"). Cọc **không bao giờ** vào tổng.

### 3.5 Chống trùng phí

- Khoá `cleaningPeriodic` trong `living_costs` và dịch vụ `room_cleaning` trong `stay_services` là **hai nghiệp vụ khác nhau** (bắt buộc theo nhà vs khách đặt thêm). Quy tắc UI: nếu host đã khai `cleaningPeriodic.mode ≠ not_applicable`, Host Extras panel hiện cảnh báo "Bạn đã công bố phí dọn định kỳ — dịch vụ dọn thêm chỉ nên là yêu cầu phát sinh", và **guest UI chỉ hiển thị một lần** (nhóm chi phí) + link tới dịch vụ tùy chọn, không cộng trùng.
- `extraGuest` chỉ tính khi host đặt `includedGuests < max_guests` của phòng; nếu chưa đặt ⇒ không có phụ phí, không hiển thị (không bịa).
- Nếu cùng một khoản xuất hiện ở cả `utilitiesNote` và `living_costs` ⇒ bỏ hẳn `utilitiesNote` (chuyển nguồn như §3.1.4).

---

## 4. Thay đổi schema đề xuất

| Migration | Nội dung | Tính chất |
|---|---|---|
| `0023_stay_living_costs.sql` | `ALTER TABLE stays ADD COLUMN living_costs JSONB NOT NULL DEFAULT '{}'::jsonb;` + `COMMENT` | Additive, không backfill |
| `0023` (tiếp) | `ALTER TABLE stays ALTER COLUMN house_rules SET DEFAULT '{}'::jsonb;` (bỏ default giả 22:00) | Chỉ ảnh hưởng stay tạo mới; **không** sửa dữ liệu cũ |
| `0024_extension_policy_snapshot.sql` | `ALTER TABLE stay_extension_requests ADD COLUMN policy_snapshot JSONB;` | Additive, nullable |
| (đã có, chưa apply) `0022` | `bookings.policy_snapshot` — P7 đã tạo; sẽ **mở rộng shape** để chứa `livingCosts` + `deposit` trong cùng JSONB (không thêm cột) | Vì 0022 chưa lên production, shape còn tự do; `parsePolicySnapshot` sẽ tolerant với bản cũ |

Không đổi: `payment_transactions`, `invoices`, `ledger_entries`, `stay_packages`, `stay_services`, `bookings` (các cột tiền).

---

## 5. Ảnh hưởng tới pricing / booking / payment / extension

### 5.1 Pricing (12%)
- **Không sửa `src/lib/pricing.ts`.** `baseBookingFeeVnd = round(rent × 12%)` giữ nguyên.
- Chi phí sinh hoạt, cọc, dịch vụ tùy chọn **không** vào `wholesaleTotalVnd` ⇒ không bị 12%.
- Test hiện có `tests/p6-money-integrity.test.ts` (bất biến `guest_total = fee_online + pay_at_checkin`) **không bị ảnh hưởng**.

### 5.2 Booking
- `createStayBooking` chỉ **thêm** phần ghi `policy_snapshot` (đã có từ P7) + nhét `livingCosts`/`deposit` vào snapshot đó.
- Không thêm cột tiền, không thêm dòng ledger, không đổi status flow.

### 5.3 Payment
- **Không** thêm purpose mới. Cọc và chi phí sinh hoạt **không** tạo `payment_transactions`.
- Ràng buộc mới cần thêm: khi host khai `deposit.required = true`, không được bật `booking_fee` cho bất kỳ khoản nào của cọc (đã đúng theo thiết kế).
- `StayBookingWidget` chỉ hiển thị; không có request mới tới cổng thanh toán.

### 5.4 Stay extension
- Khi khách yêu cầu gia hạn: chụp `policy_snapshot` **tại thời điểm đó** vào `stay_extension_requests` (gồm nội quy + chi phí + cọc).
- Nếu snapshot khác booking gốc ⇒ UI gia hạn hiện khối "Điều kiện thay đổi" (diff theo dòng: khoản mới/tăng/giảm) và **bắt buộc khách bấm xác nhận** trước khi thanh toán phí gia hạn (`guest_confirmed_at` đã có sẵn).
- Booking gốc **giữ** snapshot cũ; extension giữ snapshot mới ⇒ Admin 360 thấy cả hai (đúng "không tự động áp dụng").

### 5.5 Notification / email
- Không thêm template mới. Nếu cần "host công bố phí sau khi đã có booking" ⇒ dùng notification outbox hiện có (chỉ khi anh đồng ý, hiện **không** làm).

---

## 6. Xử lý listing & booking hiện có

| Đối tượng | Cách xử lý |
|---|---|
| Listing đang live, `living_costs = {}` | Không hiển thị gì trên trang khách (không bịa), **hiện nhắc chủ nhà** trong Editor + task trong Host Operations "Chưa công bố chi phí sinh hoạt" (dùng task engine có sẵn) |
| Stay mới tạo | Wizard bắt buộc chọn chế độ cho 4 khoản tối thiểu (điện, nước, internet, vệ sinh) — có thể chọn `not_applicable`, nhưng **phải chọn**, không để trống ngầm |
| Booking đã tạo trước P8 | `policy_snapshot` không có `livingCosts` ⇒ UI hiện "Chưa có thông tin chi phí tại thời điểm đặt" (đúng sự thật), không suy diễn từ dữ liệu hiện tại |
| Booking tạo sau P8 | Snapshot đầy đủ, mọi màn hình đọc snapshot |
| Dữ liệu demo | `scripts/seed-p7-demo.ts` chuyển sang khai `living_costs` đầy đủ (2 stay: đầy đủ + tối thiểu) |

**Không backfill** dữ liệu vào listing cũ (tránh gán phí giả).

---

## 7. UI dự kiến (giữ đúng design system)

1. **Host Listing Editor** — thêm sub-block **"Chi phí sinh hoạt & Đặt cọc"** trong section `9. House Rules` (đổi tên thành "9. House Rules & Costs"), dạng bảng 10 dòng: chọn chế độ (select 5 lựa chọn) + số tiền/đơn vị/thời điểm trả hiện ra **chỉ khi** cần; dòng `other` cho phép thêm/xoá. Cọc là block con 5 trường.
2. **Host Wizard** — cùng schema, chèn vào step `rules` (không thêm step mới).
3. **Stay Detail — section "Những điều cần biết"** — vẫn 3 nhóm; nhóm **Điều kiện thuê dài ngày** đọc từ `living_costs` (đã bao gồm / miễn phí / đơn giá theo sử dụng / phí cố định) + **cọc** hiển thị ở nhóm **Chính sách hủy & Thanh toán** kèm 5 thông tin bắt buộc và câu "VietNomad không giữ tiền cọc".
4. **Khối "Trách nhiệm bảo quản tài sản"** — 6 điều khoản chuẩn của VietNomad, đặt ngay dưới 3 nhóm (dạng disclosure nhỏ, mở rộng được), **không** thành nhóm thứ 4 phá cấu trúc; đồng thời xuất hiện ở footer modal checkout. Có link "Gửi ảnh hiện trạng cho chủ nhà" (mở đúng conversation của booking, tận dụng `messages.image_url`) và "Mở ticket hỗ trợ" (đã có `support_tickets`).
5. **Khung đặt chỗ (Stay Detail)** — thêm 1 dòng gọn **"Chi phí sinh hoạt & Đặt cọc"** + số tiền ước tính, mở modal chia 5 nhóm: *Thanh toán cho VietNomad* · *Phí bắt buộc đã công bố* · *Theo mức sử dụng* · *Đặt cọc hoàn lại* · *Dịch vụ tùy chọn*. Không làm khung dài thêm quá ~40px.
6. **My Trips** — nút "Chi phí & điều kiện đã thỏa thuận" cạnh "Nội quy đã đồng ý" (P7), đọc snapshot.
7. **Host Reservation Drawer** — khối "Điều kiện & chi phí khách đã đồng ý" (đọc `policy_snapshot`).
8. **Admin Booking 360** — bảng chi phí/cọc cạnh khối "Guest-agreed conditions", kèm nguồn `snapshot`/`live`, thời điểm chụp, link ticket & ảnh hiện trạng.

---

## 8. Kế hoạch test & gate

| Loại | Nội dung |
|---|---|
| Unit (mới) | `computeLivingCostSummary`: 5 chế độ, quy đổi per_night/per_person_night, loại per_month/usage khỏi tổng, cọc không vào tổng, "chưa khai báo" ≠ 0 |
| Zod (mới) | fixed thiếu tiền ⇒ lỗi; usage thiếu đơn vị ⇒ lỗi; cấm "liên hệ"; deposit thiếu trường ⇒ lỗi |
| Booking (mới) | snapshot chứa livingCosts + deposit; sửa chi phí sau đó không đổi snapshot |
| Extension (mới) | gia hạn chụp snapshot riêng; khác bản gốc ⇒ cần xác nhận |
| Regression | 4 file hiện có chạm tiền (`p6-money-integrity`, `pricing-and-policies`, `db-and-workflows`, `host-console-v2`) phải xanh, không sửa kỳ vọng tiền |
| Gate | `tsc` · `eslint` · `vitest` (38 file/332 hiện tại + test mới) · `build` · UI E2E script mới `screenshot-p8-costs.cjs` (desktop/mobile, VI/EN) |

---

## 9. Rủi ro & cách giảm

| Rủi ro | Giảm thiểu |
|---|---|
| Chủ nhà lạm dụng khoản "khác" để nhét phí ẩn | Giới hạn số khoản `other` (≤5), bắt buộc tiền + đơn vị + thời điểm, chặn câu chung chung, log thay đổi |
| Khách hiểu "tổng" là số phải trả nền tảng | Tách nhãn rõ: "Thanh toán cho VietNomad" vs "Trả trực tiếp chủ nhà" vs "Ước tính cả kỳ" |
| Trùng phí dọn dẹp với Stay Extras | Cảnh báo trong editor + chỉ hiển thị 1 lần ở trang khách (như §3.5) |
| Default DB ghi đè ý chủ nhà | Migration bỏ default giả của `house_rules`; `living_costs` default `{}` (rỗng = chưa khai báo) |
| Ảnh hưởng money invariants | Không chạm `pricing.ts`/`payments.ts`/ledger; test P6 chạy lại làm bằng chứng |

---

## 10. Cần anh quyết trước khi em code

1. **Chặn hay chỉ cảnh báo?** Listing chưa công bố chi phí sinh hoạt:
   (a) chỉ cảnh báo host + hiện "chưa công bố" cho khách *(đề xuất — an toàn cho listing cũ)*;
   (b) chặn đặt phòng mới cho tới khi host công bố (bật qua cờ, áp sau khi đã nhắc 30 ngày).
2. **Tổng chi phí hiển thị**: có cộng các khoản **cố định xác định trước** (dọn khi trả phòng, gửi xe theo kỳ nếu tính được) vào "ước tính cả kỳ" không? *(Đề xuất: có, nhưng chỉ để hiển thị — không vào GMV/ledger/hóa đơn.)*
3. **Khoản theo tháng**: giữ hiển thị đơn giá (không nhân số tháng), hay cho phép quy đổi theo `ceil(nights/30)`? *(Đề xuất: hiển thị đơn giá + ghi chú, không quy đổi để tránh đoán.)*
4. **"Khách ở thêm"**: có thêm trường `includedGuests` (≤ `max_guests`) để phụ phí này thực sự áp dụng được, hay chỉ giữ dạng thông tin như hiện nay? *(Đề xuất: có.)*
5. **Trách nhiệm tài sản**: đặt ngay dưới 3 nhóm (disclosure mở rộng) — đồng ý chứ? Hay muốn thành khối riêng có tiêu đề "Trách nhiệm & bồi thường"?
6. **Xác nhận tại checkout**: chỉ hiển thị + ghi snapshot (đề xuất), hay thêm checkbox "Tôi đã đọc chi phí & điều kiện" bắt buộc trước khi bấm Đặt chỗ (tăng ma sát, rõ ràng pháp lý hơn)?

---

## 11. Thứ tự triển khai đề xuất (sau khi anh duyệt)

1. Lib + zod + migration 0023 (thuần, có test) → **chưa đụng UI**.
2. Editor + Wizard (host khai báo được).
3. Stay Detail (3 nhóm đọc nguồn mới) + khối trách nhiệm tài sản.
4. Checkout (dòng tóm tắt + modal) + snapshot mở rộng.
5. My Trips + Host Drawer + Admin 360.
6. Extension snapshot + xác nhận điều kiện thay đổi.
7. Gate + báo cáo `REPORT_P8_living_costs.md` kèm ảnh desktop/mobile/VI-EN.

---

**Chưa có thay đổi mã nguồn nào trong lượt này.** File này chỉ là audit + phương án, chờ anh duyệt (kể cả 6 quyết định §10) rồi em mới code.
