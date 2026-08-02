import type { NextConfig } from "next";

const coopCoepHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
];

const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  // These headers apply during `next dev`. The static export served by
  // Vercel does not run this function, so `vercel.json` carries the same
  // headers for production — keep both in sync.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: coopCoepHeaders,
      },
    ];
  },
};

export default nextConfig;
