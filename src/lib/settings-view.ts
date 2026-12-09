import { SECRET_SETTING_KEYS, type Settings, type Voice } from "./types";

export const MASK = "••••";

export type SecretKey = (typeof SECRET_SETTING_KEYS)[number];
export type MaskedSettings = Settings & { configured: Record<SecretKey, boolean> };

export function maskSecret(value: string): string {
  if (!value) return "";
  return value.length <= 8 ? MASK : `${value.slice(0, 3)}${MASK}${value.slice(-4)}`;
}

export function maskSettings(settings: Settings): MaskedSettings {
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
  fishaudio: "fishaudioKey",
  typecast: "typecastKey",
  gemini: "geminiKey",
};

/** The chosen AI provider, or, when left on "없음" with a key saved, the first provider that has one. */
export function activeLlmProvider(provider: Settings["llmProvider"], hasKey: (key: SecretKey) => boolean): Settings["llmProvider"] {
  if (provider !== "none") return provider;
  return (["gemini", "openai", "anthropic"] as const).find((p) => hasKey(LLM_KEY[p]!)) ?? "none";
}

export function llmReady(settings: MaskedSettings | null): boolean {
  if (!settings) return false;
  const key = LLM_KEY[activeLlmProvider(settings.llmProvider, (k) => settings.configured[k])];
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

export function replicateReady(settings: MaskedSettings | null): boolean {
  return Boolean(settings?.configured.replicateKey);
}

/** Secrets: undefined or an echoed mask keeps the stored key; "" clears it. */
export function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...current, ...patch };
  for (const key of SECRET_SETTING_KEYS) {
    const value = patch[key];
    next[key] = value === undefined || value.includes(MASK) ? current[key] : value.trim();
  }
  return next;
}
