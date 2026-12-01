import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/dm": ["./public/legacy/dm.html"],
    "/play": ["./public/legacy/play.html"],
    "/h": ["./public/legacy/help.html"],
    "/print": ["./public/legacy/print.html"],
  },
  async rewrites() {
    return [
      { source: "/content.json", destination: "/api/content" },
    ];
  },
};

export default nextConfig;
