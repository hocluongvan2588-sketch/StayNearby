# Homepage — cấu trúc & quy tắc chọn nội dung

Trang chủ được sắp lại theo đúng thứ tự dưới đây. Không thiết kế lại: vẫn dùng palette, typography, `StayCard`, `SectionHeader` và hệ thống tìm kiếm hiện có.

| # | Section | Bố cục | Nguồn dữ liệu | Ẩn khi |
| --- | --- | --- | --- | --- |
| 1 | Hero & Search | ảnh nền + search bar + chip lọc nhanh (typography, **không emoji**) | CMS `hero_banner`, `destinations`, `lifestyles` | — |
| — | *Dành cho bạn* (cá nhân hoá) | thanh ngang mỏng | `bookings`, `saved_stays`, `stay_view_events` | khách chưa đăng nhập hoặc chưa có dữ liệu |
| 2 | Chỗ ở nổi bật | **carousel** `StayRow` (6 thẻ, đây là carousel duy nhất của trang) | `searchStays({ sort: 'featured' })` | không có chỗ ở live |
| 3 | Khám phá theo phong cách sống | **lưới ảnh dọc 4:5** (2 cột mobile → 6 cột xl) | `lifestyles` + số chỗ ở live thật | không khớp slug nào |
| 4 | Điểm đến phổ biến | **lưới poster 3:2** trên dải nền kem | `destinations` (xếp theo số chỗ ở live) | — |
| 5 | Ưu đãi lưu trú dài ngày | **hàng thẻ tĩnh, cùng cỡ thẻ với carousel** (không carousel, không kéo giãn) | chỗ ở có `dealSavingsPct > 0` | không có ưu đãi |
| 6 | Khám phá cuộc sống địa phương | **mosaic editorial**: 1 ảnh lớn 7/12 + 1 ảnh 5/12, dưới là 3 ảnh 4/12; chữ nằm dưới ảnh, không khung viền | `places` đã verify (Local Discovery) | không có địa điểm verified |
| 7 | Kết nối cộng đồng | lưới 3 thẻ sự kiện | `nomad_events` đang published & sắp diễn ra | không có sự kiện |
| 8 | Cẩm nang sống và làm việc | lưới bài biên tập có ảnh bìa (2 bài → 2 cột rộng) | `cms_contents` | không có bài biên tập |

## Vì sao mỗi section một bố cục

Chỉ **section 2** dùng carousel. Các section còn lại đổi nhịp bằng tỉ lệ ảnh (3:2 / 4:5 / 16:10 / mosaic), kiểu thẻ và nền (trắng / kem) để mắt không gặp lại cùng một pattern. Mọi block vẫn dùng chung `SectionHeader`, bo góc `rounded-2xl`, cùng thang màu.

Hai block chỗ ở dùng **một** hằng số chiều rộng (`src/components/stay-card-layout.ts`): 43% (2 thẻ + sliver của thẻ thứ 3 trên mobile) → 31% ở md → 23% ở lg. Nhờ vậy thẻ ưu đãi to đúng bằng thẻ nổi bật, và 3 ưu đãi để trống ô thứ 4 thay vì kéo giãn.

## Quy tắc chọn nội dung (`src/lib/home.ts`)

- `pickFeaturedStays` — 6 thẻ đầu theo xếp hạng nghiệp vụ sẵn có.
- `pickLongStayDeals` — ưu tiên chỗ ở **chưa** xuất hiện ở Chỗ ở nổi bật; chỉ lặp lại khi nguồn cung không đủ (và cờ `repeatsFeatured` cho biết điều đó).
- `orderHomeLifestyles` — 6 phong cách theo thứ tự brief, slug giữ nguyên; mỗi ô dẫn tới `/stays?lifestyle=<slug>`.

  | Thứ tự | Slug | Nhãn VI | Nhãn EN | Chỗ ở đang gắn (dev) |
  | --- | --- | --- | --- | --- |
  | 1 | `beach-surf` | Sống gần biển | Beachside living | 3 |
  | 2 | `eco-wellness` | Gần gũi thiên nhiên | Close to nature | 3 |
  | 3 | `city-pulse` | Nhịp sống đô thị | Urban rhythm | 3 |
  | 4 | `coliving-founders` | Coliving & cộng đồng | Coliving & community | 3 |
  | 5 | `mountain-mist` | Không gian yên tĩnh | Quiet & focus | 3 |
  | 6 | `island-life` | Làm việc & nghỉ dưỡng | Work & retreat | 1 |

  Nhãn lấy từ bảng `lifestyles` (migration `0027_home_lifestyle_labels.sql`), không phải map cứng trong component — nên `/lifestyles`, `/stays?lifestyle=…` và chip lọc đều đọc cùng một tên. Số chỗ ở dưới mỗi ô là số thật từ `stay_lifestyles`.
