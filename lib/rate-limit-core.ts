import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

export interface SlidingWindowConfig {
  maxRequests: number;
  windowMs: number;
  windowString: `${number} ${"ms" | "s" | "m" | "h" | "d"}`;
  maxTrackedKeys: number;
  redisPrefix: string;
}

export interface RateLimitResult {
  success: boolean;
  remaining: number;
}

export function createSlidingWindowLimiter(config: SlidingWindowConfig) {
  const memoryBuckets = new Map<string, number[]>();
  let ratelimit: Ratelimit | null = null;

  function pruneMemoryBuckets(now: number): void {
    for (const [key, timestamps] of memoryBuckets.entries()) {
      const active = timestamps.filter((ts) => now - ts < config.windowMs);
      if (active.length === 0) {
        memoryBuckets.delete(key);
      } else if (active.length !== timestamps.length) {
        memoryBuckets.set(key, active);
      }
    }
  }

  function checkInMemory(identifier: string, now: number = Date.now()): RateLimitResult {
    const key = (identifier || "anonymous").slice(0, 80);
    const existing = memoryBuckets.get(key) || [];
    const active = existing.filter((ts) => now - ts < config.windowMs);

    if (active.length >= config.maxRequests) {
      memoryBuckets.set(key, active);
      return { success: false, remaining: 0 };
    }

    if (!memoryBuckets.has(key) && memoryBuckets.size >= config.maxTrackedKeys) {
      pruneMemoryBuckets(now);
      if (memoryBuckets.size >= config.maxTrackedKeys) {
        const oldestKey = memoryBuckets.keys().next().value;
        if (oldestKey !== undefined) {
          memoryBuckets.delete(oldestKey);
        }
      }
    }

    active.push(now);
    memoryBuckets.set(key, active);
    return {
      success: true,
      remaining: Math.max(0, config.maxRequests - active.length),
    };
  }

  function getRedisLimiter(): Ratelimit | null {
    if (ratelimit) return ratelimit;

    const rawUrl = process.env.UPSTASH_REDIS_REST_URL || "";
    const rawToken = process.env.UPSTASH_REDIS_REST_TOKEN || "";
    const url = rawUrl.replace(/^["']|["']$/g, "").trim();
    const token = rawToken.replace(/^["']|["']$/g, "").trim();

    if (!url || !token || !url.startsWith("http")) {
      return null;
    }

    const redis = new Redis({ url, token });
    ratelimit = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(config.maxRequests, config.windowString),
      analytics: false,
      prefix: config.redisPrefix,
    });
    return ratelimit;
  }

  async function check(identifier: string): Promise<RateLimitResult> {
    const limiter = getRedisLimiter();
    if (!limiter) {
      return checkInMemory(identifier);
    }

    try {
      const { success, remaining } = await limiter.limit(
        (identifier || "anonymous").slice(0, 80)
      );
      return { success, remaining };
    } catch (error) {
      console.error("Rate limiter error, engaging bounded in-memory limiter:", error);
      return checkInMemory(identifier);
    }
  }

  function resetMemory(): void {
    memoryBuckets.clear();
  }

  return {
    check,
    checkInMemory,
    resetMemory,
  };
}
