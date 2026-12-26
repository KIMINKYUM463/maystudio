import type { ReactNode } from "react";

/** 컴퓨터판(웹사이트판이 아닐 때) 빌드에 들어가는 빈 껍데기: 브라우저 안 서버를 묶지 않는다. */
export function WebBackend({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
