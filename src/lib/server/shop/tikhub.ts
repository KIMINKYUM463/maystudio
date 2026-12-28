import type { ShopPlatform } from "@/lib/shop/types";

/**
 * TikHub (메이 12/27 「틱허브로 할거야」): 레퍼 영상 받기 + 같은 상품 해외 영상 찾기.
 * TikHub 는 자기 사이트 말고는 브라우저에서 바로 부르는 걸 막는다(CORS 허용 목록) → 웹판(브라우저에서 도는 서버 코드)은
 * 사이트 서버 /api/tikhub 를 거친다. 설치판(Node)은 바로 부른다. 키는 수강생 것을 요청마다 머리글로만 넘긴다(저장·기록 안 함).
 * 응답 모양은 공식 문서에 없어서(2026-12 조사) 여러 경로를 차례로 찾는 느슨한 읽기로 쓴다.
 */
const BASE = "https://api.tikhub.io";
const inBrowser = () => typeof window !== "undefined";

/** 프록시가 받아 주는 길 (돈 드는 다른 API 로 새지 않게) */
export const TIKHUB_ALLOWED_PATHS = [
  "/api/v1/tiktok/app/v3/fetch_one_video_by_share_url",
  "/api/v1/tiktok/app/v3/fetch_video_search_result",
  "/api/v1/douyin/app/v3/fetch_one_video_by_share_url",
  "/api/v1/douyin/web/fetch_one_video_by_share_url",
  "/api/v1/douyin/search/fetch_video_search_v2",
  "/api/v1/xiaohongshu/app_v2/get_note_detail",
  "/api/v1/xiaohongshu/web_v3/fetch_note_detail",
  "/api/v1/xiaohongshu/app_v2/search_notes",
  "/api/v1/instagram/v3/get_post_info",
  "/api/v1/instagram/v2/search_reels",
  "/api/v1/youtube/web_v2/get_video_streams_v2",
  "/api/v1/youtube/web_v2/get_shorts_search_v2",
] as const;

/** 요금(달러) — 2026-12-27 TikHub 가격표. 화면에서 찾기 전에 보여 준다. */
export const TIKHUB_COST_USD: Record<string, number> = {
  "tiktok-search": 0.001,
  "douyin-search": 0.01,
  "xiaohongshu-search": 0.01,
  "xiaohongshu-detail": 0.01,
  "youtube-search": 0.002,
  "youtube-streams": 0.004,
  "instagram-search": 0.002,
  "instagram-detail": 0.008,
  "tiktok-detail": 0.001,
  "douyin-detail": 0.001,
};

export class TikhubError extends Error {}

