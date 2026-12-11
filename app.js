/* Diary_YC 휴대폰 웹앱 (7단계): 로그인, 달력·목록, 쓰기·고치기·지우기, 검색.
 * 인터넷 저장소(Supabase)에 PC 프로그램과 같은 형식으로 저장한다 (diary_yc/sync.py 참고).
 * 휴대폰에서 저장한 기록은 analysis_status를 ''로 두어, PC가 동기화할 때 키워드를 뽑게 한다. */
"use strict";

const CFG = window.DIARY_CONFIG;
const KEYWORD_CATEGORIES = ["감정", "사람", "장소", "음식", "취미", "기타"];
const CAT_VAR = { 감정: "--c-emotion", 사람: "--c-person", 장소: "--c-place", 음식: "--c-food", 취미: "--c-hobby", 기타: "--c-etc" };
const TASTE_CATEGORIES = ["음식", "음악", "장소", "책·영화", "취미", "기타"];
const KIND_LABEL = { diary: "일기", taste: "취향 메모" };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const SESSION_KEY = "diary_yc_session";
const THEME_KEY = "diary_yc_theme";

const $ = (id) => document.getElementById(id);
const state = {
  entries: [],          // 서버의 지우지 않은 기록 전부
  month: null,          // 보고 있는 달 (Date, 1일)
  selected: todayStr(), // 선택한 날짜 YYYY-MM-DD
  scope: "day",
  view: "records",
  searchKind: "",
  editing: null,        // 고치는 기록 (null = 새 기록)
  edKind: "diary",
  edRating: 0,
  edSnapshot: "",
};

