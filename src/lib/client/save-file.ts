/**
 * 이미지·영상·나레이션 저장 (메이 12/13): the browser's own 「동영상을 다른 이름으로 저장」 re-downloads the address and,
 * in the website edition, can miss the page's service worker (the file only lives in the student's folder) → fails for
 * some people. These buttons read the file through the page and hand it over directly.
 * Phones get the share sheet (사진첩·파일에 저장); computers download.
 */
const BAD = /[\\/:*?"<>|\u0000-\u001f]+/g;

export function safeName(name: string): string {
  return name.replace(BAD, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "파일";
}

export const isPhone = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
// 메이 12/26 「갤럭시는 저장 버튼이 없어」: 안드로이드 공유 창엔 "저장"이 없다 → 안드로이드는 바로 내려받기(갤러리에 보임)
export const isAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

/** Share sheet only (인스타·Edits로 보내기). Returns false when this phone can't share files. */
export async function shareBlob(blob: Blob, name: string): Promise<boolean> {
  const file = new File([blob], safeName(name), { type: blob.type || "application/octet-stream" });
  if (typeof navigator.canShare !== "function" || !navigator.canShare({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file] });
  } catch (error) {
    if ((error as DOMException)?.name !== "AbortError") throw error;
  }
  return true;
}

export async function saveBlob(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], safeName(name), { type: blob.type || "application/octet-stream" });
  const phone = isPhone() && !isAndroid();
  if (phone && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return; // closed the share sheet
      // NotAllowedError (the tap was too long ago) etc. → plain download below
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function saveFromUrl(url: string, name: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`파일을 읽지 못했어요 (${res.status}).`);
  await saveBlob(await res.blob(), name);
}

/** Every scene's narration, in order, joined into one WAV (16-bit mono). */
export async function joinNarration(urls: string[]): Promise<Blob> {
  if (!urls.length) throw new Error("저장할 나레이션이 없어요. 먼저 나레이션을 만들어 주세요.");
  const rate = 44100;
  const parts: Float32Array[] = [];
  for (const url of urls) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`나레이션 파일을 읽지 못했어요 (${res.status}).`);
    const buf = await res.arrayBuffer();
    const ctx = new OfflineAudioContext(1, 1, rate);
    const audio = await ctx.decodeAudioData(buf);
    const mono = new Float32Array(audio.length);
    for (let ch = 0; ch < audio.numberOfChannels; ch++) {
      const src = audio.getChannelData(ch);
      for (let i = 0; i < src.length; i++) mono[i] += src[i] / audio.numberOfChannels;
    }
    parts.push(mono);
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new ArrayBuffer(44 + total * 2);
  const v = new DataView(out);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + total * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, total * 2, true);
  let at = 44;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++, at += 2) v.setInt16(at, Math.max(-1, Math.min(1, p[i])) * 0x7fff, true);
  }
  return new Blob([out], { type: "audio/wav" });
}

/**
 * 여러 파일을 한 번에 (메이 12/22 「zip 말고 한번에 받기 안돼?」).
 * 휴대폰: 공유 시트 한 번 → 「이미지 N개 저장」으로 사진첩에 바로 (인스타 올리기 편함).
 * 컴퓨터(크롬·엣지): 폴더를 한 번 고르면 그 안에 전부 저장. 그 밖: 차례로 내려받기.
 * 반환: "share" | "folder" | "download" | "cancel"
 */
export async function saveMany(items: { blob: Blob; name: string }[]): Promise<"share" | "folder" | "download" | "cancel"> {
  const files = items.map(({ blob, name }) => new File([blob], safeName(name), { type: blob.type || "application/octet-stream" }));
  const phone = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  if (phone && typeof navigator.canShare === "function" && navigator.canShare({ files })) {
    try {
      await navigator.share({ files });
      return "share";
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return "cancel";
    }
  }
  const pick = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  if (typeof pick === "function") {
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await pick.call(window, { mode: "readwrite", startIn: "downloads" });
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return "cancel";
      dir = null as unknown as FileSystemDirectoryHandle;
    }
    if (dir) {
      for (const f of files) {
        const handle = await dir.getFileHandle(f.name, { create: true });
        const w = await handle.createWritable();
        await w.write(f);
        await w.close();
      }
      return "folder";
    }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    await new Promise((r) => setTimeout(r, 300));
  }
  return "download";
}
