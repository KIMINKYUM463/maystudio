/**
 * 메이의 쇼핑 인스타 파인더 (메이 12/28): 메이의 인스타 파인더를 쇼핑용으로 옮긴 것.
 * 서버 없이 브라우저가 직접 받는다. 키는 이 브라우저(localStorage)에만 두고 우리 서버로 보내지 않는다.
 *   처음 받기: 많이 받기 토큰(기간만큼 대량)   매번 분석: 조회 키(계정당 1회)
 * 여행 파인더와 섞이지 않게 저장 이름은 모두 may_shopfinder_* / IndexedDB "may-shopfinder".
 */

export const LOOTER_HOST = "instagram-looter2.p.rapidapi.com";
const APIFY_ACTOR = "sones~instagram-posts-scraper-lowcost";
/** 수집 기간(일) → 계정당 최대 게시물 (많이 받기 비용 상한) */
export const PERIODS: Record<number, number> = { 14: 30, 30: 50, 60: 80, 90: 100 };
const RETAIN_DAYS = 100;
const PREV_MIN_AGE = 20 * 3600;

export const LS_CFG = "may_shopfinder_cfg";
export const LS_ACCOUNTS = "may_shopfinder_accounts";
export const LS_QUOTA = "may_shopfinder_quota";
export const LS_PERIOD = "may_shopfinder_period";
const DB_NAME = "may-shopfinder";
export const EXPORT_APP = "may-shop-finder";

export type MediaType = "IMAGE" | "REELS" | "CAROUSEL_ALBUM";
export type Prev = { views: number; likes: number; comments: number; at: number };
export type Post = {
  id: string;
  username: string;
  followers: number;
  media_type: MediaType;
  thumbnail: string;
  video: string;
  permalink: string;
  likes: number;
  comments: number;
  views: number;
  score: number;
  timestamp: string;
  caption: string;
  fetched_at?: number;
  prev?: Prev;
};
type Meta = { followers?: number; bulk_days?: number; bulk_at?: number; refresh_at?: number };

/** 이 시간 안에 받은 계정은 다시 누르면 건너뛴다 (조회 횟수 아끼기) */
export const REFRESH_GAP_HOURS = 12;
export type Store = { posts: Post[]; meta: Record<string, Meta>; apify_usage: { month?: string; usd?: number }; saved_at?: string };
export type Cfg = { looter?: string; apify?: string; monthlyUsd: number; perRunUsd: number };
export type KeyQuota = { remaining: number; limit: number; ok: boolean; at: number };

// ── 설정 (localStorage)
export function getCfg(): Cfg {
  try {
    return { monthlyUsd: 4.5, perRunUsd: 1.5, ...JSON.parse(localStorage.getItem(LS_CFG) || "{}") };
  } catch {
    return { monthlyUsd: 4.5, perRunUsd: 1.5 };
  }
}
export function setCfg(c: Cfg) {
  localStorage.setItem(LS_CFG, JSON.stringify(c));
}
export const looterKeys = (cfg: Cfg = getCfg()) =>
  (cfg.looter || "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

export function loadAccounts(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS_ACCOUNTS) || "null");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function saveAccounts(list: string[]) {
  localStorage.setItem(LS_ACCOUNTS, JSON.stringify(list));
}
/** "@name", "name/", 인스타 프로필 주소 모두 계정 이름으로 */
export function normalizeAccount(raw: string): string {
  let v = raw.trim();
  const m = v.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i);
  if (m) v = m[1];
  return v.replace(/^@/, "").replace(/\/$/, "");
}
export const validUsername = (u: string) => /^[A-Za-z0-9._]{1,30}$/.test(u);

/** 엑셀·메모장에서 복사한 여러 계정(줄바꿈·칸·쉼표·띄어쓰기로 나뉨)을 계정 이름 목록으로. 순서 유지, 중복 제거. */
export function parseAccountList(text: string): { names: string[]; skipped: string[] } {
  const names: string[] = [];
  const skipped: string[] = [];
  for (const piece of text.split(/[\s,;，、]+/)) {
    if (!piece) continue;
    const name = normalizeAccount(piece);
    if (validUsername(name) && !/^\.+$/.test(name)) {
      if (!names.includes(name)) names.push(name);
    } else skipped.push(piece);
  }
  return { names, skipped };
}

