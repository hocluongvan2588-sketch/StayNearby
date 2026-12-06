import { parseLivingCosts, type LivingCosts } from '@/lib/living-costs';
import { dbQuery, toNum, type DbRow } from '@/lib/db';
import {
  MIN_NIGHTS_TECHNICAL,
  POLICY_MIN_NIGHTS,
  clampHostMinNights,
  resolveEffectiveMinNights,
} from '@/lib/business-rules';
import {
  READY_NOW_DAYS,
  READINESS_HORIZON_DAYS,
  isWithinDays,
  propertyTypeMinNights,
  resolveStayReadiness,
  type StayReadiness,
} from '@/lib/availability-window';
import { addDaysIso, enumerateStayNights, getTodayIsoVietnam } from '@/lib/dates';
import type { Locale } from '@/lib/i18n';
import { calculateStayQuote } from '@/lib/pricing';
import { normalizeWifiStatus, toNumOrNull, type WifiStatus } from '@/lib/wifi-status';
import { parseHouseRules, type HostHouseRules } from '@/modules/host';
import { releaseExpiredHoldsTouchingDates } from '@/modules/stay-extensions';
import { getPlatformFeeConfig, type PlatformFeeConfig } from '@/modules/platform-settings';
import {
  getLocalDiscoveryConfig,
  getPlacementConfig,
  getPromotionConfig,
  type PlacementKey,
} from '@/modules/platform-settings';
import { rankStayPlaces } from '@/lib/discovery-ranking';

/**
 * The nearest coworking spot of a stay, or null when the host declared none.
 *
 * "Nearest" has to actually mean nearest: `stays.nearby_coworking` is a
 * host-ordered JSON array, and the demo data lists a 0.4 km spot before a
 * 0.3 km one. Taking the first element — which is what this used to do — named
 * one place while printing another's distance, which is exactly the kind of
 * quiet lie docs/UI_PRINCIPLES.md forbids. Spots without a usable distance keep
 * their host order and sort last; a 0 km spot is on-site and therefore nearest.
 */
export function pickNearestCoworking(
  spots: CoworkingSpot[] | null | undefined
): CoworkingSpot | null {
  const list = (spots ?? []).filter(
    (spot): spot is CoworkingSpot => Boolean(spot) && typeof spot === 'object'
  );
  if (list.length === 0) return null;
  const measured = list.filter(
    (spot) => typeof spot.distanceKm === 'number' && Number.isFinite(spot.distanceKm)
  );
  if (measured.length === 0) return list[0];
  const nearest = measured.reduce((best, spot) =>
    spot.distanceKm < best.distanceKm ? spot : best
  );
  // Ties (two spots at the same distance, e.g. both on-site) keep host order.
  return list.find((spot) => spot === nearest) ?? nearest;
}

export interface CoworkingSpot {
  name: string;
  distanceKm: number;
  hasCallBooth: boolean;
  dayPassVnd: number;
  noteEn: string;
  noteVi: string;
}

export interface StayCardItem {
  id: string;
  slug: string;
  titleEn: string;
  titleVi: string;
  subtitleEn: string;
  subtitleVi: string;
  destinationSlug: string;
  destinationNameEn: string;
  destinationNameVi: string;
  neighborhoodEn: string;
  neighborhoodVi: string;
  propertyType: string;
  businessModel: 'booking_flow';
  isInstantBook: boolean;
  cancellationPolicy: 'flexible' | 'moderate' | 'strict';
  // NULL = chưa cập nhật (Phase A integrity — never default/derived values).
  wifiHasService: boolean | null;
  wifiDownloadMbps: number | null;
  wifiUploadMbps: number | null;
  wifiPingMs: number | null;
  wifiJitterMs: number | null;
  verificationTier: 'SELF_DECLARED' | 'HOST_VERIFIED' | 'VIETNOMAD_CERTIFIED';
  isWifiVerified: boolean;
  isWorkReady: boolean;
  /** Real verification timestamp only — null when the DB has none. Never "now". */
  verifiedAt: string | null;
  hasWorkspace: boolean;
  hasErgonomicChair: boolean;
  hasExternalMonitor: boolean;
  hasCallBooth: boolean;
  kitchenType: string;
  laundryType: string;
  petFriendly: boolean;
  // Google rating is optional and NEVER defaulted — null = "no Google data".
  googleRating: number | null;
  googleReviewCount: number | null;
  // Internal Stayora guest reviews (preferred over Google on cards).
  guestReviewsAvg: number | null;
  guestReviewsCount: number;
  /**
   * Bookability, measured from room_night_locks over the next
   * READINESS_HORIZON_DAYS days on the rooms still open for sale — never
   * guessed. A gap shorter than the stay's own minimum is a leftover between
   * bookings, so it proves nothing: such a stay reports hasValidWindow false.
   */
  isReadyNow: boolean;
  /** Nearest check-in that can host the full minimum stay; null when none can. */
  earliestAvailableDate: string | null;
  hasValidWindow: boolean;
  /** iCal feed state of the presented room: idle | synced (…) | error: … */
  icalSyncStatus: string;
  // Price of the stay the guest actually selected (search with dates);
  // null when no dates chosen -> show7-night and30-night prices instead.
  selectedStayNights: number | null;
  selectedStayTotalVnd: number | null;
  heroImage: string;
  // Photo strip for the card carousel (same gallery_images source as StayDetail).
  galleryImages: string[];
  mapX: number;
  mapY: number;
  isEntirePlace: boolean;
  bedrooms: number | null;
  bathrooms: number | null;
  /** Private area of the room type being presented (m²), null = chưa khai báo. */
  areaSqm: number | null;
  bedsCount: number;
  maxGuests: number;
  nearestCoworking: CoworkingSpot | null;
  lifestyleSlugs: string[];
  // Calculated upfront display totals in VND (12% Booking Fee online + Host Net paid at check-in)
  weekDisplayVnd: number;
  monthDisplayVnd: number;
  weekFeeOnlineVnd: number;
  weekPayAtCheckinVnd: number;
  monthFeeOnlineVnd: number;
  monthPayAtCheckinVnd: number;
  compareMonthDisplayVnd: number | null;
  weekNightVnd: number;
  monthNightVnd: number;
  stayLongerSavingsPct: number;
  dealSavingsPct: number;
  isDealFeatured: boolean;
  dealMonthLabel: string;
  isFeatured: boolean;
  featuredRank: number;
  /** A paid promotion is running on the surface being rendered (labeled "Tài trợ"). */
  sponsored: boolean;
  /**
   * Fair-rotation key of the running campaign, used to order concurrent
   * campaigns on one placement. Null when the stay is not promoted here.
   */
  sponsoredRotation?: string | null;
  /**
   * The campaign being shown, when this card is an advertising slot on the
   * surface being rendered. Advertising events report it so a host's numbers
   * are attributed to a real campaign; null for organic cards.
   */
  sponsoredId?: string | null;
}

export interface DestinationSummary {
  id: string;
  slug: string;
  nameEn: string;
  nameVi: string;
  regionEn: string;
  regionVi: string;
  taglineEn: string;
  taglineVi: string;
  climateEn: string;
  climateVi: string;
  visaSummaryEn: string;
  visaSummaryVi: string;
  visaDetailsEn: string;
  visaDetailsVi: string;
  monthlyCostUsd: number;
  avgWifiMbps: number;
  heroImage: string;
  mapX: number;
  mapY: number;
  liveStaysCount: number;
}

export interface LifestyleItem {
  id: string;
  slug: string;
  nameEn: string;
  nameVi: string;
  descriptionEn: string;
  descriptionVi: string;
  heroImage: string;
  staysCount: number;
}

export interface StayRoomDetail {
  id: string;
  nameEn: string;
  nameVi: string;
  descriptionEn: string;
  descriptionVi: string;
  maxGuests: number;
  bedsCount: number;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number | null;
  unitsTotal: number;
  roomImage: string;
  roomFeatures: string[];
  icalUrl: string | null;
  icalLastSyncedAt: string | null;
  icalSyncStatus: string;
  packages: {
    id: string;
    nameEn: string;
    nameVi: string;
    descriptionEn: string;
    descriptionVi: string;
    validFrom: string;
    validTo: string;
    wholesale7Vnd: number;
    wholesale14Vnd: number;
    wholesale21Vnd: number;
    wholesale30Vnd: number;
    compare30Vnd: number | null;
    extraNightVnd: number;
    dealMonthLabel: string;
  }[];
  unavailableDates: string[];
  customPricesByDate: Record<string, number>;
  minNightsByDate: Record<string, number>;
}

export interface StayGuestReviewItem {
  id: string;
  guestName: string;
  rating: number;
  comment: string;
  hostReply: string | null;
  hostRepliedAt: string | null;
  createdAt: string;
  // Wi-Fi quality (Phase A): null = guest skipped Wi-Fi. Guest-rated
  // experience only — never a verification of host-declared Mbps.
  wifiSpeedRating: number | null;
  wifiStabilityRating: number | null;
  wifiWorkRating: number | null;
  wifiComment: string | null;
}

export interface LocalDiscoveryPlace {
  id: string;
  slug: string;
  name: string;
  category: string;
  address: string;
  lat: number | null;
  lng: number | null;
  priceRange: string;
  openingHours: string;
  descriptionEn: string;
  descriptionVi: string;
  imageUrl: string;
  neighborhoodNameEn: string | null;
  neighborhoodNameVi: string | null;
  partnerName?: string | null;
  partnerPerk?: string | null;
  verificationStatus: string;
  distanceLabel?: string;
  /** Privacy-rounded straight-line meters from the stay (null = unknown). */
  distanceMeters?: number | null;
  website?: string;
  isOnsite?: boolean;
  /** Provenance of the stay↔place link, when linked to this stay. */
  linkSource?: 'curated' | 'host_suggested' | null;
  /** Host's reason for recommending it (host_suggested links only). */
  hostNote?: string;
  rating: number | null;
  reviewCount: number | null;
}

