# Promotion lifecycle — what should happen when a paid campaign cannot be delivered

Status: **proposal, waiting for the owner's decision.** Recorded 2026-12-06.

Nothing in this document is implemented. The detection half is live and the
money half is deliberately not: since 2026-12-06 the platform *looks* at every
running campaign every day and says out loud when one cannot be delivered
(migration `0039_promotion_delivery_alerts.sql`,
`src/modules/promotion-integrity.ts`, cron `/api/cron/promotion-integrity`,
`POST /api/admin/promotions/audit`), but an alert changes no campaign. It does
not pause it, does not extend it, does not refund it. Those are the decisions
below, and they wait for approval because each one moves a host's money or a
host's inventory without a human in the room.

The question this document answers, in the owner's words from the review of
2026-12-06: *chuyện gì xảy ra khi chỗ ở bị ẩn, bị hạ, hoặc nền tảng tự đổi
điều kiện bán giữa chừng chiến dịch?*

---

## 1. What is true today (verified in code, not intended behaviour)

| Situation | What happens now | Where |
|---|---|---|
| Host pauses / archives / unpublishes the listing mid-campaign | The campaign keeps running. It keeps its slot, keeps burning paid days, and shows nothing to guests. Nobody is told. | `catalog.ts` filters `s.status = 'live'`; nothing touches `stay_sponsorships` |
| Moderation suspends the listing | Same as above. The campaign continues to consume a paid slot for a listing that is off the marketplace. | `0006_admin_bos.sql` statuses `suspended / limited / rejected` |
| Listing has 0 rooms or nothing listed for sale | Same. The card cannot be served, the campaign still runs. | `searchStays` requires a listed package |
| Admin switches a placement off, sets its slots to 0, or narrows its city scope | Campaigns already sold on that placement keep running and keep being paid for, with no surface to appear on. The admin UI does not warn that N paid campaigns are stranded. | `platform-settings.ts` config, `sponsorships.ts` gates only at sale time |
| The platform fails to apply a campaign to a surface it should serve | Undetectable before 2026-12-06. Now detected and reported as `campaign_not_applied` / `platform_error`. | `promotion-integrity.ts` |
| Listing is live and promotable but sold out for the dates a guest searched | The campaign still delivers: the card is served and labeled `Tài trợ`. This is correct and should stay correct. | undated surface probe |
| Host asks to stop a campaign they paid for | No path. An admin can cancel it (`PATCH /api/admin/promotions/:id`), which frees the slot, and no money comes back. | `sponsorships.ts` `cancelSponsorship` |
| Money captured, activation never ran (crash between gateway confirm and DB write) | The campaign stays `pending_payment` forever while the payment row says `paid`. Today that is found only by a human reading the admin panel. | `payments.ts:1128` → `activateSponsorship` |
| Unpaid order left in the cart | Holds its slot for 60 minutes, then is released and cancelled automatically. **Already decided and implemented.** | `OCCUPIES_SLOT_SQL`, `releaseLapsedOrders` |

The money a stranded campaign wastes is not abstract. At the terms in force
(`platform_settings` key `promotion`):

| Package | Price | Day rate (`price / days`) |
|---|---|---|
| 7 days | 990.000 VND | 141.428 VND/day |
| 14 days | 1.790.000 VND | 127.857 VND/day |
| 30 days | 2.990.000 VND | 99.666 VND/day |

A 30-day campaign stranded on day 2 wastes 28 days ≈ **2.790.000 VND** of a
host's marketing budget and one of the placement's slots — a slot the doctrine
caps at one per four live listings, so it is also inventory nobody else can buy.

---

## 2. The principle I propose

**Whoever caused the non-delivery carries its cost.** Three causes, three
consequences:

1. **The host caused it** (unpublished, sold the rooms, deleted the packages):
   the clock stops, the days are kept for later, nothing is refunded. The host
   gets their value back, the platform does not pay for the host's decision.
2. **Moderation caused it** (a violation the host committed): the clock stops
   and the days are *not* kept — a listing taken down for a violation cannot
   bank advertising value while it is down. If the decision is later
   overturned, the days come back.
3. **The platform caused it** (placement closed, scope narrowed, our own fault
   in serving): the host is made whole — days added, or money back if days
   cannot be given. This is the only case where money leaves the platform, and
   it should never need the host to ask.

Two rules that hold in every case:

- **No silent action.** Every pause, extension, credit or refund is written to
  the campaign, to the admin audit log, and told to the host in both languages.
- **No automatic payout.** Days and credits may be automatic. Money leaving the
  platform is always approved by a human in the admin console (see §5).

