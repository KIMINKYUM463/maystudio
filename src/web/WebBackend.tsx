"use client";

// 웹사이트판의 "브라우저 안 서버": 저장 폴더를 연결하고, 서비스워커가 넘겨준 /api 요청을 원래 라우트 코드로 처리한다.
// AI 서비스 호출은 Supabase 중계(relay)로 돌린다(Replicate 등은 브라우저에서 직접 못 부름).
import { Buffer } from "buffer";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui";
import type { WebFolder } from "@/lib/client/web-folder";
import { setRoot } from "./node/fs";

const RELAY = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/relay`;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const RELAY_HOSTS = new Set([
  "api.replicate.com",
  "replicate.delivery",
  "api.openai.com",
  "generativelanguage.googleapis.com",
  "api.anthropic.com",
  // ElevenLabs is called straight from the browser: its free plan blocks requests from cloud servers like the relay.
  "api.typecast.ai",
]);
const KEY_HEADERS = ["authorization", "xi-api-key", "x-goog-api-key", "x-api-key"];

/** Sends AI calls through the relay: the student's key rides in x-target-* headers, never stored. */
export async function relayRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Request | null> {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (!RELAY_HOSTS.has(url.host)) return null;
  // 메이 12/29 「받아서 분석」에서 「인터넷 연결이 잠깐 끊겼거나」: 중계(수파베이스)가 무료 용량을 넘어 402로 막혔다.
  // 제미나이·타입캐스트는 이 사이트에서 바로 부르는 걸 허용하므로(CORS) 중계 없이 보낸다. 키는 학생 브라우저 → 각 회사로만 간다.
  if (url.host === "generativelanguage.googleapis.com" || url.host === "api.typecast.ai") return null;
  // 클로드는 이 머리글을 붙이면 브라우저에서 바로 부를 수 있다.
  if (url.host === "api.anthropic.com") {
    const headers = new Headers(req.headers);
    headers.set("anthropic-dangerous-direct-browser-access", "true");
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    return new Request(req.url, { method: req.method, headers, body, signal: req.signal });
  }
  // (아래 두 줄은 위에서 제미나이를 통째로 바로 보내게 돼서 지금은 안 쓰이지만 남겨 둔다)
  // 메이 12/15 수강생 「레퍼런스 영상 올리기 → 제미나이에 영상을 올리지 못했어요 (200)」: 중계는 X-Goog-Upload-* 머리글을
  // 넘기지 않아 제미나이 파일 올리기(resumable)가 깨졌다. 이 주소는 제미나이가 이 사이트에서 바로 부르는 걸 허용하므로(CORS)
  // 중계 없이 브라우저에서 바로 보낸다. 키는 학생 브라우저 → 구글로만 간다.
  if (url.host === "generativelanguage.googleapis.com" && url.pathname.startsWith("/upload/")) return null;
  // 메이 12/28 폰 「영상 받는 중에서 안 넘어감」(주소를 사파리로 열면 바로 재생됨): 다 만든 영상 파일(10MB 안팎)을 중계로 받으면
  // 폰에서 끝나지 않았다. 이 주소는 어디서든 받게 열려 있어서(CORS *) 키 없이 브라우저가 바로 받는다.
  if (url.host === "replicate.delivery" && (req.method === "GET" || req.method === "HEAD")) return null;
  const headers = new Headers();
  for (const [k, v] of req.headers) headers.set(KEY_HEADERS.includes(k) ? `x-target-${k}` : k, v);
  headers.set("authorization", `Bearer ${ANON}`);
  headers.set("apikey", ANON);
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
  return new Request(`${RELAY}/${url.host}${url.pathname}${url.search}`, { method: req.method, headers, body, signal: req.signal });
}

// 서비스 워커를 거치지 않은 /api 요청(강력 새로고침 Ctrl+F5 등)이 Vercel 서버로 새어 나가
// 「ENOENT: mkdir '/var/task/data'」가 났다 (메이 12/12 수강생 가족 사진). 화면의 fetch는 이 창 안의 서버로 바로 보낸다.
const SERVER_ONLY = ["/api/stay-map", "/api/travel-map", "/api/reels/hot", "/api/coupang-proxy", "/api/blog-photos", "/api/blog-photo", "/api/coupang-deeplink", "/api/coupang-saved", "/api/tikhub", "/api/shop-media", "/api/tour-photo", "/api/vmake"];
let localDispatch: ((req: Request) => Promise<Response>) | null = null;

let installed = false;
function installRuntime() {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as { Buffer: typeof Buffer; process: { cwd?: () => string; env?: object } };
  g.Buffer = Buffer;
  g.process ??= { env: {} };
  g.process.cwd ??= () => "/";
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === location.origin && url.pathname.startsWith("/api/") && !SERVER_ONLY.includes(url.pathname)) {
      // 크롬을 다시 켜면 「폴더 사용 허용」 화면이 먼저 나오는데, 그 위에서도 ⚙ 설정은 열린다 (메이 12/12 수강생).
      // 폴더를 잇기 전 요청은 서버로 보내지 말고 먼저 폴더를 연결하라고 알린다.
      if (!localDispatch) {
        return Response.json(
          { error: "아직 저장 폴더가 연결되지 않았어요. 설정 창을 닫고 화면 가운데 「폴더 사용 허용」(또는 「저장 폴더 고르기」)을 먼저 눌러 주세요." },
          { status: 409 },
        );
      }
      {
        try {
          return await localDispatch(req);
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
        }
      }
    }
    const relayed = await relayRequest(input, init);
    return original(relayed ?? new Request(input, init));
  };
}

// --- 폴더 핸들 보관(IndexedDB) ---
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("maystudio", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
async function kv<T>(key: string, value?: T): Promise<T | undefined> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", value === undefined ? "readonly" : "readwrite");
    const req = value === undefined ? tx.objectStore("kv").get(key) : tx.objectStore("kv").put(value, key);
    req.onsuccess = () => resolve(value ?? (req.result as T));
    req.onerror = () => reject(req.error);
  });
}

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: string }): Promise<PermissionState>;
  requestPermission(o: { mode: string }): Promise<PermissionState>;
};

async function startServer() {
  const { dispatch, preloadRoutes } = await import("./router");
  localDispatch = dispatch;
  setTimeout(preloadRoutes, 1500);
  navigator.serviceWorker.onmessage = async (event: MessageEvent) => {
    const msg = event.data as { type: string; url: string; method: string; headers: [string, string][]; body: ArrayBuffer | null };
    if (msg?.type !== "may-api") return;
    const port = event.ports[0];
    let res: Response;
    try {
      res = await dispatch(new Request(msg.url, { method: msg.method, headers: msg.headers, body: msg.body }));
    } catch (error) {
      res = Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
    }
    const body = await res.arrayBuffer();
    port.postMessage({ status: res.status, headers: [...res.headers], body }, [body]);
  };
  await navigator.serviceWorker.register("/web-sw.js", { scope: "/" });
  const reg = await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    // 강력 새로고침(Cmd+Shift+R)은 이미 켜진 서비스 워커를 이 페이지에서 떼어 놓는다 — controllerchange가 오지 않아
    // 「폴더를 연결하는 중…」에서 멈췄다 (메이 12/12). 워커에게 붙어 달라고 하고, 그래도 안 붙으면 보통 새로고침 한 번.
    const changed = new Promise<boolean>((resolve) => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(true), { once: true }));
    reg.active?.postMessage({ type: "claim" });
    const ok = await Promise.race([changed, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000))]);
    if (!ok && !navigator.serviceWorker.controller) {
      let tried = false;
      try {
        tried = sessionStorage.getItem("may-sw-reload") === "1";
        sessionStorage.setItem("may-sw-reload", "1");
      } catch {}
      if (!tried) {
        location.reload();
        await new Promise(() => {});
      }
      await changed;
    }
  }
  try {
    sessionStorage.removeItem("may-sw-reload");
  } catch {}
}

/**
 * 메이 12/15 수강생: 고른 저장 폴더가 지워지거나 옮겨지면 브라우저는 그 위치만 기억하고 있어서, 프로젝트 0개·설정 빈칸으로 열리고
 * 저장할 때 영어 오류만 떴다. 시작할 때 폴더가 아직 있는지 먼저 본다.
 */
async function folderExists(dir: DirHandle): Promise<boolean> {
  try {
    await (dir as unknown as { values(): AsyncIterator<unknown> }).values().next();
    return true;
  } catch (e) {
    return (e as DOMException).name !== "NotFoundError";
  }
}

/** 설정에서 「폴더 바꾸기」: 새 폴더를 고르면 기억해 두고 페이지를 다시 열어 그 폴더로 시작한다. 취소하면 그대로. */
async function changeFolder(): Promise<void> {
  let dir: DirHandle;
  try {
    dir = (await (window as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({
      id: "maystudio-data",
      // 메이 12/14: 윈도우 바탕화면·문서는 OneDrive와 연결된 경우가 많아 임시 영상 조각을 지울 때 「삭제하시겠습니까?」가 뜬다 → 다운로드에서 시작
      startIn: "downloads",
      mode: "readwrite",
    })) as DirHandle;
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === "AbortError") return;
    throw new Error(
      name === "SecurityError" || name === "NotAllowedError"
        ? "이 폴더는 쓸 수 없어요. 다운로드 폴더 안에 새 폴더(예: 메이스튜디오)를 만들어서 그 폴더를 골라 주세요."
        : `폴더를 바꾸지 못했어요: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  await kv("dataDir", dir);
  location.reload();
}