export interface DestinationNeighborhood {
  id: string;
  slug: string;
  nameEn: string;
  nameVi: string;
  summaryEn: string;
  summaryVi: string;
  guideEn: string;
  guideVi: string;
  imageUrl: string | null;
}

export interface DestinationLocalPartner {
  id: string;
  businessName: string;
  category: string;
  perkOffer: string;
  contractRef: string;
}

export interface StayDetail extends StayCardItem {
  hostId: string;
  hostName: string;
  hostNationality: string;
  hostWhatsapp: string;
  hostBioEn: string;
  hostBioVi: string;
  hostAvatarUrl: string;
  /** The host's own website, published for guest cross-checking; '' when the
   *  host keeps it private. */
  hostWebsiteUrl: string;
  hostVerified: boolean;
  descriptionEn: string;
  descriptionVi: string;
  registrationCode: string;
  checkinFrom: string;
  checkoutBefore: string;
  defaultMinNights: number;
  houseRules: HostHouseRules;
  /** P8 — declared living costs + deposit (source for every guest surface). */
  livingCosts: LivingCosts;
  /** P8 — shared area the guest may use (m²), null = chưa khai báo. */
  sharedAreaSqm: number | null;
  reviews: StayGuestReviewItem[];
  reviewsAvg: number | null;
  reviewsCount: number;
  wifiTestedAt: string | null;
  wifiTesterNote: string | null;
  wifiStatus: WifiStatus;
  speedtestProofUrl: string | null;
  // Guest Wi-Fi quality — kept separate from host-declared figures above.
  wifiGuestAvgRating: number | null;
  wifiGuestReviewCount: number;
  wifiGuestRecentBookingCount: number;
  wifiVerifiedByGuests: boolean;
  workspaceVideoUrl: string | null;
  workspaceSummaryEn: string;
  workspaceSummaryVi: string;
  workspacePhotoUrl: string;
  wheelchairFriendly: boolean;
  galleryImages: string[];
  amenities: string[];
  nearbyCoworking: CoworkingSpot[];
  localPlaces: LocalDiscoveryPlace[];
  rooms: StayRoomDetail[];
  destination: DestinationSummary;
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toNullablePositiveInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function toNullableNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function mapStayRowToCard(
  row: Record<string, unknown>,
  lifestyleSlugs: string[],
  feeConfig?: PlatformFeeConfig,
  selectedNights?: number,
  readiness?: StayReadiness | null
): StayCardItem {
  const pkgInput = {
    wholesale7Vnd: toNum(row.wholesale_7_vnd),
    wholesale14Vnd: toNum(row.wholesale_14_vnd),
    wholesale21Vnd: toNum(row.wholesale_21_vnd),
    wholesale30Vnd: toNum(row.wholesale_30_vnd),
    compare30Vnd: row.compare_30_vnd ? toNum(row.compare_30_vnd) : null,
    extraNightVnd: toNum(row.extra_night_vnd),
  };

  const serviceFeeRate = feeConfig?.serviceFeeRate ?? 0.12;
  const vatDiscountRate = feeConfig?.vatDiscountRate ?? 0.05;
  const premiumRewardRate = feeConfig?.premiumRewardRate ?? 0.04;

  const q7 = calculateStayQuote({
    pkg: pkgInput,
    nights: 7,
    businessModel: 'booking_flow',
    serviceFeeRate,
    vatDiscountRate,
    premiumRewardRate,
  });
  const q30 = calculateStayQuote({
    pkg: pkgInput,
    nights: 30,
    businessModel: 'booking_flow',
    serviceFeeRate,
    vatDiscountRate,
    premiumRewardRate,
  });

  const compareDisplay =
    pkgInput.compare30Vnd && pkgInput.compare30Vnd > pkgInput.wholesale30Vnd
      ? Math.round(pkgInput.compare30Vnd * (1 + serviceFeeRate))
      : null;

  // Price of the stay the guest selected in search (same pricing engine).
  const selectedQuote =
    selectedNights && selectedNights > 0
      ? calculateStayQuote({
          pkg: pkgInput,
          nights: selectedNights,
          serviceFeeRate,
          vatDiscountRate,
          premiumRewardRate,
        })
      : null;

  const dealSavingsPct =
    compareDisplay && compareDisplay > q30.guestTotalVnd
      ? Math.round(((compareDisplay - q30.guestTotalVnd) / compareDisplay) * 100)
      : 0;

  const coworking = parseJsonArray<CoworkingSpot>(row.nearby_coworking);
  const rawTier = String(row.verification_tier ?? 'SELF_DECLARED');
  const verificationTier: StayCardItem['verificationTier'] =
    rawTier === 'VIETNOMAD_CERTIFIED'
      ? 'VIETNOMAD_CERTIFIED'
      : rawTier === 'HOST_VERIFIED'
        ? 'HOST_VERIFIED'
        : 'SELF_DECLARED';
  const isWifiVerified =
    row.is_wifi_verified !== undefined && row.is_wifi_verified !== null
      ? Boolean(row.is_wifi_verified)
      : verificationTier === 'VIETNOMAD_CERTIFIED';
  const hasWorkspace =
    row.has_workspace !== undefined && row.has_workspace !== null
      ? Boolean(row.has_workspace)
      : true;
  const isWorkReady =
    row.is_work_ready !== undefined && row.is_work_ready !== null
      ? Boolean(row.is_work_ready)
      : isWifiVerified && hasWorkspace;

  // A verification date is shown only when the database really holds one.
  // Falling back to Date.now() used to stamp every unverified stay as
  // "verified today", which contradicts the never-invent rule above.
  const verifiedRaw = row.verified_at ?? row.wifi_tested_at;
  const verifiedAt = verifiedRaw ? new Date(String(verifiedRaw)).toISOString() : null;

  return {
    id: String(row.id),
    slug: String(row.slug),
    titleEn: String(row.title_en),
    titleVi: String(row.title_vi),
    subtitleEn: String(row.subtitle_en),
    subtitleVi: String(row.subtitle_vi),
    destinationSlug: String(row.destination_slug),
    destinationNameEn: String(row.destination_name_en),
    destinationNameVi: String(row.destination_name_vi),
    neighborhoodEn: String(row.neighborhood_en),
    neighborhoodVi: String(row.neighborhood_vi),
    propertyType: String(row.property_type),
    businessModel: 'booking_flow',
    isInstantBook: Boolean(row.is_instant_book),
    cancellationPolicy: row.cancellation_policy as 'flexible' | 'moderate' | 'strict',
    wifiHasService:
      row.wifi_has_service === null || row.wifi_has_service === undefined
        ? null
        : Boolean(row.wifi_has_service),
    wifiDownloadMbps: toNumOrNull(row.wifi_download_mbps),
    wifiUploadMbps: toNumOrNull(row.wifi_upload_mbps),
    wifiPingMs: toNumOrNull(row.wifi_ping_ms),
    wifiJitterMs: toNumOrNull(row.wifi_jitter_ms),
    verificationTier,
    isWifiVerified,
    isWorkReady,
    verifiedAt,
    isReadyNow: readiness?.isReadyNow ?? false,
    earliestAvailableDate: readiness?.earliestAvailableDate ?? null,
    hasValidWindow: readiness?.hasValidWindow ?? true,
    icalSyncStatus: String(row.ical_sync_status ?? 'idle'),
    hasWorkspace,
    hasErgonomicChair: Boolean(row.has_ergonomic_chair),
    hasExternalMonitor: Boolean(row.has_external_monitor),
    hasCallBooth: Boolean(row.has_call_booth),
    kitchenType: String(row.kitchen_type),
    laundryType: String(row.laundry_type),
    petFriendly: Boolean(row.pet_friendly),
    googleRating:
      row.google_rating === null || row.google_rating === undefined
        ? null
        : Number(row.google_rating),
    googleReviewCount:
      row.google_review_count === null || row.google_review_count === undefined
        ? null
        : toNum(row.google_review_count),
    guestReviewsAvg:
      row.guest_reviews_avg === null || row.guest_reviews_avg === undefined
        ? null
        : Number(toNum(row.guest_reviews_avg).toFixed(1)),
    guestReviewsCount: toNum(row.guest_reviews_count),
    selectedStayNights: selectedQuote && selectedNights ? selectedNights : null,
    selectedStayTotalVnd: selectedQuote ? selectedQuote.guestTotalVnd : null,
    heroImage: String(row.hero_image),
    galleryImages: parseJsonArray<string>(row.gallery_images),
    mapX: Number(row.map_x ?? 50),
    mapY: Number(row.map_y ?? 50),
    isEntirePlace:
      row.is_entire_place !== undefined && row.is_entire_place !== null
        ? Boolean(row.is_entire_place)
        : row.property_type !== 'coliving',
    bedrooms: toNullablePositiveInt(row.bedrooms) ?? toNullablePositiveInt(row.room_bedrooms),
    bathrooms: toNullablePositiveInt(row.bathrooms) ?? toNullablePositiveInt(row.room_bathrooms),
    // P8 — the card presents one room type: show THAT room's private area and
    // only fall back to the stay-level figure when the room has none. Never
    // invent a number.
    areaSqm: toNullablePositiveInt(row.room_area_sqm) ?? toNullablePositiveInt(row.area_sqm),
    bedsCount: toNum(row.beds_count, 1),
    maxGuests: toNum(row.max_guests, 2),
    nearestCoworking: pickNearestCoworking(coworking),
    lifestyleSlugs,
    weekDisplayVnd: q7.guestTotalVnd,
    monthDisplayVnd: q30.guestTotalVnd,
    weekFeeOnlineVnd: q7.feeOnlineVnd,
    weekPayAtCheckinVnd: q7.payAtCheckinVnd,
    monthFeeOnlineVnd: q30.feeOnlineVnd,
    monthPayAtCheckinVnd: q30.payAtCheckinVnd,
    compareMonthDisplayVnd: compareDisplay,
    weekNightVnd: q7.perNightDisplayVnd,
    monthNightVnd: q30.perNightDisplayVnd,
    stayLongerSavingsPct: q30.weeklySavingsPct,
    dealSavingsPct,
    isDealFeatured: Boolean(row.is_deal_featured),
    dealMonthLabel: String(row.deal_month_label ?? 'December'),
    isFeatured: Boolean(row.is_featured),
    featuredRank: toNum(row.featured_rank, 100),
    sponsored: Boolean(row.sponsored_rotation ?? row.sponsored_active),
    sponsoredRotation: row.sponsored_rotation ? String(row.sponsored_rotation) : null,
    sponsoredId: row.sponsored_id ? String(row.sponsored_id) : null,
  };
}

export async function getDestinations(): Promise<DestinationSummary[]> {
  const res = await dbQuery(
    `SELECT d.*, COUNT(s.id) FILTER (WHERE s.status = 'live') AS live_stays_count
     FROM destinations d
     LEFT JOIN stays s ON s.destination_id = d.id
     GROUP BY d.id
     ORDER BY d.monthly_cost_usd ASC, d.name_en ASC`
  );

  return res.rows.map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    nameEn: String(r.name_en),
    nameVi: String(r.name_vi),
    regionEn: String(r.region_en),
    regionVi: String(r.region_vi),
    taglineEn: String(r.tagline_en),
    taglineVi: String(r.tagline_vi),
    climateEn: String(r.climate_en),
    climateVi: String(r.climate_vi),
    visaSummaryEn: String(r.visa_summary_en),
    visaSummaryVi: String(r.visa_summary_vi),
    visaDetailsEn: String(r.visa_details_en),
    visaDetailsVi: String(r.visa_details_vi),
    monthlyCostUsd: toNum(r.monthly_cost_usd),
    avgWifiMbps: toNum(r.avg_wifi_mbps),
    heroImage: String(r.hero_image),
    mapX: Number(r.map_x),
    mapY: Number(r.map_y),
    liveStaysCount: toNum(r.live_stays_count),
  }));
}

