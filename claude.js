/* Claude 분석·요약 (8단계). 프롬프트·형식은 PC의 diary_yc/analyzer.py, summary.py와 같게 유지한다.
 * API 키는 이 휴대폰의 브라우저 저장소에만 두고, 인터넷 저장소(Supabase)에는 올리지 않는다. */
"use strict";

const CLAUDE_MODELS = [
  ["claude-opus-5-5", "Claude Opus 5.5 — 가장 정확 (기본)"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5 — 빠르고 저렴"],
  ["claude-haiku-5-5", "Claude Haiku 5.5 — 가장 저렴"],
];
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
const CLAUDE_KEY = "diary_yc_claude_key";
const CLAUDE_MODEL = "diary_yc_claude_model";

function claudeKey() { return load(CLAUDE_KEY) || ""; }
function claudeModel() { return load(CLAUDE_MODEL) || CLAUDE_MODELS[0][0]; }
function modelLabel(m) { return (CLAUDE_MODELS.find(([id]) => id === m) || [m, m])[1].split(" — ")[0]; }

const ANALYZE_SYSTEM = `당신은 개인 일기·취향 기록 앱의 분류 도우미입니다.
사용자가 쓴 기록 하나를 읽고, 나중에 검색하고 모아보기 좋은 키워드를 뽑아 카테고리로 분류합니다.

카테고리 (반드시 이 중 하나): ${KEYWORD_CATEGORIES.join(", ")}
- 감정: 글쓴이가 느낀 감정을 '설렘', '뿌듯함', '피곤', '불안' 같은 짧은 명사로. 글에 드러난 것만.
- 사람: 등장한 사람의 이름이나 관계(예: 민지, 엄마, 팀 동료). 글에 쓰인 표기 그대로.
- 장소: 동네·가게·도시·장소 이름(예: 성수동, 을지로 노가리집, 한강).
- 음식: 먹고 마신 것(예: 라떼, 노가리, 마라탕).
- 취미: 활동·콘텐츠·관심사(예: 산책, 러닝, 검정치마, 전시).
- 기타: 위에 맞지 않지만 중요한 주제(예: 이사, 면접, 생일).

키워드를 고르는 법 (가장 중요):
- 먼저 글 전체를 읽고 '이 기록은 무엇에 관한 이야기인가'를 파악한 뒤, 그 이야기의 핵심을 이루는 것만 뽑습니다.
- 많이 반복된 단어라고 키워드가 아닙니다. 한 번만 나와도 이야기의 중심이면 뽑고, 여러 번 나와도 배경이거나
  지나가는 말이면 뽑지 않습니다. (예: '회사 끝나고 친구를 만났다'에서 이야기의 중심이 친구와의 대화라면 '회사'는 빼요)
- 글에 단어로 쓰이지 않았어도 문맥상 분명한 주제는 짧은 명사로 정리해도 됩니다.
  (예: '내일 면접인데 잠이 안 온다' → 면접, 불안 / '짐을 다 쌌다, 새 동네가 낯설다' → 이사)
- '오늘', '하루', '생각', '기분', '시간'처럼 어느 글에나 나오는 말이나 너무 넓은 말은 뽑지 않습니다.

규칙:
- 키워드는 짧은 명사형(1~15자), 조사·어미 없이. 같은 것은 한 번만.
- 글에 없는 일을 지어내지 않습니다. 사용자가 단 태그는 적절한 카테고리로 포함합니다.
- 키워드는 3~10개. 이야기에서 중요한 것부터.

이야기 묶음 (themes) — 키워드를 서로 연결하는 기준이 됩니다:
- 한 기록에는 여러 갈래의 이야기가 섞여 있을 수 있습니다. 갈래를 1~4개로 나누고, 각 갈래에
  짧은 제목(15자 안팎, 예: '가족에게 더 해주고 싶은 마음', '돈과 진로 고민', '회사 일로 지침')을 붙입니다.
- 각 키워드는 실제로 그 이야기에 속하는 묶음에만 넣습니다. 감정은 그 감정이 '누구·무엇 때문에, 누구를 향해'
  생겼는지 보고 그 원인이 있는 묶음에 넣습니다.
- 같은 글에 나왔다는 이유만으로 사람과 감정을 엮지 않습니다. 예: 친구에게는 고마움을 느끼고 회사 때문에
  짜증이 났다면 '친구'는 고마움과, '짜증'은 회사·일과 같은 묶음에 넣고 '친구'와 '짜증'은 다른 묶음에 둡니다.
- 한 키워드가 두 이야기에 정말 걸쳐 있으면 두 묶음 모두에 넣어도 됩니다.
- keywords에는 모든 묶음의 키워드를 중요한 순서로 한 번씩 적습니다.
- summary: 이 기록을 한국어 한 문장(40자 안팎)으로 요약. 일기는 '~했다' 체, 취향 메모는 무엇을 왜 좋아하는지.
`;

const ANALYZE_SCHEMA = {
  type: "object",
  properties: {
    keywords: { type: "array", items: { type: "object", properties: { keyword: { type: "string" }, category: { type: "string", enum: KEYWORD_CATEGORIES } }, required: ["keyword", "category"], additionalProperties: false } },
    themes: { type: "array", items: { type: "object", properties: { title: { type: "string" }, keywords: { type: "array", items: { type: "string" } } }, required: ["title", "keywords"], additionalProperties: false } },
    summary: { type: "string" },
  },
  required: ["keywords", "themes", "summary"],
  additionalProperties: false,
};

const SUMMARY_SYSTEM = `당신은 개인 일기·취향 기록 앱에서, 사용자가 남긴 기록을 바탕으로 하루·한 주·한 달을 돌아보는 요약을 써 주는 도우미입니다.
읽는 사람은 기록을 쓴 본인입니다. 따뜻하지만 담백하게, 기록에 있는 사실만으로 씁니다.

- headline: 이 기간을 대표하는 한 줄 제목 (20자 안팎, 마침표 없이).
- summary: 무슨 일이 있었고 어떻게 지냈는지 3~5문장. '~했어요' 체. 날짜를 나열하기보다 흐름으로.
  하루 요약이고 기록이 하나뿐이면 2~3문장으로 짧게.
- highlights: 기억해 둘 만한 순간 2~4개. 각 항목은 짧은 한 문장 (가능하면 앞에 'M/D' 날짜).
- mood: 이 기간 감정의 흐름을 한 문장으로. 감정이 드러나지 않았으면 빈 문자열.
- taste: 새로 기록했거나 반복해서 나온 취향(음식·음악·장소·취미 등)을 한두 문장으로. 없으면 빈 문자열.

규칙: 기록에 없는 일·감정·사람을 지어내지 않습니다. 조언이나 평가, 상담조의 말은 하지 않습니다.`;

const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" }, summary: { type: "string" },
    highlights: { type: "array", items: { type: "string" } }, mood: { type: "string" }, taste: { type: "string" },
  },
  required: ["headline", "summary", "highlights", "mood", "taste"],
  additionalProperties: false,
};

