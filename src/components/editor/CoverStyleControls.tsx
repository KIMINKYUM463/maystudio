"use client";

import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { cx, inputClass } from "@/components/ui";
import { type CoverTemplate, type Project } from "@/lib/types";
import { FONT_CHOICES, type FontChoiceId } from "@/remotion/font-choices";
import type { VideoProps } from "@/lib/video/props";
import { TextAdjustControls } from "./TextAdjustControls";
import type { StepProps } from "./useProjectEditor";

const CoverPreview = dynamic(() => import("./CoverPreview"), {
  ssr: false,
  loading: () => <div className="aspect-[9/16] w-full animate-pulse bg-surface-2" />,
});

const COVER_OPTIONS: { id: CoverTemplate; label: string; hint: string }[] = [
  // 메이 12/28 「메이스타일 제일 앞으로, 굵은 한방은 테두리 강조로」
  { id: "may", label: "메이 썸네일", hint: "색 한 줄 + 흰 한 줄" },
  { id: "bold", label: "테두리 강조", hint: "두꺼운 테두리 글씨" },
  // 자동도 뺌 (메이 12/28 「자동도 빼고」) — 예전 숏폼은 그대로 나온다
  // 매거진도 뺌 (메이 12/28 「매거진은 빼도 되겠다」) — 예전 숏폼은 그대로 나온다
  // 정보 카드·가격 강조·감성 프레임·위아래 분할은 뺌 (메이 12/10 「이 종류는 그냥 빼줘」). Old projects using them fall back to 자동.
];

/** 메이 썸네일 first-line colours from her CSS; any other colour can be typed in. */
const MAY_LINE_COLORS = ["#FFFFFF", "#00F0FF", "#A5F49D", "#FFE600", "#FF8FC7", "#C77DFF"];

/** 색 한 줄: 기본 색 6개 + 직접 고르기 */
function ColorRow({ label, value, onPick }: { label: string; value: string; onPick: (color: string) => void }) {
  return (
    <div>
      <p className="text-sm font-bold">{label}</p>
      <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label={`썸네일 ${label}`}>
        {MAY_LINE_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={value.toUpperCase() === color}
            aria-label={color}
            onClick={() => onPick(color)}
            className={cx("size-7 rounded-full border-2 transition", value.toUpperCase() === color ? "border-fg" : "border-white shadow")}
            style={{ background: color }}
          />
        ))}
        <input
          type="color"
          aria-label={`${label} 직접 고르기`}
          value={value}
          onChange={(e) => onPick(e.target.value.toUpperCase())}
          className="size-7 cursor-pointer rounded-full border border-line bg-transparent"
        />
      </div>
    </div>
  );
}

/**
 * 썸네일 모양 고르기 (디자인·맨 앞 넣기·색·글꼴·글자 조절) — 편집기 썸네일 탭과 쇼핑 「스타일」 단계가 같이 쓴다 (메이 12/28).
 * children: 디자인 아래에 끼울 것 (편집기는 썸네일 화면 선택).
 */
export function CoverStyleControls({
  project,
  editor,
  videoProps,
  phone = false,
  children,
}: {
  project: Project;
  editor: StepProps["editor"];
  videoProps: VideoProps;
  phone?: boolean;
  children?: ReactNode;
}) {
  const bold = project.style.coverTemplate === "bold";
  return (
    <>
      <p className="text-sm font-bold">썸네일 디자인</p>
      <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-7" role="radiogroup" aria-label="썸네일 디자인">
        {COVER_OPTIONS.map((option) => {
          const active = project.style.coverTemplate === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => editor.change("style", (s) => ({ ...s, coverTemplate: option.id }))}
              className={cx(
                "group rounded-xl border p-1.5 text-left transition",
                active ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-accent/40",
              )}
            >
              {/* 휴대폰은 커버 7개를 다 그리면 무거워서(아이폰 탭 꺼짐) 이름만 — 고르면 위 큰 커버가 바뀐다 */}
              {phone ? null : (
                <div className="pointer-events-none overflow-hidden rounded-lg bg-surface-3">
                  <CoverPreview props={{ ...videoProps, style: { ...videoProps.style, coverTemplate: option.id } }} />
                </div>
              )}
              <p className={cx("mt-1.5 truncate text-xs font-bold", active ? "text-accent" : "text-fg")}>{option.label}</p>
              <p className="truncate text-[10px] text-muted">{option.hint}</p>
            </button>
          );
        })}
      </div>
      {children}
      <label className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-2 px-4 py-3">
        <span>
          <span className="block text-sm font-bold">영상 맨 앞(0.03초)에 썸네일 넣기</span>
          <span className="block text-xs text-muted">
            켜면 영상 첫 화면이 이 썸네일이 돼요. 인스타가 자동으로 고르는 썸네일도 이 디자인이 돼요.
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={project.style.coverInVideo}
          onClick={() => editor.change("style", (s) => ({ ...s, coverInVideo: !s.coverInVideo }))}
          className={cx(
            "relative h-7 w-12 shrink-0 rounded-full transition",
            project.style.coverInVideo ? "bg-accent" : "bg-surface-3",
          )}
        >
          <span
            className={cx(
              "absolute top-1 size-5 rounded-full bg-white shadow transition-all",
              project.style.coverInVideo ? "left-6" : "left-1",
            )}
          />
          <span className="sr-only">{project.style.coverInVideo ? "켜짐" : "꺼짐"}</span>
        </button>
      </label>
      {/* 메이 12/28: 테두리 강조·메이 스타일 둘 다 글자체(목록)와 첫 줄·둘째 줄 색 */}
      {project.style.coverTemplate === "bold" || project.style.coverTemplate === "may" ? (
        <div className="mt-4 grid gap-4 rounded-xl border border-line bg-surface-2 px-4 py-3 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm font-bold">
            썸네일 글자체
            <select
              className={cx(inputClass, "w-auto")}
              aria-label="썸네일 글자체"
              value={bold ? (project.style.coverBoldFont ?? "blackhan") : project.style.coverFont}
              onChange={(e) => {
                const id = e.target.value as FontChoiceId;
                editor.change("style", (s) => (bold ? { ...s, coverBoldFont: id === "blackhan" ? null : id } : { ...s, coverFont: id }));
              }}
            >
              {FONT_CHOICES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} · {f.mood}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-4">
            <ColorRow
              label="첫 줄 색"
              value={bold ? (project.style.coverBoldLine1Color ?? "#FFFFFF") : project.style.coverLineColor}
              onPick={(color) => editor.change("style", (s) => (bold ? { ...s, coverBoldLine1Color: color } : { ...s, coverLineColor: color }))}
            />
            <ColorRow
              label="둘째 줄 색"
              value={bold ? project.style.coverBoldColor || project.style.accentColor : project.style.coverLine2Color || "#FFFFFF"}
              onPick={(color) => editor.change("style", (s) => (bold ? { ...s, coverBoldColor: color } : { ...s, coverLine2Color: color }))}
            />
          </div>
        </div>
      ) : null}
      {/* 썸네일 글자 조절 (메이 12/28 「캐러셀이 넣은 설정 그대로」) */}
      <div className="mt-6">
        <p className="text-sm font-bold">썸네일 글자 조절</p>
        <div className="mt-2">
          <TextAdjustControls value={project.style.coverAdjust} onChange={(coverAdjust) => editor.change("style", (s) => ({ ...s, coverAdjust }))} />
        </div>
      </div>
    </>
  );
}