export async function getLifestyles(): Promise<LifestyleItem[]> {
  const res = await dbQuery(
    `SELECT l.*, COUNT(DISTINCT sl.stay_id) AS stays_count
     FROM lifestyles l
     LEFT JOIN stay_lifestyles sl ON sl.lifestyle_id = l.id
     GROUP BY l.id
     ORDER BY stays_count DESC, l.name_en ASC`
  );

  return res.rows.map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    nameEn: String(r.name_en),
    nameVi: String(r.name_vi),
    descriptionEn: String(r.description_en),
    descriptionVi: String(r.description_vi),
    heroImage: String(r.hero_image),
    staysCount: toNum(r.stays_count),
  }));
}

export interface SearchStaysFilter {
  /**
   * Guest surface being rendered. A paid promotion only ranks on the surface
   * it was bought for, so callers that are not advertising surfaces pass
   * nothing and see the organic order.
   */
  surface?: PlacementKey;
  destination?: string;
  /** Neighborhood (area) slug from `neighborhoods` — matches stays by name segments. */
  areaSlug?: string;
  lifestyle?: string;
  checkIn?: string;
  nights?: number;
  minWifiMbps?: number;
  hasWorkspace?: boolean;
  hasErgonomicChair?: boolean;
  hasMonitor?: boolean;
  hasCallBooth?: boolean;
  fullKitchen?: boolean;
  inUnitLaundry?: boolean;
  petFriendly?: boolean;
  wifiVerifiedOnly?: boolean;
  workReadyOnly?: boolean;
  maxMonthlyVnd?: number;
  sort?:
    | 'featured'
    | 'wifi_desc'
    | 'price_asc'
    | 'savings_desc'
    | 'deal_savings_desc'
    | 'rating_desc';
}

/**
 * Effective minimum stay used to judge readiness: the platform floor x the
 * listing default x the property type floor.
 */
function effectiveMinNightsFor(row: DbRow, platformMinNights: number): number {
  const propertyType =
    row.property_type === null || row.property_type === undefined
      ? null
      : String(row.property_type);
  return Math.max(
    propertyTypeMinNights(propertyType),
    resolveEffectiveMinNights({
      platformMinNights,
      stayMinNights: toNumOrNull(row.default_min_nights),
    })
  );
}

/**
 * iCal trust tier. stay_rooms.ical_sync_status is free text — 'idle' until a
 * sync runs, 'synced (N dates locked)' on success, 'error: …' on failure — so
 * this is a prefix match, never an equality against a literal like 'SUCCESS'.
 */
function isIcalSynced(status: string | null | undefined): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return value.startsWith('synced') || value.startsWith('success') || value === 'ok';
}

/** Wi-Fi sort rank: NULL (chưa cập nhật) always sorts last. */
function wifiRank(s: StayCardItem): number {
  return s.wifiDownloadMbps ?? -1;
}

/**
 * Rating sort rank, mirroring exactly what the card renders: Stayora guest
 * reviews first, the Google figure only as a fallback for a stay that has no
 * internal review yet. Both are 5-point scales, so they compare directly.
 * A stay with neither sorts last.
 */
function ratingRank(s: StayCardItem): number {
  if (s.guestReviewsCount > 0 && s.guestReviewsAvg !== null) return s.guestReviewsAvg;
  return s.googleRating ?? -1;
}

