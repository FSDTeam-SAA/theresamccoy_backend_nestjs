/**
 * Subscription plan rules. A plan with durationDays = 0 is a one-off purchase
 * that never lapses (how all plans behaved before durations existed).
 */
export const MAX_PLAN_DAYS = 3650;

/** When a subscription bought at `paidAt` lapses; undefined for plans without a duration. */
export function subscriptionExpiry(paidAt: Date, durationDays?: number | null) {
  return durationDays && durationDays > 0
    ? new Date(paidAt.getTime() + durationDays * 86_400_000)
    : undefined;
}

/** A completed payment still entitles the buyer to the plan. */
export function isSubscriptionActive(
  payment: { status: string; expiresAt?: Date | null },
  now: Date,
) {
  if (payment.status !== 'completed') return false;
  return !payment.expiresAt || payment.expiresAt.getTime() > now.getTime();
}
