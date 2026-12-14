"use client";

import { useRef, useState } from "react";
import { openSettings } from "@/components/settings/SettingsDialog";
import { toast } from "@/components/toast";
import { Button, Card, SectionTitle } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { scanCuts } from "@/lib/client/ref-cuts";
import type { MaskedSettings } from "@/lib/settings-view";
import type { Project } from "@/lib/types";
import type { StepProps } from "./useProjectEditor";

/** Same limits as the ref-video route (REF_VIDEO_MAX_BYTES · 60s, 메이 12/14 「3분 아니고 1분」). */
const MAX_MB = 100;
const MAX_MIN = 1;

/**
 * 레퍼런스 영상 올리기 (메이 12/14 「수강생이 직접 넣고 싶어해」).
 * 브라우저가 컷 전환을 재고(무료) → 수강생 Gemini 키로 영상째 읽어 장면표·나레이션을 만든다(약 30원).
 * 장면표는 첫 장면 고르기·시간대·무빙에, 나레이션은 대본 구조에 쓰인다.
 */
export function RefVideoCard({ project, editor, settings }: { project: Project; editor: StepProps["editor"]; settings: MaskedSettings | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<string | null>(null);
  const uploaded = project.product.refReel;
  const hasKey = Boolean(settings?.configured.geminiKey);

  async function upload(file: File) {
    if (!/\.(mp4|mov|m4v)$/i.test(file.name) && !file.type.startsWith("video/")) {
      toast.error("mp4 영상 파일을 골라 주세요.");
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      toast.error(`영상이 너무 커요(${Math.round(file.size / 1024 / 1024)}MB). ${MAX_MB}MB까지 올릴 수 있어요.`);
      return;
    }
    try {
      setStep("화면이 바뀌는 곳을 찾는 중… 0%");
      const { duration, cuts } = await scanCuts(file, (r) => setStep(`화면이 바뀌는 곳을 찾는 중… ${Math.round(r * 100)}%`));
      if (duration > MAX_MIN * 60 + 1) {
        toast.error(`영상이 ${Math.round(duration)}초예요. ${MAX_MIN}분 이하 릴스만 올릴 수 있어요(요금은 나가지 않았어요).`);
        return;
      }
      setStep(`제미나이가 영상을 보는 중… (컷 ${cuts.length + 1}개 · 30초~1분 걸려요)`);
      const form = new FormData();
      form.append("file", file);
      form.append("duration", String(duration));
      form.append("cuts", JSON.stringify(cuts));
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/ref-video`, { method: "POST", body: form }));
      toast.success("레퍼런스 장면표를 만들었어요. 대본·사진 고르기·영상 무빙이 이 영상을 따라가요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setStep(null);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/ref-video`, { method: "DELETE" }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <Card>
      <SectionTitle
        title="레퍼런스 영상"
        description="따라 하고 싶은 릴스 mp4를 올리면 분석해서 반영해요"
      />
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        {hasKey ? (
          <Button variant="primary" onClick={() => input.current?.click()} loading={Boolean(step)}>
            영상 올리기
          </Button>
        ) : (
          <Button onClick={() => openSettings()}>Gemini 키 넣으러 가기</Button>
        )}
        {uploaded?.shots.length && !step ? (
          <Button variant="ghost" onClick={() => void remove()}>
            올린 영상 빼기
          </Button>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-faint">mp4·mov 파일 · {MAX_MB}MB까지 · {MAX_MIN}분 이하 (릴스 원본은 보통 5~30MB예요)</p>
      {step ? <p className="mt-2 text-sm text-accent">{step}</p> : null}
      {!hasKey ? <p className="mt-2 text-xs text-faint">레퍼런스 영상 읽기는 Gemini 키가 있어야 해요.</p> : null}
    </Card>
  );
}
