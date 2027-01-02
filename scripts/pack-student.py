"""수강생용 압축 파일 만들기: `npm run pack:student` → dist/MayAIStudio-수강생용-YYYYMMDD.zip

수강생은 각자 컴퓨터에서 실행하고 자기 API 키를 쓴다. 강사 개인 파일(인수인계 문서, 백업·자동 시작 스크립트,
data/ 등 git 제외 파일)은 넣지 않는다. student/ 의 시작 파일·안내문·.env.production 은 압축 파일 맨 위에 둔다.
"""
import datetime
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXCLUDE_FILES = {
    "HANDOVER.md", "USER_REQUIREMENTS.md", "PROJECT_STATUS.md", "TODO.md", "DEVELOPMENT_HISTORY.md",
    "CLAUDE.md", "AGENTS.md", "start-dev.bat", "start-live.bat", "start-studio.bat",
    "scripts/backup.ps1", "scripts/install-tasks.ps1", "scripts/pack-student.py",
}
EXCLUDE_DIRS = (".claude/", "docs/", "tests/", "extensions/", "student/", "dist/", "data/", "data-dev/")


def tracked_files() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=ROOT, capture_output=True, check=True,
    ).stdout.decode("utf-8")
    files = [f for f in out.split("\0") if f]
    return [
        f for f in files
        if f not in EXCLUDE_FILES and not f.startswith(EXCLUDE_DIRS) and not f.startswith(".env") and (ROOT / f).is_file()
    ]


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    top = "MayAIStudio"
    dest = ROOT / "dist" / f"MayAIStudio-수강생용-{datetime.date.today():%Y%m%d}.zip"
    dest.parent.mkdir(exist_ok=True)
    files = tracked_files()
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files:
            z.write(ROOT / f, f"{top}/{f}")
        for extra in sorted((ROOT / "student").iterdir()):
            info = zipfile.ZipInfo.from_file(extra, f"{top}/{extra.name}")
            # 맥에서 더블클릭으로 실행되도록 실행 권한을 남긴다(윈도우 압축 도구로는 사라진다)
            mode = 0o755 if extra.suffix == ".command" else 0o644
            info.external_attr = (0o100000 | mode) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, extra.read_bytes())
    names = zipfile.ZipFile(dest).namelist()
    leaked = [n for n in names if n.endswith(("settings.json", ".env.local")) or n.startswith((f"{top}/data/", f"{top}/data-dev/"))]
    if leaked:
        dest.unlink()
        sys.exit(f"개인 데이터가 섞여서 멈췄어요: {leaked[:5]}")
    print(f"{dest} ({dest.stat().st_size // 1024 // 1024}MB, 파일 {len(files)}개 + 시작 파일)")


if __name__ == "__main__":
    main()
