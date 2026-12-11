/* 키워드 모아보기·요약 (8단계). 계산 방식은 PC의 db.keyword_ranking / cooccurrence, summary.py, keyword_map.py와 같다. */
"use strict";

const ins = {
  kwPeriod: "all", kwKind: "", kwCat: "", kwView: "map", kwSelected: null,
  sumKind: "week", sumAnchor: todayStr(), sumBusy: new Set(), sumErrors: {},
};
const PERIOD_NAMES = { day: "일", week: "주", month: "월" };

// ------------------------------------------------------------ 날짜
function toDate(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = toDate(s); d.setDate(d.getDate() + n); return dateStr(d); }
function md(s) { const d = toDate(s); return `${d.getMonth() + 1}.${d.getDate()} (${WEEK[d.getDay()]})`; }

function bounds(kind, anchor) {
  if (kind === "day") return [anchor, anchor];
  if (kind === "week") { const s = addDays(anchor, -((toDate(anchor).getDay() + 6) % 7)); return [s, addDays(s, 6)]; } // 월요일 시작
  const d = toDate(anchor);
  return [dateStr(new Date(d.getFullYear(), d.getMonth(), 1)), dateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
}
function shiftPeriod(kind, anchor, step) {
  if (kind === "day") return addDays(anchor, step);
  if (kind === "week") return addDays(anchor, 7 * step);
  const d = toDate(anchor);
  return dateStr(new Date(d.getFullYear(), d.getMonth() + step, 1));
}
function periodLabel(kind, anchor) {
  const [s, e] = bounds(kind, anchor), d = toDate(s);
  if (kind === "day") return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
  if (kind === "week") { // 그 주의 목요일이 속한 달 기준 'n월 m주차'
    const thu = toDate(addDays(s, 3)), first = new Date(thu.getFullYear(), thu.getMonth(), 1);
    const firstThu = new Date(first); firstThu.setDate(1 + ((4 - first.getDay() + 7) % 7));
    const n = Math.round((thu - firstThu) / 864e5 / 7) + 1;
    return `${thu.getFullYear()}년 ${thu.getMonth() + 1}월 ${n}주차 · ${md(s)} ~ ${md(e)}`;
  }
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
}
function shortLabel(kind, anchor) {
  const [s] = bounds(kind, anchor), t = todayStr(), d = toDate(s);
  if (kind === "day") return s === t ? "오늘" : s === addDays(t, -1) ? "어제" : `${d.getMonth() + 1}월 ${d.getDate()}일`;
  if (kind === "week") { const [cur] = bounds("week", t); return s === cur ? "이번 주" : s === addDays(cur, -7) ? "지난주" : "이 주"; }
  return s.slice(0, 7) === t.slice(0, 7) ? "이번 달" : `${d.getMonth() + 1}월`;
}

// ------------------------------------------------------------ 키워드 계산
function entriesBetween(from, to, kind = "") {
  return state.entries.filter((e) => (!from || e.entry_date >= from) && (!to || e.entry_date <= to) && (!kind || e.kind === kind));
}
/** 자주 나온 키워드: 한 기록에 여러 번이어도 1번. 카테고리는 가장 많이 쓰인 것으로. */
function ranking(entries) {
  const per = new Map(); // keyword → {cats: Map(cat → n), n, last}
  for (const e of entries) {
    const seen = new Set();
    for (const [k, c] of e.keywords || []) {
      const key = k + "\u0000" + c;
      if (seen.has(key)) continue;
      seen.add(key);
      const m = per.get(k) || { cats: new Map(), last: "" };
      m.cats.set(c, (m.cats.get(c) || 0) + 1);
      if (e.entry_date > m.last) m.last = e.entry_date;
      per.set(k, m);
    }
  }
  const rows = [];
  for (const [keyword, m] of per) {
    let best = 0, category = "기타";
    for (const [c, n] of m.cats) if (n > best) { best = n; category = c; }
    const count = new Set(entries.filter((e) => (e.keywords || []).some(([k]) => k === keyword)).map((e) => e.id)).size;
    rows.push({ keyword, category, count, last: m.last });
  }
  return rows.sort((a, b) => b.count - a.count || b.last.localeCompare(a.last) || a.keyword.localeCompare(b.keyword));
}
/** 같은 이야기 묶음(없으면 같은 기록)에 함께 나온 키워드 쌍 → 함께 나온 기록 수 */
function pairCounts(entries) {
  const out = new Map();
  for (const e of entries) {
    const groups = (e.themes || []).length ? e.themes.map(([, ks]) => ks) : [(e.keywords || []).map(([k]) => k)];
    const pairs = new Set();
    for (const ks of groups) for (const a of ks) for (const b of ks) if (a < b) pairs.add(a + "\u0000" + b);
    for (const p of pairs) out.set(p, (out.get(p) || 0) + 1);
  }
  return out;
}

// ------------------------------------------------------------ 분포도 배치 (keyword_map.layout과 같은 방식, 세로 화면용)
const MAP_W = 600, MAP_H = 760, R_MIN = 36, R_MAX = 78, GAP = 8, MAX_NODES = 18; // 휴대폰에선 PC(26~70, 30개)보다 크게·적게
function radius(n, lo, hi) { return hi <= lo ? (hi > 1 ? (R_MIN + R_MAX) / 2 : R_MIN + 10) : R_MIN + (R_MAX - R_MIN) * Math.sqrt((n - lo) / (hi - lo)); }
function layoutNodes(nodes, edges) {
  const n = nodes.length, golden = Math.PI * (3 - Math.sqrt(5));
  const pos = nodes.map((_, i) => { const rr = 60 * Math.sqrt(i + 0.5); return [MAP_W / 2 + rr * Math.cos(i * golden), MAP_H / 2 + rr * Math.sin(i * golden) * 1.5]; });
  const R = nodes.map((nd) => nd.r);
  let temp = 30;
  for (let it = 0; it < 320; it++) {
    const disp = pos.map(() => [0, 0]);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = pos[i][0] - pos[j][0], dy = pos[i][1] - pos[j][1], d2 = dx * dx + dy * dy + 0.01, d = Math.sqrt(d2);
      const want = R[i] + R[j] + GAP, f = (want * want) / d2 * 6;
      disp[i][0] += dx / d * f; disp[i][1] += dy / d * f; disp[j][0] -= dx / d * f; disp[j][1] -= dy / d * f;
    }
    for (const [i, j, w] of edges) {
      const dx = pos[j][0] - pos[i][0], dy = pos[j][1] - pos[i][1], d = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const f = (d - (R[i] + R[j] + 40)) * 0.04 * Math.min(3, w);
      disp[i][0] += dx / d * f; disp[i][1] += dy / d * f; disp[j][0] -= dx / d * f; disp[j][1] -= dy / d * f;
    }
    for (let i = 0; i < n; i++) { disp[i][0] += (MAP_W / 2 - pos[i][0]) * 0.02; disp[i][1] += (MAP_H / 2 - pos[i][1]) * 0.012; }
    for (let i = 0; i < n; i++) {
      const [dx, dy] = disp[i], d = Math.sqrt(dx * dx + dy * dy) + 0.01, step = Math.min(d, temp);
      pos[i][0] += dx / d * step; pos[i][1] += dy / d * step;
    }
    temp = Math.max(1, temp * 0.985);
    for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = pos[j][0] - pos[i][0], dy = pos[j][1] - pos[i][1], d = Math.sqrt(dx * dx + dy * dy) + 0.01, want = R[i] + R[j] + GAP;
      if (d < want) { const p = (want - d) / 2; pos[i][0] -= dx / d * p; pos[i][1] -= dy / d * p; pos[j][0] += dx / d * p; pos[j][1] += dy / d * p; }
    }
  }
  return pos;
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function mixHex(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}
function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#25303c" : "#f4f4ef";
}

