import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { TIKHUB_ALLOWED_PATHS } from "@/lib/server/shop/tikhub";

/**
 * 쇼핑숏폼 TikHub 중계 (웹판): TikHub 는 다른 사이트의 브라우저 요청을 막아서 사이트 서버가 대신 부른다.
 * 키는 수강생이 요청 머리글(x-tikhub-key)로 보낸 것을 그 요청에만 쓰고 저장·기록하지 않는다. 정해 둔 길만 받는다.
 */
const ALLOWED = new Set<string>(TIKHUB_ALLOWED_PATHS);

export const POST = route(async (request: Request) => {
  const key = request.headers.get("x-tikhub-key")?.trim() ?? "";
  if (!key) throw new BadRequestError("TikHub 키가 없어요. 설정에서 넣어 주세요.");
  const { path, query, body } = (await readJsonBody(request)) as {
    path?: string;
    query?: Record<string, string | number>;
    body?: Record<string, unknown>;
  };
  if (!path || !ALLOWED.has(path)) throw new BadRequestError("받을 수 없는 요청이에요.");
  const qs = new URLSearchParams(Object.entries(query ?? {}).map(([k, v]) => [k, String(v)])).toString();
  const res = await fetch(`https://api.tikhub.io${path}${qs ? `?${qs}` : ""}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  return new Response(await res.text(), {
    status: res.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
});
