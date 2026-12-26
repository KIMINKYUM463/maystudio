/**
 * 메이 12/26 「휴대폰에서는 장면에서 드래그로 사진 이동 안돼?」 → 손가락 끌기.
 * PC 끌기(draggable)는 휴대폰 손가락으로는 거의 안 된다. 꾹 누르고(0.35초) 끌면 옮겨진다.
 * 누르자마자 움직이면 화면 스크롤로 본다. 놓는 자리는 data-touch-drop 속성이 있는 칸.
 */
type Point = { x: number; y: number };

export function startTouchDrag<T>(e: { currentTarget: HTMLElement; touches: { length: number; 0?: { clientX: number; clientY: number } } }, from: T, onDrop: (from: T, to: T) => void) {
  const el = e.currentTarget;
  if (e.touches.length !== 1 || el.getAttribute("draggable") === "false") return;
  const t0 = e.touches[0]!;
  const start: Point = { x: t0.clientX, y: t0.clientY };
  let last = start;
  let ghost: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  const rect = el.getBoundingClientRect();

  const mark = (next: HTMLElement | null) => {
    if (target === next) return;
    target?.style.removeProperty("box-shadow");
    target = next;
    if (target && target !== el) target.style.boxShadow = "0 0 0 4px var(--color-accent)";
  };
  const dropAt = (p: Point) => {
    const under = document.elementFromPoint(p.x, p.y) as HTMLElement | null;
    return (under?.closest("[data-touch-drop]") as HTMLElement | null) ?? null;
  };
  const begin = () => {
    navigator.vibrate?.(15);
    ghost = el.cloneNode(true) as HTMLElement;
    Object.assign(ghost.style, {
      position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
      margin: "0", opacity: "0.85", pointerEvents: "none", zIndex: "9999", transform: "scale(1.06)", boxShadow: "0 8px 24px rgba(0,0,0,.35)",
    });
    document.body.appendChild(ghost);
    el.style.opacity = "0.4";
  };
  const timer = setTimeout(begin, 350);

  const move = (ev: TouchEvent) => {
    const t = ev.touches[0];
    if (!t) return;
    last = { x: t.clientX, y: t.clientY };
    if (!ghost) {
      if (Math.hypot(last.x - start.x, last.y - start.y) > 10) end(false); // 스크롤
      return;
    }
    ev.preventDefault();
    ghost.style.left = `${rect.left + last.x - start.x}px`;
    ghost.style.top = `${rect.top + last.y - start.y}px`;
    mark(dropAt(last));
  };
  const finish = () => end(true);
  function end(drop: boolean) {
    clearTimeout(timer);
    document.removeEventListener("touchmove", move);
    document.removeEventListener("touchend", finish);
    document.removeEventListener("touchcancel", cancel);
    if (!ghost) return;
    ghost.remove();
    el.style.removeProperty("opacity");
    mark(null);
    // 끌기가 끝난 뒤 따라오는 "누름"이 사진 고르기 창을 열지 않게
    const stop = (c: Event) => {
      c.stopPropagation();
      c.preventDefault();
    };
    document.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => document.removeEventListener("click", stop, { capture: true }), 400);
    if (!drop) return;
    const to = dropAt(last);
    const raw = to?.getAttribute("data-touch-drop");
    if (to && to !== el && raw) onDrop(from, JSON.parse(raw) as T);
  }
  const cancel = () => end(false);
  document.addEventListener("touchmove", move, { passive: false });
  document.addEventListener("touchend", finish);
  document.addEventListener("touchcancel", cancel);
}
