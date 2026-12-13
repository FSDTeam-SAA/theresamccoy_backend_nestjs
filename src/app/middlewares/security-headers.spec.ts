import type { NextFunction, Request, Response } from 'express';
import { securityHeaders } from './security-headers';

describe('securityHeaders', () => {
  it('sets the baseline headers and continues', () => {
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
    } as unknown as Response;
    const next = jest.fn() as NextFunction;

    securityHeaders({} as Request, res, next);

    expect(headers).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    expect(next).toHaveBeenCalledTimes(1);
  });
});
