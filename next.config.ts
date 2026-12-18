import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

function readReleaseEnv(): { version: string; buildId: string } {
  const generatedPath = join(process.cwd(), "public/release-manifest.json");
  if (existsSync(generatedPath)) {
    try {
      const parsed = JSON.parse(readFileSync(generatedPath, "utf-8"));
      if (parsed?.version && parsed?.buildId) {
        return { version: String(parsed.version), buildId: String(parsed.buildId) };
      }
    } catch {}
  }
  const releasesPath = join(process.cwd(), "data/releases.json");
  if (existsSync(releasesPath)) {
    try {
      const doc = JSON.parse(readFileSync(releasesPath, "utf-8"));
      const latest = doc?.releases?.[0];
      if (latest?.version) {
        return { version: String(latest.version), buildId: `${latest.version}-bundled` };
      }
    } catch {}
  }
  return { version: "1.6.0", buildId: "1.6.0-bundled" };
}

const releaseEnv = readReleaseEnv();

const withSerwist = withSerwistInit({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  cacheOnNavigation: true,
  reloadOnOnline: false,
});

const isDev = process.env.NODE_ENV === "development";

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://generativelanguage.googleapis.com",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: {},
  env: {
    NEXT_PUBLIC_APP_VERSION: releaseEnv.version,
    NEXT_PUBLIC_APP_BUILD_ID: releaseEnv.buildId,
  },
  outputFileTracingIncludes: {
    "/api/**/*": ["./data/packs/**/*", "./data/prompts/**/*", "./data/*.json"],
    "/schemes/[id]": ["./data/packs/**/*", "./data/*.json"],
    "/schemes/[id]/opengraph-image": ["./data/packs/**/*", "./data/*.json", "./data/fonts/**/*"],
    "/sitemap.xml": ["./data/packs/server-index.json", "./data/*.json"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=(self)",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache",
          },
        ],
      },
      {
        source: "/release-manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
      {
        source: "/manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400",
          },
        ],
      },
      {
        source: "/packs/manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/packs/:file(.*\\.[a-f0-9]{8}\\.json)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/api/(.*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, private, max-age=0",
          },
        ],
      },
      {
        source: "/api/schemes",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, s-maxage=60, stale-while-revalidate=300, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default withSerwist(nextConfig);
