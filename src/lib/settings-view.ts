import { OMNI_MODEL_ID } from "./replicate-models";
import { SECRET_SETTING_KEYS, type Settings, type Voice } from "./types";

export const MASK = "••••";

export type SecretKey = (typeof SECRET_SETTING_KEYS)[number];
export type MaskedSettings = Settings & { configured: Record<SecretKey, boolean> };

export function maskSecret(value: string): string {
  if (!value) return "";
  return value.length <= 8 ? MASK : `${value.slice(0, 3)}${MASK}${value.slice(-4)}`;
}

/**
 * 대본 AI는 키가 있는 곳으로 저절로 (메이 12/12: 제미나이 키를 넣었는데 설정 첫 화면이 「사용 안 함 (템플릿 대본)」).
 * 고른 곳에 키가 없거나 「사용 안 함」이면 제미나이 → OpenAI → Anthropic 중 키가 있는 첫 곳, 키가 하나도 없으면 제미나이.
 */
export function withAutoProvider(settings: Settings): Settings {
  const has = (p: Settings["llmProvider"]) => {
    const key = LLM_KEY[p];
    return Boolean(key && settings[key]);
  };
  if (has(settings.llmProvider)) return settings;
  // 키가 하나도 없으면 제미나이 (강의에서 제미나이 키만 안내 — 제공자를 손으로 고르는 단계가 없다)
  const pick = (["gemini", "openai", "anthropic"] as const).find(has) ?? "gemini";
  return settings.llmProvider === pick ? settings : { ...settings, llmProvider: pick };
}

export function maskSettings(input: Settings): MaskedSettings {
  const settings = withAutoProvider(input);
  const masked = { ...settings } as MaskedSettings;
  masked.configured = {} as Record<SecretKey, boolean>;
  for (const key of SECRET_SETTING_KEYS) {
    masked.configured[key] = Boolean(settings[key]);
    masked[key] = maskSecret(settings[key]);
  }
  return masked;
}

const LLM_KEY: Record<Settings["llmProvider"], SecretKey | null> = {
  none: null,
  openai: "openaiKey",
  anthropic: "anthropicKey",
  gemini: "geminiKey",
};
const TTS_KEY: Record<Voice["provider"], SecretKey | null> = {
  none: null,
  openai: "openaiKey",
  elevenlabs: "elevenlabsKey",
  typecast: "typecastKey",
  gemini: "geminiKey",
  fishaudio: "fishaudioKey",
};

export function llmReady(settings: MaskedSettings | null): boolean {
  const key = settings && LLM_KEY[settings.llmProvider];
  return Boolean(key && settings.configured[key]);
}

export function ttsReady(settings: MaskedSettings | null, provider: Voice["provider"]): boolean {
  const key = TTS_KEY[provider];
  return Boolean(settings && key && settings.configured[key]);
}

/** Photo classification reads images with Gemini (preferred) or OpenAI. */
export function visionReady(settings: MaskedSettings | null): boolean {
  return Boolean(settings?.configured.geminiKey || settings?.configured.openaiKey);
}

export function coupangReady(settings: MaskedSettings | null): boolean {
  return Boolean(settings?.configured.coupangAccessKey && settings?.configured.coupangSecretKey);
}

export function tikhubReady(settings: MaskedSettings | null): boolean {
  return Boolean(settings?.configured.tikhubKey);
}

export function vmakeReady(settings: MaskedSettings | null): boolean {
  return Boolean(settings?.configured.vmakeKey && settings?.configured.vmakeSecret);
}

export function replicateReady(settings: MaskedSettings | null): boolean {
  // Gemini Omni 1.2 Flash는 Replicate 토큰 없이 Gemini 키로 만든다 (메이 12/25)
  if (settings?.replicateModel === OMNI_MODEL_ID) return Boolean(settings.configured.geminiKey);
  return Boolean(settings?.configured.replicateKey);
}

/** Secrets: undefined or an echoed mask keeps the stored key; "" clears it. */
/** A key pasted twice in a row ("sk_abc…sk_abc…") becomes one; the service rejects the doubled one as invalid (메이 12/10). */
export function undoubled(key: string): string {
  const half = key.length / 2;
  return key.length >= 20 && Number.isInteger(half) && key.slice(0, half) === key.slice(half) ? key.slice(0, half) : key;
}

export function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...current, ...patch };
  for (const key of SECRET_SETTING_KEYS) {
    const value = patch[key];
    next[key] = value === undefined || value.includes(MASK) ? current[key] : undoubled(value.trim());
  }
  return withAutoProvider(next);
}
