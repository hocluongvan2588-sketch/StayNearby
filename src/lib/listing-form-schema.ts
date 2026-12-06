import { z } from 'zod';
import { HOST_MAX_NIGHTS, HOST_MIN_NIGHTS } from '@/lib/business-rules';

/**
 * Shared listing validation — single source for the Editor PATCH API and the
 * the editor validates against it. Field limits live here once;
 * step schemas reuse the same constraints so the two forms cannot drift.
 */

const coworkingSchema = z.object({
  name: z.string().min(1).max(120),
  distance: z.string().min(1).max(80),
});

const propertyTypeSchema = z.enum([
  'apartment',
  'coliving',
  'boutique_hotel',
  'villa',
  'eco_lodge',
]);
const kitchenTypeSchema = z.enum(['full', 'kitchenette', 'shared', 'none']);
const laundryTypeSchema = z.enum(['in_unit', 'building', 'service', 'none']);
const cancellationPolicySchema = z.enum(['flexible', 'moderate', 'strict']);

/** Full PATCH payload for `PATCH /api/host/stays/[id]` (all fields optional). */
/**
 * House rules & long-stay conditions. One schema for the Editor PATCH contract
 * so host forms cannot drift (P7).
 * Tri-state flags are `boolean | null` — null keeps "host never said".
 */
export const houseRulesSchema = z.object({
  quietHours: z.string().max(80).optional(),
  smokingAllowed: z.boolean().optional(),
  partiesAllowed: z.boolean().optional(),
  petsNote: z.string().max(300).optional(),
  extraGuestNote: z.string().max(300).optional(),
  visitorsAllowed: z.boolean().nullable().optional(),
  overnightGuestsAllowed: z.boolean().nullable().optional(),
  additionalRules: z.string().max(1500).optional(),
});

/**
 * P8 — Living costs & deposit.
 * Every mandatory fee needs amount + unit + pay-when; "contact us for price"
 * is rejected by `findVagueFeeWording` on the server. `undeclared` is a valid
 * declared state (not zero) and blocks opening the listing for booking.
 */
const livingCostModeSchema = z.enum([
  'undeclared',
  'included',
  'free',
  'usage',
  'fixed',
  'not_applicable',
]);
const livingCostUnitSchema = z.enum([
  'per_stay',
  'per_night',
  'per_person_night',
  'per_pet_stay',
  'per_month',
  'per_vehicle_month',
  'kwh',
  'm3',
  'per_visit',
]);
const payWhenSchema = z.enum(['at_checkin', 'during_stay', 'at_checkout']);
const livingCostItemSchema = z
  .object({
    mode: livingCostModeSchema,
    amountVnd: z.number().int().min(0).max(500_000_000).nullable().optional(),
    unit: livingCostUnitSchema.nullable().optional(),
    rateVnd: z.number().int().min(0).max(5_000_000).nullable().optional(),
    payWhen: payWhenSchema.nullable().optional(),
    monthRule: z.enum(['prorate_days', 'per_full_month']).nullable().optional(),
    includedGuests: z.number().int().min(0).max(20).nullable().optional(),
    calcNoteEn: z.string().max(300).optional(),
    calcNoteVi: z.string().max(300).optional(),
  })
  .passthrough();
const depositPolicySchema = z
  .object({
    required: z.boolean().nullable().optional(),
    amountVnd: z.number().int().min(0).max(500_000_000).nullable().optional(),
    payWhen: payWhenSchema.nullable().optional(),
    method: z.enum(['cash', 'bank_transfer', 'momo', 'other']).nullable().optional(),
    deductionNoteEn: z.string().max(400).optional(),
    deductionNoteVi: z.string().max(400).optional(),
    refundWithinDays: z.number().int().min(0).max(90).nullable().optional(),
  })
  .passthrough();
export const livingCostsSchema = z
  .object({
    items: z.record(z.string(), livingCostItemSchema).optional(),
    other: z.array(livingCostItemSchema.passthrough()).max(5).optional(),
    deposit: depositPolicySchema.optional(),
    updatedAt: z.string().max(40).optional(),
  })
  .passthrough();