let mapCache = { sig: "", html: "" };
function mapSvg(rows, pairs) {
  rows = rows.slice(0, MAX_NODES);
  if (!rows.length) return `<p class="empty muted">이 조건에는 키워드가 없어요.</p>`;
  const lo = Math.min(...rows.map((r) => r.count)), hi = Math.max(...rows.map((r) => r.count));
  const nodes = rows.map((r) => ({ ...r, r: radius(r.count, lo, hi) }));
  const idx = new Map(nodes.map((nd, i) => [nd.keyword, i]));
  const edges = [];
  for (const [p, w] of pairs) { const [a, b] = p.split("\u0000"); if (idx.has(a) && idx.has(b)) edges.push([idx.get(a), idx.get(b), w]); }
  const sig = JSON.stringify([rows.map((r) => [r.keyword, r.count]), edges, ins.kwSelected, document.documentElement.dataset.theme]);
  if (sig === mapCache.sig) return mapCache.html;
  const pos = layoutNodes(nodes, edges);
  const x0 = Math.min(...nodes.map((nd, i) => pos[i][0] - nd.r)) - 6, x1 = Math.max(...nodes.map((nd, i) => pos[i][0] + nd.r)) + 6;
  const y0 = Math.min(...nodes.map((nd, i) => pos[i][1] - nd.r)) - 6, y1 = Math.max(...nodes.map((nd, i) => pos[i][1] + nd.r)) + 6;
  const lo2 = cssVar("--seq-lo"), hi2 = cssVar("--seq-hi"), edge = cssVar("--edge"), sel = idx.get(ins.kwSelected);
  const lines = edges.map(([a, b, w]) => {
    const on = sel === a || sel === b;
    return `<line x1="${pos[a][0]}" y1="${pos[a][1]}" x2="${pos[b][0]}" y2="${pos[b][1]}" stroke="${on ? cssVar("--accent") : edge}"
      stroke-width="${on ? 4 : 2.4}" ${w === 1 ? 'stroke-dasharray="4 5"' : ""} opacity="${sel !== undefined && !on ? 0.35 : 1}"/>`;
  }).join("");
  const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].r - nodes[b].r);
  const circles = order.map((i) => {
    const nd = nodes[i], fill = mixHex(lo2, hi2, 0.12 + 0.88 * (hi <= lo ? 1 : (nd.count - lo) / (hi - lo)));
    const fs = Math.max(19, Math.min(32, nd.r / 2.3)), max = Math.max(2, Math.floor((nd.r * 1.8) / fs));
    const label = nd.keyword.length > max ? nd.keyword.slice(0, max - 1) + "…" : nd.keyword;
    return `<g class="bubble" data-kw="${esc(nd.keyword)}" role="button" aria-label="${esc(nd.keyword)}, ${nd.category}, 기록 ${nd.count}개">
      <circle cx="${pos[i][0]}" cy="${pos[i][1]}" r="${nd.r}" fill="${fill}" stroke="${i === sel ? cssVar("--ink") : cssVar("--field")}" stroke-width="${i === sel ? 5 : 3}"/>
      <text x="${pos[i][0]}" y="${pos[i][1]}" font-size="${fs}" fill="${textOn(fill)}" text-anchor="middle" dominant-baseline="central">${esc(label)}</text></g>`;
  }).join("");
  const html = `<svg class="kw-map" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" role="img" aria-label="키워드 분포도">${lines}${circles}</svg>
    <p class="map-legend muted">원 크기·색 진하기 = 나온 기록 수 (${lo}~${hi}) · 선 = 같은 이야기에 함께 나옴 (점선은 1번)</p>`;
  mapCache = { sig, html };
  return html;
}

