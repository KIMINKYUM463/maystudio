"use client";

import { imageToJpeg } from "@/lib/client/image-to-jpeg";
import { useEffect, useState } from "react";
import { toast } from "@/components/toast";
import { Badge, Button, Card, Field, inputClass, SectionTitle, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import type { MaskedSettings, SecretKey } from "@/lib/settings-view";
import { DEFAULT_REPLICATE_MODEL, REPLICATE_I2V_MODELS } from "@/lib/replicate-models";
import { LLM_PROVIDERS, SECRET_SETTING_KEYS, type Settings } from "@/lib/types";
import { announceSettingsSaved } from "./SettingsDialog";
import { FolderCard } from "./FolderCard";

type PlainSettings = Omit<Settings, SecretKey>;
type PlainKey = keyof PlainSettings;

const PROVIDER_LABELS: Record<Settings["llmProvider"], string> = {
  none: "사용 안 함 (템플릿 대본)",
  openai: "OpenAI (GPT)",
  anthropic: "Anthropic (Claude)",
  gemini: "Google (Gemini)",
};

const MODEL_FIELD: Record<Exclude<Settings["llmProvider"], "none">, "openaiModel" | "anthropicModel" | "geminiModel"> = {
  openai: "openaiModel",
  anthropic: "anthropicModel",
  gemini: "geminiModel",
};

const SECRETS: Array<{ key: SecretKey; label: string; hint: string; href: string }> = [
  { key: "openaiKey", label: "OpenAI API 키", hint: "AI 대본(GPT)과 OpenAI 음성에 함께 쓰여요.", href: "https://platform.openai.com/api-keys" },
  { key: "anthropicKey", label: "Anthropic API 키", hint: "Claude로 대본을 쓸 때 필요해요.", href: "https://console.anthropic.com/settings/keys" },
  { key: "geminiKey", label: "Gemini API 키", hint: "Gemini로 대본을 쓸 때 필요해요.", href: "https://aistudio.google.com/apikey" },
  { key: "typecastKey", label: "Typecast API 키", hint: "한국어 나레이션 목소리. 키가 있으면 새 숏폼에 자동으로 켜져요.", href: "https://typecast.ai/developers" },
  {
    key: "fishaudioKey",
    label: "Fish Audio API 키",
    hint: "무료 모델(s3-pro-free)로 읽어요. 목소리는 Fish Audio 사이트에서 고른 목소리의 ID를 붙여 넣어요.",
    href: "https://fish.audio/app/api-keys",
  },
  { key: "elevenlabsKey", label: "ElevenLabs API 키", hint: "자연스러운 한국어 음성이 필요할 때.", href: "https://elevenlabs.io/app/settings/api-keys" },
  {
    key: "replicateKey",
    label: "AI 영상 키 (Replicate)",
    hint: "숙소 사진을 영상으로 바꿀 때 써요. Google Flow 대신 프로그램 안에서 바로 만들어요.",
    href: "https://replicate.com/account/api-tokens",
  },
  {
    key: "coupangAccessKey",
    label: "쿠팡 파트너스 Access Key",
    hint: "넣으면 숙소 쿠팡 주소를 내 수익링크로 바꿔 줘요. 파트너스 최종 승인 뒤 \"추가 기능 › 파트너스 API\"에서 받아요.",
    href: "https://partners.coupang.com/",
  },
  {
    key: "coupangSecretKey",
    label: "쿠팡 파트너스 Secret Key",
    hint: "Access Key와 같은 화면에 있어요. 둘 다 넣어야 해요.",
    href: "https://partners.coupang.com/",
  },
  {
    key: "tikhubKey",
    label: "TikHub API 키 (쇼핑숏폼)",
    hint: "쇼핑숏폼에서 레퍼 영상을 받고, 같은 상품 영상을 틱톡·더우인·샤오홍슈·유튜브에서 찾을 때 써요. 찾기·받기마다 요금이 조금 나가요.",
    href: "https://user.tikhub.io/",
  },
  {
    key: "vmakeKey",
    label: "Vmake API Key (쇼핑숏폼 글자 지우기)",
    hint: "중국어 자막·워터마크를 깨끗하게 지울 때만 써요(유료). 없으면 무료 모자이크로 가려요.",
    href: "https://vmake.ai/",
  },
  {
    key: "vmakeSecret",
    label: "Vmake Secret Key",
    hint: "Vmake API Key와 같은 화면에 있어요. 둘 다 넣어야 해요.",
    href: "https://vmake.ai/",
  },
];

const META_SECRETS: typeof SECRETS = [
  {
    key: "metaToken",
    label: "메타 연결 키 (사용자 액세스 토큰)",
    hint: "그래프 API 탐색기에서 instagram_basic, pages_show_list, business_management 권한으로 발급해요.",
    href: "https://developers.facebook.com/tools/explorer/",
  },
  {
    key: "metaAppSecret",
    label: "메타 앱 시크릿 (선택)",
    hint: "앱 ID와 함께 넣으면 연결 키를 30일마다 자동으로 새로 받아 만료되지 않아요.",
    href: "https://developers.facebook.com/apps/",
  },
];

const INTERVALS = [1, 2, 3, 6, 12, 24];
const SHOW_REEL_COLLECT = false;

type ReelStatus = { reels: number; runs: number; lastRun: number | null; lastError: string | null; failed: { account: string; error: string }[] };

const SECRET_KEYS = new Set<string>(SECRET_SETTING_KEYS);

function plainPart(settings: MaskedSettings): PlainSettings {
  const entries = Object.entries(settings).filter(([key]) => key !== "configured" && !SECRET_KEYS.has(key));
  return Object.fromEntries(entries) as PlainSettings;
}

function withoutProjectDefaults(form: PlainSettings | null): Partial<PlainSettings> {
  const rest: Partial<PlainSettings> = { ...form };
  delete rest.projectDefaults;
  return rest;
}

export function SettingsForm() {
  const [saved, setSaved] = useState<MaskedSettings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<PlainSettings | null>(null);
  const [secrets, setSecrets] = useState<Partial<Record<SecretKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [reelStatus, setReelStatus] = useState<ReelStatus | null>(null);
  const [reelBusy, setReelBusy] = useState<"connect" | "collect" | null>(null);

  const [familyBusy, setFamilyBusy] = useState(false);
  const [familyNote, setFamilyNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function familyPhoto(file: File | null) {
    setFamilyBusy(true);
    setFamilyNote(null);
    try {
      let res: Response;
      if (file) {
        // 메이 12/12 수강생 「입력 거의 다 하고 가족사진 넣었는데 다 없어졌어요」: 사진 올리기 전에 입력한 설정부터 저장.
        await persist();
        const body = new FormData();
        body.set("file", await imageToJpeg(file));
        res = await fetch("/api/settings/family", { method: "POST", body });
      } else {
        res = await fetch("/api/settings/family", { method: "DELETE" });
      }
      const data = (await res.json()) as { settings?: MaskedSettings; error?: string };
      if (!res.ok || !data.settings) throw new Error(data.error || "사진을 저장하지 못했어요.");
      setSaved(data.settings);
      setForm((f) => (f ? { ...f, familyPhotoFile: data.settings!.familyPhotoFile } : f));
      const done = file ? "사진을 저장했어요. 숙소마다 계속 이 사진을 써요." : "사진을 지웠어요.";
      setFamilyNote({ ok: true, text: done });
      toast.success(done);
    } catch (error) {
      setFamilyNote({ ok: false, text: errorMessage(error) });
      toast.error(errorMessage(error));
    } finally {
      setFamilyBusy(false);
    }
  }

  function adopt(settings: MaskedSettings) {
    setSaved(settings);
    setForm(plainPart(settings));
    setSecrets({});
  }

  useEffect(() => {
    api<{ settings: MaskedSettings }>("/api/settings")
      .then(({ settings }) => adopt(settings))
      .catch((error) => setLoadError(errorMessage(error)));
    if (SHOW_REEL_COLLECT)
      api<ReelStatus>("/api/reels/collect")
        .then(setReelStatus)
      .catch(() => {});
  }, []);

  if (loadError && (!form || !saved)) {
    return <p className="px-2 py-16 text-center text-sm font-semibold text-danger">{loadError}</p>;
  }
  if (!form || !saved) {
    return (
      <div className="flex justify-center py-24 text-muted">
        <Spinner className="size-6" />
      </div>
    );
  }

  const set = <K extends PlainKey>(key: K, value: PlainSettings[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));
  const text = (key: PlainKey) => ({
    value: String(form[key]),
    onChange: (e: { target: { value: string } }) => set(key, e.target.value as never),
  });

  async function persist() {
    const { settings } = await api<{ settings: MaskedSettings }>("/api/settings", {
      method: "PUT",
      // projectDefaults is owned by 「내 설정으로 고정」: resending the copy loaded with this form would put back an
      // older (or empty) default saved in the editor meanwhile.
      json: { ...withoutProjectDefaults(form), ...secrets },
    });
    adopt(settings);
    announceSettingsSaved(settings);
    return settings;
  }

  async function save() {
    setSaving(true);
    try {
      await persist();
      toast.success("설정을 저장했어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  /** Saves first so the typed key is the one checked, then finds the Instagram account behind it. */
  async function connectMeta() {
    setReelBusy("connect");
    try {
      await persist();
      const ig = await api<{ id: string; username: string }>("/api/reels/connect", { method: "POST" });
      set("igUserId", ig.id);
      toast.success(`인스타그램 ${ig.username ? "@" + ig.username : "계정"}과 연결됐어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setReelBusy(null);
    }
  }

  async function collectNow() {
    setReelBusy("collect");
    try {
      await persist();
      const next = await api<ReelStatus>("/api/reels/collect", { method: "POST" });
      setReelStatus(next);
      if (next.lastError) toast.error(next.lastError);
      else toast.success(`릴스 ${next.reels}개를 모았어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setReelBusy(null);
    }
  }

  const secretField = (s: (typeof SECRETS)[number]) => {
    const edited = secrets[s.key];
    return (
      <Field
        key={s.key}
        label={s.label}
        htmlFor={s.key}
        hint={
          <>
            {s.hint}{" "}
            <a href={s.href} target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
              키 발급
            </a>
          </>
        }
      >
        <div className="flex items-center gap-2">
          <input
            id={s.key}
            type="password"
            autoComplete="off"
            className={inputClass}
            placeholder={saved.configured[s.key] ? saved[s.key] : "입력하지 않음"}
            value={edited ?? ""}
            onChange={(e) => setSecrets((prev) => ({ ...prev, [s.key]: e.target.value }))}
          />
          {edited === "" && saved.configured[s.key] ? (
            <Badge tone="danger">저장 시 삭제</Badge>
          ) : saved.configured[s.key] ? (
            <>
              <Badge tone="success">등록됨</Badge>
              <Button size="sm" variant="ghost" onClick={() => setSecrets((prev) => ({ ...prev, [s.key]: "" }))}>
                삭제
              </Button>
            </>
          ) : null}
        </div>
      </Field>
    );
  };

  const provider = form.llmProvider;

  return (
    <div className="flex flex-col gap-5">
      <FolderCard />
      <Card>
        <SectionTitle title="AI 대본" description="키가 없으면 내장 훅 라이브러리로 대본을 만들어요. AI를 쓰면 상품마다 더 자연스러운 문장이 나와요." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="AI 제공자" htmlFor="llmProvider">
            <select
              id="llmProvider"
              className={inputClass}
              value={provider}
              onChange={(e) => set("llmProvider", e.target.value as Settings["llmProvider"])}
            >
              {LLM_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABELS[p]}
                </option>
              ))}
            </select>
          </Field>
          {provider !== "none" ? (
            <Field label="모델 이름" hint="제공사 콘솔에 표시된 모델 ID를 그대로 입력하세요." htmlFor="model">
              <input id="model" className={inputClass} {...text(MODEL_FIELD[provider])} />
            </Field>
          ) : null}
        </div>
      </Card>

      <Card>
        <SectionTitle title="API 키" description="이 컴퓨터의 data/settings.json에만 저장되고, 화면에는 일부만 보여요." />
        <div className="flex flex-col gap-4">
          {SECRETS.map(secretField)}
        </div>
      </Card>

      <Card>
        <SectionTitle
          title="사진을 AI 영상으로"
          description="숙소 사진을 몇 초짜리 움직이는 영상으로 바꿔요. 자막·로고는 자동으로 위에 얹혀요. 만든 만큼 Replicate 요금이 나가요(제미나이 키 모델은 제미나이 요금)."
        />
        <Field label="모델" hint={REPLICATE_I2V_MODELS.find((m) => m.id === form.replicateModel)?.hint} htmlFor="replicateModel">
          <select
            id="replicateModel"
            className={inputClass}
            value={REPLICATE_I2V_MODELS.some((m) => m.id === form.replicateModel) ? form.replicateModel : DEFAULT_REPLICATE_MODEL}
            onChange={(e) => set("replicateModel", e.target.value)}
          >
            {REPLICATE_I2V_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
      </Card>

      {/* 릴스 자동 수집은 우선 숨김 (메이 2026-12-10). 오늘 터진 릴스는 숙소지도 자료로 채워져요. 다시 켜려면 SHOW_REEL_COLLECT = true. */}
      {SHOW_REEL_COLLECT ? (
      <Card>
        <SectionTitle
          title="릴스 자동 수집 (메타 공식 연결)"
          description="지켜볼 여행 릴스 계정의 조회수·댓글을 정해진 시간마다 모아서 숙소 지도의 '오늘 터진 릴스'를 새로 채워요. 앱이 켜져 있는 동안 돌아가요."
        />
        <div className="flex flex-col gap-4">
          {META_SECRETS.map(secretField)}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="메타 앱 ID (선택)" htmlFor="metaAppId">
              <input id="metaAppId" className={inputClass} inputMode="numeric" {...text("metaAppId")} />
            </Field>
            <Field label="연결된 인스타 계정" htmlFor="igUserId" hint="키를 넣고 '연결 확인'을 누르면 자동으로 채워져요.">
              <div className="flex items-center gap-2">
                <input id="igUserId" className={inputClass} readOnly value={form.igUserId} placeholder="아직 연결 안 됨" />
                <Button size="sm" onClick={connectMeta} loading={reelBusy === "connect"} disabled={Boolean(reelBusy)}>
                  연결 확인
                </Button>
              </div>
            </Field>
          </div>
          <Field
            label="지켜볼 인스타 계정"
            htmlFor="reelAccounts"
            hint="한 줄에 하나씩, @아이디나 프로필 주소로 넣어요. 비즈니스·크리에이터 계정만 읽을 수 있어요."
          >
            <textarea
              id="reelAccounts"
              rows={5}
              className={`${inputClass} h-auto py-2 font-mono text-[13px]`}
              placeholder={"@travel_account1\n@travel_account2"}
              {...text("reelAccounts")}
            />
          </Field>
          <div className="flex flex-wrap items-end gap-4">
            <Field label="수집 간격" htmlFor="reelIntervalHours">
              <select
                id="reelIntervalHours"
                className={inputClass}
                value={form.reelIntervalHours}
                onChange={(e) => set("reelIntervalHours", Number(e.target.value))}
              >
                {INTERVALS.map((h) => (
                  <option key={h} value={h}>
                    {h}시간마다
                  </option>
                ))}
              </select>
            </Field>
            <Button onClick={collectNow} loading={reelBusy === "collect"} disabled={Boolean(reelBusy)}>
              지금 수집
            </Button>
          </div>
          {reelStatus ? (
            <p className="text-xs text-muted" role="status">
              {reelStatus.lastRun
                ? `마지막 수집 ${new Date(reelStatus.lastRun).toLocaleString("ko-KR")} · 릴스 ${reelStatus.reels}개 · 누적 ${reelStatus.runs}회`
                : "아직 수집한 적 없어요."}
              {reelStatus.failed.length
                ? ` · 실패 ${reelStatus.failed.length}개 계정 (${reelStatus.failed.slice(0, 3).map((f) => "@" + f.account).join(", ")})`
                : ""}
              {reelStatus.lastError ? <span className="mt-1 block text-danger">{reelStatus.lastError}</span> : null}
            </p>
          ) : null}
        </div>
      </Card>
      ) : null}

      <Card>
        <SectionTitle
          title="등장인물"
          description="한 번 올려 두면 모든 숙소에서 계속 써요. 사진 카드의 「사람」을 「등장인물」로 두면 이 사람들이 그 장면에 들어가요(카메라 보고 웃어도 돼요)."
        />
        <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
          <div className="flex flex-col gap-2">
            {form.familyPhotoFile ? (
              // eslint-disable-next-line @next/next/no-img-element -- our own settings API
              <img
                src={`/api/settings/family?v=${encodeURIComponent(form.familyPhotoFile)}`}
                alt="등장인물 기준 사진"
                className="aspect-square w-full rounded-xl border border-line object-cover"
              />
            ) : (
              <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-dashed border-line text-xs text-muted">
                등장인물 사진 없음
              </div>
            )}
            <label className="cursor-pointer rounded-lg border border-line bg-surface px-3 py-1.5 text-center text-xs font-semibold hover:border-faint">
              {familyBusy ? "저장 중…" : form.familyPhotoFile ? "사진 바꾸기" : "사진 올리기"}
              <input
                type="file"
                accept="image/*,.heic,.heif"
                className="hidden"
                disabled={familyBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void familyPhoto(f);
                }}
              />
            </label>
            {familyNote ? (
              <p role="status" className={familyNote.ok ? "text-xs text-success" : "text-xs font-semibold text-danger"}>
                {familyNote.text}
              </p>
            ) : null}
            {form.familyPhotoFile ? (
              <button type="button" onClick={() => void familyPhoto(null)} disabled={familyBusy} className="text-xs text-muted hover:text-fg hover:underline">
                사진 지우기
              </button>
            ) : null}
          </div>
          <div className="flex flex-col gap-4">
            <Field label="누가 나오나요" hint="사진 속 사람을 짧게. 예: 부부와 7살 딸(빨간 곱창밴드) / 20대 커플 / 친구 세 명" htmlFor="familyMembers">
              <input id="familyMembers" className={inputClass} maxLength={120} placeholder="부부와 7살 딸 / 20대 커플 / 친구 세 명" {...text("familyMembers")} />
            </Field>
            <Field label="소매 (손이 나올 때)" hint="비워 두면 계절에 맞춰 자동(겨울 두꺼운 니트·여름 린넨 반팔 등). 적으면 계절과 상관없이 이 옷으로 나와요" htmlFor="momSleeves">
              <input id="momSleeves" className={inputClass} maxLength={80} placeholder="비우면 계절에 맞게 자동" {...text("momSleeves")} />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4" checked={Boolean(form.familyFaceHidden)} onChange={(e) => set("familyFaceHidden", e.target.checked)} />
              <span>
                <span className="font-semibold">얼굴 안 나오게 (뒷모습)</span>
                <span className="block text-xs text-muted">켜면 사람이 나오는 컷은 뒷모습·어깨 너머·멀리서만 나와요. 얼굴을 안 보이는 채널(여자 혼자 등)에 쓰세요.</span>
              </span>
            </label>
            <p className="text-xs text-muted">사진은 이미지를 만들 때만 AI에 같이 보내요. 위 글은 아래 「저장하기」를 눌러야 저장돼요.</p>
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle title="채널 기본값" description="새 프로젝트를 만들 때 자동으로 들어가요." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="여행 인스타그램 아이디 (워터마크)" htmlFor="instagramHandle">
            <input id="instagramHandle" className={inputClass} maxLength={30} placeholder="@my_travel" {...text("instagramHandle")} />
          </Field>
          <p className="self-end text-xs text-muted">댓글 키워드는 숙소마다 대본의 핵심 소구점으로 자동으로 정해져요(예: 온천·바다·캠핑). 훅·대본 단계에서 바꿀 수 있어요.</p>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button variant="primary" size="lg" onClick={save} loading={saving}>
          저장하기
        </Button>
      </div>
    </div>
  );
}
