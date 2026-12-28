import crypto from "node:crypto";

/**
 * Vmake 공개 API (스킬 카탈로그 v2) — 영상 한 개를 올려 화면 글자를 지운 결과 주소를 받는다.
 * 키트 tools/may_erase.py 를 그대로 옮김: SDK-HMAC-SHA256 서명 · 알리바바 OSS V4 업로드 · consume → push → 상태 10 까지 확인.
 * 도구: SKM0005 스마트 Pro(기본) · SKM0003 스마트 Standard.
 */

const API_HOST = "wapi-skill.vmake.ai";
const UA = "action-web-skill-v1.3.0";
const CATALOG_VERSION = "v2.0.3";
const NO_HASH = "UNSIGNED-PAYLOAD";

export class VmakeError extends Error {}

/** 설정에 "AK:…" "SK:…" 처럼 앞 표시째 붙여 넣어도 키만 쓴다 (메이 12/27 — 표시까지 보내서 [10021] 거절). */
export function cleanVmakeKey(v: string): string {
  return v.trim().replace(/^(ak|sk)\s*[:=]\s*/i, "").trim();
}

const utcStamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const sha256 = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");

export function apiAuth(method: string, url: string, headers: Array<[string, string]>, body: string, ak: string, sk: string, stamp: string): string {
  const u = new URL(url);
  let p = u.pathname || "/";
  if (!p.endsWith("/")) p += "/";
  const query = [...u.searchParams.entries()]
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1))
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .join("&");
  const h = new Map<string, string>();
  for (const [k, v] of headers) h.set(k.toLowerCase(), v.trim());
  const names = [...h.keys()].sort();
  const lines = [method, p, query, names.map((n) => `${n}:${h.get(n)}`).join("\n"), names.join(";"), sha256(Buffer.from(body, "utf8"))];
  const digest = sha256(lines.join("\n"));
  const sig = crypto.createHmac("sha256", sk).update(["SDK-HMAC-SHA256", stamp, digest].join("\n")).digest("hex");
  const plain = `SDK-HMAC-SHA256 Access=${ak}, SignedHeaders=${names.join(";")}, Signature=${sig}`;
  return "Bearer " + Buffer.from(plain).toString("base64");
}

function ossPath(s: string): string {
  const keep = /[A-Za-z0-9_.\-~/]/;
  return [...Buffer.from(s, "utf8")].map((b) => (keep.test(String.fromCharCode(b)) && b < 128 ? String.fromCharCode(b) : "%" + b.toString(16).toUpperCase().padStart(2, "0"))).join("");
}

function ossRegion(endpoint: string, fallback?: string): string {
  const host = new URL(endpoint.includes("://") ? endpoint : "https://" + endpoint).hostname.toLowerCase();
  if (host.includes("aliyuncs.com")) {
    let part: string | null = null;
    if (host.includes(".oss-")) part = host.split(".oss-")[1].split(".aliyuncs.com")[0];
    else if (host.startsWith("oss-")) part = host.split(".")[0].slice(4);
    if (part) return part.endsWith("-internal") ? part.slice(0, -"-internal".length) : part;
  }
  if (fallback?.trim()) return fallback.trim();
  throw new VmakeError("업로드 지역을 알 수 없어요");
}

type Policy = { url: string; bucket: string; key: string; region?: string; data?: string; credentials: { access_key: string; secret_key: string; session_token?: string } };

