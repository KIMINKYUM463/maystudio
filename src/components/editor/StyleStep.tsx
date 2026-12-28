"use client";

import { openSettings } from "@/components/settings/SettingsDialog";
import { joinNarration, saveBlob } from "@/lib/client/save-file";
import { useMemo, useRef, useState } from "react";
import { toast } from "@/components/toast";
import {
  Badge,
  Button,
  Card,
  Field,
  inputClass,
  SectionTitle,
  cx,
} from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { DefaultsCard } from "./DefaultsCard";
import { ttsReady } from "@/lib/settings-view";
import {
  ELEVENLABS_DEFAULT_VOICE,
  ELEVENLABS_VOICES, FISHAUDIO_VOICES,
  GEMINI_VOICES,
  TYPECAST_VOICES,
  OPENAI_VOICES,
  CUT_PACES,
  type BgmTrack,
  type CutPace,
  type Project,
  type Style,
  type Voice,
} from "@/lib/types";
import { SubtitleStyleCard } from "./SubtitleStyleCard";
import { CoverStyleControls } from "./CoverStyleControls";
import { TRACK_GAIN } from "@/remotion/motion";
import type { StepProps } from "./useProjectEditor";
import { buildVideoProps } from "@/lib/video/props";
import { refitReviewShots } from "@/lib/script/review";
import { VoiceAvatar } from "./VoiceAvatar";
import { VoicePickerDialog } from "./VoicePickerDialog";

const TRACKS: { id: BgmTrack; label: string; hint: string }[] = [
  { id: "calm", label: "잔잔한 감성", hint: "피아노 · 따뜻한 패드" },
  { id: "bright", label: "산뜻한 여행", hint: "우쿨렐레 · 경쾌한 리듬" },
  { id: "lofi", label: "로파이 휴식", hint: "느긋한 건반 · 레코드 잡음" },
  { id: "wings1", label: "메이 BGM 1", hint: "메이 제작 자료 · 1분 13초" },
  { id: "wings2", label: "메이 BGM 2", hint: "메이 제작 자료 · 1분 2초" },
  { id: "wings3", label: "메이 BGM 3", hint: "메이 제작 자료 · 1분 8초" },
  { id: "wings4", label: "메이 BGM 4", hint: "메이 제작 자료 · 1분 21초" },
  { id: "wings5", label: "메이 BGM 5", hint: "메이 제작 자료 · 1분 4초" },
  { id: "wings6", label: "메이 BGM 6", hint: "메이 제작 자료 · 58초" },
  { id: "none", label: "음악 없음", hint: "인스타에서 붙일게요" },
];

const PACES: { id: CutPace; label: string }[] = [
  { id: "fast", label: "빠르게" },
  { id: "normal", label: "보통" },
  { id: "slow", label: "느리게" },
];

const PROVIDER_LABELS: Record<Voice["provider"], string> = {
  none: "음성 없음",
  typecast: "Typecast",
  gemini: "Gemini",
  elevenlabs: "ElevenLabs",
  fishaudio: "Fish Audio",
  openai: "OpenAI",
};
/** Every pickable character (Typecast/Gemini/OpenAI), for the current-voice card. */
const VOICE_CHARACTERS: {
  provider: Voice["provider"];
  id: string;
  name: string;
  tone: string;
  gender: "female" | "male";
}[] = [
  ...TYPECAST_VOICES.map((v) => ({
    provider: "typecast" as const,
    id: v.id,
    name: v.name,
    tone: v.tone,
    gender: v.gender,
  })),
  ...GEMINI_VOICES.map((v) => ({
    provider: "gemini" as const,
    id: v.id,
    name: v.name,
    tone: v.tone,
    gender: v.gender,
  })),
  ...OPENAI_VOICES.map((v) => ({
    provider: "openai" as const,
    id: v,
    name: v[0].toUpperCase() + v.slice(1),
    tone: "또렷한 기본 목소리",
    gender: (["nova", "shimmer", "coral", "sage"].includes(v)
      ? "female"
      : "male") as "female" | "male",
  })),
  ...FISHAUDIO_VOICES.map((v) => ({
    provider: "fishaudio" as const,
    id: v.id,
    name: v.name,
    tone: v.tone,
    gender: v.gender as "female" | "male",
  })),
  ...ELEVENLABS_VOICES.map((v) => ({
    provider: "elevenlabs" as const,
    id: v.id,
    name: v.name,
    tone: v.tone,
    gender: v.gender,
  })),
];
const defaultVoiceId = (provider: Voice["provider"]) =>
  provider === "typecast"
    ? TYPECAST_VOICES[0].id
    : provider === "gemini"
      ? GEMINI_VOICES[0].id
      : provider === "openai"
        ? "nova"
        : provider === "fishaudio"
          ? FISHAUDIO_VOICES[0].id
          : ELEVENLABS_DEFAULT_VOICE;
