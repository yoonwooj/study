// ── DB 저장 전 자동 검수 게이트 ─────────────────────────────────────────
// 목적: AI가 만든 문제를 Supabase `questions` 테이블에 넣기 *직전에* 코드로 한 번 더 걸러
//       정답 없음·중복 정답·빈칸 불일치·시각자료 누락 같은 결함이 DB에 쌓이지 않게 합니다.
//       (예전에는 다 넣고 나중에 버려서 크레딧과 시간이 같이 날아갔습니다.)
//
// 이 파일을 함께 쓰는 곳:
//   · worker/index.js              … 일일 생성(generateDaily) 저장 경로
//   · scripts/bulk-generate-questions.mjs … 대량 생성 저장 경로
//   · scripts/validate-questions.mjs      … 저장된 문제 사후 검수 CLI
//   · scripts/question-gate-test.mjs      … 회귀 테스트
// 외부 의존성도, 네트워크 호출도 없습니다(비용 0원·같은 입력이면 항상 같은 판정).
// AI 기반 2차 교차 검수(모호한 정답·팩트 오류)는 여기가 아니라 scripts/lib/question-ai-check.mjs 입니다.
import {
  blankLengthOf,
  isClearShortAnswer,
  normalizeShortBlank,
  sanitizeSvgMarkup,
} from "./question-rules.js";

export const GATE_VERSION = "2026-12-18-gate-v9";
export const CHOICE_OPTION_COUNT = 5;

// ── 지문 밑줄(<u>) 표시 ─────────────────────────────────────────────
// 발문이 "밑줄 친 'OO'"처럼 지문 속 어구를 가리키면, 그 어구에 실제 <u>...</u>가 있어야 합니다.
// 표시가 없으면 학생 화면에는 밑줄이 그려지지 않아 무엇을 물어보는지 알 수 없는 문제가 됩니다.
// (2026-12-16 6학년 1학기 국어 검수 중 발견된 결함)
const UNDERLINE_REF = /밑줄\s*(?:친|그은|그어\s*(?:놓은|둔|친)?|그인)|밑줄을\s*그(?:은|어|인)/;
const ALLOWED_INLINE_TAGS = new Set(["u", "b", "strong", "i", "em", "br"]);
const INLINE_TAG = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;

function gateUnderlineMarkup(row, { reject }) {
  const question = String(row.question ?? "");
  const names = [...question.matchAll(INLINE_TAG)].map((m) => m[1].toLowerCase());
  const notAllowed = [...new Set(names.filter((name) => !ALLOWED_INLINE_TAGS.has(name)))];
  if (notAllowed.length) {
    reject("MARKUP_NOT_ALLOWED", `문제 본문에 허용하지 않는 태그(${notAllowed.join(",")}) — <u>·<b>·<i>·<br>만 쓸 수 있습니다`);
    return;
  }
  const opens = (question.match(/<u>/g) || []).length;
  const closes = (question.match(/<\/u>/g) || []).length;
  if (opens !== closes) { reject("UNDERLINE_TAGS_UNBALANCED", "밑줄 태그(<u>)의 여는 태그와 닫는 태그 수가 다름"); return; }
  if (/<u>\s*<\/u>/.test(question)) { reject("UNDERLINE_EMPTY", "빈 밑줄 태그(<u></u>)"); return; }
  if (/<u>\s*_+\s*<\/u>/.test(question)) { reject("UNDERLINE_BLANK_TARGET", "밑줄이 빈칸(_)만 가리킴"); return; }
  if (UNDERLINE_REF.test(question) && opens === 0) {
    reject("UNDERLINE_MARKUP_MISSING", "발문이 '밑줄 친'을 가리키는데 지문에 <u>...</u> 표시가 없음");
  }
}

// ── 정규화 도우미 ────────────────────────────────────────────────────
// 보기·정답 비교용: 공백과 문장부호만 다른 보기는 같은 보기로 봅니다.
const COMPACT_STRIP = /[\s.,!?·・、"'’‘`(){}\[\]<>~\-–—:;]/g;
const compact = (value) => String(value ?? "").replace(COMPACT_STRIP, "").toLowerCase();
const squeeze = (value) => String(value ?? "").replace(/[\s\u00a0]+/g, " ").trim();

const BLANK_RUN = /_+/g;
const blankRuns = (text) => [...String(text ?? "").matchAll(BLANK_RUN)].map((m) => m[0]);
const hasBoxChars = (text) => /[┌┐└┘├┤┬┴┼─│━┃┏┓┗┛┣┫┳┻╋╔╗╚╝╠╣╦╩╬]/.test(text);

// 발문이 시각자료를 가리키는지. '그림자'·'대표'·'투표'처럼 같은 글자가 들어간 낱말은 걸러냅니다.
// '자료'는 [자료] 블록처럼 글로 주는 자료에도 쓰이고, '도형'은 개념어로도 쓰여서 뺐습니다.
// 그림·사진처럼 '그 자체가 있어야 하는 것'은 낱말만 나와도 인정하고,
// 그래프·표는 '다음/위' 같은 지시어나 '~를 보고/~에서'가 붙을 때만 특정 자료를 가리키는 것으로 봅니다.
const VISUAL_CORE = [
  /그림(?!자)/,
  /사진/,
  /삽화/,
  /도해/,
  /도표/,
  /시각\s*자료/,
  /(?:^|[^가-힣])지도\s*(?:를|을|의|에서|에는|에|와|과|가|는|로)/,
];
const VISUAL_DEICTIC = [
  /(?:다음|위|아래|앞)\s*의?\s*(?:그래프|표)/,
  /(?:그래프|표)\s*(?:를|을)?\s*보고/,
  /(?:그래프|표)\s*에서(?!\s*는)/,
];
// OX는 '그래프에서는 막대가 길수록 수가 많다'처럼 일반 원리를 묻는 문장이 많아,
// 특정 자료를 가리키는 지시어가 있을 때만 시각자료를 요구합니다.
const VISUAL_DEICTIC_OX = [/(?:다음|위|아래|앞)\s*의?\s*(?:그래프|표)/];

// 시각자료 참조는 '지시문'에서만 봅니다. [자료]·[안내문]·[책 차례] 같은 인용 블록 안에
// '사진'·'지도'가 나오는 것은 그림을 가리키는 것이 아닙니다.
// (단, '[그림]'처럼 시각자료를 가리키는 괄호는 지시문의 일부로 봅니다.)
function instructionOf(question) {
  const text = String(question ?? "");
  const label = /\s*\[([^\]]{0,15})\]/g;
  let match;
  while ((match = label.exec(text)) !== null) {
    if (/그림|사진|표|그래프|지도/.test(match[1])) continue;
    return text.slice(0, match.index);
  }
  return text;
}