// ── 저장소 (IndexedDB): 결과·썸네일을 이 브라우저에 보관
const DB = (() => {
  let p: Promise<IDBDatabase> | undefined;
  const open = () =>
    (p ??= new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("kv");
        r.result.createObjectStore("thumbs");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  const run = async <T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const q = fn(t.objectStore(store));
      t.oncomplete = () => res((q ? q.result : undefined) as T);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: <T>(st: string, k: string) => run<T | undefined>(st, "readonly", (s) => s.get(k)),
    put: (st: string, k: string, v: unknown) => run<unknown>(st, "readwrite", (s) => s.put(v, k)),
    clear: (st: string) => run<unknown>(st, "readwrite", (s) => s.clear()),
  };
})();

// ── 게시물 형식
function mkPost(
  id: string,
  u: string,
  fol: number,
  type: MediaType,
  thumb: string,
  code: string,
  likes: number,
  comments: number,
  views: number,
  taken: number | undefined,
  cap: string | undefined,
  video: string | undefined,
): Post {
  return {
    id: String(id),
    username: u,
    followers: fol,
    media_type: type,
    thumbnail: thumb,
    video: video || "",
    permalink: `https://www.instagram.com/p/${code}/`,
    likes,
    comments,
    views,
    score: comments * 10 + likes * 2 + Math.floor(views / 100),
    timestamp: taken ? new Date(taken * 1000).toISOString() : "",
    caption: (cap || "").slice(0, 2000),
  };
}

type Count = { count?: number };
type IGNode = {
  id: string;
  __typename?: string;
  thumbnail_src?: string;
  display_url?: string;
  shortcode: string;
  edge_liked_by?: Count;
  edge_media_preview_like?: Count;
  edge_media_to_comment?: Count;
  video_view_count?: number;
  taken_at_timestamp?: number;
  edge_media_to_caption?: { edges?: { node?: { text?: string } }[] };
  video_url?: string;
};
type IGUser = {
  status?: boolean;
  username?: string;
  id?: string;
  is_private?: boolean;
  edge_followed_by?: Count;
  edge_owner_to_timeline_media?: { edges?: { node: IGNode }[] };
};
type ImageVersions = { candidates?: { url?: string }[] };
type FeedItem = {
  id?: string | number;
  pk?: string | number;
  media_type?: number;
  carousel_media?: { image_url?: string; image_versions2?: ImageVersions }[];
  image_url?: string;
  image_versions2?: ImageVersions;
  caption?: string | { text?: string } | null;
  code: string;
  like_count?: number;
  comment_count?: number;
  play_count?: number;
  ig_play_count?: number;
  view_count?: number;
  taken_at?: number;
  video_url?: string;
  video_versions?: { url?: string }[];
  scraped_username?: string;
  user?: { username?: string };
};

function parseProfile(user: IGUser): Post[] {
  // 조회 키 /profile (인스타 웹 형식)
  const fol = user.edge_followed_by?.count || 0;
  const T: Record<string, MediaType> = { GraphImage: "IMAGE", GraphVideo: "REELS", GraphSidecar: "CAROUSEL_ALBUM" };
  return (user.edge_owner_to_timeline_media?.edges || []).map(({ node: n }) =>
    mkPost(
      n.id,
      user.username || "",
      fol,
      T[n.__typename || ""] || "IMAGE",
      n.thumbnail_src || n.display_url || "",
      n.shortcode,
      (n.edge_liked_by || n.edge_media_preview_like)?.count || 0,
      n.edge_media_to_comment?.count || 0,
      n.video_view_count || 0,
      n.taken_at_timestamp,
      n.edge_media_to_caption?.edges?.[0]?.node?.text,
      n.video_url,
    ),
  );
}
function parseFeedItem(x: FeedItem, u: string, fol: number): Post {
  // 인스타 모바일 형식 (조회 키 /user-feeds, 많이 받기 공통)
  const T: Record<number, MediaType> = { 1: "IMAGE", 2: "REELS", 8: "CAROUSEL_ALBUM" };
  const c0 = (x.carousel_media || [])[0] || {};
  const thumb = x.image_url || x.image_versions2?.candidates?.[0]?.url || c0.image_url || c0.image_versions2?.candidates?.[0]?.url || "";
  const cap = typeof x.caption === "object" && x.caption !== null ? x.caption.text : (x.caption ?? undefined);
  return mkPost(
    // 19자리 번호는 숫자로 읽으면 끝자리가 뭉개져서 글자형 id 먼저
    String(x.id || x.pk || "").split("_")[0],
    u,
    fol,
    T[x.media_type ?? 0] || "IMAGE",
    thumb,
    x.code,
    x.like_count || 0,
    x.comment_count || 0,
    x.play_count || x.ig_play_count || x.view_count || 0,
    x.taken_at,
    cap,
    x.video_url || x.video_versions?.[0]?.url,
  );
}

