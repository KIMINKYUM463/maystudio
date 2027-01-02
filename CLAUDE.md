# MayAIStudio (maystudio)

숙소·여행상품 링크와 사진으로 인스타 릴스용 세로 숏폼(MP4)과 캡션 문구를 만드는 로컬 웹앱.

## 먼저 읽기
- `AGENTS.md`: 이 Next.js(16)는 기존 지식과 다르다. 코드 쓰기 전 `node_modules/next/dist/docs/` 확인.
- 인수인계 문서: `HANDOVER.md`(시작점) → `USER_REQUIREMENTS.md`, `PROJECT_STATUS.md`, `TODO.md`, `DEVELOPMENT_HISTORY.md`.

## 스택
Next 16(Turbopack) + React 19, Tailwind v4, Remotion 4(영상 합성), zod, vitest. 패키지 매니저 npm.

## 구조
`src/app`(페이지·API), `src/components/{editor,dashboard,settings}`, `src/lib/types.ts`(zod 스키마), `src/lib/script`(대본·카피), `src/lib/server`(저장·LLM·TTS·Replicate), `src/remotion`(영상), `public/fonts`, `scripts/`, `tests/`.

## 명령
`npm run dev`(개발) · `npm run typecheck` · `npm test` · `npm run lint` · `npm run build` · `npm run start -- -p 3000`

## 규칙
- 사용자 화면 문구·답변은 한국어, 쉬운 말.
- 데이터는 `data/`(실서버)·`data-dev/`(개발)에만, git 제외. API 키는 앱 설정 화면 → `data/settings.json`. 코드·문서에 키 금지.
- 개발은 `start-dev.bat`(포트 3001, `data-dev`). 포트 3000 과 실제 `data/` 는 건드리지 않는다.
- `types.ts` 변경 후 dev 서버 재시작. 쉘은 Windows(.bat/.ps1 은 UTF-8, .bat 은 CRLF).
- 외부 AI 호출은 요금이 든다. 필요한 경우만.
- 제휴 콘텐츠의 [광고]·대가성 문구를 지우지 않는다.

<!-- handover-auto-update -->
## 인수인계 자동 업데이트
작업을 시작할 때 `HANDOVER.md` 를 읽고, 작업을 마치기 전에 해당하는 것을 고친다. 계정이나 컴퓨터가 바뀌어도 이어갈 수 있어야 한다.
- 개발을 마치면: `PROJECT_STATUS.md`(기능 상태·마지막 작업·정확한 재개 지점), `HANDOVER.md`(Git 브랜치·변경 상태·다음 할 일)
- 새 기능·중요한 기술 결정: `DEVELOPMENT_HISTORY.md` 에 날짜와 이유
- 오류를 만나고 풀면: 증상·원인·해결·실패한 방법을 `DEVELOPMENT_HISTORY.md`, 아직 못 풀었으면 `PROJECT_STATUS.md`
- 사용자 요구가 바뀌면: 바로 `USER_REQUIREMENTS.md`
- 남은 일: `TODO.md` 의 완료·미완료 갱신
- 문서를 믿기 전에 `git status`·`git log`·실제 파일과 맞는지 확인하고, 다르면 코드에 맞춰 문서를 고친다
- 비밀값·개인정보는 문서에 쓰지 않는다. 공개 저장소에서는 위 5개 문서를 커밋하지 않는다
