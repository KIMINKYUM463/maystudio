import {
  carouselSchema,
  MAY_CAROUSEL_LOOK,
  copySchema,
  productSchema,
  projectSchema,
  styleSchema,
  voiceSchema,
  type Project,
  type Settings,
  type TtsProvider,
  GEMINI_VOICES,
  TYPECAST_VOICES,
  FISHAUDIO_VOICES,
} from "./types";

/** Benchmark reels always carry narration: default to the first voice provider that has a key. */
function defaultVoice(defaults: Partial<Settings>) {
  const order: Array<[TtsProvider, string | undefined, string]> = [
    ["typecast", defaults.typecastKey, TYPECAST_VOICES[0].id],
    ["gemini", defaults.geminiKey, GEMINI_VOICES[0].id],
    ["elevenlabs", defaults.elevenlabsKey, ""],
    ["fishaudio", defaults.fishaudioKey, FISHAUDIO_VOICES[0].id],
    ["openai", defaults.openaiKey, "nova"],
  ];
  const found = order.find(([, key]) => Boolean(key));
  return voiceSchema.parse(found ? { provider: found[0], voiceId: found[2] } : {});
}

export function createEmptyProject(
  id: string,
  nowIso: string,
  defaults: Partial<Settings> = {},
): Project {
  return projectSchema.parse({
    id,
    title: "새 여행 숏폼",
    createdAt: nowIso,
    updatedAt: nowIso,
    status: "draft",
    hookAngle: "condition",
    product: productSchema.parse({}),
    assets: [],
    scenes: [],
    // New projects start on the benchmark template (benchmark spoken-subtitle reel).
    // "내 설정을 기본값으로" wins over the built-in starting look and voice.
    style: styleSchema.parse({
      template: "review",
      // 썸네일 「자동」을 뺐으니 새 숏폼은 메이 썸네일로 시작 (메이 12/28)
      coverTemplate: "may",
      watermark: defaults.instagramHandle ?? "",
      ...defaults.projectDefaults?.style,
    }),
    voice: defaults.projectDefaults?.voice
      ? voiceSchema.parse({ ...defaultVoice(defaults), ...defaults.projectDefaults.voice })
      : defaultVoice(defaults),
    // 캐러셀 「설정 저장」 값으로 시작 (메이 12/22)
    carousel: { ...carouselSchema.parse({}), ...(defaults.carouselDefaults ?? MAY_CAROUSEL_LOOK) },
    copy: copySchema.parse({ commentKeyword: "" }),
    render: { status: "idle", progress: 0 },
  });
}
