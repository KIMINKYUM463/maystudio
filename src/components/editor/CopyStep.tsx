"use client";

import { useEffect, useRef, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { toast } from "@/components/toast";
import { openSettings } from "@/components/settings/SettingsDialog";
import { coupangReady } from "@/lib/settings-view";
import { Button, buttonClass, Card, cx, inputClass, SectionTitle } from "@/components/ui";
import { api, errorMessage, shareLinkUrl, TRACKED_LINKS } from "@/lib/client/api";
import type { Project } from "@/lib/types";
import {
  buildDmTemplate,
  fillDmLink,
  LINK_PLACEHOLDER,
  NAVER_CLIP_LIMIT,
  normalizeTag,
} from "@/lib/script/copy";
import type { Copy } from "@/lib/types";
import type { StepProps } from "./useProjectEditor";

const CAPTION_LIMIT = 2200;
const MAX_STORED_TAGS = 10;

const parseTags = (text: string) => text.split(/\s+/).map(normalizeTag).filter(Boolean).slice(0, MAX_STORED_TAGS);

/** Keeps the raw text while typing (so spaces work) and stores the normalized tag list. */
function HashtagInput({ value, onChange, placeholder }: { value: string[]; onChange: (tags: string[]) => void; placeholder: string }) {
  const [text, setText] = useState(() => value.map((t) => `#${t}`).join(" "));
  const [synced, setSynced] = useState(value);
  if (synced !== value && parseTags(text).join(" ") !== value.join(" ")) {
    // The list was replaced from outside (e.g. "다시 만들기"), so show the new tags.
    setSynced(value);
    setText(value.map((t) => `#${t}`).join(" "));
  }
  return (
    <input
      className={inputClass}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        const tags = parseTags(e.target.value);
        setText(e.target.value);
        setSynced(tags);
        onChange(tags);
      }}
      onBlur={() => setText(value.map((t) => `#${t}`).join(" "))}
    />
  );
}

type Platform = "instagram" | "tiktok" | "youtube" | "naver";
const PLATFORMS: { id: Platform; label: string }[] = [
  { id: "instagram", label: "인스타 릴스" },
  { id: "tiktok", label: "틱톡" },
  { id: "youtube", label: "유튜브 쇼츠" },
  { id: "naver", label: "네이버 클립" },
];

function PlatformField({ label, copyText, extra, children }: { label: string; copyText: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-sm font-bold">{label}</span>
        <div className="flex gap-2">
          {extra}
          <CopyButton text={copyText} />
        </div>
      </div>
      {children}
    </div>
  );
}

