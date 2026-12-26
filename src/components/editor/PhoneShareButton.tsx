"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui";
import { toast } from "@/components/toast";
import { errorMessage } from "@/lib/client/api";
import { isPhone, shareBlob } from "@/lib/client/save-file";

const noop = () => () => {};

/**
 * 메이 12/26 「폰에서 만들 때도 바로 Edits로 넣으면 되지 않아?」: 휴대폰에서 만든 영상은 QR 없이 공유 창으로 바로 보낸다.
 * 공유 창은 누른 직후에만 열려서, 영상을 미리 읽어 둔다.
 */
export function PhoneShareButton({ videoUrl, fileBase }: { videoUrl: string; fileBase: string }) {
  const phone = useSyncExternalStore(noop, isPhone, () => false);
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    if (!phone) return;
    let alive = true;
    void fetch(videoUrl)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => alive && setBlob(b))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [phone, videoUrl]);
  if (!phone) return null;

  async function send() {
    try {
      if (!blob || !(await shareBlob(blob, `${fileBase}.mp4`))) toast.error(`이 휴대폰에서는 바로 보낼 수 없어요. "영상 다운로드"로 저장한 뒤 Edits에서 불러와 주세요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <Button onClick={() => void send()} loading={!blob}>
      인스타·Edits로 보내기
    </Button>
  );
}
