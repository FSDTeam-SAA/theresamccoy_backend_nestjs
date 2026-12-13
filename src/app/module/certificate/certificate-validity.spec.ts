import {
  addMonths,
  canRenew,
  certificateStatus,
  expiryFor,
  RENEWAL_WINDOW_DAYS,
} from './certificate-validity';

const d = (iso: string) => new Date(iso);

describe('addMonths', () => {
  it('adds calendar months', () => {
    expect(addMonths(d('2026-01-15T00:00:00Z'), 12).toISOString()).toBe(
      '2027-01-15T00:00:00.000Z',
    );
    expect(addMonths(d('2026-11-30T10:00:00Z'), 3).toISOString()).toBe(
      '2027-02-28T10:00:00.000Z',
    );
  });

  it('clamps month ends instead of overflowing, including leap years', () => {
    expect(addMonths(d('2026-01-31T00:00:00Z'), 1).toISOString()).toBe(
      '2026-02-28T00:00:00.000Z',
    );
    expect(addMonths(d('2027-01-31T00:00:00Z'), 1).toISOString()).toBe(
      '2027-02-28T00:00:00.000Z',
    );
    expect(addMonths(d('2027-12-31T00:00:00Z'), 2).toISOString()).toBe(
      '2028-02-29T00:00:00.000Z',
    );
  });
});

describe('expiryFor', () => {
  it('never expires without a validity period', () => {
    expect(expiryFor(d('2026-01-01'), 0)).toBeUndefined();
    expect(expiryFor(d('2026-01-01'), undefined)).toBeUndefined();
    expect(expiryFor(d('2026-01-01'), null)).toBeUndefined();
    expect(expiryFor(d('2026-01-01'), -5)).toBeUndefined();
  });

  it('expires after the validity period', () => {
    expect(expiryFor(d('2026-01-01T00:00:00Z'), 24)?.toISOString()).toBe(
      '2028-01-01T00:00:00.000Z',
    );
  });
});

describe('certificateStatus and renewal', () => {
  const now = d('2026-12-13T00:00:00Z');
  const inDays = (n: number) => new Date(now.getTime() + n * 86_400_000);

  it('is valid with no expiry or far from it', () => {
    expect(certificateStatus(undefined, now)).toBe('valid');
    expect(certificateStatus(inDays(RENEWAL_WINDOW_DAYS + 1), now)).toBe(
      'valid',
    );
  });

  it('is expiring inside the renewal window and expired at the moment of expiry', () => {
    expect(certificateStatus(inDays(RENEWAL_WINDOW_DAYS), now)).toBe(
      'expiring',
    );
    expect(certificateStatus(inDays(1), now)).toBe('expiring');
    expect(certificateStatus(now, now)).toBe('expired');
    expect(certificateStatus(inDays(-30), now)).toBe('expired');
  });

  it('allows renewal once the window opens, and never for certificates that do not expire', () => {
    expect(canRenew(undefined, now)).toBe(false);
    expect(canRenew(inDays(120), now)).toBe(false);
    expect(canRenew(inDays(30), now)).toBe(true);
    expect(canRenew(inDays(-10), now)).toBe(true);
  });
});
