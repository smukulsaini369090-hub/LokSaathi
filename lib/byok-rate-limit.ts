import { createSlidingWindowLimiter, type RateLimitResult } from "@/lib/rate-limit-core";

const byokLimiter = createSlidingWindowLimiter({
  maxRequests: 240,
  windowMs: 60 * 60 * 1000,
  windowString: "1 h",
  maxTrackedKeys: 2000,
  redisPrefix: "loksaathi:byok-rl",
});

/**
 * Enforces DoS/Redis-exhaustion burst limits on caller-supplied BYOK API key requests
 * without consuming the shared server-quota `checkRateLimit` budget.
 */
export async function checkByokRateLimit(identifier: string): Promise<RateLimitResult> {
  return byokLimiter.check(identifier);
}

export function _resetByokRateLimiter(): void {
  byokLimiter.resetMemory();
}
