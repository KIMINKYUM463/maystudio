import { ZodError } from "zod";
import { AssetError } from "./assets";
import { NotFoundError } from "./store";

export class BadRequestError extends Error {}

export const MISSING_FOLDER_MESSAGE =
  "저장 폴더를 찾을 수 없어요. 폴더가 지워졌거나 옮겨졌거나 이름이 바뀌었어요. 휴지통에 있으면 복원한 뒤 새로고침하고, 아니면 ⚙ 설정 → 저장 폴더 → 「폴더 바꾸기」에서 폴더를 다시 골라 주세요.";

export function errorResponse(error: unknown): Response {
  if (error instanceof NotFoundError) return Response.json({ error: "프로젝트를 찾을 수 없습니다." }, { status: 404 });
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    return Response.json({ error: `입력값 오류: ${issue?.path.join(".")} ${issue?.message}` }, { status: 400 });
  }
  if (error instanceof AssetError || error instanceof BadRequestError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  // 웹사이트판: 고른 저장 폴더가 지워지거나 옮겨지면 브라우저가 영어 NotFoundError(DOMException)를 던진다 (메이 12/15 수강생).
  if ((error as { name?: string } | null)?.name === "NotFoundError") {
    return Response.json({ error: MISSING_FOLDER_MESSAGE }, { status: 500 });
  }
  console.error(error);
  const message = error instanceof Error ? error.message : "알 수 없는 오류";
  return Response.json({ error: message }, { status: 500 });
}

/** Wraps a route handler so thrown errors become JSON responses. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new BadRequestError("JSON 본문이 올바르지 않습니다.");
  }
}
