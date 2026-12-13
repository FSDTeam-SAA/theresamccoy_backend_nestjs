/**
 * Certificate validity rules (proposal: "digital credentials, verification
 * portal, renewals"). A course with validityMonths = 0 (the default) issues
 * certificates that never expire.
 */

/** Days before expiry when a holder may renew and is reminded. */
export const RENEWAL_WINDOW_DAYS = 60;
export const REMINDER_DAYS_BEFORE = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** `issued` plus `months` calendar months (clamping 31 Jan + 1 month to 28/29 Feb). */
export function addMonths(issued: Date, months: number): Date {
  const result = new Date(issued.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

/** Expiry for a certificate issued now, or undefined when the course never expires. */
export function expiryFor(issued: Date, validityMonths?: number | null) {
  return validityMonths && validityMonths > 0
    ? addMonths(issued, validityMonths)
    : undefined;
}

export type CertificateStatus = 'valid' | 'expiring' | 'expired';

export function certificateStatus(
  expiresAt: Date | null | undefined,
  now: Date,
): CertificateStatus {
  if (!expiresAt) return 'valid';
  const ms = expiresAt.getTime() - now.getTime();
  if (ms <= 0) return 'expired';
  return ms <= RENEWAL_WINDOW_DAYS * DAY_MS ? 'expiring' : 'valid';
}

/** Renewal opens RENEWAL_WINDOW_DAYS before expiry and stays open afterwards. */
export function canRenew(expiresAt: Date | null | undefined, now: Date) {
  return certificateStatus(expiresAt, now) !== 'valid' && !!expiresAt;
}