// ------------------------------------------------------------ 작은 도구들
function pad(n) { return String(n).padStart(2, "0"); }
function dateStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function todayStr() { return dateStr(new Date()); }
/** PC와 같은 형식: 현지 시각 'YYYY-MM-DDTHH:MM:SS' (Python isoformat(timespec="seconds")) */
function nowLocal() {
  const d = new Date();
  return `${dateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
/** '#카페 #친구, 산책' → '카페, 친구, 산책' (PC의 normalize_tags와 같게) */
function normalizeTags(text) {
  const out = [];
  for (const t of text.replace(/#/g, " ").replace(/,/g, " ").split(/\s+/)) if (t && !out.includes(t)) out.push(t);
  return out.join(", ");
}
function prettyDate(s) {
  const [y, m, d] = s.split("-").map(Number);
  return `${y}.${pad(m)}.${pad(d)} (${WEEK[new Date(y, m - 1, d).getDay()]})`;
}
function store(key, value) {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* 저장 못 해도 동작은 함 */ }
}
function load(key) { try { return localStorage.getItem(key); } catch { return null; } }

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------------ 인터넷 저장소
class AuthError extends Error {}
let session = null;        // {access, refresh, exp(ms)}
let refreshing = null;     // 동시에 여러 번 갱신하지 않도록

function saveSession(s) {
  session = { access: s.access_token, refresh: s.refresh_token, exp: Date.now() + (s.expires_in || 3600) * 1000 };
  store(SESSION_KEY, JSON.stringify(session));
}

async function http(path, { method = "GET", body, headers = {}, auth = true } = {}) {
  const h = { apikey: CFG.key, "Content-Type": "application/json", ...headers };
  if (auth) h.Authorization = `Bearer ${await accessToken()}`;
  let res;
  try {
    res = await fetch(CFG.url + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error("인터넷에 연결할 수 없어요. 연결 상태를 확인해 주세요.");
  }
  const text = await res.text();
  if (!res.ok) {
    if (path.startsWith("/auth/")) {
      throw new AuthError(path.includes("refresh_token") ? "로그인이 만료됐어요. 다시 로그인해 주세요." : "이메일 또는 비밀번호가 맞지 않아요.");
    }
    if (res.status === 401) throw new AuthError("로그인이 만료됐어요. 다시 로그인해 주세요.");
    throw new Error(`저장소 오류 (코드 ${res.status})`);
  }
  return text ? JSON.parse(text) : null;
}

async function accessToken() {
  if (!session) throw new AuthError("로그인이 필요해요.");
  if (Date.now() < session.exp - 60_000) return session.access;
  refreshing ??= http("/auth/v1/token?grant_type=refresh_token", { method: "POST", auth: false, body: { refresh_token: session.refresh } })
    .then(saveSession)
    .finally(() => (refreshing = null));
  await refreshing;
  return session.access;
}

async function signIn(email, password) {
  saveSession(await http("/auth/v1/token?grant_type=password", { method: "POST", auth: false, body: { email, password } }));
}

async function fetchEntries() {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({ select: "*", deleted: "eq.false", order: "entry_date.desc,updated_at.desc", limit: 1000, offset });
    const page = await http(`/rest/v1/entries?${q}`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function upsertEntry(row) {
  const [saved] = await http("/rest/v1/entries?on_conflict=id", {
    method: "POST", body: [row], headers: { Prefer: "resolution=merge-duplicates,return=representation" },
  });
  return saved;
}

/** 로그인 만료 등은 로그인 화면으로, 나머지는 알림으로 */
function handleError(err) {
  if (err instanceof AuthError) { logout(err.message); return; }
  toast(err.message || String(err), 4000);
}

// ------------------------------------------------------------ 화면 전환
function showLogin(msg = "") {
  $("app").hidden = true; $("editor").hidden = true; $("login").hidden = false;
  $("login-msg").textContent = msg;
}
function showApp() {
  $("login").hidden = true; $("app").hidden = false;
}
function logout(msg = "") {
  session = null; store(SESSION_KEY, null);
  state.entries = [];
  showLogin(msg);
}

async function reload(quiet = false) {
  try {
    state.entries = await fetchEntries();
    render();
    if (!quiet) toast("최신 기록을 불러왔어요.");
  } catch (err) { handleError(err); }
}

function setView(view) {
  state.view = view;
  $("view-records").hidden = view !== "records";
  $("view-search").hidden = view !== "search";
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  if (view === "search") { renderSearch(); $("search-input").focus(); }
}

// ------------------------------------------------------------ 기록 화면
function render() {
  renderCalendar();
  renderList();
  if (state.view === "search") renderSearch();
}

function renderCalendar() {
  const m = state.month, y = m.getFullYear(), mo = m.getMonth();
  $("month-title").textContent = `${y}년 ${mo + 1}월`;
  const counts = {};
  for (const e of state.entries) counts[e.entry_date] = (counts[e.entry_date] || 0) + 1;
  const start = new Date(y, mo, 1 - new Date(y, mo, 1).getDay()); // 일요일부터
  const today = todayStr();
  let html = WEEK.map((w, i) => `<div class="dow ${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("");
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const s = dateStr(d), n = counts[s] || 0, dow = d.getDay();
    const cls = ["day", d.getMonth() !== mo && "other", dow === 0 && "sun", dow === 6 && "sat",
                 s === today && "today", s === state.selected && "selected"].filter(Boolean).join(" ");
    const dots = n ? `<span class="dots">${"<i></i>".repeat(Math.min(n, 3))}</span>` : "";
    const label = `${prettyDate(s)}${s === today ? ", 오늘" : ""}${n ? `, 기록 ${n}개` : ""}`;
    html += `<button class="${cls}" data-date="${s}" aria-label="${label}"><span class="num">${d.getDate()}</span>${dots}</button>`;
    const sixthWeek = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 35);
    if (i === 34 && sixthWeek.getMonth() !== mo) break; // 6주째에 이 달 날짜가 없으면 그리지 않음
  }
  $("calendar").innerHTML = html;
}

function kwHtml(e, max = 5) {
  const kws = (e.keywords || []).slice(0, max);
  if (!kws.length) return "";
  return `<div class="kws">${kws.map(([k, c]) => `<span class="kw" style="--dot: var(${CAT_VAR[c] || "--c-etc"})">${esc(k)}</span>`).join("")}</div>`;
}

function entryCard(e, words = []) {
  const title = e.title || (e.kind === "taste" ? "(이름 없는 취향 메모)" : "(제목 없음)");
  const stars = e.kind === "taste" && e.rating ? ` · ${"★".repeat(e.rating)}` : "";
  const cat = e.kind === "taste" && e.taste_category ? ` · ${esc(e.taste_category)}` : "";
  const preview = words.length ? snippet(e.body, words) : esc(e.body);
  return `<li><button class="entry" data-id="${e.id}">
    <div class="meta"><span>${prettyDate(e.entry_date)}</span><span class="kind">${KIND_LABEL[e.kind] || "일기"}${cat}${stars}</span></div>
    <div class="title">${words.length ? highlight(title, words) : esc(title)}</div>
    ${e.body ? `<div class="preview">${preview}</div>` : ""}
    ${kwHtml(e)}
  </button></li>`;
}

