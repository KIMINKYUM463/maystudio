"use client";

import { useEffect, useRef, useState } from "react";
import { FPS } from "@/lib/video/props";
import type { Project } from "@/lib/types";

/**
 * 자막 설정을 바꾸면 미리보기가 첫 화면(썸네일) 대신 자막이 나오는 1초쯤으로, 썸네일 설정을 바꾸면 맨 앞으로 (메이 12/28).
 * 쇼핑·여행 편집 화면이 같이 쓴다. PreviewPlayer 의 jump 로 넘긴다.
 */
export function usePreviewJump(project: Project | null | undefined): { key: string; frame: number } | undefined {
  const st = project?.style;
  const subtitleKey = st
    ? JSON.stringify([st.subtitleStyle, st.font, st.subtitleAdjust, st.subtitleScale, st.subtitleY, st.watermark, st.watermarkSize, st.watermarkY, st.watermarkFont, st.watermarkOpacity, st.watermarkFit, st.showAdLabel, st.showAdLabelLeft])
    : "";
  const coverKey = st
    ? JSON.stringify([st.coverTemplate, st.coverFont, st.coverBoldFont, st.coverLineColor, st.coverLine2Color, st.coverBoldColor, st.coverBoldLine1Color, st.coverAdjust, st.coverInVideo, project?.scenes[0]?.caption])
    : "";
  const lastKeys = useRef({ subtitleKey, coverKey });
  // 같은 설정으로 되돌아가도 다시 넘어가게 번호를 붙인다
  const count = useRef(0);
  const [jump, setJump] = useState<{ key: string; frame: number } | undefined>(undefined);
  useEffect(() => {
    const prev = lastKeys.current;
    lastKeys.current = { subtitleKey, coverKey };
    if (!prev.subtitleKey || !subtitleKey) return; // 처음 불러올 때는 그대로
    if (prev.subtitleKey !== subtitleKey) setJump({ key: `s${++count.current}`, frame: FPS });
    else if (prev.coverKey !== coverKey) setJump({ key: `c${++count.current}`, frame: 0 });
  }, [subtitleKey, coverKey]);
  return jump;
}
