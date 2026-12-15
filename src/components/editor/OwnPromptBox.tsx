"use client";

import { useState } from "react";
import { cx, inputClass } from "@/components/ui";

/** 「▸ 프롬프트 직접 쓰기 (한국어)」 — folded by default; Korean in, translated to English when sent (메이 12/14). */
export function OwnPromptBox({ value, placeholder, onChange, disabled }: { value: string; placeholder: string; onChange: (v: string) => void; disabled?: boolean }) {
  // 메이 12/15 학생 「누르면 입력칸이 나왔다 다시 사라져요」: open 을 「글이 있을 때만」으로 묶어 두어서, 빈 칸을 열어도
  // 화면이 다시 그려질 때마다(저장·진행 상황 새로 읽기) 닫혔다 → 연 상태는 스스로 기억하고, 글이 있으면 열어 둔다.
  const [open, setOpen] = useState(Boolean(value.trim()));
  return (
    <details
      className="group mt-3 rounded-lg border border-accent/40 bg-accent/[0.05] text-sm open:bg-surface"
      open={open || Boolean(value.trim())}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      {/* 메이 12/14 「너무 안 보여」: a full-width bordered bar in the accent colour instead of small grey text */}
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-bold text-accent hover:bg-accent/10 [&::-webkit-details-marker]:hidden">
        <span className="transition group-open:rotate-90">▶</span>
        ✍️ 프롬프트 직접 쓰기
        {value.trim() ? <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-white">사용 중</span> : <span className="text-xs font-normal text-muted">비워 두면 자동</span>}
      </summary>
      <div className="px-3 pb-3">
      <textarea
        className={cx(inputClass, "min-h-[72px] py-1.5 text-sm")}
        maxLength={400}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="mt-1 text-[11px] text-faint">지우면 다시 자동으로 써요.</p>
      </div>
    </details>
  );
}
