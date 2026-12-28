import { BadRequestError, route } from "@/lib/server/http";
import { VMAKE_HOSTS } from "@/lib/server/shop/vmake";

/**
 * Vmake 글자 지우기 중계 (웹판, 메이 12/29 「vmake 자막제거 넣어」): Vmake·영상 저장소는 다른 사이트의 브라우저 요청을 막아서
 * 사이트 서버가 대신 보낸다. 서명은 수강생 브라우저가 이미 해서 보내고, 여기서는 받은 머리글·본문을 그대로 넘기기만 한다
 * (키는 저장·기록하지 않음). 정해 둔 주소로만 보낸다. 사이트 서버는 한 번에 4.5MB 까지라 큰 영상은 브라우저가 조각으로 나눠 보낸다.
 */
const PASS = ["authorization", "content-type", "user-agent", "x-sdk-date", "x-oss-date", "x-oss-content-sha256", "x-oss-security-token", "range"];

export const POST = route(async (request: Request) => {
  let target: URL;
  try {
    target = new URL(request.headers.get("x-vmake-url") ?? "");
  } catch {
    throw new BadRequestError("주소가 올바르지 않아요.");
  }
  if (target.protocol !== "https:" || !VMAKE_HOSTS.test(target.hostname)) throw new BadRequestError("Vmake 주소만 보낼 수 있어요.");
  const method = (request.headers.get("x-vmake-method") ?? "GET").toUpperCase();
  if (!["GET", "POST", "PUT"].includes(method)) throw new BadRequestError("받을 수 없는 요청이에요.");
  let sent: Record<string, string> = {};
  try {
    sent = JSON.parse(request.headers.get("x-vmake-headers") ?? "{}") as Record<string, string>;
  } catch {}
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(sent)) if (PASS.includes(k.toLowerCase()) && typeof v === "string") headers[k] = v;
  const body = method === "GET" ? undefined : new Uint8Array(await request.arrayBuffer());
  const res = await fetch(target, { method, headers, body, redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!VMAKE_HOSTS.test(new URL(res.url || target.toString()).hostname)) throw new BadRequestError("Vmake 주소 밖으로 넘어가서 멈췄어요.");
  const out = new Headers({ "cache-control": "no-store", "x-status": String(res.status) });
  for (const k of ["content-type", "content-range"]) {
    const v = res.headers.get(k);
    if (v) out.set(k, v);
  }
  return new Response(new Uint8Array(await res.arrayBuffer()), { status: res.status, headers: out });
});
