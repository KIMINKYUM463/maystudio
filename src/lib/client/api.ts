export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type ApiInit = Omit<RequestInit, "body"> & { json?: unknown; body?: BodyInit };

/** fetch wrapper for our JSON API: sends `json` as the body and throws ApiError with the server's message. */
export async function api<T>(path: string, { json, headers, ...init }: ApiInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: json === undefined ? headers : { "Content-Type": "application/json", ...headers },
    body: json === undefined ? init.body : JSON.stringify(json),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error ?? `요청 실패 (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return "알 수 없는 오류가 발생했습니다.";
  return plainBrowserError(error) ?? error.message;
}

/**
 * Browser-made English errors students saw (메이 12/13): turn them into what happened and what to do.
 */
export function plainBrowserError(error: Error): string | null {
  const text = `${error.name} ${error.message}`;
  if (/NotReadableError|could not be read/i.test(text))
    return "파일을 읽지 못했어요. 구글 드라이브·원드라이브·아이클라우드 같은 동기화 폴더나 휴대폰 연결 폴더에 있는 파일이면 바탕화면 같은 컴퓨터 폴더로 먼저 복사한 뒤 다시 올려 주세요. 저장 폴더가 그런 동기화 폴더라면 설정에서 컴퓨터 폴더로 바꿔 주세요.";
  if (/NotAllowedError|SecurityError/i.test(text))
    return "저장 폴더를 쓸 권한이 꺼졌어요. 화면을 새로고침한 뒤 폴더 권한을 다시 허용해 주세요.";
  if (/Failed to fetch|NetworkError|Load failed|network error/i.test(text))
    return "인터넷 연결이 잠깐 끊겼거나 접속이 막혔어요. 인터넷을 확인하고 화면을 새로고침한 뒤 다시 눌러 주세요. 계속되면 광고 차단 같은 브라우저 확장 프로그램을 끄고 해 보세요.";
  return null;
}

/** URL of a project-relative file (e.g. "assets/a.jpg"); `version` busts the browser cache after re-renders. */
export function projectFileUrl(projectId: string, file: string, version?: string): string {
  const encoded = file.split("/").map(encodeURIComponent).join("/");
  const query = version ? `?v=${encodeURIComponent(version)}` : "";
  return `/api/files/projects/${projectId}/${encoded}${query}`;
}

/**
 * 메이 12/20: 웹 버전은 프로젝트가 수강생 브라우저에만 있어 서버의 /go/[id]가 404 → 클릭 추적 링크를 숨기고
 * DM·문구의 {링크} 자리엔 제휴 링크 원본을 쓴다.
 */
export const TRACKED_LINKS = process.env.NEXT_PUBLIC_MAYSTUDIO_WEB !== "1";

/** DM·업로드 문구에 넣을 링크: 추적 링크(설치판) 또는 제휴 링크 원본(웹 버전). */
export function shareLinkUrl(projectId: string, affiliateUrl: string): string {
  if (!affiliateUrl) return "";
  return TRACKED_LINKS ? shortLinkUrl(projectId) : affiliateUrl;
}

/** Click-tracked redirect (/go/[id]) to the project's affiliate link. */
export function shortLinkUrl(projectId: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/go/${projectId}`;
}

export function downloadUrl(fileUrl: string, name: string): string {
  return `${fileUrl}${fileUrl.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}`;
}

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}
