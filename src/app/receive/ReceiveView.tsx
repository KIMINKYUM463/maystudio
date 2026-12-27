"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Button, Card, ProgressBar, Spinner } from "@/components/ui";
import { phoneSendReady, startPhoneReceive, type ReceivedFile, type ReceiveStatus } from "@/lib/client/phone-send";

const noop = () => () => {};
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;

// 메이 12/26 「갤럭시는 저장 버튼이 없어」: 안드로이드 공유 창엔 "저장"이 없다 → 안드로이드는 바로 내려받기(갤러리에 보임), 아이폰은 공유 창 "동영상 저장".
const isAndroid = () => /Android/i.test(navigator.userAgent);
const noopSub = () => () => {};

function download(f: ReceivedFile) {
  const url = URL.createObjectURL(f.file);
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** 공유 창으로 보내기 (아이폰 저장 · 인스타·카톡 바로 보내기). 공유가 안 되면 내려받기. */
async function shareFile(f: ReceivedFile) {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [f.file] })) {
    try {
      await navigator.share({ files: [f.file] });
      return;
    } catch (error) {
      if ((error as DOMException).name === "AbortError") return;
    }
  }
  download(f);
}

const saveToPhone = (f: ReceivedFile) => (isAndroid() ? download(f) : shareFile(f));

/** 캐러셀 여러 장 한 번에: 아이폰은 공유 창 한 번("N개 이미지 저장"), 안드로이드는 차례로 내려받기. */
async function saveAllToPhone(files: ReceivedFile[]) {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const all = files.map((f) => f.file);
  if (!isAndroid() && nav.canShare?.({ files: all })) {
    try {
      await navigator.share({ files: all });
      return;
    } catch (error) {
      if ((error as DOMException).name === "AbortError") return;
    }
  }
  for (const f of files) {
    download(f);
    await new Promise((r) => setTimeout(r, 400));
  }
}

function TextBox({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-surface-2 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{title}</span>
        <CopyButton text={text} label={`${title} 복사`} />
      </div>
      <p className="max-h-40 overflow-auto whitespace-pre-wrap text-xs text-muted">{text}</p>
    </div>
  );
}

export function ReceiveView() {
  const room = useSearchParams().get("r") ?? "";
  const [status, setStatus] = useState<ReceiveStatus>({ phase: "connecting" });
  const ready = useSyncExternalStore(noop, phoneSendReady, () => true);
  const android = useSyncExternalStore(noopSub, isAndroid, () => false);
  useEffect(() => {
    if (!room || !phoneSendReady()) return;
    return startPhoneReceive(room, setStatus);
  }, [room]);

  if (!room) return <p className="py-20 text-center text-muted">컴퓨터 화면의 QR 코드를 휴대폰 카메라로 다시 찍어 주세요.</p>;
  if (!ready) return <p className="py-20 text-center text-muted">이 브라우저에서는 받을 수 없어요. 기본 카메라로 QR을 찍어 사파리나 크롬에서 열어 주세요.</p>;

  return (
    <Card className="flex flex-col gap-4 p-5">
      <h1 className="text-lg font-bold">{status.phase === "done" && status.kind === "carousel" ? "컴퓨터에서 캐러셀 받기" : "컴퓨터에서 영상 받기"}</h1>
      {status.phase === "connecting" ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner /> 컴퓨터와 연결하는 중이에요…
        </p>
      ) : null}
      {status.phase === "receiving" ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            받는 중… {mb(status.got)} / {mb(status.total)}
          </p>
          <ProgressBar value={status.total ? status.got / status.total : 0} />
          <p className="text-xs text-faint">다 받을 때까지 이 화면을 켜 두세요.</p>
        </div>
      ) : null}
      {status.phase === "error" ? <p className="text-sm text-danger">{status.message}</p> : null}
      {status.phase === "done" && status.kind === "carousel" ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            {android
              ? `다 받았어요! "모두 저장"을 누르면 ${status.files.length}장이 휴대폰에 저장돼요. 갤러리 앱에서 볼 수 있어요.`
              : `다 받았어요! "모두 저장"을 누르고 공유 창에서 "${status.files.length}개 저장"을 골라 주세요.`}
          </p>
          <Button variant="primary" onClick={() => void saveAllToPhone(status.files)}>
            모두 저장 ({status.files.length}장)
          </Button>
          <div className="grid grid-cols-3 gap-2">
            {status.files.map((f, i) => (
              <Button key={f.name} size="sm" variant="secondary" onClick={() => void saveToPhone(f)}>
                {i + 1}장 저장
              </Button>
            ))}
          </div>
          <TextBox title="캡션" text={status.caption} />
          <TextBox title="고정 댓글" text={status.pinned} />
          <p className="text-xs text-faint">인스타 앱 → + → 게시물 → 여러 장 선택으로 1장부터 차례로 고르고 캡션을 붙여 넣어요.</p>
        </div>
      ) : status.phase === "done" ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            {android
              ? `다 받았어요! "영상 저장"을 누르면 휴대폰에 저장돼요. 갤러리 앱에서 볼 수 있어요. "인스타·Edits로 보내기"를 누르면 뜨는 창에서 Instagram이나 Edits를 고르면 돼요.`
              : `다 받았어요! 아래 버튼을 누르고 공유 창에서 "동영상 저장"을 골라 주세요.`}
          </p>
          {status.files.map((f) => (
            <Button key={f.name} variant={f.type.startsWith("video/") ? "primary" : "secondary"} onClick={() => void saveToPhone(f)}>
              {f.type.startsWith("video/") ? "영상 저장" : "썸네일 저장"} ({mb(f.file.size)})
            </Button>
          ))}
          {android
            ? status.files
                .filter((f) => f.type.startsWith("video/"))
                .map((f) => (
                  <Button key={`share-${f.name}`} variant="secondary" onClick={() => void shareFile(f)}>
                    인스타·Edits로 보내기
                  </Button>
                ))
            : null}
          <TextBox title="캡션" text={status.caption} />
          <TextBox title="고정 댓글" text={status.pinned} />
          <p className="text-xs text-faint">인스타 앱 → + → 릴스에서 저장한 영상을 고르고 캡션을 붙여 넣어요. 올린 뒤 댓글에 고정 댓글을 붙여 넣고 고정하면 돼요.</p>
        </div>
      ) : null}
    </Card>
  );
}