// ------------------------------------------------------------ 키워드 화면
function kwPeriodRange() {
  const t = toDate(todayStr());
  if (ins.kwPeriod === "month") return [dateStr(new Date(t.getFullYear(), t.getMonth(), 1)), ""];
  if (ins.kwPeriod === "3m") return [dateStr(new Date(t.getFullYear(), t.getMonth() - 2, 1)), ""];
  if (ins.kwPeriod === "year") return [`${t.getFullYear()}-01-01`, ""];
  return ["", ""];
}

function renderKeywords() {
  const [from, to] = kwPeriodRange();
  const entries = entriesBetween(from, to, ins.kwKind);
  const all = ranking(entries);
  const counts = {};
  for (const r of all) counts[r.category] = (counts[r.category] || 0) + 1;
  $("kw-cat").innerHTML = [["", `전체 ${all.length}`], ...KEYWORD_CATEGORIES.map((c) => [c, `${c} ${counts[c] || 0}`])]
    .map(([c, t]) => `<button data-cat="${c}" class="${ins.kwCat === c ? "on" : ""}" ${c ? `style="--dot: var(${CAT_VAR[c]})"` : ""}>${c ? '<i class="dot"></i>' : ""}${t}</button>`).join("");
  const rows = ins.kwCat ? all.filter((r) => r.category === ins.kwCat) : all;
  if (ins.kwSelected && !rows.some((r) => r.keyword === ins.kwSelected)) ins.kwSelected = null;
  $("kw-map").hidden = ins.kwView !== "map";
  $("kw-rank").hidden = ins.kwView !== "rank";
  if (ins.kwView === "map") $("kw-map").innerHTML = mapSvg(rows, pairCounts(entries));
  else $("kw-rank").innerHTML = rows.length ? rows.slice(0, 50).map((r, i) => `<li><button class="rank-row${r.keyword === ins.kwSelected ? " on" : ""}" data-kw="${esc(r.keyword)}">
      <span class="rank-n">${i + 1}</span><span class="kw" style="--dot: var(${CAT_VAR[r.category]})">${esc(r.keyword)}</span>
      <span class="rank-bar"><i style="width:${(r.count / rows[0].count) * 100}%"></i></span><span class="rank-c">${r.count}</span></button></li>`).join("")
    : `<p class="empty muted">이 조건에는 키워드가 없어요.</p>`;
  renderKwDetail(entries, rows);
}

