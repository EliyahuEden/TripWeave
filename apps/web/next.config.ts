import type { NextConfig } from "next";

const config: NextConfig = {
  output: process.env.TRIPWEAVE_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  devIndicators: false,
  // No framing by other sites, no content sniffing, and no full addresses sent elsewhere.
  headers: async () => [{ source: "/:path*", headers: [
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Strict-Transport-Security", value: "max-age=31536000" },
    { key: "Permissions-Policy", value: "camera=(), microphone=()" },
  ] }],
};

export default config;
