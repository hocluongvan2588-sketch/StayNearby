import { z } from 'zod';
import { requireUser } from '@/lib/auth/session';
import { MAX_NIGHTS, MIN_NIGHTS_TECHNICAL } from '@/lib/business-rules';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { verifyQuoteToken } from '@/lib/quote-token';
import { createStayBooking } from '@/modules/bookings';
import { assertQuoteUsable, issueQuote } from '@/modules/checkout-quote';

const schema = z.object({
  stayId: z.string().uuid(),
  roomId: z.string().uuid(),
  packageId: z.string().uuid(),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nights: z.number().int().min(MIN_NIGHTS_TECHNICAL).max(MAX_NIGHTS),
  guestsCount: z.number().int().min(1).max(10).default(1),
  // Who is coming — the signed quote covers the same four numbers, so a party
  // changed after pricing is refused by assertQuoteUsable, not re-priced here.
  adultsCount: z.number().int().min(1).max(10).optional(),
  childrenCount: z.number().int().min(0).max(10).optional(),
  infantsCount: z.number().int().min(0).max(5).optional(),
  petsCount: z.number().int().min(0).max(5).optional(),
  applyVatFree: z.boolean().optional(),
  useRewardCredit: z.boolean().optional(),
  guestNote: z.string().max(500).optional(),
  // P8 — optional services picked at checkout (never duplicated with the
  // living-cost declaration; the module rejects a clash).
  extrasSelection: z
    .array(z.object({ serviceId: z.string().uuid(), quantity: z.number().int().min(1).max(20) }))
    .max(10)
    .optional(),
  // P8 — checkout requires an explicit tick on rules + costs (never pre-filled).
  acceptedPolicy: z.literal(true),
  // P9A — the signed quote the guest reviewed. Required: `acceptedPolicy` alone
  // can no longer create a booking, because it says nothing about the price.
  quoteToken: z.string().min(20),
  checkoutMode: z.enum(['intent', 'instant']).optional(),
  promotionCode: z.string().max(40).optional(),
  attributionSessionKey: z.string().max(120).optional(),
  utmSource: z.string().max(80).optional(),
  utmMedium: z.string().max(80).optional(),
  utmCampaign: z.string().max(100).optional(),
  utmContent: z.string().max(100).optional(),
  utmTerm: z.string().max(100).optional(),
  landingPath: z.string().max(240).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Invalid booking details.');
    }
    const { quoteToken, ...input } = parsed.data;

    const payload = verifyQuoteToken(quoteToken);
    // Re-price against the live listing first, so a refusal can hand back the
    // new numbers instead of just failing.
    const fresh = await issueQuote(user, input);
    try {
      assertQuoteUsable({
        payload,
        user,
        input,
        freshFingerprint: fresh.fingerprint,
      });
    } catch (err) {
      if (err instanceof AppError && err.code === 'QUOTE_CHANGED') {
        throw new AppError(err.code, err.message, 409, {
          quote: fresh.quote,
          quoteToken: fresh.quoteToken,
          expiresAt: fresh.expiresAt,
          policy: fresh.policy,
        });
      }
      throw err;
    }

    // assertQuoteUsable guarantees a non-null payload for this user.
    const verified = payload!;
    const result = await createStayBooking(user, {
      ...input,
      quote: {
        token: quoteToken,
        fingerprint: verified.fingerprint,
        totalVnd: verified.totalVnd,
        onlineVnd: verified.onlineVnd,
        atCheckinVnd: verified.atCheckinVnd,
        quotedAt: new Date(verified.iat).toISOString(),
        expiresAt: new Date(verified.exp).toISOString(),
      },
    });
    return okJson({ booking: result }, 201);
  } catch (err) {
    return errJson(err);
  }
}