const monthNow = () => new Date().toISOString().slice(0, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── 썸네일: 인스타가 일부 이미지를 다른 사이트에서 막아서 공개 이미지 중계(wsrv.nl)를 거치고, 받은 건 이 브라우저에 보관 (주소 만료 대비)
export const wsrv = (u: string) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=480&output=jpg`;
const thumbKey = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
};
const THUMB_URLS = new Map<string, string>();
const thumbQueue: string[] = [];
let thumbBusy = 0;
function queueThumbs(posts: Post[]) {
  for (const p of posts) if (p.thumbnail) thumbQueue.push(p.thumbnail);
  pumpThumbs();
}
function pumpThumbs() {
  while (thumbBusy < 4 && thumbQueue.length) {
    const u = thumbQueue.shift()!;
    thumbBusy++;
    DB.get<Blob>("thumbs", thumbKey(u))
      .then(
        (have) =>
          have ||
          fetch(wsrv(u))
            .then((r) => (r.ok ? r.blob() : null))
            .then((b) => b && DB.put("thumbs", thumbKey(u), b)),
      )
      .catch(() => {})
      .finally(() => {
        thumbBusy--;
        pumpThumbs();
      });
  }
}
export function thumbSrc(u: string) {
  return THUMB_URLS.get(thumbKey(u)) || wsrv(u);
}
/** 못 띄우면: 보관해 둔 사진 → 없으면 인스타 원래 주소로 한 번 더 (중계 서비스가 멈췄을 때 대비). 다음에 쓸 주소, 없으면 null. */
export async function thumbFallback(u: string, current: string): Promise<string | null> {
  const b = await DB.get<Blob>("thumbs", thumbKey(u)).catch(() => undefined);
  if (b) {
    const url = URL.createObjectURL(b);
    THUMB_URLS.set(thumbKey(u), url);
    return url;
  }
  return current !== u ? u : null;
}

// ── 키 확인 (많이 받기 확인은 무료, 조회 키는 키마다 1회 사용)
export async function checkLooterKey(key: string): Promise<[boolean, string]> {
  try {
    const r = await fetch(`https://${LOOTER_HOST}/profile?username=instagram`, {
      headers: { "X-RapidAPI-Key": key, "X-RapidAPI-Host": LOOTER_HOST },
    });
    const rem = r.headers.get("x-ratelimit-requests-remaining");
    if (r.ok) return [true, `확인됨 · 이번 달 ${rem ?? "?"}회 남음`];
    if (r.status === 403) return [false, "키가 틀렸거나, 이 키로 Instagram Looter를 아직 구독하지 않았어요 (Basic 무료 구독 필요)"];
    if (r.status === 429) return [false, "이번 달 한도를 다 쓴 키예요"];
    if (r.status === 401) return [false, "키가 맞지 않아요. 다시 복사해 주세요"];
    return [false, `확인 실패 (오류 ${r.status})`];
  } catch {
    return [false, "인터넷 연결을 확인해 주세요"];
  }
}
export async function checkApifyToken(token: string): Promise<[boolean, string]> {
  try {
    const r = await fetch(`https://api.apify.com/v2/users/me?token=${encodeURIComponent(token)}`);
    if (r.ok) return [true, "확인됨"];
    return [false, r.status === 401 ? "토큰이 맞지 않아요. 다시 복사해 주세요" : `확인 실패 (오류 ${r.status})`];
  } catch {
    return [false, "인터넷 연결을 확인해 주세요"];
  }
}

/** 브라우저 안 저장소 + 조회 키 돌려쓰기 + 많이 받기 예산. 화면 하나에 하나만 만든다. */
export class FinderEngine {
  store: Store = { posts: [], meta: {}, apify_usage: {} };
  keyq: Record<number, KeyQuota>;
  stopped = false;
  private activeKey = 0;

  constructor() {
    try {
      this.keyq = JSON.parse(localStorage.getItem(LS_QUOTA) || "{}");
    } catch {
      this.keyq = {};
    }
  }