export async function searchStays(filters: SearchStaysFilter = {}): Promise<StayCardItem[]> {
  // A promotion ranks only on the surface it was bought for, only while it is
  // running, and only inside the city scope it was sold with. The rotation key
  // changes with the configured interval, so concurrent campaigns take turns
  // instead of holding a fixed order.
  const promotionConfig = await getPromotionConfig();
  const surface: PlacementKey | null = filters.surface ?? null;
  const placementConfig = surface ? getPlacementConfig(promotionConfig, surface) : null;
  const now = new Date();
  const rotationBucket =
    placementConfig?.rotation === 'hourly'
      ? `${now.getUTCFullYear()}-${now.getUTCMonth()}-${now.getUTCDate()}-${now.getUTCHours()}`
      : `${now.getUTCFullYear()}-${now.getUTCMonth()}-${now.getUTCDate()}`;

  const [res, feeConfig] = await Promise.all([
    dbQuery(
      `SELECT s.*,
              ad.rotation_key AS sponsored_rotation,
              ad.sponsorship_id AS sponsored_id,
              d.slug AS destination_slug, d.name_en AS destination_name_en, d.name_vi AS destination_name_vi,
              p.room_id AS default_room_id, p.beds_count, p.max_guests, p.units_total,
              p.room_bedrooms, p.room_bathrooms, p.room_area_sqm, p.ical_sync_status,
              p.wholesale_7_vnd, p.wholesale_14_vnd, p.wholesale_21_vnd, p.wholesale_30_vnd,
              p.compare_30_vnd, p.extra_night_vnd, p.is_deal_featured, p.deal_month_label,
              p.valid_from, p.valid_to,
              rv.avg_rating AS guest_reviews_avg, rv.review_count AS guest_reviews_count
       FROM stays s
       JOIN destinations d ON d.id = s.destination_id
       -- The advertising slot of this surface, if this listing holds one right
       -- now: same rule as before (active, inside its window, this placement,
       -- city scope), and the rotation key still decides the order between
       -- concurrent campaigns. The campaign id travels with it so an impression
       -- or a click can be attributed to the campaign that was really shown.
       LEFT JOIN LATERAL (
         SELECT ss.id AS sponsorship_id, md5(ss.id::text || $2) AS rotation_key
         FROM stay_sponsorships ss
         WHERE ss.stay_id = s.id
           AND ss.status = 'active'
           AND ss.starts_at <= NOW() AND ss.ends_at > NOW()
           AND ss.placement = $1
           AND (cardinality(ss.city_scope) = 0 OR d.slug = ANY(ss.city_scope))
         ORDER BY md5(ss.id::text || $2) ASC
         LIMIT 1
       ) ad ON TRUE
       -- The package picks the room, never the other way round: stay_packages.room_id
       -- is NOT NULL, so a card can no longer show the cheapest package next to a
       -- different room's capacity and floor area.
       JOIN LATERAL (
         SELECT sp.room_id, sp.wholesale_7_vnd, sp.wholesale_14_vnd, sp.wholesale_21_vnd,
                sp.wholesale_30_vnd, sp.compare_30_vnd, sp.extra_night_vnd,
                sp.is_deal_featured, sp.deal_month_label, sp.valid_from, sp.valid_to,
                sr.beds_count, sr.max_guests, sr.units_total,
                sr.bedrooms AS room_bedrooms, sr.bathrooms AS room_bathrooms,
                sr.area_sqm AS room_area_sqm, sr.ical_sync_status
         FROM stay_packages sp
         JOIN stay_rooms sr ON sr.id = sp.room_id
         WHERE sp.stay_id = s.id AND sp.is_listed = TRUE
         ORDER BY sp.wholesale_30_vnd ASC
         LIMIT 1
       ) p ON TRUE
       LEFT JOIN LATERAL (
         SELECT avg(sr2.rating)::numeric AS avg_rating, count(*)::int AS review_count
         FROM stay_reviews sr2 WHERE sr2.stay_id = s.id
       ) rv ON TRUE
       WHERE s.status = 'live'`,
      [surface, rotationBucket]
    ),
    getPlatformFeeConfig(),
  ]);

  const lifestyleRows = await dbQuery<{ stay_id: string; slug: string }>(
    `SELECT sl.stay_id, l.slug
     FROM stay_lifestyles sl
     JOIN lifestyles l ON l.id = sl.lifestyle_id`
  );
  const lsMap = new Map<string, string[]>();
  for (const row of lifestyleRows.rows) {
    const arr = lsMap.get(row.stay_id) ?? [];
    arr.push(row.slug);
    lsMap.set(row.stay_id, arr);
  }

  // With dates, a room is out when booked + blocked + held units cover it on ANY
  // night of the requested range. `dateRange` stays null when no real range was
  // enumerated, so an undated search never filters on availability.
  const unavailableRoomIds = new Set<string>();
  let dateRange: { checkIn: string; checkOut: string } | null = null;
  if (filters.checkIn && filters.nights && filters.nights >= MIN_NIGHTS_TECHNICAL) {
    const checkOut = addDaysIso(filters.checkIn, filters.nights);
    const stayDates = enumerateStayNights(filters.checkIn, checkOut);
    if (stayDates.length > 0) {
      dateRange = { checkIn: filters.checkIn, checkOut };
      // P6 §6: release holds that already expired on these dates, so search
      // availability never waits for the daily cron.
      await releaseExpiredHoldsTouchingDates(filters.checkIn, checkOut);
      const locksRes = await dbQuery<{
        room_id: string;
        units_total: number;
        booked_units: number;
        blocked_units: number;
        held_units: number;
      }>(
        `SELECT rnl.room_id, sr.units_total, rnl.booked_units, rnl.blocked_units,
                COALESCE(rnl.held_units, 0) AS held_units
         FROM room_night_locks rnl
         JOIN stay_rooms sr ON sr.id = rnl.room_id
         WHERE rnl.stay_date >= $1::date AND rnl.stay_date < $2::date`,
        [filters.checkIn, checkOut]
      );
      for (const lock of locksRes.rows) {
        if (
          toNum(lock.booked_units) + toNum(lock.blocked_units) + toNum(lock.held_units) >=
          toNum(lock.units_total)
        ) {
          unavailableRoomIds.add(lock.room_id);
        }
      }
    }
  }

  // Re-resolve the presented pair against the surviving rooms: the cheapest
  // listed package whose OWN room is free for every night. A stay left with no
  // such package is fully booked for that range and drops out of the results.
  // Skipped when nothing is unavailable — the default pair is already correct.
  const resolvingPairs = dateRange !== null && unavailableRoomIds.size > 0;
  const pairByStay = new Map<string, DbRow>();
  if (resolvingPairs && res.rows.length > 0) {
    const pairRes = await dbQuery(
      `SELECT sp.stay_id,
              sp.room_id AS default_room_id,
              sp.wholesale_7_vnd, sp.wholesale_14_vnd, sp.wholesale_21_vnd,
              sp.wholesale_30_vnd, sp.compare_30_vnd, sp.extra_night_vnd,
              sp.is_deal_featured, sp.deal_month_label, sp.valid_from, sp.valid_to,
              sr.beds_count, sr.max_guests, sr.units_total,
              sr.bedrooms AS room_bedrooms, sr.bathrooms AS room_bathrooms,
              sr.area_sqm AS room_area_sqm, sr.ical_sync_status
       FROM stay_packages sp
       JOIN stay_rooms sr ON sr.id = sp.room_id
       WHERE sp.stay_id = ANY($1::uuid[])
         AND sp.is_listed = TRUE
         AND NOT (sr.id = ANY($2::uuid[]))
       ORDER BY sp.stay_id, sp.wholesale_30_vnd ASC`,
      [res.rows.map((r) => String(r.id)), [...unavailableRoomIds]]
    );
    for (const row of pairRes.rows) {
      const key = String(row.stay_id);
      // Ordered by price, so the first row per stay is the cheapest available.
      if (!pairByStay.has(key)) pairByStay.set(key, row);
    }
  }

  // Readiness: over the next READINESS_HORIZON_DAYS days, does the stay still
  // have a contiguous free run long enough for ITS OWN minimum stay, on a room
  // that is actually open for sale? Short gaps are leftovers between bookings.
  const todayIso = getTodayIsoVietnam();
  const readinessByStay = new Map<string, StayReadiness>();
  const stayIds = res.rows.map((r) => String(r.id));
  if (stayIds.length > 0) {
    if (dateRange !== null) {
      // The guest gave dates and the stay already survived the night-by-night
      // filter, so their own range is the proof — no second scan needed.
      const requestedNights = toNum(filters.nights);
      for (const r of res.rows) {
        const provable =
          requestedNights >= effectiveMinNightsFor(r, feeConfig.defaultMinNights)
            ? filters.checkIn!
            : null;
        readinessByStay.set(String(r.id), {
          earliestAvailableDate: provable,
          isReadyNow: isWithinDays(provable, todayIso, READY_NOW_DAYS),
          hasValidWindow: true,
        });
      }
    } else {
      const horizonEnd = addDaysIso(todayIso, READINESS_HORIZON_DAYS);
      const [openRoomsRes, windowLocksRes] = await Promise.all([
        dbQuery<{ room_id: string; stay_id: string }>(
          `SELECT DISTINCT sp.room_id, sr.stay_id
           FROM stay_packages sp
           JOIN stay_rooms sr ON sr.id = sp.room_id
           WHERE sp.is_listed = TRUE AND sr.stay_id = ANY($1::uuid[])`,
          [stayIds]
        ),
        dbQuery<{
          room_id: string;
          stay_date: string | Date;
          units_total: number;
          booked_units: number;
          blocked_units: number;
          held_units: number;
        }>(
          `SELECT rnl.room_id, rnl.stay_date, sr.units_total, rnl.booked_units,
                  rnl.blocked_units, COALESCE(rnl.held_units, 0) AS held_units
           FROM room_night_locks rnl
           JOIN stay_rooms sr ON sr.id = rnl.room_id
           WHERE sr.stay_id = ANY($1::uuid[])
             AND rnl.stay_date >= $2::date AND rnl.stay_date < $3::date`,
          [stayIds, todayIso, horizonEnd]
        ),
      ]);

      const openRoomsByStay = new Map<string, string[]>();
      for (const rm of openRoomsRes.rows) {
        const list = openRoomsByStay.get(String(rm.stay_id)) ?? [];
        list.push(String(rm.room_id));
        openRoomsByStay.set(String(rm.stay_id), list);
      }
      const blockedByRoom = new Map<string, Set<string>>();
      for (const lock of windowLocksRes.rows) {
        // A night is gone only when every unit of the room is gone.
        if (
          toNum(lock.booked_units) + toNum(lock.blocked_units) + toNum(lock.held_units) <
          toNum(lock.units_total)
        ) {
          continue;
        }
        const roomId = String(lock.room_id);
        const iso =
          lock.stay_date instanceof Date
            ? lock.stay_date.toISOString().slice(0, 10)
            : String(lock.stay_date).slice(0, 10);
        const set = blockedByRoom.get(roomId) ?? new Set<string>();
        set.add(iso);
        blockedByRoom.set(roomId, set);
      }

      for (const r of res.rows) {
        const id = String(r.id);
        readinessByStay.set(
          id,
          resolveStayReadiness({
            todayIso,
            minNights: effectiveMinNightsFor(r, feeConfig.defaultMinNights),
            openRoomsBlockedNights: (openRoomsByStay.get(id) ?? []).map(
              (roomId) => blockedByRoom.get(roomId) ?? new Set<string>()
            ),
          })
        );
      }
    }
  }

  let items = res.rows
    .filter((r) => !resolvingPairs || pairByStay.has(String(r.id)))
    .map((r) => {
      const pair = pairByStay.get(String(r.id));
      return mapStayRowToCard(
        pair ? { ...r, ...pair } : r,
        lsMap.get(String(r.id)) ?? [],
        feeConfig,
        filters.nights,
        readinessByStay.get(String(r.id)) ?? null
      );
    });

  if (filters.destination && filters.destination !== 'all') {
    items = items.filter((s) => s.destinationSlug === filters.destination);
  }
  if (filters.areaSlug) {
    const areaRes = await dbQuery<{ name_vi: string; name_en: string }>(
      'SELECT name_vi, name_en FROM neighborhoods WHERE slug = $1',
      [filters.areaSlug]
    );
    const area = areaRes.rows[0];
    if (area) {
      // Area cards link here with the area slug; stays carry free-text
      // neighborhood names, so match on any "&"-separated name segment.
      const segments = [area.name_vi, area.name_en]
        .filter(Boolean)
        .flatMap((n) => n.split('&'))
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      items = items.filter((s) =>
        segments.some(
          (seg) =>
            s.neighborhoodVi.toLowerCase().includes(seg) ||
            s.neighborhoodEn.toLowerCase().includes(seg)
        )
      );
    } else {
      items = [];
    }
  }
  if (filters.lifestyle && filters.lifestyle !== 'all') {
    items = items.filter((s) => s.lifestyleSlugs.includes(filters.lifestyle!));
  }
  if (filters.minWifiMbps && filters.minWifiMbps > 0) {
    // Only real declared/measured values — NULL (chưa cập nhật) never matches.
    items = items.filter(
      (s) => s.wifiDownloadMbps !== null && s.wifiDownloadMbps >= filters.minWifiMbps!
    );
  }
  if (filters.hasWorkspace) {
    items = items.filter((s) => s.hasWorkspace);
  }
  if (filters.hasErgonomicChair) {
    items = items.filter((s) => s.hasErgonomicChair);
  }
  if (filters.hasMonitor) {
    items = items.filter((s) => s.hasExternalMonitor);
  }
  if (filters.hasCallBooth) {
    items = items.filter((s) => s.hasCallBooth || Boolean(s.nearestCoworking?.hasCallBooth));
  }
  if (filters.fullKitchen) {
    items = items.filter((s) => s.kitchenType === 'full');
  }
  if (filters.inUnitLaundry) {
    items = items.filter((s) => s.laundryType === 'in_unit');
  }
  if (filters.petFriendly) {
    items = items.filter((s) => s.petFriendly);
  }
  if (filters.wifiVerifiedOnly) {
    items = items.filter((s) => s.isWifiVerified);
  }
  if (filters.workReadyOnly) {
    items = items.filter((s) => s.isWorkReady);
  }
  if (filters.maxMonthlyVnd && filters.maxMonthlyVnd > 0) {
    items = items.filter((s) => s.monthDisplayVnd <= filters.maxMonthlyVnd!);
  }

  const sortBy = filters.sort ?? 'featured';
  items.sort((a, b) => {
    // Undated browse only: a stay with no bookable minimum-length window left in
    // the next 90 days sinks below everything else, whatever the chosen sort is.
    // With dates the night-by-night filter already removed those stays.
    if (dateRange === null && a.hasValidWindow !== b.hasValidWindow) {
      return a.hasValidWindow ? -1 : 1;
    }
    if (sortBy === 'price_asc') return a.monthDisplayVnd - b.monthDisplayVnd;
    if (sortBy === 'savings_desc')
      return b.dealSavingsPct + b.stayLongerSavingsPct - (a.dealSavingsPct + a.stayLongerSavingsPct);
    // 'deal_savings_desc' — the order /deals promises in its headline: the
    // number printed on the card's own "Save X%" badge, biggest first.
    // 'savings_desc' above stays the combined deal + stay-longer figure the
    // search page labels "Ưu đãi lưu trú dài nhiều nhất". Ranking a page on a
    // figure the guest cannot see on that page is what made the two disagree.
    if (sortBy === 'deal_savings_desc') {
      const dealGap = b.dealSavingsPct - a.dealSavingsPct;
      if (dealGap !== 0) return dealGap;
      // Ties (two cards both showing "Save 33%") stay deterministic: the better
      // long-stay deal first, then the faster Wi-Fi.
      const longerGap = b.stayLongerSavingsPct - a.stayLongerSavingsPct;
      if (longerGap !== 0) return longerGap;
      return wifiRank(b) - wifiRank(a);
    }
    if (sortBy === 'rating_desc') return ratingRank(b) - ratingRank(a);
    if (sortBy === 'wifi_desc') return wifiRank(b) - wifiRank(a);
    // 'featured' — four tiers:
    // 1. ready to host now (a minimum stay can start within READY_NOW_DAYS)
    // 2. Paid placements (labeled "Featured · sponsored", capped at one per
    //    four live listings), then admin pins: is_featured first, then
    //    featured_rank ascending
    // 3. iCal trust: a calendar feed that really synced beats never-synced/error,
    //    because its nights are the least likely to double-book
    // 4. Wi-Fi speed descending
    if (a.isReadyNow !== b.isReadyNow) return a.isReadyNow ? -1 : 1;
    if (a.sponsored !== b.sponsored) return a.sponsored ? -1 : 1;
    // Concurrent campaigns on one placement rotate: the order changes with the
    // configured interval, so no advertiser holds a fixed position.
    if (a.sponsored && b.sponsored && a.sponsoredRotation !== b.sponsoredRotation) {
      return (a.sponsoredRotation ?? '') < (b.sponsoredRotation ?? '') ? -1 : 1;
    }
    if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
    if (a.featuredRank !== b.featuredRank) return a.featuredRank - b.featuredRank;
    const icalGap =
      Number(isIcalSynced(b.icalSyncStatus)) - Number(isIcalSynced(a.icalSyncStatus));
    if (icalGap !== 0) return icalGap;
    return wifiRank(b) - wifiRank(a);
  });

  return items;
}