function needsVisual(question, questionType) {
  const instruction = instructionOf(question);
  if (VISUAL_CORE.some((pattern) => pattern.test(instruction))) return true;
  const patterns = questionType === "OX" ? VISUAL_DEICTIC_OX : VISUAL_DEICTIC;
  return patterns.some((pattern) => pattern.test(instruction));
}

// 그림 내용을 괄호로 대신 적은 문구: "(동그라미 6개 그림)" — 그림이 없으면 문제가 성립하지 않고,
// 그림이 있어도 정답을 글로 까발립니다.
const SPOILER_VISUAL_PAREN = /[(（][^)）]{0,30}\d[^)）]{0,20}(?:그림|사진|삽화|도해)[^)）]{0,10}[)）]/;

// 깨진 템플릿 문구: 모델이 문장 틀을 그대로 남기거나 '다음'을 빈칸으로 날린 경우.
const BROKEN_TEMPLATES = [
  { test: /이\s*문장은\s*_+\s*(?:이다|입니다)/, reason: "깨진 템플릿 문구('이 문장은 ___ 이다')" },
  { test: /다음\s*_+\s*에\s*들어갈/, reason: "'다음'이 빈칸으로 깨진 문구('다음 ___에 들어갈')" },
  { test: /_+\s*(?:중에서|중)\s*(?:알맞은|옳은|바른|고르)/, reason: "빈칸이 '다음 중'을 대신한 깨진 문구" },
  { test: /^(?:[_\s.,!?]*)$/, reason: "발문이 빈칸·기호만 있음" },
];

// ── 2026-12-16 사회(3~6학년) 전수검수에서 드러난 결함 ───────────────
// (1) 옛 용어 '문화재': 2022 개정 교육과정·국가유산 체계는 '국가유산·유형유산·무형유산'을 씁니다.
//     같은 단원 안에서 '유형문화재'와 '유형유산'이 섞이면 학생이 다른 개념으로 읽습니다.
const LEGACY_HERITAGE_TERM = /(?:유형|무형|등록|지정)?\s*문화재/;
// (2) 발문·보기·정답에 섞인 한자·가나 문자(예: '권力'). 한글-only 표기 원칙.
const NON_HANGUL_SCRIPT = /[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF]/;

