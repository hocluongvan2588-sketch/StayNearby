# P8 — Living Costs & Deposit · Asset responsibility · Area

**Branch**: `arena/4508123b-staynearby` · base `34b9cb7` (P7 đã merge `main`)
**Phạm vi**: 10 khoản chi phí sinh hoạt + cọc, trách nhiệm bảo quản tài sản, diện tích phòng/không gian chung, trên 10 bề mặt đã nêu trong audit.
**Trạng thái**: code xong, toàn bộ gate xanh, **chưa merge, chưa deploy, chưa apply migration production** (theo yêu cầu của anh).
**Audit tham chiếu**: `AUDIT_living_costs_and_deposit.md` (đã merge ở `main`).

---

## 1. Kết quả so với 9 yêu cầu

| # | Yêu cầu | Kết quả |
|---|---|---|
| 1 | 10 khoản × 5 chế độ + trạng thái "chưa khai báo" | `src/lib/living-costs.ts`: 8 khoá cố định (điện, nước, internet, vệ sinh định kỳ, vệ sinh trả phòng, gửi xe, thú cưng, khách ở thêm) + `other[]` (tối đa 5 khoản chủ nhà tự đặt) = 9 khoản chuẩn + 1 nhóm khác. Chế độ: `included`, `free`, `usage`, `fixed`, `not_applicable`; **`undeclared` không được lưu vào `items`** nên không bao giờ bị đọc thành `0`. Khoản thu phí bắt buộc phải có `amountVnd` + `unit` + `payWhen` — thiếu là **chặn ở cả FE và BE**. "Liên hệ để biết giá" bị chặn bằng `findVagueFeeWording` (VI + EN, 20 mẫu). |
| 2 | Stay Detail tách rõ từng lớp tiền | `StayBookingWidget` (widget + modal trên mobile) hiển thị: tiền thuê · phí VietNomad 12% · **các khoản bắt buộc xác định trước** (kèm đơn vị) · **Tổng xác định trước** · trả online · trả chủ nhà khi nhận phòng (đã cộng phí đến hạn lúc nhận phòng) · khoản trong thời gian ở · khoản khi trả phòng · **cọc hoàn lại (tách riêng)** · **Chuẩn bị khi nhận phòng**. Khi còn khoản theo mức sử dụng, nhãn là "Tổng xác định trước" + câu giải thích, **không gọi "tổng cuối cùng"**. Trang chỗ ở (nhóm Điều kiện thuê dài ngày) đọc cùng một `computeLivingCostSummary`. |
| 3 | "Những điều cần biết" vẫn 3 nhóm, icon outline | Giữ nguyên 3 cột của P7. Chi phí nằm trong **Điều kiện thuê dài ngày** (key `cost:<khoản>`, icon outline map theo khoản: Zap/Brush/PawPrint/Wallet…), cọc có block riêng dưới cột. Không emoji. |
| 4 | Vệ sinh: bắt buộc / đã bao gồm / bổ sung | `cleaningCheckout` (bắt buộc, thuộc essentials) và `cleaningPeriodic` nằm trong Living Costs; `stay_services` (Stay Extras) vẫn là dịch vụ tùy chọn. Hai bên độc lập: extras không tự cộng vào Living Costs và ngược lại — không có dòng nào bị tính hai lần. |
| 5 | Trách nhiệm tài sản: 6 điều khoản, trong nhóm Nội quy | `ASSET_RESPONSIBILITY_CLAUSES` (6 điều khoản VI/EN, không chủ nhà sửa) render bằng `AssetCareBlock`: bản rút gọn trong cột Nội quy, bản đầy đủ trong modal. Bằng chứng đi qua Messaging / Support Tickets / biên bản nhận–trả phòng — **không tạo module kiểm kê**. |
| 6 | No hidden fees + snapshot + phiên bản chính sách | Snapshot v2 (`policyVersion = 2`) chứa `livingCosts`, `nights`, `guests`, house rules, điều kiện, cọc, split tiền thật. Booking cũ (`policyVersion = 1`) hiển thị nguyên văn **"dữ liệu chi phí lịch sử không khả dụng"** và **không** lấy nội quy hiện tại (`isLegacyPolicySnapshot`). Gia hạn: `stay_extension_requests.policy_snapshot` + `acceptedPolicy` bắt buộc, **không sửa hồi tố** kỳ gốc (có test). |
| 7 | Diện tích: riêng vs dùng chung, m²/ft², card + overview | Tái dùng `stay_rooms.area_sqm` (đã có) + thêm `stays.shared_area_sqm` và `stay_rooms.area_sqm` ghi được qua API phòng. Card hiển thị **diện tích của loại phòng đang giới thiệu** (`room_area_sqm` trước, `area_sqm` chỉ là fallback — sửa lỗi fallback ngược ở `catalog.ts`), overview thêm "· X ft² shared". `formatArea`: VI → m², EN → ft², `both: true` cho nơi cần cả hai. Không gán số giả; listing chưa khai báo thì không hiện gì. |
| 8 | Đồng bộ 10 bề mặt | Wizard · Editor · Stay Card · Stay Detail · Checkout · My Trips · Host Drawer · Booking 360 · Extension · Help Center (4 bài mới, VI+EN). |
| 9 | Kỹ thuật | 2 migration additive, không backfill; xoá default `quietHours` giả ở tầng DB (`ALTER COLUMN house_rules SET DEFAULT '{}'`); validate FE+BE dùng chung `validateLivingCosts`; test 7/14/30/45/90 đêm + phụ phí khách + phí cố định + phí theo sử dụng + cọc + gia hạn + host đổi chi phí sau xác nhận + quyền Guest/Host/Admin; full regression; VI/EN desktop+mobile; ảnh chụp + report. |

