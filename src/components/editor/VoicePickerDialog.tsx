"use client";

import { useEffect, useRef, useState } from "react";
import { cx, Spinner } from "@/components/ui";
import { ttsReady, type MaskedSettings } from "@/lib/settings-view";
import { ELEVENLABS_VOICES, FISHAUDIO_VOICES, GEMINI_VOICES, OPENAI_VOICES, TYPECAST_VOICES, type Voice } from "@/lib/types";

type Provider = Exclude<Voice["provider"], "none">;
type Character = { id: string; name: string; tone: string; gender: "female" | "male" };

/** Voices you can also pick by pasting an id from the provider's own library. */
const PASTE_ID: Partial<Record<Provider, string>> = {
  elevenlabs: "ElevenLabs 보이스 라이브러리에서 복사한 Voice ID",
  fishaudio: "fish.audio 목소리 주소 끝의 ID (32자)",
};

/** Fixed bar heights per voice, so each voice has its own recognisable waveform. */
function waveform(seed: string, bars = 36): number[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return Array.from({ length: bars }, (_, i) => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const envelope = Math.sin((Math.PI * (i + 0.5)) / bars) * 0.55 + 0.45;
    return Math.max(0.14, ((h % 1000) / 1000) * envelope);
  });
}

const PROVIDERS: { id: Provider; label: string; note: string; free?: boolean }[] = [
  { id: "typecast", label: "Typecast", note: "한국어 쇼츠 전용 목소리" },
  { id: "gemini", label: "Gemini", note: "말투를 문장으로 지시" },
  { id: "elevenlabs", label: "ElevenLabs", note: "가장 자연스러운 감정" },
  { id: "fishaudio", label: "Fish Audio", note: "한국어 목소리가 많아요", free: true },
  { id: "openai", label: "OpenAI", note: "또렷한 기본 목소리" },
];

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
  const [provider, setProvider] = useState<Provider>(voice.provider === "none" ? "typecast" : voice.provider);
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [gender, setGender] = useState<"all" | "female" | "male">("all");
  const [customId, setCustomId] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setError(null);
      setCustomId("");
      dialog.showModal();
      // On phones the provider tabs scroll sideways: bring the one in use into view.
      dialog.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    }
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
    const el = new Audio(`/api/voice-sample?provider=${provider}&voiceId=${encodeURIComponent(c.id)}`);
    audio.current = el;
    setProgress(0);
    el.ontimeupdate = () => setProgress(el.duration ? el.currentTime / el.duration : 0);
    el.onended = () => {
      setPlaying(null);
      setProgress(0);
    };
    el.onerror = () => {
      setLoading(null);
      setPlaying(null);
      setError("샘플을 만들지 못했어요. 설정에서 API 키를 확인해 주세요.");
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
  // A filter left on a gender this provider has no voices for falls back to all of them.
  const shown = CHARACTERS[provider].filter((c) => c.gender === gender);
  const list = gender === "all" || shown.length === 0 ? CHARACTERS[provider] : shown;
  const activeGender = gender !== "all" && shown.length > 0 ? gender : "all";
  const currentId = voice.provider === provider ? voice.voiceId || CHARACTERS[provider][0]?.id : null;
  const pick = (voiceId: string) => {
    onPick({ provider, voiceId });
    ref.current?.close();
  };
  const usingCustom = currentId && !CHARACTERS[provider].some((c) => c.id === currentId);

  return (
    <dialog
      ref={ref}
      aria-labelledby="voice-picker-title"
      onClose={() => {
        stop();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-auto w-[min(100%-2rem,980px)] max-w-none overflow-hidden rounded-3xl border border-line bg-surface p-0 text-fg shadow-[0_40px_90px_-30px_rgb(15_23_42/0.5)] backdrop:bg-slate-900/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[88dvh] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div>
            <h2 id="voice-picker-title" className="font-display text-2xl font-extrabold tracking-[-0.02em]">
              나레이션 목소리
            </h2>
            <p className="mt-1 text-sm text-muted">모든 목소리가 같은 문장을 읽어요. 들어 보고 숙소 분위기에 맞는 목소리를 고르세요.</p>
          </div>
          <button
            type="button"
            aria-label="닫기"
            onClick={() => ref.current?.close()}
            className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
          >
            ✕
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            role="tablist"
            aria-label="음성 서비스"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-surface-2 p-2 md:w-56 md:flex-col md:overflow-y-auto md:border-r md:border-b-0 md:p-3"
          >
            {PROVIDERS.map((p) => {
              const ready = ttsReady(settings, p.id);
              const active = provider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    stop();
                    setError(null);
                    setProvider(p.id);
                  }}
                  className={cx(
                    "flex shrink-0 flex-col items-start rounded-xl px-3 py-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-accent",
                    active ? "bg-surface shadow-sm ring-1 ring-line" : "hover:bg-surface/60",
                  )}
                >
                  <span className="flex w-full items-center gap-2 text-sm font-bold">
                    {p.label}
                    {p.free ? <span className="rounded-md bg-success/10 px-1.5 py-0.5 text-[10px] font-bold text-success">무료</span> : null}
                    {voice.provider === p.id ? <span className="ml-auto text-xs text-accent" aria-label="사용 중">●</span> : null}
                  </span>
                  <span className="text-[11px] text-muted">{p.note}</span>
                  <span className={cx("mt-1 text-[11px] font-semibold", ready ? "text-success" : "text-faint")}>
                    {ready ? "키 연결됨" : "키 필요"}
                  </span>
                </button>
              );
            })}
          </nav>

          <section className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
              {(["all", "female", "male"] as const)
                .filter((g) => g === "all" || CHARACTERS[provider].some((c) => c.gender === g))
                .map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={activeGender === g}
                  onClick={() => setGender(g)}
                  className={cx(
                    "rounded-full px-3 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent",
                    activeGender === g ? "bg-fg text-white" : "bg-surface-2 text-muted hover:text-fg",
                  )}
                >
                  {g === "all" ? "전체" : g === "female" ? "여성" : "남성"}
                </button>
              ))}
              <span className="ml-auto text-xs text-faint">처음 들을 때만 몇 초 걸려요</span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {!keyReady ? (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-warning">
                  {PROVIDERS.find((p) => p.id === provider)?.label} 키가 없어서 들어 볼 수 없어요. 설정(톱니바퀴)에서 키를 넣어 주세요.
                </div>
              ) : null}
              {error ? <p className="mb-3 rounded-xl bg-danger/10 px-3 py-2.5 text-sm text-danger">{error}</p> : null}

              <ul className="flex flex-col gap-2">
                {list.map((c) => {
                  const selected = currentId === c.id;
                  const isPlaying = playing === c.id;
                  const bars = waveform(c.id);
                  return (
                    <li
                      key={c.id}
                      className={cx(
                        "flex items-center gap-3 rounded-2xl border px-3 py-3 transition sm:gap-4 sm:px-4",
                        selected ? "border-accent bg-accent/5" : "border-line hover:border-faint",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => void preview(c)}
                        disabled={!keyReady}
                        aria-label={isPlaying ? `${c.name} 멈추기` : `${c.name} 들어 보기`}
                        className={cx(
                          "flex size-11 shrink-0 items-center justify-center rounded-full text-base transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-35",
                          isPlaying ? "bg-accent text-white" : "bg-fg text-white hover:bg-accent",
                        )}
                      >
                        {loading === c.id ? <Spinner className="size-4" /> : isPlaying ? "■" : "▶"}
                      </button>
                      <div className="w-28 shrink-0 sm:w-36">
                        <p className="truncate text-[15px] font-bold">{c.name}</p>
                        <p className="truncate text-xs text-muted">{c.tone}</p>
                      </div>
                      <div className="hidden h-9 min-w-0 flex-1 items-center gap-[3px] sm:flex" aria-hidden>
                        {bars.map((v, i) => (
                          <span
                            key={i}
                            className={cx(
                              "flex-1 rounded-full transition-colors",
                              isPlaying && i / bars.length < progress ? "bg-accent" : selected ? "bg-accent/30" : "bg-surface-3",
                            )}
                            style={{ height: `${Math.round(v * 100)}%` }}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => pick(c.id)}
                        disabled={selected}
                        className={cx(
                          "ml-auto shrink-0 rounded-lg px-3.5 py-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-accent",
                          selected ? "bg-success/10 text-success" : "border border-line hover:border-accent hover:text-accent",
                        )}
                      >
                        {selected ? "✓ 사용 중" : "이 목소리 쓰기"}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {list.length === 0 ? <p className="py-8 text-center text-sm text-muted">이 조건의 목소리가 없어요. ‘전체’를 눌러 보세요.</p> : null}

              {PASTE_ID[provider] ? (
                <form
                  className="mt-4 flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const id = customId.trim().split("/").pop() ?? "";
                    if (/^[\w-]{1,60}$/.test(id)) pick(id);
                    else setError("목소리 ID는 영문·숫자로 된 60자 이내 값이에요.");
                  }}
                >
                  <label htmlFor="custom-voice-id" className="text-sm font-bold">
                    다른 목소리 쓰기
                    {usingCustom ? <span className="ml-2 text-xs font-semibold text-success">지금 직접 넣은 목소리({currentId})를 쓰고 있어요</span> : null}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="custom-voice-id"
                      value={customId}
                      onChange={(e) => setCustomId(e.target.value)}
                      placeholder={PASTE_ID[provider]}
                      className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                    />
                    <button type="submit" className="shrink-0 rounded-lg bg-fg px-3.5 py-2 text-xs font-bold text-white hover:bg-accent">
                      이 ID 쓰기
                    </button>
                  </div>
                </form>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </dialog>
  );
}
