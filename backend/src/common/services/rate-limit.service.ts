import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

/**
 * Distributed rate-limit store backed by PostgreSQL.
 *
 * Replaces the in-memory Map so counters are shared across all API instances
 * behind a load balancer. Rows carry a `resetAt` timestamp; entries whose
 * window has expired are treated as empty and pruned periodically.
 */
@Injectable()
export class RateLimitService implements OnModuleInit {
  private readonly logger = new Logger(RateLimitService.name);
  private readonly pruneIntervalMs = 60 * 60 * 1000; // prune every hour
  private pruneTimer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Start periodic prune of expired rate-limit rows.
    this.pruneExpired();
    this.pruneTimer = setInterval(() => this.pruneExpired(), this.pruneIntervalMs);
  }

  /**
   * Checks and increments the rate-limit counter for a given key.
   * Returns { allowed: boolean; retryAfterSeconds: number }.
   */
  async checkAndIncrement(
    key: string,
    windowMs: number,
    max: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const now = Date.now();
    const resetAt = new Date(now + windowMs);

    // Try to find an existing non-expired row.
    const existing = await this.prisma.rateLimit.findUnique({
      where: { key },
    });

    if (existing) {
      const existingResetMs = existing.resetAt.getTime();
      if (existingResetMs <= now) {
        // Window expired — reset the counter.
        await this.prisma.rateLimit.update({
          where: { key },
          data: { count: 1, resetAt },
        });
        return { allowed: true, retryAfterSeconds: 0 };
      }

      // Window still active — increment.
      const nextCount = existing.count + 1;
      if (nextCount > max) {
        const retryAfter = Math.max(1, Math.ceil((existingResetMs - now) / 1000));
        return { allowed: false, retryAfterSeconds: retryAfter };
      }

      await this.prisma.rateLimit.update({
        where: { key },
        data: { count: nextCount },
      });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    // No existing row — create one.
    await this.prisma.rateLimit.create({
      data: { key, count: 1, resetAt },
    });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private async pruneExpired() {
    try {
      const now = new Date();
      await this.prisma.rateLimit.deleteMany({
        where: { resetAt: { lt: now } },
      });
    } catch (err) {
      this.logger.warn(`Rate-limit prune failed: ${err}`);
    }
  }
}
