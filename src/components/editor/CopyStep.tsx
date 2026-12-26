"use client";

import { AUTO_KEYWORDS, pickKeyword } from "@/lib/script/keyword";
import { useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { toast } from "@/components/toast";
import { openSettings } from "@/components/settings/SettingsDialog";
import { coupangReady } from "@/lib/settings-view";
import { Button, buttonClass, Card, inputClass, SectionTitle } from "@/components/ui";
import { api, errorMessage, shareLinkUrl, TRACKED_LINKS } from "@/lib/client/api";
import type { Project } from "@/lib/types";
import {
  buildCopy,
  fillDmLink,
  hookLineFor,
  MAX_HASHTAGS,
  normalizeTag,
} from "@/lib/script/copy";
import type { Copy } from "@/lib/types";
import type { StepProps } from "./useProjectEditor";

const CAPTION_LIMIT = 2200;
const MAX_STORED_TAGS = 10;

const parseTags = (text: string) => text.split(/\s+/).map(normalizeTag).filter(Boolean).slice(0, MAX_STORED_TAGS);

/** Keeps the raw text while typing (so spaces work) and stores the normalized tag list. */
function HashtagInput({ value, onChange }: { value: string[]; onChange: (tags: string[]) => void }) {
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
      placeholder="#겨울가족여행 #노천탕 #가족모임숙소"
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

export function CopyStep({ project, editor, settings }: StepProps) {
  const { copy, product } = project;
  const link = shareLinkUrl(project.id, product.affiliateUrl);
  const dmWithLink = link ? fillDmLink(copy.dmTemplate, link) : copy.dmTemplate;

  const setCopy = (patch: Partial<Copy>) => editor.change("copy", (c) => ({ ...c, ...patch }));

  // 쿠팡 수익링크: 업로드하면서 바로 만들고 복사 (메이 12/22, 숙소 정보 단계에서 옮김)
  const [makingLink, setMakingLink] = useState(false);
  const sourceIsCoupang = /^https?:\/\/([a-z0-9-]+\.)*coupang\.com\//i.test(product.sourceUrl.trim());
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

  const isReview = project.style.template === "review";

  const [writing, setWriting] = useState(false);
  async function writeWithAi() {
    if (copy.caption && !confirm("직접 고친 문구가 새 캡션으로 바뀌어요. 계속할까요?")) return;
    setWriting(true);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/caption`, { method: "POST" }));
      toast.success("우리 형식으로 캡션을 새로 썼어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setWriting(false);
    }
  }

  function rebuild() {
    if (copy.caption && !confirm("직접 고친 문구가 새 문구로 바뀌어요. 계속할까요?")) return;
    const hook = hookLineFor(project.scenes, project.style.template) || product.name;
    setCopy(buildCopy(project, hook, AUTO_KEYWORDS.has(copy.commentKeyword) ? pickKeyword(project.scenes.map((x) => x.narration || x.caption).join(" ")) : copy.commentKeyword));
    toast.success("상품 정보와 훅으로 문구를 다시 만들었어요.");
  }

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle
          title="릴스 캡션"
          description={
            isReview
              ? `구성: 💙 훅 → 요약 → ✔ 3줄 → 마무리 → 📌 아무 댓글 · ⚠️ 팔로우 · ❤️ 프로필링크 ${copy.linkNumber ?? "N"}번 → 해시태그 7개`
              : "첫 줄은 대가성 문구, 마지막 줄은 댓글 키워드 안내예요. 숙소 이름은 DM에서만 알려줘야 '여기 어디예요?' 댓글이 달려요."
          }
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => void writeWithAi()} loading={writing}>
                AI로 캡션 쓰기
              </Button>
              <Button size="sm" onClick={rebuild}>
                기본 틀로
              </Button>
              <CopyButton text={copy.caption} label="캡션 복사" />
            </div>
          }
        />
        <textarea
          rows={12}
          maxLength={CAPTION_LIMIT}
          className={inputClass}
          value={copy.caption}
          placeholder="대본을 생성하면 캡션이 자동으로 채워져요."
          onChange={(e) => setCopy({ caption: e.target.value })}
        />
        <p className="mt-1 text-right text-xs text-faint">
          {copy.caption.length.toLocaleString()} / {CAPTION_LIMIT.toLocaleString()}
        </p>
      </Card>

      <Card>
        <SectionTitle
          title="해시태그"
          description={`인스타그램은 해시태그를 ${MAX_HASHTAGS}개 이하로 권장해요. 지역+숙소유형 조합이 검색에 가장 잘 걸려요.`}
          action={<CopyButton text={copy.hashtags.map((t) => `#${t}`).join(" ")} />}
        />
        <HashtagInput value={copy.hashtags} onChange={(hashtags) => setCopy({ hashtags })} />
        <p className="mt-2 text-xs text-faint">
          {copy.hashtags.length > MAX_HASHTAGS ? `${copy.hashtags.length}개 — ${MAX_HASHTAGS}개 이하로 줄이는 걸 권장해요. ` : ""}
          띄어쓰기로 구분해요. 해시태그를 바꿔도 캡션 본문은 자동으로 바뀌지 않아요.
        </p>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionTitle title="고정 댓글" action={<CopyButton text={copy.pinnedComment} />} />
          <textarea
            rows={3}
            maxLength={300}
            className={inputClass}
            value={copy.pinnedComment}
            onChange={(e) => setCopy({ pinnedComment: e.target.value })}
          />
        </Card>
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
            {link ? (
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
          placeholder="https://link.coupang.com/..."
          className={inputClass}
          value={product.affiliateUrl}
          onChange={(e) => editor.change("product", (p) => ({ ...p, affiliateUrl: e.target.value }))}
        />
        {sourceIsCoupang ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={makeAffiliateLink} loading={makingLink}>
              {product.affiliateUrl ? "쿠팡 수익링크 다시 만들기" : "쿠팡 수익링크 만들기"}
            </Button>
            <span className="text-xs text-faint">
              {coupangReady(settings) ? "숙소 쿠팡 주소를 내 파트너스 링크로 바꿔 넣어요." : "설정에 쿠팡 파트너스 키를 넣으면 쓸 수 있어요."}
            </span>
          </div>
        ) : null}
        {/* 메이 12/26: 머닝 블록은 사이트에서 바로 못 만든다 → 위 링크 복사 + 머닝 페이지 목록 열기 */}
        <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
          <span className="text-xs text-faint">쿠팡 링크를 복사하고, 머닝에서 내 페이지에 블록을 만들어 붙여 넣으세요.</span>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={product.affiliateUrl} label="쿠팡 링크 복사" />
            <a className={buttonClass({ variant: "primary", size: "sm" })} href="https://moneying.biz/my/multilink" target="_blank" rel="noreferrer">
              머닝 등록하러 가기
            </a>
          </div>
        </div>
      </Card>
    </div>
  );
}