export async function getStayDetailBySlug(slug: string): Promise<StayDetail | null> {
  const [stayRes, feeConfig, discoveryConfig] = await Promise.all([
    dbQuery(
      `SELECT s.*,
              EXISTS (
                SELECT 1 FROM stay_sponsorships ss
                WHERE ss.stay_id = s.id AND ss.status = 'active'
                  AND ss.starts_at <= NOW() AND ss.ends_at > NOW()
              ) AS sponsored_active,
              u.id AS host_user_id, u.full_name AS host_name, u.nationality AS host_nationality,
              u.avatar_url AS user_avatar_url, u.bio_en AS user_bio_en, u.bio_vi AS user_bio_vi,
              u.identity_verified AS user_identity_verified,
              d.id AS d_id, d.slug AS destination_slug, d.name_en AS destination_name_en,
              d.name_vi AS destination_name_vi, d.region_en, d.region_vi,
              d.tagline_en, d.tagline_vi, d.climate_en, d.climate_vi,
              d.visa_summary_en, d.visa_summary_vi, d.visa_details_en, d.visa_details_vi,
              d.monthly_cost_usd, d.avg_wifi_mbps, d.hero_image AS dest_hero_image,
              d.map_x AS dest_map_x, d.map_y AS dest_map_y,
              COALESCE(p.beds_count, r.beds_count) AS beds_count,
              COALESCE(p.max_guests, r.max_guests) AS max_guests,
              COALESCE(p.room_bedrooms, r.bedrooms) AS room_bedrooms,
              COALESCE(p.room_bathrooms, r.bathrooms) AS room_bathrooms,
              COALESCE(p.room_area_sqm, r.area_sqm) AS room_area_sqm,
              p.wholesale_7_vnd, p.wholesale_14_vnd, p.wholesale_21_vnd, p.wholesale_30_vnd,
              p.compare_30_vnd, p.extra_night_vnd, p.is_deal_featured, p.deal_month_label,
              p.ical_sync_status
       FROM stays s
       JOIN users u ON u.id = s.host_id
       JOIN destinations d ON d.id = s.destination_id
       -- Same pairing rule as search: the presented room is the cheapest listed
       -- package's own room. The r lateral survives only as the fallback for a
       -- stay whose packages are all unlisted, so its header never goes blank.
       LEFT JOIN LATERAL (
         SELECT sp.wholesale_7_vnd, sp.wholesale_14_vnd, sp.wholesale_21_vnd,
                sp.wholesale_30_vnd, sp.compare_30_vnd, sp.extra_night_vnd,
                sp.is_deal_featured, sp.deal_month_label,
                sr.beds_count, sr.max_guests,
                sr.bedrooms AS room_bedrooms, sr.bathrooms AS room_bathrooms,
                sr.area_sqm AS room_area_sqm, sr.ical_sync_status
         FROM stay_packages sp
         JOIN stay_rooms sr ON sr.id = sp.room_id
         WHERE sp.stay_id = s.id AND sp.is_listed = TRUE
         ORDER BY sp.wholesale_30_vnd ASC
         LIMIT 1
       ) p ON TRUE
       LEFT JOIN LATERAL (
         SELECT * FROM stay_rooms sr WHERE sr.stay_id = s.id ORDER BY sr.max_guests DESC LIMIT 1
       ) r ON TRUE
       WHERE s.slug = $1`,
      [slug]
    ),
    getPlatformFeeConfig(),
    getLocalDiscoveryConfig(),
  ]);

  const row = stayRes.rows[0];
  if (!row) return null;

  const lsRes = await dbQuery<{ slug: string }>(
    `SELECT l.slug FROM stay_lifestyles sl JOIN lifestyles l ON l.id = sl.lifestyle_id WHERE sl.stay_id = $1`,
    [row.id]
  );
  const card = mapStayRowToCard(
    row,
    lsRes.rows.map((x) => x.slug),
    feeConfig
  );

  const roomsRes = await dbQuery(
    `SELECT * FROM stay_rooms WHERE stay_id = $1 ORDER BY max_guests ASC`,
    [row.id]
  );

  const pkgsRes = await dbQuery(
    `SELECT * FROM stay_packages WHERE stay_id = $1 AND is_listed = TRUE ORDER BY wholesale_30_vnd ASC`,
    [row.id]
  );

  const today = getTodayIsoVietnam();
  const horizon = addDaysIso(today, 90);
  const [locksRes, reviewsRes, placesRes] = await Promise.all([
    dbQuery<{
      room_id: string;
      stay_date: string | Date;
      booked_units: number;
      blocked_units: number;
      held_units: number;
      custom_nightly_vnd: string | number | null;
      min_nights: number | null;
    }>(
      `SELECT room_id, stay_date, booked_units, blocked_units, COALESCE(held_units, 0) AS held_units,
              custom_nightly_vnd, min_nights
       FROM room_night_locks
       WHERE room_id = ANY($1::uuid[]) AND stay_date >= $2::date AND stay_date <= $3::date`,
      [roomsRes.rows.map((rm) => String(rm.id)), today, horizon]
    ),
    dbQuery<{
      id: string;
      guest_name: string;
      rating: number;
      comment: string;
      host_reply: string | null;
      host_replied_at: string | Date | null;
      created_at: string | Date;
      wifi_speed_rating: number | null;
      wifi_stability_rating: number | null;
      wifi_work_rating: number | null;
      wifi_comment: string | null;
    }>(
      `SELECT sr.id,
              COALESCE(u.full_name, 'Verified Guest') AS guest_name,
              sr.rating,
              sr.comment,
              sr.host_reply,
              sr.host_replied_at,
              sr.created_at,
              sr.wifi_speed_rating,
              sr.wifi_stability_rating,
              sr.wifi_work_rating,
              sr.wifi_comment
       FROM stay_reviews sr
       LEFT JOIN users u ON u.id = sr.guest_id
       WHERE sr.stay_id = $1
       ORDER BY sr.created_at DESC`,
      [row.id]
    ),
    dbQuery<{
      id: string;
      slug: string;
      name: string;
      category: string;
      address: string;
      lat: string | number | null;
      lng: string | number | null;
      price_range: string;
      opening_hours: string;
      description_en: string;
      description_vi: string;
      image_url: string;
      verification_status: string;
      neighborhood_name_en: string | null;
      neighborhood_name_vi: string | null;
      partner_name: string | null;
      partner_perk: string | null;
      distance_label: string | null;
      snp_source: string | null;
      snp_host_note: string | null;
      website: string;
      is_onsite: boolean;
      is_featured: boolean;
      rating: string | number | null;
      review_count: number | null;
    }>(
      `SELECT p.id, p.slug, p.name, p.category, p.address, p.lat, p.lng,
              p.price_range, p.opening_hours,
              p.description_en, p.description_vi, p.image_url, p.verification_status,
              p.rating, p.review_count, p.website, p.is_onsite, p.is_featured,
              n.name_en AS neighborhood_name_en, n.name_vi AS neighborhood_name_vi,
              CASE WHEN lp.partnership_status = 'active' THEN lp.business_name ELSE NULL END AS partner_name,
              CASE WHEN lp.partnership_status = 'active' THEN lp.perk_offer ELSE NULL END AS partner_perk,
              snp.distance_label, snp.source AS snp_source, snp.host_note AS snp_host_note
       FROM places p
       LEFT JOIN neighborhoods n ON n.id = p.neighborhood_id
       LEFT JOIN local_partners lp ON lp.id = p.partner_id
       LEFT JOIN stay_nearby_places snp ON snp.place_id = p.id AND snp.stay_id = $1
       WHERE p.destination_id = $2 AND p.verification_status = 'verified'
       ORDER BY (snp.place_id IS NOT NULL) DESC, p.is_featured DESC, p.name ASC
       LIMIT 60`,
      [row.id, row.d_id]
    ).catch(() => ({ rows: [] })),
  ]);

  const localPlaces: LocalDiscoveryPlace[] = placesRes.rows.map((p) => ({
    id: String(p.id),
    slug: String(p.slug),
    name: String(p.name),
    category: String(p.category),
    address: String(p.address ?? ''),
    lat: toNullableNumber(p.lat),
    lng: toNullableNumber(p.lng),
    priceRange: String(p.price_range ?? ''),
    openingHours: String(p.opening_hours ?? ''),
    descriptionEn: String(p.description_en ?? ''),
    descriptionVi: String(p.description_vi ?? ''),
    imageUrl: String(p.image_url ?? ''),
    neighborhoodNameEn: p.neighborhood_name_en ? String(p.neighborhood_name_en) : null,
    neighborhoodNameVi: p.neighborhood_name_vi ? String(p.neighborhood_name_vi) : null,
    partnerName: p.partner_name ? String(p.partner_name) : null,
    partnerPerk: p.partner_perk ? String(p.partner_perk) : null,
    verificationStatus: String(p.verification_status ?? 'verified'),
    distanceLabel: p.distance_label ? String(p.distance_label) : undefined,
    website: String(p.website ?? ''),
    isOnsite: Boolean(p.is_onsite),
    linkSource:
      p.snp_source === 'host_suggested'
        ? ('host_suggested' as const)
        : p.snp_source === 'curated'
          ? ('curated' as const)
          : null,
    hostNote: p.snp_host_note ? String(p.snp_host_note) : undefined,
    rating: toNullableNumber(p.rating),
    reviewCount: toNullablePositiveInt(p.review_count),
  }));

  // Rank per spec §7: onsite → host-approved links → curated links →
  // category radius (needs stay+place coords) → featured/fill. Pure fn in
  // src/lib/discovery-ranking.ts; distances privacy-rounded before they can
  // reach any client payload.
  const ranked = rankStayPlaces(
    placesRes.rows.map((p) => ({
      id: String(p.id),
      name: String(p.name),
      category: String(p.category),
      lat: toNullableNumber(p.lat),
      lng: toNullableNumber(p.lng),
      isFeatured: Boolean(p.is_featured),
      isOnsite: Boolean(p.is_onsite),
      linkSource:
        p.snp_source === 'host_suggested'
          ? ('host_suggested' as const)
          : p.snp_source === 'curated'
            ? ('curated' as const)
            : null,
    })),
    {
      stayLat: toNullableNumber(row.lat),
      stayLng: toNullableNumber(row.lng),
      radiiMeters: discoveryConfig.radiiMeters,
      limit: 60,
    }
  );
  const rankIndex = new Map(ranked.map((r, i) => [r.id, i]));
  const distanceById = new Map(ranked.map((r) => [r.id, r.distanceMeters] as const));
  localPlaces.sort(
    (a, b) => (rankIndex.get(a.id) ?? 999) - (rankIndex.get(b.id) ?? 999)
  );
  for (const pl of localPlaces) {
    pl.distanceMeters = distanceById.get(pl.id) ?? null;
  }

  const rooms: StayRoomDetail[] = roomsRes.rows.map((rm) => {
    const unitsTotal = toNum(rm.units_total, 1);
    const roomLocks = locksRes.rows.filter((l) => l.room_id === String(rm.id));
    const unavailableDates = roomLocks
      .filter(
        (l) => toNum(l.booked_units) + toNum(l.blocked_units) + toNum(l.held_units) >= unitsTotal,
      )
      .map((l) =>
        l.stay_date instanceof Date
          ? l.stay_date.toISOString().slice(0, 10)
          : String(l.stay_date).slice(0, 10)
      );

    const customPricesByDate: Record<string, number> = {};
    const minNightsByDate: Record<string, number> = {};
    for (const l of roomLocks) {
      const iso =
        l.stay_date instanceof Date
          ? l.stay_date.toISOString().slice(0, 10)
          : String(l.stay_date).slice(0, 10);
      if (l.custom_nightly_vnd !== null && l.custom_nightly_vnd !== undefined) {
        const val = toNum(l.custom_nightly_vnd);
        if (val > 0) customPricesByDate[iso] = val;
      }
      if (l.min_nights !== null && l.min_nights !== undefined) {
        const mn = toNum(l.min_nights);
        if (mn > 0) minNightsByDate[iso] = mn;
      }
    }

    const roomPackages = pkgsRes.rows
      .filter((p) => String(p.room_id) === String(rm.id))
      .map((p) => ({
        id: String(p.id),
        nameEn: String(p.name_en),
        nameVi: String(p.name_vi),
        descriptionEn: String(p.description_en),
        descriptionVi: String(p.description_vi),
        validFrom:
          p.valid_from instanceof Date
            ? p.valid_from.toISOString().slice(0, 10)
            : String(p.valid_from).slice(0, 10),
        validTo:
          p.valid_to instanceof Date
            ? p.valid_to.toISOString().slice(0, 10)
            : String(p.valid_to).slice(0, 10),
        wholesale7Vnd: toNum(p.wholesale_7_vnd),
        wholesale14Vnd: toNum(p.wholesale_14_vnd),
        wholesale21Vnd: toNum(p.wholesale_21_vnd),
        wholesale30Vnd: toNum(p.wholesale_30_vnd),
        compare30Vnd: p.compare_30_vnd ? toNum(p.compare_30_vnd) : null,
        extraNightVnd: toNum(p.extra_night_vnd),
        dealMonthLabel: String(p.deal_month_label ?? 'Next Month'),
      }));

    return {
      id: String(rm.id),
      nameEn: String(rm.name_en),
      nameVi: String(rm.name_vi),
      descriptionEn: String(rm.description_en),
      descriptionVi: String(rm.description_vi),
      maxGuests: toNum(rm.max_guests, 2),
      bedsCount: toNum(rm.beds_count, 1),
      bedrooms: toNullablePositiveInt(rm.bedrooms),
      bathrooms: toNullablePositiveInt(rm.bathrooms),
      areaSqm: toNullablePositiveInt(rm.area_sqm),
      unitsTotal,
      roomImage: String(rm.room_image),
      roomFeatures: parseJsonArray<string>(rm.room_features),
      icalUrl: rm.ical_url ? String(rm.ical_url) : null,
      icalLastSyncedAt: rm.ical_last_synced_at
        ? new Date(String(rm.ical_last_synced_at)).toISOString()
        : null,
      icalSyncStatus: String(rm.ical_sync_status ?? 'idle'),
      packages: roomPackages,
      unavailableDates,
      customPricesByDate,
      minNightsByDate,
    };
  });

  const reviews: StayGuestReviewItem[] = reviewsRes.rows.map((rv) => ({
    id: String(rv.id),
    guestName: String(rv.guest_name),
    rating: toNum(rv.rating, 5),
    comment: String(rv.comment),
    hostReply: rv.host_reply ? String(rv.host_reply) : null,
    hostRepliedAt: rv.host_replied_at
      ? new Date(String(rv.host_replied_at)).toISOString()
      : null,
    createdAt: new Date(String(rv.created_at)).toISOString(),
    wifiSpeedRating: toNullablePositiveInt(rv.wifi_speed_rating),
    wifiStabilityRating: toNullablePositiveInt(rv.wifi_stability_rating),
    wifiWorkRating: toNullablePositiveInt(rv.wifi_work_rating),
    wifiComment: rv.wifi_comment ? String(rv.wifi_comment) : null,
  }));

  const reviewsCount = reviews.length;
  const reviewsAvg =
    reviewsCount > 0
      ? Number(
          (reviews.reduce((s, r) => s + r.rating, 0) / reviewsCount).toFixed(2)
        )
      : null;

  // Guest Wi-Fi quality — displayed as its own block, never merged with the
  // host-declared figures. "Verified by Guests" needs ALL of:
  //   1. ≥5 distinct completed bookings with Wi-Fi ratings in the last 90 days
  //   2. average ≥4.5/5 over those recent ratings
  //   3. no unresolved high/urgent Wi-Fi complaint ticket
  //   (the 90-day window is condition 1+2's data window)
  const wifiStatsRes = await dbQuery<{
    review_count: number;
    booking_count: number;
    avg_rating: string | number | null;
    recent_booking_count: number;
    recent_avg_rating: string | number | null;
    has_open_complaint: boolean;
  }>(
    `WITH wifi_reviews AS (
       SELECT r.booking_id,
              r.created_at,
              (COALESCE(r.wifi_speed_rating, 0) + COALESCE(r.wifi_stability_rating, 0) + COALESCE(r.wifi_work_rating, 0))::numeric /
                NULLIF(
                  (CASE WHEN r.wifi_speed_rating IS NOT NULL THEN 1 ELSE 0 END +
                   CASE WHEN r.wifi_stability_rating IS NOT NULL THEN 1 ELSE 0 END +
                   CASE WHEN r.wifi_work_rating IS NOT NULL THEN 1 ELSE 0 END), 0
                ) AS review_avg
       FROM stay_reviews r
       WHERE r.stay_id = $1
         AND (r.wifi_speed_rating IS NOT NULL
           OR r.wifi_stability_rating IS NOT NULL
           OR r.wifi_work_rating IS NOT NULL)
     ),
     agg AS (
       SELECT count(*)::int AS review_count,
              count(DISTINCT r.booking_id)::int AS booking_count,
              avg(r.review_avg)::numeric AS avg_rating,
              count(*) FILTER (WHERE r.created_at >= NOW() - INTERVAL '90 days')::int AS recent_count,
              count(DISTINCT r.booking_id) FILTER (WHERE r.created_at >= NOW() - INTERVAL '90 days')::int AS recent_booking_count,
              avg(r.review_avg) FILTER (WHERE r.created_at >= NOW() - INTERVAL '90 days')::numeric AS recent_avg_rating
       FROM wifi_reviews r
     )
     SELECT agg.review_count,
            agg.booking_count,
            agg.avg_rating,
            agg.recent_booking_count,
            agg.recent_avg_rating,
            EXISTS (
              SELECT 1 FROM support_tickets t
              WHERE t.stay_id = $1
                AND t.category = 'listing_accuracy'
                AND t.issue_sub_category IN ('wifi_speed_mismatch', 'wifi_or_property_issue')
                AND t.priority IN ('high', 'urgent')
                AND t.status NOT IN ('resolved', 'closed')
            ) AS has_open_complaint
     FROM agg`,
    [row.id]
  );
  const wifiStats = wifiStatsRes.rows[0];
  const wifiGuestReviewCount = wifiStats ? toNum(wifiStats.review_count) : 0;
  const wifiGuestAvgRating =
    wifiStats && wifiStats.avg_rating !== null && wifiGuestReviewCount > 0
      ? Number(toNum(wifiStats.avg_rating).toFixed(1))
      : null;
  const wifiGuestRecentBookingCount = wifiStats ? toNum(wifiStats.recent_booking_count) : 0;
  const wifiVerifiedByGuests = Boolean(
    wifiStats &&
      wifiGuestRecentBookingCount >= 5 &&
      wifiStats.recent_avg_rating !== null &&
      toNum(wifiStats.recent_avg_rating) >= 4.5 &&
      !wifiStats.has_open_complaint
  );

  // The detail page already loads 90 days of room_night_locks per room, so the
  // card it publishes measures readiness from exactly the same data the date
  // picker validates against.
  const detailReadiness = resolveStayReadiness({
    todayIso: today,
    minNights: effectiveMinNightsFor(row, feeConfig.defaultMinNights),
    openRoomsBlockedNights: rooms
      .filter((rm) => rm.packages.length > 0)
      .map((rm) => new Set<string>(rm.unavailableDates)),
  });

  return {
    ...card,
    ...detailReadiness,
    hostId: String(row.host_user_id ?? row.host_id),
    hostName: String(row.host_name),
    hostNationality: String(row.host_nationality),
    hostWhatsapp: row.host_whatsapp ? String(row.host_whatsapp) : '',
    hostBioEn: String(row.host_bio_en || row.user_bio_en || ''),
    hostBioVi: String(row.host_bio_vi || row.user_bio_vi || ''),
    hostAvatarUrl: String(row.host_avatar_url || row.user_avatar_url || ''),
    hostWebsiteUrl: String(row.host_website_url || ''),
    hostVerified: Boolean(row.host_verified) || Boolean(row.user_identity_verified),
    descriptionEn: String(row.description_en),
    descriptionVi: String(row.description_vi),
    registrationCode: String(row.registration_code ?? ''),
    checkinFrom: String(row.checkin_from ?? '14:00'),
    checkoutBefore: String(row.checkout_before ?? '12:00'),
    defaultMinNights: clampHostMinNights(toNum(row.default_min_nights, POLICY_MIN_NIGHTS)),
    houseRules: parseHouseRules(row.house_rules),
    reviews,
    reviewsAvg,
    reviewsCount,
    wifiTestedAt: row.wifi_tested_at
      ? new Date(String(row.wifi_tested_at)).toISOString()
      : null,
    wifiTesterNote: row.wifi_tester_note ? String(row.wifi_tester_note) : null,
    wifiStatus: normalizeWifiStatus(row.wifi_status),
    speedtestProofUrl: row.speedtest_proof_url ? String(row.speedtest_proof_url) : null,
    wifiGuestAvgRating,
    wifiGuestReviewCount,
    wifiGuestRecentBookingCount,
    wifiVerifiedByGuests,
    workspaceVideoUrl: row.workspace_video_url ? String(row.workspace_video_url) : null,
    workspaceSummaryEn: String(row.workspace_summary_en),
    workspaceSummaryVi: String(row.workspace_summary_vi),
    workspacePhotoUrl: String(row.workspace_photo_url),
    wheelchairFriendly: Boolean(row.wheelchair_friendly),
    galleryImages: parseJsonArray<string>(row.gallery_images),
    amenities: parseJsonArray<string>(row.amenities),
    nearbyCoworking: parseJsonArray<CoworkingSpot>(row.nearby_coworking),
    livingCosts: parseLivingCosts(row.living_costs),
    sharedAreaSqm: toNullablePositiveInt(row.shared_area_sqm),
    localPlaces,
    rooms,
    destination: {
      id: String(row.d_id),
      slug: String(row.destination_slug),
      nameEn: String(row.destination_name_en),
      nameVi: String(row.destination_name_vi),
      regionEn: String(row.region_en),
      regionVi: String(row.region_vi),
      taglineEn: String(row.tagline_en),
      taglineVi: String(row.tagline_vi),
      climateEn: String(row.climate_en),
      climateVi: String(row.climate_vi),
      visaSummaryEn: String(row.visa_summary_en),
      visaSummaryVi: String(row.visa_summary_vi),
      visaDetailsEn: String(row.visa_details_en),
      visaDetailsVi: String(row.visa_details_vi),
      monthlyCostUsd: toNum(row.monthly_cost_usd),
      avgWifiMbps: toNum(row.avg_wifi_mbps),
      heroImage: String(row.dest_hero_image),
      mapX: Number(row.dest_map_x),
      mapY: Number(row.dest_map_y),
      liveStaysCount: 1,
    },
  };
}