type Busy = "bgm" | "logo" | "voice";


function Segmented<T extends string>({
  options,
  value,
  labels,
  onChange,
}: {
  options: readonly T[];
  value: T;
  labels: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-xl border border-line bg-surface-2 p-1">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          className={cx(
            "rounded-lg px-3 py-1.5 text-sm font-semibold transition",
            value === option
              ? "bg-surface-3 text-fg"
              : "text-muted hover:text-fg",
          )}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  );
}


export function StyleStep({
  project,
  editor,
  settings,
  openEditor,
}: StepProps) {
  const { style, voice, scenes } = project;
  const bgmInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<Busy | null>(null);

  const setStyle = (patch: Partial<Style>) =>
    editor.change("style", (s) => ({ ...s, ...patch }));
  const setVoice = (patch: Partial<Voice>) =>
    editor.change("voice", (v) => ({ ...v, ...patch }));
  const [voiceOpen, setVoiceOpen] = useState(false);
  // 썸네일 모양 미리보기용
  const [phone] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const decorProps = useMemo(
    () => buildVideoProps(project, (file) => projectFileUrl(project.id, file)),
    [project],
  );

  async function action(
    kind: Busy,
    fn: () => Promise<{ project: Project }>,
    success: string,
    then?: () => void,
  ) {
    setBusy(kind);
    try {
      await editor.run(fn);
      toast.success(success);
      then?.();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  function uploadFile(
    kind: "bgm" | "logo",
    input: HTMLInputElement,
    success: string,
  ) {
    const file = input.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    void action(
      kind,
      () =>
        api(`/api/projects/${project.id}/${kind}`, {
          method: "POST",
          body: form,
        }),
      success,
    );
    input.value = "";
  }

  const voiced = scenes.filter((s) => s.audioFile).length;
  const current = VOICE_CHARACTERS.find(
    (c) =>
      c.provider === voice.provider &&
      c.id === (voice.voiceId || defaultVoiceId(voice.provider)),
  );
  const voiceKeyReady = ttsReady(settings, voice.provider);
  // 음악 미리듣기도 볼륨 바와 같은 크기로 (메이 12/28 「배경음악 볼륨 조절이 안 된다」: ▶ 미리듣기가 늘 최대 크기였다).
  // 영상과 같은 계산: 볼륨 × 곡마다 맞춘 크기 × (나레이션 있으면 0.7)
  const musicVolume = (track?: BgmTrack) =>
    Math.min(1, style.bgmVolume * (track && track !== "none" ? TRACK_GAIN[track] : 1) * (scenes.some((s) => s.audioFile) ? 0.7 : 1));

  return (
    <div className="flex flex-col gap-5">
      {/* 「글꼴 선택」(템플릿 고르기) 카드는 뺌 (메이 12/28) — 템플릿은 지금 값 그대로 */}

      {/* 「내 설정으로 고정」은 쇼핑처럼 맨 위 (메이 12/28) */}
      <DefaultsCard project={project} settings={settings} />
      {/* 메이 12/28 「자막이랑 썸네일 설정하는 거는 쇼핑과 똑같이」 */}
      <SubtitleStyleCard
        project={project}
        editor={editor}
        sample="숲속 노천탕"
        watermarkLabel="워터마크 (여행 인스타 아이디)"
        watermarkPlaceholder="@my_travel"
      />
      <Card>
        <SectionTitle title="썸네일 모양" description="디자인·글꼴·색·글자 조절을 골라요. 썸네일에 쓸 화면은 편집기에서 골라요." />
        <CoverStyleControls project={project} editor={editor} videoProps={decorProps} phone={phone} />
      </Card>

      <Card>
        <SectionTitle
          title="채널 로고"
          description="영상·썸네일·캐러셀 왼쪽 위에 들어가요. 한 번 올리면 새로 만드는 숏폼에도 자동으로 들어가요. 배경 없는 PNG, 정사각형(500×500px 이상) 권장 · 가로로 긴 로고는 가로 2.5배까지로 줄여서 들어가요."
          action={
            <div className="flex gap-2">
              {style.logoFile ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() =>
                    void action(
                      "logo",
                      () =>
                        api(`/api/projects/${project.id}/logo`, {
                          method: "DELETE",
                        }),
                      "로고를 뺐어요.",
                    )
                  }
                >
                  빼기
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="primary"
                loading={busy === "logo"}
                onClick={() => logoInput.current?.click()}
              >
                {style.logoFile ? "바꾸기" : "로고 올리기"}
              </Button>
            </div>
          }
        />
        <input
          ref={logoInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => uploadFile("logo", e.target, "로고를 넣었어요.")}
        />
        {style.logoFile ? (
          <div className="flex flex-wrap items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- local project file, not worth next/image config */}
            <img
              src={projectFileUrl(project.id, style.logoFile)}
              alt="채널 로고"
              className="h-16 w-auto rounded-lg bg-[repeating-conic-gradient(#333_0_25%,#222_0_50%)] bg-[length:16px_16px] p-2"
            />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-muted">위치 선택</p>
              <Segmented
                options={["top-left", "gemini"] as const}
                value={style.logoPosition ?? "top-left"}
                labels={{ "top-left": "상단", gemini: "하단" }}
                onChange={(logoPosition) => setStyle({ logoPosition })}
              />
              {style.logoPosition === "gemini" ? (
                <p className="text-xs text-faint">오른쪽 아래에 들어가서 Flow 무료 계정 영상의 ✦ 워터마크를 가려요. 썸네일은 그대로예요.</p>
              ) : null}
              {/* 메이 12/28 「채널로고에 썸네일에는 빼기 버튼」 */}
              <div className="mt-1">
                <Button size="sm" variant={style.logoOffCover ? "primary" : "secondary"} onClick={() => setStyle({ logoOffCover: !style.logoOffCover })}>
                  {style.logoOffCover ? "썸네일에서 로고 뺌 ✓ (누르면 다시 넣기)" : "썸네일에서 로고 빼기"}
                </Button>
              </div>
              {/* 메이 12/17 수강생 「로고가 너무 크게 나와요 · 크기 조정」 */}
              <label className="mt-2 flex items-center gap-3 text-xs font-semibold text-muted">
                <span className="w-24 shrink-0">로고 크기 {Math.round((style.logoScale ?? 1) * 100)}%</span>
                <input
                  type="range"
                  min={30}
                  max={150}
                  step={5}
                  className="w-40"
                  aria-label="로고 크기"
                  value={Math.round((style.logoScale ?? 1) * 100)}
                  onChange={(e) => setStyle({ logoScale: Number(e.target.value) / 100 })}
                />
              </label>
              {style.logoPosition === "gemini" ? (
                <p className="text-xs text-faint">하단은 워터마크를 가려야 해서 60%보다 작게는 줄지 않아요.</p>
              ) : null}
              {/* 메이 12/18 「위아래·좌우 슬라이더」: 고른 자리에서 옮기기 (영상 안 로고만) */}
              <label className="flex items-center gap-3 text-xs font-semibold text-muted">
                <span className="w-24 shrink-0">좌우 위치</span>
                <input
                  type="range"
                  min={-1000}
                  max={1000}
                  step={10}
                  className="w-40"
                  aria-label="로고 좌우 위치"
                  value={style.logoOffsetX ?? 0}
                  onChange={(e) => setStyle({ logoOffsetX: Number(e.target.value) })}
                />
              </label>
              <label className="flex items-center gap-3 text-xs font-semibold text-muted">
                <span className="w-24 shrink-0">위아래 위치</span>
                <input
                  type="range"
                  min={-1800}
                  max={1800}
                  step={10}
                  className="w-40"
                  aria-label="로고 위아래 위치"
                  value={style.logoOffsetY ?? 0}
                  onChange={(e) => setStyle({ logoOffsetY: Number(e.target.value) })}
                />
              </label>
              {style.logoOffsetX || style.logoOffsetY ? (
                <button
                  type="button"
                  className="text-xs text-accent underline"
                  onClick={() => setStyle({ logoOffsetX: 0, logoOffsetY: 0 })}
                >
                  처음 자리로
                </button>
              ) : null}
              {style.logoPosition === "gemini" && (style.logoOffsetX || style.logoOffsetY) ? (
                <p className="text-xs text-faint">옮기면 Flow 워터마크가 다시 보일 수 있어요.</p>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="text-sm text-faint">
            로고 없음 (PNG·JPG·WEBP, 15MB까지)
          </p>
        )}
      </Card>

      <Card>
        <SectionTitle
          title="배경음악"
          description="잔잔한 감성·산뜻한 여행·로파이는 프로그램이 직접 만든 곡, 메이 BGM은 메이 제작 자료 곡이에요. 내 음악을 올리면 그걸 먼저 써요."
          action={
            <div className="flex gap-2">
              {style.bgmFile ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() =>
                    void action(
                      "bgm",
                      () =>
                        api(`/api/projects/${project.id}/bgm`, {
                          method: "DELETE",
                        }),
                      "올린 음악을 뺐어요.",
                    )
                  }
                >
                  올린 음악 빼기
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                loading={busy === "bgm"}
                onClick={() => bgmInput.current?.click()}
              >
                {style.bgmFile ? "음악 바꾸기" : "내 음악 올리기"}
              </Button>
            </div>
          }
        />
        <input
          ref={bgmInput}
          type="file"
          accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a"
          hidden
          onChange={(e) => uploadFile("bgm", e.target, "배경음악을 넣었어요.")}
        />
        {style.bgmFile ? (
          <div className="mb-4 flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent/5 p-3 sm:flex-row sm:items-center">
            <Badge tone="success">올린 음악 사용 중</Badge>
            <audio controls ref={(el) => { if (el) el.volume = musicVolume(); }} src={projectFileUrl(project.id, style.bgmFile)} className="h-10 w-full sm:max-w-xs" />
          </div>
        ) : null}
        <div className={cx("grid gap-2 sm:grid-cols-2 lg:grid-cols-4", style.bgmFile && "opacity-50")} role="radiogroup" aria-label="기본 배경음악">
          {TRACKS.map((t) => {
            const active = style.bgmTrack === t.id;
            return (
              <div
                key={t.id}
                className={cx(
                  "flex flex-col gap-2 rounded-xl border p-3 transition",
                  active ? "border-accent bg-accent/5 ring-2 ring-accent/20" : "border-line hover:border-accent/40",
                )}
              >
                <button type="button" role="radio" aria-checked={active} onClick={() => setStyle({ bgmTrack: t.id })} className="text-left">
                  <p className={cx("text-sm font-bold", active ? "text-accent" : "text-fg")}>{t.label}</p>
                  <p className="text-xs text-muted">{t.hint}</p>
                </button>
                {t.id !== "none" ? <audio controls preload="none" ref={(el) => { if (el) el.volume = musicVolume(t.id); }} src={`/audio/bgm-${t.id}.mp3`} className="h-8 w-full" /> : null}
              </div>
            );
          })}
        </div>
        <Field label={`음악 볼륨 ${Math.round(style.bgmVolume * 100)}%`} className="mt-4">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={style.bgmVolume}
            onChange={(e) => setStyle({ bgmVolume: Number(e.target.value) })}
          />
        </Field>
      </Card>

      <Card>
        <SectionTitle
          title="모션그래픽 · 컷 속도"
          description="움직이는 그래픽과 사진이 바뀌는 속도를 정해요."
        />
        <div className="flex flex-col gap-4">
          {/* 효과음 메뉴는 뺌 (메이 12/28) — 효과음은 꺼진 채로 */}
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 size-4 accent-[var(--color-accent)]" checked={style.motion} onChange={(e) => setStyle({ motion: e.target.checked })} />
            <span>
              <span className="block text-sm font-bold">모션그래픽</span>
              <span className="block text-xs text-muted">시작 플래시, 📍지역 태그, 자막 속 숫자 강조, 진행 바, 마지막 &lsquo;저장 필수&rsquo; 스티커</span>
            </span>
          </label>
          <div>
            <p className="text-sm font-bold">사진 컷 속도</p>
            <p className="text-xs text-muted">사진이 바뀌는 간격이에요. 바꾸면 장면마다 들어가는 사진 수가 바로 다시 정리돼요.</p>
            <div className="mt-2 inline-flex rounded-full bg-surface-2 p-1" role="radiogroup" aria-label="사진 컷 속도">
              {PACES.map((pace) => (
                <button
                  key={pace.id}
                  type="button"
                  role="radio"
                  aria-checked={style.cutPace === pace.id}
                  onClick={() => {
                    setStyle({ cutPace: pace.id });
                    if (style.template === "review" && scenes.length) {
                      editor.change("scenes", (list) => refitReviewShots(list, project.assets, CUT_PACES[pace.id]));
                    }
                  }}
                  className={cx(
                    "rounded-full px-4 py-1.5 text-sm font-bold transition",
                    style.cutPace === pace.id ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg",
                  )}
                >
                  {pace.label} <span className="tabular text-xs font-semibold text-muted">{CUT_PACES[pace.id]}초</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle
          title="AI 나레이션"
          description="장면 길이는 나레이션 길이에 맞춰 자동으로 늘어나요."
          action={
            voiced ? (
              <Badge tone="success">{`${voiced}/${scenes.length} 장면 음성 완료`}</Badge>
            ) : null
          }
        />
        <div className="flex flex-col gap-4">
          {/* Current voice as a character card; the full picker (faces + samples) is a popup. */}
          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface-2 p-4">
            {current ? (
              <VoiceAvatar
                seed={current.id}
                gender={current.gender}
                size={64}
              />
            ) : (
              <span className="flex size-16 items-center justify-center rounded-full bg-surface-3 text-2xl text-faint">
                ∅
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold">
                {voice.provider === "none"
                  ? "나레이션 없음"
                  : (current?.name ?? voice.voiceId)}
              </p>
              <p className="text-xs text-muted">
                {voice.provider === "none"
                  ? "자막만 나와요. 벤치마크 영상은 모두 나레이션이 있어요."
                  : `${PROVIDER_LABELS[voice.provider]} · ${current?.tone ?? "직접 입력한 목소리"}`}
              </p>
            </div>
            <div className="flex gap-2">
              {voice.provider !== "none" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setVoice({ provider: "none", voiceId: "" })}
                >
                  나레이션 끄기
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="primary"
                onClick={() => setVoiceOpen(true)}
              >
                목소리 고르기
              </Button>
            </div>
          </div>
          <VoicePickerDialog
            open={voiceOpen}
            voice={voice}
            settings={settings}
            onClose={() => setVoiceOpen(false)}
            onPick={setVoice}
          />
          {voice.provider !== "none" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {voice.provider === "elevenlabs" || voice.provider === "fishaudio" ? (
                  <Field
                    label={voice.provider === "fishaudio" ? "목소리 ID" : "Voice ID (선택)"}
                    hint={
                      voice.provider === "fishaudio"
                        ? "fish.audio 에서 마음에 드는 목소리를 열고, 주소 끝의 ID(영문·숫자 32자)를 붙여 넣으세요"
                        : "ElevenLabs 보이스 라이브러리에서 복사한 ID (비우면 기본 목소리)"
                    }
                    htmlFor="voiceId"
                  >
                    <input
                      id="voiceId"
                      className={inputClass}
                      maxLength={60}
                      placeholder={voice.provider === "fishaudio" ? FISHAUDIO_VOICES[0].id : ELEVENLABS_DEFAULT_VOICE}
                      value={voice.voiceId}
                      onChange={(e) =>
                        setVoice({ voiceId: e.target.value.trim() })
                      }
                    />
                  </Field>
                ) : null}
                <Field label={`말하기 속도 ${voice.speed.toFixed(2)}x`}>
                  <input
                    type="range"
                    min={0.7}
                    max={1.5}
                    step={0.05}
                    value={voice.speed}
                    onChange={(e) =>
                      setVoice({ speed: Number(e.target.value) })
                    }
                  />
                </Field>
              </div>
              {!voiceKeyReady ? (
                <p className="text-sm text-warning">
                  {PROVIDER_LABELS[voice.provider]} API 키가 없어요.{" "}
                  <button
                    type="button"
                    onClick={openSettings}
                    className="underline underline-offset-2"
                  >
                    설정에서 입력하기
                  </button>
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  loading={busy === "voice"}
                  disabled={
                    !voiceKeyReady || scenes.length === 0 || busy !== null
                  }
                  onClick={() =>
                    void action(
                      "voice",
                      () =>
                        api(`/api/projects/${project.id}/voice`, {
                          method: "POST",
                        }),
                      "나레이션을 만들었어요. 편집기에서 장면별로 확인하세요.",
                      // Script + voice ready → straight into the video-editor step.
                      openEditor,
                    )
                  }
                >
                  {voiced ? "나레이션 다시 만들기" : "나레이션 생성"}
                </Button>
                {/* 메이 12/13: 나레이션 생성 버튼 옆에 늘 보이게 (만들기 전엔 눌러지지 않음) */}
                {scenes.length ? (
                  <Button
                    disabled={busy !== null || !voiced}
                    title={voiced ? "장면별 나레이션을 이어 한 파일로 저장해요" : "나레이션을 먼저 만들어 주세요"}
                    onClick={() =>
                      void (async () => {
                        try {
                          const urls = project.scenes.filter((s) => s.audioFile).map((s) => projectFileUrl(project.id, s.audioFile!));
                          await saveBlob(await joinNarration(urls), `${project.title || "숏폼"}_나레이션.wav`);
                        } catch (error) {
                          toast.error(errorMessage(error));
                        }
                      })()
                    }
                  >
                    ⬇ 나레이션 저장
                  </Button>
                ) : null}
                {voiced ? (
                  <Button
                    variant="danger"
                    disabled={busy !== null}
                    onClick={() =>
                      void action(
                        "voice",
                        () =>
                          api(`/api/projects/${project.id}/voice`, {
                            method: "DELETE",
                          }),
                        "나레이션을 지웠어요.",
                      )
                    }
                  >
                    나레이션 지우기
                  </Button>
                ) : null}
              </div>
              {scenes.length === 0 ? (
                <p className="text-xs text-faint">
                  대본을 먼저 만들어야 나레이션을 생성할 수 있어요.
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-faint">
              자막과 음악만으로 만들어요. 릴스는 무음 시청이 많아 자막만으로도
              충분히 효과적이에요.
            </p>
          )}
        </div>
      </Card>

    </div>
  );
}