---

## 3. Case-by-case proposals

### A. Host takes the listing off the market (`host_stopped_showing`)

**Proposed rule:** the campaign pauses the moment the daily check sees it, the
clock stops, and it resumes by itself when the listing is live again. The end
date moves out by exactly the paused time. A pause lasts at most **14 days**;
after that the campaign ends with the unused days kept as a **credit** the host
can spend on a later campaign (no cash back).

Why 14: long enough for a real renovation or a family month, short enough that
a placement slot is not held hostage. The slot is released on pause, so the
surface keeps selling while the host is away — a paused campaign is not an
occupied slot.

What it needs: `status = 'paused'` in the campaign CHECK constraint,
`paused_at`, `resume_deadline`, `paused_seconds` columns; the pause/resume
transition inside the placement advisory lock so a resume cannot oversell the
placement; `campaignPhase` learns a `paused` phase; the host console shows
"Đang tạm dừng — còn N ngày, sẽ tự chạy lại khi chỗ ở được đăng".

Alternative if the owner prefers simplicity: **no pause at all**, only the
alert that exists today. Cheapest, and honest, but the host pays for days they
cannot use and will say so.

### B. Moderation takes the listing down (`suspended_for_violation`)

**Proposed rule:** the campaign pauses, the slot is released, and the days do
**not** accumulate as credit. If moderation restores the listing, the campaign
resumes with the remaining days intact. If the suspension stands until the
campaign's original end date, the campaign ends and the host keeps nothing —
with the moderation reason printed on the campaign so the host can appeal the
listing decision, not the campaign.

Why: a host who broke the rules should not be able to store advertising value
in the platform while the listing is down. But taking away days they already
paid for *and* refusing to resume them after the listing is restored would be
a second punishment for one violation.

What it needs: the same pause columns as A, plus a flag
`pause_reason ∈ ('host', 'moderation', 'platform')` because the three reasons
behave differently on resume, and a hook in the admin status transition
(`listing-lifecycle.ts`) so restoring a listing resumes its campaigns in the
same transaction.

### C. Nothing on sale (`no_room_or_package`)

**Proposed rule:** treated exactly like A — the host's own doing, pause with
the clock stopped, 14-day limit, then credit. A host who unlists every package
has stopped selling; the campaign has nothing to advertise, and the days are
theirs to use later.

Edge worth stating: a host who unlists packages *because* the campaign brought
bookings they cannot fulfil is a service problem, not a promotion problem, and
should be handled by moderation (case B), not by this rule.

### D. The platform changes the terms mid-campaign (`placement_discontinued`, `placement_scope_changed`)

**Proposed rule:** the platform may not strand a paid campaign. When an admin
switches a placement off, sets its slots to 0, or narrows its city scope, the
console must show, *before* saving, how many running paid campaigns that change
strands and what they are worth in unused days. Saving then does one of two
things, chosen by the admin at that moment:

1. **Move** the campaigns to an equivalent placement (same day rate, same
   remaining days) — needs the host's consent, so it becomes a proposal the
   host accepts in one click; or
2. **Credit** the unused days: `floor(price_vnd / days) × unused_days`, spent
   on any future campaign, no cash movement.

If the admin does neither, the change is refused. A commercial decision made in
the admin console must not silently break a contract already sold.

What it needs: the delivery audit already computes the facts; this adds a
pre-save impact preview in `PUT /api/admin/promotions` (reuse
`auditCampaignDelivery` scoped to the placement) and a `promotion_credits`
ledger (host, amount_vnd, reason, granted_by, expires_at, spent_on).

Note on rounding: `floor(price/days) × unused_days` never exceeds what was
paid. For a 7-day package stranded after 2 days that is 5 × 141.428 =
**707.140 VND** of the 990.000 paid; the 28.570 VND remainder of the used days
stays with the platform. I propose we keep the floor rule and state it in the
host-facing terms rather than inventing a rounding that can refund more than
was taken.

### E. The platform's own fault (`campaign_not_applied`, `platform_error`)

**Proposed rule:** day-for-day compensation, automatic. Every calendar day the
check finds the campaign undelivered for a platform reason adds one day to the
campaign's end date, up to the remaining paid days, and the host is told once
per incident, not once per day. If the fault lasts longer than the campaign has
days left, the rest becomes a credit.

Why automatic: this is the one case where asking the host to notice and complain
inverts the burden. The platform broke its own promise and has the evidence.

The evidence rule matters, because "we think it was broken" is not good enough
to move a host's end date. Proposed proof, both cheap:

- `attribution_events` has **zero** `ad_impression` rows for that campaign on
  that day, while the campaign was inside its window and the placement was
  enabled — the platform already stores exactly this;
- the daily alert row for that campaign and day carries a platform cause.

What it needs: a per-day delivery record, because today's alert table counts
*occurrences*, not *days*. Proposed: `promotion_delivery_days (sponsorship_id,
day DATE, delivered BOOLEAN, cause TEXT)` written by the same cron — one row
per running campaign per day. That table also becomes the honest basis for any
future "we delivered N of your 30 days" statement, and for the refund maths in
D and E. Without it, an extension is a guess.

### F. The listing is sold out

**Proposed rule: nothing changes, and this is written down so nobody "fixes" it
later.** A live listing with rooms and packages on sale is deliverable even if
every near date is booked: the guest sees the sponsored card, clicks it, and
may book another date or write to the host. The check probes the surface
*without dates* for exactly this reason, and `tests/promotion-delivery-integrity.test.ts`
holds the behaviour in place ("sold out is not broken").

The open question for the owner, not a defect: should a campaign that has been
sold out for many consecutive days be *told* to the host as advice ("your
promotion is running while nothing is bookable — 0 impressions converted")? I
recommend yes as a **notice inside the host console**, never as an alert, never
as a pause. It is the same fact seen from the host's side, and it is the kind
of thing that makes a host renew.

### G. The host wants out (`cancelSponsorship`)

**Proposed rule:** a host may cancel a running campaign at any time. Used days
are not refunded. Unused days become a credit under the same floor rule as D,
**except** in the first 24 hours after activation, where I propose a full cash
refund (a cooling-off window consistent with the booking side's
`refund_type = 'cooling_off'`).

Why a cooling-off window: the host pays before seeing any result, and the first
day is when a mistaken purchase is most likely. It is also the cheapest
goodwill the platform can buy — a 24-hour window on a 7-day package risks at
most 990.000 VND, and only for a host who would otherwise be unhappy in public.

What it needs: a host-facing cancel button (does not exist), the credit ledger
from D, and — for the cash part — the refund rail in §5, which does not exist
yet.

### H. Money captured, campaign never activated

**Proposed rule:** reconciliation, not policy. A daily job compares
`payment_transactions (purpose = 'stay_sponsorship', status = 'paid')` with
campaigns still `pending_payment`; any mismatch is activated immediately (the
payment is the authority) and written to the admin audit log. If activation is
impossible — the listing was deleted — it becomes an alert for a human and a
refund proposal.

This is a correctness hole rather than a lifecycle question, and it is the one
item here I would build first: it is small, it cannot over-refund, and today it
fails silently.

---

## 4. What must never be automatic

- Any movement of money out of the platform (a cash refund) — always a human
  approval in the admin console with a reason that is stored.
- Cancelling a campaign the host paid for. Pause, extend and credit are
  reversible; cancellation is not.
- Changing a listing's status because of a campaign. The promotion module
  observes the marketplace; it does not govern it.
- Extending a campaign beyond the placement's own slot capacity, or beyond the
  doctrine ceiling of one paid slot per four live listings. An extension that
  oversells the surface trades one broken promise for another.
- Hiding an undelivered campaign from the host's own console. The host sees
  what the platform sees, including the platform's fault.

---

## 5. What exists to build on, and what does not

**Exists**

- `payment_transactions.status = 'refunded'` and `refunded_at` — the ledger can
  already *say* a refund happened (`payments.ts:873`, used for a booking
  inventory conflict).
- `refund_requests` with a full approval workflow (`requested → approved →
  processing → completed / rejected`), `amount_vnd`, `reason`, `evidence_urls`,
  `decision_note`.
- The delivery audit, the alert table, the daily cron, the host and admin
  notification paths, and the per-placement advisory lock that makes any change
  to a campaign safe against a concurrent sale.

**Does not exist — and this is the real cost of every cash option above**

- `refund_requests.booking_id` is `NOT NULL`, so the workflow table cannot hold
  a promotion refund. Either it becomes nullable with a `promotion_id`, or a
  sibling table is added. One migration either way.
- `refund_type` has no promotion value (`cooling_off`, `policy_cancellation`,
  `wifi_mismatch`, `dispute_settlement`, `admin_goodwill`). Adding
  `platform_not_delivered` and `host_cooling_off` is a one-line CHECK change.
- **No gateway refund call.** Nothing in the codebase asks Stripe or VietQR to
  return money; `refunded` is a bookkeeping state. So every cash refund in this
  document means a human sending a bank transfer and recording it. That is
  workable at today's volume (`stay_sponsorships` has 0 rows in production) and
  unworkable at scale — which is the argument for making **credits** the default
  remedy and cash the exception.
- No credit ledger, no per-day delivery record, no host-facing cancel button.

**Recommended build order, if the owner approves the direction**

1. **H — payment reconciliation.** Small, silent-failure fix, no policy risk.
2. **E — per-day delivery record + automatic day-for-day extension on platform
   fault.** No money moves; the host is made whole in days; it uses evidence we
   already store.
3. **D — pre-save impact preview in the admin console.** Stops new stranding at
   the source, before any remedy is needed.
4. **A/B/C — pause and resume with the clock stopped.** The largest piece:
   migration, phase model, host console copy, moderation hook.
5. **Credits ledger (D, A, G).** Needs the credit table and a host-facing place
   to spend it.
6. **G cash refund + refund rail (nullable `booking_id`, new `refund_type`s,
   admin approval screen).** Last, because it is the only step that moves money
   and the only one that needs a human process behind it.

---

## 6. Decisions needed from the owner

Answer yes/no (or pick a variant) and I will implement in the order above.
Nothing here is built until these are answered.

1. **A/B/C — pause instead of burn.** When a listing cannot be shown, the
   campaign pauses and the clock stops. Agree? Pause limit **14 days**, then
   unused days become a credit rather than a refund. Agree with 14?
2. **B — moderation.** Days paused for a violation are *not* banked as credit;
   they return only if the listing is restored. Agree?
3. **D — platform changes terms.** An admin may not save a placement change
   that strands running paid campaigns without choosing move or credit first.
   Agree? (This makes the admin console stricter than it is today.)
4. **D/E remedy form.** Unused days are returned as **credits** (floor day-rate
   × days), not cash. Agree?
5. **E — automatic extension on our fault.** Day-for-day, automatic, evidenced
   by zero recorded impressions plus a platform-cause alert. Agree?
6. **F — sold out.** A sold-out listing keeps delivering and keeps its days;
   the host gets advice, not an alert. Agree?
7. **G — host cancel.** Host may cancel; used days are not refunded; first 24
   hours after activation get a full cash refund. Agree with the 24-hour
   cooling-off, given that cash refunds are manual bank transfers today?
8. **H — reconciliation.** A paid-but-never-activated campaign is activated
   automatically and audit-logged. Agree?
9. **Build order.** H → E → D → A/B/C → credits → cash refund rail. Agree, or
   re-order?

---

## Tóm tắt cho chủ sàn (tiếng Việt)

Hiện trạng: chiến dịch đã thanh toán vẫn chạy và vẫn trừ ngày khi chỗ ở bị ẩn,
bị hạ, hoặc khi nền tảng đổi điều kiện bán giữa chừng. Từ 2026-12-06 hệ thống
**đã tự phát hiện và báo** cho chủ nhà lẫn bộ phận vận hành mỗi ngày (không tự
sửa gì cả). Phần tiền bạc chưa được code vì cần quyết định.

Nguyên tắc đề xuất: **ai gây ra thì người đó chịu**. Chủ nhà tự ẩn chỗ ở → tạm
dừng, đồng hồ dừng, giữ ngày để dùng sau (tối đa 14 ngày rồi chuyển thành tín
dụng). Kiểm duyệt hạ chỗ ở → tạm dừng, không cộng dồn ngày, khôi phục chỗ ở thì
ngày còn lại quay về. Nền tảng tắt vị trí / thu hẹp thành phố / lỗi kỹ thuật →
bù ngày cho chủ nhà, tự động, có bằng chứng (không có lượt hiển thị nào được
ghi nhận trong ngày đó). Chỗ ở hết phòng **không phải** là lỗi: vẫn chạy bình
thường.

Mọi khoản **tiền mặt hoàn lại** đều phải có người duyệt trong trang quản trị,
vì hiện tại nền tảng chưa có cổng hoàn tiền tự động (chỉ có trạng thái
`refunded` trong sổ). Vì vậy đề xuất mặc định là **tín dụng** (số ngày chưa
dùng × đơn giá ngày, làm tròn xuống), tiền mặt chỉ cho trường hợp huỷ trong
24 giờ đầu.

Chín câu hỏi cần trả lời ở mục 6; thứ tự xây dựng đề xuất: đối soát thanh toán
→ bù ngày khi lỗi nền tảng → cảnh báo trước khi admin đổi điều kiện bán → tạm
dừng/tiếp tục → sổ tín dụng → hoàn tiền mặt.