- `pickPopularDestinations` — xếp theo số chỗ ở live (không theo giá).
- `pickLocalPlaces` — một thẻ cho mỗi ảnh, tránh 3 địa điểm dùng chung một tấm ảnh category; ưu tiên điểm đến khách đang quan tâm, trải đều category, tối đa 2 thẻ/điểm đến, và tránh ảnh mà block khác (Community) đã dùng. Nếu vẫn thiếu thì mới nới dần các ràng buộc — thà trùng ảnh còn hơn section rỗng.
- `arrangeLocalMosaic` — sắp lại 5 thẻ đã chọn: ảnh phong cảnh (attraction, experience, shopping…) vào 2 khung lớn, thẻ thiết thực (market, cafe, coworking) vào 3 khung nhỏ.
- `pickHomeGuides` — gộp cặp VI/EN cùng `translation_group_id`, ưu tiên ngôn ngữ đang xem và điểm đến khách quan tâm, xếp destination/neighborhood guide lên trước. Chỉ nhận bài **biên tập**: `destination_guide`, `neighborhood_guide`, `community_story`, `landing_page`, hoặc `article` có gắn điểm đến / category biên tập. Bài how-to của trung tâm trợ giúp (test Wi-Fi, khai báo chi phí…) vẫn nằm ở `/guides` nhưng không lên trang chủ.
- `guideCoverImage` — ảnh bìa: `featured_image_url` → `og_image_url` → **ảnh địa điểm thật cùng thành phố (bỏ qua ảnh đã xuất hiện ở block trên)** → ảnh điểm đến → ảnh mặc định theo loại bài.
- `Rail` — chỉ hiện mũi tên khi còn nội dung để cuộn (đo `scrollWidth`/`clientWidth`, cập nhật khi scroll/resize).

## Cá nhân hoá

Chỉ dùng dữ liệu hệ thống **đã có**; không thêm recommendation engine mới và không tự sinh dữ liệu:

| Dữ liệu | Nguồn | Hiển thị |
| --- | --- | --- |
| Kỳ lưu trú sắp tới | `bookings` (chưa huỷ, còn lưu trú) | "Kỳ lưu trú tiếp theo · <tên> · <ngày>" → `/dashboard` |
| Chỗ ở đã lưu | `saved_stays` | "N chỗ ở đã lưu" → `/dashboard` |
| Đã xem gần đây | `stay_view_events` (theo `viewer_user_id`) | 4 thumbnail → trang chỗ ở |

Ba nguồn trên cũng là tín hiệu xếp hạng cho section 6–8 (`destinationInterest` → `rankByDestinationInterest`): điểm đến của kỳ lưu trú sắp tới, rồi điểm đến của chỗ ở đã lưu, rồi điểm đến của chỗ ở vừa xem. Khách chưa có dữ liệu → danh sách rỗng → thứ tự mặc định, không suy đoán gì thêm.

Lịch sử tìm kiếm **chưa được lưu** ở DB, nên chưa dùng làm tín hiệu — cần một bảng log riêng, việc đó nằm ngoài phạm vi đợt này.

## Hình ảnh

- Ảnh riêng cho từng phong cách: `public/images/lifestyles/<slug>.jpg`, crop dọc 900×1125 (4:5), **không** dùng lại ảnh `StayCard` trên trang chủ.
- Bộ ảnh hiện tại: bãi biển (`places/beach-attraction`), phòng thiền trong vườn (`places/wellness-yoga`), phố cà phê Hà Nội (ảnh mới `lifestyles/city-pulse.jpg`), bàn ăn chung của coliving (`stays/indochine-kitchen-dining`), sân đèn lồng yên tĩnh (`stays/hoian-lantern-evening`), sân hiên hướng biển (`lifestyles/island-life`).
- Ảnh `city-pulse` là ảnh biên tập mới, tạo riêng cho ô này vì quán cà phê trong kho ảnh đã xuất hiện ở section Cộng đồng.
- `lifestyles.hero_image` trỏ đúng 6 file này (migration `0027`), nên cả ô trên trang chủ lẫn trang `/lifestyles/...` không còn dùng lại ảnh chỗ ở.
- Ảnh được phân bổ để mỗi tấm chỉ gánh **một** block: `evidence:home` kiểm tra ảnh đầu tiên của từng block không lặp giữa các section.

## Kiểm chứng

```bash
npx tsc --noEmit && npx eslint . && npx vitest run && npx next build
npm run evidence:home   # 26 assertion trên trình duyệt thật (desktop + mobile, VI + EN)
```

Ảnh chụp: `artifacts/home-sections/` (`01…13` desktop, `21…27` mobile, `results.json`).
