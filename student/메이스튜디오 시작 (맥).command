#!/bin/bash
# 메이 AI 스튜디오 (수강생용, 맥) - 더블클릭하면 설치부터 실행까지 합니다.
cd "$(dirname "$0")" || exit 1
URL="http://localhost:3000"
# 프로젝트와 API 키는 이 맥의 사용자 폴더에만 저장돼요. 새 버전으로 바꿔도 그대로 남아요.
export MAYSTUDIO_DATA_DIR="$HOME/MayAIStudio-data"
# 터미널에서 설치한 Node 가 보이도록
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if curl -s -o /dev/null --max-time 2 "$URL"; then
  echo "이미 켜져 있어요. 브라우저를 열게요."
  open "$URL"
  exit 0
fi

if ! command -v node >/dev/null 2>&1 || ! node -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)"; then
  echo
  echo "[준비] Node.js(프로그램 실행에 필요)가 없거나 너무 오래됐어요."
  echo "       열리는 페이지에서 'macOS 설치 프로그램(.pkg)'을 받아 설치한 뒤, 이 파일을 다시 더블클릭해 주세요."
  open "https://nodejs.org/ko/download"
  read -r -p "엔터를 누르면 창이 닫혀요. " _
  exit 1
fi

if [ ! -f node_modules/.package-lock.json ]; then
  echo
  echo "[1/2] 처음 한 번만 필요한 파일을 받는 중이에요. 5~10분 걸릴 수 있어요..."
  if ! npm ci --no-audit --no-fund; then
    echo "파일 받기에 실패했어요. 인터넷 연결을 확인하고 다시 더블클릭해 주세요."
    read -r -p "엔터를 누르면 창이 닫혀요. " _
    exit 1
  fi
fi
if [ ! -f .next/BUILD_ID ]; then
  echo
  echo "[2/2] 프로그램을 준비하는 중이에요. 2~5분 걸려요..."
  if ! npm run build; then
    echo "준비에 실패했어요. 이 창의 내용을 캡처해서 강사님께 보내 주세요."
    read -r -p "엔터를 누르면 창이 닫혀요. " _
    exit 1
  fi
fi

# 얼굴 모자이크용(선택): python3 가 있으면 한 번만 설치. 없으면 모자이크만 빠지고 나머지는 그대로 돼요.
mkdir -p "$MAYSTUDIO_DATA_DIR"
if [ ! -f "$MAYSTUDIO_DATA_DIR/.opencv-checked" ]; then
  if command -v python3 >/dev/null 2>&1; then
    python3 -c "import cv2" 2>/dev/null || python3 -m pip install --user --quiet opencv-python-headless numpy >/dev/null 2>&1
  fi
  touch "$MAYSTUDIO_DATA_DIR/.opencv-checked"
fi
export MAYSTUDIO_PYTHON="python3"

echo
echo "메이 AI 스튜디오를 켰어요: $URL"
echo "이 창을 닫으면 프로그램도 꺼져요. 쓰는 동안에는 켜 두세요."
(sleep 8 && open "$URL") &
npm run start -- -p 3000
