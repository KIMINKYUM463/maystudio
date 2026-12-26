"use client";

import { CopyButton } from "@/components/CopyButton";
import { PhoneSendButton } from "./PhoneSendButton";
import { useState } from "react";
import { Button, buttonClass, Card, ProgressBar, SectionTitle, cx } from "@/components/ui";
import { errorMessage, projectFileUrl, shortLinkUrl, TRACKED_LINKS } from "@/lib/client/api";
import { joinNarration, saveBlob, saveFromUrl } from "@/lib/client/save-file";
import { toast } from "@/components/toast";
import { hasDisclosure } from "@/lib/script/copy";
import { buildVideoProps, formatDuration, videoDurationInFrames } from "@/lib/video/props";
import type { Project } from "@/lib/types";
import type { StepProps } from "./useProjectEditor";

const RENDER_LABELS: Record<Project["render"]["status"], string> = {
  idle: "아직 렌더링하지 않았어요",
  queued: "렌더링 준비 중…",
  bundling: "영상 엔진 준비 중… (처음 한 번은 1~2분 걸려요)",
  rendering: "영상 만드는 중…",
  done: "영상 완성!",
  error: "렌더링에 실패했어요",
};

const UPLOAD_TIPS = [
  "썸네일은 함께 받은 썸네일 이미지로 지정하세요. 프로필 화면에서 눌러 보는 비율이 달라져요.",
  "숙소 이름은 캡션·댓글에 쓰지 말고, 키워드 댓글을 단 사람에게 DM으로만 보내세요.",
  "공개 직후 고정 댓글을 달고, 첫 1시간 안에 달린 댓글에 빠르게 답하세요.",
  "조회수가 안 나오면 영상은 그대로 두고 첫 문장(훅)만 바꿔 다시 올리세요. 대시보드의 '훅만 바꿔 다시 만들기'를 쓰면 돼요.",
  "조회수 → 클릭 → 구매 순서로 보세요. 조회수는 높은데 클릭이 적으면 CTA·키워드를, 클릭은 많은데 구매가 없으면 숙소를 바꿔보세요.",
];

export type RenderStarter = { start: () => Promise<void>; starting: boolean; active: boolean };

/** Benchmark posting routine: reel + carousel per stay, any-comment DM, numbered profile links. */
const REVIEW_UPLOAD_TIPS = [
  "링크 페이지 제목에는 숙소 이름 대신 번호와 특징만 쓰세요(예: '001 고래 숙소'). 이름을 알면 클릭 없이 검색해 버려요.",
  "릴스 썸네일은 함께 받은 썸네일 이미지로 지정하세요. 프로필 화면(3:4)에서 문구가 잘리지 않게 만들어졌어요.",
  "사진을 움직이는 영상으로 바꾸면 더 눈에 띄어요. 자막·로고는 그대로 위에 얹혀 나가니, 장면 사진 단계에서 'AI 영상으로 만들기'를 눌러 보세요.",
  "같은 숙소로 캐러셀(4:5 사진 묶음) 게시물도 하나 더 올리세요. 벤치마크 채널은 릴스와 캐러셀을 번갈아 올려요.",
];

function checklist(project: Project) {
  const { assets, scenes, product, style, voice, copy } = project;
  const review = style.template === "review";
  return [
    { ok: scenes.length > 0, label: "대본(장면)이 있어요", required: true },
    { ok: assets.length >= 10, label: `사진 10장 이상, 15~20장 권장 (현재 ${assets.length}장)` },
    {
      ok: assets.some((a) => a.videoFile),
      label: assets.some((a) => a.videoFile)
        ? `AI 영상 ${assets.filter((a) => a.videoFile).length}/${assets.length}컷 준비됐어요`
        : "AI 영상 없이 사진으로 만들어요 (천천히 움직이는 효과가 들어가요)",
    },
    ...(review
      ? [
          { ok: Boolean(style.logoFile), label: "채널 로고를 넣었어요" },
          { ok: Boolean(copy.linkNumber), label: copy.linkNumber ? `프로필링크 ${copy.linkNumber}번` : "프로필링크 번호 (대본 생성 시 자동)" },
        ]
      : []),
    { ok: Boolean(product.affiliateUrl), label: "제휴 링크를 넣었어요" },
    { ok: style.showAdLabel, label: "영상 속 광고 표시가 켜져 있어요" },
    { ok: hasDisclosure(copy.caption), label: "캡션에 대가성(광고) 문구가 있어요" },
    {
      ok: voice.provider === "none" || scenes.every((s) => s.audioFile),
      label: voice.provider === "none" ? "나레이션 없이 자막으로 진행" : "모든 장면 나레이션 생성 완료",
    },
  ];
}

