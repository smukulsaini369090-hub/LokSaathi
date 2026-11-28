import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const WINDOW_MS = 60 * 60 * 1000; // 1 hour sliding window
const MAX_REQUESTS_PER_WINDOW = 60;
const MAX_TRACKED_KEYS = 2000;

const memoryBuckets = new Map<string, number[]>();

let ratelimit: Ratelimit | null = null;

function pruneMemoryBuckets(now: number): void {
  for (const [key, timestamps] of memoryBuckets.entries()) {
    const active = timestamps.filter((ts) => now - ts < WINDOW_MS);
    if (active.length === 0) {
      memoryBuckets.delete(key);
    } else if (active.length !== timestamps.length) {
      memoryBuckets.set(key, active);
    }
  }
}

export function checkInMemoryRateLimit(
  identifier: string,
  now: number = Date.now()
): { success: boolean; remaining: number } {
  const key = identifier || "anonymous";
  const existing = memoryBuckets.get(key) || [];
  const active = existing.filter((ts) => now - ts < WINDOW_MS);

  if (active.length >= MAX_REQUESTS_PER_WINDOW) {
    memoryBuckets.set(key, active);
    return { success: false, remaining: 0 };
  }

  if (!memoryBuckets.has(key) && memoryBuckets.size >= MAX_TRACKED_KEYS) {
    pruneMemoryBuckets(now);
    if (memoryBuckets.size >= MAX_TRACKED_KEYS) {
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
    remaining: Math.max(0, MAX_REQUESTS_PER_WINDOW - active.length),
  };
}

export function _resetInMemoryRateLimiter(): void {
  memoryBuckets.clear();
}

function getRateLimiter(): Ratelimit | null {
  if (ratelimit) return ratelimit;

  const rawUrl = process.env.UPSTASH_REDIS_REST_URL || "";
  const rawToken = process.env.UPSTASH_REDIS_REST_TOKEN || "";

  const url = rawUrl.replace(/^["']|["']$/g, "").trim();
  const token = rawToken.replace(/^["']|["']$/g, "").trim();

  if (!url || !token || !url.startsWith("http")) {
    return null;
  }

  const redis = new Redis({
    url,
    token,
  });

  ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(MAX_REQUESTS_PER_WINDOW, "1 h"),
    analytics: false,
    prefix: "loksaathi:ratelimit",
  });

  return ratelimit;
}

export async function checkRateLimit(
  identifier: string
): Promise<{ success: boolean; remaining: number }> {
  const limiter = getRateLimiter();

  if (!limiter) {
    return checkInMemoryRateLimit(identifier);
  }

  try {
    const { success, remaining } = await limiter.limit(identifier || "anonymous");
    return { success, remaining };
  } catch (error) {
    console.error("Rate limiter error, engaging bounded in-memory limiter:", error);
    return checkInMemoryRateLimit(identifier);
  }
}