export async function getDestinationLocalPlaces(destinationSlug: string): Promise<LocalDiscoveryPlace[]> {
  try {
    const res = await dbQuery<{
      id: string;
      slug: string;
      name: string;
      category: string;
      address: string;
      lat: string | number | null;
      lng: string | number | null;
      price_range: string;
      opening_hours: string;
      description_en: string;
      description_vi: string;
      image_url: string;
      verification_status: string;
      rating: string | number | null;
      review_count: number | null;
      website: string;
      is_onsite: boolean;
      neighborhood_name_en: string | null;
      neighborhood_name_vi: string | null;
      partner_name: string | null;
      partner_perk: string | null;
    }>(
      `SELECT p.id, p.slug, p.name, p.category, p.address, p.lat, p.lng, p.price_range, p.opening_hours,
              p.description_en, p.description_vi, p.image_url, p.verification_status,
              p.rating, p.review_count, p.website, p.is_onsite,
              n.name_en AS neighborhood_name_en, n.name_vi AS neighborhood_name_vi,
              CASE WHEN lp.partnership_status = 'active' THEN lp.business_name ELSE NULL END AS partner_name,
              CASE WHEN lp.partnership_status = 'active' THEN lp.perk_offer ELSE NULL END AS partner_perk
       FROM places p
       JOIN destinations d ON d.id = p.destination_id
       LEFT JOIN neighborhoods n ON n.id = p.neighborhood_id
       LEFT JOIN local_partners lp ON lp.id = p.partner_id
       WHERE d.slug = $1 AND p.verification_status = 'verified'
       ORDER BY p.is_featured DESC, p.category ASC, p.name ASC`,
      [destinationSlug]
    );
    return res.rows.map((p) => ({
      id: String(p.id),
      slug: String(p.slug),
      name: String(p.name),
      category: String(p.category),
      address: String(p.address ?? ''),
      lat: toNullableNumber(p.lat),
      lng: toNullableNumber(p.lng),
      priceRange: String(p.price_range ?? ''),
      openingHours: String(p.opening_hours ?? ''),
      descriptionEn: String(p.description_en ?? ''),
      descriptionVi: String(p.description_vi ?? ''),
      imageUrl: String(p.image_url ?? ''),
      neighborhoodNameEn: p.neighborhood_name_en ? String(p.neighborhood_name_en) : null,
      neighborhoodNameVi: p.neighborhood_name_vi ? String(p.neighborhood_name_vi) : null,
      partnerName: p.partner_name ? String(p.partner_name) : null,
      partnerPerk: p.partner_perk ? String(p.partner_perk) : null,
      verificationStatus: String(p.verification_status ?? 'verified'),
      website: String(p.website ?? ''),
      isOnsite: Boolean(p.is_onsite),
      rating: toNullableNumber(p.rating),
      reviewCount: toNullablePositiveInt(p.review_count),
    }));
  } catch {
    return [];
  }
}

