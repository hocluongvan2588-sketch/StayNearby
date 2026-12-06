# Deploy trước Launch — `stay-nearby.vercel.app` (chưa có domain)

Trạng thái hiện tại: site chạy production trên **Vercel** bằng URL mặc định
`https://stay-nearby.vercel.app`, chưa mua domain, thanh toán vẫn là **sandbox**.
Mục tiêu: site hoạt động bình thường, **Google không lập chỉ mục URL tạm**, và
khi mua domain thì chỉ đổi cấu hình — không sửa code.

Cơ chế bảo mật P9 **giữ nguyên 100%** ở cả hai chế độ (xem §6).

---

## 1. Hai biến quyết định mọi thứ

| Biến | Giai đoạn này | Khi Launch |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | `https://stay-nearby.vercel.app` | `https://vietnomad.com` (domain thật) |
| `SITE_ENV` | `preview` | `live` |

- `NEXT_PUBLIC_APP_URL` là **origin chuẩn** cho sitemap, canonical, return URL
  của Stripe, callback OAuth. Production **bắt buộc có, bắt buộc https** — thiếu
  là mọi trang 500 với dòng
  `NEXT_PUBLIC_APP_URL is required in production` (P9B P1-10, fail-closed).
  Dùng URL Vercel là hợp lệ: guard chỉ chặn thiếu biến hoặc `http://`.
- **Ngoại lệ duy nhất: chạy trên Vercel.** Runtime tự biết origin của nó
  (`VERCEL_URL`), nên quên biến **không làm sập site**: app phục vụ bằng
  `https://<deployment>.vercel.app`, log một dòng `console.error`, và
  `/api/health` trả `appBaseUrlSource: "hosting-fallback"` (preflight
  `--target=production` báo **FAIL** cho tới khi sửa). Origin này là URL hosting
  nên `SITE_ENV` vẫn bị giữ ở `preview`/noindex — không rò rỉ vào Google. Đây là
  lưới an toàn, **không phải cấu hình**: vẫn phải set biến.
  Docker/Cloud Run/VPS không có lưới này (runtime không tự biết origin) → thiếu
  biến là 500 như cũ.
- `SITE_ENV=preview` bật chế độ **noindex toàn site**: `robots.txt` khoá mọi
  đường, mỗi trang có `<meta name="robots" content="noindex, nofollow">`, và
  proxy gắn `X-Robots-Tag` cho mọi response. Đây là **mặc định** khi biến không
  được set, nên kể cả quên cũng không bị Google index URL tạm.
  `SITE_ENV` đọc lúc **runtime** → chỉ cần restart/redeploy, không phải build lại.
  (`NEXT_PUBLIC_SITE_ENV` vẫn được chấp nhận làm tên dự phòng, nhưng biến
  `NEXT_PUBLIC_*` bị nhúng vào bundle lúc build.)

`SITE_ENV=live` **bị bỏ qua** (kèm `console.error` + `/api/health` trả
`indexable: false`) nếu `NEXT_PUBLIC_APP_URL` vẫn là host của hosting
(`*.vercel.app`, `*.onrender.com`, `*.run.app`, localhost…). Nghĩa là: cấu hình
sai không làm sập site — nó chỉ ở lại phía an toàn (noindex). Set `live` + domain
thật cùng lúc, sau khi domain đã trỏ về Vercel.

---

## 2. Cấu hình trên Vercel

**Settings → Environment Variables** (hoặc `vercel env add`) — set cho **cả
Production và Preview**, vì `NEXT_PUBLIC_*` được nhúng vào bundle **lúc build**:

| Biến | Giá trị | Ghi chú |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | `https://stay-nearby.vercel.app` | không có `/` cuối |
| `SITE_ENV` | `preview` | đổi sang `live` khi launch |
| `AUTH_SECRET` | chuỗi random **≥ 32 ký tự** | `openssl rand -base64 48` |
| `DATABASE_URL` | pooler Supabase `:6543` + `sslmode=require` | role `app_rw`, không dùng `postgres` |
| `DB_POOL_MAX` | `3` | mỗi instance serverless |
| `CRON_SECRET` | chuỗi random | bảo vệ `/api/cron/*` |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | `vi` hoặc `en` | |
| `NEXT_PUBLIC_ENABLE_DEMO` | `false` | bật ⇒ hiện "Đăng nhập nhanh tài khoản mẫu" trên popup đăng nhập toàn trang + `/login` + `/register`. Chỉ bật khi DB đã seed tài khoản demo |
| `NEXT_PUBLIC_ENABLE_DEMO_ADMIN` | `false` | công tắc **riêng** cho tài khoản `admin@vietnomad.demo` trong danh sách đăng nhập nhanh. Không có nó thì không bao giờ có 1-click vào admin |
| `ADMIN_MFA_REQUIRED` | để trống (= bật) | đừng tắt trên môi trường thật |
| `LISTING_COMPLETENESS_ENFORCED` | để trống (= bật) | P1-12: listing phải khai diện tích + chi phí |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | **để trống** | để trống ⇒ thanh toán sandbox |
| `VIETQR_BANK_BIN`, `VIETQR_ACCOUNT_NO`, `VIETQR_ACCOUNT_NAME`, `VIETQR_WEBHOOK_TOKEN` | **để trống** | để trống ⇒ QR sandbox |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | theo project | ảnh chỗ ở |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | tuỳ chọn | trống ⇒ email chỉ ghi DB |
| `NEXT_PUBLIC_CONCIERGE_WHATSAPP` | tuỳ chọn | trống ⇒ ẩn nút liên hệ (P1-09, đừng điền số placeholder) |

