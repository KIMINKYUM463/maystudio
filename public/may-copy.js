/*
 * 휴대폰 「메이」 즐겨찾기가 쿠팡 숙소 페이지에서 불러오는 스크립트 (메이 12/13 「휴대폰에서도 침대 사진이 들어와야」).
 * 즐겨찾기에는 이 파일을 부르는 한 줄만 있어서, 여기를 고치면 수강생이 즐겨찾기를 다시 만들 필요가 없다.
 *
 * 하는 일: 이 페이지 내용 + 객실 목록(방 이름·가격·방 사진)을 모아 「메이스튜디오로 복사하기」 버튼으로 복사한다.
 * 쿠팡은 날짜가 있어야 객실 목록이 뜨고, 그 날짜에 방이 다 차 있으면 목록이 비어 있다 → 같은 페이지를 다른 날짜로
 * 안 보이는 창(iframe)에 열어 방이 있는 날짜를 찾는다(컴퓨터 도우미와 같은 날짜 규칙: 1주 뒤 평일, 성인 2명).
 * 쿠팡 휴대폰 화면은 방마다 사진이 1장이라 방마다 1장씩 모은다.
 */
(() => {
  const MARK = "MAYCOPY1";
  if (!/coupang\.com$/.test(location.hostname)) {
    alert("쿠팡 숙소 페이지에서 눌러 주세요");
    return;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  document.getElementById("may-copy")?.remove();
  const b = document.createElement("button");
  b.id = "may-copy";
  b.style.cssText =
    "position:fixed;z-index:2147483647;left:16px;right:16px;bottom:24px;padding:18px;font-size:18px;font-weight:700;background:#16a34a;color:#fff;border:0;border-radius:14px;box-shadow:0 4px 16px rgba(0,0,0,.3)";
  b.textContent = "객실 사진 찾는 중… 잠시만요";
  b.disabled = true;
  document.body.appendChild(b);

  const abs = (src) => (src && src.startsWith("//") ? "https:" + src : src || "");

  function roomsIn(doc) {
    const seen = new Set();
    return [...doc.querySelectorAll(".lodging-room-result .lodging-room")]
      .map((el) => {
        const nameEl = [".room-header__item-name", ".vendor-item-title .travel-title", ".vendor-item-title"]
          .map((q) => el.querySelector(q))
          .find(Boolean);
        const name = (nameEl?.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        const prices = [...el.querySelectorAll(".price-value__amount")]
          .map((e) => Number(e.textContent.replace(/[^\d]/g, "")))
          .filter((n) => n > 0);
        const img = el.querySelector(".room-thumbnail img") || el.querySelector("img");
        const src = abs(img?.getAttribute("src") || img?.getAttribute("data-src") || "");
        const detail = [...el.querySelectorAll(".vendor-item-main-facility, .room-main-facilities .facility-text")]
          .map((e) => e.textContent.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join(" · ")
          .slice(0, 300);
        return { name: name.slice(0, 40), price: prices.length ? Math.min(...prices) : 0, photos: src && !/no-image/.test(src) ? [src] : [], detail };
      })
      .filter((r) => {
        // 같은 방이 한글·영문 이름으로 두 번 나올 때가 있다 → 사진이 같으면 하나만
        if (!r.name || !r.photos.length || seen.has(r.photos[0])) return false;
        seen.add(r.photos[0]);
        return true;
      })
      .slice(0, 8);
  }

  async function waitRooms(doc, scroll) {
    for (let i = 0; i < 18; i++) {
      if (scroll) doc.querySelector(".lodging-detail-rooms")?.scrollIntoView();
      const rooms = roomsIn(doc);
      if (rooms.length) return rooms;
      if (i >= 6 && doc.querySelector(".lodging-room-result.no-result")) return [];
      await sleep(700);
    }
    return [];
  }

  function stayDates(addDays) {
    const d = new Date(Date.now() + addDays * 86400000);
    while (d.getDay() === 5 || d.getDay() === 6) d.setDate(d.getDate() + 1); // 금·토 1박은 비싸서 피한다
    const out = new Date(d.getTime() + 86400000);
    const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    return `checkIn=${ymd(d)}&checkOut=${ymd(out)}&numberOfAdults=2`;
  }

  async function roomsOnOtherDate(addDays) {
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;left:-10000px;top:0;width:390px;height:844px;border:0;visibility:hidden";
    f.src = `${location.pathname}?${stayDates(addDays)}`;
    document.body.appendChild(f);
    try {
      for (let i = 0; i < 20; i++) {
        await sleep(600);
        if (f.contentDocument?.readyState === "complete") break;
      }
      return f.contentDocument ? await waitRooms(f.contentDocument, true) : [];
    } catch {
      return [];
    } finally {
      f.remove();
    }
  }

  async function collectRooms() {
    const y = window.scrollY;
    let rooms = await waitRooms(document, true);
    window.scrollTo(0, y);
    if (rooms.length) return rooms;
    const tries = [7, 11, 15, 22];
    for (const [i, days] of tries.entries()) {
      b.textContent = `빈 방이 있는 날짜 찾는 중… (${i + 1}/${tries.length})`;
      rooms = await roomsOnOtherDate(days);
      if (rooms.length) return rooms;
    }
    return [];
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const a = document.createElement("textarea");
      a.value = text;
      a.style.cssText = "position:fixed;top:0;opacity:0";
      document.body.appendChild(a);
      a.focus();
      a.select();
      const ok = document.execCommand("copy");
      a.remove();
      return ok;
    }
  }

  collectRooms()
    .catch(() => [])
    .then((rooms) => {
      const c = document.documentElement.cloneNode(true);
      c.querySelectorAll("style,svg,link,noscript,iframe,#may-copy").forEach((e) => e.remove());
      c.querySelectorAll("script").forEach((s) => {
        if (!(s.id === "travel-detail-product-data" || /json/.test(s.type))) s.remove();
      });
      if (rooms.length) {
        const tag = document.createElement("script");
        tag.type = "application/json";
        tag.id = "may-room-photos";
        tag.textContent = JSON.stringify({ rooms, phone: true });
        (c.querySelector("body") || c).appendChild(tag);
      }
      const text = MARK + JSON.stringify({ url: location.href, html: c.outerHTML });
      b.disabled = false;
      b.textContent = rooms.length ? `메이스튜디오로 복사하기 (객실 ${rooms.length}개)` : "메이스튜디오로 복사하기 (객실 사진은 못 찾았어요)";
      b.onclick = async () => {
        const ok = await copyText(text);
        b.textContent = ok ? "복사됐어요! 메이스튜디오로 돌아가 붙여 넣으세요" : "복사가 안 됐어요. 한 번 더 눌러 주세요";
      };
    });
})();
