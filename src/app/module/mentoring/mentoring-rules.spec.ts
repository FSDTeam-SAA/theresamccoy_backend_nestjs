import {
  canCancel,
  endsAt,
  normaliseMeetingLink,
  overlaps,
  reminderWindow,
} from './mentoring-rules';

const at = (iso: string, durationMinutes = 45) => ({
  startsAt: new Date(iso),
  durationMinutes,
});

describe('overlaps', () => {
  it('detects overlapping sessions', () => {
    expect(
      overlaps(at('2027-01-10T10:00:00Z'), at('2027-01-10T10:30:00Z')),
    ).toBe(true);
    expect(
      overlaps(at('2027-01-10T10:00:00Z', 60), at('2027-01-10T10:10:00Z', 10)),
    ).toBe(true);
  });

  it('lets back-to-back and separate sessions coexist', () => {
    expect(
      overlaps(at('2027-01-10T10:00:00Z', 45), at('2027-01-10T10:45:00Z')),
    ).toBe(false);
    expect(
      overlaps(at('2027-01-10T10:00:00Z'), at('2027-01-11T10:00:00Z')),
    ).toBe(false);
  });

  it('is symmetric', () => {
    const a = at('2027-01-10T10:00:00Z');
    const b = at('2027-01-10T10:20:00Z');
    expect(overlaps(a, b)).toBe(overlaps(b, a));
  });
});

describe('canCancel', () => {
  const now = new Date('2027-01-10T00:00:00Z');
  it('allows cancelling early enough and refuses late cancellations', () => {
    expect(canCancel(new Date('2027-01-11T00:00:00Z'), now, 24)).toBe(true);
    expect(canCancel(new Date('2027-01-10T23:59:00Z'), now, 24)).toBe(false);
    expect(canCancel(new Date('2027-01-10T01:00:00Z'), now, 0)).toBe(true);
    expect(canCancel(new Date('2027-01-09T23:00:00Z'), now, 0)).toBe(false);
  });
});

describe('helpers', () => {
  it('computes the end of a session and the reminder window', () => {
    expect(endsAt(at('2027-01-10T10:00:00Z', 30)).toISOString()).toBe(
      '2027-01-10T10:30:00.000Z',
    );
    const w = reminderWindow(new Date('2027-01-10T00:00:00Z'));
    expect(w.to.toISOString()).toBe('2027-01-11T00:00:00.000Z');
  });

  it.each([
    ['https://meet.example.com/abc', 'https://meet.example.com/abc'],
    ['  https://zoom.us/j/123?pwd=x ', 'https://zoom.us/j/123?pwd=x'],
  ])('keeps a good meeting link %s', (input, expected) => {
    expect(normaliseMeetingLink(input)).toBe(expected);
  });

  it.each([
    'http://x.example',
    'javascript:alert(1)',
    'https://u:p@x.example',
    'nope',
    '',
    '  ',
    undefined,
  ])('drops an unusable meeting link %s', (input) => {
    expect(normaliseMeetingLink(input)).toBeUndefined();
  });
});