export function CopyStep({ project, editor, settings }: StepProps) {
  const { copy, product } = project;
  // 일반 쿠팡 주소(수익링크 아님)는 복사·DM 어디에도 쓰지 않는다 — 수강생이 실수로 그냥 복사하지 않게 (메이 12/28)
  const plainCoupang = /^https?:\/\/([a-z0-9-]+\.)*coupang\.com\//i.test(product.affiliateUrl.trim()) && !/link\.coupang\.com/.test(product.affiliateUrl);
  const myLink = plainCoupang ? "" : product.affiliateUrl;
  const link = shareLinkUrl(project.id, myLink);
  const dmWithLink = link ? fillDmLink(copy.dmTemplate, link) : copy.dmTemplate;

  const setCopy = (patch: Partial<Copy>) => editor.change("copy", (c) => ({ ...c, ...patch }));

  // 쿠팡 수익링크: 업로드하면서 바로 만들고 복사 (메이 12/22, 숙소 정보 단계에서 옮김)
  const [makingLink, setMakingLink] = useState(false);
  // 쇼핑은 링크 칸에 일반 쿠팡 주소를 넣어 둔 경우도 상품 주소로 본다 (메이 12/28 「수익링크 버튼은 업로드 문구에」)
  const isCoupang = (u: string) => /^https?:\/\/([a-z0-9-]+\.)*coupang\.com\//i.test(u.trim()) && !/link\.coupang\.com/.test(u);
  const sourceIsCoupang = isCoupang(product.sourceUrl) || isCoupang(product.affiliateUrl);
  async function makeAffiliateLink() {
    if (!coupangReady(settings)) {
      toast.error("설정에서 쿠팡 파트너스 Access Key와 Secret Key를 넣어 주세요.");
      openSettings();
      return;
    }
    setMakingLink(true);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/affiliate`, { method: "POST" }));
      toast.success("내 쿠팡 수익링크를 넣었어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setMakingLink(false);
    }
  }


  // 쇼핑 DM 자동 응답이 비어 있으면 여행과 같은 문구로 채운다 (메이 12/28)
  useEffect(() => {
    if (project.shop && !copy.dmTemplate) setCopy({ dmTemplate: buildDmTemplate({ ...product, platform: "coupang" }) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.shop, copy.dmTemplate]);
  // 메이 12/28 「수익링크를 만들면 DM 문구 {링크} 자리에 넣어 줘」: 수익링크가 생기면 문구 안 {링크}(또는 예전 수익링크)를 그 링크로 바꿔 둔다
  useEffect(() => {
    if (!myLink || !copy.dmTemplate) return;
    const next = copy.dmTemplate.split(LINK_PLACEHOLDER).join(myLink).replace(/https?:\/\/link\.coupang\.com\/[^\s]+/g, myLink);
    if (next !== copy.dmTemplate) setCopy({ dmTemplate: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myLink, copy.dmTemplate]);
  const linkInDm = Boolean(myLink) && copy.dmTemplate.includes(myLink);
  const [platform, setPlatform] = useState<Platform>("instagram");
  const naverLength = [copy.naverCaption.trim(), copy.naverHashtags.map((t) => `#${t}`).join(" ")].filter(Boolean).join("\n\n").length;

  const pf =
    platform === "instagram"
      ? { caption: copy.caption, tags: copy.hashtags, pinned: copy.pinnedComment, captionKey: "caption", tagsKey: "hashtags", pinnedKey: "pinnedComment" }
      : platform === "tiktok"
        ? { caption: copy.tiktokCaption, tags: copy.tiktokHashtags, pinned: copy.tiktokPinned, captionKey: "tiktokCaption", tagsKey: "tiktokHashtags", pinnedKey: "tiktokPinned" }
        : platform === "youtube"
          ? { caption: copy.youtubeCaption, tags: copy.youtubeHashtags, pinned: copy.youtubePinned, captionKey: "youtubeCaption", tagsKey: "youtubeHashtags", pinnedKey: "youtubePinned" }
          : { caption: copy.naverCaption, tags: copy.naverHashtags, pinned: copy.naverPinned, captionKey: "naverCaption", tagsKey: "naverHashtags", pinnedKey: "naverPinned" };
  const [writing, setWriting] = useState(false);
  // 브라우저 확인창(confirm) 대신 화면 안에서 한 번 더 묻는다 — 앱 안 브라우저는 확인창이 막혀 늘 「취소」가 됨 (메이 12/28 「캡션 쓰기가 계속 실패」)
  const [askOverwrite, setAskOverwrite] = useState(false);
  async function writeWithAi(sure = false) {
    if (copy.caption && !sure) {
      setAskOverwrite(true);
      return;
    }
    setAskOverwrite(false);
    setWriting(true);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/caption`, { method: "POST" }));
      toast.success(sure && !copy.caption ? "캡션을 써 놨어요." : "캡션을 새로 썼어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setWriting(false);
    }
  }

  // 메이 12/28 「캡션은 버튼 안 눌러도 자동으로 써져 있으면」: 이 단계를 열었는데 캡션이 비어 있으면 한 번 자동으로 쓴다.
  // 다시 쓰고 싶을 때만 「다시 쓰기」 버튼.
  const autoTried = useRef(false);
  useEffect(() => {
    if (autoTried.current || copy.caption.trim() || !project.scenes.length) return;
    autoTried.current = true;
    void writeWithAi(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copy.caption, project.scenes.length]);

  return (
    <div className="flex flex-col gap-5">
      {/* 메이 12/28 「윙스처럼」: 인스타 릴스 · 틱톡 · 유튜브 쇼츠 탭, 탭마다 캡션 · 해시태그 · 고정 댓글 + 복사 */}
      <Card>
        <SectionTitle
          title="플랫폼별 업로드 문구"
          action={
            askOverwrite ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-muted">지금 문구가 새 캡션으로 바뀌어요.</span>
                <Button size="sm" variant="primary" onClick={() => void writeWithAi(true)}>
                  새로 쓰기
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setAskOverwrite(false)}>
                  취소
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => void writeWithAi()} loading={writing}>
                {writing ? "캡션 쓰는 중" : copy.caption.trim() ? "↻ 다시 쓰기" : "캡션 쓰기"}
              </Button>
            )
          }
        />
        <div className="mb-4 inline-flex rounded-full bg-surface-2 p-1" role="tablist" aria-label="플랫폼">
          {PLATFORMS.map((pf) => (
            <button
              key={pf.id}
              type="button"
              role="tab"
              aria-selected={platform === pf.id}
              onClick={() => setPlatform(pf.id)}
              className={cx("rounded-full px-4 py-1.5 text-sm font-semibold", platform === pf.id ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg")}
            >
              {pf.label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-4">
          {platform === "youtube" ? (
            <PlatformField label="제목" copyText={copy.youtubeTitle}>
              <input aria-label="유튜브 제목" maxLength={100} className={inputClass} value={copy.youtubeTitle} onChange={(e) => setCopy({ youtubeTitle: e.target.value })} />
            </PlatformField>
          ) : null}
          <PlatformField
            label={platform === "youtube" ? "설명" : "캡션"}
            copyText={pf.caption}
            extra={<CopyButton text={[pf.caption.trim(), pf.tags.map((t) => `#${t}`).join(" ")].filter(Boolean).join("\n\n")} label="캡션+해시태그 복사" />}
          >
            <textarea
              rows={10}
              maxLength={platform === "youtube" ? 5000 : CAPTION_LIMIT}
              className={inputClass}
              value={pf.caption}
              placeholder={writing ? "캡션을 쓰고 있어요…" : "캡션이 자동으로 채워져요."}
              onChange={(e) => setCopy({ [pf.captionKey]: e.target.value } as Partial<Copy>)}
            />
            {platform === "naver" ? (
              // 네이버 클립은 캡션+해시태그 합쳐 300자 (메이 12/28)
              <p className={cx("mt-1 text-right text-xs", naverLength > NAVER_CLIP_LIMIT ? "font-bold text-danger" : "text-faint")}>
                캡션+해시태그 {naverLength} / {NAVER_CLIP_LIMIT}자{naverLength > NAVER_CLIP_LIMIT ? " — 줄여 주세요" : ""}
              </p>
            ) : null}
          </PlatformField>
          <PlatformField label="해시태그" copyText={pf.tags.map((t) => `#${t}`).join(" ")}>
            <HashtagInput
              key={platform}
              value={pf.tags}
              onChange={(tags) => setCopy({ [pf.tagsKey]: tags } as Partial<Copy>)}
              // 쇼핑엔 쇼핑 예시 (메이 12/28)
              placeholder={project.shop ? "#살림템 #꿀템추천 #쿠팡추천템" : "#겨울가족여행 #노천탕 #가족모임숙소"}
            />
          </PlatformField>
          <PlatformField label="고정 댓글" copyText={pf.pinned}>
            <textarea rows={3} maxLength={300} className={inputClass} value={pf.pinned} onChange={(e) => setCopy({ [pf.pinnedKey]: e.target.value } as Partial<Copy>)} />
          </PlatformField>
        </div>
      </Card>

      <div className="grid gap-5">
        <Card>
          <SectionTitle title="DM 자동 응답 문구" action={<CopyButton text={dmWithLink} label="링크 넣어 복사" />} />
          <textarea
            rows={5}
            maxLength={1000}
            className={inputClass}
            value={copy.dmTemplate}
            onChange={(e) => setCopy({ dmTemplate: e.target.value })}
          />
          <p className="mt-2 text-xs text-faint">
            {linkInDm ? (
              <>내 쿠팡 수익링크가 문구에 들어갔어요. 수익링크를 다시 만들면 새 링크로 바뀌어요.</>
            ) : link ? (
              <>
                {"{링크}"} 자리에 {TRACKED_LINKS ? "클릭 추적 링크" : "제휴 링크"} <span className="text-muted">{link}</span> 가 들어가요.
              </>
            ) : (
              `아래 수익링크 칸에 링크를 넣으면 {링크} 자리에 ${TRACKED_LINKS ? "클릭 추적 링크" : "제휴 링크"}가 들어가요.`
            )}
          </p>
        </Card>
      </div>

      <Card>
        <SectionTitle title="쿠팡 파트너스 수익링크 만들기" />
        <input
          type="url"
          maxLength={2000}
          placeholder={project.shop ? "아래 \"쿠팡 수익링크 만들기\"를 누르면 여기에 내 수익링크가 나와요." : "https://link.coupang.com/..."}
          className={inputClass}
          // 메이 12/28 「수익링크 버튼을 눌러야만 주소가 나오게」: 일반 쿠팡 주소는 칸에 보이지 않음
          value={isCoupang(product.affiliateUrl) ? "" : product.affiliateUrl}
          readOnly={Boolean(project.shop)}
          onChange={(e) => editor.change("product", (p) => ({ ...p, affiliateUrl: e.target.value }))}
        />
        {sourceIsCoupang ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={makeAffiliateLink} loading={makingLink}>
              {myLink ? "쿠팡 수익링크 다시 만들기" : "쿠팡 수익링크 만들기"}
            </Button>
            <span className="text-xs text-faint">
              {coupangReady(settings) ? `${project.shop ? "상품" : "숙소"} 쿠팡 주소를 내 파트너스 링크로 바꿔 넣어요.` : "설정에 쿠팡 파트너스 키를 넣으면 쓸 수 있어요."}
            </span>
          </div>
        ) : null}
        {/* 메이 12/26: 머닝 블록은 사이트에서 바로 못 만든다 → 위 링크 복사 + 머닝 페이지 목록 열기 */}
        <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
          <span className="text-xs text-faint">쿠팡 링크를 복사하고, 머닝에서 내 페이지에 블록을 만들어 붙여 넣으세요.</span>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={myLink} label="쿠팡 링크 복사" disabled={!myLink} />
            <a className={buttonClass({ variant: "primary", size: "sm" })} href="https://moneying.biz/my/multilink" target="_blank" rel="noreferrer">
              머닝 등록하러 가기
            </a>
          </div>
        </div>
      </Card>
    </div>
  );
}
