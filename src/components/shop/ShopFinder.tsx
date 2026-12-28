"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { toast } from "@/components/toast";
import { cx } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import {
  CAP_RULES,
  FinderEngine,
  LS_PERIOD,
  anyFilterActive,
  buildAccountAvgMap,
  capReason,
  captionTags,
  checkApifyToken,
  checkLooterKey,
  deltaInfo,
  emptyFilters,
  filterAndSort,
  formatNum,
  getCfg,
  loadAccounts,
  looterKeys,
  multipleOf,
  normalizeAccount,
  parseAccountList,
  parseImportFile,
  REFRESH_GAP_HOURS,
  relativeDate,
  saveAccounts,
  setCfg,
  shopRefUrl,
  shortcodeOf,
  thumbFallback,
  thumbSrc,
  toggleFilter,
  validUsername,
  videoExpired,
  type Cfg,
  type FilterCat,
  type FilterState,
  type ImportFile,
  type Post,
  type SortKey,
} from "@/lib/shop/finder";
import type { Project } from "@/lib/types";
import "./shop-finder.css";
import "./finder-guide.css";

const subscribeNoop = () => () => {};

/** 원래 파인더 글꼴(Outfit). React가 <head>로 올려 준다. */
function FontLink() {
  return (
    <>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      {/* eslint-disable-next-line @next/next/no-page-custom-font -- 이 화면에서만 쓰는 원래 파인더 글꼴 */}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800;900&display=swap"
        precedence="default"
      />
    </>
  );
}

/** localStorage·IndexedDB는 브라우저에만 있어서, 화면에 붙은 뒤에만 그린다 (서버 화면과 어긋나지 않게). */
/** onPick 이 있으면 쇼핑숏폼 단계 안(아이템 찾기)에 들어간 것 — 새 프로젝트를 만들지 않고 그 링크를 넘긴다 */
export function ShopFinder({
  onPick,
}: { onPick?: (url: string) => void } = {}) {
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  if (!mounted)
    return (
      <div className={cx("mayfinder", onPick && "embedded")}>
        <FontLink />
        <div className="spinner-wrap">
          <div className="spinner" />
          <div className="spinner-text">불러오는 중…</div>
        </div>
      </div>
    );
  return <FinderApp onPick={onPick} />;
}

const FILTER_ROWS: {
  cat: FilterCat;
  label: string;
  sub?: string;
  chips: [string, string][];
}[] = [
  {
    cat: "date",
    label: "📅 기간",
    chips: [
      ["all", "전체"],
      ["today", "오늘"],
      ["3d", "최근 3일"],
      ["week", "이번 주"],
      ["2w", "최근 2주"],
      ["month", "최근 1개월"],
      ["3m", "최근 3개월"],
      ["6m", "최근 6개월"],
      ["year", "올해"],
    ],
  },
  {
    cat: "comments",
    label: "💬 댓글수",
    chips: [
      ["all", "전체"],
      ["0-50", "~50"],
      ["50-200", "50~200"],
      ["200-500", "200~500"],
      ["500-1000", "500~1000"],
      ["1000+", "1000+"],
    ],
  },
  {
    cat: "likes",
    label: "🩵 좋아요",
    chips: [
      ["all", "전체"],
      ["0-1000", "~1천"],
      ["1000-5000", "1~5천"],
      ["5000-10000", "5천~1만"],
      ["10000+", "1만+"],
    ],
  },
  {
    cat: "hot",
    label: "🔥 뜬 정도",
    sub: "평소 대비",
    chips: [
      ["all", "전체"],
      ["2", "2배 이상"],
      ["3", "3배 이상"],
      ["5", "5배 이상"],
      ["10", "10배 이상"],
    ],
  },
  {
    cat: "views",
    label: "👁️ 조회수",
    sub: "릴스 조회수",
    chips: [
      ["all", "전체"],
      ["0-10000", "~1만"],
      ["10000-50000", "1~5만"],
      ["50000-100000", "5~10만"],
      ["100000+", "10만+"],
    ],
  },
  {
    cat: "media",
    label: "🎬 종류",
    chips: [
      ["all", "전체"],
      ["REELS", "릴스"],
      ["IMAGE", "사진"],
      ["CAROUSEL_ALBUM", "여러 장"],
    ],
  },
  {
    cat: "cap",
    label: "🏷️ 캡션 장치",
    sub: "본문에 쓴 유도 문구",
    chips: [
      ["all", "전체"],
      ["bait", "💬 댓글유도"],
      ["link", "🔗 링크유도"],
      ["rush", "⏰ 마감·공구"],
      ["price", "💰 가격·할인"],
      ["none", "장치 없음"],
    ],
  },
];

const SORTS: [SortKey, string][] = [
  ["comments", "💬 댓글순"],
  ["likes", "🩵 좋아요순"],
  ["hot", "🔥 뜬 순"],
  ["views", "👁️ 조회수순"],
  ["date", "📅 최신순"],
];

const TYPE_LABEL: Record<string, string> = {
  REELS: "릴스",
  IMAGE: "사진",
  CAROUSEL_ALBUM: "여러 장",
};

type Progress = { label: string; pct: number | null; bar: number };
type RunError = { username: string; error: string };
type Confirming =
  null | "accounts" | "results" | { importData: ImportFile; count: number };

