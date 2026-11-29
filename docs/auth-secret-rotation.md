# AUTH_SECRET — cấu hình, xoay vòng, vô hiệu hoá phiên cũ

Tài liệu này là runbook cho P9A (finding P0-04). Không chứa bí mật thật.

## 1. Quy tắc

| Môi trường | `AUTH_SECRET` | Hành vi |
| --- | --- | --- |
| `production` | thiếu | **Fail closed**: `/api/health` trả lỗi, mọi thao tác ký/kiểm cookie ném lỗi `AUTH_SECRET is required in production`. App không phục vụ được khách. |
| `production` | yếu (< 32 ký tự, hoặc chứa `dev-secret` / `changeme` / `example` / `placeholder`) | **Fail closed** với thông báo "too weak for production". |
| `production` | ≥ 32 ký tự ngẫu nhiên | Dùng làm khoá HMAC-SHA256 cho cookie `vietnomad_session`. |
| dev / test | thiếu | Sinh ngẫu nhiên một lần, lưu ở `.data/.auth-secret-dev` (đã git-ignore), quyền `0600`. **Không có fallback hardcode trong source.** |

Cookie: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` khi URL công khai là `https` hoặc chạy trên Vercel, TTL 14 ngày.

Sinh khoá: `openssl rand -base64 48`.

## 2. Xoay vòng khoá (không đăng xuất toàn bộ khách)

1. Sinh khoá mới, thêm vào secret store của môi trường (Vercel/Supabase/…). **Không commit, không gửi qua chat/log.**
2. Deploy với khoá mới. Mọi cookie cũ lập tức không hợp lệ (chữ ký khác) → khách phải đăng nhập lại. Chấp nhận được khi khoá bị lộ.
3. Nếu muốn **giữ** phiên cũ vài ngày trong khi vẫn đổi khoá: chưa hỗ trợ nhiều khoá song song — chọn một trong hai: (a) chấp nhận đăng xuất toàn bộ, hoặc (b) đợi cửa sổ bảo trì.

## 3. Vô hiệu hoá phiên cũ mà không đổi khoá

Đặt `AUTH_SESSIONS_VALID_FROM` (ISO 8601 hoặc epoch giây/ms). Mọi token có `iat` **trước** mốc này bị từ chối, kể cả khi chữ ký vẫn đúng. Dùng khi:

- một thiết bị bị mất / cookie bị lộ cho một tài khoản;
- vừa đổi quyền admin của một người;
- vừa nghi ngờ khoá cũ bị lộ nhưng chưa kịp deploy khoá mới.

Ví dụ: `AUTH_SESSIONS_VALID_FROM=2026-12-01T00:00:00Z`.

Quy trình khuyến nghị khi bị lộ khoá:

1. Đặt `AUTH_SESSIONS_VALID_FROM=<now>` (chặn toàn bộ phiên hiện có).
2. Sinh `AUTH_SECRET` mới, deploy.
3. Sau khi xác nhận mọi phiên mới hoạt động, xoá `AUTH_SESSIONS_VALID_FROM` ở lần deploy kế tiếp (không bắt buộc — giữ lại cũng vô hại).

## 4. Kiểm tra sau deploy

```bash
curl -sS https://<host>/api/health   # 200 + {"status":"ok"}
```

Nếu trả `503/500` kèm "AUTH_SECRET is required in production" → biến chưa được set ở môi trường đang chạy (không phải ở máy build).

## 5. Bài test tự động

`tests/p9a-auth-secret.test.ts` giữ các bảo đảm sau (chạy trong CI):

- production thiếu `AUTH_SECRET` → `assertAuthSecretReady()` ném lỗi;
- production với khoá yếu → ném lỗi;
- production với khoá mạnh + URL https → cookie `Secure`;
- source không chứa fallback hardcode (`process.env.AUTH_SECRET || '...'`);
- `AUTH_SESSIONS_VALID_FROM` từ chối token cũ, chấp nhận token mới;
- token ký bằng khoá khác / payload bị sửa → bị từ chối.