---

## 2. Sáu quyết định của anh — đã hiện thực đúng

1. **Nháp được, chặn mở đặt phòng.** `updateHostStayConfiguration` chỉ gọi `assertLivingCostsReadyForBooking` khi `status` chuyển **thành `live`**. Lưu nháp/paused tự do. Listing đang chạy **không bị khóa**: editor hiện banner "đang mở đặt phòng nhưng còn thiếu … vui lòng cập nhật" (`role="status"`, nút "Cập nhật ngay" mở thẳng mục 9); guest thấy dòng "Chủ nhà chưa khai báo chi phí sinh hoạt — chúng tôi không tự điền số". Không backfill, không gán dữ liệu.
2. **Tổng chi phí** = mọi khoản bắt buộc **xác định trước**. Khi còn khoản theo mức sử dụng, UI đổi nhãn sang **"Tổng xác định trước / Predetermined total"** + câu "con số này chưa gồm khoản tính theo mức sử dụng".
3. **Không `ceil(nights/30)`.** `per_month` bắt buộc chọn `monthRule` = `prorate_days` (× nights/30) hoặc `per_full_month`; thiếu rule là lỗi validation. Test 31 đêm: prorate = 930.000 ₫, per full month = 900.000 ₫.
4. **`includedGuests` tách khỏi `max_guests`.** `extraGuest.includedGuests` (khách đã gồm trong giá thuê) áp tự động theo số khách thực tế: `(guests − includedGuests) × nights`; bằng 0 thì dòng biến mất.
5. **Trách nhiệm bảo quản tài sản nằm trong nhóm Nội quy**, không thêm section lớn; nội dung tĩnh 6 điều khoản, không phải trường chủ nhà nhập.
6. **Checkbox checkout không tích sẵn.** `data-testid="checkout-policy-ack"`, mặc định `false`; nút "Đặt chỗ" **disabled** đến khi tích; API nhận `acceptedPolicy: z.literal(true)`; server-side `createStayBooking` không có cờ này thì UI chặn trước khi gọi. Gia hạn cũng có checkbox riêng (`extension-policy-ack`).

---

## 3. Migration (additive, không backfill)

| File | Nội dung |
|---|---|
| `supabase/migrations/0023_living_costs_and_area.sql` | `stays.living_costs JSONB NOT NULL DEFAULT '{}'`; `ALTER COLUMN house_rules SET DEFAULT '{}'` (bỏ default `quietHours` giả của 0005); `stays.shared_area_sqm`; `stay_rooms.shared_area_sqm`; comment mô tả shape. Không UPDATE dữ liệu cũ. |
| `supabase/migrations/0024_extension_policy_snapshot.sql` | `stay_extension_requests.policy_snapshot JSONB NULL`. |

**Chưa apply lên production.** Đã apply trên DB local (`npm run db:reset`) để test + chụp ảnh.

---

## 4. Bề mặt thay đổi

