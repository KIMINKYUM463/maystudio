"use client";

import { useEffect, useState } from "react";
import { Button, Card, SectionTitle } from "@/components/ui";
import { webFolder, type WebFolder } from "@/lib/client/web-folder";

/** 웹사이트판에서만 보이는 「저장 폴더」 칸: 지금 폴더 이름 + 폴더 바꾸기 (메이 12/12). */
export function FolderCard() {
  const [folder, setFolder] = useState<WebFolder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setFolder(webFolder()), []);
  if (!folder) return null;

  async function change() {
    if (!folder) return;
    setBusy(true);
    setError("");
    try {
      await folder.pick();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <SectionTitle
        title="저장 폴더"
        description="숏폼 프로젝트·사진·완성 영상(out/video.mp4)이 저장되는 곳이에요. 폴더를 바꾸면 그 폴더에 있는 작업이 보여요. 지금까지의 작업은 원래 폴더에 그대로 남아요."
      />
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
        <span className="min-w-0 flex-1 text-sm font-semibold">
          {folder.inBrowser ? "이 브라우저 안 (폴더 없음)" : `📁 ${folder.name}`}
        </span>
        {folder.canPick ? (
          <Button size="sm" variant="primary" onClick={() => void change()} loading={busy}>
            {folder.inBrowser ? "컴퓨터 폴더 고르기" : "폴더 바꾸기"}
          </Button>
        ) : (
          <span className="text-xs text-muted">이 기기에서는 폴더를 고를 수 없어요 (휴대폰 등)</span>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        바탕화면·문서가 OneDrive와 연결돼 있으면 삭제 경고가 뜰 수 있어요 — 다운로드 폴더 안 메이스튜디오 폴더를 추천해요.
      </p>
            {error ? <p className="mt-2 text-xs font-semibold text-danger">{error}</p> : null}
    </Card>
  );
}
