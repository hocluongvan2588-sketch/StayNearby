# Stayora — đồng bộ nhận diện thương hiệu

**Trạng thái:** đã đổi tên trong code + nội dung (brand system mới: tên & tagline).
**Không đổi:** màu sắc, typography, layout, component, logo mark, mã định danh kỹ thuật.

| | |
| --- | --- |
| Tên chính thức | **Stayora** |
| Tagline | **Stay. Work. Live. Explore.** |
| Định vị | Chỗ ở theo tuần/theo tháng cho người sống và làm việc xa nhà. **Việt Nam là thị trường đầu tiên**, không phải giới hạn của thương hiệu. |
| Ngôn ngữ | Tagline giữ nguyên tiếng Anh ở cả VI và EN; tên "Stayora" không phiên âm |

Nguồn duy nhất cho tên/tagline trong code: `src/lib/brand.ts` (`BRAND`, `BRAND_TITLE`).
Quy tắc copy: `docs/content-design/BRAND_VOICE.md` (định vị + tagline) và `docs/content-design/TERMINOLOGY.md` (§ Brand name).

---

## 1. Đã đồng bộ ở đâu

| Bề mặt | Thay đổi | Điểm vào |
| --- | --- | --- |
| Header | Wordmark `Stayora`, dòng phụ `Stay · Work · Live · explore` (dùng `BRAND.lockup`) | `src/components/SiteHeader.tsx` |
| Footer | Wordmark + tagline dưới tên, mô tả định vị mới, dòng cuối `© … Stayora` (tagline chỉ xuất hiện 1 lần mỗi bề mặt) | `src/components/SiteFooter.tsx` |
| Metadata gốc | `title.default = Stayora \| Stay. Work. Live. Explore.`, template `%s · Stayora`, `applicationName`, keywords, `openGraph`, `twitter`, `robots` giữ nguyên theo `SITE_ENV` | `src/app/layout.tsx` |
| Social card | `opengraph-image.tsx` + `twitter-image.tsx` (1200×630, nền xanh đậm, tagline) | `src/app/opengraph-image.tsx` |
| Manifest | `name`, `short_name`, `theme_color #164E3F`, `background_color #FAF8F3`, icon SVG + apple-icon | `src/app/manifest.ts` |
| Favicon | `icon.svg` (monogram mark hiện tại trên nền xanh), `apple-icon.png` 180×180, `public/icon-512.png` | `src/app/icon.svg` |
| Guest | Hero fallback ("Stay longer. Work well. Live like a local."), card, chi tiết chỗ ở, checkout, My Trips, reviews, wi-fi badge, chat trợ lý | toàn bộ `src/components`, `src/modules` |
| Host | Host console, trợ giúp (Host Help Centre, email `hosts@stayora.app`), editor, local places | `src/components/host/*` |
| Admin | BOS, CMS editor, SEO panel (preview URL `stayora.app/guides/...`), CMS settings | `src/components/admin/*`, `src/components/cms-*` |
| Email | Template + footer, subject, sender mặc định `Stayora <bookings@stayora.app>` (override bằng `RESEND_FROM_EMAIL`) | `src/lib/email-templates.ts`, `src/lib/config.ts` |
| Thông báo | Outbox, nhắc nhở, hoá đơn, ICS/`.ics` summary | `src/modules/notifications.ts`, `src/modules/booking-lifecycle.ts` |
| Đa ngôn ngữ | Toàn bộ chuỗi VI/EN trong `src/lib/i18n.ts` và các component | |
| Nội dung CMS / seed | Help articles, guides, neighborhood, places, promotions, SEO defaults | `src/lib/db/seed-bos.ts`, `src/lib/db/seed-data.ts` |
| Tài liệu | `README.md`, `AGENTS.md`, `docs/UI_PRINCIPLES.md`, `docs/content-design/*`, `docs/local-discovery-plan.md`, `docs/stay-extras-architecture.md` | |

## 2. Chủ động **giữ nguyên** `vietnomad` (định danh kỹ thuật)

Đổi những thứ này không làm thay đổi một pixel nào nhưng sẽ đăng xuất người dùng, phá cấu hình đang chạy hoặc làm lệch dữ liệu đã ghi. Khi cần đổi, làm thành một migration riêng có kế hoạch.

| Định danh | Ở đâu | Vì sao giữ |
| --- | --- | --- |
| `vietnomad_session`, `vietnomad_locale`, `vietnomad-auth`, `vietnomad-oauth` | cookie / storage key | đổi tên = đăng xuất toàn bộ người dùng hiện tại |
| `__vietnomadDb`, `vietnomad-pglite`, `vietnomad-uploads` | runtime, thư mục dữ liệu local | đổi = mất dữ liệu dev/demo trên máy |
| `VIETNOMAD_CERTIFIED` | enum DB + API (`verificationTier`) | giá trị đã nằm trong `stays`; đổi phải có migration. Nhãn hiển thị vẫn là "Wi-Fi Verified" |
| `vietnomad_guide` | `utm_source` của block CTA trong CMS | đang nằm trong link đã phát ra ngoài |
| `vietnomad-ops-zalo-sla`, `vietnomad-ledger-export.csv`, `vietnomad-host-earnings-*` | contact code, tên file export | dữ liệu/hợp đồng nội bộ, không hiển thị như thương hiệu |
| `@vietnomad.demo` | tài khoản demo (seed + test + script) | đã tồn tại trong DB và trong test fixtures |
| `UID:…@vietnomad.stays` | UID sự kiện trong file `.ics` | đổi UID = lịch ngoài (Airbnb/Google) hiểu là sự kiện mới, có thể nhân đôi |
| `VietNomadRating`, `VietNomadBlockRenderer`, … | tên component nội bộ | chỉ là tên symbol, không render ra UI |
| `DATABASE_URL`, `STRIPE_*`, `VIETQR_*` | biến môi trường | không chứa thương hiệu |