### 2b. Lấy `DATABASE_URL` thật từ Supabase

1. Supabase → project → **Connect** (góc trên phải) → tab **Transaction pooler**
   (cổng **6543**, dùng cho serverless; *Direct connection* 5432 sẽ làm cạn
   connection khi Vercel scale).
2. Copy URI, dạng:
   `postgresql://postgres.<project-ref>:<PASSWORD>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true`
3. Thay `<PASSWORD>` bằng mật khẩu DB thật, **URL-encode** ký tự đặc biệt:
   `@` → `%40`, `#` → `%23`, `:` → `%3A`, `/` → `%2F`. Sai bước này sẽ ra lỗi
   `TypeError: Invalid URL` hoặc `password authentication failed`.
4. Thêm `&sslmode=require` nếu URI chưa có.
5. Dán **nguyên chuỗi đã thay** vào `DATABASE_URL` trên Vercel (không kèm dấu
   ngoặc kép, không xuống dòng).

> Đừng dán nguyên mẫu tài liệu kiểu
> `postgresql://postgres.[PROJECT-REF]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/...`.
> Dấu `[` `]` không hợp lệ trong URL, và app sẽ **không** tự lùi về PGlite —
> nó báo lỗi rõ ràng và trả 503 thay vì ghi dữ liệu vào `/tmp` (dữ liệu sẽ mất
> sau mỗi cold start).
>
> **Role nào?** Hai lựa chọn, cả hai đều phải là **pooler user** dạng
> `<role>.<project-ref>` (với `postgres` là `postgres.<project-ref>`):
>
> 1. **Nhanh (đang test):** dùng `postgres` — có sẵn, mật khẩu DB ở
>    *Project Settings → Database*. Nhược điểm: superuser-ish, preflight sẽ
>    `FAIL db: application role` khi chạy `--target=production`.
> 2. **Đúng chuẩn (khuyến nghị trước launch):** role `app_rw`
>    (`docs/staging/02-app-role.sql`), chỉ `LOGIN` + `SELECT/INSERT/UPDATE/DELETE`,
>    không DDL. Nếu role đã tồn tại từ trước, chạy 2 câu trong SQL Editor:
>
>    ```sql
>    alter role app_rw with login password '<MAT_KHAU_MANH>';
>    alter role app_rw bypassrls;   -- bắt buộc: 82 bảng bật RLS và không có policy nào cho app_rw
>    ```
>
>    Thiếu `bypassrls` thì app **không báo lỗi** mà đọc ra 0 dòng (site trông
>    như trống). Preflight kiểm tra đúng trường hợp này ở dòng
>    `db: rls readable by app role`.

Sau khi thêm/đổi biến: **Deployments → Redeploy**. Với `NEXT_PUBLIC_APP_URL`
buộc phải build lại (Next nhúng biến `NEXT_PUBLIC_*` vào bundle); `SITE_ENV` chỉ
cần runtime mới.

CLI tương đương:

```bash
vercel env add NEXT_PUBLIC_APP_URL production   # https://stay-nearby.vercel.app
vercel env add SITE_ENV production              # preview
vercel env add AUTH_SECRET production
vercel env add DATABASE_URL production
vercel env add CRON_SECRET production
vercel --prod                                   # redeploy
```

> Nếu đang deploy bằng Docker/Cloud Run: `NEXT_PUBLIC_*` phải có **trong lúc
> build image** (`--build-arg`) **và** lúc chạy; thiếu lúc chạy sẽ gặp lại đúng
> lỗi `NEXT_PUBLIC_APP_URL is required in production`.

---

## 3. Kiểm tra sau khi deploy (2 phút)