function tagList(e) { return (e.tags || "").split(",").map((t) => t.trim()).filter(Boolean); }

function entryPrompt(e) {
  const lines = [`날짜: ${e.entry_date}`, `종류: ${e.kind === "taste" ? "취향 메모" : "일기"}`];
  if (e.kind === "taste") lines.push(`취향 분류: ${e.taste_category}  좋아하는 정도: ${e.rating ? "★".repeat(e.rating) : "표시 안 함"}`);
  lines.push(`제목: ${e.title || "(없음)"}`);
  lines.push(`태그: ${tagList(e).join(", ") || "(없음)"}`);
  lines.push(`본문:\n${e.body || "(없음)"}`);
  return "<기록>\n" + lines.join("\n") + "\n</기록>";
}

class ClaudeError extends Error {}

async function callClaude(system, schema, userText, maxTokens) {
  const key = claudeKey(), model = claudeModel();
  if (!key) throw new ClaudeError("설정에서 Claude API 키를 넣어 주세요.");
  const body = { model, max_tokens: maxTokens, system, messages: [{ role: "user", content: userText }],
                 output_config: { effort: "medium", format: { type: "json_schema", schema } } };
  const headers = { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json",
                    "anthropic-dangerous-direct-browser-access": "true" };
  if (FALLBACK_MODELS.has(model)) { // 안전 필터가 거절하면 서버가 다른 모델로 다시 시도 (PC와 같음)
    headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    body.fallbacks = "default";
  }
  let res;
  try {
    res = await fetch((CFG.claudeUrl || "https://api.anthropic.com") + "/v1/messages", { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    throw new ClaudeError("인터넷에 연결할 수 없어요. 연결 상태를 확인해 주세요.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || "";
    if (res.status === 401) throw new ClaudeError("API 키가 올바르지 않아요. 설정에서 키를 다시 확인해 주세요.");
    if (res.status === 403) throw new ClaudeError("이 API 키로는 사용할 수 없는 기능이에요. 키 권한을 확인해 주세요.");
    if (res.status === 404) throw new ClaudeError("선택한 모델을 쓸 수 없어요. 설정에서 다른 모델을 골라 주세요.");
    if (res.status === 429) throw new ClaudeError("요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.");
    if (res.status === 400 && /credit/i.test(msg)) throw new ClaudeError("Claude 계정의 크레딧(잔액)이 부족해요. console.anthropic.com에서 충전해 주세요.");
    if (res.status === 400) throw new ClaudeError(`요청이 거절됐어요: ${msg}`);
    throw new ClaudeError(`Claude 서버 문제예요 (코드 ${res.status}). 잠시 뒤 다시 시도해 주세요.`);
  }
  if (data.stop_reason === "refusal") throw new ClaudeError("Claude가 이 내용의 분석을 거절했어요.");
  if (data.stop_reason === "max_tokens") throw new ClaudeError("응답이 너무 길어져서 잘렸어요. 다시 시도해 주세요.");
  const text = ((data.content || []).find((b) => b.type === "text") || {}).text || "";
  try { return JSON.parse(text); } catch { throw new ClaudeError("Claude 응답을 읽지 못했어요. 다시 시도해 주세요."); }
}

/** 기록 하나 분석 → {keywords: [[kw, cat, 'ai']], themes: [[title, [kw]]], summary} (PC의 저장 형식) */
async function claudeAnalyze(e) {
  const d = await callClaude(ANALYZE_SYSTEM, ANALYZE_SCHEMA, entryPrompt(e), 4000);
  const seen = new Set(), kws = [], tags = new Set(tagList(e));
  // 사용자가 직접 단 태그는 항상 남긴다. shortcut: Claude가 빠뜨린 태그는 '기타'로 (PC는 작은 사전으로 추정)
  const pairs = [...(d.keywords || []).map((k) => [k.keyword, k.category]), ...tagList(e).map((t) => [t, "기타"])];
  for (let [k, c] of pairs) {
    k = String(k || "").trim().replace(/^#+/, "");
    if (!k || seen.has(k) || kws.length >= 15) continue;
    seen.add(k);
    kws.push([k, KEYWORD_CATEGORIES.includes(c) ? c : "기타", tags.has(k) ? "tag" : "ai"]);
  }
  const themes = [];
  for (const t of d.themes || []) {
    const ks = [...new Set((t.keywords || []).map((k) => String(k).trim().replace(/^#+/, "")).filter((k) => seen.has(k)))];
    if (ks.length) themes.push([String(t.title || "").trim(), ks]);
  }
  return { keywords: kws, themes, summary: String(d.summary || "").trim() };
}

async function claudeSummarize(periodDesc, entriesText) {
  const d = await callClaude(SUMMARY_SYSTEM, SUMMARY_SCHEMA, `요약할 기간: ${periodDesc}\n\n${entriesText}`, 8000);
  const s = (v) => String(v || "").trim();
  return { headline: s(d.headline), summary: s(d.summary),
           highlights: (d.highlights || []).map(s).filter(Boolean), mood: s(d.mood), taste: s(d.taste) };
}
