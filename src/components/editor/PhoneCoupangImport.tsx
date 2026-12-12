"use client";

import { useState } from "react";
import { Button, Card, SectionTitle, inputClass } from "@/components/ui";

/**
 * 휴대폰(확장 프로그램을 못 까는 곳)에서 쿠팡 숙소 가져오기 (메이 12/13 「폰에서도 컴퓨터처럼」).
 * 쿠팡은 사이트 서버가 페이지를 읽는 걸 막는다(403) → 수강생이 자기 폰 브라우저로 연 쿠팡 페이지에서
 * 「메이」 즐겨찾기를 누르면 그 페이지 내용이 복사되고, 여기 붙여 넣으면 컴퓨터와 같은 가져오기로 들어간다.
 * 사진은 사이트 서버가 쿠팡 사진 주소에서 받는다(사진 서버는 열려 있음).
 */
const MARK = "MAYCOPY1";

export const MAY_BOOKMARKLET =
  "javascript:(()=>{if(!/coupang\\.com$/.test(location.hostname)){alert('쿠팡 숙소 페이지에서 눌러 주세요');return}" +
  "const c=document.documentElement.cloneNode(true);c.querySelectorAll('style,svg,link,noscript,iframe').forEach(e=>e.remove());" +
  "c.querySelectorAll('script').forEach(s=>{if(!(s.id==='travel-detail-product-data'||/json/.test(s.type)))s.remove()});" +
  `const t='${MARK}'+JSON.stringify({url:location.href,html:c.outerHTML});` +
  "const o=document.getElementById('may-copy');if(o)o.remove();const b=document.createElement('button');b.id='may-copy';" +
  "b.textContent='메이스튜디오로 복사하기';" +
  "b.style.cssText='position:fixed;z-index:2147483647;left:16px;right:16px;bottom:24px;padding:18px;font-size:18px;font-weight:700;background:#16a34a;color:#fff;border:0;border-radius:14px;box-shadow:0 4px 16px rgba(0,0,0,.3)';" +
  "b.onclick=async()=>{let ok=false;try{await navigator.clipboard.writeText(t);ok=true}catch(e){const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;top:0;opacity:0';document.body.appendChild(a);a.focus();a.select();ok=document.execCommand('copy');a.remove()}" +
  "b.textContent=ok?'복사됐어요! 메이스튜디오로 돌아가 붙여 넣으세요':'복사가 안 됐어요. 한 번 더 눌러 주세요'};document.body.appendChild(b)})()";

export type CopiedPage = { html: string; url: string };

/** The text the bookmarklet copied → page HTML (null when it is something else). */
export function readCopiedPage(text: string): CopiedPage | null {
  const at = text.indexOf(MARK);
  if (at < 0) return null;
  try {
    const data = JSON.parse(text.slice(at + MARK.length)) as { html?: string; url?: string };
    if (!data.html || !data.url) return null;
    // 폰은 모바일 주소(/m/tp/products/…)로 열린다 → 저장은 보통 주소로
    return { html: data.html, url: data.url.replace("/m/tp/products/", "/tp/products/") };
  } catch {
    return null;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const a = document.createElement("textarea");
    a.value = text;
    a.style.cssText = "position:fixed;top:0;opacity:0";
    document.body.appendChild(a);
    a.focus();
    a.select();
    const ok = document.execCommand("copy");
    a.remove();
    return ok;
  }
}

export function PhoneCoupangImport({
  link,
  busy,
  onPage,
  onClose,
}: {
  link: string;
  busy: boolean;
  onPage: (page: CopiedPage) => void;
  onClose: () => void;
}) {
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);

  function takeText(text: string) {
    const page = readCopiedPage(text);
    if (!page) {
      setError("복사된 내용이 「메이」 즐겨찾기로 복사한 쿠팡 내용이 아니에요. 쿠팡 페이지에서 초록 버튼을 다시 눌러 주세요.");
      return;
    }
    setError("");
    onPage(page);
  }

  async function pasteFromClipboard() {
    try {
      takeText(await navigator.clipboard.readText());
    } catch {
      setError("붙여넣기가 막혔어요. 아래 칸을 길게 눌러 「붙여넣기」 해 주세요.");
    }
  }

  return (
    <Card className="border-2 border-accent">
      <SectionTitle
        title="휴대폰에서 쿠팡 가져오기"
        description="이 기기에는 메이 Flow 도우미가 없어서, 쿠팡 페이지를 직접 열어 내용을 복사해 와요. 사진·소개·가격·후기가 컴퓨터처럼 들어와요(날짜별 객실 목록은 빼고)."
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            닫기
          </Button>
        }
      />

      <div className="flex flex-col gap-4 text-sm">
        <div className="rounded-xl border border-line bg-surface-2 px-4 py-3">
          <button type="button" className="w-full text-left font-semibold" onClick={() => setSetupOpen((v) => !v)}>
            처음 한 번만: 「메이」 즐겨찾기 만들기 {setupOpen ? "▲" : "▼"}
          </button>
          {setupOpen ? (
            <div className="mt-3 flex flex-col gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => void copyText(MAY_BOOKMARKLET).then((ok) => setCopied(ok))}
              >
                {copied ? "복사됐어요 ✓" : "① 즐겨찾기 글 복사하기"}
              </Button>
              <p className="font-semibold">안드로이드 크롬</p>
              <ol className="list-decimal pl-5 text-muted">
                <li>지금 이 화면에서 오른쪽 위 ⋮ → ☆(별) 눌러 즐겨찾기 추가</li>
                <li>⋮ → 북마크 → 방금 만든 것 길게 누르기 → 수정</li>
                <li>이름을 <b>메이</b>로, 주소(URL)는 전부 지우고 복사한 글을 붙여넣기 → 저장</li>
              </ol>
              <p className="font-semibold">아이폰 사파리</p>
              <ol className="list-decimal pl-5 text-muted">
                <li>아래 가운데 공유 버튼 → 「책갈피 추가」 → 저장</li>
                <li>책 모양 버튼 → 책갈피 → 편집 → 방금 만든 것 누르기</li>
                <li>이름을 <b>메이</b>로, 주소는 전부 지우고 복사한 글을 붙여넣기 → 완료</li>
              </ol>
            </div>
          ) : null}
        </div>

        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            <a className="font-semibold text-accent underline" href={link} target="_blank" rel="noreferrer">
              쿠팡 숙소 페이지 열기
            </a>{" "}
            <span className="text-muted">(쿠팡 앱이 열리면 닫고, 주소를 크롬·사파리 주소창에 붙여 넣어 열어 주세요)</span>
          </li>
          <li>
            쿠팡 페이지가 다 뜨면{" "}
            <span className="text-muted">
              크롬: 주소창에 <b>메이</b> 입력 → 별 모양 「메이」 누르기 · 사파리: 책갈피 → 「메이」
            </span>
          </li>
          <li>
            화면 아래 초록 <b>「메이스튜디오로 복사하기」</b> 누르기
          </li>
          <li>이 화면으로 돌아와 아래 버튼 누르기</li>
        </ol>

        <Button variant="primary" onClick={() => void pasteFromClipboard()} loading={busy}>
          붙여넣고 가져오기
        </Button>
        <textarea
          className={inputClass + " h-20 text-xs"}
          placeholder="버튼이 안 되면 여기를 길게 눌러 붙여넣기"
          value={pasted}
          onChange={(e) => {
            setPasted(e.target.value);
            if (e.target.value.includes(MARK)) takeText(e.target.value);
          }}
        />
        {error ? <p className="text-xs font-semibold text-danger">{error}</p> : null}
      </div>
    </Card>
  );
}
