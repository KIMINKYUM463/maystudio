"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, ProgressBar, Spinner } from "@/components/ui";
import { toast } from "@/components/toast";
import { errorMessage } from "@/lib/client/api";
import { newRoomId, phoneSendReady, startPhoneSend, type SendFile, type SendStatus } from "@/lib/client/phone-send";
import { qrSvg } from "@/lib/client/qr";
import { isPhone } from "@/lib/client/save-file";

const noop = () => () => {};
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;

/**
 * 메이 12/26 「컴퓨터에 받은 걸 폰으로 옮기는 걸 어려워해」 → QR 받기.
 * 누르면 QR이 뜨고, 휴대폰 카메라로 찍으면 이 브라우저가 영상·썸네일·캡션을 휴대폰으로 바로 보낸다(어디에도 올리지 않음).
 */
export function PhoneSendButton({
  videoUrl,
  thumbUrl,
  caption,
  pinned,
  fileBase,
  getFiles,
  kind = "reel",
}: {
  videoUrl?: string;
  thumbUrl?: string | null;
  caption: string;
  pinned: string;
  fileBase: string;
  /** 캐러셀처럼 여러 장을 보낼 때 (메이 12/27 「캐러셀에도 qr 받기」) */
  getFiles?: () => Promise<SendFile[]>;
  kind?: "reel" | "carousel";
}) {
  const [open, setOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [qr, setQr] = useState("");
  const [receiveUrl, setReceiveUrl] = useState("");
  const [status, setStatus] = useState<SendStatus>({ phase: "waiting" });
  const stopRef = useRef<(() => void) | null>(null);

  // 서버에서 그릴 땐 없음, 브라우저에서만 확인 (웹사이트판에만 있다)
  // 휴대폰에서 만든 영상은 QR이 필요 없다(PhoneShareButton이 바로 보냄)
  const ready = useSyncExternalStore(noop, () => phoneSendReady() && !isPhone(), () => false);
  useEffect(() => () => stopRef.current?.(), []);
  if (!ready) return null;

  async function start() {
    setPreparing(true);
    try {
      const files: SendFile[] = getFiles ? await getFiles() : [];
      if (!getFiles && videoUrl) {
        const video = await (await fetch(videoUrl)).blob();
        files.push({ name: `${fileBase}.mp4`, type: "video/mp4", blob: video });
      }
      if (!getFiles && thumbUrl) {
        const thumb = await (await fetch(thumbUrl)).blob().catch(() => null);
        if (thumb) files.push({ name: `${fileBase}_썸네일.jpg`, type: thumb.type || "image/jpeg", blob: thumb });
      }
      const room = newRoomId();
      const link = `${location.origin}/receive?r=${room}`;
      setReceiveUrl(link);
      setQr(qrSvg(link, 220));
      stopRef.current?.();
      stopRef.current = startPhoneSend(room, files, { caption, pinned, kind }, setStatus);
      setOpen(true);
    } catch (error) {
      toast.error(`${kind === "carousel" ? "캐러셀" : "영상"}을 준비하지 못했어요: ${errorMessage(error)}`);
    } finally {
      setPreparing(false);
    }
  }

  function close() {
    stopRef.current?.();
    stopRef.current = null;
    setOpen(false);
  }

  return (
    <>
      <Button onClick={() => void start()} loading={preparing}>
        📱 휴대폰으로 받기 (QR)
      </Button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl bg-surface p-6 text-center shadow-xl">
            <h2 className="text-lg font-bold">휴대폰으로 받기</h2>
            {status.phase === "done" ? (
              <p className="text-sm">{kind === "carousel" ? `휴대폰으로 다 보냈어요! 휴대폰 화면에서 "모두 저장"을 눌러 주세요.` : `휴대폰으로 다 보냈어요! 휴대폰 화면에서 "영상 저장"을 눌러 주세요.`}</p>
            ) : (
              <>
                <div className="rounded-lg border border-line p-2" data-receive-url={receiveUrl} dangerouslySetInnerHTML={{ __html: qr }} />
                <p className="text-sm">휴대폰 기본 카메라로 이 QR을 찍고, 뜨는 주소를 눌러 주세요.</p>
              </>
            )}
            {status.phase === "waiting" ? <p className="text-xs text-faint">보내는 동안 이 창을 닫지 마세요. 같은 와이파이면 가장 잘 돼요.</p> : null}
            {status.phase === "connecting" ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <Spinner /> 휴대폰과 연결하는 중…
              </p>
            ) : null}
            {status.phase === "sending" ? (
              <div className="flex w-full flex-col gap-2">
                <p className="text-sm">
                  보내는 중… {mb(status.sent)} / {mb(status.total)}
                </p>
                <ProgressBar value={status.total ? status.sent / status.total : 0} />
              </div>
            ) : null}
            {status.phase === "error" ? <p className="text-sm text-danger">{status.message}</p> : null}
            <div className="flex gap-2">
              {status.phase === "error" ? <Button onClick={() => void start()}>QR 다시 만들기</Button> : null}
              <Button variant={status.phase === "done" ? "primary" : "secondary"} onClick={close}>
                {status.phase === "done" ? "완료" : "닫기"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
