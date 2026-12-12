"use client";

import { useEffect, useState } from "react";
import { helperVersion } from "@/lib/client/flow-helper";
import { HELPER_NOTICE_VERSION, olderVersion } from "@/lib/flow-helper-release";

const HIDE_KEY = `may-helper-notice-${HELPER_NOTICE_VERSION}`;

/** 설치된 Flow 도우미가 알림 기준 버전보다 낮으면 위쪽에 「새 버전이 있어요」 (도우미가 없으면 아무것도 안 띄움). */
export function HelperUpdateBanner() {
  const [installed, setInstalled] = useState<string | null>(null);
  useEffect(() => {
    let hidden = false;
    try {
      hidden = localStorage.getItem(HIDE_KEY) === "1";
    } catch {
      /* private window */
    }
    if (hidden) return;
    let alive = true;
    void helperVersion().then((v) => {
      if (alive && v && olderVersion(v, HELPER_NOTICE_VERSION)) setInstalled(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!installed) return null;
  const hide = () => {
    try {
      localStorage.setItem(HIDE_KEY, "1");
    } catch {
      /* ignore */
    }
    setInstalled(null);
  };
  return (
    <div className="border-b border-amber-200 bg-amber-50 text-amber-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs sm:px-5 sm:text-sm">
        <span className="font-semibold">
          Flow 도우미 새 버전({HELPER_NOTICE_VERSION})이 있어요. 지금은 {installed}이에요.
        </span>
        <span className="text-amber-800">
          받은 zip을 풀어 원래 도우미 폴더에 덮어쓰고, 크롬 주소창 chrome://extensions 에서 메이 Flow 도우미의 ↻(새로고침)를 눌러 주세요.
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <a href="/may-flow-helper.zip" download className="rounded-md bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700">
            새 버전 받기
          </a>
          <button type="button" onClick={hide} className="rounded-md px-2 py-1 text-amber-800 hover:bg-amber-100">
            닫기
          </button>
        </span>
      </div>
    </div>
  );
}
