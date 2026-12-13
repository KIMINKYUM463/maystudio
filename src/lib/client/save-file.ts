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

export async function saveBlob(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], safeName(name), { type: blob.type || "application/octet-stream" });
  const phone = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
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