export const listingPatchSchema = z.object({
  wholesale7Vnd: z.number().positive().optional(),
  wholesale14Vnd: z.number().positive().optional(),
  wholesale21Vnd: z.number().positive().optional(),
  wholesale30Vnd: z.number().positive().optional(),
  extraNightVnd: z.number().positive().optional(),
  isDealFeatured: z.boolean().optional(),
  dealMonthLabel: z.string().max(60).optional(),

  heroImage: z.string().min(1).max(600).optional(),
  workspacePhotoUrl: z.string().min(1).max(600).optional(),
  galleryImages: z.array(z.string().min(1).max(600)).max(24).optional(),

  titleEn: z.string().min(2).max(140).optional(),
  titleVi: z.string().min(2).max(140).optional(),
  subtitleEn: z.string().min(2).max(200).optional(),
  subtitleVi: z.string().min(2).max(200).optional(),
  descriptionEn: z.string().min(10).max(4000).optional(),
  descriptionVi: z.string().min(10).max(4000).optional(),
  neighborhoodEn: z.string().min(2).max(120).optional(),
  neighborhoodVi: z.string().min(2).max(120).optional(),
  exactAddress: z.string().min(4).max(300).optional(),
  googleMapsUrl: z.string().max(500).optional(),
  checkinInstructionsEn: z.string().min(4).max(2000).optional(),
  checkinInstructionsVi: z.string().min(4).max(2000).optional(),
  propertyType: propertyTypeSchema.optional(),
  destinationId: z.string().uuid().optional(),
  // Wi-Fi: NULL = chưa cập nhật. No defaults, no derived values (Phase A).
  wifiHasService: z.boolean().nullable().optional(),
  wifiDownloadMbps: z.number().int().min(0).max(10000).nullable().optional(),
  wifiUploadMbps: z.number().int().min(0).max(10000).nullable().optional(),
  wifiPingMs: z.number().int().min(0).max(5000).nullable().optional(),
  wifiJitterMs: z.number().int().min(0).max(500).nullable().optional(),
  // Host-declared evidence: test date (YYYY-MM-DD) and optional result link
  // or image URL. Changing either on a verified listing -> reverify_pending.
  wifiTestedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
    .optional(),
  speedtestProofUrl: z.string().max(500).nullable().optional(),
  // The host's own website, published on the listing for guest cross-checking
  // (transparency link, owner decision 2026-12). Empty string clears; only
  // http(s) URLs are accepted at the edge.
  hostWebsiteUrl: z
    .string()
    .max(300)
    .refine(
      (v) => v.trim() === '' || /^https?:\/\/[^\s]+$/i.test(v.trim()),
      'Expected an http(s) URL'
    )
    .nullable()
    .optional(),
  isEntirePlace: z.boolean().optional(),
  bedrooms: z.number().int().min(1).max(30).nullable().optional(),
  bathrooms: z.number().int().min(1).max(30).nullable().optional(),
  areaSqm: z.number().int().min(8).max(5000).nullable().optional(),
  // P8 — shared space, kept separate from the private room area.
  sharedAreaSqm: z.number().int().min(0).max(5000).nullable().optional(),
  livingCosts: livingCostsSchema.optional(),
  hostBioEn: z.string().max(1000).optional(),
  hostBioVi: z.string().max(1000).optional(),
  cancellationPolicy: cancellationPolicySchema.optional(),
  isInstantBook: z.boolean().optional(),
  workspaceSummaryEn: z.string().min(4).max(1500).optional(),
  workspaceSummaryVi: z.string().min(4).max(1500).optional(),
  hasWorkspace: z.boolean().optional(),
  hasErgonomicChair: z.boolean().optional(),
  hasExternalMonitor: z.boolean().optional(),
  hasCallBooth: z.boolean().optional(),
  kitchenType: kitchenTypeSchema.optional(),
  laundryType: laundryTypeSchema.optional(),
  petFriendly: z.boolean().optional(),
  wheelchairFriendly: z.boolean().optional(),
  amenities: z.array(z.string().min(1).max(80)).max(30).optional(),
  nearbyCoworking: z.array(coworkingSchema).max(8).optional(),
  status: z.enum(['live', 'paused']).optional(),
  checkinFrom: z.string().max(20).optional(),
  checkoutBefore: z.string().max(20).optional(),
  defaultMinNights: z.number().int().min(HOST_MIN_NIGHTS).max(HOST_MAX_NIGHTS).optional(),
  houseRules: houseRulesSchema.optional(),
});

export type ListingPatchInput = z.infer<typeof listingPatchSchema>;

/* ---------------------------------------------------------------------------
 * Step schemas — same limits as the patch schema above.
 * ------------------------------------------------------------------------- */

/** Step 1 — Basics: identity + type + destination. */
export const listingBasicsStepSchema = z.object({
  titleEn: z.string().min(2).max(140),
  titleVi: z.string().min(2).max(140),
  subtitleEn: z.string().min(2).max(200).optional(),
  subtitleVi: z.string().min(2).max(200).optional(),
  descriptionEn: z.string().min(10).max(4000).optional(),
  descriptionVi: z.string().min(10).max(4000).optional(),
  propertyType: propertyTypeSchema,
  destinationId: z.string().uuid().optional(),
});

/** Step — Amenities (kitchen/laundry required — they default in the model). */
export const listingAmenitiesStepSchema = z.object({
  kitchenType: kitchenTypeSchema,
  laundryType: laundryTypeSchema,
  petFriendly: z.boolean().optional(),
  wheelchairFriendly: z.boolean().optional(),
  amenities: z.array(z.string().min(1).max(80)).max(30).optional(),
});

/** Step — Workspace & Wi-Fi (entirely optional by product policy). */
export const listingWorkspaceStepSchema = z.object({
  hasWorkspace: z.boolean().optional(),
  hasErgonomicChair: z.boolean().optional(),
  hasExternalMonitor: z.boolean().optional(),
  hasCallBooth: z.boolean().optional(),
  workspaceSummaryEn: z.string().min(4).max(1500).optional(),
  workspaceSummaryVi: z.string().min(4).max(1500).optional(),
  wifiDownloadMbps: z.number().int().min(0).max(10000).nullable().optional(),
});

/** Step — Location & check-in. */
export const listingLocationStepSchema = z.object({
  neighborhoodEn: z.string().min(2).max(120),
  neighborhoodVi: z.string().min(2).max(120),
  exactAddress: z.string().min(4).max(300),
  // Optional Google Maps share link — parsed server-side to stays.lat/lng.
  googleMapsUrl: z.string().max(500).optional(),
  checkinInstructionsEn: z.string().min(4).max(2000).optional(),
  checkinInstructionsVi: z.string().min(4).max(2000).optional(),
});

/** Step — Booking policies. */
export const listingPoliciesStepSchema = z.object({
  checkinFrom: z.string().max(20).optional(),
  checkoutBefore: z.string().max(20).optional(),
  defaultMinNights: z.number().int().min(HOST_MIN_NIGHTS).max(HOST_MAX_NIGHTS).optional(),
  cancellationPolicy: cancellationPolicySchema.optional(),
  isInstantBook: z.boolean().optional(),
  houseRules: houseRulesSchema.optional(),
});