> URL slug của chỗ ở/guide đã publish **không** đổi (SEO + link đã chia sẻ).

## 3. Dữ liệu đã nằm trong DB thì phải rewrite

Code đã đổi, nhưng CMS/SEO defaults của một database đã seed từ trước vẫn còn chữ cũ. Chạy:

```bash
npx tsx scripts/rebrand-stayora.ts           # dry run: liệt kê bảng.cột sẽ đổi
npx tsx scripts/rebrand-stayora.ts --apply   # ghi
```

- Phạm vi: `cms_contents`, `cms_settings`, `cms_categories`, `cms_tags`, `places`, `stays`, `stay_rooms`, `promotions`, `marketing_campaigns`, `neighborhoods`, `local_partners`, `support_tickets`, `platform_settings` (chỉ cột text/jsonb).
- Idempotent: chạy lại lần hai không còn gì để đổi. Không đụng bảng người dùng, không đụng audit log.
- **Cột được bảo vệ** (`PROTECTED_COLUMNS` trong script): `stays.verification_tier` (`VIETNOMAD_CERTIFIED`) và `promotions.funding_source` (CHECK `vietnomad | host | shared`) là giá trị kỹ thuật, đổi sẽ vi phạm constraint hoặc làm sai logic; cột `slug` cũng bị bỏ qua vì là URL đã chia sẻ. Script in rõ `— kept (...)` cho các cột này.
- Sau khi chạy: xoá cache ISR nếu có (`/guides/<slug>`), hoặc chờ revalidate.

Đã áp dụng trên project production `du_lich` (`pcsyxwccylfpbgvmmifp`): `cms_settings.seo_defaults.siteName`, 3 `cms_contents.seo_title`, `cms_contents.body_doc_en` + `published_doc_en` (1 bài), 5 `cms_categories.seo_title`, 1 `local_partners.perk_offer`. Còn lại đúng 2 cột kỹ thuật nêu trên.

## 4. Cấu hình hạ tầng cần cập nhật (ngoài repo)

| Nơi | Việc cần làm |
| --- | --- |
| Vercel | `NEXT_PUBLIC_APP_URL` vẫn là URL hosting tới khi mua domain; đổi domain thì set `https://<domain>` + `SITE_ENV=live` (xem `docs/DEPLOY_PRELAUNCH.md`) |
| Resend | Verify domain gửi mới, đặt `RESEND_FROM_EMAIL="Stayora <bookings@…>"` |
| Google/Apple OAuth | Đổi tên app hiển thị thành "Stayora", thêm redirect URI theo domain mới |
| Supabase / DB | Không cần đổi; chỉ chạy script §3 nếu nội dung đã seed |
| Admin MFA | Issuer TOTP giờ hiển thị `Stayora Stays` trong authenticator → người dùng thấy "Stayora"; không cần enroll lại |
| Domain/SEO | Khi mua domain: canonical, sitemap, OG URL đổi theo `NEXT_PUBLIC_APP_URL`, không cần sửa code |

## 5. Kiểm chứng

```bash
npx tsc --noEmit && npx eslint . && npx vitest run && npx next build
```

Ảnh chụp + 21 assertion giao diện (desktop/mobile header, footer, title/OG/Twitter, manifest, icon, social card, Host Help, BOS, guides):

```bash
npm run dev
npm run evidence:brand   # cần LD_LIBRARY_PATH trỏ tới thư viện chromium của sandbox
```

Kết quả: `artifacts/brand-stayora/` (`01…09*.png`, `04-social-card.png`, `06-manifest.json`, `results.json`).

### Tiêu đề trang

`layout.tsx` đặt `title.template = '%s · Stayora'`, nên **không** page nào được tự thêm hậu tố thương hiệu vào `metadata.title` (sẽ thành `X | Stayora · Stayora`). Với tiêu đề SEO lấy từ CMS (đã lưu sẵn `… | Stayora`), dùng `stripBrandSuffix()` trong `src/lib/brand.ts` trước khi trả về `title` — đã áp dụng ở `guides/[slug]`.

## 6. Khi có bộ nhận diện mới

Chỗ duy nhất cần sửa cho tên/tagline là `src/lib/brand.ts`; màu nằm trong token Tailwind/hằng số hex hiện tại (`#164E3F`, `#0F392E`, `#FAF8F3`, `#E6B87A`, `#C25E28`) và cần một pass riêng khi có brand book chính thức.
