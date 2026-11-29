# Production Readiness Checklist

Sổ theo dõi các điểm phải xử lý trước khi vận hành chính thức. Không phải danh sách tính năng.
Mỗi dòng ghi rõ trạng thái, phụ thuộc và phase dự kiến, để không có hạng mục nào bị bỏ quên khi deploy.

Cập nhật lần cuối: P4.

## 1. Scheduler và retry (từ P3)

| # | Hạng mục | Hiện trạng | Rủi ro nếu bỏ qua | Cách xử lý | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| S1 | Cron chỉ chạy daily (Hobby) | Mốc rơi sau 02:15 UTC bị trễ tới 23,3 giờ (đo thực tế ở P3) | Khách nhận nhắc nhận phòng / trả phòng muộn, giảm giá trị chăm sóc | Đổi `vercel.json` sang hourly khi lên gói trả phí. Không sửa code, sweep đã idempotent và có claim | Tạm chấp nhận ở môi trường phát triển, chặn go-live |
| S2 | Cửa sổ gửi mốc (windowHours) | Đã có, mốc quá hạn thành `expired`, không gửi muộn | Nếu cấu hình window quá hẹp trên production thì nhiều mốc bị `expired` | Rà lại bảng window ở P3 trước go-live, đối chiếu giờ địa phương từng thị trường | Chờ rà |
| S3 | Retry provider email | 5 phút, 30 phút, tối đa 3 lần, sau đó `failed` và hiện ở Admin | Hộp thư khách mất thông báo nghiệp vụ nếu provider lỗi kéo dài | Theo dõi tab Delivery Issues; bật cảnh báo khi số `failed` trong 24 giờ vượt ngưỡng | Chờ cấu hình cảnh báo |
| S4 | Kênh gửi | Hiện chỉ email (Resend hoặc ghi DB khi chưa có key) | Khách ít đọc email có thể bỏ lỡ mốc nhận phòng | Bổ sung kênh phụ (Zalo/WhatsApp) sau khi có pháp lý và mẫu tin | Ngoài phạm vi P1-P6 |
| S5 | Chống gửi trùng khi mở rộng hạ tầng | Dedupe key + claim `pending AND attempts < 3` ở DB | Hai worker chạy song song có thể gửi 2 lần nếu bỏ claim | Giữ claim trong mọi scheduler mới, không đổi sang queue ngoài khi chưa load test | Đã có biện pháp, cần test tải trước go-live |
| S6 | Ưu tiên khi một lượt có nhiều mốc | Nghiệp vụ không bao giờ bị suppress; chăm sóc và gợi ý nhường chỗ, lý do lưu ở `last_error` | Nếu đảo logic này, thông báo quan trọng có thể bị bỏ | Có test riêng ở P3, phải giữ khi refactor | Đã chốt |

## 2. Dữ liệu và migration

| # | Hạng mục | Hiện trạng | Cách xử lý | Trạng thái |
| --- | --- | --- | --- | --- |
| D1 | Migration 0018, 0019 | Chỉ chạy local | Review DDL, backup, apply theo cửa sổ bảo trì, có rollback plan | Chờ duyệt |
| D2 | Dữ liệu demo | Chỉ tồn tại trong seed và script local | Không chạy script demo trên production | Đã tách |
| D3 | Ảnh bên thứ ba | Đã ghi cờ ở báo cáo trước | Thay bằng ảnh có license trước go-live | Chờ |

## 3. Tài khoản và tích hợp

| # | Hạng mục | Hiện trạng | Cách xử lý | Trạng thái |
| --- | --- | --- | --- | --- |
| I1 | Google / Apple OAuth | Có scaffold, thiếu credentials | Anh cung cấp credentials, kiểm tra redirect URI production | Chờ |
| I2 | Resend API key và domain gửi | Chưa cấu hình trên production | Xác thực domain, kiểm tra SPF/DKIM, gửi thử tới Gmail/Outlook | Chờ |
| I3 | `CRON_SECRET` | Dev để trống, production phải đặt | Đặt secret, kiểm tra request không có Bearer bị 401 | Chờ |

## 4. Vận hành

| # | Hạng mục | Cách xử lý | Trạng thái |
| --- | --- | --- | --- |
| O1 | Admin xử lý giao dịch lỗi | Dùng tab Delivery Issues + Retry, có audit | Đã có công cụ |
| O2 | Phân quyền Guest/Host/Admin | Regression test ở từng phase, bổ sung test phân quyền khi thêm route | Đang làm |
| O3 | Backup dữ liệu | Chốt lịch backup và thử restore trước go-live | Chờ |

## 5. Hiệu năng

| # | Hạng mục | Cách xử lý | Trạng thái |
| --- | --- | --- | --- |
| P1 | Sweep journey theo số booking | Giới hạn 200 booking mỗi lượt, 100 row mỗi lượt gửi; đo lại khi có trên 500 booking đang hoạt động | Chờ đo tải |
| P2 | Dashboard host nhiều chỗ ở | Đo thời gian tải khi một chủ có trên 20 chỗ, bổ sung index nếu cần | Chờ đo tải |