export function ossPutRequest(pol: Policy, contentType: string, stamp: string): { url: string; headers: Array<[string, string]> } {
  const cred = pol.credentials;
  const region = ossRegion(pol.url, pol.region);
  const day = stamp.slice(0, 8);
  const ep = new URL(pol.url.includes("://") ? pol.url : "https://" + pol.url);
  const host = ep.hostname.toLowerCase().startsWith(pol.bucket.toLowerCase() + ".") ? ep.hostname : `${pol.bucket}.${ep.hostname}`;
  const sh: Record<string, string> = { "content-type": contentType, "x-oss-content-sha256": NO_HASH, "x-oss-date": stamp };
  if (cred.session_token) sh["x-oss-security-token"] = cred.session_token;
  const canonHeaders = Object.keys(sh).sort().map((k) => `${k}:${sh[k]}\n`).join("");
  const canon = ["PUT", ossPath(`/${pol.bucket}/${pol.key}`), "", canonHeaders, "", NO_HASH].join("\n");
  const scope = `${day}/${region}/oss/aliyun_v4_request`;
  const toSign = ["OSS4-HMAC-SHA256", stamp, scope, sha256(canon)].join("\n");
  let k: Buffer = Buffer.from("aliyun_v4" + cred.secret_key);
  for (const part of [day, region, "oss", "aliyun_v4_request"]) k = crypto.createHmac("sha256", k).update(part).digest();
  const sig = crypto.createHmac("sha256", k).update(toSign).digest("hex");
  const headers: Array<[string, string]> = [
    ["Content-Type", contentType],
    ["x-oss-date", stamp],
    ["x-oss-content-sha256", NO_HASH],
    ["Authorization", `OSS4-HMAC-SHA256 Credential=${cred.access_key}/${scope},Signature=${sig}`],
  ];
  if (cred.session_token) headers.push(["x-oss-security-token", cred.session_token]);
  return { url: `${ep.protocol}//${host}${ossPath("/" + pol.key)}`, headers };
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

async function signed(method: string, url: string, ak: string, sk: string, payload?: unknown, timeoutMs = 60_000): Promise<Json> {
  const host = new URL(url).hostname;
  const body = payload !== undefined ? JSON.stringify(payload) : "";
  const stamp = utcStamp();
  const h: Array<[string, string]> = [["User-Agent", UA], ["X-Sdk-Date", stamp], ["Host", host]];
  if (payload !== undefined) h.push(["Content-Type", "application/json"]);
  const auth = apiAuth(method, url, h, body, ak, sk, stamp);
  const headers = Object.fromEntries([...h.filter(([n]) => n !== "Host"), ["Authorization", auth]]);
  const res = await fetch(url, { method, headers, body: payload !== undefined ? body : undefined, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status !== 200) throw new VmakeError(`Vmake 연결 실패 HTTP ${res.status}`);
  const json = obj(await res.json());
  const meta = obj(json.meta);
  if (meta.code !== undefined && meta.code !== 0 && meta.code !== "0") {
    const code = String(meta.code);
    throw new VmakeError(code === "10021" ? "Vmake 키가 맞지 않거나 꺼져 있어요. 설정에서 키를 확인해 주세요." : `Vmake 오류 [${code}] ${String(meta.msg ?? "")}`);
  }
  return json;
}

function resultUrls(res: Json): string[] {
  const r = obj(obj(res.data).result);
  const found: string[] = [];
  const add = (v: unknown) => {
    for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string" && /^https?:\/\//.test(x) && !found.includes(x)) found.push(x);
  };
  for (const k of ["urls", "images", "videos", "url"]) if (k in r) add(r[k]);
  for (const b of [r, obj(r.data), obj(r.mtlab_res)]) {
    for (const item of Array.isArray(b.media_info_list) ? b.media_info_list : []) add(obj(item).media_data);
  }
  return found;
}

function merge(a: unknown, b: unknown): unknown {
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const out: Json = { ...(a as Json) };
    for (const [k, v] of Object.entries(b as Json)) out[k] = typeof out[k] === "object" && typeof v === "object" ? merge(out[k], v) : v;
    return out;
  }
  return b;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 이 계정이 쓸 수 있는 Vmake 기능 목록 (돈 안 듦 — 크레딧 차감 전 단계) */
export async function vmakeCatalog(keys: { ak: string; sk: string }): Promise<Json> {
  const cat = obj((await signed("POST", `https://${API_HOST}/skill/config.json`, cleanVmakeKey(keys.ak), cleanVmakeKey(keys.sk), { gid: "", version: CATALOG_VERSION, supported_schemas: ["v2"] }, 15_000)).response);
  return cat;
}

/** 영상 한 개(mp4 바이트)의 화면 글자를 지우고 결과 mp4 주소를 돌려준다. 크레딧이 든다. */
export async function vmakeErase(
  data: Uint8Array,
  keys: { ak: string; sk: string },
  opts: { tool?: string; log?: (m: string) => void } = {},
): Promise<string> {
  const tool = opts.tool ?? "SKM0005";
  const log = opts.log ?? (() => {});
  const ak = cleanVmakeKey(keys.ak);
  const sk = cleanVmakeKey(keys.sk);
  if (!ak || !sk) throw new VmakeError("설정에서 Vmake 키를 넣어 주세요.");
  if (!data.byteLength) throw new VmakeError("빈 영상이에요.");

  const cat = obj((await signed("POST", `https://${API_HOST}/skill/config.json`, ak, sk, { gid: "", version: CATALOG_VERSION, supported_schemas: ["v2"] }, 15_000)).response);
  if (cat.schema !== "v2") throw new VmakeError(`Vmake 형식이 바뀌었어요(${String(cat.schema)}) — 멈춰요`);
  const algo = obj(cat.algorithm);
  // 스마트 Pro가 안 되는 계정이면 스마트 Standard로 (메이 12/28 「가능하면 스마트프로, 안되면 그냥」) — 크레딧 차감 전이라 돈 안 듦
  let spec = obj(obj(algo.invoke)[tool]);
  let usedTool = tool;
  if (!Object.keys(spec).length && tool === "SKM0005") {
    spec = obj(obj(algo.invoke).SKM0003);
    usedTool = "SKM0003";
    if (Object.keys(spec).length) log("스마트 Pro를 쓸 수 없어 스마트 Standard로 지워요");
  }
  if (!Object.keys(spec).length) throw new VmakeError(`이 Vmake 계정에서는 이 기능(${tool})을 쓸 수 없어요`);
  if (usedTool === "SKM0005" || usedTool === "SKM0003") log(usedTool === "SKM0005" ? "스마트 Pro로 지워요" : "스마트 Standard로 지워요");
  const regionHost = String(Object.values(obj(algo.regions))[0] ?? "").replace("https://", "").replace(/\/$/, "");
  const ptype = String(obj(algo.token_policy_types).ai ?? algo.token_policy_type ?? "mtai");

  const pol = obj(obj((await signed("GET", `https://${regionHost}/ai/token_policy?type=${ptype}`, ak, sk, undefined, 120_000)).data).mtai);
  const first = (group: string): Json => {
    const g = obj(pol[group]);
    const order = Array.isArray(g.order) ? g.order : [];
    return obj(g[String(order[0])]);
  };
  const api = first("api");
  const up = first("upload") as unknown as Policy;
  const media = up.data;
  if (!media) throw new VmakeError("업로드 자리를 못 받았어요");

  log(`올리는 중 ${Math.round(data.byteLength / 1024)}KB`);
  const put = ossPutRequest(up, "application/octet-stream", utcStamp());
  const putRes = await fetch(put.url, {
    method: "PUT",
    headers: Object.fromEntries(put.headers),
    body: Buffer.from(data),
    signal: AbortSignal.timeout(Math.round(Math.max(180_000, 120_000 + data.byteLength / 500))),
  });
  if (Math.floor(putRes.status / 100) !== 2) throw new VmakeError(`올리기 실패 ${putRes.status}`);

  log("크레딧 차감");
  const cbody: Json = { gid: cat.gid ?? "", task: usedTool, urls: [media], url: media };
  if (spec.params_schema) cbody.params = {};
  const ctx = String(obj(obj((await signed("POST", `https://${API_HOST}/skill/consume.json`, ak, sk, cbody, 15_000)).response)).context ?? "");

  let params = merge(spec.params ?? {}, {});
  if (spec.task_type !== "workflow") params = merge(params, { parameter: { rsp_media_type: "url" } });
  const init: Json = { url: media };
  if (spec.profile) init.profile = spec.profile;
  let base = String(api.url ?? "").replace(/\/$/, "");
  if (!base.startsWith("http")) base = "https://" + base;
  const syncWait = Number(api.sync_timeout) || 10;
  const job = { task: spec.task, task_type: spec.task_type ?? "mtlab", params: JSON.stringify(params), init_images: [init], context: ctx, sync_timeout: syncWait };
  log("작업 보내기");
  const res = await signed("POST", `${base}/${String(api.push_path ?? "").replace(/^\//, "")}`, ak, sk, job, (syncWait + 10) * 1000);
  const d = obj(res.data);
  if (d.status !== 9) {
    if (d.status === 2 || d.status === 20) throw new VmakeError(`Vmake 실패: ${String(d.msg ?? "")}`);
    const urls = resultUrls(res);
    if (!urls.length) throw new VmakeError("결과 영상을 못 받았어요");
    return urls[0];
  }
  const tid = obj(d.result).id;
  if (!tid) throw new VmakeError("작업 번호를 못 받았어요");
  const sq = obj(api.status_query);
  const gaps = String(sq.durations ?? "").split(",").map((x) => Number(x.trim())).filter((n) => n > 0);
  if (!gaps.length) gaps.push(3000);
  const qurl = `${base}/${String(sq.path ?? "").replace(/^\//, "")}?task_id=${encodeURIComponent(String(tid))}`;
  const t0 = Date.now();
  for (let n = 0; Date.now() - t0 < 30 * 60_000; n++) {
    await wait(gaps[Math.min(n, gaps.length - 1)]);
    let q: Json;
    try {
      q = await signed("GET", qurl, ak, sk, undefined, 120_000);
    } catch (e) {
      if (e instanceof VmakeError && /키/.test(e.message)) throw e;
      continue; // 잠깐 끊기는 건 다시 확인
    }
    const s = obj(q.data).status;
    if (s === 10) {
      log(`끝 — ${Math.round((Date.now() - t0) / 1000)}초`);
      const urls = resultUrls(q);
      if (!urls.length) throw new VmakeError("결과 영상을 못 받았어요");
      return urls[0];
    }
    if (s === 2 || s === 3 || s === 20) throw new VmakeError(`Vmake 실패 ${String(s)}: ${String(obj(q.data).msg ?? "")}`);
    if (n % 10 === 9) log(`처리 중 ${Math.round((Date.now() - t0) / 1000)}초`);
  }
  throw new VmakeError(`30분이 넘었어요 (작업 ${String(tid)})`);
}
