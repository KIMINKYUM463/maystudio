import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // 레퍼런스 릴스 mp4(20MB 안팎)를 올리는 길이 proxy를 거친다 — 기본 10MB면 잘린다 (12/14).
  experimental: { proxyClientMaxBodySize: "200mb" },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