export async function tikhubCall(
  key: string,
  path: (typeof TIKHUB_ALLOWED_PATHS)[number],
  query: Record<string, string | number> = {},
  body?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const token = key.trim();
  if (!token) throw new TikhubError("같은 상품 영상 찾기는 TikHub 키가 있어야 해요. 설정에서 TikHub 키를 넣어 주세요.");
  const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
  const res = inBrowser()
    ? await fetch("/api/tikhub", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-tikhub-key": token },
        body: JSON.stringify({ path, query, body }),
      })
    : await fetch(`${BASE}${path}${qs ? `?${qs}` : ""}`, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {}
  if (!res.ok) {
    const detail = (json.detail ?? json) as { message?: string; message_zh?: string } | undefined;
    const msg = detail?.message || (json.error as string) || text.slice(0, 200);
    if (res.status === 401) throw new TikhubError("TikHub 키가 맞지 않아요. 설정에서 키를 다시 넣어 주세요.");
    if (res.status === 402) throw new TikhubError("TikHub 잔액이 부족해요. TikHub 사이트에서 충전해 주세요.");
    if (res.status === 429) throw new TikhubError("TikHub 요청이 너무 많아요. 잠시 뒤 다시 해 주세요.");
    // 메이 12/28: 영어 오류 그대로 보이면 수강생이 못 읽는다 → 한국어로
    if (/won't be charged/i.test(text)) throw new TikhubError(`검색이 잠깐 안 됐어요(돈은 안 나갔어요). 잠시 뒤 다시 눌러 주세요. (${res.status})`);
    throw new TikhubError(`검색 서버(TikHub) 오류예요. 잠시 뒤 다시 해 주세요. (${res.status}: ${msg.slice(0, 80)})`);
  }
  return json;
}

/* ---------- 느슨한 읽기 ---------- */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const get = (o: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((cur, k) => (isObj(cur) ? cur[k] : Array.isArray(cur) ? cur[Number(k)] : undefined), o);
const firstStr = (o: unknown, paths: string[]): string => {
  for (const p of paths) {
    const v = get(o, p);
    if (typeof v === "string" && v) return v;
  }
  return "";
};
const firstNum = (o: unknown, paths: string[]): number | undefined => {
  for (const p of paths) {
    const v = Number(get(o, p));
    if (Number.isFinite(v) && v > 0) return v;
  }
  return undefined;
};
/** 깊이 들어가며 조건에 맞는 객체를 모은다 (모양이 바뀌어도 찾게). */
function collect(root: unknown, test: (o: Obj) => boolean, limit = 80): Obj[] {
  const out: Obj[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (out.length >= limit || depth > 9 || seen.has(v)) return;
    if (Array.isArray(v)) {
      seen.add(v);
      v.forEach((x) => walk(x, depth + 1));
    } else if (isObj(v)) {
      seen.add(v);
      if (test(v)) {
        out.push(v);
        return;
      }
      Object.values(v).forEach((x) => walk(x, depth + 1));
    }
  };
  walk(root, 0);
  return out;
}

export type FoundVideo = {
  platform: ShopPlatform;
  key: string;
  url: string;
  title: string;
  author: string;
  coverUrl: string;
  durationSec?: number;
  likes?: number;
  /** 바로 받을 수 있는 mp4 (없으면 받을 때 상세를 한 번 더 부른다) */
  mediaUrl?: string;
  width?: number;
  height?: number;
  korean?: boolean;
};

const HANGUL = /[가-힣]/;

/** 틱톡·더우인 aweme 모양 하나 → FoundVideo */
function fromAweme(a: Obj, platform: "tiktok" | "douyin"): FoundVideo | null {
  const id = String(a.aweme_id ?? a.id ?? "");
  if (!id) return null;
  const mediaUrl = firstStr(a, [
    "video.play_addr_h264.url_list.0",
    "video.play_addr.url_list.0",
    "video.bit_rate.0.play_addr.url_list.0",
    "video.download_addr.url_list.0",
  ]);
  const durRaw = firstNum(a, ["video.duration", "duration"]);
  const author = firstStr(a, ["author.nickname", "author.unique_id"]);
  const uid = firstStr(a, ["author.unique_id"]);
  const title = String(a.desc ?? "");
  const region = firstStr(a, ["region", "author.region"]);
  return {
    platform,
    key: id,
    url:
      firstStr(a, ["share_url", "share_info.share_url"]) ||
      (platform === "tiktok" ? `https://www.tiktok.com/@${uid || "_"}/video/${id}` : `https://www.douyin.com/video/${id}`),
    title,
    author,
    coverUrl: pickCover(a),
    durationSec: durRaw ? (durRaw > 1000 ? durRaw / 1000 : durRaw) : undefined,
    likes: firstNum(a, ["statistics.digg_count", "stats.diggCount"]),
    mediaUrl: mediaUrl || undefined,
    width: firstNum(a, ["video.play_addr.width", "video.width"]),
    height: firstNum(a, ["video.play_addr.height", "video.height"]),
    korean: region === "KR" || HANGUL.test(title) || HANGUL.test(author),
  };
}

const looksAweme = (o: Obj) => "aweme_id" in o && isObj(o.video);

/* ---------- 찾기 ---------- */
/**
 * 메이 12/28 「검색 결과에 썸네일이 안 나오는 게 있다」: 더우인 썸네일 주소 중 「-ex-」 서버(p5-ex-gddgtc 등)는
 * 연결이 자주 끊긴다. 주소 목록에서 그런 서버가 아닌 것을 먼저 고른다(jpeg 우선 — 사파리·webp 문제 피하기).
 */
function pickCover(a: Record<string, unknown>): string {
  const urls: string[] = [];
  for (const key of ["cover", "origin_cover", "dynamic_cover"]) {
    const list = ((a.video as Record<string, unknown> | undefined)?.[key] as { url_list?: unknown } | undefined)?.url_list;
    if (Array.isArray(list)) urls.push(...list.filter((u): u is string => typeof u === "string" && u.startsWith("http")));
  }
  const ok = urls.filter((u) => !/-ex-/.test(new URL(u).host));
  return ok.find((u) => /\.jpe?g/.test(u)) ?? ok[0] ?? urls[0] ?? "";
}

export async function searchVideos(key: string, platform: ShopPlatform, keyword: string): Promise<FoundVideo[]> {
  if (platform === "tiktok") {
    const r = await tikhubCall(key, "/api/v1/tiktok/app/v3/fetch_video_search_result", {
      keyword,
      offset: 0,
      count: 20,
      sort_type: 1,
      publish_time: 0,
      region: "US",
    });
    return collect(r.data, looksAweme).flatMap((a) => fromAweme(a, "tiktok") ?? []);
  }
  if (platform === "douyin") {
    const r = await tikhubCall(key, "/api/v1/douyin/search/fetch_video_search_v2", {}, {
      keyword,
      cursor: 0,
      sort_type: "1",
      publish_time: "0",
      filter_duration: "0-1",
      content_type: "1",
      search_id: "",
      backtrace: "",
    });
    return collect(r.data, looksAweme).flatMap((a) => fromAweme(a, "douyin") ?? []);
  }
  if (platform === "xiaohongshu") {
    // 메이 12/28 「샤오홍슈는 검색 좀 되게」: TikHub 샤오홍슈 검색이 자주 400(돈 안 나감)으로 실패 → 조건을 줄여 가며 3번까지 다시
    const tries: Record<string, string | number>[] = [
      { keyword, page: 1, sort_type: "popularity_descending", note_type: "视频笔记" },
      { keyword, page: 1, note_type: "视频笔记" },
      { keyword, page: 1 },
    ];
    let r: Record<string, unknown> | null = null;
    for (const [i, q] of tries.entries()) {
      try {
        r = await tikhubCall(key, "/api/v1/xiaohongshu/app_v2/search_notes", q);
        break;
      } catch (e) {
        if (!(e instanceof TikhubError) || !/돈은 안 나갔어요/.test(e.message)) throw e;
        if (i === tries.length - 1)
          throw new TikhubError("샤오홍슈 검색이 지금 검색 서버 쪽 문제로 안 돼요(돈은 안 나갔어요). \"샤오홍슈에서 직접 찾기\"로 찾아서 영상 링크를 \"링크로 넣기\"에 붙여 넣어 주세요.");
        await new Promise((ok) => setTimeout(ok, 1500));
      }
    }
    if (!r) return [];
    const notes = collect(r.data, (o) => typeof o.id === "string" && (typeof o.title === "string" || typeof o.display_title === "string" || isObj(o.user)));
    return notes.map((n) => {
      const id = String(n.id);
      const xsec = firstStr(n, ["xsec_token"]);
      return {
        platform: "xiaohongshu" as const,
        key: id,
        url: `https://www.xiaohongshu.com/explore/${id}${xsec ? `?xsec_token=${encodeURIComponent(xsec)}` : ""}`,
        title: firstStr(n, ["title", "display_title", "desc"]),
        author: firstStr(n, ["user.nickname", "user.name"]),
        coverUrl: firstStr(n, ["images_list.0.url", "cover.url", "image_list.0.url", "cover.url_default"]),
        likes: firstNum(n, ["likes", "liked_count", "interact_info.liked_count"]),
        durationSec: firstNum(n, ["video_info_v2.capa.duration", "video.duration"]),
      };
    });
  }
  if (platform === "youtube") {
    const r = await tikhubCall(key, "/api/v1/youtube/web_v2/get_shorts_search_v2", { keyword, sort_by: "view_count" });
    return collect(r.data, (o) => typeof o.video_id === "string").map((v) => ({
      platform: "youtube" as const,
      key: String(v.video_id),
      url: `https://www.youtube.com/shorts/${String(v.video_id)}`,
      title: firstStr(v, ["title"]),
      author: firstStr(v, ["author", "channel_title", "channel_name"]),
      coverUrl: firstStr(v, ["thumbnails.0.url", "thumbnail", "thumbnail_url"]),
      likes: firstNum(v, ["views", "view_count"]),
    }));
  }
  if (platform === "instagram") {
    const r = await tikhubCall(key, "/api/v1/instagram/v2/search_reels", { keyword });
    return collect(r.data, (o) => typeof o.code === "string" && ("video_versions" in o || "media_type" in o)).map((m) => ({
      platform: "instagram" as const,
      key: String(m.code),
      url: `https://www.instagram.com/reel/${String(m.code)}/`,
      title: firstStr(m, ["caption.text"]),
      author: firstStr(m, ["user.username"]),
      coverUrl: firstStr(m, ["image_versions2.candidates.0.url", "thumbnail_url"]),
      likes: firstNum(m, ["like_count", "play_count"]),
      durationSec: firstNum(m, ["video_duration"]),
      mediaUrl: firstStr(m, ["video_versions.0.url"]) || undefined,
      korean: HANGUL.test(firstStr(m, ["caption.text"])),
    }));
  }
  return [];
}

/** 링크 하나 → 플랫폼 */
export function platformOf(url: string): ShopPlatform | null {
  if (/tiktok\.com/i.test(url)) return "tiktok";
  if (/douyin\.com|iesdouyin\.com/i.test(url)) return "douyin";
  if (/xiaohongshu\.com|xhslink\.com|rednote\.com/i.test(url)) return "xiaohongshu";
  if (/youtube\.com|youtu\.be/i.test(url)) return "youtube";
  if (/instagram\.com/i.test(url)) return "instagram";
  return null;
}

function youtubeId(url: string): string {
  return url.match(/(?:shorts\/|v=|youtu\.be\/)([\w-]{11})/)?.[1] ?? "";
}

/** 링크 하나의 정보 + 받을 mp4 주소 (레퍼 받기 · 링크로 소스 넣기 · 찾은 영상 받기). */
export async function videoByUrl(key: string, url: string): Promise<FoundVideo> {
  const platform = platformOf(url);
  if (!platform) throw new TikhubError("틱톡·더우인·샤오홍슈·유튜브·인스타 링크만 받을 수 있어요.");
  if (platform === "tiktok" || platform === "douyin") {
    const path =
      platform === "tiktok"
        ? "/api/v1/tiktok/app/v3/fetch_one_video_by_share_url"
        : "/api/v1/douyin/app/v3/fetch_one_video_by_share_url";
    let r = await tikhubCall(key, path, { share_url: url });
    let a = collect(r.data, looksAweme, 1)[0];
    if (!a && platform === "douyin") {
      r = await tikhubCall(key, "/api/v1/douyin/web/fetch_one_video_by_share_url", { share_url: url });
      a = collect(r.data, looksAweme, 1)[0];
    }
    const v = a ? fromAweme(a, platform) : null;
    if (!v?.mediaUrl) throw new TikhubError("이 영상을 받을 수 없어요(지워졌거나 비공개일 수 있어요). 다른 링크로 해 주세요.");
    return v;
  }
  if (platform === "instagram") {
    const r = await tikhubCall(key, "/api/v1/instagram/v3/get_post_info", { url });
    const m = collect(r.data, (o) => "video_versions" in o || "code" in o, 1)[0];
    const mediaUrl = firstStr(m, ["video_versions.0.url"]);
    if (!m || !mediaUrl) throw new TikhubError("이 인스타 게시물에서 영상을 찾지 못했어요. 릴스 링크인지 확인해 주세요.");
    return {
      platform,
      key: firstStr(m, ["code"]) || url,
      url,
      title: firstStr(m, ["caption.text"]),
      author: firstStr(m, ["user.username"]),
      coverUrl: firstStr(m, ["image_versions2.candidates.0.url"]),
      likes: firstNum(m, ["like_count"]),
      durationSec: firstNum(m, ["video_duration"]),
      mediaUrl,
      korean: HANGUL.test(firstStr(m, ["caption.text"])),
    };
  }
  if (platform === "youtube") {
    const id = youtubeId(url);
    if (!id) throw new TikhubError("유튜브 영상 번호를 찾지 못했어요. 쇼츠 링크를 넣어 주세요.");
    const r = await tikhubCall(key, "/api/v1/youtube/web_v2/get_video_streams_v2", { video_id: id });
    // 소리+화면이 같이 든 mp4 (보통 360p) — 720p 이상은 화면·소리가 따로라 합쳐야 한다.
    const formats = collect(r.data, (o) => typeof o.url === "string" && typeof (o.mime_type ?? o.mimeType) === "string", 40);
    const muxed = formats.filter((f) => /video\/mp4/.test(String(f.mime_type ?? f.mimeType)) && /mp4a|audio/.test(String(f.mime_type ?? f.mimeType)));
    const pick = muxed[0] ?? formats.find((f) => /video\/mp4/.test(String(f.mime_type ?? f.mimeType)));
    if (!pick) throw new TikhubError("이 유튜브 영상을 받을 주소를 찾지 못했어요.");
    return {
      platform,
      key: id,
      url,
      title: firstStr(r.data, ["title", "video_details.title"]),
      author: firstStr(r.data, ["author", "channel", "video_details.author"]),
      coverUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      durationSec: firstNum(r.data, ["duration", "length_seconds", "lengthSeconds"]),
      mediaUrl: String(pick.url),
    };
  }
  // 샤오홍슈
  // 메이 12/28: 해외 웹(rednote.com/discovery/item/<id>) 링크 → 샤오홍슈 주소로 바꿔서 넘긴다
  const red = url.match(/rednote\.com\/(?:discovery\/item|explore)\/([0-9a-f]{24})/i);
  if (red) {
    const xsec = url.match(/xsec_token=([^&\s]+)/)?.[1];
    url = `https://www.xiaohongshu.com/explore/${red[1]}${xsec ? `?xsec_token=${xsec}&xsec_source=pc_share` : ""}`;
  }
  // 메이 12/27: app_v2 는 TikHub 쪽이 막혀 400 → web_v3 먼저 (실제 링크로 영상 주소 받음 확인)
  const r = await tikhubCall(key, "/api/v1/xiaohongshu/web_v3/fetch_note_detail", { share_text: url }).catch(() =>
    tikhubCall(key, "/api/v1/xiaohongshu/app_v2/get_note_detail", { share_text: url }),
  );
  // 메이 12/28: 샤오홍슈가 바뀌어 열람 토큰(xsec_token) 없는 주소는 못 본다(TikHub 는 이때도 요금을 받는다)
  const inner = isObj(r.data) ? r.data : {};
  if (inner.success === false && /xsec_token/.test(String(inner.msg ?? "")))
    throw new TikhubError(
      "이 샤오홍슈 주소로는 영상을 볼 수 없어요. 샤오홍슈에서 영상을 연 뒤 \"공유 → 링크 복사\"로 받은 링크나, 검색 화면에서 영상을 눌러 연 창의 주소를 통째로 넣어 주세요.",
    );
  const rawMedia =
    collect(r.data, (o) => typeof o.master_url === "string", 1)[0]?.master_url ??
    collect(r.data, (o) => typeof o.url === "string" && /\.mp4|sns-video|xhscdn.*video/i.test(String(o.url)), 1)[0]?.url;
  const mediaUrl = typeof rawMedia === "string" ? rawMedia.replace(/^http:\/\//, "https://") : rawMedia;
  const note = collect(r.data, (o) => typeof o.title === "string" || typeof o.desc === "string", 1)[0] ?? {};
  if (typeof mediaUrl !== "string") throw new TikhubError("이 샤오홍슈 글에서 영상을 찾지 못했어요. 영상 글인지 확인해 주세요.");
  return {
    platform: "xiaohongshu",
    key: firstStr(note, ["id", "note_id"]) || url,
    url,
    title: firstStr(note, ["title", "desc"]),
    author: firstStr(note, ["user.nickname", "user.name"]),
    coverUrl: firstStr(note, ["images_list.0.url", "image_list.0.url_default", "cover.url"]).replace(/^http:\/\//, "https://"),
    mediaUrl,
  };
}

/* ---------- 받기 ---------- */
export const MEDIA_HOSTS =
  /(^|\.)(tiktokcdn(-[a-z]+)?\.com|tiktokv\.com|tiktok\.com|byteoversea\.com|ibyteimg\.com|muscdn\.com|douyinvod\.com|douyinpic\.com|douyincdn\.com|zjcdn\.com|bytecdn\.cn|amemv\.com|snssdk\.com|douyin\.com|xhscdn\.com|xiaohongshu\.com|rednotecdn\.com|cdninstagram\.com|fbcdn\.net|googlevideo\.com|ytimg\.com)$/i;

const REFERER: Partial<Record<ShopPlatform, string>> = {
  douyin: "https://www.douyin.com/",
  xiaohongshu: "https://www.xiaohongshu.com/",
};
export const MEDIA_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const CHUNK = 3_500_000; // 웹판 사이트 서버 응답 한도(4.5MB) 아래로 나눠 받는다
export const MAX_MEDIA_BYTES = 120_000_000;

export async function downloadMedia(url: string, platform: ShopPlatform): Promise<Uint8Array> {
  if (!inBrowser()) {
    const res = await fetch(url, {
      headers: { "User-Agent": MEDIA_UA, ...(REFERER[platform] ? { Referer: REFERER[platform]! } : {}) },
      redirect: "follow",
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new TikhubError(`영상을 받지 못했어요 (${res.status}). 잠시 뒤 다시 해 주세요.`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_MEDIA_BYTES) throw new TikhubError("영상이 너무 커요.");
    return buf;
  }
  // 웹판: 사이트 서버가 조각(Range)으로 대신 받아 준다.
  const parts: Uint8Array[] = [];
  let offset = 0;
  let total = Infinity;
  while (offset < total) {
    const res = await fetch(
      `/api/shop-media?url=${encodeURIComponent(url)}&platform=${platform}&start=${offset}&end=${offset + CHUNK - 1}`,
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new TikhubError(data.error || `영상을 받지 못했어요 (${res.status}).`);
    }
    const part = new Uint8Array(await res.arrayBuffer());
    parts.push(part);
    offset += part.byteLength;
    total = Number(res.headers.get("x-total") ?? offset);
    if (!part.byteLength || offset > MAX_MEDIA_BYTES) break;
  }
  const out = new Uint8Array(offset);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