function renderList() {
  let list, title;
  const m = state.month;
  if (state.scope === "day") {
    list = state.entries.filter((e) => e.entry_date === state.selected);
    title = prettyDate(state.selected);
  } else {
    const prefix = `${m.getFullYear()}-${pad(m.getMonth() + 1)}-`;
    list = state.entries.filter((e) => e.entry_date.startsWith(prefix));
    title = `${m.getFullYear()}년 ${m.getMonth() + 1}월`;
  }
  $("list-title").textContent = `${title} · ${list.length}개`;
  $("entry-list").innerHTML = list.map((e) => entryCard(e)).join("");
  $("list-empty").hidden = list.length > 0;
  $("list-empty").textContent = state.scope === "day" ? "이 날은 아직 기록이 없어요. 아래 ＋ 새로 쓰기로 남겨 보세요." : "이 달에는 기록이 없어요.";
}

function moveMonth(delta) {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + delta, 1);
  render();
}

// ------------------------------------------------------------ 검색
function searchWords() { return $("search-input").value.trim().toLowerCase().split(/\s+/).filter(Boolean); }

function highlight(text, words) {
  let html = esc(text);
  for (const w of words) {
    const re = new RegExp(esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    html = html.replace(re, (m) => `<mark>${m}</mark>`);
  }
  return html;
}
function snippet(body, words) {
  const low = body.toLowerCase();
  const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), Infinity);
  const start = at === Infinity ? 0 : Math.max(0, at - 30);
  return (start ? "…" : "") + highlight(body.slice(start, start + 140), words);
}

