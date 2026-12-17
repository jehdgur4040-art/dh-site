/* DH 현재 매물 (12/17)
   - data/listings.json 의 매물을 아파트·상가·다가구 화면에 지도 + 목록으로 보여줘요.
   - 지도를 멀리 보면 대전 5개 구마다 매물 개수, 가까이 보면 단지(아파트)나 매물 위치가 나와요.
   - 매물 관리(manage.html)를 연 기기에서는 사이트에 올리기 전 매물도 미리 보여요. */
(() => {
const NAVER_KEY_ID = "yslpr2jj6y";
const GU = [
  { n: "유성구", lat: 36.395, lng: 127.320, sx: 125, sy: 140 },
  { n: "대덕구", lat: 36.412, lng: 127.432, sx: 282, sy: 108 },
  { n: "서구",   lat: 36.312, lng: 127.372, sx: 188, sy: 292 },
  { n: "중구",   lat: 36.290, lng: 127.420, sx: 272, sy: 300 },
  { n: "동구",   lat: 36.332, lng: 127.472, sx: 345, sy: 262 },
];
const CAT = { apt: "아파트", shop: "상가", house: "다가구" };
const DEAL = { sale: "매매", jeonse: "전세", monthly: "월세" };
const TOURS = { "엘드수목토": "tour.html" };
const PIN_ZOOM = 13;

const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => (v === "" || v == null || isNaN(+v)) ? null : +v;
const won = m => { m = Math.round(+m || 0); const e = Math.floor(m / 10000), r = m % 10000; return e ? `${e}억${r ? " " + r.toLocaleString() : ""}` : `${r.toLocaleString()}만`; };
const shortWon = m => m >= 10000 ? (m / 10000).toFixed(m % 10000 ? 1 : 0).replace(/\.0$/, "") + "억" : (+m).toLocaleString();
function priceText(l) {
  if (l.deal === "sale") return won(l.price);
  if (l.deal === "jeonse") return won(l.deposit);
  return `${won(l.deposit)} / 월 ${(+l.rent || 0).toLocaleString()}만`;
}
function priceShort(l) {
  if (l.deal === "sale") return "매 " + shortWon(+l.price || 0);
  if (l.deal === "jeonse") return "전 " + shortWon(+l.deposit || 0);
  return `월 ${shortWon(+l.deposit || 0)}/${(+l.rent || 0).toLocaleString()}`;
}
const guOf = l => l.gu || (GU.find(g => (l.addr || "").includes(g.n === "서구" ? " 서구" : g.n)) || {}).n || "";
const placeText = l => [l.gu, l.dong].filter(Boolean).join(" ") + (l.cat === "apt" && l.apt ? ` · ${l.apt}${l.bldg ? " " + l.bldg + "동" : ""}` : "");
const PFX = { apt: "A", shop: "S", house: "H" };
// 매물번호: 아파트 A-0001, 상가 S-0001, 다가구 H-0001
function nextNo(items, cat) { const p = PFX[cat], n = Math.max(0, ...(items || []).filter(x => (x.no || "").startsWith(p + "-")).map(x => +x.no.slice(2) || 0)); return `${p}-${String(n + 1).padStart(4, "0")}`; }
function subText(l) {
  const a = [];
  if (num(l.area)) a.push(`전용 ${(+l.area).toFixed(+l.area % 1 ? 1 : 0)}㎡`);
  if (l.floor) a.push(`${l.floor}층${l.floors ? "/" + l.floors + "층" : ""}`);
  if (l.cat === "house" && l.units) a.push(`${l.units}가구`);
  if (l.cat === "shop" && l.use) a.push(l.use);
  return a.join(" · ");
}

/* ---------- 저장소 (이 기기의 작업본) ---------- */
function idb(mode, fn) {
  return new Promise((res, rej) => {
    if (!window.indexedDB) return res(null);
    const r = indexedDB.open("dh-listings", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => { const tx = r.result.transaction("kv", mode); const q = fn(tx.objectStore("kv")); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); };
    r.onerror = () => rej(r.error);
  });
}
const store = { get: k => idb("readonly", s => s.get(k)), set: (k, v) => idb("readwrite", s => s.put(v, k)), del: k => idb("readwrite", s => s.delete(k)) };
// 매물 올리기 버튼: 개업 전에는 늘 보여요. 매물 관리 설정에서 끌 수 있어요(dh-admin=0).
const showAdd = () => { try { return localStorage.getItem("dh-admin") !== "0"; } catch { return true; } };
const isAdmin = () => { try { return localStorage.getItem("dh-admin") === "1"; } catch { return false; } };

async function loadPublic() {
  try { const r = await fetch("data/listings.json?t=" + Date.now(), { cache: "no-store" }); if (r.ok) return await r.json(); } catch {}
  return { office: {}, items: [] };
}
function fillNos(d) { for (const l of d.items || []) if (!l.no) l.no = nextNo(d.items, l.cat); return d; }
async function load() {
  const pub = fillNos(await loadPublic());
  if (isAdmin()) { try { const w = await store.get("work"); if (w && w.items) return { data: fillNos(w), preview: true, pub }; } catch {} }
  return { data: pub, preview: false, pub };
}
// 같은 종류에 진짜 매물이 하나라도 있으면 예시 매물은 숨겨요.
function visible(items, cat) {
  const a = (items || []).filter(l => l.cat === cat && l.status !== "done" && l.status !== "hidden");
  return a.some(l => !l.sample) ? a.filter(l => !l.sample) : a;
}

/* ---------- 네이버 지도 ---------- */
let NP = null; const failCbs = new Set(), boardsAll = [];
// 네이버 지도 파일을 못 받으면(잠깐 끊김 등) 두 번 더 다시 받아요.
function naverReady() {
  if (NP) return NP;
  NP = new Promise((res, rej) => {
    if (window.naver && naver.maps && naver.maps.Map) return res(naver.maps);
    if (location.protocol === "file:") return rej(new Error("파일로 열면 지도를 못 써요"));
    window.navermap_authFailure = () => { const e = new Error("인증 오류"); rej(e); failCbs.forEach(f => f(e)); };
    let tries = 0, done = false;
    const timer = setTimeout(() => { if (!done) { done = true; rej(new Error("시간 초과")); } }, 25000);
    const load = () => {
      const s = document.createElement("script");
      s.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(NAVER_KEY_ID)}&submodules=geocoder${tries ? "&r=" + Date.now() : ""}`;
      s.onload = () => { const ok = () => { if (done) return; done = true; clearTimeout(timer); res(naver.maps); }; if (naver.maps.Service && naver.maps.Service.geocode) ok(); else { naver.maps.onJSContentLoaded = ok; setTimeout(ok, 4000); } };
      s.onerror = () => { s.remove(); if (done) return; if (++tries <= 2) setTimeout(load, 1200 * tries); else { done = true; clearTimeout(timer); rej(new Error("연결 오류")); } };
      document.head.append(s);
    };
    load();
  });
  return NP;
}
function retryMaps() { NP = null; boardsAll.forEach(b => { b.drawSketch = null; b.$(".lx-map").innerHTML = `<div class="msg">지도를 다시 불러오는 중…</div>`; b.initMap(); }); }
function geoCache() { try { return JSON.parse(localStorage.getItem("geo") || "{}"); } catch { return {}; } }
async function geocode(addr) {
  if (!addr) return null;
  const c = geoCache(); if (c[addr]) return { lat: c[addr][0], lng: c[addr][1] };
  const N = await naverReady();
  if (!N.Service || !N.Service.geocode) return null;
  const r = await new Promise(res => {
    try { N.Service.geocode({ query: addr }, (st, rs) => { const a = st === N.Service.Status.OK && rs && rs.v2 && rs.v2.addresses && rs.v2.addresses[0]; res(a || null); }); } catch { res(null); }
  });
  if (!r) return null;
  const out = { lat: +r.y, lng: +r.x, road: r.roadAddress, jibun: r.jibunAddress, el: r.addressElements };
  c[addr] = [out.lat, out.lng]; try { localStorage.setItem("geo", JSON.stringify(c)); } catch {}
  return out;
}
const hash = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return h; };
async function locate(l) {
  if (num(l.lat) && num(l.lng)) return [+l.lat, +l.lng];
  try { const g = await geocode(l.addr); if (g) return [g.lat, g.lng]; } catch {}
  const g = GU.find(x => x.n === guOf(l)); if (!g) return null;
  const h = hash(l.id); return [g.lat + ((h % 100) / 100 - .5) * .02, g.lng + (((h >> 8) % 100) / 100 - .5) * .025];
}

/* ---------- 상세 보기 ---------- */
function rows(l) {
  const r = [], add = (k, v) => { if (v !== "" && v != null && v !== false) r.push([k, v]); };
  add("매물번호", l.no);
  add("거래 형태", DEAL[l.deal]);
  if (l.deal === "sale") add("매매가", won(l.price));
  else { add("보증금", won(l.deposit)); if (l.deal === "monthly") add("월세", (+l.rent || 0).toLocaleString() + "만원"); }
  if (l.cat === "shop" && num(l.premium) != null) add("권리금", +l.premium ? won(l.premium) : "없음");
  add("관리비", num(l.mgmt) != null ? `월 ${(+l.mgmt).toLocaleString()}만원` : "");
  if (l.cat === "apt") { add("단지", l.apt); add("동", l.bldg ? l.bldg + "동" : ""); }
  if (l.cat === "shop") add("용도 · 업종", l.use);
  if (l.cat === "house") { add("유형", l.htype); add("대지면적", num(l.land) ? l.land + "㎡" : ""); add("연면적", num(l.gfa) ? l.gfa + "㎡" : ""); add("가구 수", l.units ? l.units + "가구" : ""); add("월 임대수입", num(l.income) ? `${(+l.income).toLocaleString()}만원` : ""); add("보증금 합계", num(l.depTotal) ? won(l.depTotal) : ""); }
  add("전용면적", num(l.area) ? l.area + "㎡" : "");
  add(l.cat === "apt" ? "공급면적" : "계약면적", num(l.area2) ? l.area2 + "㎡" : "");
  add(l.floor ? "해당층 / 총층" : "총 층수", l.floor ? `${l.floor}층 / ${l.floors || "-"}층` : l.floors ? `${l.floors}층` : "");
  add("방 / 욕실", l.rooms || l.baths ? `${l.rooms || 0}개 / ${l.baths || 0}개` : "");
  add("방향", l.dir ? `${l.dir}${l.dirBase ? ` (${l.dirBase} 기준)` : ""}` : "");
  add("주차", l.parking);
  add("사용승인일", l.approved);
  add("입주 가능일", l.moveIn);
  add("엘리베이터", l.elev);
  return r;
}
function officeHTML(o = {}) {
  const v = x => x ? esc(x) : "개설등록 후 기재";
  return `<div class="of"><b>중개사무소</b> ${v(o.name)} · 대표 ${v(o.person)} · 등록번호 ${v(o.regNo)}<br>소재지 ${v(o.addr)} · 연락처 ${v(o.tel)}</div>`;
}
let dlg = null;
function openDetail(l, office) {
  dlg?.remove();
  const ph = (l.photos || []).filter(Boolean); let i = 0;
  dlg = document.createElement("div"); dlg.className = "lxd"; dlg.setAttribute("role", "dialog"); dlg.setAttribute("aria-modal", "true"); dlg.setAttribute("aria-label", l.title || "매물");
  const tour = l.cat === "apt" && TOURS[l.apt];
  dlg.innerHTML = `<div class="bx">
    <button class="x" type="button" aria-label="닫기">×</button>
    <div class="gal">${ph.length ? `<div class="im" role="img" aria-label="매물 사진"></div>${ph.length > 1 ? `<button class="nv l" type="button" aria-label="이전 사진">‹</button><button class="nv r" type="button" aria-label="다음 사진">›</button>` : ""}<div class="th">${ph.map((p, k) => `<button type="button" data-k="${k}" aria-label="사진 ${k + 1}" style="background-image:url('${esc(p)}')"></button>`).join("")}</div>` : `<div class="nf">사진 준비 중</div>`}</div>
    <div class="in">
      <div class="lc" style="all:unset"><div class="tg" style="display:flex;gap:6px"><span class="dl ${esc(l.deal)}">${DEAL[l.deal] || ""}</span><span class="smp" style="border:0;padding:0">${CAT[l.cat]}</span>${l.no ? `<span class="no">매물번호 ${esc(l.no)}</span>` : ""}${l.sample ? `<span class="smp">예시 매물</span>` : ""}</div></div>
      <h3>${esc(l.title || "제목 없음")}</h3>
      <div class="pr">${esc(priceText(l))}</div>
      <div class="loc">${esc(placeText(l))}</div>
      ${l.desc ? `<h4>매물 설명</h4><p class="ds">${esc(l.desc)}</p>` : ""}
      <h4>매물 정보</h4>
      <dl>${rows(l).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      <div class="acts">
        <a class="go" href="index.html#contact" data-act="ask">이 매물 상담하기 →</a>
        ${l.cat === "apt" && l.apt ? `<a href="apt.html" data-act="trade">이 단지 실거래가</a>` : ""}
        ${tour ? `<a href="${esc(tour)}">3D 하우스 투어</a>` : ""}
        <button type="button" data-act="copy">링크 복사</button>
        ${showAdd() ? `<a href="manage.html?edit=${encodeURIComponent(l.id)}">수정</a><a href="manage.html?del=${encodeURIComponent(l.id)}" style="color:#9a3b2c">삭제</a>` : ""}
      </div>
      ${officeHTML(office)}
      ${l.sample ? `<p class="lx-note" style="margin:0">연습용 예시 매물이에요. 실제로 거래할 수 있는 매물이 아니에요.</p>` : ""}
    </div></div>`;
  const im = dlg.querySelector(".im"), th = [...dlg.querySelectorAll(".th button")];
  const go = k => { if (!ph.length) return; i = (k + ph.length) % ph.length; im.style.backgroundImage = `url('${ph[i].replace(/'/g, "%27")}')`; th.forEach((b, j) => b.classList.toggle("on", j === i)); };
  go(0);
  const close = () => { dlg?.remove(); dlg = null; document.removeEventListener("keydown", key); last?.focus?.(); };
  const key = e => { if (e.key === "Escape") close(); if (e.key === "ArrowLeft") go(i - 1); if (e.key === "ArrowRight") go(i + 1); };
  const last = document.activeElement;
  document.addEventListener("keydown", key);
  dlg.addEventListener("click", e => {
    if (e.target === dlg || e.target.closest(".x")) return close();
    if (e.target.closest(".nv.l")) return go(i - 1);
    if (e.target.closest(".nv.r")) return go(i + 1);
    const t = e.target.closest(".th button"); if (t) return go(+t.dataset.k);
    const a = e.target.closest("[data-act]"); if (!a) return;
    if (a.dataset.act === "ask") { e.preventDefault(); ask(l); close(); }
    if (a.dataset.act === "trade") { try { sessionStorage.setItem("pick", l.apt); } catch {} }
    if (a.dataset.act === "copy") { const u = new URL(location.href); u.search = "?l=" + encodeURIComponent(l.id); u.hash = l.cat; navigator.clipboard?.writeText(u.href).then(() => { a.textContent = "복사했어요"; }, () => prompt("이 주소를 복사하세요", u.href)); }
  });
  let sx = null; im?.addEventListener("touchstart", e => { sx = e.touches[0].clientX; }, { passive: true });
  im?.addEventListener("touchend", e => { if (sx == null) return; const d = e.changedTouches[0].clientX - sx; if (Math.abs(d) > 40) go(i + (d < 0 ? 1 : -1)); sx = null; });
  document.body.append(dlg); dlg.querySelector(".x").focus();
}
function ask(l) {
  const rentK = l.deal === "jeonse" ? "전세를 구해요" : "월세를 구해요";
  const kind = l.cat === "shop" ? "상가를 구해요" : l.cat === "house" ? (l.deal === "sale" ? "다가구를 사고 싶어요" : rentK) : l.deal === "sale" ? "집을 사고 싶어요 (매수)" : rentK;
  const msg = `[매물번호 ${l.no || l.id}] ${l.title || ""} (${l.deal === "monthly" ? "월세 보증금" : DEAL[l.deal]} ${priceText(l)}) 문의드려요.`;
  if (window.dhAsk) { window.dhAsk({ cat: l.cat, kind, msg, apt: l.apt, deal: l.deal }); return; }
  const k = document.querySelector("#kind");
  if (!k) { try { sessionStorage.setItem("askListing", JSON.stringify({ cat: l.cat, kind, msg, apt: l.apt, deal: l.deal })); } catch {} location.href = "index.html#contact"; return; }
  if (![...k.options].some(o => o.text === kind)) k.add(new Option(kind)); k.value = kind;
  const m = document.querySelector("#msg"); if (m) m.value = msg;
  const a = document.querySelector("#apt"); if (a && l.apt && [...a.options].some(o => o.text === l.apt)) a.value = l.apt;
  location.hash = "contact";
}

/* ---------- 지도 + 목록 한 칸 ---------- */
const COPY = {
  apt: ["DH 아파트 매물", "지도를 멀리 보면 구마다, 가까이 보면 단지 위에 매물 개수가 떠요. 단지를 누르면 그 단지 매물만 보여요."],
  shop: ["DH 상가 매물", "대전 서구·유성구·중구·동구·대덕구, 구마다 매물이 몇 개인지 지도에 보여요. 구를 누르면 그 구 매물만 보여요."],
  house: ["DH 다가구 매물", "건물 매매와 방 전세·월세를 함께 올려요. 구를 누르면 그 구 매물만 보여요."],
};
class Board {
  constructor(el, ctx) {
    this.el = el; this.cat = el.dataset.cat; this.ctx = ctx; this.deal = ""; this.gu = ""; this.pick = ""; this.map = null; this.marks = []; this.pos = {};
    const [ey, lead] = COPY[this.cat];
    el.innerHTML = `<div class="w">
      <p class="eyebrow">LISTINGS · ${esc(ey)}</p>
      <div class="lx-head"><h2>현재 매물<small data-n></small></h2>${showAdd() ? `<a class="lx-add" href="manage.html?cat=${this.cat}&new=1">＋ ${CAT[this.cat]} 매물 올리기</a>` : ""}</div>
      <p class="hint" style="margin:-6px 0 18px">${esc(lead)}</p>
      <div data-note></div>
      <div class="lx-bar"><div class="lx-deal" role="group" aria-label="거래 형태"></div><div class="lx-gu" role="group" aria-label="구"></div><input class="lx-q" type="search" placeholder="매물번호 · 단지 · 동 검색" aria-label="매물 검색"></div>
      <div class="lx-body"><div class="lx-map"><div class="msg">지도를 불러오는 중…</div></div><div class="lx-list" aria-live="polite"></div></div>
    </div>`;
    this.$ = s => el.querySelector(s);
    this.$(".lx-deal").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; this.deal = b.dataset.d; this.pick = ""; this.render(true); });
    this.$(".lx-gu").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; this.setGu(b.dataset.g === this.gu ? "" : b.dataset.g); });
    this.$(".lx-list").addEventListener("click", e => {
      if (e.target.closest("[data-clear]")) { this.pick = ""; this.gu = ""; this.render(true); return; }
      const c = e.target.closest(".lc"); if (!c) return; const l = this.items().find(x => x.id === c.dataset.id); if (l) openDetail(l, this.ctx.data.office);
    });
    this.q = ""; this.$(".lx-q").addEventListener("input", e => { this.q = e.target.value.trim().toLowerCase(); this.pick = ""; this.render(true); });
    this.$(".lx-list").addEventListener("mouseover", e => { const c = e.target.closest(".lc"); if (c) this.hl(c.dataset.id); });
    const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); this.initMap(); } });
    io.observe(this.$(".lx-map"));
    this.render(false);
  }
  all() { return visible(this.ctx.data.items, this.cat); }
  items() { const q = this.q; return this.all().filter(l => (!this.deal || l.deal === this.deal) && (!q || [l.no, l.title, l.apt, l.dong, l.gu].some(v => String(v || "").toLowerCase().includes(q)))); }
  key(l) { return this.cat === "apt" && l.apt ? "a:" + l.apt : "p:" + (this.pos[l.id] || []).map(v => v.toFixed(4)).join(","); }
  shown() { return this.items().filter(l => (!this.gu || guOf(l) === this.gu) && (!this.pick || this.key(l) === this.pick)); }
  setGu(g) { this.gu = g; this.pick = ""; this.render(true); this.fly(); }
  render(redrawMap) {
    const all = this.all(), its = this.items();
    this.$("[data-n]").textContent = all.length ? `${all.length}건` : "";
    const note = [];
    if (this.ctx.preview) note.push(`이 기기에서만 보이는 미리보기예요. 사이트에 올리기 전 매물도 함께 보여요. <a href="manage.html">매물 관리 →</a>`);
    if (all.some(l => l.sample)) note.push("개업 준비 중이라 지금 보이는 매물은 화면 확인용 예시예요. 실제 매물이 올라오면 예시는 저절로 사라져요.");
    this.$("[data-note]").innerHTML = note.map(t => `<p class="lx-note">${t}</p>`).join("");
    const dc = d => all.filter(l => !d || l.deal === d).length;
    this.$(".lx-deal").innerHTML = [["", "전체"], ["sale", "매매"], ["jeonse", "전세"], ["monthly", "월세"]].map(([d, t]) => `<button type="button" data-d="${d}" aria-pressed="${this.deal === d}">${t}<i>${dc(d)}</i></button>`).join("");
    this.$(".lx-gu").innerHTML = GU.map(g => { const n = its.filter(l => guOf(l) === g.n).length; return `<button type="button" data-g="${g.n}" aria-pressed="${this.gu === g.n}" class="${n ? "" : "zero"}">${g.n}<i>${n}</i></button>`; }).join("");
    const sh = this.shown();
    let head = "";
    if (this.pick || this.gu) {
      const nm = this.pick.startsWith("a:") ? this.pick.slice(2) : this.pick ? "이 위치" : this.gu;
      head = `<div class="lx-crumb">${esc(nm)} 매물 ${sh.length}건 <button type="button" data-clear>전체 보기</button></div>`;
    }
    this.$(".lx-list").innerHTML = head + (sh.length ? sh.map(l => `<button type="button" class="lc" data-id="${esc(l.id)}">
        <span class="ph" style="${l.photos && l.photos[0] ? `background-image:url('${esc(l.photos[0])}')` : ""}">${(l.photos || []).length > 1 ? `<em>${l.photos.length}장</em>` : ""}</span>
        <span class="tx"><span class="tg"><span class="dl ${esc(l.deal)}">${DEAL[l.deal]}</span>${l.no ? `<span class="no">${esc(l.no)}</span>` : ""}${l.sample ? `<span class="smp">예시</span>` : ""}</span>
        <span class="pr">${esc(priceText(l))}</span><span class="ti">${esc(l.title || "")}</span><span class="sb">${esc([placeText(l), subText(l)].filter(Boolean).join(" · "))}</span></span></button>`).join("")
      : `<div class="lx-empty">${all.length ? "조건에 맞는 매물이 없어요." : `아직 올라온 ${CAT[this.cat]} 매물이 없어요.`}</div>`);
    if (redrawMap) this.draw();
  }
  hl(id) { const l = this.items().find(x => x.id === id); if (!l || !this.map) return; const k = this.key(l); this.marks.forEach(m => m.k && m.el && m.el.classList.toggle("on", m.k === k)); }

  async initMap() {
    const box = this.$(".lx-map");
    try {
      const N = await naverReady(); this.N = N;
      await Promise.all(this.all().map(async l => { this.pos[l.id] = await locate(l); }));
      box.innerHTML = `<div class="lx-mapin"></div>`;
      const inner = box.firstChild;
      this.map = new N.Map(inner, { center: new N.LatLng(36.345, 127.395), zoom: 11, minZoom: 9, zoomControl: true, zoomControlOptions: { position: N.Position.TOP_RIGHT, style: N.ZoomControlStyle.SMALL }, mapDataControl: false, scaleControl: false });
      failCbs.add(() => this.sketch("인증 오류"));
      N.Event.addListener(this.map, "zoom_changed", () => this.draw());
      let rw = 0, rh = 0;
      new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (w && h && (w !== rw || h !== rh)) { rw = w; rh = h; this.map.setSize(new N.Size(w, h)); } }).observe(box);
      this.fit();
      this.draw();
    } catch (e) { console.warn(e); this.sketch(e && e.message); }
  }
  fit() {
    if (!this.map) return; const N = this.N;
    const ps = this.items().map(l => this.pos[l.id]).filter(Boolean);
    const gus = new Set(this.items().map(guOf));
    if (ps.length && gus.size === 1) {
      const b = new N.LatLngBounds(new N.LatLng(...ps[0]), new N.LatLng(...ps[0])); ps.forEach(p => b.extend(new N.LatLng(...p)));
      if (ps.length === 1) { this.map.setCenter(b.getCenter()); this.map.setZoom(15); }
      else { this.map.fitBounds(b, { top: 70, right: 70, bottom: 70, left: 70 }); if (this.map.getZoom() > 16) this.map.setZoom(16); if (this.map.getZoom() < PIN_ZOOM) this.map.setZoom(PIN_ZOOM); }
    } else this.overview();
  }
  overview() {
    const N = this.N, b = new N.LatLngBounds(new N.LatLng(GU[0].lat, GU[0].lng), new N.LatLng(GU[0].lat, GU[0].lng));
    GU.forEach(g => b.extend(new N.LatLng(g.lat, g.lng)));
    this.map.fitBounds(b, { top: 70, right: 60, bottom: 60, left: 60 });
    if (this.map.getZoom() >= PIN_ZOOM) this.map.setZoom(PIN_ZOOM - 1);
  }
  fly() {
    if (!this.map) { this.drawSketch?.(); return; }
    const N = this.N;
    if (!this.gu) return this.fit();
    const ps = this.items().filter(l => guOf(l) === this.gu).map(l => this.pos[l.id]).filter(Boolean);
    const g = GU.find(x => x.n === this.gu);
    if (ps.length > 1) { const b = new N.LatLngBounds(new N.LatLng(...ps[0]), new N.LatLng(...ps[0])); ps.forEach(p => b.extend(new N.LatLng(...p))); this.map.fitBounds(b, { top: 70, right: 70, bottom: 70, left: 70 }); if (this.map.getZoom() > 16) this.map.setZoom(16); if (this.map.getZoom() < PIN_ZOOM) this.map.setZoom(PIN_ZOOM); }
    else { this.map.setCenter(new N.LatLng(...(ps[0] || [g.lat, g.lng]))); this.map.setZoom(ps.length ? 15 : PIN_ZOOM); }
  }
  draw() {
    if (!this.map) { this.drawSketch?.(); return; }
    const N = this.N, map = this.map;
    this.marks.forEach(m => m.m.setMap(null)); this.marks = [];
    const its = this.items();
    if (map.getZoom() < PIN_ZOOM) {
      for (const g of GU) {
        const ls = its.filter(l => guOf(l) === g.n), c = [g.lat, g.lng];
        const m = new N.Marker({ map, position: new N.LatLng(...c), icon: { content: `<div class="gub${ls.length ? "" : " zero"}" title="${g.n} 매물 ${ls.length}건"><span><b>${g.n}</b><strong>${ls.length}</strong></span></div>`, anchor: new N.Point(0, 0) }, zIndex: ls.length ? 10 : 1 });
        N.Event.addListener(m, "click", () => this.setGu(g.n));
        this.marks.push({ m });
      }
      return;
    }
    const groups = {};
    for (const l of its) { if (!this.pos[l.id]) continue; const k = this.key(l); (groups[k] ||= { k, ls: [], p: this.pos[l.id] }).ls.push(l); }
    for (const gr of Object.values(groups)) {
      const l = gr.ls[0], name = this.cat === "apt" && l.apt ? l.apt : priceShort(l);
      const m = new N.Marker({ map, position: new N.LatLng(...gr.p), icon: { content: `<div class="cxp${this.pick === gr.k ? " on" : ""}">${esc(name)}<i>${gr.ls.length}</i></div>`, anchor: new N.Point(0, 0) }, zIndex: this.pick === gr.k ? 100 : 5 });
      N.Event.addListener(m, "click", () => { this.pick = this.pick === gr.k ? "" : gr.k; this.gu = ""; this.render(true); if (this.pick && gr.ls.length === 1) openDetail(l, this.ctx.data.office); });
      const rec = { m, k: gr.k }; this.marks.push(rec);
      setTimeout(() => { rec.el = m.getElement()?.querySelector(".cxp"); }, 0);
    }
  }
  sketch(why) {
    this.map = null;
    const box = this.$(".lx-map");
    const P = { "유성구": "M30,90 L90,30 L200,40 L225,110 L215,190 L170,215 L120,250 L60,230 L25,170 Z", "대덕구": "M200,40 L270,30 L330,60 L345,130 L300,175 L255,190 L215,190 L225,110 Z", "서구": "M120,250 L170,215 L215,190 L250,200 L245,270 L240,330 L205,385 L150,370 L130,310 Z", "중구": "M250,200 L300,175 L310,240 L300,300 L285,375 L240,385 L205,385 L240,330 L245,270 Z", "동구": "M300,175 L345,130 L385,170 L390,270 L365,360 L285,375 L300,300 L310,240 Z" };
    this.drawSketch = () => {
      const its = this.items();
      box.innerHTML = `<div class="sk"><svg viewBox="0 0 410 410" role="group" aria-label="대전 5개 구 매물 개수">${GU.map(g => { const n = its.filter(l => guOf(l) === g.n).length; return `<g data-g="${g.n}"><path d="${P[g.n]}" class="${this.gu === g.n ? "on" : ""}"><title>${g.n} 매물 ${n}건</title></path>
        <circle cx="${g.sx}" cy="${g.sy}" r="${n ? 27 : 21}" fill="${n ? "#1c1b19" : "#ffffff"}" stroke="${n ? "#c9b48a66" : "#1c1b1922"}" stroke-width="${n ? 5 : 1}" pointer-events="none"/>
        <text x="${g.sx}" y="${g.sy - 5}" font-size="10" fill="${n ? "#fff" : "#5f5a52"}">${g.n}</text><text x="${g.sx}" y="${g.sy + 13}" font-size="${n ? 17 : 13}" font-weight="600" fill="${n ? "#e2cf9f" : "#1c1b1966"}">${n}</text></g>`; }).join("")}</svg>
        <p class="cap">개략도예요. 네이버 지도를 불러오지 못해 구별 개수만 보여드려요${why ? ` (${esc(why)})` : ""}. 구를 누르면 목록이 바뀌어요. <button type="button" class="rt">네이버 지도 다시 불러오기</button></p></div>`;
      box.querySelector(".rt").onclick = retryMaps;
      box.querySelectorAll("g[data-g]").forEach(g => g.addEventListener("click", () => this.setGu(this.gu === g.dataset.g ? "" : g.dataset.g)));
    };
    this.drawSketch();
  }
}

async function boot() {
  const els = [...document.querySelectorAll(".lx[data-cat]")];
  if (!els.length) return;
  const ctx = await load();
  notifyKey = Promise.resolve((ctx.pub.notify && ctx.pub.notify.web3forms) || "");
  const boards = els.map(el => new Board(el, ctx)); boardsAll.push(...boards);
  const id = new URLSearchParams(location.search).get("l");
  const l = id && (ctx.data.items || []).find(x => x.id === id);
  if (l) setTimeout(() => openDetail(l, ctx.data.office), 300);
  // 매물 상세에서 '상담하기'로 다른 페이지에서 넘어온 경우
  try { const a = JSON.parse(sessionStorage.getItem("askListing") || "null"); if (a && window.dhAsk) { sessionStorage.removeItem("askListing"); window.dhAsk(a); } else if (a && document.querySelector("#kind")) { sessionStorage.removeItem("askListing"); const k = document.querySelector("#kind"); if (![...k.options].some(o => o.text === a.kind)) k.add(new Option(a.kind)); k.value = a.kind; const m = document.querySelector("#msg"); if (m) m.value = a.msg; } } catch {}
  return boards;
}

/* 상담 신청 → Web3Forms(무료)로 동혁님 메일에 바로 알림. 키는 data/listings.json 의 notify.web3forms (공개돼도 되는 키) */
let notifyKey = null; // 페이지를 열 때 미리 받아 둬서 '상담 신청하기'가 바로 보내지게
async function sendAsk(fields, key) {
  if (!key) key = await (notifyKey ||= loadPublic().then(d => (d.notify && d.notify.web3forms) || ""));
  if (!key) return { ok: false, why: "nokey" };
  try {
    const ac = new AbortController(); setTimeout(() => ac.abort(), 12000);
    const r = await fetch("https://api.web3forms.com/submit", { signal: ac.signal, keepalive: true, method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ access_key: key, subject: `[DH 상담] ${fields["상담 종류"] || ""} · ${fields["이름"] || ""}`, from_name: "DH 홈페이지", botcheck: false, ...fields }) });
    const j = await r.json().catch(() => ({}));
    return { ok: !!j.success, why: j.message || r.status };
  } catch (e) { return { ok: false, why: e.message }; }
}
window.DHL = { sendAsk, nextNo, NAVER_KEY_ID, GU, CAT, DEAL, esc, won, priceText, priceShort, guOf, store, loadPublic, naverReady, geocode, openDetail, rows, visible };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
