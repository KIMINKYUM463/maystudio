// 웹사이트판의 저장 폴더 정보 (src/web/WebBackend.tsx 가 폴더를 이은 뒤 채운다). 컴퓨터판(서버)에는 없다.
// 메이 12/12 「폴더 저장하는 걸 처음에만 나오는 게 아니고 따로 버튼 만들어서 지정할 수 있게」.

export type WebFolder = {
  /** 고른 폴더 이름 (브라우저 안 저장이면 빈 값) */
  name: string;
  /** 폴더 대신 브라우저 안에 저장 중 (휴대폰 등) */
  inBrowser: boolean;
  /** 이 브라우저에서 폴더를 고를 수 있는지 (컴퓨터 크롬·엣지) */
  canPick: boolean;
  /** 폴더 고르기 창을 띄우고, 고르면 그 폴더로 다시 연다. 취소하면 그대로. */
  pick: () => Promise<void>;
};

export function webFolder(): WebFolder | null {
  return (globalThis as { __mayFolder?: WebFolder }).__mayFolder ?? null;
}