function renderSearch() {
  const words = searchWords();
  if (!words.length) {
    $("search-count").textContent = "제목·내용·태그·키워드에서 찾아요.";
    $("search-list").innerHTML = "";
    return;
  }
  const hits = state.entries.filter((e) => {
    if (state.searchKind && e.kind !== state.searchKind) return false;
    const hay = [e.title, e.body, e.tags, ...(e.keywords || []).map((k) => k[0])].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  $("search-count").textContent = `${hits.length}개 찾았어요`;
  $("search-list").innerHTML = hits.map((e) => entryCard(e, words)).join("");
}

// ------------------------------------------------------------ 쓰기·고치기
function editorValues() {
  return JSON.stringify([$("ed-date").value, state.edKind, $("ed-taste-cat").value, state.edRating,
    $("ed-title").value, $("ed-body").value, $("ed-tags").value]);
}

function setEdKind(kind) {
  state.edKind = kind;
  document.querySelectorAll("#ed-kind button").forEach((b) => {
    b.classList.toggle("on", b.dataset.kind === kind);
    b.setAttribute("aria-checked", b.dataset.kind === kind);
  });
  $("ed-taste").hidden = kind !== "taste";
}
function setRating(n) {
  state.edRating = n;
  document.querySelectorAll("#ed-stars button").forEach((b, i) => {
    b.classList.toggle("on", i < n);
    b.setAttribute("aria-checked", i + 1 === n);
  });
}

function renderAnalysis(e) {
  const box = $("ed-analysis");
  if (!e) { box.innerHTML = "저장하면 PC 프로그램이 다음에 동기화할 때 키워드를 뽑아요."; return; }
  const kws = e.keywords || [];
  if (!kws.length || e.analysis_status === "") {
    box.innerHTML = `<h3>자동 분류</h3>${kws.length ? kwHtml(e, 20) : ""}<p class="muted">PC 프로그램이 다음에 동기화할 때 ${kws.length ? "다시 " : ""}분류해요.</p>`;
    return;
  }
  const by = {};
  for (const [k, c] of kws) (by[c] ||= []).push(k);
  const rows = KEYWORD_CATEGORIES.filter((c) => by[c]).map((c) =>
    `<span class="kw" style="--dot: var(${CAT_VAR[c]})"><b>${c}</b> ${by[c].map(esc).join(", ")}</span>`).join("");
  const themes = (e.themes || []).length && e.analysis_status === "ai"
    ? `<ol class="themes">${e.themes.map(([t, ks]) => `<li><b>${esc(t)}</b> — ${ks.map(esc).join(", ")}</li>`).join("")}</ol>` : "";
  const summary = e.ai_summary && e.analysis_status === "ai" ? `<p class="summary">한 줄 요약: ${esc(e.ai_summary)}</p>` : "";
  box.innerHTML = `<h3>자동 분류${e.analysis_status === "ai" ? " (Claude)" : ""}</h3><div class="kws">${rows}</div>${themes}${summary}`;
}

function openEditor(entry = null) {
  state.editing = entry;
  $("editor-title").textContent = entry ? "기록 수정" : "새 기록";
  $("ed-date").value = entry ? entry.entry_date : state.selected;
  setEdKind(entry ? entry.kind : "diary");
  $("ed-taste-cat").value = entry && entry.taste_category ? entry.taste_category : TASTE_CATEGORIES[0];
  setRating(entry ? entry.rating || 0 : 0);
  $("ed-title").value = entry ? entry.title : "";
  $("ed-body").value = entry ? entry.body : "";
  $("ed-tags").value = entry && entry.tags ? entry.tags.split(",").map((t) => "#" + t.trim()).join(" ") : "";
  $("ed-delete").hidden = !entry;
  renderAnalysis(entry);
  state.edSnapshot = editorValues();
  $("editor").hidden = false;
  $("editor").scrollTop = 0;
  history.pushState({ editor: true }, ""); // 휴대폰 '뒤로' 버튼으로 닫히도록
  if (!entry) $("ed-body").focus();
}

function closeEditor(force = false) {
  if ($("editor").hidden) return true;
  if (!force && editorValues() !== state.edSnapshot && !confirm("쓰던 내용을 저장하지 않고 닫을까요?")) return false;
  $("editor").hidden = true;
  state.editing = null;
  return true;
}
function requestClose() {
  // 열 때 쌓은 기록을 되돌리면 popstate에서 닫는다
  if (history.state && history.state.editor) history.back(); else closeEditor();
}

async function saveEditor() {
  const title = $("ed-title").value.trim(), body = $("ed-body").value.trim();
  if (!title && !body) { toast("제목이나 내용 중 하나는 적어 주세요."); return; }
  const date = $("ed-date").value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast("날짜를 골라 주세요."); return; }
  const now = nowLocal(), old = state.editing, taste = state.edKind === "taste";
  const row = {
    id: old ? old.id : crypto.randomUUID(),
    entry_date: date, kind: state.edKind, title, body,
    taste_category: taste ? $("ed-taste-cat").value : "",
    rating: taste ? state.edRating : 0,
    tags: normalizeTags($("ed-tags").value),
    created_at: old ? old.created_at : now,
    updated_at: now,
    // 내용이 바뀌었으니 PC가 다시 분류하도록 표시 (그전까지는 예전 키워드를 보여줌)
    analysis_status: "", analysis_note: "",
    ai_summary: old ? old.ai_summary : "", analyzed_at: old ? old.analyzed_at : "",
    keywords: old ? old.keywords : [], themes: old ? old.themes : [],
    deleted: false,
  };
  const btn = $("ed-save");
  btn.disabled = true;
  try {
    const saved = await upsertEntry(row);
    state.entries = [saved, ...state.entries.filter((e) => e.id !== saved.id)]
      .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.updated_at.localeCompare(a.updated_at));
    state.selected = saved.entry_date;
    const d = new Date(saved.entry_date + "T00:00:00");
    state.month = new Date(d.getFullYear(), d.getMonth(), 1);
    state.edSnapshot = editorValues();
    requestClose();
    render();
    toast("저장했어요.");
  } catch (err) { handleError(err); } finally { btn.disabled = false; }
}

async function deleteEditor() {
  const e = state.editing;
  if (!e || !confirm(`'${e.title || prettyDate(e.entry_date)}' 기록을 지울까요?\nPC에서도 지워지고, 되돌릴 수 없어요.`)) return;
  try {
    // PC와 같은 방식: 내용을 비우고 '지움' 표시만 남긴다
    await upsertEntry({ id: e.id, deleted: true, updated_at: nowLocal(), title: "", body: "", tags: "",
                        ai_summary: "", keywords: [], themes: [] });
    state.entries = state.entries.filter((x) => x.id !== e.id);
    state.edSnapshot = editorValues();
    requestClose();
    render();
    toast("지웠어요.");
  } catch (err) { handleError(err); }
}