function renderKwDetail(entries, rows) {
  const kw = ins.kwSelected, box = $("kw-detail");
  if (!kw) { box.innerHTML = `<p class="muted hint">${rows.length ? "키워드를 누르면 그 키워드가 나온 기록을 모아 보여줘요." : ""}</p>`; return; }
  const r = rows.find((x) => x.keyword === kw);
  const hits = entries.filter((e) => (e.keywords || []).some(([k]) => k === kw));
  const rel = [];
  for (const [p, w] of pairCounts(hits)) { const [a, b] = p.split("\u0000"); if (a === kw) rel.push([b, w]); else if (b === kw) rel.push([a, w]); }
  rel.sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  const dates = hits.map((e) => e.entry_date).sort();
  box.innerHTML = `<h2 class="detail-title"><span class="kw" style="--dot: var(${CAT_VAR[r.category]})">#${esc(kw)}</span> <small class="muted">${r.category} · 기록 ${hits.length}개${dates.length ? ` · ${md(dates[0])}${dates.length > 1 ? " ~ " + md(dates[dates.length - 1]) : ""}` : ""}</small></h2>
    ${rel.length ? `<div class="chips related"><span class="muted">함께 자주 나온</span>${rel.slice(0, 10).map(([k, w]) => `<button data-kw="${esc(k)}">${esc(k)}${w > 1 ? ` <small>${w}</small>` : ""}</button>`).join("")}</div>` : ""}
    <ul class="entry-list">${hits.map((e) => entryCard(e, [kw.toLowerCase()])).join("")}</ul>`;
}

// ------------------------------------------------------------ 요약 화면
async function sha1Hex(text) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** PC의 PeriodStats.source_hash와 같은 값: 기록이 바뀌면 달라진다 */
function sourceHash(entries) { return sha1Hex(entries.map((e) => `${e.id}:${e.updated_at}`).sort().join("|")); }

function periodStats() {
  const [s, e] = bounds(ins.sumKind, ins.sumAnchor);
  const entries = entriesBetween(s, e).slice().sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.created_at.localeCompare(b.created_at));
  const top = {};
  const rank = ranking(entries);
  for (const c of KEYWORD_CATEGORIES) top[c] = rank.filter((r) => r.category === c).slice(0, 5).map((r) => [r.keyword, r.count]);
  const nDays = Math.round((toDate(e) - toDate(s)) / 864e5) + 1;
  return { start: s, end: e, entries, top, nDays, daysWritten: new Set(entries.map((x) => x.entry_date)).size,
           nDiary: entries.filter((x) => x.kind !== "taste").length, tastes: entries.filter((x) => x.kind === "taste") };
}

function hasBatchim(w) { const c = w.trim().slice(-1); return c >= "가" && c <= "힣" && (c.charCodeAt(0) - 0xac00) % 28 !== 0; }
function josa(w, withB, withoutB) { return w + (hasBatchim(w) ? withB : withoutB); }
function names(items, counts = false) { return items.slice(0, 3).map(([w, n]) => (counts && n > 1 ? `${w}(${n})` : w)).join(", "); }