// SVG 결함 검사용
const SVG_RED_COLOR = /(?:fill|stroke|color)\s*[:=]\s*["']?\s*(?:red|#f00|#ff0000|#ef4444|#dc2626|#e11d48|#b91c1c)\b/i;
const SVG_TEXT_BLOCK = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
const stripTags = (markup) => String(markup ?? "").replace(/<[^>]*>/g, "");
const svgNumber = (tag, name) => {
  const m = String(tag).match(new RegExp(`${name}\\s*=\\s*["']([-\\d.]+)["']`));
  return m ? Number(m[1]) : null;
};

// 표(SVG) 안의 데이터 칸 글자는 '정답 노출'이 아닙니다.
// 표를 읽고 답을 찾는 문항("표에서 바나나를 가장 좋아하는 학생은?")은 표에 그 값이 적혀 있는 것이 정상입니다.
// 2026-12-17 사회·과학 삽화 정비 중 9건(2278·3792·5733·5786·6182·6659·7060·8338·11878)이
// 이 오탐으로 게이트를 통과하지 못해, 격자 표 안쪽 글자만 스포일러 검사에서 빼 줍니다.
function svgTableBox(cleaned, textCount) {
  if (textCount < 6) return null;
  const hx = [];
  const vx = [];
  for (const match of String(cleaned).matchAll(/<line\b([^>]*)\/?>/gi)) {
    const tag = match[1] || "";
    const x1 = svgNumber(tag, "x1");
    const y1 = svgNumber(tag, "y1");
    const x2 = svgNumber(tag, "x2");
    const y2 = svgNumber(tag, "y2");
    if ([x1, y1, x2, y2].some((v) => v === null)) continue;
    if (Math.abs(y1 - y2) < 0.8 && Math.abs(x2 - x1) > 60) hx.push({ y: y1, x0: Math.min(x1, x2), x1: Math.max(x1, x2) });
    if (Math.abs(x1 - x2) < 0.8 && Math.abs(y2 - y1) > 20) vx.push({ x: x1, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
  }
  // 한 줄짜리 표(머리글 + 값 한 줄)도 표로 봅니다: 가로선 2개 + 세로선 2개 이상.
  if (hx.length < 2 || vx.length < 2) return null;
  let x0 = Math.min(...vx.map((v) => v.x)) - 1;
  let x1 = Math.max(...vx.map((v) => v.x)) + 1;
  let y0 = Math.min(...hx.map((h) => h.y)) - 1;
  let y1 = Math.max(...hx.map((h) => h.y)) + 1;
  // 바깥 테두리는 <rect>로 그리는 경우가 많아, 격자와 겹치는 테두리 사각형만큼 범위를 넓힙니다.
  for (const match of String(cleaned).matchAll(/<rect\b([^>]*)\/?>/gi)) {
    const tag = match[1] || "";
    if (!/stroke\s*=\s*["'](?!#?none)/i.test(tag)) continue;
    const x = svgNumber(tag, "x");
    const y = svgNumber(tag, "y");
    const w = svgNumber(tag, "width");
    const h = svgNumber(tag, "height");
    if ([x, y, w, h].some((v) => v === null)) continue;
    const overlapY = Math.min(y + h, y1) - Math.max(y, y0);
    const overlapX = Math.min(x + w, x1) - Math.max(x, x0);
    if (overlapY > 10 && overlapX > 10) {
      x0 = Math.min(x0, x - 1);
      x1 = Math.max(x1, x + w + 1);
      y0 = Math.min(y0, y - 1);
      y1 = Math.max(y1, y + h + 1);
    }
  }
  return { x0, x1, y0, y1 };
}
const insideBox = (box, x, y) => box && x >= box.x0 - 2 && x <= box.x1 + 2 && y >= box.y0 - 2 && y <= box.y1 + 2;

/**
 * 문제 한 건을 저장 가능 여부로 판정합니다.
 *
 * 입력은 DB 행 모양(`question`, `question_type`, `options`, `answer`, `explanation`,
 * `svg_markup`, `image_url`, `image_alt`)과 생성 결과 모양(`visual`) 둘 다 받습니다.
 *
 * @returns {{ok: true, row: object, fixes: string[]} | {ok: false, codes: string[], reasons: string[], fixes: string[]}}
 */
export function gateQuestion(input, options = {}) {
  const { allowPendingImages = true } = options;
  const row = normalizeInput(input);
  const rejects = [];
  const fixes = [];
  const reject = (code, reason) => rejects.push({ code, reason });
  const done = () =>
    rejects.length
      ? {
          ok: false,
          codes: [...new Set(rejects.map((item) => item.code))],
          reasons: rejects.map((item) => item.reason),
          fixes,
        }
      : { ok: true, row, fixes };

  // ── 1. 뼈대 ──
  const question = squeeze(row.question);
  if (!question) { reject("PROMPT_MISSING", "발문 없음"); return done(); }
  if (question !== row.question) { row.question = question; fixes.push("발문 공백 정리"); }
  if (!["객관식", "OX", "주관식"].includes(row.question_type)) {
    reject("TYPE_INVALID", `유형 값 오류(${row.question_type ?? "없음"})`);
    return done();
  }
  const answer = squeeze(row.answer);
  if (!answer) { reject("ANSWER_MISSING", "정답 없음"); return done(); }
  if (answer !== row.answer) { row.answer = answer; fixes.push("정답 공백 정리"); }
  if (!squeeze(row.explanation)) reject("EXPLANATION_MISSING", "해설 없음");

  // ── 2. 공통 금지 패턴 ──
  if (/\|/.test(question) || /<table\b/i.test(question)) {
    reject("INLINE_TABLE", "발문에 본문 텍스트 표(|, <table>)가 들어감");
  }
  if (hasBoxChars(question)) reject("BOX_DRAWING_TABLE", "발문에 박스문자 표가 들어감");
  if (SPOILER_VISUAL_PAREN.test(question)) {
    reject("SPOILER_VISUAL_PAREN", "그림 내용을 괄호로 대신 적은 문구(예: '(동그라미 6개 그림)')");
  }
  for (const template of BROKEN_TEMPLATES) {
    if (template.test.test(question)) { reject("BROKEN_TEMPLATE", template.reason); break; }
  }
  // 한자·가나가 섞이면 학생이 읽을 수 없는 표기가 됩니다('권力').
  const scriptText = [row.question, String(row.answer ?? ""), ...(Array.isArray(row.options) ? row.options : [])].join(" ");
  if (NON_HANGUL_SCRIPT.test(scriptText)) {
    reject("NON_HANGUL_SCRIPT", "발문·보기·정답에 한자·가나 문자 섞임(예: '권力')");
  }
  // 국가유산 체계 이후 '문화재' 용어 사용
  if (LEGACY_HERITAGE_TERM.test(question) ||
      (Array.isArray(row.options) && row.options.some((option) => LEGACY_HERITAGE_TERM.test(String(option ?? ""))))) {
    reject("LEGACY_HERITAGE_TERM", "옛 용어 '문화재' — '국가유산·유형유산·무형유산'으로 표기해야 함");
  }

  // ── 2-0. 빈칸을 가리키는 괄호 표시 ──
  // "빈칸(_)에 들어갑니다"처럼 빈칸을 가리키는 (_)는 정답 빈칸으로 오해되고,
  // 밑줄 개수를 세는 감사에서도 엉뚱한 빈칸으로 잡힙니다. 글자로 풀어 씁니다.
  if (/빈칸\s*\(\s*_+\s*\)/.test(row.question)) {
    row.question = row.question.replace(/빈칸\s*\(\s*_+\s*\)/g, "빈칸");
    fixes.push("빈칸을 가리키는 (_) 표시를 '빈칸'으로 정리");
  }

  // ── 2-1. 지문 밑줄 표시 ──
  gateUnderlineMarkup(row, { reject });

  // ── 2-2. 숫자 뒤 조사 받침 ──
  gateNumberParticles(row, { reject, fixes });

  // ── 3. 유형별 규칙 ──
  if (row.question_type === "객관식") gateChoice(row, { reject, fixes });
  if (row.question_type === "OX") gateOx(row, { reject });
  if (row.question_type === "주관식") gateShort(row, { reject, fixes });

  // ── 3-5. 빈칸 자리 물음표·정답 노출 ──
  gateQmarkPlaceholder(row, { reject });
  gateAnswerLeak(row, { reject });

  // ── 4. 시각자료 ──
  gateVisual(row, { reject, fixes, allowPendingImages });

  if (rejects.length) return done();
  row.question = String(row.question).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  return done();
}

/**
 * 여러 문제를 한꺼번에 판정합니다. 저장은 `accepted`만 하십시오.
 * @returns {{accepted: object[], rejected: {index:number, question:string, codes:string[], reasons:string[]}[], fixedCount:number}}
 */
export function gateQuestions(inputs, options = {}) {
  const accepted = [];
  const rejected = [];
  let fixedCount = 0;
  const list = Array.isArray(inputs) ? inputs : [];
  list.forEach((input, index) => {
    const result = gateQuestion(input, options);
    if (!result.ok) {
      rejected.push({
        index,
        question: String(input?.question ?? "").slice(0, 60),
        codes: result.codes,
        reasons: result.reasons,
      });
      return;
    }
    if (result.fixes.length) fixedCount += 1;
    accepted.push(result.row);
  });
  return { accepted, rejected, fixedCount };
}

// 거절 사유를 로그·generation_runs.error_message에 남기기 좋은 한 줄로 만듭니다.
export function summarizeRejections(rejected, limit = 5) {
  return (rejected || [])
    .slice(0, limit)
    .map((item) => `${item.codes.join("/")}: ${item.question} — ${item.reasons[0]}`)
    .join(" | ");
}


// ── 빈칸 자리에 물음표(?)가 남은 문제(2026-12-18 윤우님 지적) ──────────────
// 발문은 "빈칸에 알맞은 말을 쓰세요"라는데 표·그림·식에는 빈칸 대신 ?가 찍혀
// 있으면 학생은 무엇을 써야 할지 알 수 없습니다. 문장 부호(물음표)를 묻는 문제나
// 문장 끝의 물음표는 정상이므로, 앞뒤 문맥으로 빈칸 자리의 물음표만 골라냅니다.
function qmarkPlaceholderHits(text) {
  const source = String(text ?? "");
  const hits = [];
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch !== "?" && ch !== "？") continue;
    const left = source.slice(Math.max(0, i - 10), i);
    const right = source.slice(i + 1, i + 14);
    if (/물음표\s*[\(\（‘'"]?\s*$/.test(left)) continue; // '물음표(?)'처럼 문장 부호를 가리키는 경우
    if (/['‘’"“”「」]\s*$/.test(left) && /^\s*['‘’"“”「」]/.test(right)) { hits.push(source.slice(Math.max(0, i - 3), i + 4)); continue; }
    if (/[\(（\[\{]\s*$/.test(left) && /^\s*[\)）\]\}]/.test(right)) { hits.push(source.slice(Math.max(0, i - 3), i + 4)); continue; }
    if (i === 0 || /[\s+\-=,:→(]/.test(source[i - 1])) {
      if (/^\s*(?:$|[\s)\]}+\-=→]|,)/.test(right)) { hits.push(source.slice(Math.max(0, i - 4), i + 5)); continue; }
      if (/^\s*(?:에\s*(?:들어|알맞|해당)|대신|자리|칸|부분|모양|값|점|위치)/.test(right)) { hits.push(source.slice(Math.max(0, i - 4), i + 5)); continue; }
      if (/^\s*(?:를|을|은|는|과|와)(?=\s|$)/.test(right)) { hits.push(source.slice(Math.max(0, i - 4), i + 5)); continue; }
    }
  }
  return hits;
}

function gateQmarkPlaceholder(row, { reject }) {
  const question = String(row.question ?? "");
  const qHits = qmarkPlaceholderHits(question);
  if (qHits.length) {
    reject("QMARK_PLACEHOLDER", `빈칸 자리에 물음표가 남음(${qHits[0].trim()}) — 빈칸 밑줄(_)로 바꿔야 함`);
    return;
  }
  const svg = String(row.svg_markup ?? "");
  if (!svg) return;
  const texts = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => squeeze(m[1].replace(/<[^>]*>/g, "")));
  for (const text of texts) {
    if (/^(?:[?？]|[\(（\[]\s*[?？]\s*[\)）\]])$/.test(text) || qmarkPlaceholderHits(text).length) {
      reject("QMARK_PLACEHOLDER", `그림(표) 안 빈칸 자리에 물음표(${text.slice(0, 12)})가 남음 — 빈칸 밑줄(_)로 바꿔야 함`);
      return;
    }
  }
}

// ── 정답 낱말이 발문에 그대로 노출된 문제(2026-12-18 윤우님 지적) ───────────
// 따옴표 안 지문·보기 나열·A와 B 비교·문장 부호 문제처럼 정상인 경우를 빼고,
// 정답이 발문(지시문)에 그대로 적혀 풀지 않아도 답이 보이는 경우만 거절합니다.
function hasStandaloneWord(text, word) {
  let from = 0;
  while (true) {
    const idx = text.indexOf(word, from);
    if (idx < 0) return false;
    const before = idx === 0 ? "" : text[idx - 1];
    if (!/[가-힣]/.test(before)) return true;
    from = idx + 1;
  }
}

function gateAnswerLeak(row, { reject }) {
  const answer = squeeze(row.answer);
  if (!answer || /^\d+$/.test(answer) || answer.length < 2) return;
  const prompt = squeeze(row.question);
  if (/[,、·]/.test(answer)) return; // 나열 순서 맞추기 등은 보기 자체가 배열이라 제외
  const outside = prompt.replace(/[“”"「」‘’'][^”"」’‘']{2,300}[”"」’‘']/g, " ");
  if (row.question_type === "객관식" && Array.isArray(row.options)) {
    if (!hasStandaloneWord(outside, answer)) return;
    const echoedOthers = row.options.filter((option) => {
      const o = squeeze(option);
      return compact(o) !== compact(answer) && o && hasStandaloneWord(outside, o);
    });
    if (echoedOthers.length === 0) {
      reject("ANSWER_LEAKED_IN_PROMPT", `정답 보기(${answer.slice(0, 20)})가 발문에 그대로 적혀 답이 드러남`);
    }
    return;
  }
  if (row.question_type === "주관식") {
    if (/\d/.test(answer)) return; // 수치·단위가 들어간 비교·계산 문제
    if (/보기\s*[:：\]]|\[보기\]|중에서|중\s*하나|어느\s*(?:쪽|것)|인가요\s*,|번째|반복|순서대로/.test(prompt)) return;
    if (/[·]/.test(prompt) && /중에서/.test(prompt + " ")) return;
    if (prompt.length > 150) return; // 긴 지문 안에 정답 낱말이 있는 읽기 문제
    if (/,[^,]+,[^,]+/.test(outside)) return; // 쉼표로 나열한 자료·무늬에서 고르는 문제
    if (/\s\/\s/.test(outside)) return; // 슬래시로 나열한 보기
    if (!hasStandaloneWord(outside, answer)) return;
    reject("ANSWER_LEAKED_IN_PROMPT", `주관식 정답(${answer.slice(0, 20)})이 발문에 그대로 적혀 답이 드러남`);
  }
}

// ── 내부: 유형별 게이트 ──────────────────────────────────────────────
function gateChoice(row, { reject, fixes }) {
  const options = Array.isArray(row.options) ? row.options.map((option) => squeeze(option)) : [];
  if (options.length !== CHOICE_OPTION_COUNT) {
    reject("CHOICE_OPTION_COUNT", `객관식 보기 ${options.length}개(5개여야 함)`);
    return;
  }
  if (options.some((option) => !option)) { reject("CHOICE_OPTION_EMPTY", "객관식 빈 보기"); return; }
  if (new Set(options.map(compact)).size !== options.length) {
    reject("CHOICE_OPTION_DUPLICATE", "객관식 보기 중복(공백·문장부호 기준)");
    return;
  }
  // 정답이 보기에 정확히 하나. 띄어쓰기·기호만 다른 보기는 그 보기 글자로 맞춰 줍니다.
  const sameShape = options.filter((option) => compact(option) === compact(row.answer));
  if (sameShape.length === 0) { reject("CHOICE_ANSWER_NOT_FOUND", "객관식 정답이 보기에 없음"); return; }
  if (sameShape.length > 1) { reject("CHOICE_ANSWER_AMBIGUOUS", "같은 정답 보기가 2개 이상"); return; }
  if (row.answer !== sameShape[0]) row.answer = sameShape[0];
  row.options = options;

  // ── 정답 보기만 길게 늘어나 답이 눈에 띄는지(2026-12-16 사회 검수) ──
  // 사회 문항은 정답 진술이 길어지기 쉬운데, 다른 보기보다 2.2배 이상 길면 읽지 않고도 답을 고를 수 있습니다.
  const lengths = options.map((option) => option.length).sort((a, b) => b - a);
  const answerLength = options.find((option) => compact(option) === compact(row.answer))?.length ?? 0;
  if (answerLength >= 40 && lengths[0] === answerLength && answerLength >= 2.2 * Math.max(1, lengths[1] || 0)) {
    reject("CHOICE_ANSWER_OVERLONG", `정답 보기만 ${answerLength}자로 다른 보기(${lengths[1]}자)보다 지나치게 길어 답이 드러남`);
    return;
  }

  // ── 보기·정답이 발문에 그대로 있는지(2026-12-16 윤우님 지적) ──
  // "문제 안에 있는 내용이 그대로 보기에 1번으로 있는 경우" — 아이가 발문만 읽고 답을 고를 수 있습니다.
  const promptCompact = compact(row.question);
  const echoed = options.filter((option) => compact(option).length >= 4 && promptCompact.includes(compact(option)));
  if (echoed.length >= 3) {
    reject("PROMPT_LISTS_OPTIONS", `발문에 보기 ${echoed.length}개가 그대로 나열됨(${echoed[0].slice(0, 20)}…)`);
    return;
  }
  // 정답 보기가 발문에 통째로 들어 있으면 정답이 드러납니다.
  // 단, 긴 지문·대화를 주고 그 안에서 고르라는 문제(인용이 3개 이상)는 정상입니다.
  const quoted = [...String(row.question).matchAll(/[“”"「」‘’']([^”"」‘’']{2,300})[”"」‘’']/g)].map((m) => compact(m[1]));
  const parens = [...String(row.question).matchAll(/\(([^()]{2,120})\)/g)].map((m) => compact(m[1]));
  const blocks = [...quoted, ...parens].filter(Boolean);
  if (compact(row.answer).length >= 10 && blocks.length >= 1 && blocks.length <= 2 && blocks.includes(compact(row.answer))) {
    reject("ANSWER_COPIED_IN_PROMPT", `정답 보기(${row.answer.slice(0, 20)}…)가 발문에 그대로 인용되어 답이 드러남`);
    return;
  }

  // 발문 끝에 남은 무의미한 밑줄("...고르시오 ____")은 지웁니다.
  const trimmed = String(row.question)
    .replace(/\s*_+\s*([.?!。？！]?)\s*$/, "$1")
    .replace(/([?？])\s*[.。]\s*$/, "$1");
  if (trimmed !== row.question) { row.question = trimmed.trim(); fixes.push("발문 끝 밑줄 제거"); }
  // 발문 안의 빈칸은 '밑줄 친 ___에 들어갈 말'처럼 본문 인용에 쓰일 수 있으므로 막지 않습니다.
  // 막는 것은 문장 끝에 남은 무의미한 밑줄(_+$)뿐입니다.
}

function gateOx(row, { reject }) {
  const options = Array.isArray(row.options) ? row.options.map((option) => squeeze(option)) : [];
  const normalizedOptions = options.map((option) => {
    if (option === "O") return "O";
    if (option === "X") return "X";
    return option;
  });
  if (normalizedOptions.length !== 2 || normalizedOptions[0] !== "O" || normalizedOptions[1] !== "X") {
    reject("OX_OPTIONS", `OX 보기가 ['O','X']가 아님(${JSON.stringify(options)})`);
    return;
  }
  row.options = ["O", "X"];
  const raw = row.answer;
  const answer = /^(?:O|○|o|Ｏ)$/.test(raw) ? "O" : "X";
  if (!/^(?:O|○|o|Ｏ|X|×|x|Ｘ)$/.test(raw)) { reject("OX_ANSWER", `OX 정답 값 오류(${raw})`); return; }
  row.answer = answer;
  if (/_+/.test(row.question)) reject("OX_BLANK", "OX 발문에 빈칸(_)이 들어감");
  if (/다음\s*중/.test(row.question)) reject("OX_CHOICE_PHRASE", "OX 발문에 '다음 중' 객관식 문구");
}

// ── 주관식 빈칸 뒤 조사·받침 불일치 (2026-12-16 윤우님 신고: 3400번 "확인라는") ──
// 정답을 빈칸에 넣었을 때 뒤 글자와 받침이 맞지 않으면("확인라는", "도움를", "전개이라고")
// 문장이 어색해집니다. 빈칸 바로 뒤의 조사와 이중 표기(을(를)·이(가)), 정답과 겹치는 글자를 막습니다.
// 조건: 'has' 받침 있음, 'no' 받침 없음, 'r' 받침(ㄹ 제외) 뒤 '으로', 'nr' 받침 없음·ㄹ 뒤 '로', 'any' 항상 허용.
const PARTICLE_RULES = [
  ["이라는", "has"], ["이라고", "has"], ["이라서", "has"], ["이라면", "has"], ["이라도", "has"], ["이라니", "has"],
  ["이지만", "has"], ["이니까", "has"], ["이도록", "has"], ["이면서", "has"], ["이었", "has"],
  ["이에요", "any"], ["입니다", "any"], ["이며", "has"], ["이고", "has"], ["이지", "has"], ["이면", "has"],
  ["이든", "has"], ["이나", "has"], ["이랑", "has"], ["이란", "has"], ["이야", "has"], ["이다", "any"], ["이라", "has"],
  ["라는", "no"], ["라고", "no"], ["라서", "no"], ["라면", "no"], ["라도", "no"], ["라니", "no"],
  ["지만", "no"], ["니까", "no"], ["도록", "no"], ["면서", "no"],
  ["며", "no"], ["고", "no"], ["지", "no"], ["면", "no"], ["든", "no"], ["나", "no"], ["랑", "no"], ["란", "no"],
  ["야", "no"], ["다", "no"], ["예요", "no"], ["였", "no"], ["라", "no"],
  ["은", "has"], ["는", "no"], ["을", "has"], ["를", "no"], ["과", "has"], ["와", "no"], ["이", "has"], ["가", "no"],
  ["으로", "r"], ["로", "nr"], ["아", "has"],
];
const PARTICLE_BOTH_FORM = /(?:은\(는\)|는\(은\)|이\(가\)|가\(이\)|을\(를\)|를\(을\)|와\(과\)|과\(와\)|은\/는|는\/은|이\/가|가\/이|을\/를|를\/을|와\/과|과\/와)/;
const PARTICLE_BLANK = /[_\uFF3F]+|[○□]{2,}/g;
const PARTICLE_LEAD = /^[\s'"”’)\]]*/;
const PARTICLE_COPULA_AFTER_DA = /^(?:이다|입니다|이라고|이라는|이란|이에요|이었다|이며|이고|이지|이면|이지만|이니까|이도록|이면서|이든|이나|이랑|이야|이라|이래|이었)/;
const DIGIT_JONG = { 0: 21, 1: 8, 2: 0, 3: 16, 4: 0, 5: 0, 6: 1, 7: 8, 8: 8, 9: 0 };

function answerJongIndex(answer) {
  const text = String(answer ?? "").replace(/<[^>]+>/g, "").trim().replace(/[\s'"”’)\].]+$/, "");
  if (!text) return null;
  const last = text[text.length - 1];
  const code = last.charCodeAt(0) - 0xac00;
  if (code >= 0 && code < 11172) return code % 28;
  const digits = text.replace(/,/g, "");
  if (/^\d+$/.test(digits)) return DIGIT_JONG[digits[digits.length - 1]] ?? null;
  return null;
}

function particleConditionOk(cond, jong) {
  if (jong == null) return null;
  if (cond === "any") return true;
  if (cond === "has") return jong !== 0;
  if (cond === "no") return jong === 0;
  if (cond === "r") return jong !== 0 && jong !== 8;
  if (cond === "nr") return jong === 0 || jong === 8;
  return true;
}

function gateBlankParticles(row, { reject }) {
  const answer = squeeze(row.answer);
  const question = String(row.question ?? "");
  const jong = answerJongIndex(answer);
  const sorted = PARTICLE_RULES.slice().sort((a, b) => b[0].length - a[0].length);
  const blanks = [...question.matchAll(PARTICLE_BLANK)];
  for (const blank of blanks) {
    const tail = question.slice(blank.index + blank[0].length);
    const lead = tail.match(PARTICLE_LEAD)[0];
    const rest = tail.slice(lead.length);
    const both = rest.match(PARTICLE_BOTH_FORM);
    if (both) {
      reject("BLANK_PARTICLE_MISMATCH", `빈칸 뒤에 두 형태 조사(${both[0]})가 붙음 — 정답 받침에 맞는 한 형태로 고쳐야 함`);
      return;
    }
    // 정답 끝 두 글자 이상이 빈칸 뒤 글자와 그대로 겹침("마지막으로으로", "3주차주차")
    for (let k = Math.min(4, answer.length); k >= 2; k -= 1) {
      const tailText = answer.slice(-k);
      if (!/^[가-힣]+$/.test(tailText)) continue;
      if (rest.startsWith(tailText)) {
        reject("BLANK_ANSWER_DUPLICATE", `정답 '${answer}' 뒤에 같은 글자(${tailText})가 겹침`);
        return;
      }
    }
    for (const [suffix, cond] of sorted) {
      if (!rest.startsWith(suffix)) continue;
      const next = rest[suffix.length] || "";
      if (suffix.length === 1 && /[가-힣A-Za-z0-9]/.test(next)) continue;
      const ok = particleConditionOk(cond, jong);
      if (ok === false) {
        reject("BLANK_PARTICLE_MISMATCH", `빈칸 뒤 조사 '${suffix}'가 정답 '${answer}'의 받침과 맞지 않음`);
        return;
      }
      break;
    }
    // "춥다"·"먹다" 같은 서술형 정답 뒤에 "이다"가 붙어 "춥다이다"가 되는 경우
    if (/다$/.test(answer) && PARTICLE_COPULA_AFTER_DA.test(rest)) {
      reject("BLANK_PARTICLE_MISMATCH", `정답 '${answer}' 뒤에 '이다'가 붙어 문장이 어색함`);
      return;
    }
  }
}

// ── 숫자 바로 뒤 조사 받침 (2026-12-17 윤우님 신고: 14951번 "5656는 46보다 작다") ──
// 아라비아 숫자를 읽으면 끝자리에서 받침이 정해집니다. 0(영·십·백·천·만…)·1(일)·3(삼)·6(육)·7(칠)·8(팔)은 받침이 있고,
// 2(이)·4(사)·5(오)·9(구)는 없습니다. 1·7·8은 ㄹ 받침이라 '으로'가 아니라 '로'를 씁니다.
// 숫자에 조사가 곧바로 붙은 경우만 보고("24시간은"·"3가지"·"1번"처럼 단위 명사가 낀 경우는 건드리지 않음)
// 읽는 소리에 맞게 고쳐 둡니다. 수가 두 번 겹쳐 찍힌 오타("5656는")는 고칠 수 없으므로 막습니다.
const NUMBER_PARTICLE_RX = /(?<![\dA-Za-z])(-?\d[\d,]*(?:\.\d+)?)(으로|로|이나|나|이랑|랑|이란|란|은|는|이|가|을|를|과|와)(?![가-힣])/g;
const NUMBER_JONG = { 0: true, 1: true, 2: false, 3: true, 4: false, 5: false, 6: true, 7: true, 8: true, 9: false };
const NUMBER_RIEUL = new Set([1, 7, 8]);
const NUMBER_PARTICLE_FAMILY = {
  은: "eun", 는: "eun", 이: "i", 가: "i", 을: "eul", 를: "eul", 과: "gwa", 와: "gwa",
  으로: "ro", 로: "ro", 이나: "ina", 나: "ina", 이랑: "irang", 랑: "irang", 이란: "iran", 란: "iran",
};
// 수가 두 번 겹쳐 찍힌 오타("5656는 46보다 작다" → 56). 연도(1919·2020)는 정상이므로 건너뜁니다.
const NUMBER_DOUBLED_RX = /(?<![\dA-Za-z.,])(\d{2})\1(?!\d)/g;

function numberParticleFor(numberText, particle) {
  const digits = String(numberText).replace(/,/g, "").replace(/^-/, "");
  const last = digits[digits.length - 1];
  if (!(last in NUMBER_JONG)) return particle;
  const digit = Number(last);
  const hasJong = NUMBER_JONG[digit];
  const rieul = NUMBER_RIEUL.has(digit);
  switch (NUMBER_PARTICLE_FAMILY[particle]) {
    case "eun": return hasJong ? "은" : "는";
    case "i": return hasJong ? "이" : "가";
    case "eul": return hasJong ? "을" : "를";
    case "gwa": return hasJong ? "과" : "와";
    case "ro": return hasJong && !rieul ? "으로" : "로";
    case "ina": return hasJong ? "이나" : "나";
    case "irang": return hasJong ? "이랑" : "랑";
    case "iran": return hasJong ? "이란" : "란";
    default: return particle;
  }
}

function doubledNumberIn(text) {
  for (const match of String(text ?? "").matchAll(NUMBER_DOUBLED_RX)) {
    const value = Number(match[0]);
    if (value >= 1900 && value <= 2099) continue;
    return match[0];
  }
  return null;
}

function gateNumberParticles(row, { reject, fixes }) {
  const texts = [row.question, row.answer, row.explanation, ...(Array.isArray(row.options) ? row.options : [])];
  for (const text of texts) {
    const doubled = doubledNumberIn(text);
    if (doubled) {
      reject("NUMBER_DOUBLED", `수가 두 번 겹쳐 찍힘(${doubled}) — 예: '5656는 46보다 작다'`);
      return;
    }
  }
  let changed = 0;
  const fixText = (text) => (text == null ? text : String(text).replace(NUMBER_PARTICLE_RX, (whole, number, particle) => {
    const fixed = numberParticleFor(number, particle);
    if (fixed !== particle) changed += 1;
    return number + fixed;
  }));
  row.question = fixText(row.question);
  row.answer = fixText(row.answer);
  row.explanation = fixText(row.explanation);
  if (Array.isArray(row.options)) row.options = row.options.map(fixText);
  if (changed) fixes.push(`숫자 뒤 조사 받침 ${changed}곳 정리`);
}

function gateShort(row, { reject, fixes }) {
  if (Array.isArray(row.options) && row.options.length) {
    fixes.push("주관식 보기 제거");
    row.options = [];
  }
  const answer = row.answer;
  if (/[()（）\[\]{}]/.test(answer)) { reject("SHORT_ANSWER_PAREN", `정답에 괄호 설명(${answer})`); return; }
  if (/또는|혹은|\/|,/.test(answer) && !/^\d+\/\d+$/.test(answer)) {
    reject("SHORT_ANSWER_ALTERNATIVES", `정답에 복수 후보(${answer})`);
    return;
  }
  if (!isClearShortAnswer(answer)) { reject("SHORT_ANSWER_WEAK", `단일 확실 정답이 아님(${answer})`); return; }
  const target = blankLengthOf(answer);
  const runs = blankRuns(row.question);
  if (!runs.length) return; // 밑줄 없는 주관식은 학생 화면이 입력칸을 따로 그립니다.
  const corrected = normalizeShortBlank(row.question, answer);
  if (corrected !== row.question) {
    row.question = corrected;
    fixes.push(`빈칸 밑줄을 정답 ${target}자에 맞춤`);
  }
  const after = blankRuns(row.question);
  if (!after.length) return;
  const shared = /공통/.test(row.question);
  if (after.length === 1 || shared) {
    if (after.some((run) => run.length !== target)) {
      reject("SHORT_BLANK_MISMATCH", `빈칸 밑줄(${after.map((r) => r.length).join(",")})과 정답 글자 수(${target}) 불일치`);
      return;
    }
  }
  gateBlankParticles(row, { reject });
}

function gateVisual(row, { reject, fixes, allowPendingImages }) {
  const svg = String(row.svg_markup ?? "").trim();
  const imageUrl = String(row.image_url ?? "").trim();
  const imageAlt = String(row.image_alt ?? "").trim();
  const question = String(row.question ?? "");
  const requireVisual = needsVisual(question, row.question_type);
  const hasVisual = Boolean(svg) || Boolean(imageUrl) || (allowPendingImages && !svg && Boolean(imageAlt) && !imageUrl);

  if (requireVisual && !hasVisual) {
    reject("VISUAL_REQUIRED_MISSING", "발문이 그림·사진·표·그래프를 가리키는데 시각자료(image_url/svg_markup)가 없음");
    return;
  }
  if (!svg) {
    if (imageUrl) row.image_url = imageUrl;
    if (imageAlt) row.image_alt = imageAlt;
    row.svg_markup = null;
    return;
  }

  // ① 문법·구조: 허용 태그만 남겼을 때 살아남는지, viewBox가 있는지, 태그가 닫히는지.
  const cleaned = sanitizeSvgMarkup(svg);
  if (!cleaned) { reject("SVG_INVALID", "SVG 문법 오류(허용 태그·속성만으로 정리되지 않음)"); return; }
  if (!/viewBox\s*=\s*["'][^"']+["']/i.test(cleaned)) { reject("SVG_NO_VIEWBOX", "SVG에 viewBox 없음"); return; }
  if (!svgTagsBalanced(cleaned)) { reject("SVG_UNBALANCED", "SVG 태그가 닫히지 않음"); return; }
  if (cleaned !== svg) { row.svg_markup = cleaned; fixes.push("SVG 안전 정리"); }

  const textElements = [...cleaned.matchAll(SVG_TEXT_BLOCK)].map((match) => ({ attrs: match[1] || "", text: squeeze(stripTags(match[2])) }));
  const texts = textElements.map((item) => item.text);
  const answer = squeeze(row.answer);

  // ② 정답 스포일러: 빨간 글씨로 정답을 적어 둔 경우(모든 유형),
  //    주관식은 정답 글자가 그대로 보이는 경우. 단, 숫자 정답은 표·자·그래프의 눈금처럼 자료 자체에
  //    적혀 있는 것이 정상이므로 글자 정답만 봅니다.
  // ②-1 발문이 SVG 표·그림 내용을 글이나 불릿으로 그대로 다시 적은 경우(2026-12-16 과학 신고: "보기 텍스트와 표가 똑같음")
  //     - "그림 설명:" 블록을 본문에 붙인 경우
  //     - 불릿 목록이 SVG 글자·값을 그대로 옮긴 경우
  //     - 화살표로 이은 순서(입→위→작은창자→①→콩팥)처럼 긴 SVG 문구를 본문에 그대로 쓴 경우
  const promptCompact = compact(question);
  const svgTexts = texts.filter(Boolean);
  const visualDescBlock = /(?:그림|표|자료)\s*설명\s*:/.test(question);
  const bulletLines = String(question).split(/\n/).filter((line) => /^\s*[-•·]\s+/.test(line));
  const svgTokens = [...new Set(svgTexts.flatMap((text) => text.match(/\d+(?:\.\d+)?|[가-힣A-Za-z]{2,}/g) || []))];
  const bulletHits = svgTokens.filter((token) => compact(token) && promptCompact.includes(compact(token)));
  const arrowEcho = svgTexts.find((text) => /→/.test(text) && compact(text).length >= 6 && promptCompact.includes(compact(text)));
  if (visualDescBlock || arrowEcho || (bulletLines.length >= 2 && bulletHits.length >= 3)) {
    reject("PROMPT_REPEATS_VISUAL", "발문이 그림·표(SVG)의 내용을 똑같이 다시 적음(불릿·그림 설명·화살표 순서)");
    return;
  }
  const redSpoiler = answer && textElements.some((item) => item.text && compact(item.text) === compact(answer) && SVG_RED_COLOR.test(item.attrs));
  if (redSpoiler) { reject("SVG_ANSWER_SPOILER", "SVG에 정답을 표시한 빨간 텍스트"); return; }
  if (row.question_type === "주관식" && answer && !/^[\d.,]+$/.test(answer)) {
    const tableBox = svgTableBox(cleaned, textElements.length);
    const leaks = textElements.some((item) => {
      if (!item.text || compact(item.text) !== compact(answer)) return false;
      // 표 격자 안의 값(행·열 이름, 데이터)은 자료 자체이므로 노출로 보지 않습니다.
      if (tableBox) {
        const x = svgNumber(item.attrs, "x");
        const y = svgNumber(item.attrs, "y");
        if (x !== null && y !== null && insideBox(tableBox, x, y)) return false;
      }
      return true;
    });
    if (leaks) { reject("SVG_ANSWER_SPOILER", `SVG 안에 주관식 정답(${answer})이 그대로 보임`); return; }
  }

  // ③ 빈칸 불일치: SVG 안의 밑줄이 하나뿐이면 주관식 정답 글자 수와 같아야 합니다.
  const svgBlanks = texts.flatMap((text) => [...text.matchAll(BLANK_RUN)].map((match) => match[0].length));
  if (row.question_type === "주관식" && svgBlanks.length === 1) {
    const target = blankLengthOf(answer);
    if (target > 0 && svgBlanks[0] !== target) {
      reject("SVG_BLANK_MISMATCH", `SVG 빈칸 밑줄(${svgBlanks[0]})과 정답 글자 수(${target}) 불일치`);
      return;
    }
  }
}

function svgTagsBalanced(markup) {
  const stack = [];
  const tagPattern = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  let found;
  while ((found = tagPattern.exec(markup)) !== null) {
    const [, closing, name, , selfClosing] = found;
    if (selfClosing) continue;
    if (closing) {
      if (stack.pop() !== name) return false;
      continue;
    }
    stack.push(name);
  }
  return stack.length === 0;
}

// 생성 결과(visual) 모양과 DB 행 모양을 하나로 맞춥니다.
function normalizeInput(input) {
  const row = { ...(input || {}) };
  if (!Array.isArray(row.options)) row.options = row.options == null ? [] : row.options;
  const visual = row.visual && typeof row.visual === "object" ? row.visual : null;
  delete row.visual;
  if (visual) {
    if (visual.kind === "svg" && !row.svg_markup) row.svg_markup = visual.svg ?? null;
    if (visual.kind === "image" && !row.image_url) row.image_url = visual.image_url ?? null;
    if (visual.image_alt && !row.image_alt) row.image_alt = visual.image_alt;
  }
  return row;
}
