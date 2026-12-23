import {
  Injectable,
  NestMiddleware,
  Logger,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RateLimitService } from '../services/rate-limit.service';

type RateLimitRule = {
  prefix: string;
  windowMs: number;
  max: number;
};

const RULES: RateLimitRule[] = [
  { prefix: '/auth/login', windowMs: 15 * 60_000, max: 10 },
  { prefix: '/auth/signup/step1', windowMs: 60 * 60_000, max: 30 },
  { prefix: '/auth/signup', windowMs: 60 * 60_000, max: 20 },
  { prefix: '/auth/google', windowMs: 15 * 60_000, max: 30 },
  { prefix: '/auth/forgot-password', windowMs: 60 * 60_000, max: 10 },
  { prefix: '/auth/reset-password', windowMs: 60 * 60_000, max: 10 },
  { prefix: '/auth/resend-verification', windowMs: 60 * 60_000, max: 10 },
  { prefix: '/public/site/track', windowMs: 60_000, max: 120 },
  { prefix: '/org/leads', windowMs: 60_000, max: 30 },
  { prefix: '/public/forms/embed-session', windowMs: 60_000, max: 60 },
];

function clientKey(req: Request): string {
  // Rely on Express-sanitized req.ip (configured with app.set('trust proxy', 1))
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Distributed rate-limit middleware backed by PostgreSQL via RateLimitService.
 * Counters are shared across all API instances behind a load balancer.
 *
 * Falls back to allowing the request if the database is unavailable, so a
 * DB outage never blocks legitimate traffic (fail-open).
 */
@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RateLimitMiddleware.name);

  constructor(private readonly rateLimitService: RateLimitService) {}

  use(req: Request, res: Response, next: NextFunction) {
    const path = (req.path || req.url.split('?')[0] || '').toLowerCase();
    const rule = RULES.find(
      (candidate) =>
        path === candidate.prefix || path.startsWith(`${candidate.prefix}/`),
    );
    if (!rule) return next();

    const key = `${clientKey(req)}:${rule.prefix}`;

    this.rateLimitService
      .checkAndIncrement(key, rule.windowMs, rule.max)
      .then(({ allowed, retryAfterSeconds }) => {
        if (!allowed) {
          res.setHeader('Retry-After', String(retryAfterSeconds));
          return res.status(429).json({
            statusCode: 429,
            error: 'Too Many Requests',
            message: 'Too many attempts. Please try again later.',
          });
        }
        return next();
      })
      .catch((err) => {
        // Fail-open: if the DB is down, don't block legitimate traffic.
        this.logger.warn(`Rate-limit DB check failed, allowing request: ${err}`);
        return next();
      });
  }
}
