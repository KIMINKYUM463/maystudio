"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { Suspense } from "react";
import { BrandMark } from "./BrandMark";
import { GearIcon, openSettings } from "./settings/SettingsDialog";
import { cx } from "./ui";

// 수강생판(각자 PC에서 실행)은 팔로워가 들어올 수 없으니 링크 페이지를 숨긴다. 값은 빌드 때 .env.production 에서 들어온다
const STUDENT = process.env.NEXT_PUBLIC_MAYSTUDIO_STUDENT === "1";
const NAV = [
  { href: "/", label: "내 숏폼", segments: [null, "projects"] },
  ...(STUDENT ? [] : [{ href: "/links", label: "링크 페이지", segments: ["links"] }]),
] as const;

/** `segment` undefined = not known yet (prerendered shell), so no item is highlighted. */
function HeaderBar({ segment }: { segment?: string | null }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-6 sm:px-5">
        <Link href="/" className="flex shrink-0 items-center gap-2 font-bold tracking-tight">
          <BrandMark />
          <span className="hidden sm:inline">
            May<span className="text-accent">AI</span>Studio
            <span className="ml-2.5 hidden border-l border-line pl-2.5 font-medium text-muted lg:inline">여행•숙소 쇼핑숏폼 팩토리</span>
          </span>
        </Link>
        <nav className="ml-auto flex min-w-0 items-center gap-0.5 overflow-x-auto text-xs sm:gap-1 sm:text-sm">
          {NAV.map((item) => {
            const active = segment !== undefined && (item.segments as readonly (string | null)[]).includes(segment);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cx(
                  "shrink-0 rounded-lg px-2 py-1.5 font-medium transition sm:px-3",
                  active ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <details className="relative shrink-0">
          <summary className="flex h-9 cursor-pointer list-none items-center rounded-lg px-2 text-xs font-semibold text-accent hover:bg-surface-2 sm:px-3 sm:text-sm">
            Flow 도우미 받기
          </summary>
          <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-line bg-white p-4 text-sm shadow-lg">
            <p className="font-bold text-fg">메이 Flow 도우미 (크롬 확장, 무료)</p>
            <p className="mt-1 text-xs text-muted">사진을 Google Flow로 보내 AI 영상으로 만들고, 쿠팡 숙소 사진을 가져올 때 필요해요.</p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs text-muted">
              <li>
                <a href="/may-flow-helper.zip" download className="font-semibold text-accent underline">
                  여기를 눌러 내려받기
                </a>{" "}
                → 압축 풀기 (풀어 둔 폴더는 지우지 마세요)
              </li>
              <li>크롬 주소창에 chrome://extensions 입력 → 오른쪽 위 ‘개발자 모드’ 켜기</li>
              <li>‘압축해제된 확장 프로그램 로드’ → 풀어 둔 may-flow-helper 폴더 선택</li>
              <li>이 화면을 새로고침하면 끝</li>
            </ol>
          </div>
        </details>
        <button
          type="button"
          onClick={openSettings}
          aria-label="설정"
          title="설정"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <GearIcon />
        </button>
      </div>
    </header>
  );
}

function ActiveHeader() {
  const segment = useSelectedLayoutSegment();
  // The public link-in-bio page is shown to followers, so it gets no studio chrome.
  if (segment === "links") return null;
  return <HeaderBar segment={segment} />;
}

/** The current segment is request-time data under Cache Components, so it streams in behind Suspense. */
export function AppHeader() {
  return (
    <Suspense fallback={<HeaderBar />}>
      <ActiveHeader />
    </Suspense>
  );
}
