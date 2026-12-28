import type { Project, ProjectPatch, Scene } from "./types";

/** Reorders/relabels existing assets; unknown ids are ignored and omitted assets are kept at the end. */
function mergeAssets(current: Project["assets"], patch: NonNullable<ProjectPatch["assets"]>): Project["assets"] {
  const byId = new Map(current.map((a) => [a.id, a]));
  const ordered = patch.flatMap((p) => {
    const asset = byId.get(p.id);
    if (!asset) return [];
    byId.delete(p.id);
    return [{ ...asset, label: p.label ?? asset.label, videoPrompt: p.videoPrompt ?? asset.videoPrompt, imagePromptKo: p.imagePromptKo ?? asset.imagePromptKo, videoPromptKo: p.videoPromptKo ?? asset.videoPromptKo, videoMove: p.videoMove ?? asset.videoMove, final: p.final ?? asset.final, people: p.people ?? asset.people, place: p.place ?? asset.place, clipEndSec: p.clipEndSec ?? asset.clipEndSec, clipStartSec: p.clipStartSec ?? asset.clipStartSec,
      // 메이 12/27: 장면 사진 칸에서 밀어서 정한 자를 위치
      focusX: p.focusX ?? asset.focusX,
      // 검수 표시는 화면이 본 회차가 서버와 같을 때만 받는다: 다시 만들어져 「좋음」으로 돌아간 뒤 예전 화면의 자동 저장이
      // 「영상만 다시」를 되살리지 않게 (메이 12/11)
      ...((p.revision ?? 0) === (asset.revision ?? 0)
        ? { review: p.review ?? asset.review, reviewFixes: p.reviewFixes ?? asset.reviewFixes, reviewNote: p.reviewNote ?? asset.reviewNote }
        : {}),
      // 메이 12/25 「직접 가족을 선택했다면 3개째라도 가족이 나오게」: 카드에서 사람을 직접 바꾸면 AI 장면 계획 표시를 지운다
      // → planScenePeople이 다시는 이 사진을 바꾸지 않고(가족 2장 제한에도 안 걸림), 고른 그대로 이미지·영상에 쓴다
      ...(p.people && p.people !== asset.people ? { sceneFor: undefined, sceneAction: undefined, sceneHand: undefined } : {}) }];
  });
  return [...ordered, ...byId.values()];
}

/**
 * Client-sent audio paths are never trusted: a scene keeps its narration clip
 * only if the stored scene with the same id still has identical narration text.
 */
function mergeScenes(current: Scene[], next: Scene[], assetIds: Set<string>): Scene[] {
  const previous = new Map(current.map((s) => [s.id, s]));
  return next.map((scene) => {
    const prev = previous.get(scene.id);
    const keepAudio = prev?.audioFile && prev.narration === scene.narration;
    return {
      ...scene,
      assetId: scene.assetId && assetIds.has(scene.assetId) ? scene.assetId : null,
      extraAssetIds: scene.extraAssetIds.filter((id) => assetIds.has(id)),
      audioFile: keepAudio ? prev.audioFile : undefined,
      audioDurationSec: keepAudio ? prev.audioDurationSec : undefined,
    };
  });
}

/** 쇼핑숏폼: 서버가 채운 칸(찾은 영상·장면·컷)은 그대로 두고 사용자가 고치는 칸만 받는다. */
function mergeShop(shop: NonNullable<Project["shop"]>, patch: NonNullable<ProjectPatch["shop"]>): NonNullable<Project["shop"]> {
  const { ref, sources, ...rest } = patch;
  const bySource = new Map((sources ?? []).map((s) => [s.id, s]));
  return {
    ...shop,
    ...rest,
    ref: ref?.info ? { ...shop.ref, info: { ...shop.ref.info, ...ref.info } } : shop.ref,
    sources: sources
      ? shop.sources.map((s) => {
          const p = bySource.get(s.id);
          if (!p) return s;
          const off = p.off ? new Set(p.off) : null;
          return {
            ...s,
            picked: p.picked ?? s.picked,
            scenes: off ? s.scenes.map((c) => ({ ...c, off: off.has(c.id) || undefined })) : s.scenes,
          };
        })
      : shop.sources,
  };
}

export function applyProjectPatch(project: Project, patch: ProjectPatch): Project {
  const merged = patch.assets ? mergeAssets(project.assets, patch.assets) : project.assets;
  // 메이 12/25: 「사람」(자동·사람 넣기·장소만)을 바꾸면 AI가 정해 둔 사람은 지우고 다음 만들기 때 새 기준으로 다시 정한다 (직접 고른 사진은 그대로)
  const modeChanged = patch.style?.peopleMode !== undefined && patch.style.peopleMode !== project.style.peopleMode;
  const assets = modeChanged
    ? merged.map((a) => (a.sceneFor !== undefined ? { ...a, people: undefined, sceneFor: undefined, sceneAction: undefined, sceneHand: undefined, sceneDoor: undefined } : a))
    : merged;
  const assetIds = new Set(assets.map((a) => a.id));
  const scenes = patch.scenes ? mergeScenes(project.scenes, patch.scenes, assetIds) : project.scenes;
  return {
    ...project,
    title: patch.title ?? project.title,
    hookAngle: patch.hookAngle ?? project.hookAngle,
    product: { ...project.product, ...patch.product },
    style: { ...project.style, ...patch.style },
    voice: { ...project.voice, ...patch.voice },
    copy: { ...project.copy, ...patch.copy },
    stats: { ...project.stats, ...patch.stats },
    carousel: { ...project.carousel, ...patch.carousel },
    ...(project.shop && patch.shop ? { shop: mergeShop(project.shop, patch.shop) } : {}),
    assets,
    scenes,
    status: project.status === "draft" && scenes.length > 0 ? "scripted" : project.status,
  };
}
