import { createSlidingWindowLimiter, type RateLimitResult } from "@/lib/rate-limit-core";

const defaultLimiter = createSlidingWindowLimiter({
  maxRequests: 60,
  windowMs: 60 * 60 * 1000,
  windowString: "1 h",
  maxTrackedKeys: 2000,
  redisPrefix: "loksaathi:ratelimit",
});

export function checkInMemoryRateLimit(
  identifier: string,
  now: number = Date.now()
): RateLimitResult {
  return defaultLimiter.checkInMemory(identifier, now);
}

export function _resetInMemoryRateLimiter(): void {
  defaultLimiter.resetMemory();
}

export async function checkRateLimit(identifier: string): Promise<RateLimitResult> {
  return defaultLimiter.check(identifier);
}
