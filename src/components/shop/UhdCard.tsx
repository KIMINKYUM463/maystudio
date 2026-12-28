"use client";

import { useEffect, useState } from "react";
import { Button, buttonClass, Card, SectionTitle } from "@/components/ui";
import { toast } from "@/components/toast";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { saveFromUrl } from "@/lib/client/save-file";
import type { Project } from "@/lib/types";
import type { ProjectEditor } from "@/components/editor/useProjectEditor";

/**
 * 4K 화질 올리기 (메이 12/28 「원더홈처럼」): 자막 없는 화면 → Vmake 4K → 4K 위에 자막을 새로 그림.
 * 완성본(1080) 아래에 둔다. 누를 때만 돈다(Vmake 크레딧).
 */
const IS_WEB = process.env.NEXT_PUBLIC_MAYSTUDIO_WEB === "1";

export function UhdCard({ project, editor, fileBase }: { project: Project; editor: ProjectEditor; fileBase: string }) {
  const uhd = project.shop?.uhd;
  const running = uhd?.status === "running";
  const [busy, setBusy] = useState(false);
  // 하는 동안 5초마다 상태를 다시 읽는다
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      void editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}`)).catch(() => undefined);
    }, 5000);
    return () => clearInterval(t);
  }, [running, project.id, editor]);
  if (!project.shop || project.render.status !== "done") return null;
  const stale = uhd?.status === "done" && uhd.fromRender !== project.render.finishedAt;
  const url = uhd?.status === "done" && uhd.file ? projectFileUrl(project.id, uhd.file, uhd.finishedAt) : null;
  const thumb = uhd?.status === "done" && uhd.thumbFile ? projectFileUrl(project.id, uhd.thumbFile, uhd.finishedAt) : null;
  async function start() {
    setBusy(true);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/shop/uhd`, { method: "POST", json: {} }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionTitle
        title="4K 화질 올리기"
        description="영상 화질을 4K로 올려요. 자막은 4K 크기로 새로 그려서 또렷해요. Vmake 크레딧이 영상 길이만큼 들어요."
        action={
          running ? null : (
            <Button variant={url && !stale ? "secondary" : "primary"} loading={busy} onClick={() => void start()}>
              {url ? "4K 다시 만들기" : "4K로 만들기"}
            </Button>
          )
        }
      />
      {running ? <p className="text-sm text-muted">{uhd?.step || "만드는 중…"} · 다 되면 여기에 나와요.</p> : null}
      {/* 웹판은 이 탭 안에서 만든다 — 닫거나 새로고침하면 멈춤 (메이 12/29) */}
      {running && IS_WEB ? <p className="text-sm font-semibold text-danger">다 될 때까지 이 탭을 닫거나 새로고침하지 마세요. 5분쯤 걸려요.</p> : null}
      {uhd?.status === "error" ? <p className="text-sm text-danger">4K로 못 만들었어요: {uhd.error}</p> : null}
      {stale ? <p className="text-sm text-danger">완성본을 다시 만들었어요. 4K도 다시 만들어야 같은 영상이 돼요.</p> : null}
      {url ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => void saveFromUrl(url, `${fileBase}_4K.mp4`).catch((e) => toast.error(errorMessage(e)))} className={buttonClass({ variant: "primary" })}>
            4K 영상 다운로드
          </button>
          {thumb ? (
            <button type="button" onClick={() => void saveFromUrl(thumb, `${fileBase}_cover_4K.jpg`).catch((e) => toast.error(errorMessage(e)))} className={buttonClass()}>
              4K 썸네일 다운로드
            </button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
