# Content voice standard

Owner decision 2026-12-06. This standard applies to all content written from
this date on: guest and host UI copy in both languages, CMS articles and
guides, destination and stay pages, emails, admin-written copy, and every
draft the CMS AI writer produces. Content written before this date keeps its
current wording until the owner schedules a migration pass.

## 1. Language style

- Reference how Airbnb and Booking.com write. Reference, never copy.
- Natural, clear, professional, easy to understand.
- Write as an operated international stay platform, not as a startup
  presenting an idea.
- Short sentences. One point per sentence. Information over decoration.
- Write from the user's point of view and need.
- No ornamental prose to manufacture emotion.
- Do not join clauses with em dashes. Use a period or a comma. An em dash as a
  label separator ("Write a review — Tay Ho Jade Lake Residence") is fine.

## 2. AI voice removal

Banned phrases, Vietnamese, verbatim from the owner:

- Kiến tạo trải nghiệm.
- Nâng tầm cuộc sống.
- Mở khóa những trải nghiệm mới.
- Khám phá hành trình của riêng bạn.
- Đắm mình trong không gian sống.
- Nơi công việc và cuộc sống giao hòa.
- Không chỉ là chỗ ở, mà còn là...
- Hơn cả một nơi lưu trú.
- Tái định nghĩa trải nghiệm lưu trú.
- Kết nối, khám phá và tận hưởng theo cách của bạn.

The same ban holds in English and in spirit: "craft experiences", "elevate
your life", "unlock new experiences", "discover your own journey", "immerse
yourself in the space", "where work and life meet", "more than just a place to
stay", "redefine your stay", "connect, explore and enjoy your way".

- No slogan for a section, a feature, or a page.
- No padding to fill layout. If there is nothing to say, say nothing.
- Carried over from the standing copy laws: no invented data and no
  unverifiable superlatives ("#1", "số 1", "the best") in any surface.

## 3. What good looks like

Every sentence must answer one question: what does the user now know or do?
Calibration pairs in the standard's own voice:

- Weak: "Vietnam's #1 oceanfront nomad hub with fiber Internet and 10-minute
  commutes." Strong: "Weekly and monthly stays near My Khe beach and the An
  Thuong neighborhood in Da Nang."
- Weak: "Phố cổ đèn lồng giao hòa cùng biệt thự vườn lúa xanh." Strong: "Chỗ
  ở tuần và tháng giữa phố cổ Hội An và đồng lúa Cẩm Châu, cách sân bay Đà
  Nẵng 35 phút."
- Weak: "Approved — waiting for the guest to confirm and pay the platform
  fee." Strong: "Approved. Waiting for the guest to confirm and pay the
  platform fee."

Facts survive every rewrite. Adjectives do not.

## 4. Where the standard is enforced

- The CMS AI writer prompt in `src/modules/ai-gateway.ts` carries the style
  rules and the cliché ban, so generated drafts arrive compliant.
- Every pull request that touches copy is reviewed against sections 1 and 2.
  When a string must change in one language, it changes in both.
- Legacy content (written before 2026-12-06) is migrated in a separate pass
  when the owner schedules it. Until then, new copy next to old copy follows
  this standard, and the old copy stays untouched.
