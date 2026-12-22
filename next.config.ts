import type { NextConfig } from "next";

function extractAllowedOrigins(rawUrl?: string): string[] {
  if (!rawUrl) return [];
  const results: string[] = [];
  for (const part of rawUrl.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const normalized = trimmed
        .replace(/^turns:/i, "https:")
        .replace(/^turn:/i, "http:");
      const parsed = new URL(normalized);
      if (
        parsed.protocol === "ws:" ||
        parsed.protocol === "wss:" ||
        parsed.protocol === "http:" ||
        parsed.protocol === "https:"
      ) {
        results.push(parsed.origin);
      }
    } catch {
      // Ignore malformed env URL
    }
  }
  return results;
}

function buildStrictCsp(): string {
  const isDev = process.env.NODE_ENV !== "production";
  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : "'self' 'unsafe-inline'";

  const connectSet = new Set<string>([
    "'self'",
    "blob:",
    "data:",
    "wss://zirla-ws.luthfiyusuf.me",
    "https://zirla-ws.luthfiyusuf.me",
  ]);
  for (const origin of extractAllowedOrigins(
    process.env.NEXT_PUBLIC_SIGNALING_URL
  )) {
    connectSet.add(origin);
    if (origin.startsWith("wss://")) {
      connectSet.add(origin.replace(/^wss:/i, "https:"));
    } else if (origin.startsWith("ws://")) {
      connectSet.add(origin.replace(/^ws:/i, "http:"));
    }
  }
  for (const origin of extractAllowedOrigins(process.env.NEXT_PUBLIC_TURN_URL)) {
    connectSet.add(origin);
  }

  return [
    "default-src 'self' blob: data:",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${Array.from(connectSet).join(" ")}`,
    "img-src 'self' blob: data:",
    "media-src 'self' blob: data:",
    "font-src 'self' data:",
    "manifest-src 'self' https://vercel.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ") + ";";
}

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: buildStrictCsp(),
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "no-referrer",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=()",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Service-Worker-Allowed",
            value: "/",
          },
        ],
      },
      {
        source: "/manifest.json",
        headers: [
          {
            key: "Content-Type",
            value: "application/manifest+json",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
