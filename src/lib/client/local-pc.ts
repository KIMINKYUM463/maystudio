"use client";

import { useEffect, useState } from "react";

/** True only on 메이's own PC version (localhost), never on the student site. Starts false so server and first render match. */
export function useLocalPc(): boolean {
  const [local, setLocal] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the host once after mount
    setLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname));
  }, []);
  return local;
}

/** 메이 12/15 「감성스테이·가성비특가·럭셔리 호캉스는 숨기고 내 PC판에서만」 */
export const PC_ONLY_TEMPLATES = new Set(["emotional", "deal", "luxury"]);
