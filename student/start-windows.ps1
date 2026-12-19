# 메이 AI 스튜디오 (수강생용, 윈도우) — '메이스튜디오 시작 (윈도우).bat' 이 부른다. 설치부터 실행까지.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location -LiteralPath $PSScriptRoot
$Host.UI.RawUI.WindowTitle = '메이 AI 스튜디오'

$port = if ($env:MAYSTUDIO_PORT) { $env:MAYSTUDIO_PORT } else { '3000' }
$url = "http://localhost:$port"
# 프로젝트와 API 키는 이 컴퓨터의 사용자 폴더에만 저장돼요. 새 버전으로 바꿔도 그대로 남아요.
if (-not $env:MAYSTUDIO_DATA_DIR) { $env:MAYSTUDIO_DATA_DIR = Join-Path $env:USERPROFILE 'MayAIStudio-data' }

function Stop-WithMessage([string]$message) {
  Write-Host ''
  Write-Host $message -ForegroundColor Yellow
  exit 1
}

try {
  Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 2 | Out-Null
  Write-Host '이미 켜져 있어요. 브라우저를 열게요.'
  Start-Process $url
  exit 0
} catch {}

$nodeOk = $false
if (Get-Command node -ErrorAction SilentlyContinue) {
  $major = [int](node -p "process.versions.node.split('.')[0]")
  $nodeOk = $major -ge 20
}
if (-not $nodeOk) {
  Write-Host ''
  Write-Host '[준비] Node.js(프로그램 실행에 필요)가 없거나 너무 오래됐어요. 설치를 시작할게요.'
  Write-Host '       설치 창이 뜨면 안내대로 진행해 주세요.'
  $installed = $false
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install -e --id OpenJS.NodeJS.LTS
    $installed = $LASTEXITCODE -eq 0
  }
  if (-not $installed) {
    Write-Host "자동 설치가 안 됐어요. 열리는 페이지에서 'Windows 설치 프로그램 .msi' 를 받아 설치해 주세요."
    Start-Process 'https://nodejs.org/ko/download'
  }
  Stop-WithMessage '설치가 끝나면 이 창을 닫고, 시작 파일을 다시 더블클릭해 주세요.'
}

if (-not (Test-Path 'node_modules\.package-lock.json')) {
  Write-Host ''
  Write-Host '[1/2] 처음 한 번만 필요한 파일을 받는 중이에요. 5~10분 걸릴 수 있어요...'
  npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage '파일 받기에 실패했어요. 인터넷 연결을 확인하고 다시 더블클릭해 주세요.' }
}
if (-not (Test-Path '.next\BUILD_ID')) {
  Write-Host ''
  Write-Host '[2/2] 프로그램을 준비하는 중이에요. 2~5분 걸려요...'
  npm run build
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage '준비에 실패했어요. 이 창을 캡처해서 강사님께 보내 주세요.' }
}

# 얼굴 모자이크용(선택): 파이썬이 있으면 한 번만 설치. 없으면 모자이크만 빠지고 나머지는 그대로 돼요.
New-Item -ItemType Directory -Force $env:MAYSTUDIO_DATA_DIR | Out-Null
$checked = Join-Path $env:MAYSTUDIO_DATA_DIR '.opencv-checked'
if (-not (Test-Path $checked)) {
  if (Get-Command python -ErrorAction SilentlyContinue) {
    try {
      python -c "import cv2" 2>$null
      if ($LASTEXITCODE -ne 0) { python -m pip install --user --quiet opencv-python-headless numpy 2>$null | Out-Null }
    } catch {}
  }
  Set-Content -Path $checked -Value 'checked'
}

Write-Host ''
Write-Host "메이 AI 스튜디오를 켰어요: $url"
Write-Host '이 창을 닫으면 프로그램도 꺼져요. 쓰는 동안에는 켜 두세요.'
if (-not $env:MAYSTUDIO_NO_BROWSER) {
  Start-Job -ScriptBlock { param($u) Start-Sleep 8; Start-Process $u } -ArgumentList $url | Out-Null
}
npm run start -- -p $port
