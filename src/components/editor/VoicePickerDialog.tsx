"use client";

import { useEffect, useRef, useState } from "react";
import { cx, Spinner } from "@/components/ui";
import { ttsReady, type MaskedSettings } from "@/lib/settings-view";
import { ELEVENLABS_VOICES, FISHAUDIO_VOICES, GEMINI_VOICES, OPENAI_VOICES, TYPECAST_VOICES, type Voice } from "@/lib/types";

type Provider = Exclude<Voice["provider"], "none">;
type Character = { id: string; name: string; tone: string; gender: "female" | "male" };

const PROVIDERS: { id: Provider; label: string; note: string; free?: boolean }[] = [
  { id: "typecast", label: "Typecast", note: "한국어 쇼츠 전용 목소리" },
  { id: "gemini", label: "Gemini", note: "말투를 문장으로 지시" },
  { id: "elevenlabs", label: "ElevenLabs", note: "가장 자연스러운 감정" },
  { id: "fishaudio", label: "Fish Audio", note: "한국어 목소리가 많아요", free: true },
  { id: "openai", label: "OpenAI", note: "또렷한 기본 목소리" },
];
/** Providers where any voice ID can be pasted ("다른 목소리 쓰기"). */
const CUSTOM_ID: Partial<Record<Provider, string>> = {
  fishaudio: "fish.audio 목소리 주소 끝의 ID (32자)",
  elevenlabs: "ElevenLabs 보이스 라이브러리에서 복사한 Voice ID",
};

const OPENAI_CHARACTERS: Character[] = OPENAI_VOICES.map((v) => ({
  id: v,
  name: v[0].toUpperCase() + v.slice(1),
  tone: ["nova", "shimmer", "coral", "sage"].includes(v) ? "여성 · 밝고 또렷" : "남성 · 차분",
  gender: ["nova", "shimmer", "coral", "sage"].includes(v) ? "female" : "male",
}));

const CHARACTERS: Record<Provider, Character[]> = {
  typecast: TYPECAST_VOICES.map((v) => ({ id: v.id, name: v.name, tone: v.tone, gender: v.gender })),
  gemini: GEMINI_VOICES.map((v) => ({ id: v.id, name: v.name, tone: v.tone, gender: v.gender })),
  elevenlabs: ELEVENLABS_VOICES.map((v) => ({ id: v.id, name: v.name, tone: v.tone, gender: v.gender })),
  fishaudio: FISHAUDIO_VOICES.map((v) => ({ id: v.id, name: v.name, tone: v.tone, gender: v.gender })),
  openai: OPENAI_CHARACTERS,
};