function FinderApp({ onPick }: { onPick?: (url: string) => void }) {
  const router = useRouter();
  const [engine] = useState(() => new FinderEngine());
  const [cfg, setCfgState] = useState<Cfg>(() => getCfg());
  const [accounts, setAccounts] = useState<string[]>(() => loadAccounts());
  const [period, setPeriod] = useState<number>(() => {
    const v = parseInt(localStorage.getItem(LS_PERIOD) || "", 10);
    return [14, 30, 60, 90].includes(v) ? v : 30;
  });
  const [posts, setPosts] = useState<Post[]>([]);
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [sortKey, setSortKey] = useState<SortKey>("comments");
  const [search, setSearch] = useState("");
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [errors, setErrors] = useState<RunError[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(
    () => !looterKeys(getCfg()).length,
  );
  const [firstTime] = useState(() => !looterKeys(getCfg()).length);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [video, setVideo] = useState<{ src?: string; embed?: string } | null>(
    null,
  );
  const [creating, setCreating] = useState<string | null>(null);
  const [, bump] = useState(0); // 남은 횟수·사용액 다시 그리기
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const keys = looterKeys(cfg);
  const spent = engine.apifySpent();

  // 이 브라우저에 저장된 결과 복원
  useEffect(() => {
    let alive = true;
    engine
      .load()
      .then((s) => {
        if (!alive || !s.posts.length) return;
        setPosts(s.posts.slice());
        showProgress(
          {
            label: `💾 마지막 분석 결과를 불러왔어요 (${s.saved_at} 기준)`,
            pct: null,
            bar: 1,
          },
          5000,
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [engine]);

  // 영상 창: Esc로 닫기
  useEffect(() => {
    if (!video) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setVideo(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [video]);

  function showProgress(p: Progress, hideAfter?: number) {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setProgress(p);
    if (hideAfter)
      hideTimer.current = setTimeout(() => setProgress(null), hideAfter);
  }

  const avgMap = useMemo(() => buildAccountAvgMap(posts), [posts]);
  const shown = useMemo(
    () => filterAndSort(posts, filters, search, sortKey),
    [posts, filters, search, sortKey],
  );

  // ── 계정 관리
  /** 한 개든, 엑셀·메모장에서 복사한 여러 개든 한 번에 넣는다. */
  function addAccounts(raw: string) {
    const { names, skipped } = parseAccountList(raw);
    setInput("");
    const fresh = names.filter((n) => !accounts.includes(n));
    if (fresh.length) {
      const next = [...accounts, ...fresh];
      setAccounts(next);
      saveAccounts(next);
      setListOpen(true);
    }
    if (names.length <= 1 && !skipped.length) return; // 한 개 넣을 때는 조용히
    const parts = [`✅ 계정 ${fresh.length}개를 추가했어요`];
    if (names.length > fresh.length)
      parts.push(`이미 있는 ${names.length - fresh.length}개는 뺐어요`);
    if (skipped.length)
      parts.push(
        `계정이 아닌 ${skipped.length}개(${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? " 등" : ""})는 건너뛰었어요`,
      );
    showProgress({ label: parts.join(" · "), pct: null, bar: 1 }, 6000);
  }
  function removeAccount(u: string) {
    const next = accounts.filter((a) => a !== u);
    setAccounts(next);
    saveAccounts(next);
  }

  // ── 분석
  function stop() {
    engine.stopped = true;
    showProgress({
      label: "⏹ 멈추는 중…",
      pct: progress?.pct ?? null,
      bar: progress?.bar ?? 0,
    });
  }

  async function fetchAll() {
    const jobs = accounts.map((a) => normalizeAccount(a));
    if (!jobs.length) {
      toast.error("계정을 먼저 추가해 주세요.");
      return;
    }
    const c = getCfg();
    if (
      looterKeys(c).length &&
      engine.allKeysExhausted(c) &&
      jobs.some((u) => !engine.recentlyFetched(u))
    ) {
      toast.error(
        "이번 달 조회 한도를 다 썼어요. 다음 달에 다시 쓰거나 키 설정에서 조회 키를 더 넣어 주세요.",
      );
      return;
    }
    setRunning(true);
    setErrors([]);
    engine.stopped = false;
    const errs: RunError[] = [];

    // 1) 처음 받기 — 아직 안 모았거나 더 긴 기간을 고른 계정만 한 번에
    const days = period;
    const extra = jobs.filter(validUsername);
    const targets = [...new Set(extra)].filter(
      (u) => (engine.store.meta[u]?.bulk_days || 0) < days,
    );
    if (targets.length && !c.apify) {
      errs.push({
        username: "처음 수집",
        error:
          "많이 받기 토큰이 없어서 계정마다 최신 12개씩만 받았어요 (키 설정)",
      });
    } else if (
      targets.length &&
      engine.apifySpent() + c.perRunUsd > c.monthlyUsd
    ) {
      errs.push({
        username: "처음 수집",
        error: `이번 달 많이 받기 예산($${c.monthlyUsd})을 거의 다 써서 새 게시물만 받았어요`,
      });
    } else if (targets.length) {
      showProgress({ label: "📦 처음 수집 준비 중…", pct: null, bar: 0 });
      try {
        await engine.runBulk(targets, days, (sec) =>
          showProgress({
            label: `📦 처음 수집 중 — 최근 ${days}일치 게시물을 한 번에 모으는 중 (${sec}초, 보통 2~5분)`,
            pct: null,
            bar: Math.min(95, sec / 3) / 100,
          }),
        );
        setPosts(engine.store.posts.slice()); // 모은 결과 먼저 보여주기
      } catch (e) {
        errs.push({ username: "처음 수집", error: errorMessage(e) });
      }
      bump((n) => n + 1);
    }

    // 2) 이어 받기 — 계정당 1회 (팔로워 + 최신 12개, 숫자 갱신), 동시에 3개까지.
    //    방금 처음 수집했거나 REFRESH_GAP_HOURS 안에 받은 계정은 건너뛴다 (조회 횟수 아끼기).
    const refreshJobs = [...new Set(jobs)].filter(
      (u) => !engine.recentlyFetched(u),
    );
    const skipped = new Set(jobs).size - refreshJobs.length;
    const total = refreshJobs.length;
    let done = 0;
    if (total)
      showProgress({ label: "🔄 새 게시물 이어 받는 중… 0%", pct: 0, bar: 0 });
    const pool: Promise<void>[] = [];
    const executing = new Set<Promise<void>>();
    for (let i = 0; i < refreshJobs.length && !engine.stopped; i++) {
      const name = refreshJobs[i];
      const task = (async () => {
        try {
          await engine.refreshAccount(name);
          setPosts(engine.store.posts.slice());
        } catch (e) {
          errs.push({ username: name, error: errorMessage(e) });
        } finally {
          done++;
          const pct = Math.round((done / total) * 100);
          showProgress({
            label: `🔄 새 게시물 이어 받는 중… ${pct}%`,
            pct,
            bar: pct / 100,
          });
          bump((n) => n + 1);
        }
      })();
      pool.push(task);
      executing.add(task);
      void task.then(() => executing.delete(task));
      if (executing.size >= 3) await Promise.race(executing);
    }
    await Promise.all(pool);

    await engine.load().catch(() => {}); // 이번에 실패한 계정은 지난 결과로 채워서 전체 다시 표시
    setPosts(engine.store.posts.slice());
    showProgress(
      {
        label:
          `${engine.stopped ? "⏹ 멈췄어요" : "✅ 다 받았어요"} — 게시물 ${engine.store.posts.length}개` +
          (skipped
            ? ` · ${REFRESH_GAP_HOURS}시간 안에 받은 계정 ${skipped}개는 조회 횟수를 아끼려고 건너뛰었어요`
            : ""),
        pct: 100,
        bar: 1,
      },
      skipped ? 7000 : 4000,
    );
    setErrors(errs);
    setRunning(false);
    bump((n) => n + 1);
  }

  // ── 쇼핑숏폼 만들기
  async function createShop(p: Post) {
    if (onPick) return onPick(shopRefUrl(p));
    setCreating(p.id);
    try {
      const { project } = await api<{ project: Project }>("/api/shop", {
        method: "POST",
        json: { url: shopRefUrl(p) },
      });
      router.push(`/projects/${project.id}`);
    } catch (error) {
      toast.error(errorMessage(error));
      setCreating(null);
    }
  }

  function openVideo(p: Post) {
    const code = shortcodeOf(p.permalink);
    if (!code) return;
    if (p.video && p.video.startsWith("http")) setVideo({ src: p.video });
    else setVideo({ embed: `https://www.instagram.com/p/${code}/embed/` });
  }

  async function downloadMedia(p: Post, setBusy: (b: boolean) => void) {
    if (p.media_type === "REELS" && p.video) {
      // 영상은 브라우저가 바로 저장하지 못해서 새 탭으로 열어 저장
      if (videoExpired(p.video)) {
        toast.info(
          "영상 주소가 만료돼서 인스타 원래 게시물을 열게요. 다시 분석하면 새 주소로 바뀌어요.",
        );
        window.open(p.permalink, "_blank", "noopener");
      } else window.open(p.video, "_blank", "noopener");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(
        `https://wsrv.nl/?url=${encodeURIComponent(p.thumbnail)}&output=jpg`,
      );
      if (!r.ok) throw new Error();
      saveBlob(
        await r.blob(),
        `instagram_${shortcodeOf(p.permalink) || "post"}.jpg`,
      );
      toast.success("사진을 저장했어요.");
    } catch {
      window.open(p.permalink, "_blank", "noopener");
    } finally {
      setBusy(false);
    }
  }

  // ── 키 저장 (저장하면서 키가 맞는지 바로 확인)
  const [checkLines, setCheckLines] = useState<string[]>([]);
  async function saveSettings(draft: Cfg) {
    const next: Cfg = {
      looter: (draft.looter || "").trim().replace(/\s+/g, ""),
      apify: (draft.apify || "").trim(),
      monthlyUsd: Number(draft.monthlyUsd) || 4.5,
      perRunUsd: Number(draft.perRunUsd) || 1.5,
    };
    setCfg(next);
    setCfgState(next);
    const ks = (next.looter || "").split(",").filter(Boolean);
    if (!ks.length && !next.apify) {
      setSettingsOpen(false);
      return;
    }
    setChecking(true);
    setCheckLines(["⏳ 키를 확인하고 있어요…"]);
    const lines: string[] = [];
    let allOk = true;
    for (const [i, k] of ks.entries()) {
      const [ok, msg] = await checkLooterKey(k);
      allOk &&= ok;
      lines.push(
        `${ok ? "✅" : "❌"} Looter 키${ks.length > 1 ? " " + (i + 1) : ""}: ${msg}`,
      );
    }
    if (!ks.length) {
      allOk = false;
      lines.push("⚠️ Looter 키가 없어요. 분석하려면 꼭 필요해요");
    }
    if (next.apify) {
      const [ok, msg] = await checkApifyToken(next.apify);
      allOk &&= ok;
      lines.push(`${ok ? "✅" : "❌"} Apify 토큰: ${msg}`);
    } else
      lines.push(
        "⚠️ Apify 토큰이 없으면 처음 많이 받기를 못 해서 계정마다 최신 12개씩만 받아요",
      );
    setCheckLines(lines);
    setChecking(false);
    bump((n) => n + 1);
    if (allOk)
      setTimeout(() => {
        setSettingsOpen(false);
        setCheckLines([]);
      }, 1500); // 문제가 있으면 창을 열어 둬서 고칠 수 있게
  }

  // ── 결과 백업
  const [exporting, setExporting] = useState(false);
  async function exportResults() {
    if (!engine.store.posts.length) {
      toast.error("내보낼 결과가 없어요. 먼저 분석해 주세요.");
      return;
    }
    setExporting(true);
    try {
      saveBlob(
        await engine.exportBlob(),
        `메이의쇼핑인스타파인더_결과_${new Date().toISOString().slice(0, 10)}.json`,
      );
    } finally {
      setExporting(false);
    }
  }
  async function pickImport(file: File | undefined) {
    if (!file) return;
    try {
      const { data, count } = parseImportFile(await file.text());
      setConfirming({ importData: data, count });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }
  async function doImport(data: ImportFile) {
    setConfirming(null);
    const n = await engine.applyImport(data);
    setPosts(engine.store.posts.slice());
    setSettingsOpen(false);
    bump((x) => x + 1);
    toast.success(`게시물 ${n}개를 불러왔어요.`);
  }
  async function doClearResults() {
    setConfirming(null);
    await engine.clearResults();
    setPosts([]);
    setSettingsOpen(false);
    toast.success("저장된 결과를 지웠어요.");
  }

  const statusOk = keys.length > 0 && Boolean(cfg.apify);
  const statusText = statusOk
    ? "키 설정됨"
    : keys.length
      ? "많이 받기 토큰 없음 (처음 수집 안 됨)"
      : "🔑 키 설정 필요";

  return (
    <div className={cx("mayfinder", onPick && "embedded")}>
      <FontLink />
      <header className="mf-header">
        <div className="logo">🔥 메이의 쇼핑 인스타 파인더</div>
        <button
          type="button"
          className="status-badge"
          onClick={() => setSettingsOpen(true)}
          title="키 설정"
        >
          <span className={cx("status-dot", statusOk ? "ok" : "err")} />
          <span>{statusText}</span>
        </button>
      </header>

      <div className="main">
        {/* 사이드바 */}
        <aside>
          <div className="sidebar-section">
            <div className="sidebar-label">계정 추가</div>
            <form
              className="input-row"
              onSubmit={(e) => {
                e.preventDefault();
                addAccounts(input);
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={(e) => {
                  // 엑셀 여러 칸·여러 줄을 붙여넣으면 바로 다 넣는다 (입력칸은 줄바꿈을 지워 버려서 여기서 먼저 받는다)
                  const text = e.clipboardData.getData("text");
                  if (!/[\r\n\t,;]/.test(text.trim())) return;
                  e.preventDefault();
                  addAccounts(text);
                }}
                placeholder="@계정이름"
                autoCapitalize="none"
                autoCorrect="off"
              />
              <button
                type="submit"
                className="btn btn-add"
                aria-label="계정 추가"
              >
                +
              </button>
            </form>
            <div className="sidebar-hint">
              엑셀이나 메모장에서 계정 여러 개를 복사해 붙여넣으면 한 번에
              들어가요.
            </div>
          </div>

          <div className="sidebar-section">
            <div className="sidebar-label">모을 기간</div>
            <select
              className="limit-select"
              value={period}
              onChange={(e) => {
                const v = Number(e.target.value);
                setPeriod(v);
                try {
                  localStorage.setItem(LS_PERIOD, String(v));
                } catch {}
              }}
            >
              <option value={14}>최근 2주</option>
              <option value={30}>최근 1개월</option>
              <option value={60}>최근 2개월</option>
              <option value={90}>최근 3개월</option>
            </select>
            <div className="sidebar-hint">
              처음 한 번만 기간만큼 모아 두고, 다음부터는 새 게시물만 이어
              받아요.
            </div>
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn btn-fetch"
              style={{ flex: 1 }}
              disabled={running}
              onClick={() => void fetchAll()}
            >
              {running ? "⏳ 분석 중…" : "⚡ 데이터 분석 시작"}
            </button>
            {running ? (
              <button
                type="button"
                className="btn btn-stop"
                onClick={stop}
                disabled={engine.stopped}
              >
                ⏹ 중지
              </button>
            ) : null}
          </div>

          <button
            type="button"
            className="btn btn-keys"
            onClick={() => setSettingsOpen(true)}
          >
            🔑 키 설정
          </button>

          {keys.length ? (
            <div className="quota-section">
              <div className="quota-badge">
                많이 받기 이번 달 ${spent.toFixed(2)} / ${cfg.monthlyUsd}
              </div>
              {keys.map((_, i) => {
                const q = engine.keyq[i];
                const lbl = !q
                  ? "아직 안 씀"
                  : q.ok
                    ? `${q.remaining} / ${q.limit}`
                    : "이번 달 다 씀";
                const pct =
                  q && q.limit ? Math.round((q.remaining / q.limit) * 100) : 0;
                return (
                  <div key={i} className="quota-row">
                    <span>{!q ? "⚪" : q.ok ? "🟢" : "🔴"}</span>
                    <span className="q-name">조회 키 {i + 1}</span>
                    <div className="quota-track">
                      <div
                        className="quota-fill"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="q-lbl">{lbl}</span>
                  </div>
                );
              })}
            </div>
          ) : null}

          <div className="sidebar-section">
            <button
              type="button"
              className="acct-toggle-row"
              aria-expanded={listOpen}
              onClick={() => setListOpen((o) => !o)}
            >
              <span className="sidebar-label">
                등록한 계정{" "}
                <span className="count-badge">{accounts.length}개</span>
              </span>
              <span aria-hidden className={cx("chevron", listOpen && "open")}>
                ▼
              </span>
            </button>
            <div className={cx("account-list", !listOpen && "collapsed")}>
              {accounts.length === 0 ? (
                <div className="account-empty">
                  아직 없어요. 위에서 계정을 추가하거나 한 번에 붙여넣어 주세요.
                </div>
              ) : null}
              {accounts.map((a) => (
                <div key={a} className="account-item">
                  <span className="name">@{a}</span>
                  <button
                    type="button"
                    className="remove"
                    aria-label={`@${a} 지우기`}
                    onClick={() => removeAccount(a)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>

          {accounts.length ? (
            confirming === "accounts" ? (
              <InlineConfirm
                text="추가한 계정을 모두 지울까요? (분석 결과는 그대로 남아요)"
                onYes={() => {
                  setAccounts([]);
                  saveAccounts([]);
                  setConfirming(null);
                }}
                onNo={() => setConfirming(null)}
              />
            ) : (
              <button
                type="button"
                className="btn btn-clear"
                onClick={() => setConfirming("accounts")}
              >
                🗑️ 추가한 계정 모두 지우기
              </button>
            )
          ) : null}
        </aside>

        {/* 메인 */}
        <div className="mf-content">
          <div className="filter-panel">
            {FILTER_ROWS.map((row) => (
              <div key={row.cat} className="filter-row">
                <div className="filter-row-label">
                  {row.label}
                  {row.sub ? <span className="sub">{row.sub}</span> : null}
                </div>
                <div className="chip-group">
                  {row.chips.map(([val, label]) => {
                    const active = filters[row.cat].has(val);
                    return (
                      <button
                        key={val}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setFilters((f) => toggleFilter(f, row.cat, val))
                        }
                        className={cx(
                          "chip",
                          val === "all" && "all-chip",
                          active && "active",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="filter-foot">
              <div
                className={cx(
                  "filter-active-indicator",
                  anyFilterActive(filters) && "show",
                )}
              >
                ⚠️ 필터 적용됨 — 조건에 맞는 게시물만 보여요
              </div>
              <button
                type="button"
                className="btn btn-reset"
                onClick={() => setFilters(emptyFilters())}
              >
                ↺ 필터 초기화
              </button>
            </div>
          </div>

          <div className="controls">
            <div className="sort-group">
              {SORTS.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={sortKey === k}
                  onClick={() => setSortKey(k)}
                  className={cx("sort-btn", sortKey === k && "active")}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="spacer" />
            <input
              className="search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="🔍 캡션·계정 검색"
            />
            <div className="result-count">
              {posts.length
                ? `${shown.length}개 / 전체 ${posts.length}개`
                : "0개"}
            </div>
          </div>

          {errors.length ? (
            <div className="error-panel">
              <div className="err-title">⚠️ 일부 계정 오류</div>
              <ul>
                {errors.map((e, i) => (
                  <li key={i}>
                    @{e.username} — {e.error}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {progress ? (
            <div className="progress-wrap">
              <div className="progress-head">
                <span className="progress-label">{progress.label}</span>
                {progress.pct !== null ? (
                  <span className="progress-pct">{progress.pct}%</span>
                ) : null}
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${Math.round(Math.max(0, Math.min(1, progress.bar)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          <div className="card-grid">
            {posts.length === 0 ? (
              <EmptyState
                icon="📊"
                title="아직 결과가 없어요"
                desc={
                  <>
                    왼쪽에서 계정을 추가하고{" "}
                    <strong>⚡ 데이터 분석 시작</strong>을 눌러 주세요.
                    <br />
                    필터를 여러 개 골라 딱 맞는 게시물만 볼 수 있어요.
                  </>
                }
              />
            ) : shown.length === 0 ? (
              <EmptyState
                icon="🔍"
                title="조건에 맞는 게시물이 없어요"
                desc="필터 조건을 바꿔 보세요."
              />
            ) : (
              shown.map((p, i) => (
                <PostCard
                  key={p.id}
                  index={i}
                  post={p}
                  mult={multipleOf(p, avgMap)}
                  creating={creating === p.id}
                  busy={creating !== null}
                  onCreate={() => void createShop(p)}
                  makeLabel={
                    onPick ? "이 영상을 레퍼로 쓰기" : "이걸로 쇼핑숏폼 만들기"
                  }
                  onPlay={() => openVideo(p)}
                  onDownload={(setBusy) => void downloadMedia(p, setBusy)}
                />
              ))
            )}
          </div>
        </div>
      </div>

      {settingsOpen ? (
        <SettingsPanel
          cfg={cfg}
          first={firstTime && !keys.length}
          checking={checking}
          checkLines={checkLines}
          exporting={exporting}
          confirming={confirming}
          setConfirming={setConfirming}
          onSave={(d) => void saveSettings(d)}
          onClose={() => {
            setSettingsOpen(false);
            setCheckLines([]);
            if (confirming !== "accounts") setConfirming(null);
          }}
          onExport={() => void exportResults()}
          onPickImport={(f) => void pickImport(f)}
          onImport={(d) => void doImport(d)}
          onClearResults={() => void doClearResults()}
        />
      ) : null}

      {video ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="릴스 보기"
          className="video-modal"
          onClick={(e) => e.target === e.currentTarget && setVideo(null)}
        >
          <div className="video-box">
            <button
              type="button"
              aria-label="닫기"
              onClick={() => setVideo(null)}
              className="video-close"
            >
              ✕
            </button>
            {video.src ? (
              <video
                src={video.src}
                controls
                autoPlay
                playsInline
                className="video-player"
              />
            ) : (
              <iframe
                src={video.embed}
                title="인스타 게시물"
                className="video-iframe"
                allowFullScreen
                allow="autoplay; clipboard-write; encrypted-media; picture-in-picture"
              />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function EmptyState({
  icon,
  title,
  desc,
}: {
  icon: string;
  title: string;
  desc: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="icon">{icon}</div>
      <div className="title">{title}</div>
      <div className="desc">{desc}</div>
    </div>
  );
}

function InlineConfirm({
  text,
  yes = "지우기",
  onYes,
  onNo,
}: {
  text: ReactNode;
  yes?: string;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div className="mf-confirm">
      <div>{text}</div>
      <div className="mf-confirm-actions">
        <button type="button" className="btn btn-danger" onClick={onYes}>
          {yes}
        </button>
        <button type="button" className="btn btn-cancel" onClick={onNo}>
          취소
        </button>
      </div>
    </div>
  );
}

function Thumb({ url }: { url: string }) {
  const [src, setSrc] = useState(() => thumbSrc(url));
  const [failed, setFailed] = useState(false);
  const tried = useRef(false);
  if (failed) return <div className="no-thumb">📷</div>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- outside image via relay, cached in the browser
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (tried.current) {
          setFailed(true);
          return;
        }
        tried.current = true;
        void thumbFallback(url, src).then((next) =>
          next ? setSrc(next) : setFailed(true),
        );
      }}
    />
  );
}

function Caption({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const parts = text.split(/(#\S+)/g);
  return (
    <div
      role="button"
      tabIndex={0}
      title="눌러서 전체 보기 / 접기"
      className={cx("card-caption", open && "expanded")}
      onClick={(e) => {
        e.stopPropagation();
        setOpen((o) => !o);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }
      }}
    >
      {parts.map((s, i) =>
        s.startsWith("#") ? (
          <span key={i} className="hashtag">
            {s}
          </span>
        ) : (
          s
        ),
      )}
    </div>
  );
}

function PostCard({
  index,
  post: p,
  mult,
  creating,
  busy,
  onCreate,
  makeLabel,
  onPlay,
  onDownload,
}: {
  index: number;
  post: Post;
  mult: number;
  creating: boolean;
  busy: boolean;
  onCreate: () => void;
  makeLabel: string;
  onPlay: () => void;
  onDownload: (setBusy: (b: boolean) => void) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const isHot = mult >= 2 && p.score > 0;
  const hotLabel =
    mult >= 10
      ? "🔥10배+"
      : mult >= 5
        ? "🔥5배+"
        : mult >= 3
          ? "🔥3배+"
          : "🔥2배+";
  const tags = captionTags(p.caption);
  const delta = deltaInfo(p);
  const stop = (e: SyntheticEvent) => e.stopPropagation();

  return (
    <article
      className="card"
      style={{ animationDelay: `${Math.min(index * 0.035, 0.5)}s` }}
      onClick={() => window.open(p.permalink, "_blank", "noopener")}
    >
      <div className="thumb-wrap">
        {p.thumbnail ? (
          <Thumb url={p.thumbnail} />
        ) : (
          <div className="no-thumb">📷</div>
        )}
        <div className={cx("media-badge", p.media_type)}>
          {TYPE_LABEL[p.media_type] ?? p.media_type}
        </div>
        {isHot ? <div className="hot-badge">{hotLabel}</div> : null}
        {p.media_type === "REELS" ? (
          <button
            type="button"
            className="play-btn"
            aria-label="릴스 재생"
            onClick={(e) => {
              stop(e);
              onPlay();
            }}
          >
            ▶
          </button>
        ) : null}
      </div>

      <div className="card-body">
        <div className="card-account">
          @{p.username}
          <span className="followers">
            {p.followers ? `${formatNum(p.followers)}명` : ""}
          </span>
        </div>
        <div className="stats-row">
          <div className="stat comments">💬 {formatNum(p.comments)}</div>
          <div className="stat likes">🩵 {formatNum(p.likes)}</div>
          {p.views ? (
            <div className="stat views">👁️ {formatNum(p.views)}</div>
          ) : null}
          {mult >= 2 ? (
            <div className="stat score">🔥 평소의 {mult.toFixed(1)}배</div>
          ) : null}
          {delta ? (
            <div
              className="stat delta"
              title={`${delta.label} ${delta.what} 증가`}
            >
              ▲ {formatNum(delta.diff)}
            </div>
          ) : null}
        </div>
        {tags.length ? (
          <div className="cap-tags">
            {tags.map((t) => (
              <span key={t} className="cap-tag" title={capReason(p.caption, t)}>
                {CAP_RULES[t].label}
              </span>
            ))}
          </div>
        ) : null}
        {p.caption ? <Caption text={p.caption} /> : null}

        {p.media_type === "REELS" ? (
          <button
            type="button"
            className="btn card-make-btn"
            disabled={busy}
            onClick={(e) => {
              stop(e);
              onCreate();
            }}
          >
            {creating ? "⏳ 만드는 중…" : makeLabel}
          </button>
        ) : (
          // 사진·여러 장은 레퍼 영상이 없어서 쇼핑숏폼을 만들 수 없다 (메이 12/28)
          <button
            type="button"
            className="btn card-make-btn card-make-off"
            disabled
            onClick={stop}
          >
            릴스만 쇼핑숏폼으로 만들 수 있어요
          </button>
        )}

        <div className="card-footer">
          <div className="card-date">{relativeDate(p.timestamp)}</div>
          {p.caption ? (
            <button
              type="button"
              className="cap-copy"
              onClick={(e) => {
                stop(e);
                void navigator.clipboard.writeText(p.caption || "").then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  },
                  () =>
                    toast.error(
                      "복사하지 못했어요. 캡션을 길게 눌러 직접 복사해 주세요.",
                    ),
                );
              }}
            >
              {copied ? "✅ 복사됨" : "📋 캡션 복사"}
            </button>
          ) : (
            <a
              href={p.permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="cap-copy"
              onClick={stop}
            >
              인스타에서 보기
            </a>
          )}
          <button
            type="button"
            className="card-download-btn"
            disabled={downloading}
            onClick={(e) => {
              stop(e);
              onDownload(setDownloading);
            }}
          >
            {downloading ? "⏳ 받는 중" : "📥 저장"}
          </button>
        </div>
      </div>
    </article>
  );
}

function SettingsPanel({
  cfg,
  first,
  checking,
  checkLines,
  exporting,
  confirming,
  setConfirming,
  onSave,
  onClose,
  onExport,
  onPickImport,
  onImport,
  onClearResults,
}: {
  cfg: Cfg;
  first: boolean;
  checking: boolean;
  checkLines: string[];
  exporting: boolean;
  confirming: Confirming;
  setConfirming: (c: Confirming) => void;
  onSave: (draft: Cfg) => void;
  onClose: () => void;
  onExport: () => void;
  onPickImport: (f: File | undefined) => void;
  onImport: (d: ImportFile) => void;
  onClearResults: () => void;
}) {
  const [draft, setDraft] = useState({
    looter: cfg.looter || "",
    apify: cfg.apify || "",
    monthlyUsd: String(cfg.monthlyUsd),
    perRunUsd: String(cfg.perRunUsd),
  });
  const fileRef = useRef<HTMLInputElement>(null);
  // 메이 12/29 「파인더 폴더에 있던 API 받는 설명도 이 페이지에」: 키 받는 법을 이 창 안에서 바로 본다
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="finder-settings-title"
      className="settings-modal"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={cx("settings-box", guide && "guide-open")}>
        <div className="settings-head">
          <div id="finder-settings-title" className="settings-title">
            {guide ? "📖 키 받는 법" : "🔑 키 설정"}
          </div>
          <div className="settings-head-right">
            {guide ? (
              <button
                type="button"
                className="guide-link"
                onClick={() => setGuide(false)}
              >
                ← 키 설정으로
              </button>
            ) : (
              <button
                type="button"
                className="guide-link"
                onClick={() => setGuide(true)}
              >
                📖 키 받는 법 자세히 보기
              </button>
            )}
            <button
              type="button"
              aria-label="닫기"
              onClick={onClose}
              className="settings-x"
            >
              ✕
            </button>
          </div>
        </div>
        {guide ? (
          <KeyGuide onBack={() => setGuide(false)} />
        ) : (
          <>
            <div className="cfg-first">
              {first ? (
                <>
                  처음 쓰시는군요! 아래 두 가지 키를 넣으면 바로 분석할 수
                  있어요. 키는 <b>이 브라우저에만</b> 저장되고 다른 곳으로
                  보내지 않아요. 키를 처음 받는다면 오른쪽 위{" "}
                  <b>📖 키 받는 법</b>을 먼저 봐 주세요.
                </>
              ) : (
                "키는 이 브라우저에만 저장되고 다른 곳으로 보내지 않아요."
              )}
            </div>

            <label className="cfg-label">
              Looter 키 (RapidAPI) — 매번 분석용
              <input
                className="cfg-in"
                value={draft.looter}
                onChange={(e) => setDraft({ ...draft, looter: e.target.value })}
                placeholder="여러 개면 쉼표로: 키1,키2"
                autoComplete="off"
              />
              <span className="cfg-help">
                <a
                  href="https://rapidapi.com/irrors-apis/api/instagram-looter2/pricing"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Instagram Looter
                </a>
                에서 Basic(무료, 월 150회) 구독 → 화면의 <b>X-RapidAPI-Key</b>{" "}
                복사
              </span>
            </label>
            <label className="cfg-label">
              Apify 토큰 — 처음 많이 받기용
              <input
                className="cfg-in"
                value={draft.apify}
                onChange={(e) => setDraft({ ...draft, apify: e.target.value })}
                placeholder="apify_api_..."
                autoComplete="off"
              />
              <span className="cfg-help">
                <a
                  href="https://console.apify.com/settings/integrations"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Apify
                </a>{" "}
                가입(무료, 월 $5 크레딧) → Settings → API &amp; Integrations →
                Personal API token 복사
              </span>
            </label>
            <div className="cfg-row">
              <label className="cfg-label small">
                한 달 Apify 예산 ($)
                <input
                  className="cfg-in"
                  type="number"
                  step={0.5}
                  min={0}
                  value={draft.monthlyUsd}
                  onChange={(e) =>
                    setDraft({ ...draft, monthlyUsd: e.target.value })
                  }
                />
              </label>
              <label className="cfg-label small">
                한 번 실행 상한 ($)
                <input
                  className="cfg-in"
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={draft.perRunUsd}
                  onChange={(e) =>
                    setDraft({ ...draft, perRunUsd: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="cfg-note">
              처음 한 번은 Apify로 기간만큼 모아요(최근 1개월 기준 약 $0.5).
              다음부터는 Looter로 새 게시물만 계정당 1회씩 받아요. 같은 계정은
              12시간에 한 번만 받아서 조회 횟수를 아껴요.
            </div>
            {checkLines.length ? (
              <div className="cfg-check">
                {checkLines.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            ) : null}

            <div className="cfg-backup">
              <div className="cfg-backup-title">결과 백업</div>
              <div className="cfg-note">
                결과는 이 브라우저 안에만 저장돼요. 다른 브라우저·컴퓨터로
                옮기거나 브라우저 기록을 지우기 전에 파일로 내보내 두세요.
                불러오면 다시 분석하지 않아도 그대로 볼 수 있어요.
              </div>
              <div className="cfg-btns">
                <button
                  type="button"
                  className="btn btn-soft"
                  disabled={exporting}
                  onClick={onExport}
                >
                  {exporting ? "파일로 묶는 중…" : "📤 결과 내보내기"}
                </button>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => fileRef.current?.click()}
                >
                  📥 결과 불러오기
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden-input"
                  onChange={(e) => {
                    onPickImport(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>
              {confirming && typeof confirming === "object" ? (
                <InlineConfirm
                  text={`게시물 ${confirming.count}개를 불러올까요? 지금 이 브라우저에 저장된 결과는 이 파일 내용으로 바뀌어요.`}
                  yes="불러오기"
                  onYes={() => onImport(confirming.importData)}
                  onNo={() => setConfirming(null)}
                />
              ) : null}
              {confirming === "results" ? (
                <InlineConfirm
                  text="이 브라우저에 저장된 분석 결과와 사진을 모두 지울까요? 다음 분석 때 처음부터 다시 모아요. (키는 그대로 남아요)"
                  onYes={onClearResults}
                  onNo={() => setConfirming(null)}
                />
              ) : null}
            </div>

            <div className="cfg-foot">
              <button
                type="button"
                className="btn btn-danger-line"
                disabled={confirming === "results"}
                onClick={() => setConfirming("results")}
              >
                🗑️ 저장된 결과 지우기
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn cfg-close"
                  onClick={onClose}
                >
                  닫기
                </button>
                <button
                  type="button"
                  className="btn btn-add cfg-save"
                  disabled={checking}
                  onClick={() =>
                    onSave({
                      ...draft,
                      monthlyUsd: parseFloat(draft.monthlyUsd),
                      perRunUsd: parseFloat(draft.perRunUsd),
                    })
                  }
                >
                  {checking ? "확인 중…" : "저장"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 키 받는 법 (메이 12/29): 여행 인스타 파인더 배포 폴더의 「사용안내」 1~3장을 쇼핑숏폼 화면에 맞게 옮겼다.
 * 예시 키는 가짜 글자다.
 */
function KeyGuide({ onBack }: { onBack: () => void }) {
  return (
    <div className="key-guide">
      <p className="kg-lead">
        준비물은 키 두 개예요. 둘 다 무료로 받을 수 있고, 처음 한 번만 넣으면
        10분이면 준비가 끝나요.
      </p>
      <table className="kg-table">
        <thead>
          <tr>
            <th>키</th>
            <th>어디에 쓰나</th>
            <th>무료로 쓸 수 있는 양</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <b>Looter 키</b>
              <br />
              (RapidAPI)
            </td>
            <td>분석할 때마다 계정별 최신 게시물과 팔로워 수를 받아요</td>
            <td>한 달 150회</td>
          </tr>
          <tr>
            <td>
              <b>Apify 토큰</b>
            </td>
            <td>처음 한 번, 고른 기간만큼 게시물을 한꺼번에 모아요</td>
            <td>한 달 $5어치</td>
          </tr>
        </tbody>
      </table>

      <section className="kg-step">
        <h4>
          <span className="kg-num">1</span> Looter 키 받기{" "}
          <span className="kg-sub">매번 분석용</span>
        </h4>
        <ol>
          <li>
            <a
              href="https://rapidapi.com/auth/sign-up"
              target="_blank"
              rel="noopener noreferrer"
            >
              RapidAPI
            </a>
            에 가입해요. 구글 계정으로 바로 가입할 수 있어요.
          </li>
          <li>
            <a
              href="https://rapidapi.com/irrors-apis/api/instagram-looter2/pricing"
              target="_blank"
              rel="noopener noreferrer"
            >
              Instagram Looter 요금제 페이지
            </a>
            를 열고, 맨 왼쪽 <b>Basic $0.00</b> 아래의 <b>Start Free Plan</b>을
            눌러요.
          </li>
          <li>
            구독이 끝나면 API 화면으로 넘어가요. <b>X-RapidAPI-Key</b> 칸에 있는
            긴 글자를 통째로 복사해요.
          </li>
        </ol>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="kg-img"
          src="/shop/guide/looter-plan.jpg"
          alt="Instagram Looter 요금제 페이지. 맨 왼쪽 Basic $0.00, 월 150회, Start Free Plan 버튼"
        />
        <div className="kg-cap">
          맨 왼쪽 Basic($0.00, 월 150회)의 Start Free Plan을 눌러요.
        </div>
        <div className="kg-mock">
          <div className="kg-mock-tabs">
            <span>Authorization</span>
            <span className="on">Headers</span>
            <span>Params</span>
            <span>Body</span>
          </div>
          <div className="kg-mock-row">
            <span className="kg-mock-key">X-RapidAPI-Key</span>
            <span className="kg-mock-val">
              a1b2c3d4e5msh0000000000000p1a2b3cjsn0a1b2c3d4e5f
            </span>
          </div>
        </div>
        <div className="kg-cap">
          위처럼 생긴 칸의 글자가 Looter 키예요. 이 키는 비밀번호처럼 다뤄
          주세요.
        </div>
        <div className="kg-tip">
          Basic 플랜은 한 달 150회에서 멈추고, 요금이 더 나가지 않아요. 매일
          분석하고 싶다면 Pro($9.90, 월 15,000회)로 올리면 돼요.
        </div>
      </section>

      <section className="kg-step">
        <h4>
          <span className="kg-num">2</span> Apify 토큰 받기{" "}
          <span className="kg-sub">처음 많이 받기용</span>
        </h4>
        <ol>
          <li>
            <a
              href="https://console.apify.com/sign-up"
              target="_blank"
              rel="noopener noreferrer"
            >
              Apify
            </a>
            에 가입해요. 구글 계정으로 가입할 수 있고 카드는 필요 없어요. 무료
            플랜에는 매달 $5 크레딧이 들어와요.
          </li>
          <li>
            <a
              href="https://console.apify.com/settings/integrations"
              target="_blank"
              rel="noopener noreferrer"
            >
              Settings → API &amp; Integrations
            </a>{" "}
            화면을 열어요.
          </li>
          <li>
            <b>Personal API tokens</b>에 있는 토큰 옆의 복사 버튼을 눌러요.{" "}
            <b>apify_api_</b>로 시작하는 글자예요.
          </li>
        </ol>
        <div className="kg-mock">
          <div className="kg-mock-tabs">
            <span>Account</span>
            <span>Billing</span>
            <span className="on">API &amp; Integrations</span>
            <span>Security</span>
          </div>
          <div className="kg-mock-title">Personal API tokens</div>
          <div className="kg-mock-row">
            <span className="kg-mock-val">apify_api_••••••••••••••••••••</span>
            <span className="kg-mock-btn">복사</span>
          </div>
        </div>
      </section>

      <section className="kg-step">
        <h4>
          <span className="kg-num">3</span> 키 넣기
        </h4>
        <ol>
          <li>
            이 창의 <b>← 키 설정으로</b>를 눌러 돌아가요.
          </li>
          <li>첫 칸에 Looter 키, 둘째 칸에 Apify 토큰을 붙여 넣어요.</li>
          <li>
            <b>저장</b>을 누르면 키가 맞는지 바로 확인해요(10초쯤 걸려요). 모두
            ✅가 나오면 준비가 끝난 거예요. ❌가 나오면 옆에 적힌 안내대로 고친
            다음 다시 저장해요.
          </li>
        </ol>
        <div className="kg-tip">
          아래 두 칸(한 달 Apify 예산, 한 번 실행 상한)은 Apify 비용을 막아 주는
          안전장치예요. 처음에는 그대로 두세요.
        </div>
      </section>

      <section className="kg-step">
        <h4>
          <span className="kg-num">?</span> ❌가 나올 때
        </h4>
        <ul>
          <li>
            <b>&quot;아직 구독하지 않았어요&quot;</b>: 키는 맞는데 그 RapidAPI
            계정에 Instagram Looter Basic 구독이 안 되어 있어요. 1번의 요금제
            페이지에서 <b>Start Free Plan</b>을 다시 눌러 주세요. RapidAPI
            계정이 여러 개면 키를 복사한 계정과 구독한 계정이 같은지도 봐
            주세요.
          </li>
          <li>
            <b>&quot;키가 맞지 않아요&quot;</b>: 앞뒤 빈칸 없이 긴 글자 전체를
            다시 복사해 붙여 넣어요.
          </li>
          <li>
            <b>&quot;이번 달 한도를 다 쓴 키&quot;</b>: 무료 150회를 다 썼어요.
            다음 달에 다시 채워지거나, 다른 계정 키를 쉼표로 하나 더 넣으면
            돼요.
          </li>
        </ul>
      </section>

      <button
        type="button"
        className="btn btn-add cfg-save kg-back"
        onClick={onBack}
      >
        ← 키 설정으로 돌아가기
      </button>
    </div>
  );
}
