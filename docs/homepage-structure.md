# Homepage — cấu trúc & quy tắc chọn nội dung

Trang chủ được sắp lại theo đúng thứ tự dưới đây. Không thiết kế lại: vẫn dùng palette, typography, `StayCard`, `SectionHeader` và hệ thống tìm kiếm hiện có.

| # | Section | Bố cục | Nguồn dữ liệu | Ẩn khi |
| --- | --- | --- | --- | --- |
| 1 | Hero & Search | ảnh nền + search bar + chip lọc nhanh (typography, **không emoji**) | CMS `hero_banner`, `destinations`, `lifestyles` | — |
| — | *Dành cho bạn* (cá nhân hoá) | thanh ngang mỏng | `bookings`, `saved_stays`, `stay_view_events` | khách chưa đăng nhập hoặc chưa có dữ liệu |
| 2 | Chỗ ở nổi bật | **carousel** `StayRow` (6 thẻ, đây là carousel duy nhất của trang) | `searchStays({ sort: 'featured' })` | không có chỗ ở live |
| 3 | Khám phá theo phong cách sống | **lưới ảnh dọc 4:5** (2 cột mobile → 6 cột xl) | `lifestyles` + số chỗ ở live thật | không khớp slug nào |
| 4 | Điểm đến phổ biến | **lưới poster 3:2** trên dải nền kem | `destinations` (xếp theo số chỗ ở live) | — |
| 5 | Ưu đãi lưu trú dài ngày | **lưới 3 thẻ tĩnh** (không carousel) | chỗ ở có `dealSavingsPct > 0` | không có ưu đãi |
| 6 | Khám phá cuộc sống địa phương | thẻ ngang (ảnh trái, thông tin phải) trên dải nền kem | `places` đã verify (Local Discovery) | không có địa điểm verified |
| 7 | Kết nối cộng đồng | lưới 3 thẻ sự kiện | `nomad_events` đang published & sắp diễn ra | không có sự kiện |
| 8 | Cẩm nang sống và làm việc | lưới 3 bài biên tập có ảnh bìa | `cms_contents` | không có bài published |

## Vì sao mỗi section một bố cục

Chỉ **section 2** dùng carousel. Các section còn lại đổi nhịp bằng tỉ lệ ảnh (3:2 / 4:5 / 16:10 / thumbnail vuông), kiểu thẻ và nền (trắng / kem) để mắt không gặp lại cùng một pattern. Mọi block vẫn dùng chung `SectionHeader`, bo góc `rounded-2xl`, cùng thang màu.

## Quy tắc chọn nội dung (`src/lib/home.ts`)

- `pickFeaturedStays` — 6 thẻ đầu theo xếp hạng nghiệp vụ sẵn có.
- `pickLongStayDeals` — ưu tiên chỗ ở **chưa** xuất hiện ở Chỗ ở nổi bật; chỉ lặp lại khi nguồn cung không đủ (và cờ `repeatsFeatured` cho biết điều đó).
- `orderHomeLifestyles` — 6 phong cách theo thứ tự brief, slug giữ nguyên (`beach-surf`, `eco-wellness`, `city-pulse`, `coliving-founders`, `mountain-mist`, `island-life`); mỗi ô dẫn tới `/stays?lifestyle=<slug>`.
- `pickPopularDestinations` — xếp theo số chỗ ở live (không theo giá).
- `pickLocalPlaces` — một thẻ cho mỗi ảnh, tránh 3 địa điểm dùng chung một tấm ảnh category.
- `pickHomeGuides` — gộp cặp VI/EN cùng `translation_group_id`, ưu tiên ngôn ngữ đang xem, xếp destination/neighborhood guide lên trước, loại bài kỹ thuật (`wifi-speed-test-guide`).
- `guideCoverImage` — ảnh bìa: `featured_image_url` → `og_image_url` → ảnh điểm đến → ảnh mặc định theo loại bài. Vì vậy bài cẩm nang luôn có ảnh dù CMS chưa upload.
- `Rail` — chỉ hiện mũi tên khi còn nội dung để cuộn (đo `scrollWidth`/`clientWidth`, cập nhật khi scroll/resize).

## Cá nhân hoá

Chỉ dùng dữ liệu hệ thống **đã có**; không thêm recommendation engine mới và không tự sinh dữ liệu:

| Dữ liệu | Nguồn | Hiển thị |
| --- | --- | --- |
| Kỳ lưu trú sắp tới | `bookings` (chưa huỷ, còn lưu trú) | "Kỳ lưu trú tiếp theo · <tên> · <ngày>" → `/dashboard` |
| Chỗ ở đã lưu | `saved_stays` | "N chỗ ở đã lưu" → `/dashboard` |
| Đã xem gần đây | `stay_view_events` (theo `viewer_user_id`) | 4 thumbnail → trang chỗ ở |

Lịch sử tìm kiếm **chưa được lưu** ở DB, nên thanh này không hiển thị gì về tìm kiếm — cần một bảng log riêng mới làm được, việc đó nằm ngoài phạm vi đợt này.

## Hình ảnh phong cách sống

- Ảnh riêng cho từng phong cách: `public/images/lifestyles/<slug>.jpg`, crop dọc 900×1125 (4:5) từ ảnh thật trong repo — **không** dùng lại ảnh `StayCard` và không tạo ảnh giả.
- Nguồn: bãi biển (`places/beach-attraction`), studio thiền trong vườn (`places/wellness-yoga`), quán cà phê (`places/cafe-roastery`), brunch cộng đồng (`community/nomad-brunch-saigon`), bàn làm việc (`workspaces/ergonomic-indochine-desk`), sân hiên hướng biển (`hero-vietnam-workation`).
- Hai ảnh trùng với section khác (quán cà phê, brunch) vì kho ảnh hiện có 17 file; thay bằng bộ ảnh chụp riêng khi có.
- `lifestyles.hero_image` trong seed trỏ về đúng 6 file này, nên trang `/lifestyles/...` cũng hết dùng lại ảnh chỗ ở. Seed chuyển sang `ON CONFLICT (id) DO UPDATE` để chạy lại `db:seed` là cập nhật taxonomy.

## Kiểm chứng

```bash
npx tsc --noEmit && npx eslint . && npx vitest run && npx next build
npm run evidence:home   # 22 assertion trên trình duyệt thật (desktop + mobile, VI + EN)
```

Ảnh chụp: `artifacts/home-sections/` (`01…13` desktop, `21…27` mobile, `results.json`).