type Phase = "loading" | "unsupported" | "browserOnly" | "pick" | "permit" | "pickBlocked" | "missing" | "connecting" | "ready" | "error";

export function WebBackend({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [handle, setHandle] = useState<DirHandle | null>(null);
  const [error, setError] = useState("");

  async function connect(dir: DirHandle, inBrowser = false) {
    setError("");
    setPhase("connecting");
    if (!inBrowser && !(await folderExists(dir))) {
      setHandle(dir);
      setPhase("missing");
      return;
    }
    try {
      setRoot(dir);
      await startServer();
      // ⚙ 설정의 「저장 폴더」 칸이 읽는다 (src/lib/client/web-folder.ts, 메이 12/12 「따로 버튼 만들어서 지정」).
      (globalThis as { __mayFolder?: WebFolder }).__mayFolder = {
        name: inBrowser ? "" : dir.name,
        inBrowser,
        canPick: "showDirectoryPicker" in window,
        pick: changeFolder,
      };
      setPhase("ready");
    } catch (e) {
      console.error("[maystudio] start failed", e);
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  useEffect(() => {
    void (async () => {
      // The password screen comes before any folder is chosen (login reloads the page afterwards).
      if (location.pathname === "/login") return setPhase("ready");
      // 휴대폰으로 받기(메이 12/26): 휴대폰은 폴더 없이 바로 받는 화면만 연다
      if (location.pathname.startsWith("/receive")) return setPhase("ready");
      if (!("serviceWorker" in navigator) || !navigator.storage?.getDirectory) return setPhase("unsupported");
      installRuntime();
      const saved = await kv<DirHandle | "browser">("dataDir").catch(() => undefined);
      if (saved === "browser") return connect((await navigator.storage.getDirectory()) as DirHandle, true);
      if (!saved) return setPhase("showDirectoryPicker" in window ? "pick" : "browserOnly");
      setHandle(saved);
      const state = await saved.queryPermission({ mode: "readwrite" }).catch(() => "prompt" as PermissionState);
      if (state === "granted") return connect(saved);
      setPhase("permit");
    })();
  }, []);

  async function pick() {
    setError("");
    const started = performance.now();
    try {
      const dir = (await (window as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({
        id: "maystudio-data",
        startIn: "downloads",
        mode: "readwrite",
      })) as DirHandle;
      await kv("dataDir", dir);
      await connect(dir);
    } catch (e) {
      console.error("[maystudio] folder pick failed", e);
      const name = (e as DOMException).name;
      // A real cancel takes a person; an instant abort means Chrome blocked the picker (site setting or policy).
      if (name === "AbortError" && performance.now() - started > 800) return;
      if (name === "AbortError") return setPhase("pickBlocked");
      setError(
        name === "SecurityError" || name === "NotAllowedError"
          ? "이 폴더는 쓸 수 없어요. 다운로드 폴더 안에 새 폴더(예: 메이스튜디오)를 만들어서 그 폴더를 골라 주세요."
          : `폴더를 연결하지 못했어요: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Fallback when folders aren't supported: the browser's private storage (cleared with site data). */
  async function useBrowserStorage() {
    await navigator.storage.persist?.().catch(() => false);
    await kv("dataDir", "browser");
    await connect((await navigator.storage.getDirectory()) as DirHandle, true);
  }

  async function permit() {
    setError("");
    if (handle && (await handle.requestPermission({ mode: "readwrite" })) === "granted") await connect(handle);
    else setError("폴더 사용을 허용해야 시작할 수 있어요. '허용'을 눌러 주세요.");
  }

  if (phase === "ready") return <>{children}</>;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-24 text-center">
      <h1 className="text-xl font-bold">메이스튜디오</h1>
      {phase === "loading" ? <p className="text-sm text-muted">준비하는 중…</p> : null}
      {phase === "unsupported" ? <p className="text-sm">크롬(Chrome) 브라우저에서 열어 주세요.</p> : null}
      {phase === "browserOnly" ? (
        <>
          <p className="text-sm">
            이 브라우저는 내 컴퓨터 폴더에 저장하는 기능이 없어요. 크롬에서 열면 폴더에 저장할 수 있어요.
            <br />
            여기서 계속하면 <b>이 브라우저 안</b>에 저장돼요(브라우저 기록을 지우면 함께 지워져요).
          </p>
          <Button variant="primary" onClick={useBrowserStorage}>
            이 브라우저 안에 저장하고 시작
          </Button>
        </>
      ) : null}
      {phase === "pick" ? (
        <>
          <p className="text-sm">
            프로젝트(사진·영상)를 저장할 폴더를 골라 주세요. 내 컴퓨터에만 저장되고, 서버에는 올라가지 않아요.
            <br />
            예: 다운로드 폴더 안에 <b>메이스튜디오</b> 폴더를 새로 만들어 고르기
          </p>
          <Button variant="primary" onClick={pick}>
            저장 폴더 고르기
          </Button>
        </>
      ) : null}
      {phase === "pickBlocked" ? (
        <>
          <p className="text-sm">
            이 크롬에서는 폴더 고르기 창이 막혀 있어요.
            <br />
            크롬 설정 → 개인정보 보호 및 보안 → 사이트 설정 → 추가 권한 → <b>파일 수정</b>을 &lsquo;허용&rsquo;으로 바꾸면 폴더에 저장할 수
            있어요.
            <br />
            지금은 <b>이 브라우저 안</b>에 저장하고 바로 시작할 수도 있어요(브라우저 기록을 지우면 함께 지워져요).
          </p>
          <div className="flex gap-2">
            <Button variant="primary" onClick={useBrowserStorage}>
              이 브라우저 안에 저장하고 시작
            </Button>
            <Button onClick={pick}>폴더 다시 고르기</Button>
          </div>
        </>
      ) : null}
      {phase === "permit" ? (
        <>
          <p className="text-sm">
            지난번에 고른 저장 폴더(<b>{handle?.name}</b>)를 다시 쓸 수 있게 허용해 주세요.
          </p>
          <div className="flex gap-2">
            <Button variant="primary" onClick={permit}>
              폴더 사용 허용
            </Button>
            <Button onClick={pick}>다른 폴더 고르기</Button>
          </div>
        </>
      ) : null}
      {phase === "missing" ? (
        <>
          <p className="text-sm">
            지난번 저장 폴더(<b>{handle?.name}</b>)를 컴퓨터에서 찾을 수 없어요.
            <br />
            폴더가 지워졌거나, 다른 곳으로 옮겨졌거나, 이름이 바뀌었을 수 있어요. 만들던 영상과 설정은 그 폴더 안에 있어요.
          </p>
          <ul className="space-y-1 text-left text-sm text-muted">
            <li>· 휴지통에 있으면 「복원」으로 원래 자리에 돌려놓고 「다시 확인」을 눌러 주세요.</li>
            <li>· 다른 곳으로 옮겼거나 이름을 바꿨다면 「폴더 다시 고르기」로 그 폴더를 골라 주세요.</li>
            <li>· 폴더가 없으면 다운로드 폴더 안에 새 폴더를 만들어 골라 주세요(처음부터 다시 시작해요).</li>
          </ul>
          <div className="flex gap-2">
            <Button variant="primary" onClick={pick}>
              폴더 다시 고르기
            </Button>
            <Button onClick={() => location.reload()}>다시 확인</Button>
          </div>
        </>
      ) : null}
      {phase === "connecting" ? <p className="text-sm text-muted">폴더를 연결하는 중… (처음엔 10초쯤 걸릴 수 있어요)</p> : null}
      {phase === "error" ? (
        <>
          <p role="alert" className="text-sm text-danger">
            시작하지 못했어요: {error}
          </p>
          <Button onClick={() => location.reload()}>다시 시도</Button>
        </>
      ) : error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
