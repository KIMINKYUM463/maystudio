// 웹사이트판: /api 요청을 원래 Next 라우트 코드에 그대로 넘긴다(브라우저 안에서 실행).
// 릴스 수집·룩북은 강사 전용이라 뺐다.
// params 모양은 라우트마다 달라서 never 로 받는다(아래 dispatch 에서 실제 값을 넣음).
type Handler = (req: Request, ctx: { params: Promise<never> }) => Promise<Response>;
type RouteModule = Partial<Record<string, Handler>>;

const ROUTES: [RegExp, string[], () => Promise<RouteModule>][] = [
  [/^\/api\/files\/(.+)$/, ["path"], () => import("@/app/api/files/[...path]/route")],
  [/^\/api\/settings$/, [], () => import("@/app/api/settings/route")],
  [/^\/api\/voice-sample$/, [], () => import("@/app/api/voice-sample/route")],
  [/^\/api\/catalog$/, [], () => import("@/app/api/catalog/route")],
  [/^\/api\/projects$/, [], () => import("@/app/api/projects/route")],
  [/^\/api\/projects\/([^/]+)$/, ["id"], () => import("@/app/api/projects/[id]/route")],
  [/^\/api\/projects\/([^/]+)\/assets$/, ["id"], () => import("@/app/api/projects/[id]/assets/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/classify$/, ["id"], () => import("@/app/api/projects/[id]/assets/classify/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/faces$/, ["id"], () => import("@/app/api/projects/[id]/assets/faces/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/([^/]+)\/animate$/, ["id", "assetId"], () => import("@/app/api/projects/[id]/assets/[assetId]/animate/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/([^/]+)\/clip$/, ["id", "assetId"], () => import("@/app/api/projects/[id]/assets/[assetId]/clip/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/([^/]+)\/season$/, ["id", "assetId"], () => import("@/app/api/projects/[id]/assets/[assetId]/season/route")],
  [/^\/api\/projects\/([^/]+)\/bgm$/, ["id"], () => import("@/app/api/projects/[id]/bgm/route")],
  [/^\/api\/projects\/([^/]+)\/catalog$/, ["id"], () => import("@/app/api/projects/[id]/catalog/route")],
  [/^\/api\/projects\/([^/]+)\/import$/, ["id"], () => import("@/app/api/projects/[id]/import/route")],
  [/^\/api\/projects\/([^/]+)\/logo$/, ["id"], () => import("@/app/api/projects/[id]/logo/route")],
  [/^\/api\/projects\/([^/]+)\/render$/, ["id"], () => import("@/app/api/projects/[id]/render/route")],
  [/^\/api\/projects\/([^/]+)\/script$/, ["id"], () => import("@/app/api/projects/[id]/script/route")],
  [/^\/api\/projects\/([^/]+)\/voice$/, ["id"], () => import("@/app/api/projects/[id]/voice/route")],
  // 메이 12/10~11에 새로 생긴 화면 기능(검수 다시 만들기·Flow 이미지 붙이기·캡션·커버 문구·예비 사진·우리 가족 사진·자르기 위치).
  [/^\/api\/settings\/family$/, [], () => import("@/app/api/settings/family/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/([^/]+)\/flow-image$/, ["id", "assetId"], () => import("@/app/api/projects/[id]/assets/[assetId]/flow-image/route")],
  [/^\/api\/projects\/([^/]+)\/assets\/([^/]+)\/focus$/, ["id", "assetId"], () => import("@/app/api/projects/[id]/assets/[assetId]/focus/route")],
  [/^\/api\/projects\/([^/]+)\/caption$/, ["id"], () => import("@/app/api/projects/[id]/caption/route")],
  [/^\/api\/projects\/([^/]+)\/cover$/, ["id"], () => import("@/app/api/projects/[id]/cover/route")],
  [/^\/api\/projects\/([^/]+)\/review$/, ["id"], () => import("@/app/api/projects/[id]/review/route")],
  [/^\/api\/projects\/([^/]+)\/spare$/, ["id"], () => import("@/app/api/projects/[id]/spare/route")],
];

export function matchRoute(pathname: string): { load: () => Promise<RouteModule>; params: Record<string, string | string[]> } | null {
  for (const [re, names, load] of ROUTES) {
    const m = pathname.match(re);
    if (!m) continue;
    const params: Record<string, string | string[]> = {};
    names.forEach((n, i) => {
      const v = decodeURIComponent(m[i + 1]);
      params[n] = n === "path" ? m[i + 1].split("/").map(decodeURIComponent) : v;
    });
    return { load, params };
  }
  return null;
}

export async function dispatch(req: Request): Promise<Response> {
  const hit = matchRoute(new URL(req.url).pathname);
  if (!hit) return Response.json({ error: "웹사이트판에서는 쓸 수 없는 기능이에요." }, { status: 404 });
  const handler = (await hit.load())[req.method];
  if (!handler) return Response.json({ error: "Method not allowed" }, { status: 405 });
  return handler(req, { params: Promise.resolve(hit.params) as Promise<never> });
}
