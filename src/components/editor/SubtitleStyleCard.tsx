"use client";

import { Button, Card, Field, SectionTitle, cx, inputClass } from "@/components/ui";
import { SUBTITLE_STYLES, type Style } from "@/lib/types";
import { FONT_CHOICES, FONT_WEIGHTS, weightsFor } from "@/remotion/font-choices";
import { defaultSubtitleY, maySubtitleFont, THEMES } from "@/remotion/theme";
import { SubtitleControls } from "./SubtitleControls";
import { TextAdjustControls } from "./TextAdjustControls";
import { WatermarkControls } from "./WatermarkControls";
import type { StepProps } from "./useProjectEditor";

const SUBTITLE_STYLE_NAMES: Record<Style["subtitleStyle"], string> = { serif: "명조 말자막", bold: "테두리 강조", may: "메이 스타일", round: "얇은 테두리" };

/** 자막 고르기 — 메이스튜디오 「스타일」 단계처럼 컷을 다 짠 뒤에 고른다(메이 12/27 「메이스튜디오처럼 뒤에서 고르게」). 오른쪽 미리보기에 바로 보인다. */
/**
 * 자막·워터마크 카드 (메이 12/28): 쇼핑·여행 스타일 단계가 같이 쓴다.
 * 자막 모양(메이 스타일·테두리 강조) → 글꼴 → 자막 글자 조절(크기·위치 포함) → [광고] 위치 → 워터마크.
 */
export function SubtitleStyleCard({ project, editor, sample, watermarkLabel, watermarkPlaceholder }: Pick<StepProps, "project" | "editor"> & { sample: string; watermarkLabel: string; watermarkPlaceholder: string }) {
  const style = project.style;
  const setStyle = (patch: Partial<Style>) => editor.change("style", (st) => ({ ...st, ...patch }));
  return (
    <Card>
      <SectionTitle title="자막·워터마크" description="고르면 오른쪽 미리보기에 바로 보여요. 다 고른 뒤 완성 영상을 만들어요." />
      {/* 메이 12/29 「분류가 안 되어 있어서 보기가 불편」: 자막 · [광고] · 워터마크 세 묶음으로 나눈다 (접지 않음) */}
      <div className="grid gap-10">
        <Group n={1} title="자막" hint="말할 때 나오는 글자">
          {THEMES[style.template].subtitles ? (
            <Field label="모양">
              <div className="flex flex-wrap gap-2">
                {/* 명조 말자막은 뺌 (메이 12/28 「명조말자막은 삭제」) — 예전 숏폼은 그대로 나온다 */}
                {SUBTITLE_STYLES.filter((id) => id !== "serif").map((id) => (
                  <Button key={id} size="sm" variant={style.subtitleStyle === id ? "primary" : "secondary"} onClick={() => setStyle({ subtitleStyle: id, subtitleAdjust: {}, subtitleScale: null, subtitleY: null })}>
                    {SUBTITLE_STYLE_NAMES[id]}
                  </Button>
                ))}
              </div>
            </Field>
          ) : null}
          <Field label="글꼴">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="radiogroup" aria-label="자막 글꼴">
              {[{ id: "auto", family: "", label: "기본", mood: "스타일에 맞춰요" }, ...FONT_CHOICES].map((f) => {
                const active = style.font === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    // 다른 글꼴·자막 모양을 고르면 글자 조절은 처음으로 (메이 12/28)
                    onClick={() => setStyle({ font: f.id as Style["font"], subtitleAdjust: {}, subtitleScale: null, subtitleY: null })}
                    className={cx("rounded-xl border px-3 py-2.5 text-left transition", active ? "border-accent bg-accent/5 ring-2 ring-accent/20" : "border-line hover:border-accent/40")}
                  >
                    <span className="block truncate text-lg leading-tight" style={f.family ? { fontFamily: f.family } : { fontWeight: 800 }}>
                      {sample}
                    </span>
                    <span className={cx("mt-1 block text-[11px] font-semibold", active ? "text-accent" : "text-muted")}>
                      {f.label} · {f.mood}
                    </span>
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="크기 · 위치">
            <SubtitleControls style={style} setStyle={setStyle} defaultY={defaultSubtitleY(style)} />
          </Field>
          <Field label="글자 다듬기">
            <TextAdjustControls
              value={style.subtitleAdjust}
              hide={["textScale"]}
              weights={weightsFor(style.font)}
              baseWeight={FONT_WEIGHTS[style.font]?.base ?? (style.subtitleStyle === "may" ? maySubtitleFont(style).weight : 400)}
              onChange={(subtitleAdjust) => setStyle({ subtitleAdjust })}
            />
          </Field>
        </Group>
        {/* 메이 12/28 「광고 위치 오른쪽 왼쪽 선택」 · 양쪽은 뺌 (「양쪽은 왜 하냐 빼」) */}
        <Group n={2} title="[광고] 표시" hint="화면 위 구석에 붙는 표시">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["right", "오른쪽 위", true, false],
                ["left", "왼쪽 위", false, true],
              ] as const
            ).map(([id, label, right, left]) => {
              const on = style.showAdLabel === right && (style.showAdLabelLeft ?? false) === left;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStyle({ showAdLabel: right, showAdLabelLeft: left })}
                  className={cx("rounded-full border px-3 py-1.5 text-sm font-semibold transition", on ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-accent")}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </Group>
        {/* 메이 12/28 「워터마크 입력 설정도 없네」 */}
        <Group n={3} title="워터마크" hint="영상 위에 흐리게 깔리는 내 채널 이름">
          <Field label={watermarkLabel} htmlFor="style-watermark">
            <input id="style-watermark" className={inputClass} maxLength={30} placeholder={watermarkPlaceholder} value={style.watermark} onChange={(e) => setStyle({ watermark: e.target.value })} />
          </Field>
          <Field label="크기 · 위치 · 진하기 · 글자체">
            <WatermarkControls style={style} setStyle={setStyle} />
          </Field>
        </Group>
      </div>
    </Card>
  );
}

/** 묶음: 번호 + 제목 + 짧은 설명, 묶음 사이는 구분선 (메이 12/29 「구분선으로 구분」) */
function Group({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-fg/25 pt-10 first:border-t-0 first:pt-0">
      <div className="mb-4 flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs leading-none font-bold text-white">{n}</span>
        <h3 className="text-base font-bold text-fg">{title}</h3>
        {hint ? <span className="text-xs text-muted">{hint}</span> : null}
      </div>
      <div className="grid gap-6">{children}</div>
    </section>
  );
}
