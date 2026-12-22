/** Shared by scripts/render.ts (릴스) and scripts/render-carousel.ts (캐러셀 탭): asset server + cached Remotion bundle. */
import { bundle } from "@remotion/bundler";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { DATA_DIR, resolveDataPath } from "../src/lib/server/store";

const ROOT = process.cwd();
const ENTRY = path.join(ROOT, "src", "remotion", "index.ts");
const SOURCE_DIRS = [path.join(ROOT, "src", "remotion"), path.join(ROOT, "src", "lib")];

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

/** Serves DATA_DIR so Chromium can load project images/audio over HTTP. */
export function startAssetServer(): Promise<{ origin: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).replace(/^\/+/, "");
      const file = resolveDataPath(rel);
      if (!existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "Access-Control-Allow-Origin": "*",
      });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(400).end();
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ origin: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}

async function sourceHash(): Promise<string> {
  const hash = createHash("sha1");
  const walk = async (dir: string): Promise<void> => {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const stat = await fs.stat(full);
        hash.update(`${full}:${stat.size}:${stat.mtimeMs}`);
      }
    }
  };
  for (const dir of SOURCE_DIRS) await walk(dir);
  return hash.digest("hex").slice(0, 12);
}

export async function getBundle(onProgress: (p: number) => void): Promise<string> {
  const outDir = path.join(DATA_DIR, ".bundle", await sourceHash());
  if (existsSync(path.join(outDir, "index.html"))) return outDir;
  await fs.rm(path.join(DATA_DIR, ".bundle"), { recursive: true, force: true });
  return bundle({ entryPoint: ENTRY, outDir, publicDir: path.join(ROOT, "public"), onProgress });
}
