/**
 * Flow 도우미 「새 버전이 있어요」 알림의 기준 버전 (메이 12/12 「너무 자주 받으면 안 되니까 어느 정도 수정하고 알림」).
 * 도우미를 고칠 때마다 manifest 버전은 올리지만, 이 값은 여러 수정을 모아 수강생에게 받게 할 때만 올린다.
 * 설치된 도우미가 이 버전보다 낮으면 사이트 위쪽에 알림이 뜬다.
 */
export const HELPER_NOTICE_VERSION = "0.6.8"; // 12/15 메이 「둘 다 해줘」 — 최신순 Flow 화면에서 결과 못 찾던 것·다시 보내기·탭 바꿔도 덜 끊김. 끄려면 "0.0.0"

/** "0.6.10" > "0.6.4": compares dotted numbers. */
export function olderVersion(installed: string, wanted: string): boolean {
  const a = installed.split(".").map((n) => Number(n) || 0);
  const b = wanted.split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}
