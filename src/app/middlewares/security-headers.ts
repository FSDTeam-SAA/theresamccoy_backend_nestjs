import type { NextFunction, Request, Response } from 'express';

/**
 * Baseline security headers for every API response (found missing by the OWASP ZAP API scan).
 * JSON responses need no CSP; HSTS is left to the load balancer, which terminates TLS.
 */
export function securityHeaders(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
}