```bash
BASE=https://stay-nearby.vercel.app

# 1) App sống, DB migrated, đúng chế độ
curl -s $BASE/api/health | python3 -m json.tool
#   → status ok · schema migrated · siteEnv "preview" · indexable false
#     · paymentGateway "sandbox" · appBaseUrlSource "env"
#   appBaseUrlSource khác "env" ⇒ NEXT_PUBLIC_APP_URL chưa có ở runtime
#   (app đang tự lùi về origin của deployment) → set biến rồi redeploy.

# 2) robots.txt khoá toàn bộ
curl -s $BASE/robots.txt
#   → User-Agent: *
#     Disallow: /

# 3) Header noindex cho mọi asset
curl -sI $BASE/ | grep -i x-robots-tag
#   → x-robots-tag: noindex, nofollow, noarchive

# 4) Trang chủ trả 200 + meta robots noindex
curl -sI $BASE/ | head -1                       # HTTP/2 200
curl -s $BASE/ | grep -o '<meta name="robots"[^>]*>'
#   → <meta name="robots" content="noindex, nofollow, nocecache…"/
```

Muốn Google “quên” nhanh hơn trong lúc thử: **Search Console → URL Inspection →
Request removal** cho `stay-nearby.vercel.app` (không bắt buộc, vì site chưa
từng được submit sitemap).

---

## 4. Thanh toán sandbox trong giai đoạn này

Chế độ thanh toán **không** phụ thuộc `NODE_ENV`, chỉ phụ thuộc khoá nhà cung cấp
(`src/modules/payments.ts`):

| Provider | Có khoá? | Mode |
| --- | --- | --- |
| Stripe | không có `STRIPE_SECRET_KEY` | `sandbox` — session giả, nút xác nhận sandbox |
| Stripe | có key `sk_test_…` | `live` theo nghĩa “gọi API thật”, nhưng tiền là tiền test của Stripe |
| VietQR | thiếu `VIETQR_BANK_BIN`/`VIETQR_ACCOUNT_NO` | `sandbox` — QR sinh từ `/api/payments/sandbox-qr` |
| VietQR | đủ bank info | QR ngân hàng thật + webhook SePay/Casso |

Giai đoạn trước launch: **để trống cả hai nhóm** ⇒ toàn bộ luồng vẫn chạy hết
(quote → booking → payment → xác nhận → success), chỉ khác là không có tiền thật
đi đâu. UI đã hiện nhãn `SANDBOX` / `Xác nhận thanh toán (Sandbox)`.

**Sandbox chỉ là sandbox khi nền tảng chưa có cách nào thu tiền thật**
(quyết định 2026-12-06). Trước đó mode được quyết định *theo từng provider*, nên
chỉ cần bật VietQR mà chưa bật Stripe là khách chọn Stripe vẫn nhận được một giao
dịch `sandbox` và tự bấm xác nhận — đặt phòng, hoặc mua thẻ hội viên, mà không
mất đồng nào, ngay bên cạnh luồng đang thu tiền thật. Hai chốt chặn:

- `createGatewayCheckoutSession` **từ chối** provider chưa được cấu hình khi đã có
  ít nhất một gateway live (lỗi `CONFLICT`, bản dịch tiếng Việt trong
  `src/lib/error-copy.ts`). Không có đường lùi âm thầm xuống sandbox.
- `confirmSandboxTransaction` **từ chối** mọi giao dịch sandbox ngay khi có một
  gateway live, kể cả giao dịch được tạo từ trước lúc bật.

Hệ quả vận hành: bật `VIETQR_*` (hoặc `STRIPE_SECRET_KEY`) là **tắt luôn chế độ
demo** của toàn bộ luồng tiền. Muốn demo tiếp thì xoá biến — xem §Xử lý sự cố.

Đừng dùng `sk_live_…` ở URL tạm: webhook và return URL sẽ trỏ về domain tạm.

---

## 5. OAuth (Google / Apple) với domain tạm

Nếu bật đăng nhập xã hội ngay bây giờ, callback phải trùng origin hiện tại:

- Google → *Authorized redirect URI*:
  `https://stay-nearby.vercel.app/api/auth/oauth/google/callback`
- Apple → *Return URL*:
  `https://stay-nearby.vercel.app/api/auth/oauth/apple/callback`
- Và set `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (hoặc bộ Apple) trên Vercel.

Để trống các biến này cũng an toàn: nút social vẫn hiện nhưng inactive.
Khi launch, **thêm** URI domain thật vào cùng client (đừng xoá URI cũ ngay, để
rollback còn dùng), rồi mới gỡ sau khi ổn định.

---

## 6. P9 vẫn nguyên — chỉ khác chính sách crawler

| Cơ chế | Preview | Live |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` bắt buộc + https (P1-10) | ✅ | ✅ |
| `AUTH_SECRET` mạnh, không fallback (P9A) | ✅ | ✅ |
| Admin MFA mặc định bật (P1-06) | ✅ | ✅ |
| Quote token + `acceptedPolicy` + snapshot, `409 QUOTE_CHANGED` | ✅ | ✅ |
| P1-12 gate diện tích/chi phí, RLS, rate limit, CSP | ✅ | ✅ |
| `robots.txt` / meta robots / `X-Robots-Tag` | **noindex toàn site** | index, trừ `/admin` `/api` `/dashboard` `/host` `/login` `/register` |
| Sitemap | vẫn sinh nhưng **không** được robots quảng bá | có trong robots.txt |

