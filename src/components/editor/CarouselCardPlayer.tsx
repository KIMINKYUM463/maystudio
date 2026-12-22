"use client";

import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef } from "react";
import { CAROUSEL_CARD_FPS, CarouselCard, type CarouselCardProps } from "@/remotion/CarouselCard";

/** 캐러셀 한 장 미리보기: 저장 렌더와 같은 컴포넌트 (영상 장은 clipSec 초 반복 재생). Client-only (next/dynamic). */
export default function CarouselCardPlayer({
  props,
  width,
  height,
  seconds,
}: {
  props: CarouselCardProps;
  width: number;
  height: number;
  seconds: number;
}) {
  const frames = props.media === "video" ? Math.max(1, Math.round(seconds * CAROUSEL_CARD_FPS)) : 1;
  // 메이 12/22 「영상 장을 고르면 영상이 움직이면 좋겠어」: autoPlay 는 처음 뜰 때만 먹어서, 사진 → 영상 장으로 바꿔도
  // 멈춰 있었다 → 영상 장이 되거나 길이·시작점이 바뀌면 처음부터 다시 재생.
  const ref = useRef<PlayerRef>(null);
  useEffect(() => {
    const player = ref.current;
    if (!player) return;
    if (frames > 1) {
      player.seekTo(0);
      player.play();
    } else player.pause();
  }, [frames, props.clipAt, props.videoSrc]);
  return (
    <Player
      ref={ref}
      key={frames > 1 ? `v${frames}` : "still"}
      component={CarouselCard}
      inputProps={props}
      durationInFrames={frames}
      compositionWidth={width}
      compositionHeight={height}
      fps={CAROUSEL_CARD_FPS}
      autoPlay={frames > 1}
      loop
      acknowledgeRemotionLicense
      style={{ width: "100%", aspectRatio: `${width} / ${height}`, borderRadius: 12, overflow: "hidden" }}
    />
  );
}