export function ExportStep({ project, renderer, goVoice }: StepProps & { renderer: RenderStarter }) {
  const { render } = project;
  const items = checklist(project);
  const blocked = items.some((i) => i.required && !i.ok);
  // 메이 12/17: 5단계에서 「나레이션 생성」을 안 누르고 오면 소리 없는 영상이 조용히 만들어졌다 → 막지 말고 두 가지 중에 고르게
  const voiceMissing =
    project.voice.provider !== "none" && project.scenes.some((s) => s.narration.trim() && !s.audioFile) && !renderer.active;
  const seconds = formatDuration(videoDurationInFrames(buildVideoProps(project, (f) => f)));
  const version = render.finishedAt;
  const [videoRetry, setVideoRetry] = useState(0);
  const videoUrl = render.status === "done" && render.outputFile ? projectFileUrl(project.id, render.outputFile, version) : null;
  const thumbUrl = render.thumbnailFile ? projectFileUrl(project.id, render.thumbnailFile, version) : null;
  const slideUrls = videoUrl ? render.carouselFiles.map((file) => projectFileUrl(project.id, file, version)) : [];
  const tips = project.style.template === "review" ? REVIEW_UPLOAD_TIPS : UPLOAD_TIPS;
  const fileBase = (project.product.name || project.title).replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40) || "travel_short";
  const save = (url: string, name: string) => void saveFromUrl(url, name).catch((error) => toast.error(errorMessage(error)));
  const voiceUrls = project.scenes.filter((s) => s.audioFile).map((s) => projectFileUrl(project.id, s.audioFile!));
  const [savingVoice, setSavingVoice] = useState(false);
  async function saveVoice() {
    setSavingVoice(true);
    try {
      await saveBlob(await joinNarration(voiceUrls), `${fileBase}_나레이션.wav`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingVoice(false);
    }
  }
  const link = project.product.affiliateUrl ? shortLinkUrl(project.id) : "";

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle title="렌더링 전 점검" description={`예상 길이 ${seconds} · 1080×1920 · 30fps MP4`} />
        <ul className="grid gap-2 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.label} className="flex items-center gap-2 text-sm">
              <span
                className={cx(
                  "flex size-5 items-center justify-center rounded-full text-[11px] font-bold",
                  item.ok ? "bg-success text-white" : item.required ? "bg-danger text-white" : "bg-surface-3 text-muted",
                )}
              >
                {item.ok ? "✓" : "!"}
              </span>
              <span className={item.ok ? "text-fg" : "text-muted"}>{item.label}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <SectionTitle
          title="MP4 만들기"
          description={RENDER_LABELS[render.status]}
          action={
            voiceMissing ? null : (
              <Button
                variant="primary"
                size="lg"
                onClick={() => void renderer.start()}
                loading={renderer.starting || renderer.active}
                disabled={blocked}
              >
                {renderer.active ? `${Math.round(render.progress * 100)}%` : render.status === "done" ? "다시 렌더링" : "영상 만들기"}
              </Button>
            )
          }
        />
        {voiceMissing ? (
          <div className="mb-3 rounded-xl border border-warning/40 bg-warning/10 p-3">
            <p className="text-sm font-bold">아직 나레이션(음성)이 없어요</p>
            <p className="mt-1 text-xs text-muted">이대로 만들면 소리 없이 자막만 들어간 영상이 돼요. 어떻게 할까요?</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {goVoice ? (
                <Button variant="primary" onClick={goVoice}>
                  나레이션 만들러 가기
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => void renderer.start()} loading={renderer.starting} disabled={blocked}>
                {render.status === "done" ? "음성 없이 다시 만들기" : "음성 없이 만들기"}
              </Button>
            </div>
          </div>
        ) : null}
        {renderer.active ? <ProgressBar value={render.progress} /> : null}
        {render.status === "error" && render.error ? (
          <pre className="mt-2 max-h-40 overflow-auto rounded-xl bg-danger/10 p-3 text-xs whitespace-pre-wrap text-danger">
            {render.error}
          </pre>
        ) : null}

        {videoUrl ? (
          <div className="mt-4 grid gap-5 sm:grid-cols-[220px_1fr]">
            <video
              key={`${videoUrl}-${videoRetry}`}
              src={videoRetry ? `${videoUrl}${videoUrl.includes("?") ? "&" : "?"}retry=${videoRetry}` : videoUrl}
              poster={thumbUrl ?? undefined}
              // 메이 12/16 「여기만 까맣게 보이네」: 웹사이트판은 영상 파일을 브라우저 안에서 폴더로부터 읽어 오는데, 그 연결이
              // 잠깐 끊기면 재생기가 까맣게 멈춘다 → 못 읽으면 1초 뒤 두 번까지 다시 불러온다
              onError={() => {
                if (videoRetry < 2) setTimeout(() => setVideoRetry((n) => n + 1), 1000);
              }}
              controls
              playsInline
              className="aspect-[9/16] w-full rounded-xl bg-black"
            />
            <div className="flex flex-col gap-3">
              {/* 메이 12/13: 링크로 받으면 웹판에서 안 받아지는 사람이 있어서, 화면이 파일을 직접 꺼내 저장한다 (휴대폰은 공유 창) */}
              <button type="button" onClick={() => save(videoUrl, `${fileBase}.mp4`)} className={buttonClass({ variant: "primary" })}>
                영상 다운로드 (MP4)
              </button>
              <PhoneSendButton videoUrl={videoUrl} thumbUrl={thumbUrl} caption={project.copy.caption} pinned={project.copy.pinnedComment} fileBase={fileBase} />
              {thumbUrl ? (
                <button type="button" onClick={() => save(thumbUrl, `${fileBase}_cover.jpg`)} className={buttonClass()}>
                  썸네일 이미지 다운로드
                </button>
              ) : null}
              {voiceUrls.length ? (
                <button type="button" onClick={() => void saveVoice()} disabled={savingVoice} className={buttonClass()}>
                  {savingVoice ? "나레이션 모으는 중…" : "나레이션 다운로드 (WAV)"}
                </button>
              ) : null}
              {render.finishedAt ? (
                <p className="text-xs text-faint">완성: {new Date(render.finishedAt).toLocaleString("ko-KR")}</p>
              ) : null}
              <p className="text-xs text-faint">
                휴대폰으로 옮겨 인스타그램 앱에서 릴스로 올리세요. 미리보기와 다르게 보이면 다시 렌더링하세요.
              </p>
            </div>
          </div>
        ) : null}
      </Card>

      {slideUrls.length ? (
        <Card>
          <SectionTitle
            title={`캐러셀 ${slideUrls.length}장 (4:5)`}
            description="인스타그램에서 여러 장 게시물로 순서대로 올리세요. 1장이 표지예요."
          />
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {slideUrls.map((url, i) => (
              <li key={url}>
                <button type="button" className="block w-full" onClick={() => save(url, `${fileBase}_${String(i + 1).padStart(2, "0")}.jpg`)} title={`${i + 1}장 다운로드`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- rendered output served by our own API */}
                  <img src={url} alt={`캐러셀 ${i + 1}장`} className="aspect-[4/5] w-full rounded-lg bg-black object-cover" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-faint">사진을 누르면 한 장씩 받아져요.</p>
        </Card>
      ) : null}

      {TRACKED_LINKS ? (
      <Card>
        <SectionTitle
          title="클릭 추적 링크"
          description="DM·프로필 링크에 이 주소를 쓰면 대시보드에서 클릭 수를 볼 수 있어요. (배포 후 공개 주소에서 동작)"
        />
        {link ? (
          <div className="flex items-center gap-2">
            <code className="flex-1 truncate rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm">{link}</code>
            <CopyButton text={link} />
          </div>
        ) : (
          <p className="text-sm text-faint">업로드 문구 탭에서 수익링크를 넣으면 만들어져요.</p>
        )}
      </Card>
      ) : null}

      {/* 메이 12/26: 머닝 블록은 사이트에서 바로 못 만든다 → 쿠팡 링크 복사 + 머닝 페이지 목록 열기 (PC에서 등록) */}
      <Card>
        <SectionTitle title="머닝에 링크 등록" description="쿠팡 링크를 복사하고 머닝에서 내 페이지에 블록을 만들어 붙여 넣으세요." />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {project.product.affiliateUrl ? (
            <code className="flex-1 truncate rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm">{project.product.affiliateUrl}</code>
          ) : (
            <p className="flex-1 text-sm text-faint">업로드 문구 탭에서 쿠팡 링크를 넣으면 여기서 복사할 수 있어요.</p>
          )}
          <CopyButton text={project.product.affiliateUrl} label="쿠팡 링크 복사" />
          <a className={buttonClass({ variant: "primary", size: "sm" })} href="https://moneying.biz/my/multilink" target="_blank" rel="noreferrer">
            머닝 등록하러 가기
          </a>
        </div>
      </Card>

      <Card>
        <SectionTitle title="업로드 체크리스트" />
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted">
          {tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