export async function getDestinationNeighborhoods(
  destinationSlug: string
): Promise<DestinationNeighborhood[]> {
  try {
    const res = await dbQuery<{
      id: string;
      slug: string;
      name_en: string;
      name_vi: string;
      summary_en: string;
      summary_vi: string;
      guide_en: string;
      guide_vi: string;
      image_url: string | null;
    }>(
      `SELECT n.id, n.slug, n.name_en, n.name_vi, n.summary_en, n.summary_vi, n.guide_en, n.guide_vi, n.image_url
       FROM neighborhoods n
       JOIN destinations d ON d.id = n.destination_id
       WHERE d.slug = $1
       ORDER BY n.name_en ASC`,
      [destinationSlug]
    );
    return res.rows.map((n) => ({
      id: String(n.id),
      slug: String(n.slug),
      nameEn: String(n.name_en),
      nameVi: String(n.name_vi),
      summaryEn: String(n.summary_en ?? ''),
      summaryVi: String(n.summary_vi ?? ''),
      guideEn: String(n.guide_en ?? ''),
      guideVi: String(n.guide_vi ?? ''),
      imageUrl: n.image_url ? String(n.image_url) : null,
    }));
  } catch {
    return [];
  }
}

export async function getDestinationLocalPartners(
  destinationSlug: string
): Promise<DestinationLocalPartner[]> {
  try {
    const res = await dbQuery<{
      id: string;
      business_name: string;
      category: string;
      perk_offer: string;
      contract_ref: string;
    }>(
      `SELECT lp.id, lp.business_name, lp.category, lp.perk_offer, lp.contract_ref
       FROM local_partners lp
       JOIN destinations d ON d.id = lp.destination_id
       WHERE d.slug = $1 AND lp.partnership_status = 'active'
       ORDER BY lp.business_name ASC`,
      [destinationSlug]
    );
    return res.rows.map((lp) => ({
      id: String(lp.id),
      businessName: String(lp.business_name),
      category: String(lp.category),
      perkOffer: String(lp.perk_offer ?? ''),
      contractRef: String(lp.contract_ref ?? ''),
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Community events (public read side). Public rows never expose organizer
// contact or submitter metadata — the mapper picks an explicit safe column
// set. "Upcoming" always means status='published' with a known start time.
// ---------------------------------------------------------------------------

export interface CommunityEvent {
  id: string;
  slug: string;
  cityEn: string;
  cityVi: string;
  titleEn: string;
  titleVi: string;
  venueEn: string;
  venueVi: string;
  imageUrl: string | null;
  eventDate: string;
  startAt: string | null;
  endAt: string | null;
  status: string;
  category: string | null;
  language: string | null;
  priceType: string;
  priceAmount: number | null;
  priceCurrency: string;
  organizerName: string | null;
  source: string;
  sourceUrl: string | null;
  sourceNote: string | null;
  registrationMode: string;
  spotsTotal: number | null;
  spotsTaken: number;
  destinationId: string | null;
  destinationSlug: string | null;
  destinationNameEn: string | null;
  destinationNameVi: string | null;
  descriptionEn: string | null;
  descriptionVi: string | null;
  programEn: string | null;
  programVi: string | null;
  conditionsEn: string | null;
  conditionsVi: string | null;
  mapsUrl: string | null;
  rsvpCount: number;
  publishedAt: string | null;
  updatedAt: string | null;
}

function mapEventRow(e: Record<string, unknown>): CommunityEvent {
  const str = (v: unknown): string => (v == null ? '' : String(v));
  const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));
  return {
    id: str(e.id),
    slug: str(e.slug),
    cityEn: str(e.city_en),
    cityVi: str(e.city_vi),
    titleEn: str(e.title_en),
    titleVi: str(e.title_vi),
    venueEn: str(e.venue_en),
    venueVi: str(e.venue_vi),
    imageUrl: strOrNull(e.image_url),
    eventDate: str(e.event_date),
    startAt: strOrNull(e.start_at),
    endAt: strOrNull(e.end_at),
    status: str(e.status || 'published'),
    category: strOrNull(e.category),
    language: strOrNull(e.language),
    priceType: str(e.price_type || 'free'),
    priceAmount: e.price_amount == null ? null : toNum(e.price_amount),
    priceCurrency: str(e.price_currency || 'USD'),
    organizerName: strOrNull(e.organizer_name),
    source: str(e.source || 'internal'),
    sourceUrl: strOrNull(e.source_url),
    sourceNote: strOrNull(e.source_note),
    registrationMode: str(e.registration_mode || 'internal'),
    spotsTotal: e.spots_total == null ? null : toNum(e.spots_total),
    spotsTaken: toNum(e.spots_taken, 0),
    destinationId: strOrNull(e.destination_id),
    destinationSlug: strOrNull(e.destination_slug),
    destinationNameEn: strOrNull(e.destination_name_en),
    destinationNameVi: strOrNull(e.destination_name_vi),
    descriptionEn: strOrNull(e.description_en),
    descriptionVi: strOrNull(e.description_vi),
    programEn: strOrNull(e.program_en),
    programVi: strOrNull(e.program_vi),
    conditionsEn: strOrNull(e.conditions_en),
    conditionsVi: strOrNull(e.conditions_vi),
    mapsUrl: strOrNull(e.maps_url),
    rsvpCount: toNum(e.rsvp_count, 0),
    publishedAt: strOrNull(e.published_at),
    updatedAt: strOrNull(e.updated_at),
  };
}

const EVENT_SELECT = `
  SELECT e.*,
    d.slug AS destination_slug,
    d.name_en AS destination_name_en,
    d.name_vi AS destination_name_vi,
    (SELECT COUNT(*) FROM event_rsvps r WHERE r.event_id = e.id) AS rsvp_count
  FROM nomad_events e
  LEFT JOIN destinations d ON d.id = e.destination_id
`;

export interface CommunityEventFilters {
  destinationId?: string;
  /** 'today' | 'weekend' | 'upcoming' (VN calendar for today/weekend). */
  when?: string;
  price?: string;
  language?: string;
  category?: string;
}

/** VN-midnight Date for `iso` (YYYY-MM-DD) plus whole days. */
function vnMidnight(iso: string, addDays = 0): Date {
  const base = new Date(`${iso}T00:00:00+07:00`);
  return new Date(base.getTime() + addDays * 86_400_000);
}

function whenBounds(when?: string): { from?: Date; to?: Date } {
  if (when === 'today') {
    const today = vnMidnight(getTodayIsoVietnam());
    return { from: today, to: vnMidnight(getTodayIsoVietnam(), 1) };
  }
  if (when === 'weekend') {
    const today = vnMidnight(getTodayIsoVietnam());
    const day = today.getDay(); // 0 Sun … 6 Sat, in VN wall time
    const satOffset = day === 6 ? 0 : day === 0 ? -1 : 6 - day;
    const sat = vnMidnight(getTodayIsoVietnam(), satOffset);
    return { from: sat, to: new Date(sat.getTime() + 2 * 86_400_000) };
  }
  return { from: new Date() };
}

/** Published upcoming events for the Community listing, with safe filters. */
export async function listPublishedEvents(
  filters: CommunityEventFilters = {},
  limit = 60
): Promise<CommunityEvent[]> {
  const clauses: string[] = [`e.status = 'published'`, 'e.start_at IS NOT NULL'];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    clauses.push(sql.replace('?', `$${params.length}`));
  };

  if (filters.destinationId) add('e.destination_id = ?', filters.destinationId);
  if (filters.category) add('e.category = ?', filters.category);
  if (filters.language) add('e.language = ?', filters.language);
  if (filters.price === 'free') clauses.push(`e.price_type = 'free'`);
  if (filters.price === 'paid') clauses.push(`e.price_type = 'paid'`);

  const { from, to } = whenBounds(filters.when);
  if (from) add('e.start_at >= ?', from);
  if (to) add('e.start_at < ?', to);

  params.push(limit);
  const res = await dbQuery<Record<string, unknown>>(
    `${EVENT_SELECT} WHERE ${clauses.join(' AND ')}
     ORDER BY e.start_at ASC LIMIT $${params.length}`,
    params
  );
  return res.rows.map(mapEventRow);
}

/** Single event for the detail page; only publicly visible statuses. */
export async function getCommunityEventBySlug(
  slug: string
): Promise<CommunityEvent | null> {
  const res = await dbQuery<Record<string, unknown>>(
    `${EVENT_SELECT}
     WHERE e.slug = $1
       AND e.status IN ('published', 'ended', 'cancelled', 'postponed')
     LIMIT 1`,
    [slug]
  );
  const row = res.rows[0];
  return row ? mapEventRow(row) : null;
}

/** Related events: same destination first, then same category (upcoming). */
export async function getRelatedCommunityEvents(
  event: CommunityEvent,
  limit = 3
): Promise<CommunityEvent[]> {
  const res = await dbQuery<Record<string, unknown>>(
    `${EVENT_SELECT}
     WHERE e.status = 'published'
       AND e.start_at IS NOT NULL
       AND e.start_at >= NOW()
       AND e.id <> $1
       AND (
         ($2::uuid IS NOT NULL AND e.destination_id = $2::uuid)
         OR (e.category IS NOT NULL AND e.category = $3)
       )
     ORDER BY (e.destination_id = $2::uuid) DESC, e.start_at ASC
     LIMIT $4`,
    [event.id, event.destinationId, event.category, limit]
  );
  return res.rows.map(mapEventRow);
}

/** Upcoming published events for a destination (destination page section). */
export async function getUpcomingEventsForDestination(
  destinationId: string,
  limit = 4,
  excludeEventId?: string
): Promise<CommunityEvent[]> {
  const res = await dbQuery<Record<string, unknown>>(
    `${EVENT_SELECT}
     WHERE e.status = 'published'
       AND e.start_at IS NOT NULL
       AND e.start_at >= NOW()
       AND e.destination_id = $1
       AND ($2::uuid IS NULL OR e.id <> $2::uuid)
     ORDER BY e.start_at ASC
     LIMIT $3`,
    [destinationId, excludeEventId ?? null, limit]
  );
  return res.rows.map(mapEventRow);
}

export function formatPropertyTypeLabel(type: string, locale: Locale): string {
  const map: Record<string, { en: string; vi: string }> = {
    apartment: { en: 'Serviced Apartment', vi: 'Căn hộ dịch vụ' },
    coliving: { en: 'Coliving House', vi: 'Nhà ở Coliving' },
    boutique_hotel: { en: 'Boutique Hotel', vi: 'Khách sạn Boutique' },
    villa: { en: 'Garden / Sea Villa', vi: 'Biệt thự riêng' },
    eco_lodge: { en: 'Eco Sanctuary', vi: 'Eco Lodge Yên Tĩnh' },
    commercial_apartment: { en: 'Monthly-Let Apartment', vi: 'Căn Hộ Thuê Theo Tháng' },
  };
  return (map[type]?.[locale] ?? type);
}
