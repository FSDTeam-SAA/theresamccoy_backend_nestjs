import { trackProgress } from './track-progress';

const now = new Date('2026-12-13T00:00:00Z');
const inDays = (n: number) => new Date(now.getTime() + n * 86_400_000);
const none = { required: false, approved: false };

describe('trackProgress', () => {
  it('counts courses with a valid or non-expiring certificate', () => {
    const p = trackProgress(
      ['a', 'b', 'c'],
      new Map([
        ['a', undefined],
        ['b', inDays(300)],
      ]),
      none,
      now,
    );
    expect(p.steps.map((s) => [s.courseId, s.done, s.certificate])).toEqual([
      ['a', true, 'valid'],
      ['b', true, 'valid'],
      ['c', false, null],
    ]);
    expect(p.completedCourses).toBe(2);
    expect(p.percentage).toBe(67);
    expect(p.complete).toBe(false);
  });

  it('does not count an expired certificate, but counts an expiring one', () => {
    const p = trackProgress(
      ['a', 'b'],
      new Map([
        ['a', inDays(-1)],
        ['b', inDays(10)],
      ]),
      none,
      now,
    );
    expect(p.steps[0]).toMatchObject({ done: false, certificate: 'expired' });
    expect(p.steps[1]).toMatchObject({ done: true, certificate: 'expiring' });
    expect(p.complete).toBe(false);
  });

  it('is complete when every course is done', () => {
    const p = trackProgress(
      ['a', 'b'],
      new Map([
        ['a', undefined],
        ['b', undefined],
      ]),
      none,
      now,
    );
    expect(p).toMatchObject({
      complete: true,
      percentage: 100,
      capstonePending: false,
    });
  });

  it('also needs an approved capstone when one is required', () => {
    const certs = new Map([['a', undefined]]);
    const waiting = trackProgress(
      ['a'],
      certs,
      { required: true, approved: false },
      now,
    );
    expect(waiting).toMatchObject({
      complete: false,
      capstonePending: true,
      percentage: 50,
    });
    const approved = trackProgress(
      ['a'],
      certs,
      { required: true, approved: true },
      now,
    );
    expect(approved).toMatchObject({ complete: true, percentage: 100 });
  });

  it('an empty track is never complete', () => {
    expect(trackProgress([], new Map(), none, now)).toMatchObject({
      complete: false,
      percentage: 0,
    });
  });
});
