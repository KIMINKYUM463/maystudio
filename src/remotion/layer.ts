import { createContext, useContext } from "react";

/**
 * 4K 화질 올리기 (메이 12/28 「원더홈처럼」): 원더홈 final_4k 와 같은 순서 — 자막·글자 없이 화면만 렌더(footage)
 * → Vmake 로 4K → 그 4K 화면 위에 자막·글자만 4K 크기로 다시 그림(overlay). 보통 렌더는 "all".
 */
export type RenderLayer = "all" | "footage" | "overlay";
export const LayerContext = createContext<RenderLayer>("all");
export const useLayer = (): RenderLayer => useContext(LayerContext);