/** Voice picker popup: character cards with a face, tone and a play-a-sample button, grouped by provider. */
export function VoicePickerDialog({
  open,
  voice,
  settings,
  onClose,
  onPick,
}: {
  open: boolean;
  voice: Voice;
  settings: MaskedSettings | null;
  onClose: () => void;
  onPick: (patch: Partial<Voice>) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [gender, setGender] = useState<"all" | "female" | "male">("all");
  const [customId, setCustomId] = useState("");
  const [provider, setProvider] = useState<Provider>(voice.provider === "none" ? "typecast" : voice.provider);
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function stop() {
    audio.current?.pause();
    setPlaying(null);
  }

  async function preview(c: Character) {
    if (playing === c.id) return stop();
    stop();
    setError(null);
    setLoading(c.id);
    const url = `/api/voice-sample?provider=${provider}&voiceId=${encodeURIComponent(c.id)}`;
    const el = new Audio(url);
    audio.current = el;
    el.onended = () => setPlaying(null);
    el.onerror = () => {
      setLoading(null);
      setPlaying(null);
      // The <audio> error hides the reason; ask once more to read it (메이 12/13: key was connected, message said "check key").
      void fetch(url)
        .then(async (res) => (res.ok ? null : ((await res.json().catch(() => null)) as { error?: string } | null)?.error))
        .catch(() => null)
        .then((why) => setError(`샘플을 만들지 못했어요. ${why ?? "설정에서 API 키를 확인해 주세요."}`));
    };
    el.oncanplay = () => setLoading(null);
    try {
      await el.play();
      setPlaying(c.id);
    } catch {
      setLoading(null);
    }
  }

  const keyReady = ttsReady(settings, provider);
  const list = CHARACTERS[provider];

  return (
    <dialog
      ref={ref}
      aria-labelledby="voice-picker-title"
      onClose={() => {
        stop();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-auto w-[min(100%-2rem,920px)] max-w-none overflow-hidden rounded-3xl border border-line bg-bg p-0 text-fg shadow-[0_40px_90px_-30px_rgb(15_23_42/0.5)] backdrop:bg-slate-900/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[88dvh] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-line bg-surface px-6 py-5">
          <div>
            <h2 id="voice-picker-title" className="font-display text-3xl font-extrabold tracking-[-0.02em]">
              나레이션 목소리
            </h2>
            <p className="mt-1 text-sm text-muted">모든 목소리가 같은 문장을 읽어요. 들어 보고 숙소 분위기에 맞는 목소리를 고르세요.</p>
          </div>
          <button type="button" aria-label="닫기" onClick={() => ref.current?.close()} className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
            ✕
          </button>
        </header>

        <div className="grid min-h-0 flex-1 md:grid-cols-[220px_1fr]">
          <nav className="flex gap-2 overflow-x-auto border-b border-line bg-surface-2 p-3 md:flex-col md:overflow-y-auto md:border-r md:border-b-0" role="tablist" aria-label="목소리 회사">
            {PROVIDERS.map((p) => {
              const ready = ttsReady(settings, p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={provider === p.id}
                  onClick={() => {
                    stop();
                    setProvider(p.id);
                    setGender("all");
                  }}
                  className={cx(
                    "relative flex shrink-0 flex-col items-start rounded-2xl px-4 py-3 text-left transition",
                    provider === p.id ? "bg-surface shadow-[var(--shadow-card)] ring-2 ring-accent" : "hover:bg-surface/70",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-base font-bold">
                    {p.label}
                    {p.free ? <span className="rounded-md bg-success/15 px-1.5 py-0.5 text-[11px] font-bold text-success">무료</span> : null}
                  </span>
                  <span className="mt-0.5 text-xs text-muted">{p.note}</span>
                  <span className={cx("mt-1.5 text-xs font-bold", ready ? "text-success" : "text-faint")}>{ready ? "키 연결됨" : "키 없음"}</span>
                  {voice.provider === p.id ? <span className="absolute top-3.5 right-3 size-2.5 rounded-full bg-accent" aria-label="지금 쓰는 목소리" /> : null}
                </button>
              );
            })}
          </nav>

          <div className="overflow-y-auto p-5">
            <div className="mb-4 flex items-center gap-2">
              {(["all", "female", "male"] as const)
                .filter((g) => g === "all" || list.some((c) => c.gender === g))
                .map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGender(g)}
                    className={cx("rounded-full px-4 py-1.5 text-sm font-semibold", gender === g ? "bg-fg text-bg" : "bg-surface-2 text-muted hover:text-fg")}
                  >
                    {g === "all" ? "전체" : g === "female" ? "여성" : "남성"}
                  </button>
                ))}
              <span className="ml-auto text-xs text-faint">처음 들을 때만 몇 초 걸려요</span>
            </div>
            {!keyReady ? (
              <p className="mb-4 rounded-xl bg-warning/10 px-3 py-2 text-sm text-warning">이 목소리를 쓰려면 설정(톱니바퀴)에서 API 키를 넣어주세요.</p>
            ) : null}
            {error ? <p className="mb-4 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p> : null}
            <ul className="flex flex-col gap-3">
              {list
                .filter((c) => gender === "all" || c.gender === gender)
                .map((c) => {
                  const selected = voice.provider === provider && (voice.voiceId || CHARACTERS[provider][0].id) === c.id;
                  return (
                    <li
                      key={c.id}
                      className={cx(
                        "flex items-center gap-4 rounded-2xl border bg-surface px-4 py-3 transition",
                        selected ? "border-accent ring-1 ring-accent/30" : "border-line",
                      )}
                    >
                      <button
                        type="button"
                        aria-label={`${c.name} 들어보기`}
                        onClick={() => void preview(c)}
                        disabled={!keyReady}
                        className="flex size-12 shrink-0 items-center justify-center rounded-full bg-fg text-bg disabled:opacity-40"
                      >
                        {loading === c.id ? <Spinner className="size-4" /> : playing === c.id ? "■" : "▶"}
                      </button>
                      <div className="w-36 shrink-0">
                        <p className="text-base font-bold">{c.name}</p>
                        <p className="text-xs text-muted">{c.tone}</p>
                      </div>
                      <Waveform seed={c.id} active={playing === c.id || selected} />
                      {selected ? (
                        <span className="shrink-0 rounded-xl bg-success/10 px-4 py-2 text-sm font-bold text-success">✓ 사용 중</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onPick({ provider, voiceId: c.id });
                            ref.current?.close();
                          }}
                          className="shrink-0 rounded-xl border border-line px-4 py-2 text-sm font-bold hover:border-accent"
                        >
                          이 목소리 쓰기
                        </button>
                      )}
                    </li>
                  );
                })}
            </ul>
            {CUSTOM_ID[provider] ? (
              <form
                className="mt-4 rounded-2xl border border-dashed border-line p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const id = customId.trim();
                  if (!id) return;
                  onPick({ provider, voiceId: id });
                  setCustomId("");
                  ref.current?.close();
                }}
              >
                <p className="text-sm font-bold">다른 목소리 쓰기</p>
                <div className="mt-2 flex gap-2">
                  <input
                    className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                    placeholder={CUSTOM_ID[provider]}
                    value={customId}
                    maxLength={60}
                    onChange={(e) => setCustomId(e.target.value)}
                  />
                  <button type="submit" className="shrink-0 rounded-xl bg-fg px-4 py-2 text-sm font-bold text-bg disabled:opacity-40" disabled={!customId.trim()}>
                    이 ID 쓰기
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** Bar heights from a voice id: the same pattern per voice. */
function barHeights(seed: string): number[] {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const out: number[] = [];
  for (let i = 0; i < 36; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    out.push(i % 5 === 0 ? 6 : 6 + (h % 26));
  }
  return out;
}

/** Decorative sound bars; coloured when playing or in use. */
function Waveform({ seed, active }: { seed: string; active: boolean }) {
  const bars = barHeights(seed);
  return (
    <div aria-hidden className="hidden h-10 min-w-0 flex-1 items-center gap-[3px] overflow-hidden sm:flex">
      {bars.map((b, i) => (
        <span key={i} className={cx("w-[5px] shrink-0 rounded-full", active ? "bg-accent/40" : "bg-line")} style={{ height: b }} />
      ))}
    </div>
  );
}
