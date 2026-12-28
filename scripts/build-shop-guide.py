#!/usr/bin/env python3
"""쇼핑숏폼 대본 자료 묶기: 메이 쇼핑 키트(~/claude/projects/메이쇼핑_키트)의 대본 공식 · 지침 ④⑤ · 채널별 대본쓰는법 · 아이템분류표
→ src/lib/shop/guide/guide.json (앱이 대본 5안을 쓸 때 읽는다). 키트를 고친 뒤 다시 돌린다:
    python3 scripts/build-shop-guide.py [키트 폴더]
"""
import json, os, re, sys
KIT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/claude/projects/메이쇼핑_키트")
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src/lib/shop/guide/guide.json")
CH = os.path.join(KIT, "분석", "쇼핑채널")

def read(p):
    return open(p, encoding="utf-8").read()

def section(text, start, end=None):
    i = text.find(start)
    if i < 0: return ""
    j = text.find(end, i + len(start)) if end else -1
    return text[i: j if j > 0 else len(text)].strip()

formula = read(os.path.join(KIT, "지침", "메이쇼핑_대본공식_v1.md"))
guide = read(os.path.join(KIT, "지침", "메이쇼핑_지침_v1.md"))
table_md = read(os.path.join(CH, "아이템분류표.md"))

# 채널 × 분류 편수
rows = [l for l in table_md.splitlines() if l.startswith("|")]
head = [c.strip() for c in rows[0].strip("|").split("|")]
counts = {}
for l in rows[2:]:
    c = [x.strip() for x in l.strip("|").split("|")]
    if len(c) != len(head) or not c[1].isdigit(): continue
    counts[c[0]] = {"total": int(c[1]), **{head[i]: int(c[i]) for i in range(2, len(head)) if c[i].isdigit()}}

channels = {}
for acc in sorted(os.listdir(CH)):
    p = os.path.join(CH, acc, f"대본쓰는법_{acc}.md")
    if os.path.isfile(p):
        channels[acc] = read(p)

data = {
    "formula": formula,
    "scriptRules": section(guide, "### ④ 대본 5안", "### ⑤"),
    "voiceRules": section(guide, "### ⑤ 나레이션", "### ⑥"),
    "subtitleRules": section(guide, "### ⑦ 자막", "### ⑧"),
    "cutRules": section(guide, "### ⑧ 컷 짜기", "### ⑨"),
    "captionRules": section(guide, "### ⑫ 캡션 세트", "### ⑬"),
    "thumbRules": section(guide, "### ⑪ 섬네일", "### ⑫"),
    "counts": counts,
    "channels": channels,
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(data, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
print(OUT, os.path.getsize(OUT), "bytes ·", len(channels), "channels ·", len(counts), "rows")
