"use client";

import { useEffect, useState } from "react";
import { cx } from "@/components/ui";

/**
 * AI가 일하는 동안 보여 주는 진행 화면 (메이 12/28 「로딩 동안 퍼포먼스 같은 거 넣자, 윙스 툴처럼」).
 * 실제 진행률은 서버가 안 알려 줘서, 예상 시간에 맞춰 단계가 차례로 넘어가고 막대는 95%에서 멈춰 기다린다.
 */
export function AiWorking({
  title,
  steps,
  expectSec,
  tips = [],
  className,
}: {
  title: string;
  /** 단계 이름 (예: "레퍼 대본 다시 읽기") */
  steps: string[];
  /** 대략 걸리는 시간(초) */
  expectSec: number;
  /** 기다리는 동안 돌아가며 보여 줄 한 줄 */
  tips?: string[];
  className?: string;
}) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const sec = (now - start) / 1000;
  // 예상 시간까지 90%, 그 뒤로는 천천히 95%까지
  const ratio = sec <= expectSec ? (sec / expectSec) * 0.9 : 0.9 + 0.05 * (1 - Math.exp(-(sec - expectSec) / expectSec));
  const percent = Math.min(95, Math.round(ratio * 100));
  const stepIndex = Math.min(steps.length - 1, Math.floor((Math.min(sec, expectSec) / expectSec) * steps.length));
  const tip = tips.length ? tips[Math.floor(sec / 6) % tips.length] : "";
  const over = sec > expectSec * 1.3;

  return (
    <div className={cx("mt-4 overflow-hidden rounded-2xl border border-accent/30 bg-gradient-to-br from-accent/[0.07] via-surface to-surface p-4", className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-bold text-fg">
          <span className="relative flex size-2.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex size-2.5 rounded-full bg-accent" />
          </span>
          {title}
        </span>
        <span className="tabular flex items-center gap-2 text-xs font-semibold text-muted">
          {Math.floor(sec)}초
          <span className="rounded-md bg-accent/10 px-1.5 py-0.5 font-bold text-accent">{percent}%</span>
        </span>
      </div>
      <div className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
        <div className="ai-working-shine pointer-events-none absolute inset-y-0 w-1/3 motion-reduce:hidden" />
      </div>
      <ol className="mt-3 flex flex-col gap-1.5">
        {steps.map((s, i) => {
          const done = i < stepIndex;
          const active = i === stepIndex;
          return (
            <li key={s} className={cx("flex items-center gap-2 text-sm transition-colors", done ? "text-muted" : active ? "font-semibold text-fg" : "text-muted/50")}>
              <span
                className={cx(
                  "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                  done ? "bg-accent text-white" : active ? "border-2 border-accent text-accent" : "border border-line text-muted/50",
                )}
              >
                {done ? "✓" : active ? <span className="size-1.5 animate-pulse rounded-full bg-accent" /> : i + 1}
              </span>
              {s}
              {active ? <span className="ai-working-dots text-accent" aria-hidden /> : null}
            </li>
          );
        })}
      </ol>
      {tip || over ? (
        <p key={over ? "over" : tip} className="ai-working-fade mt-3 border-t border-line pt-2.5 text-xs text-muted">
          {over ? "조금 더 걸리고 있어요. 창을 닫지 말고 기다려 주세요." : `💡 ${tip}`}
        </p>
      ) : null}
    </div>
  );
}
