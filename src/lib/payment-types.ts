export type PaymentProvider = 'vietqr' | 'stripe';
export type PaymentPurpose =
  | 'booking_fee'
  | 'membership_pass'
  | 'stay_extension_fee'
  | 'stay_sponsorship';

export const NOMAD_PASS_PRICE_VND = 2_680_000;

export interface PaymentGatewayStatus {
  stripeLive: boolean;
  vietqrLive: boolean;
  nomadPassPriceVnd: number;
  vietqrBankPreview: {
    bankBin: string;
    accountNoMasked: string;
    accountName: string;
  } | null;
}

export interface GatewayTransactionDTO {
  id: string;
  purpose: PaymentPurpose;
  bookingId: string | null;
  provider: PaymentProvider | 'sandbox';
  mode: 'live' | 'sandbox';
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  amountVnd: number;
  currency: string;
  referenceCode: string;
  checkoutUrl: string | null;
  qrImageUrl: string | null;
  bankDetails: {
    bankBin: string;
    accountNo: string;
    accountName: string;
  } | null;
  /**
   * P9A — true when this is the session the guest already had open for the
   * same obligation (second tab / retried redirect). No new obligation was
   * created and no second payment can be made.
   */
  reused?: boolean;
}
