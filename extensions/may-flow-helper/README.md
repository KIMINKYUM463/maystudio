# 메이 Flow 도우미 (Chrome 확장)

메이 스튜디오 사진 카드의 사진과 영상 프롬프트를 Google Flow(https://flow.google.com)에 넣고,
Flow에서 완성된 영상을 다시 그 사진 카드에 붙여 주는 확장입니다.
(윙즈 앱의 `wings-flow-helper`를 복사해 주소와 문구만 바꿨습니다. 메시지 규격은 같습니다.)

> 패널 버튼 한 번(영상 만들기 시작)으로 사진 올리기 → 대화창 요청 → **크레딧 승인 자동 클릭** → 결과 영상을 메이로 보내기까지 합니다.
> Flow 크레딧이 사람 확인 없이 나갑니다(사진 1장 ≈ 12크레딧). 보안 확인(reCAPTCHA 등)이 나오면 멈추고 사용자에게 맡깁니다.
> 화면 자동 조작이라 Google 이용약관에 걸릴 소지가 있습니다. 알고 쓰세요.

## 설치

1. Chrome 주소창에 `chrome://extensions` 입력
2. 오른쪽 위 **개발자 모드** 켜기
3. **압축해제된 확장 프로그램 로드** → 이 폴더(`extensions/may-flow-helper`) 선택
4. 메이 스튜디오 탭을 새로고침

## 사용법

1. Flow(https://flow.google.com)에 Google 로그인을 한 번 해 둡니다.
2. 메이 스튜디오 → 사진 카드 **선택**으로 여러 장 고르고 **선택한 N장 Google Flow로 영상 만들기**
   → 사진과 프롬프트가 도우미 패널에 순서대로 쌓이고 Flow 탭이 열립니다.
3. Flow에서 **새 프로젝트**를 만듭니다(직접).
4. 패널 **영상 만들기 시작** → 한 장씩 [사진 올리기 → 요청 → 크레딧 승인(자동) → 완성 영상을 그 사진 카드에 붙이기]를 반복합니다.
6. 끝날 때까지 메이 스튜디오 탭과 Flow 탭을 닫지 마세요.

## 막혔을 때

- 사진 한 장이 12분 안에 안 나오면 그 사진만 실패로 표시하고 다음으로 넘어갑니다.
- 옆 패널의 **진단 복사**를 누르면 Flow 화면 구조가 복사됩니다. 개발자에게 붙여 넣어 주면 고칠 수 있습니다.
- 확장 파일을 고친 뒤에는 `npm run pack:flow` 로 `public/may-flow-helper.zip` 을 다시 만듭니다.

## 지원 주소

- 앱: `http://localhost:3000`, `http://localhost:3001`(개발), `https://www.mayaistudio.com`, `https://mayaistudio.com`
- Flow: `https://flow.google.com/*` (예전 주소 labs.google/fx/tools/flow 는 여기로 넘어갑니다)
