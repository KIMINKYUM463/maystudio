"use client";

import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState } from "react";
import { phonePreview } from "@/lib/client/phone";
import { FPS, VIDEO_HEIGHT, VIDEO_WIDTH, videoDurationInFrames, type VideoProps } from "@/lib/video/props";
import { TravelShort } from "@/remotion/TravelShort";

/** Live preview of the exact composition the render worker uses. Client-only (loaded via next/dynamic). */
export default function PreviewPlayer({
  props,
  seekBar = false,
  jump,
}: {
  props: VideoProps;
  seekBar?: boolean;
  /** key 가 바뀌면 멈추고 frame 으로 간다 (메이 12/28 「자막을 고르면 미리보기가 자막으로 넘어가게」) */
  jump?: { key: string; frame: number };
}) {
  const ref = useRef<PlayerRef>(null);
  const total = videoDurationInFrames(props);
  const [frame, setFrame] = useState(0);
  const lastJump = useRef(jump?.key);
  useEffect(() => {
    if (!jump || jump.key === lastJump.current) return;
    lastJump.current = jump.key;
    const f = Math.min(jump.frame, Math.max(0, total - 1));
    ref.current?.pause();
    ref.current?.seekTo(f);
    setFrame(f);
  }, [jump, total]);
  useEffect(() => {
    const p = ref.current;
    if (!p || !seekBar) return;
    const on = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    p.addEventListener("frameupdate", on);
    p.addEventListener("seeked", on);
    return () => {
      p.removeEventListener("frameupdate", on);
      p.removeEventListener("seeked", on);
    };
  }, [seekBar]);
  return (
    <>
      <Player
        ref={ref}
        component={TravelShort}
        inputProps={phonePreview() ? { ...props, lite: true } : props}
        durationInFrames={total}
        compositionWidth={VIDEO_WIDTH}
        compositionHeight={VIDEO_HEIGHT}
        fps={FPS}
        controls
        loop
        clickToPlay
        acknowledgeRemotionLicense
        style={{ width: "100%", aspectRatio: "9 / 16" }}
      />
      {seekBar ? (
        // 끌어서 원하는 곳 자막을 멈춘 채로 본다 (메이 12/28 「움직일 수 있는 바가 있어야」)
        <div className="flex items-center gap-2 bg-black px-3 py-2">
          <input
            type="range"
            aria-label="영상 위치"
            min={0}
            max={Math.max(0, total - 1)}
            value={Math.min(frame, total - 1)}
            onChange={(e) => {
              const f = Number(e.target.value);
              ref.current?.pause();
              ref.current?.seekTo(f);
              setFrame(f);
            }}
            className="h-2 w-full cursor-pointer accent-white"
          />
          <span className="tabular shrink-0 text-[11px] text-white/80">{(frame / FPS).toFixed(1)}초</span>
        </div>
      ) : null}
    </>
  );
}
