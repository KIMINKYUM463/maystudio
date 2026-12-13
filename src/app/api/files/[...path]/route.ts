import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { resolveDataPath } from "@/lib/server/store";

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

type Ctx = { params: Promise<{ path: string[] }> };

const IN_BROWSER = typeof window !== "undefined";
const RANGE_CHUNK = 2 * 1024 * 1024;

/** Serves media under data/projects and data/catalog only, with Range support for video/audio seeking. */
export async function GET(request: Request, { params }: Ctx) {
  const segments = (await params).path;
  // Project media plus the ready-made stay catalog photos.
  if (segments[0] !== "projects" && segments[0] !== "catalog") return new Response("Not found", { status: 404 });
  let file: string;
  try {
    file = resolveDataPath(segments.join("/"));
  } catch {
    return new Response("Bad path", { status: 400 });
  }
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) return new Response("Not found", { status: 404 });

  let size: number;
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error("not a file");
    size = stat.size;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const url = new URL(request.url);
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  };
  if (url.searchParams.has("download")) {
    const name = url.searchParams.get("download") || path.basename(file);
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
  }

  const range = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    // 메이 12/13 아이폰 「이 페이지를 열 수 없음」(음성 생성·장면 편집에서 탭이 꺼짐): 웹사이트판은 파일을 통째로 메모리에 읽어
    // 넘긴다. 영상·소리 태그는 「bytes=0-」처럼 끝까지 달라고 해서, 클립마다·되감을 때마다 파일 전체가 메모리에 올라갔다.
    // 한 번에 2MB까지만 준다 — 브라우저는 206 을 받으면 나머지를 이어서 요청한다.
    if (IN_BROWSER) end = Math.min(end, start + RANGE_CHUNK - 1);
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const stream = toWeb(createReadStream(file, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  const stream = toWeb(createReadStream(file));
  return new Response(stream, { headers: { ...headers, "Content-Length": String(size) } });
}

/** The website edition's fs returns a web stream already (and the browser stream polyfill has no toWeb). */
function toWeb(stream: unknown): ReadableStream {
  return stream instanceof ReadableStream ? stream : (Readable.toWeb(stream as Readable) as ReadableStream);
}
