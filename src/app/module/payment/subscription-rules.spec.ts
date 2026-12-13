import { isSubscriptionActive, subscriptionExpiry } from './subscription-rules';

const now = new Date('2026-12-13T00:00:00Z');

describe('subscriptionExpiry', () => {
  it('adds the plan duration, and never expires one-off plans', () => {
    expect(subscriptionExpiry(now, 30)?.toISOString()).toBe(
      '2027-01-12T00:00:00.000Z',
    );
    expect(subscriptionExpiry(now, 0)).toBeUndefined();
    expect(subscriptionExpiry(now, undefined)).toBeUndefined();
    expect(subscriptionExpiry(now, null)).toBeUndefined();
  });
});

describe('isSubscriptionActive', () => {
  it('needs a completed payment that has not lapsed', () => {
    expect(isSubscriptionActive({ status: 'completed' }, now)).toBe(true);
    expect(
      isSubscriptionActive(
        { status: 'completed', expiresAt: new Date('2027-01-01') },
        now,
      ),
    ).toBe(true);
    expect(
      isSubscriptionActive(
        { status: 'completed', expiresAt: new Date('2026-12-12') },
        now,
      ),
    ).toBe(false);
    expect(
      isSubscriptionActive({ status: 'completed', expiresAt: now }, now),
    ).toBe(false);
  });

  it.each(['pending', 'failed', 'refunded'])(
    'is inactive when the payment is %s',
    (status) => {
      expect(isSubscriptionActive({ status }, now)).toBe(false);
    },
  );
});