// ------------------------------------------------------------ 테마
function applyTheme(t) {
  const dark = t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#191d20" : "#37506A";
}

// ------------------------------------------------------------ 시작
function bind() {
  $("login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("login-btn");
    btn.disabled = true; $("login-msg").textContent = "로그인하는 중…";
    try {
      await signIn($("login-email").value.trim(), $("login-pw").value);
      $("login-pw").value = "";
      $("login-msg").textContent = "";
      showApp();
      await reload(true);
    } catch (err) {
      $("login-msg").textContent = err.message;
    } finally { btn.disabled = false; }
  });

  $("btn-refresh").onclick = () => reload();
  $("btn-logout").onclick = () => { if (confirm("로그아웃할까요? 기록은 인터넷 저장소에 그대로 있어요.")) logout(); };
  $("btn-theme").onclick = () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    store(THEME_KEY, next); applyTheme(next);
  };
  $("prev-month").onclick = () => moveMonth(-1);
  $("next-month").onclick = () => moveMonth(1);
  $("month-title").onclick = () => {
    const t = new Date();
    state.month = new Date(t.getFullYear(), t.getMonth(), 1);
    state.selected = todayStr();
    render();
  };
  $("calendar").addEventListener("click", (ev) => {
    const b = ev.target.closest(".day");
    if (!b) return;
    state.selected = b.dataset.date;
    const [y, m] = b.dataset.date.split("-").map(Number);
    state.month = new Date(y, m - 1, 1);
    render();
  });
  document.querySelectorAll("#view-records .seg button").forEach((b) => b.onclick = () => {
    state.scope = b.dataset.scope;
    document.querySelectorAll("#view-records .seg button").forEach((x) => x.classList.toggle("on", x === b));
    renderList();
  });
  for (const list of [$("entry-list"), $("search-list")]) {
    list.addEventListener("click", (ev) => {
      const b = ev.target.closest(".entry");
      if (b) openEditor(state.entries.find((e) => e.id === b.dataset.id));
    });
  }
  document.querySelectorAll(".tabbar button").forEach((b) => b.onclick = () => setView(b.dataset.view));
  $("search-input").addEventListener("input", renderSearch);
  document.querySelectorAll("#search-kind button").forEach((b) => b.onclick = () => {
    state.searchKind = b.dataset.kind;
    document.querySelectorAll("#search-kind button").forEach((x) => x.classList.toggle("on", x === b));
    renderSearch();
  });
  $("btn-new").onclick = () => openEditor(null);

  $("ed-taste-cat").innerHTML = TASTE_CATEGORIES.map((c) => `<option>${c}</option>`).join("");
  $("ed-stars").innerHTML = [1, 2, 3, 4, 5].map((n) => `<button role="radio" aria-label="별 ${n}개">★</button>`).join("");
  document.querySelectorAll("#ed-stars button").forEach((b, i) => b.onclick = () => setRating(state.edRating === i + 1 ? 0 : i + 1));
  document.querySelectorAll("#ed-kind button").forEach((b) => b.onclick = () => setEdKind(b.dataset.kind));
  $("ed-close").onclick = requestClose;
  $("ed-save").onclick = saveEditor;
  $("ed-delete").onclick = deleteEditor;
  window.addEventListener("popstate", () => {
    if (!$("editor").hidden && !closeEditor()) history.pushState({ editor: true }, ""); // 취소하면 다시 열린 상태로
  });
  // 다른 앱에 갔다 오면(PC에서 썼을 수도 있으니) 새로 불러온다
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && session && $("editor").hidden) reload(true);
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(load(THEME_KEY)));
}

function start() {
  applyTheme(load(THEME_KEY));
  const t = new Date();
  state.month = new Date(t.getFullYear(), t.getMonth(), 1);
  bind();
  try { session = JSON.parse(load(SESSION_KEY) || "null"); } catch { session = null; }
  if (!session) { showLogin(); return; }
  showApp();
  reload(true);
}

start();