| Bề mặt | Thay đổi |
|---|---|
| **Host Wizard** (step 8) | Thay 5 ô legacy (điện nước/cọc/vệ sinh) bằng `LivingCostsEditor` + ô diện tích dùng chung; validate bằng `validateLivingCosts` trước khi sang bước. |
| **Host Editor** (mục 9) | `LivingCostsEditor` (10 khoản + cọc + khoản khác), diện tích dùng chung, banner chuyển tiếp cho listing đang chạy; mục 7 thêm "Diện tích riêng (m²)" cho từng loại phòng. |
| **Stay Card** | Thêm `formatArea(stay.areaSqm)` vào meta line (chỉ khi có số thật). |
| **Stay Detail** | Property Overview: diện tích riêng + "dùng chung"; nhóm chi phí + cọc + 6 điều khoản tài sản. |
| **Checkout** | Breakdown 9 lớp tiền + "Chuẩn bị khi nhận phòng" + checkbox bắt buộc + `acceptedPolicy`. |
| **My Trips** | Mở snapshot đã đồng ý; booking cũ hiện thông báo dữ liệu lịch sử không khả dụng; panel gia hạn hiển thị chi phí + rules + checkbox. |
| **Host Drawer** | `livingCostsSettled` (từ policy snapshot): phí bắt buộc, phần thu khi nhận phòng, cọc, còn khoản theo mức sử dụng. |
| **Booking 360** | Live fallback giờ mang theo `livingCosts` + `nights`; snapshot v1 vẫn hiện đúng nguồn `snapshot`. |
| **Extension** | Snapshot chính sách cho tổng kỳ lưu trú = nights gốc + nights gia hạn; `acceptedPolicy` bắt buộc; booking gốc không đổi. |
| **Help Center** | 4 bài mới trong `cms_contents` (`be000000-…-0005..0008`) VI+EN: guest "Chi phí sinh hoạt, cọc và những gì bạn đã đồng ý" / host "Khai báo chi phí sinh hoạt, cọc và diện tích" (idempotent `ON CONFLICT DO NOTHING`). |

---

## 5. Bất biến tiền (không đổi so với P1–P7)

- `guest_total = fee_online + pay_at_checkin`
- `fee_online = service_fee − reward_credit`
- `pay_at_checkin = rent − promotion_discount` (+ phí đến hạn lúc nhận phòng, hiển thị riêng)
- 12% **chỉ trên tiền thuê**; không trên cọc, chi phí sinh hoạt hay dịch vụ tùy chọn
- `gmv` không bị phồng bởi chi phí sinh hoạt; cọc không vào bất kỳ tổng nào

---

## 6. Gate

| Gate | Kết quả |
|---|---|
| `npx tsc --noEmit` | **0 lỗi** |
| `npx eslint src tests scripts` | **0 error**, 28 warning (baseline P7: 29) |
| `npx vitest run` | **39 file / 353 test PASS** (P7: 38/332; +1 file `tests/p8-living-costs.test.ts` 21 test) |
| `npx next build` | **OK** (compiled successfully, 80/80 trang) |
| UI E2E `scripts/screenshot-p8-costs.cjs` | **26/26 PASS**, 9 ảnh `artifacts/p8-01..09-*.png` + `artifacts/p8-checks.json` |

### Test P8 bao phủ
`validateLivingCosts` (thiếu số tiền/đơn vị/thời điểm, câu mơ hồ, rule tháng, cọc thiếu trường) · `computeLivingCostSummary` cho **7/14/30/45/90 đêm** × 1–3 khách · prorate vs per-full-month · phụ phí khách ở thêm = 0 khi không vượt `includedGuests` · 3 nhóm + 6 điều khoản + cọc · diện tích phòng/dùng chung (không bịa số) · `formatArea` m²/ft² · chặn mở đặt phòng khi thiếu essentials nhưng vẫn cho lưu nháp · chặn ghi sai schema · Guest bị từ chối ở đường ghi của Host · snapshot v2 (costs, nights, guests) · host đổi chi phí sau khi đặt → đơn giữ nguyên · snapshot v1 → "không khả dụng", không tự điền · gia hạn thiếu `acceptedPolicy` → lỗi, có → ghi snapshot, nights/check_out gốc không đổi.

---

## 7. Demo & ảnh chụp