  async load(): Promise<Store> {
    this.store = (await DB.get<Store>("kv", "store")) || { posts: [], meta: {}, apify_usage: {} };
    return this.store;
  }
  async save() {
    this.store.saved_at = new Date().toLocaleString("ko-KR");
    await DB.put("kv", "store", this.store);
  }

  apifySpent(): number {
    return this.store.apify_usage?.month === monthNow() ? this.store.apify_usage.usd || 0 : 0;
  }
  /** 조회 키가 전부 이번 달 소진이면 true */
  allKeysExhausted(cfg: Cfg = getCfg()): boolean {
    const keys = looterKeys(cfg);
    return keys.length > 0 && keys.every((_, i) => this.keyq[i] && !this.keyq[i].ok);
  }

  /** 처음 수집이든 이어 받기든 최근 REFRESH_GAP_HOURS 안에 받은 계정인지 */
  recentlyFetched(username: string): boolean {
    const m = this.store.meta[username];
    const last = Math.max(m?.refresh_at || 0, m?.bulk_at || 0);
    return last > 0 && Date.now() / 1000 - last < REFRESH_GAP_HOURS * 3600;
  }

  // 합치기: 같은 게시물은 새 숫자로, 지난 게시물은 보존, '어제보다' 기준 붙이기
  private merge(username: string, posts: Post[], followers: number | null, metaUpdate?: Meta) {
    const now = Date.now() / 1000;
    const byId = new Map(this.store.posts.map((p) => [p.id, p]));
    for (const p of posts) {
      const o = byId.get(p.id);
      p.fetched_at = now;
      if (o) {
        if (!p.caption) p.caption = o.caption;
        if (!p.video) p.video = o.video;
        const oAt = o.fetched_at || now;
        if (now - oAt >= PREV_MIN_AGE) p.prev = { views: o.views, likes: o.likes, comments: o.comments, at: oAt };
        else if (o.prev) p.prev = o.prev;
      }
      byId.set(p.id, p);
    }
    if (followers) for (const p of byId.values()) if (p.username === username) p.followers = followers;
    const cutoff = Date.now() - RETAIN_DAYS * 864e5;
    this.store.posts = [...byId.values()].filter((p) => !p.timestamp || new Date(p.timestamp).getTime() >= cutoff);
    if (metaUpdate) this.store.meta[username] = { ...(this.store.meta[username] || {}), ...metaUpdate };
    queueThumbs(posts);
  }

  private saveQuota(i: number, r: Response) {
    const rem = r.headers.get("x-ratelimit-requests-remaining");
    if (rem === null) return;
    this.keyq[i] = { remaining: +rem, limit: +(r.headers.get("x-ratelimit-requests-limit") || 0), ok: +rem > 0, at: Date.now() };
    try {
      localStorage.setItem(LS_QUOTA, JSON.stringify(this.keyq));
    } catch {}
  }

