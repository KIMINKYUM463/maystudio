import type { NextConfig } from "next";

/** 웹사이트판(NEXT_PUBLIC_MAYSTUDIO_WEB=1): 서버 코드를 브라우저에서 돌리도록 node 모듈을 src/web/node 로 바꿔 끼운다. */
const WEB = process.env.NEXT_PUBLIC_MAYSTUDIO_WEB === "1";
const browser = (file: string) => ({ browser: file });
const FS = browser("./src/web/node/fs.ts");
const PATH = browser("./src/web/node/path.ts");
const MISC = browser("./src/web/node/misc.ts");

const nextConfig: NextConfig = {
  cacheComponents: true,
  // 레퍼런스 릴스 mp4(20MB 안팎)를 올리는 길이 proxy를 거친다 — 기본 10MB면 잘린다 (12/14).
  experimental: { proxyClientMaxBodySize: "200mb" },
  partialPrefetching: true,
  // 웹사이트판 개발 서버가 기존 개발 서버(3001)와 빌드 폴더를 같이 쓰지 않게.
  distDir: process.env.MAYSTUDIO_DIST_DIR ?? ".next",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    resolveAlias: WEB
      ? {
          "node:fs": FS,
          "node:fs/promises": FS,
          fs: FS,
          "node:path": PATH,
          path: PATH,
          // crypto/stream/os/util keep Next's own browser polyfills (other libraries need them).
          "node:child_process": MISC,
          child_process: MISC,
          sharp: browser("./src/web/node/sharp.ts"),
          "@/lib/server/render-job": browser("./src/web/render-job.ts"),
          "@/lib/server/carousel-job": browser("./src/web/carousel-job.ts"),
          "@/lib/server/audio-trim": browser("./src/web/audio-trim.ts"),
          "@/lib/server/shop/uhd": browser("./src/web/uhd-job.ts"),
        }
      : {
          // The computer edition never runs the in-browser server; bundling it would pull server modules into the page.
          "@/web/WebBackend": "./src/web/WebBackendOff.tsx",
        },
  },
};

export default nextConfig;