```bash
npm run db:reset
npx tsx scripts/seed-p8-demo.ts       # rich + thin declaration, area, 1 booking v2, 1 booking legacy
npm run dev
PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib \
  node scripts/screenshot-p8-costs.cjs
```

`artifacts/` (local, gitignored):
`p8-01-detail-costs-desktop-en.png` · `p8-02-asset-clauses-modal-en.png` · `p8-03-checkout-gate-desktop-en.png` · `p8-04-detail-costs-desktop-vi.png` · `p8-05-detail-costs-mobile-vi.png` · `p8-06-checkout-gate-mobile-vi.png` · `p8-07-mytrips-legacy-notice-en.png` · `p8-08-host-editor-living-costs.png` · `p8-09-stay-cards-area.png` · `p8-checks.json`

---

## 8. Bốn chốt của anh sau nghiệm thu — đã hiện thực

**8.1 Gửi duyệt cũng phải đủ thông tin (không chỉ lúc mở đặt phòng).**
`submitHostStayForReview` giờ chạy **cả hai** gate: `assertLivingCostsReadyForBooking` (4 khoản thiết yếu + `deposit.required`) và `assertStayAreaReadyForReviewTx` (mọi phòng phải có `area_sqm`, thông điệp nêu tên phòng thiếu). Nháp vẫn lưu tự do — gate chỉ ở thời điểm gửi duyệt và lúc chuyển live. **Admin nhận biết được listing chưa hoàn thiện**: `/admin/operations/listings` trả thêm `missingDeclarations` và `roomsMissingArea`, hiện 2 badge cam *Costs incomplete (n)* / *Area missing (n)* trên cột Property.

**8.2 Bốn khoản thiết yếu gồm cả tiền đặt cọc tài sản.** `ESSENTIAL_LIVING_COST_KEYS = [electricity, water, internet]` + `deposit` kiểm tra riêng qua `ESSENTIAL_DECLARATIONS`: `deposit.required` phải là `true` hoặc `false`. **Khai báo ≠ thu**: `required: false` là khai báo hợp lệ (chủ nhà nói rõ không thu cọc), chỉ `undefined` mới bị coi là thiếu. Không gán `false` mặc định, không backfill.

**8.3 Không làm tròn bất lợi chưa thỏa thuận — quy tắc tháng nay nói rõ tại chỗ.** Dòng chi tiết phí tháng có thêm `ruleNote`: `prorate_days` → "(31/30 đêm, làm tròn tới đồng)", `per_full_month` → "(khối 30 ngày, N đêm còn lại không thu)". Khách thấy đúng công thức ngay cạnh con số, không phải suy ra.

**8.4 Diện tích: m² là đơn vị chính cho cả hai ngôn ngữ.** `formatArea(sqm, locale)` → VI `34 m²`, EN `34 m² (366 sq ft)`. Stay Card luôn dùng `formatAreaPrimary` (chỉ m²) ở cả VI và EN. Phần diện tích dùng chung cũng chỉ m².

**Kiểm chứng sau 4 chốt:** `tsc` 0 lỗi · `eslint` 0 error/28 warning · `vitest run` **39 file / 355 test pass** · `next build` OK · screenshot **27/27 check**. Thêm `tests/helpers/listing-ready.ts` để fixture test khai đủ 4 khoản + diện tích phòng trước khi gọi gửi duyệt (4 file test cũ đã cập nhật theo gate mới).

Một nhiễu dev đã tách riêng trong script chụp: React profiler của `next dev` đôi khi báo `'HostListingsPage' cannot have a negative time stamp` (đồng hồ trình duyệt lệch mốc render của server component) — chỉ có ở dev, script ghi log `DEV NOISE (ignored)` thay vì tính là page error.

---

## 9. Còn chờ anh quyết

1. **Thời hạn chuyển tiếp** cho listing cũ chưa khai đủ 4 khoản/diện tích: đang giữ trạng thái hoạt động + badge cảnh báo cho Admin, **chưa đặt deadline**. Anh chốt mốc (ví dụ 30/60 ngày sau launch, hoặc "khoá nhận booking mới kể từ ngày X") thì em thêm cờ + job nhắc.
2. **Migration 0023/0024 chưa apply** ở bất kỳ đâu ngoài PGlite local — chờ anh duyệt kế hoạch triển khai (sẽ nằm trong báo cáo P9).

Không merge, không deploy, không apply migration cho tới khi anh duyệt.