/** 키 없이 통계로 만드는 요약 (summary.local_summary와 같은 문장) */
function localSummary(st, when) {
  const n = st.entries.length;
  if (!n) return [`${when}에는 남긴 기록이 없어요.`];
  const kinds = [st.nDiary && `일기 ${st.nDiary}개`, st.tastes.length && `취향 메모 ${st.tastes.length}개`].filter(Boolean);
  let head = `${when}에는 기록 ${n}개(${kinds.join(", ")})를 남겼어요.`;
  if (ins.sumKind !== "day") head += ` ${st.nDays}일 중 ${st.daysWritten}일 기록했어요.`;
  const t = st.top, lines = [head];
  if (t["감정"].length) lines.push(t["감정"].length === 1 ? `느낀 감정은 ${josa(t["감정"][0][0], "이었어요.", "였어요.")}` : `가장 많이 느낀 감정은 ${names(t["감정"], true)} 순이에요.`);
  if (t["사람"].length) lines.push(`함께한 사람: ${names(t["사람"], true)}`);
  if (t["장소"].length) lines.push(`${names(t["장소"])}에 다녀왔어요.`);
  if (t["음식"].length) lines.push(`${josa(names(t["음식"]), "을", "를")} 먹었어요.`);
  if (t["취미"].length) lines.push(`${josa(names(t["취미"]), "을", "를")} 즐겼어요.`);
  if (st.tastes.length) {
    const fav = st.tastes.slice().sort((a, b) => b.rating - a.rating).slice(0, 3);
    lines.push(`새로 기록한 취향: ${fav.map((e) => (e.title || e.taste_category) + (e.rating ? `(★${e.rating})` : "")).join(", ")}`);
  }
  return lines;
}

function entriesForPrompt(st) {
  return st.entries.map((e) => {
    const kind = e.kind === "taste" ? "취향 메모" + (e.taste_category ? `/${e.taste_category}` : "") : "일기";
    const kws = (e.keywords || []).map(([k, c]) => `${k}(${c})`).join(", ");
    return `<기록 날짜="${e.entry_date} (${WEEK[toDate(e.entry_date).getDay()]})" 종류="${kind}${e.rating ? ` ★${e.rating}` : ""}">\n`
      + `제목: ${e.title || "(없음)"}\n본문:\n${e.body || "(없음)"}\n키워드: ${kws || "(없음)"}\n</기록>`;
  }).join("\n\n");
}

function aiHtml(d) {
  return [d.headline && `<div class="sum-headline">${esc(d.headline)}</div>`,
    d.summary && `<p>${esc(d.summary)}</p>`,
    d.highlights && d.highlights.length && `<b>기억할 순간</b><ul>${d.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>`,
    d.mood && `<p><b>감정의 흐름</b> ${esc(d.mood)}</p>`,
    d.taste && `<p><b>취향 발견</b> ${esc(d.taste)}</p>`].filter(Boolean).join("");
}

let sumRenderId = 0;
async function renderSummary() {
  const id = ++sumRenderId, kind = ins.sumKind, st = periodStats(), key = `${kind}|${st.start}`;
  $("sum-title").textContent = periodLabel(kind, ins.sumAnchor);
  document.querySelectorAll("#sum-kind button").forEach((b) => b.classList.toggle("on", b.dataset.k === kind));
  const n = st.entries.length;
  $("sum-stats").innerHTML = n ? [`기록 <b>${n}</b>`, st.nDiary && `일기 ${st.nDiary}`, st.tastes.length && `취향 ${st.tastes.length}`,
    kind !== "day" && `${st.nDays}일 중 <b>${st.daysWritten}</b>일 기록`].filter(Boolean).map((t) => `<span>${t}</span>`).join("") : "";
  const saved = (state.summaries || []).find((r) => r.period_type === kind && r.period_start === st.start);
  const hash = n ? await sourceHash(st.entries) : "";
  if (id !== sumRenderId) return; // 그사이 다른 기간으로 넘어감
  let title, status, body, btn = "";
  const busy = ins.sumBusy.has(key), err = ins.sumErrors[key], hasKey = !!claudeKey();
  if (!n) { title = "요약"; status = ""; body = `<p class="muted">${shortLabel(kind, ins.sumAnchor)}에는 남긴 기록이 없어요.</p>`; }
  else if (saved) {
    title = "Claude 요약";
    const made = saved.created_at.replace("T", " ").slice(0, 16);
    status = busy ? "⏳ Claude가 새 요약을 쓰는 중…" : saved.source_hash !== hash ? `⚠ 요약을 만든 뒤 기록이 바뀌었어요 (${made} 작성)` : `✓ ${modelLabel(saved.model)} · ${made} 작성`;
    try { body = aiHtml(JSON.parse(saved.content)); } catch { body = `<p class="muted">저장된 요약을 읽지 못했어요.</p>`; }
    if (hasKey) btn = "다시 만들기";
  } else {
    title = "기본 요약";
    status = busy ? "⏳ Claude가 요약을 쓰는 중… (잠시만요)" : err ? `⚠ Claude 요약 실패: ${err}`
      : hasKey ? "통계로 만든 요약이에요. Claude에게 더 자세한 요약을 부탁할 수 있어요." : "통계로 만든 요약이에요. 위쪽 '설정'에서 Claude API 키를 넣으면 글로 정리해 줘요.";
    body = localSummary(st, shortLabel(kind, ins.sumAnchor)).map((l) => `<p>${esc(l)}</p>`).join("");
    if (hasKey) btn = err ? "다시 시도" : "Claude로 요약 만들기";
  }
  $("sum-ai").innerHTML = `<h3>${title}</h3><p class="muted sum-status">${esc(status)}</p>${body}`
    + (btn ? `<button class="btn" id="sum-generate" ${busy ? "disabled" : ""}>${btn}</button>` : "");
  // 자주 나온 것 · 취향 메모 · 기록 목록
  const tops = KEYWORD_CATEGORIES.filter((c) => st.top[c].length).map((c) => `<li><span class="kw" style="--dot: var(${CAT_VAR[c]})"><b>${c}</b></span> ${
    st.top[c].map(([k, w]) => `${esc(k)}${w > 1 ? ` <small class="muted">${w}</small>` : ""}`).join(", ")}</li>`).join("");
  $("sum-details").innerHTML = n ? (tops ? `<h2 class="list-title">자주 나온 것</h2><ul class="tops">${tops}</ul>` : "")
    + `<h2 class="list-title">기록 ${n}개</h2><ul class="entry-list">${st.entries.slice().reverse().map((e) => entryCard(e)).join("")}</ul>` : "";
}

