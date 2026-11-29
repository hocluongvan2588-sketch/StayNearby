import { describe, expect, it } from 'vitest';
import { classifyTripStage, isCancelledTrip, tripActionsFor } from '@/lib/trip-stage';

describe('My Trips stage classification', () => {
  it('never infers the stage from the calendar alone', () => {
    // Dates are irrelevant to the classifier: only explicit journey state counts.
    expect(
      classifyTripStage({ status: 'RESERVED_LOCKED', bookingStatus: 'confirmed', stayStatus: 'upcoming' })
    ).toBe('upcoming');
    expect(
      classifyTripStage({ status: 'confirmed', bookingStatus: 'confirmed', stayStatus: 'checked_in' })
    ).toBe('in_stay');
    expect(
      classifyTripStage({ status: 'confirmed', bookingStatus: 'confirmed', stayStatus: 'in_house' })
    ).toBe('in_stay');
    expect(
      classifyTripStage({ status: 'CHECKED_IN_COMPLETED', bookingStatus: 'confirmed', stayStatus: 'checked_out' })
    ).toBe('completed');
  });

  it('treats no-show, cancellation and refunds as finished trips', () => {
    expect(classifyTripStage({ status: 'confirmed', stayStatus: 'no_show' })).toBe('completed');
    expect(classifyTripStage({ status: 'cancelled', bookingStatus: 'cancelled', stayStatus: 'upcoming' })).toBe(
      'completed'
    );
    expect(
      classifyTripStage({ status: 'REFUNDED_WIFI_MISMATCH', bookingStatus: 'confirmed', stayStatus: 'upcoming' })
    ).toBe('completed');
    expect(isCancelledTrip({ status: 'confirmed', bookingStatus: 'expired' })).toBe(true);
  });

  it('keeps awaiting-payment bookings in the upcoming tab', () => {
    expect(
      classifyTripStage({ status: 'PENDING_PAYMENT', bookingStatus: 'pending_payment', stayStatus: 'upcoming' })
    ).toBe('upcoming');
  });

  it('offers only the actions that belong to each stage', () => {
    const upcoming = tripActionsFor('upcoming', { guestConfirmed: false });
    expect(upcoming).toContain('confirm_checkin');
    expect(upcoming).toContain('update_arrival');
    expect(upcoming).toContain('cancel');
    expect(upcoming).not.toContain('review');
    expect(upcoming).not.toContain('community');

    const confirmedUpcoming = tripActionsFor('upcoming', { guestConfirmed: true });
    expect(confirmedUpcoming).not.toContain('confirm_checkin');

    const inStay = tripActionsFor('in_stay', { guestConfirmed: true });
    expect(inStay).toContain('local_guide');
    expect(inStay).toContain('community');
    expect(inStay).toContain('support');
    expect(inStay).not.toContain('cancel');
    expect(inStay).not.toContain('review');

    const completed = tripActionsFor('completed', {});
    expect(completed).toContain('review');
    expect(completed).toContain('book_again');
    expect(completed).not.toContain('confirm_checkin');
    expect(completed).not.toContain('cancel');
  });

  it('never offers a review for a cancelled or no-show trip', () => {
    const cancelled = tripActionsFor('completed', { cancelled: true });
    expect(cancelled).not.toContain('review');
    expect(cancelled).toEqual(expect.arrayContaining(['support', 'book_again']));

    const noShow = tripActionsFor('completed', { noShow: true, completedStay: false });
    expect(noShow).not.toContain('review');

    const checkedOut = tripActionsFor('completed', { completedStay: true });
    expect(checkedOut).toContain('review');

    const notCompleted = tripActionsFor('completed', { completedStay: false });
    expect(notCompleted).not.toContain('review');
  });

  it('keeps a pending-payment trip to payment + support only', () => {
    const actions = tripActionsFor('upcoming', { pendingPayment: true });
    expect(actions).toContain('pay_fee');
    expect(actions).not.toContain('confirm_checkin');
    expect(actions).not.toContain('message_host');
  });
});