Không có môi trường staging riêng, không thêm service: chỉ một cờ trong config
(`src/lib/config.ts` → `resolveSiteEnv`), policy ở `src/lib/seo.ts`.

---

## 7. Checklist khi mua domain chính thức

1. Trỏ domain về Vercel (A/CNAME theo hướng dẫn của Vercel) → chờ SSL `Active`.
2. Vercel → Environment Variables:
   - `NEXT_PUBLIC_APP_URL = https://vietnomad.com`
   - `SITE_ENV = live`
3. Redeploy **Production**.
4. Kiểm tra: `curl -s https://vietnomad.com/robots.txt` (có `Allow: /` + `Sitemap:`),
   `curl -sI https://vietnomad.com/ | grep -i x-robots-tag` (không còn header),
   `/api/health` → `siteEnv: live`, `indexable: true`.
5. Search Console: thêm property domain, submit `https://vietnomad.com/sitemap.xml`.
6. OAuth: thêm redirect URI domain thật (Google/Apple), cập nhật `NEXT_PUBLIC_APP_URL`.
7. Thanh toán thật: `STRIPE_SECRET_KEY=sk_live_…`, `STRIPE_WEBHOOK_SECRET`,
   cập nhật endpoint webhook `https://vietnomad.com/api/webhooks/stripe`, và
   `VIETQR_*` + `VIETQR_WEBHOOK_TOKEN` nếu dùng chuyển khoản.
8. Gửi email: verify domain gửi trong Resend, đổi `RESEND_FROM_EMAIL`.
9. Giữ `stay-nearby.vercel.app` redirect 301 → domain mới (Project → Domains →
   thêm domain cũ, chọn “Redirect to primary”). Sau đó mới xoá URI OAuth cũ.

## 8. Rollback

Sự cố sau khi launch (index nhầm, domain lỗi): đặt lại
`SITE_ENV=preview` → restart/redeploy. Site vẫn chạy, chỉ mất index.
URL tạm `stay-nearby.vercel.app` có thể dùng lại làm preview bất cứ lúc nào.

---

## 9. Lỗi thường gặp

| Triệu chứng | Nguyên nhân | Cách sửa |
| --- | --- | --- |
| Mọi trang 500, log `NEXT_PUBLIC_APP_URL is required in production` | thiếu biến ở runtime (Docker/Cloud Run/VPS, hoặc Vercel không có `VERCEL_URL`) | set biến + redeploy |
| Site chạy nhưng `/api/health` báo `appBaseUrlSource: "hosting-fallback"` | thiếu `NEXT_PUBLIC_APP_URL` trên Vercel — app tự lùi về origin của deployment để không sập | set biến + redeploy (preflight `--target=production` còn FAIL tới khi sửa) |
| Log `must be an https URL in production` | giá trị `http://` hoặc có khoảng trắng | sửa thành `https://…` |
| Mọi trang 500, log `AUTH_SECRET is required in production` | thiếu biến ở runtime — đây là lỗi **kế tiếp** ngay sau khi sửa `NEXT_PUBLIC_APP_URL` | `openssl rand -base64 48` → set biến + redeploy |
| Mọi trang 500, log `Database is not migrated` | schema chưa chạy migration | `npm run db:migrate` (hoặc migration step trong pipeline deploy) |
| Log `SITE_ENV must be "preview" or "live"` | gõ sai (`launch`, `prod`…) — site vẫn chạy nhưng ở preview | sửa đúng một trong hai giá trị |
| Log `SITE_ENV=live ignored: … hosting/local origin` | bật `live` khi `NEXT_PUBLIC_APP_URL` còn URL Vercel | đổi sang domain thật rồi build lại |
| `/api/health` báo `indexable: false` dù đã set `live` | kiểm tra 2 dòng trên | sửa nguyên nhân rồi restart |
| Đổi `SITE_ENV` mà site không đổi | service chưa restart (Vercel: redeploy) | restart/redeploy |
| Đổi `NEXT_PUBLIC_APP_URL` mà sitemap vẫn domain cũ | `NEXT_PUBLIC_*` inline lúc build | build lại + redeploy |
| Sitemap vẫn chứa domain cũ | `NEXT_PUBLIC_APP_URL` cũ | sửa biến + redeploy |
| Thanh toán ra QR ngân hàng thật | đã set `VIETQR_*` | xoá biến nếu muốn sandbox |