async function generateSummary() {
  const kind = ins.sumKind, anchor = ins.sumAnchor, st = periodStats(), key = `${kind}|${st.start}`;
  if (!st.entries.length || ins.sumBusy.has(key)) return;
  ins.sumBusy.add(key); delete ins.sumErrors[key];
  renderSummary();
  try {
    const hash = await sourceHash(st.entries);
    const data = await claudeSummarize(`${periodLabel(kind, anchor)} (${PERIOD_NAMES[kind]} 요약)`, entriesForPrompt(st));
    const [row] = await http("/rest/v1/summaries?on_conflict=user_id,period_type,period_start", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: [{ period_type: kind, period_start: st.start, period_end: st.end, content: JSON.stringify(data),
               source_hash: hash, model: claudeModel(), created_at: nowLocal() }],
    });
    state.summaries = [row, ...(state.summaries || []).filter((r) => !(r.period_type === kind && r.period_start === st.start))];
    toast("요약을 만들었어요. PC에도 다음 동기화 때 보여요.");
  } catch (err) {
    if (err instanceof ClaudeError) ins.sumErrors[key] = err.message; else handleError(err);
  } finally {
    ins.sumBusy.delete(key);
    if (state.view === "summary") renderSummary();
  }
}

// ------------------------------------------------------------ 연결
function bindInsights() {
  const chip = (boxId, attr, setter) => $(boxId).addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    setter(b.dataset[attr]);
    $(boxId).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    renderKeywords();
  });
  chip("kw-period", "p", (v) => (ins.kwPeriod = v));
  chip("kw-kind", "k", (v) => (ins.kwKind = v));
  chip("kw-cat", "cat", (v) => (ins.kwCat = v));
  chip("kw-view", "v", (v) => (ins.kwView = v));
  const pick = (ev) => {
    const el = ev.target.closest("[data-kw]");
    if (!el) return;
    ins.kwSelected = ins.kwSelected === el.dataset.kw ? null : el.dataset.kw;
    renderKeywords();
    if (ins.kwSelected) $("kw-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("kw-map").addEventListener("click", pick);
  $("kw-rank").addEventListener("click", pick);
  $("kw-detail").addEventListener("click", (ev) => { if (ev.target.closest(".related [data-kw]")) pick(ev); });

  $("sum-kind").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) { ins.sumKind = b.dataset.k; renderSummary(); } });
  $("sum-prev").onclick = () => { ins.sumAnchor = shiftPeriod(ins.sumKind, ins.sumAnchor, -1); renderSummary(); };
  $("sum-next").onclick = () => { ins.sumAnchor = shiftPeriod(ins.sumKind, ins.sumAnchor, 1); renderSummary(); };
  $("sum-title").onclick = () => { ins.sumAnchor = todayStr(); renderSummary(); };
  $("sum-ai").addEventListener("click", (ev) => { if (ev.target.id === "sum-generate") generateSummary(); });
}
