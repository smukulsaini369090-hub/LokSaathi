import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("In-Memory Fallback Rate Limiter (lib/rate-limit.ts)", () => {
  const envSnapshot = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...envSnapshot };
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });

  afterEach(() => {
    process.env = { ...envSnapshot };
    vi.restoreAllMocks();
  });

  it("enforces bounded sliding-window rate limit in memory when Upstash env vars are absent instead of failing open", async () => {
    const { checkRateLimit, _resetInMemoryRateLimiter } = await import("@/lib/rate-limit");
    _resetInMemoryRateLimiter?.();

    const ip = "203.0.113.77";
    let lastRes = { success: true, remaining: 60 };
    for (let i = 0; i < 60; i++) {
      lastRes = await checkRateLimit(ip);
      expect(lastRes.success).toBe(true);
    }

    const blocked = await checkRateLimit(ip);
    expect(blocked.success).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it("falls back to bounded in-memory limiter when Upstash Redis throws an error", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://unreachable-upstash.invalid";
    process.env.UPSTASH_REDIS_REST_TOKEN = "bad-token";

    vi.doMock("@upstash/ratelimit", () => ({
      Ratelimit: Object.assign(
        class FailingRatelimit {
          limit = vi.fn().mockRejectedValue(new Error("Upstash timeout"));
        },
        { slidingWindow: vi.fn() }
      ),
    }));
    vi.doMock("@upstash/redis", () => ({
      Redis: class MockRedis {},
    }));

    const { checkRateLimit, _resetInMemoryRateLimiter } = await import("@/lib/rate-limit");
    _resetInMemoryRateLimiter?.();

    const ip = "203.0.113.88";
    for (let i = 0; i < 60; i++) {
      const ok = await checkRateLimit(ip);
      expect(ok.success).toBe(true);
    }
    const blocked = await checkRateLimit(ip);
    expect(blocked.success).toBe(false);
    expect(blocked.remaining).toBe(0);
  });
});