  // 조회 키 (여러 개면 한도 찬 키는 건너뜀)
  private async looterGet<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const keys = looterKeys();
    if (!keys.length) throw new Error("조회 키를 먼저 넣어 주세요 (키 설정)");
    for (let a = 0; a < keys.length; a++) {
      const i = (this.activeKey + a) % keys.length;
      let r: Response | undefined;
      const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
      for (let t = 0; t < 3; t++) {
        r = await fetch(`https://${LOOTER_HOST}${path}?${qs}`, { headers: { "X-RapidAPI-Key": keys[i], "X-RapidAPI-Host": LOOTER_HOST } });
        this.saveQuota(i, r);
        if (r.status !== 429) break;
        const msg = (await r.clone().text()).toLowerCase();
        if (msg.includes("quota") || msg.includes("exceeded")) break;
        await sleep(2500); // 초당 제한 → 잠깐 쉬고 재시도
      }
      if (!r) continue;
      if ([401, 403, 429].includes(r.status)) {
        this.keyq[i] = { ...(this.keyq[i] || { limit: 0 }), remaining: 0, ok: false, at: Date.now() };
        continue;
      }
      if (!r.ok) throw new Error(`조회 오류 ${r.status}`);
      this.activeKey = i;
      return r.json() as Promise<T>;
    }
    throw new Error("이번 달 조회 한도를 다 썼어요");
  }

  /** 계정당 1회: 팔로워 + 최신 12개 */
  async refreshAccount(username: string): Promise<Post[]> {
    const user = await this.looterGet<IGUser>("/profile", { username });
    if (!user.status || !user.username) throw new Error("비공개 계정이거나 없는 계정");
    if (user.is_private) throw new Error("비공개 계정");
    const fol = user.edge_followed_by?.count || 0;
    let posts = parseProfile(user);
    if (!posts.length && user.id) {
      const feed = await this.looterGet<{ items?: FeedItem[] }>("/user-feeds", { id: user.id, count: 12 }).catch(() => ({}) as { items?: FeedItem[] });
      posts = (feed.items || []).map((x) => parseFeedItem(x, user.username!, fol));
    }
    this.merge(user.username, posts, fol, { followers: fol, refresh_at: Date.now() / 1000 });
    await this.save();
    return posts;
  }

  /** 처음 받기: 기간만큼 한 번에 (실행 상한·월 예산은 부르는 쪽에서 먼저 확인) */
  async runBulk(usernames: string[], days: number, onTick: (sec: number) => void): Promise<{ added: number; usd?: number }> {
    const cfg = getCfg();
    const token = cfg.apify || "";
    const cutoff = new Date(Date.now() - days * 864e5);
    const call = async <T>(path: string, opt?: RequestInit): Promise<T> => {
      const r = await fetch(`https://api.apify.com/v2${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`, opt);
      if (!r.ok) throw new Error(`많이 받기 오류 ${r.status}: ${(await r.text()).slice(0, 120)}`);
      return r.json() as Promise<T>;
    };
    type Run = { id: string; status: string; defaultDatasetId: string; usageTotalUsd?: number };
    let run = (
      await call<{ data: Run }>(`/acts/${APIFY_ACTOR}/runs?maxTotalChargeUsd=${cfg.perRunUsd}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernames, postsPerProfile: PERIODS[days], newerThan: cutoff.toISOString().slice(0, 10), maxConcurrentProfiles: 5 }),
      })
    ).data;
    const t0 = Date.now();
    while (["READY", "RUNNING"].includes(run.status)) {
      if (this.stopped) {
        await call(`/actor-runs/${run.id}/abort`, { method: "POST" }).catch(() => {});
        throw new Error("중지됨");
      }
      onTick(Math.round((Date.now() - t0) / 1000));
      await sleep(5000);
      run = (await call<{ data: Run }>(`/actor-runs/${run.id}`)).data;
    }
    if (run.status !== "SUCCEEDED") throw new Error(`많이 받기 실행 ${run.status}`);
    const items = await call<FeedItem[]>(`/datasets/${run.defaultDatasetId}/items?clean=true`);
    const groups: Record<string, Post[]> = {};
    for (const x of items) {
      const u = x.scraped_username || x.user?.username;
      if (!u || !x.taken_at || x.taken_at * 1000 < cutoff.getTime()) continue; // 기간 밖은 한 번 더 거름
      (groups[u] ??= []).push(parseFeedItem(x, u, this.store.meta[u]?.followers || 0));
    }
    for (const u of usernames) this.merge(u, groups[u] || [], null, { bulk_days: days, bulk_at: Date.now() / 1000 });
    this.store.apify_usage = { month: monthNow(), usd: +(this.apifySpent() + (run.usageTotalUsd || 0)).toFixed(4) };
    await this.save();
    return { added: Object.values(groups).reduce((a, v) => a + v.length, 0), usd: run.usageTotalUsd };
  }

  // ── 결과 내보내기·불러오기: 결과와 사진을 파일 하나로
  async exportBlob(): Promise<Blob> {
    const thumbs: Record<string, string> = {};
    for (const p of this.store.posts) {
      const k = p.thumbnail && thumbKey(p.thumbnail);
      if (!k || thumbs[k]) continue;
      const b = await DB.get<Blob>("thumbs", k).catch(() => undefined);
      if (b) thumbs[k] = await blobToDataURL(b);
    }
    const data = { app: EXPORT_APP, version: 1, exported_at: new Date().toISOString(), store: this.store, thumbs };
    return new Blob([JSON.stringify(data)], { type: "application/json" });
  }

  async applyImport(data: ImportFile) {
    const posts = data.store.posts.map(cleanPost).filter((p): p is Post => Boolean(p));
    for (const [k, url] of Object.entries(data.thumbs || {})) {
      if (typeof url !== "string" || !url.startsWith("data:image/")) continue;
      try {
        await DB.put("thumbs", k, await (await fetch(url)).blob());
      } catch {}
    }
    const cur = this.store.apify_usage;
    const imp = data.store.apify_usage;
    const meta: Record<string, Meta> = {};
    for (const [u, m] of Object.entries(data.store.meta || {}))
      if (validUsername(u) && m && typeof m === "object")
        meta[u] = {
          bulk_days: +(m.bulk_days ?? 0) || 0,
          bulk_at: +(m.bulk_at ?? 0) || 0,
          refresh_at: +(m.refresh_at ?? 0) || 0,
          followers: +(m.followers ?? 0) || 0,
        };
    // 이번 달 많이 받기 사용액은 지금 기록과 파일 중 큰 쪽을 남김 (예산 보호)
    const usage =
      imp?.month === monthNow() && !(cur?.month === monthNow() && (cur.usd || 0) >= (imp.usd || 0))
        ? { month: imp.month, usd: +(imp.usd ?? 0) || 0 }
        : cur || {};
    this.store = { posts, meta, apify_usage: usage };
    await this.save();
    return posts.length;
  }

  /** 이 브라우저에 저장된 결과 지우기 (키·이번 달 사용액 기록은 그대로) */
  async clearResults() {
    await DB.clear("kv");
    await DB.clear("thumbs");
    this.store = { posts: [], meta: {}, apify_usage: this.store.apify_usage || {} };
    await this.save();
  }
}

export type ImportFile = { app?: string; store: { posts: unknown[]; meta?: Record<string, Meta>; apify_usage?: { month?: string; usd?: number } }; thumbs?: Record<string, unknown> };

/** 결과 파일 읽기: 이 도구가 내보낸 파일이 아니면 이유를 담아 throw */
export function parseImportFile(text: string): { data: ImportFile; count: number } {
  let data: ImportFile;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('결과 파일이 아니에요. "결과 내보내기"로 만든 .json 파일을 골라 주세요.');
  }
  if (data?.app !== EXPORT_APP || !Array.isArray(data.store?.posts)) throw new Error("메이의 쇼핑 인스타 파인더에서 내보낸 파일이 아니에요.");
  return { data, count: data.store.posts.map(cleanPost).filter(Boolean).length };
}

const blobToDataURL = (b: Blob) =>
  new Promise<string>((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.readAsDataURL(b);
  });

// 불러온 파일은 다른 사람이 만든 것일 수도 있어서, 화면에 들어가는 값은 형식을 검사해서 걸러냄
export function cleanPost(raw: unknown): Post | null {
  const p = raw as Record<string, unknown> | null;
  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
  const okUrl = (u: unknown, hosts: string[]) => {
    try {
      const x = new URL(String(u));
      return x.protocol === "https:" && hosts.some((h) => x.hostname.endsWith(h));
    } catch {
      return false;
    }
  };
  if (!p || !/^\d{1,25}$/.test(String(p.id)) || !validUsername(String(p.username))) return null;
  if (!/^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]+\/$/.test(String(p.permalink))) return null;
  const cdn = [".cdninstagram.com", ".fbcdn.net"];
  const ts = new Date(String(p.timestamp));
  const prev = p.prev as Record<string, unknown> | undefined;
  return {
    id: String(p.id),
    username: String(p.username),
    followers: num(p.followers),
    media_type: (["IMAGE", "REELS", "CAROUSEL_ALBUM"] as const).includes(p.media_type as MediaType) ? (p.media_type as MediaType) : "IMAGE",
    thumbnail: okUrl(p.thumbnail, cdn) ? String(p.thumbnail) : "",
    video: okUrl(p.video, cdn) ? String(p.video) : "",
    permalink: String(p.permalink),
    likes: num(p.likes),
    comments: num(p.comments),
    views: num(p.views),
    score: num(p.score),
    timestamp: isNaN(ts.getTime()) ? "" : ts.toISOString(),
    caption: String(p.caption || "").slice(0, 2000),
    fetched_at: num(p.fetched_at),
    ...(prev ? { prev: { views: num(prev.views), likes: num(prev.likes), comments: num(prev.comments), at: num(prev.at) } } : {}),
  };
}

// ══════════════════════════════════════════
// 필터 · 정렬 · 표시 (원본 파인더와 같은 계산)
// ══════════════════════════════════════════
export type FilterCat = "date" | "comments" | "likes" | "hot" | "views" | "media" | "cap";
export type FilterState = Record<FilterCat, Set<string>>;
export type SortKey = "comments" | "likes" | "hot" | "views" | "date";

export const emptyFilters = (): FilterState => ({
  date: new Set(["all"]),
  comments: new Set(["all"]),
  likes: new Set(["all"]),
  hot: new Set(["all"]),
  views: new Set(["all"]),
  media: new Set(["all"]),
  cap: new Set(["all"]),
});

/** 칩 누르기: 복수 선택, "전체"는 단독 */
/** 한 줄에 하나만 고른다. 고른 칸을 다시 누르면 "전체"로 돌아간다. */
export function toggleFilter(state: FilterState, cat: FilterCat, val: string): FilterState {
  const pickAll = val === "all" || state[cat].has(val);
  return { ...state, [cat]: new Set([pickAll ? "all" : val]) };
}
export const anyFilterActive = (s: FilterState) => Object.values(s).some((v) => !v.has("all"));

const DATE_SECONDS: Record<string, number> = {
  today: 86400,
  "3d": 259200,
  week: 604800,
  "2w": 1209600,
  month: 2592000,
  "3m": 7776000,
  "6m": 15552000,
  year: 31536000,
};
export const COMMENT_RANGES: Record<string, [number, number]> = { "0-50": [0, 50], "50-200": [50, 200], "200-500": [200, 500], "500-1000": [500, 1000], "1000+": [1000, Infinity] };
export const LIKE_RANGES: Record<string, [number, number]> = {
  "0-1000": [0, 1000],
  "1000-5000": [1000, 5000],
  "5000-10000": [5000, 10000],
  "10000+": [10000, Infinity],
};
export const VIEW_RANGES: Record<string, [number, number]> = {
  "0-10000": [0, 10000],
  "10000-50000": [10000, 50000],
  "50000-100000": [50000, 100000],
  "100000+": [100000, Infinity],
};

function inRanges(val: number, sel: Set<string>, ranges: Record<string, [number, number]>) {
  if (sel.has("all")) return true;
  for (const k of sel) {
    const r = ranges[k];
    if (r && val >= r[0] && val < r[1]) return true;
  }
  return false;
}
function inDates(timestamp: string, sel: Set<string>) {
  if (sel.has("all")) return true;
  const diff = (Date.now() - new Date(timestamp).getTime()) / 1000;
  for (const v of sel) if (DATE_SECONDS[v] !== undefined && diff < DATE_SECONDS[v]) return true;
  return false;
}

// ── 캡션 장치 감지 (본문 문구로 판단 — 대략적인 기준)
export type CapKey = "bait" | "link" | "rush" | "price";
export const CAP_RULES: Record<CapKey, { label: string; re: RegExp }> = {
  bait: { label: "💬 댓글유도", re: /댓글[\s\S]{0,16}(남겨|남기|달아|적어|작성|주세요|주시면)|(남겨|달아|적어)[\s\S]{0,10}댓글|댓글로\s*(알려|남겨|적어|주시면)|DM\s*(드려|보내|발송)/i },
  link: { label: "🔗 링크유도", re: /프로필\s*(상단\s*)?링크|링크\s*(는|에서|클릭|확인|참고)|링크\s*인\s*바이오|link in bio/i },
  rush: { label: "⏰ 마감·공구", re: /공구|공동\s?구매|선착순|마감|한정\s?(수량|판매)|오픈\s?런|예약\s?오픈/ },
  price: { label: "💰 가격·할인", re: /\d[\d,]*\s*(만\s*)?원|\d+\s*%\s*(할인|세일|off)?|할인|특가|최저가|쿠폰|반값/i },
};
const CAP_MEANING: Record<CapKey, string> = {
  bait: "댓글을 달게 만드는 문구 — 댓글 수가 부풀어 있을 수 있어요",
  link: "프로필 링크로 보내는 문구",
  rush: "공구·마감·선착순처럼 지금 사라고 재촉하는 문구",
  price: "가격·특가·할인을 내세운 문구",
};
export function captionTags(caption: string): CapKey[] {
  const c = caption || "";
  return (Object.keys(CAP_RULES) as CapKey[]).filter((k) => CAP_RULES[k].re.test(c));
}
/** 배지에 마우스를 올리면 캡션에서 걸린 문구를 보여줌 */
export function capReason(caption: string, key: CapKey): string {
  const c = caption || "";
  const m = c.match(CAP_RULES[key].re);
  if (!m || m.index === undefined) return CAP_MEANING[key];
  const s = Math.max(0, m.index - 15);
  const snippet = (s > 0 ? "…" : "") + c.slice(s, m.index + m[0].length + 15).replace(/\s+/g, " ") + "…";
  return `${CAP_MEANING[key]}\n걸린 문구: ${snippet}`;
}

/** 지난 분석(20시간 이상 전) 대비 증가량 — 릴스는 조회수, 나머지는 좋아요 */
export function deltaInfo(p: Post) {
  if (!p.prev) return null;
  const key = p.media_type === "REELS" && p.views ? "views" : "likes";
  const diff = (p[key] || 0) - (p.prev[key] || 0);
  if (diff <= 0) return null;
  const days = Math.round((Date.now() / 1000 - p.prev.at) / 86400);
  return { diff, label: days <= 1 ? "어제보다" : `${days}일 전보다`, what: key === "views" ? "조회" : "좋아요" };
}

/** 계정별 평균 점수 (평소 대비 배수 계산용) */
export function buildAccountAvgMap(posts: Post[]): Record<string, number> {
  const map: Record<string, { total: number; count: number }> = {};
  for (const p of posts) {
    map[p.username] ??= { total: 0, count: 0 };
    map[p.username].total += p.score;
    map[p.username].count++;
  }
  const out: Record<string, number> = {};
  for (const [u, v] of Object.entries(map)) out[u] = v.count > 0 ? v.total / v.count : 1;
  return out;
}
export function multipleOf(p: Post, avgMap: Record<string, number>) {
  const avg = avgMap[p.username] || 1;
  return avg > 0 ? p.score / avg : 0;
}

/** 필터(분류끼리는 AND, 한 분류 안은 OR) + 검색 + 정렬 */
export function filterAndSort(all: Post[], f: FilterState, search: string, sortKey: SortKey): Post[] {
  const avgMap = buildAccountAvgMap(all);
  const q = search.toLowerCase();
  const posts = all.filter((p) => {
    const mult = multipleOf(p, avgMap);
    if (!inDates(p.timestamp, f.date)) return false;
    if (!inRanges(p.comments, f.comments, COMMENT_RANGES)) return false;
    if (!inRanges(p.likes, f.likes, LIKE_RANGES)) return false;
    if (!f.hot.has("all")) {
      const min = Math.min(...[...f.hot].map(Number).filter((n) => !isNaN(n)));
      if (mult < min) return false;
    }
    if (!inRanges(p.views || 0, f.views, VIEW_RANGES)) return false;
    if (!f.media.has("all") && !f.media.has(p.media_type)) return false;
    if (!f.cap.has("all")) {
      const tags = captionTags(p.caption);
      if (![...f.cap].some((v) => (v === "none" ? tags.length === 0 : tags.includes(v as CapKey)))) return false;
    }
    if (q && !p.username.toLowerCase().includes(q) && !p.caption.toLowerCase().includes(q)) return false;
    return true;
  });
  posts.sort((a, b) => {
    if (sortKey === "comments") return b.comments - a.comments;
    if (sortKey === "likes") return b.likes - a.likes;
    if (sortKey === "views") return (b.views || 0) - (a.views || 0);
    if (sortKey === "date") return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    if (sortKey === "hot") return b.score / (avgMap[b.username] || 1) - a.score / (avgMap[a.username] || 1);
    return 0;
  });
  return posts;
}

// ── 유틸
export function formatNum(n: number) {
  if (!n) return "0";
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, "") + "만";
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "천";
  return n.toString();
}
export function relativeDate(ts: string) {
  if (!ts) return "";
  const d = (Date.now() - new Date(ts).getTime()) / 1000;
  if (d < 3600) return Math.floor(d / 60) + "분 전";
  if (d < 86400) return Math.floor(d / 3600) + "시간 전";
  if (d < 604800) return Math.floor(d / 86400) + "일 전";
  return Math.floor(d / 604800) + "주 전";
}
export const shortcodeOf = (permalink: string) => permalink.match(/\/p\/([^/]+)/)?.[1] ?? "";
/** 쇼핑숏폼 만들기로 넘길 주소: 릴스는 /reel/ 주소 */
export function shopRefUrl(p: Post) {
  const code = shortcodeOf(p.permalink);
  return p.media_type === "REELS" && code ? `https://www.instagram.com/reel/${code}/` : p.permalink;
}
/** 인스타 영상 주소는 며칠 뒤 만료됨 (주소의 oe= 값이 만료 시각) */
export function videoExpired(video: string) {
  let oe = 0;
  try {
    oe = parseInt(new URL(video).searchParams.get("oe") || "0", 16);
  } catch {}
  return Boolean(oe && Date.now() / 1000 > oe);
}
