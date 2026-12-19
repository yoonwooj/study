// 문제 생성 규칙(프롬프트·JSON 스키마·검증)을 한 곳에 모읍니다.
// Cloudflare Worker(worker/index.js)와 대량 생성 스크립트(scripts/bulk-generate-questions.mjs)가
// 같은 규칙을 쓰도록 여기서 export 합니다. Worker에 번들되므로 외부 의존성은 두지 않습니다.

export const QUESTION_TYPE_MIX = { choice: 7, ox: 7, short: 6 };
export const QUESTIONS_PER_SET = 20;
export const SETS_PER_UNIT = 5;

// 1~3학년은 gpt-4.1-mini, 4~6학년은 최상위 모델을 씁니다(비용·품질 분기).
export const MODEL_BY_GRADE = {
  1: "gpt-4.1-mini",
  2: "gpt-4.1-mini",
  3: "gpt-4.1-mini",
  4: "gpt-5.1",
  5: "gpt-5.1",
  6: "gpt-5.1",
};
export const IMAGE_MODEL = "gpt-image-1";

export function modelForGrade(grade) {
  return MODEL_BY_GRADE[Number(grade)] || "gpt-4.1-mini";
}

// 출판사 교과서 차례에 인쇄된 단원명이 조사·어순 하나만 다르게 적힌 경우(2022 개정 검정 교과서
// 공식 차례 원문 확인), 같은 단원으로 묶이도록 정규화 결과를 하나로 맞춥니다.
// textbook_units.unit_name 원문은 그대로 두고 묶음 키에만 씁니다.
const UNIT_NAME_VARIANTS = {
  // 6-1 사회: YBM '민주주의와 시민의 참여' ↔ 나머지 7개 출판사 '민주주의와 시민 참여'
  "민주주의와시민의참여": "민주주의와시민참여",
  // 4-2 사회: 미래엔 '지역문제 해결과 지역을 알리는 노력' ↔ 나머지 7개 출판사 '지역문제를 해결하고 지역을 알리는 노력'
  "지역문제해결과지역을알리는노력": "지역문제를해결하고지역을알리는노력",
};

// 출판사만 다른 같은 단원을 묶을 때 쓰는 이름 정규화.
// 예: "2. 일상에서 만나는 과거", "일상에서 만나는 과거" → "일상에서만나는과거"
export function normalizeUnitName(name) {
  const normalized = String(name ?? "")
    .replace(/^\s*\d+\s*[.)]\s*/, "")
    .replace(/[\s.·ㆍ\-–—(){}[\]"'’‘,:;!?]/g, "")
    .toLowerCase();
  return UNIT_NAME_VARIANTS[normalized] || normalized;
}

// 단원 묶음 키: 같은 학년·학기·과목에서 단원명이 같은 출판사 단원은 내용이 같다고 봅니다.
// 5-2 과학처럼 출판사마다 2·3단원 번호가 서로 바뀐 단원도 이름으로 묶이도록 단원 번호는 키에 넣지 않습니다.
export function unitGroupKey(unit) {
  return [unit.grade, unit.semester, unit.subject, normalizeUnitName(unit.unit_name)].join("|");
}

// 대표 단원은 세부 주제가 가장 많은 단원을 고르고, 같으면 문제가 많은 단원, 그다음 id가 작은 단원을 씁니다.
export function pickRepresentative(units, questionCountByUnit = {}) {
  const sorted = [...units].sort((a, b) => {
    const topicDiff = topicTitles(b).length - topicTitles(a).length;
    if (topicDiff) return topicDiff;
    const questionDiff = (questionCountByUnit[b.id] || 0) - (questionCountByUnit[a.id] || 0);
    if (questionDiff) return questionDiff;
    return Number(a.id) - Number(b.id);
  });
  return sorted[0];
}

export function topicTitles(unit) {
  const topics = Array.isArray(unit?.detailed_topics) ? unit.detailed_topics : [];
  return topics
    .slice()
    .sort((a, b) => (Number(a?.topic_order) || 0) - (Number(b?.topic_order) || 0))
    .map((topic) => String(topic?.topic_title ?? "").trim())
    .filter(Boolean);
}

// ── 주관식 입력칸 초성 힌트 ───────────────────────────────────────────
// 정답 자체는 내려주지 않고, 입력칸 placeholder에 쓸 초성만 계산해 내려줍니다.
// 예: '나침반' → 'ㄴㅊㅂ' / '문화 존중' → 'ㅁㅎ ㅈㅈ' / 숫자·영문 정답 → ''(힌트 없음)
// src/lib/hint.js 의 chosungOf() 와 반드시 같은 규칙을 유지해야 합니다.
const HINT_CHOSUNG = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

export function chosungHint(answer) {
  const text = String(answer ?? "").normalize("NFC").trim();
  if (!text) return "";
  let out = "";
  let syllables = 0;
  for (const ch of text) {
    if (ch === " ") { out += " "; continue; }
    const code = ch.charCodeAt(0) - 0xac00;
    // 한글 음절(가~힣)이 아니면 정답이 그대로 드러날 수 있으므로 힌트를 주지 않습니다.
    if (code < 0 || code > 11171) return "";
    out += HINT_CHOSUNG[Math.floor(code / 588)];
    syllables += 1;
  }
  return syllables ? out : "";
}

// ── 주관식 '힌트보기' 3초 표시 문자열 ──────────────────────────────────
// 정답을 그대로 내려줄 수 없으므로, 문제를 내려줄 때 서버가 한 글자만 랜덤으로 뽑아
// 입력칸에 3초 동안 보여 줄 문자열을 미리 만들어 둡니다(응답 필드 hh).
//  2글자 이상: '_ 주 _ _' 처럼 뽑힌 한 글자만 보이고 나머지(공백 제외)는 '_' 로 가림
//  1글자 한글(가~힣): '모음 힌트: ㅏ' (중성 모음)
//  1글자 숫자: '한 자리 숫자' / 그 밖의 1글자: '1글자'
// src/lib/hint.js 의 shortRevealHint() 와 반드시 같은 규칙을 유지해야 합니다.
const HINT_VOWELS = ["ㅏ", "ㅐ", "ㅑ", "ㅒ", "ㅓ", "ㅔ", "ㅕ", "ㅖ", "ㅗ", "ㅘ", "ㅙ", "ㅚ", "ㅛ", "ㅜ", "ㅝ", "ㅞ", "ㅟ", "ㅠ", "ㅡ", "ㅢ", "ㅣ"];

export function shortRevealHint(answer, rng = Math.random) {
  const text = String(answer ?? "").normalize("NFC").trim();
  if (!text) return "";
  const chars = [...text];
  const slots = [];
  for (let i = 0; i < chars.length; i += 1) if (!/\s/.test(chars[i])) slots.push(i);
  if (!slots.length) return "";
  if (slots.length === 1) {
    const ch = chars[slots[0]];
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code <= 11171) return `모음 힌트: ${HINT_VOWELS[Math.floor((code % 588) / 28)]}`;
    return /[0-9]/.test(ch) ? "한 자리 숫자" : "1글자";
  }
  const roll = Math.min(0.999999, Math.max(0, Number(rng()) || 0));
  const pick = slots[Math.floor(roll * slots.length)];
  const words = [];
  let word = "";
  for (let i = 0; i < chars.length; i += 1) {
    if (/\s/.test(chars[i])) { words.push(word); word = ""; continue; }
    word += `${word ? " " : ""}${i === pick ? chars[i] : "_"}`;
  }
  words.push(word);
  return words.join("  ");
}

// ── 주관식 본문 빈칸(밑줄) 자동 보정 ───────────────────────────────────
// 문제 생성 모델은 밑줄 길이를 제각각(정답 '작은' 2글자인데 '____' 4개)으로 쓰고, 저장된 뒤
// 정답이 바뀌어 글자 수가 어긋나는 문제도 있습니다. 학생 화면으로 나가는 모든 경로(일일 학습·
// 단원평가·방학 총복습·미리보기·이어풀기·오답노트·어드민 검수)에서 밑줄을 정확히
// '_'.repeat(정답 글자 수)로 맞춰, 빈칸 길이만 보고 몇 글자를 채울지 알 수 있게 합니다.
// src/lib/hint.js 의 normalizeBlank()·blankLengthOf() 와 반드시 같은 규칙을 유지해야 합니다.
const BLANK_RUN = /_+/g;
const BLANK_FULLWIDTH = /＿/g; // 전각 밑줄도 같은 빈칸으로 봅니다.
const BLANK_MAX_LENGTH = 20; // 주관식 정답 검증 상한(10자)을 넘는 예전 데이터까지만 맞추고, 말도 안 되게 긴 밑줄은 두지 않습니다.
const BLANK_SHARED_HINT = /공통/; // '빈칸에 공통으로 들어갈 말'은 여러 밑줄이 같은 정답입니다.
const BLANK_TAIL_BEFORE = /[?？.!。]\s*$/; // 물음표·마침표 뒤에 꼬리처럼 붙은 밑줄(':' 뒤는 초성·모음처럼 다른 빈칸일 수 있어 남깁니다)

// 정답에서 공백·문장부호를 뺀 글자 수 = 빈칸 밑줄 개수.
export function blankLengthOf(answer) {
  return compactOf(answer).length;
}

// 문제 본문의 밑줄을 정답 글자 수에 맞춰 돌려줍니다. 손댈 필요가 없으면 원문 그대로 돌려줍니다.
export function normalizeShortBlank(text, answer) {
  // 전각 밑줄(＿)은 반각(_)으로 맞춘 뒤 같은 규칙으로 길이를 맞춥니다.
  const source = String(text ?? "").replace(BLANK_FULLWIDTH, "_");
  const target = blankLengthOf(answer);
  if (!source || target < 1 || target > BLANK_MAX_LENGTH) return source;
  const runs = [...source.matchAll(new RegExp(BLANK_RUN.source, "g"))];
  if (!runs.length) return source;

  // 문장 끝 '? ____' 처럼 남은 빈칸은 바로 아래 정답 입력칸이 그 자리를 맡으므로 지웁니다.
  let body = source;
  const last = runs[runs.length - 1];
  const tail = body.slice(last.index + last[0].length);
  if (!tail.trim() && BLANK_TAIL_BEFORE.test(body.slice(0, last.index))) {
    body = body.slice(0, last.index).replace(/\s+$/, "");
  }
  const rest = [...body.matchAll(new RegExp(BLANK_RUN.source, "g"))];
  if (!rest.length) return body;
  // 빈칸이 여러 개면 빈칸마다 답이 다를 수 있으므로, '공통' 정답 문제일 때만 한 길이로 맞춥니다.
  if (rest.length > 1 && !BLANK_SHARED_HINT.test(source)) return body;
  return body.replace(new RegExp(BLANK_RUN.source, "g"), "_".repeat(target));
}

// ── 주관식 채점·검증 규칙 ─────────────────────────────────────────────
// 서버(student_quiz 세션 채점 RPC)와 브라우저(lib/quiz.js)는 공백·기호를 무시하고 비교합니다.
// 그래서 '빈칸에 들어갈 정답'이 글자 하나까지 같아야 하는데, 조사·관형사(~적, ~의)에 따라
// 답이 갈리는 복합 구문은 아무리 정규화해도 자동 채점이 흔들립니다. 그런 유형은 아예 금지합니다.
export const SHORT_ANSWER_MAX_COMPACT_LENGTH = 10;

// 관형사·복합 구문이라 답이 갈리는 어미.
// '정의'·'주의'·'합의'처럼 한 단어로 굳은 개념어가 있으므로 '~의'는 넣지 않는다.
const AMBIGUOUS_SUFFIXES = ["적", "적인", "적으로", "과정", "현상", "때문", "경우", "듯이", "처럼", "보다"];
const SENTENCE_ENDINGS = /(?:니다|합니다|습니다|해요|예요|이에요|어요|아요|지요|까요|나요|네요|죠|이다|한다|된다|있다|없다)$/;

const compactOf = (value) => String(value ?? "").replace(/[\s.,!?·・、"'’‘(){}\[\]<>~\-–—]/g, "");

// 정답 하나가 '확실한 단답형'인지 판정합니다.
// canonical=true 이면 정답 칸(answer) 자체이므로 띄어쓰기 없는 한 덩어리를 요구합니다.
export function isClearShortAnswer(answer, { canonical = true } = {}) {
  const text = String(answer ?? "").trim();
  if (!text) return false;
  if (canonical && /\s/.test(text)) return false; // 띄어 쓴 복합어는 정답 칸에 두지 않는다.
  const compact = compactOf(text);
  if (!compact) return false;
  if (compact.length > SHORT_ANSWER_MAX_COMPACT_LENGTH) return false;
  if (/[.!?。？！,、]$/.test(text)) return false;
  if (/[,.!?。？！,、]/.test(compact)) return false;
  if (SENTENCE_ENDINGS.test(compact)) return false;
  if (compact.length >= 3 && /다$/.test(compact)) return false; // "변한다", "자란다" 같은 서술형
  if (AMBIGUOUS_SUFFIXES.some((suffix) => compact.endsWith(suffix))) return false;
  // "문화적차이"·"물질의상태"처럼 관형사가 낱말 안에 들어간 복합어도 답이 갈린다.
  if (/적./.test(compact) || /.의./.test(compact)) return false;
  // 한 덩어리(띄어쓰기 없음)면 "문화 차이" 같은 복합 구문은 위에서 이미 걸러진다.
  // '호랑이'·'아이'처럼 조사처럼 보이는 글자로 끝나는 낱말이 많아 조사 철자는 따로 막지 않는다.
  return true;
}

// acceptable_answers는 '같은 답의 다른 표기'(띄어쓰기·숫자/한글 수사)만 허용합니다.
export function isAcceptableVariant(canonical, variant) {
  const base = compactOf(canonical);
  const other = compactOf(variant);
  if (!base || !other || base === other) return false; // 완전히 같은 표기는 저장하지 않는다.
  if (other.length > SHORT_ANSWER_MAX_COMPACT_LENGTH + 2) return false;
  if (/[.!?。？！,、]/.test(other)) return false;
  if (SENTENCE_ENDINGS.test(other)) return false;
  return true;
}

export function cleanAcceptableAnswers(answer, variants) {
  const list = Array.isArray(variants) ? variants : [];
  const out = [];
  for (const variant of list) {
    const text = String(variant ?? "").trim();
    if (!isAcceptableVariant(answer, text)) continue;
    if (!out.includes(text)) out.push(text);
    if (out.length >= 3) break;
  }
  return out;
}

// 한 문제를 검증합니다. 통과하면 { ok:true, question } 형태로 정리된 값을 돌려줍니다.
export function validateQuestion(raw, { allowImages = false } = {}) {
  const fail = (reason) => ({ ok: false, reason });
  if (typeof raw?.question !== "string" || !raw.question.trim()) return fail("문제 문장 없음");
  if (typeof raw?.topic_name !== "string" || !raw.topic_name.trim()) return fail("topic_name 없음");
  if (typeof raw?.answer !== "string" || !raw.answer.trim()) return fail("answer 없음");
  if (typeof raw?.explanation !== "string" || !raw.explanation.trim()) return fail("해설 없음");
  if (!["쉬움", "보통", "어려움"].includes(raw?.difficulty)) return fail("난이도 값 오류");
  if (!Array.isArray(raw?.options)) return fail("options 형식 오류");
  if (!["객관식", "OX", "주관식"].includes(raw?.question_type)) return fail("유형 값 오류");

  const visual = normalizeVisual(raw.visual, { allowImages });
  if (visual === null) return fail("시각자료 형식 오류");

  if (raw.question_type === "객관식") {
    const options = raw.options.map((option) => String(option ?? "").trim());
    if (options.length !== 5 || options.some((option) => !option)) return fail("객관식 보기 5개 아님");
    if (new Set(options).size !== 5) return fail("객관식 보기 중복");
    let choiceAnswer = raw.answer.trim();
    if (!options.includes(choiceAnswer)) {
      // 모델이 보기와 띄어쓰기·기호만 다르게 쓴 경우는 그 보기로 정답을 맞춰 준다.
      const sameShape = (value) => String(value).replace(/[\s.,!?·・、"'’‘(){}\[\]<>~\-–—]/g, '');
      const matches = options.filter((option) => sameShape(option) === sameShape(choiceAnswer));
      if (matches.length !== 1) return fail("객관식 정답이 보기에 없음");
      choiceAnswer = matches[0];
    }
    return { ok: true, question: { ...raw, options, answer: choiceAnswer, acceptable_answers: [], visual } };
  }
  if (raw.question_type === "OX") {
    if (raw.options.length !== 2) return fail("OX 보기 개수 오류");
    const answer = raw.answer.trim().toUpperCase();
    if (!["O", "X"].includes(answer)) return fail("OX 정답 값 오류");
    return { ok: true, question: { ...raw, options: ["O", "X"], answer, acceptable_answers: [], visual } };
  }
  // 주관식
  if (raw.options.length !== 0) return fail("주관식에 보기가 있음");
  const answer = raw.answer.trim();
  if (!isClearShortAnswer(answer)) return fail(`주관식 정답이 확실하지 않음(${answer})`);
  return { ok: true, question: { ...raw, answer, acceptable_answers: cleanAcceptableAnswers(answer, raw.acceptable_answers), visual } };
}

function normalizeVisual(visual, { allowImages }) {
  if (visual == null) return { kind: "none" };
  if (typeof visual !== "object") return null;
  const kind = String(visual.kind ?? "none");
  const alt = String(visual.image_alt ?? "").trim().slice(0, 200);
  const imagePrompt = String(visual.image_prompt ?? "").trim().slice(0, 600);
  if (kind === "none") return { kind: "none" };
  if (kind === "svg") {
    const svg = sanitizeSvgMarkup(String(visual.svg ?? ""));
    if (!svg) return { kind: "none" }; // 도형을 못 그렸으면 시각자료 없이 출제한다.
    return { kind: "svg", svg, image_alt: alt };
  }
  if (kind === "image") {
    if (!allowImages) return { kind: "none" }; // 매일 생성에서는 그림 생성 비용을 쓰지 않는다.
    if (!imagePrompt) return { kind: "none" };
    return { kind: "image", image_prompt: imagePrompt, image_alt: alt };
  }
  return null;
}

// 화면에 넣어도 되는 SVG만 남깁니다(스크립트·이벤트 속성·외부 링크 제거).
// 브라우저(src/lib/visual.js)에도 같은 규칙이 있어, 워커는 저장 전에 한 번 더 거릅니다.
export const SVG_ALLOWED_TAGS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "defs", "linearGradient", "radialGradient", "stop", "marker",
  "pattern", "clipPath", "title", "desc",
]);
const SVG_ALLOWED_ATTRS = new Set([
  "viewBox", "width", "height", "xmlns", "role", "aria-label", "aria-hidden",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-dasharray",
  "stroke-linecap", "stroke-linejoin", "stroke-opacity", "opacity", "d", "points",
  "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height",
  "dx", "dy", "transform", "font-size", "font-family", "font-weight", "text-anchor",
  "dominant-baseline", "letter-spacing", "id", "offset", "stop-color", "stop-opacity",
  "gradientUnits", "gradientTransform", "markerWidth", "markerHeight", "refX", "refY",
  "orient", "patternUnits", "clip-path", "class", "style",
]);

export function sanitizeSvgMarkup(markup) {
  const source = String(markup ?? "").trim();
  if (!source || source.length > 20000) return "";
  if (!/^<svg[\s>]/i.test(source)) return "";
  if (/<\s*(script|foreignObject|iframe|object|embed|image|use|a)\b/i.test(source)) return "";
  if (/\son[a-z]+\s*=/i.test(source)) return "";
  if (/javascript:/i.test(source)) return "";
  // 허용 태그·속성만 남긴 단순 재작성. 파싱 라이브러리 없이 정규식으로 태그를 훑습니다.
  const cleaned = source.replace(/<([a-zA-Z][\w:-]*)((?:\s+[^<>]*?)?)(\/?)>/g, (match, tag, attrs, selfClose) => {
    if (!SVG_ALLOWED_TAGS.has(tag)) return "";
    const kept = [];
    const attrPattern = /([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let found;
    while ((found = attrPattern.exec(attrs || "")) !== null) {
      const name = found[1];
      const value = found[3] ?? found[4] ?? "";
      if (!SVG_ALLOWED_ATTRS.has(name)) continue;
      if (/javascript:|data:text\/html/i.test(value)) continue;
      if (name === "style" && /expression|url\(\s*['"]?https?:/i.test(value)) continue;
      kept.push(`${name}="${value.replace(/"/g, "&quot;")}"`);
    }
    const body = kept.length ? " " + kept.join(" ") : "";
    return `<${tag}${body}${selfClose ? " /" : ""}>`;
  });
  if (!/<\/svg>\s*$/i.test(cleaned)) return "";
  return cleaned;
}

// ── 프롬프트·스키마 ────────────────────────────────────────────────
export function questionJsonSchema({ topics, allowImages = false }) {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      questions: {
        type: "array",
        minItems: QUESTIONS_PER_SET,
        maxItems: QUESTIONS_PER_SET,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            question: { type: "string" },
            topic_name: {
              type: "string",
              enum: topics.length ? topics : ["단원 전체"],
            },
            question_type: { type: "string", enum: ["객관식", "OX", "주관식"] },
            options: { type: "array", items: { type: "string" }, minItems: 0, maxItems: 5 },
            answer: { type: "string" },
            acceptable_answers: { type: "array", items: { type: "string" }, minItems: 0, maxItems: 3 },
            explanation: { type: "string" },
            difficulty: { type: "string", enum: ["쉬움", "보통", "어려움"] },
            visual: {
              type: "object",
              additionalProperties: false,
              properties: {
                kind: { type: "string", enum: allowImages ? ["none", "svg", "image"] : ["none", "svg"] },
                svg: { type: "string" },
                image_prompt: { type: "string" },
                image_alt: { type: "string" },
              },
              required: ["kind", "svg", "image_prompt", "image_alt"],
            },
          },
          required: [
            "question", "topic_name", "question_type", "options", "answer",
            "acceptable_answers", "explanation", "difficulty", "visual",
          ],
        },
      },
    },
    required: ["questions"],
  };
}

export const UNDERLINE_RULES = `〈지문 밑줄(<u>) 규칙〉
지문 속의 특정 낱말·어구를 가리키며 "밑줄 친"이라고 쓰려면, 지문 안의 바로 그 글자에 <u>와 </u>를 붙인다.
예: “…장면이 특히 <u>인상적이었다</u>. 나도 주변을 더 둘러보아야겠다고 다짐했다.” → 발문: “밑줄 친 ‘인상적이었다’의 의미로 알맞은 것은?”
- 밑줄은 지문 안에서 가리키는 글자에만, 한 번만 붙인다(발문에서 다시 이름을 부를 때는 붙이지 않는다).
- 밑줄 표시를 넣지 않았다면 "밑줄 친"·"밑줄 그은"이라는 말을 아예 쓰지 않는다. 지문 없이 밑줄을 말하는 문제는 만들지 않는다.
- 밑줄은 빈칸(_)과 다른 표시이다. 빈칸은 정답이 들어갈 자리에만 쓴다.
- 문제 본문에서 쓸 수 있는 태그는 <u>·<b>·<i>·<br>뿐이다.`;

export const SHORT_ANSWER_RULES = `〈주관식 정답 규칙 — 주관식 6문제 모두 반드시 지킨다〉
주관식은 '학생이 무엇을 쓰든 정답이 글자까지 하나로 확정되는 문제'만 낸다. 아래 세 가지 유형만 허용한다.
(가) 고유명사로 고정된 답: 인물·지명·국가·역사 사건·작품·작가·문화재 이름 (예: "세종대왕", "한강", "임진왜란", "훈민정음")
(나) 교과서에 한 단어로 제시되는 핵심 개념어 (예: "광합성", "증산작용", "용해", "분모", "수평선")
(다) 순수한 숫자 또는 수식의 결과 (예: "12", "3/4") — 단위(cm, 개, 원, 명 등)는 문제 문장 안에 쓰고 answer에는 숫자만 넣는다.
다음은 절대 주관식으로 내지 않는다. 이런 개념은 객관식이나 OX 문제로 바꿔 출제한다.
- 조사·관형사가 붙어 답이 갈리는 복합 구문: "문화 차이/문화적 차이", "환경 오염/환경오염 현상"처럼 "~적", "~의", "~적인", "~과정", "~현상", "~때문"이 붙는 답
- 두 단어 이상을 이어 붙여야 하는 답, 문장형·서술형 답("~이다", "~해요", "~한다", "~한다는 것")
- 동의어가 여럿이라 어느 것을 써도 맞다고 볼 수 있는 답
- 사람에 따라 다르게 표현할 수 있는 감상·의견·설명
그 밖의 규칙
1) answer는 띄어쓰기 없는 한 덩어리(1~10자)이고 마침표를 찍지 않는다. 해설에서는 정답 단어를 한 번 더 분명하게 밝힌다.
2) 같은 답의 다른 표기(띄어쓰기만 다른 고유명사, 숫자와 한글 수사)만 acceptable_answers에 0~2개 넣는다. 뜻이 다른 표현은 넣지 않는다.
3) 문제 문장에는 정답이 들어갈 자리를 밑줄(____)로 표시하고, 답이 하나로 좁혀지도록 조건을 분명히 쓴다.
4) 주관식 정답 후보가 마땅치 않으면 주관식을 억지로 만들지 말고, 그 개념을 객관식·OX로 돌려 20문제와 유형 배분(5지선다 7, OX 7, 주관식 6)을 지킨다.`;

export const VISUAL_RULES = (allowImages) => `〈시각자료 규칙 — 20문제 세트마다 시각자료를 반드시 넣는다〉
시각자료는 장식이 아니라 문제를 푸는 데 필요한 자료다. 20문제 세트마다 시각자료가 붙은 문제를 최소 2개 이상 넣는다(권장 3~4개, 6개를 넘기지 않는다).
아래 경우에는 반드시 시각자료를 붙인다. 자료가 없으면 문제가 성립하지 않는 유형이다.
- 도형·그림·그래프·표·지도·실험 장치·도해·순서도처럼 글로 설명하면 이해가 어려운 문제 → kind="svg". svg 필드에 <svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg">로 시작하는 완전한 SVG 문자열을 넣는다.
  · 사용 가능 태그: svg, g, path, rect, circle, line, polyline, polygon, text, defs, linearGradient, stop, title, desc
  · 금지: script, foreignObject, image, use, a, on* 이벤트 속성, 외부 URL, style에 url() 넣기
  · 글자는 <text>로 넣고 font-size는 12~16, 색은 #1F2937·#10B981·#E5E7EB 계열만 쓴다. 배경은 넣지 않는다.
  · 그래프 축·막대·표 칸의 숫자와 이름은 문제 문장과 정확히 일치해야 한다. 문제에 없는 값을 그리지 않는다.
  · 표는 rect와 line으로 칸을 나누고 <text>로 값을 넣되, 문제에서 물은 칸은 비우거나 ?로 표시한다.
- ${allowImages ? '실물·동식물·자연 현상·문화재·유물·생활 장면·사건 현장처럼 사진이 있어야 상황을 떠올리기 쉬운 문제 → kind="image". 자료·장면을 보여 주고 묻는 문제에는 적극적으로 쓴다(세트당 0~2개). image_prompt에는 무엇이 어디에 있는지 장면을 먼저 한 문장으로 쓰고(예: "도토리를 든 다람쥐가 참나무 아래에 앉아 있다"), 이어서 "초등 교과서 삽화, 실사 느낌, 글자 없음, 흰 배경, 정면" 조건을 넣는다. image_alt에는 그림 설명을 15자 안팎으로 쓴다.' : 'kind="image"는 쓰지 않는다(이번 생성에서는 그림 파일을 만들지 않는다). 사진이 필요한 문제는 글로 상황을 설명해 풀 수 있게 다시 쓰고 kind="none"으로 둔다.'}
- 시각자료가 정말 필요 없는 문제(개념 확인·어휘·추론)만 kind="none", svg="", image_prompt="", image_alt=""로 둔다. 한 세트에서 none이 대부분이면 이 규칙을 어긴 것이다.
- 같은 세트 안에서 시각자료 문제가 서로 다른 유형(객관식·OX·주관식)에 고루 섞이게 한다.`;

export function buildQuestionPrompt({
  unit,
  setNo = 1,
  totalSets = 1,
  allowImages = false,
  previousQuestions = [],
  retryNote = "",
}) {
  const topics = topicTitles(unit);
  const topicList = topics.length ? topics.join(" / ") : unit.unit_name;
  const previousBlock = previousQuestions.length
    ? `\n이전 세트에서 이미 낸 문제(같은 문제를 다시 내지 않는다):\n${previousQuestions.slice(0, 40).map((q) => `- ${q}`).join("\n")}`
    : "";
  const modelName = modelForGrade(unit.grade);  return `너는 대한민국 초등학교 교육과정에 맞춰 평가 문항을 만드는 교사다.
지금 만드는 것은 ${unit.grade}학년 ${unit.semester}학기 ${unit.subject} '${unit.unit_number}. ${unit.unit_name}' 단원의 ${totalSets}세트 중 ${setNo}번째 세트다.
정확히 20개의 서로 다른 문제를 작성한다. 21개 이상이나 19개 이하는 안 된다. 유형을 반드시 다음과 같이 배분한다. 답을 마치기 전에 객관식 7개·OX 7개·주관식 6개를 세어 보고, 하나라도 다르면 스스로 바로잡은 뒤 낸다.
객관식 보기 5개는 서로 다른 내용이어야 하며, 같은 보기를 두 번 쓰지 않는다.
- 5지선다 객관식 7개: options는 서로 다른 보기 5개, answer는 보기 중 하나와 글자까지 정확히 일치
- OX 7개: options는 ["O","X"], answer는 "O" 또는 "X"
- 주관식 6개: options는 빈 배열 [], answer는 아래 〈주관식 정답 규칙〉을 모두 지킨 단답형 문자열
question_type은 반드시 "객관식", "OX", "주관식" 중 하나로 지정한다.
questions 배열은 유형별로 묶어서 넣는다. 순서를 반드시 지킨다: 1~7번째는 객관식, 8~14번째는 OX, 15~20번째는 주관식.

${UNDERLINE_RULES}

${SHORT_ANSWER_RULES}

${VISUAL_RULES(allowImages)}
학년 수준에 맞는 짧고 명확한 문장을 사용한다. 각 문제의 해설은 어린이가 이해하기 쉽게 한두 문장으로 설명한다.
20문제 모두 최상 난이도로 출제하고 difficulty 값은 모두 "어려움"으로 지정한다.
단순 용어 암기나 교과서 문장 그대로 묻는 문제는 출제하지 않는다.
학습한 개념을 새로운 상황에 적용하고, 두 가지 이상의 개념을 비교·연결하거나 조건을 분석·추론해야 풀 수 있게 만든다.
객관식 오답 4개도 학년 수준에서 그럴듯한 오개념으로 구성하되 정답은 반드시 하나만 성립해야 한다.
OX는 핵심 조건이나 개념의 차이를 정확히 이해해야 판단할 수 있도록 만든다.
주관식은 단순 암기보다 원인·근거·관계를 생각해야 답할 수 있게 하되, 정답은 〈주관식 정답 규칙〉에 따라 한 단어로 확정되는 것만 쓴다.
난이도를 높이기 위해 교육과정 밖 지식, 상위 학년 개념, 불필요하게 긴 문장이나 생소한 어휘를 사용하지 않는다.
문제 간 같은 개념·상황·정답 패턴을 반복하지 않는다.
아래 교과서 단원명, 확인된 학습 정보, 출처 메모만 출제 범위의 근거로 사용한다.
출처에 없는 차시, 지역명, 인물, 연도, 통계, 구체 사실을 만들어내지 않는다.
세부 정보가 확인되지 않은 단원은 단원명에서 직접 도출되는 기초 개념과 일상 상황을 중심으로 출제한다.
학년: ${unit.grade}학년
학기: ${unit.semester}학기
과목: ${unit.subject}
출판사: ${unit.publisher}
단원: ${unit.unit_number}. ${unit.unit_name}
세부 학습 주제: ${topicList}
각 문제는 실제로 다루는 세부 학습 주제 하나를 topic_name으로 반드시 지정한다. topic_name은 위 목록의 제목과 정확히 일치해야 한다.
${topics.length ? "" : "이 단원은 세부 주제가 등록되어 있지 않으므로 topic_name에 단원명을 그대로 쓴다.\n"}검증 상태: ${unit.verification_status || "미기재"}
확인된 학습 정보: ${unit.learning_goal || "세부 학습 정보 미확인"}
출처 메모: ${unit.source_note || "추가 출처 메모 없음"}${previousBlock}${retryNote ? `\n\n${retryNote}` : ""}`;
}

// 직전 응답이 검증에서 걸렸을 때 덧붙이는 보정 문구.
export const SHORT_ANSWER_RETRY_NOTE = `직전 답변에서 〈주관식 정답 규칙〉이나 문제 수·유형 배분 규칙을 어긴 문제가 있었다. ① 문제는 정확히 20개만 낸다(21개 이상·19개 이하 금지). ② 유형은 5지선다 객관식 7, OX 7, 주관식 6으로 정확히 맞추고, 배열 순서도 1~7번 객관식·8~14번 OX·15~20번 주관식으로 넣다. ③ 객관식 보기 5개는 서로 다른 내용으로 쓰고 같은 보기를 두 번 쓰지 않는다. ④ 주관식 answer는 띄어쓰기 없는 한 단어(고유명사·핵심 개념어) 또는 순수 숫자만 쓰고, "~적", "~의", "~과정"처럼 조사·관형사가 붙어 답이 갈리는 말, 두 단어를 이어 붙인 답, 서술형 문장은 쓰지 않는다. 그런 개념은 객관식이나 OX로 바꾼다.`;

// 응답에서 통과한 문제만 남기고 유형별 개수를 셉니다.
export function validateQuestionSet(rawQuestions, { allowImages = false } = {}) {
  const seen = new Set();
  const valid = [];
  const rejected = [];
  for (const raw of Array.isArray(rawQuestions) ? rawQuestions : []) {
    const result = validateQuestion(raw, { allowImages });
    if (!result.ok) {
      rejected.push({ question: raw?.question, reason: result.reason });
      continue;
    }
    const key = String(result.question.question).trim();
    if (seen.has(key)) {
      rejected.push({ question: key, reason: "중복 문제" });
      continue;
    }
    seen.add(key);
    valid.push(result.question);
  }
  const counts = {
    choice: valid.filter((q) => q.question_type === "객관식").length,
    ox: valid.filter((q) => q.question_type === "OX").length,
    short: valid.filter((q) => q.question_type === "주관식").length,
  };
  let trimmed = valid;
  if (
    counts.choice >= QUESTION_TYPE_MIX.choice &&
    counts.ox >= QUESTION_TYPE_MIX.ox &&
    counts.short >= QUESTION_TYPE_MIX.short
  ) {
    let c = 0, o = 0, s = 0;
    trimmed = [];
    for (const q of valid) {
      if (q.question_type === "객관식" && c < QUESTION_TYPE_MIX.choice) {
        trimmed.push(q);
        c++;
      } else if (q.question_type === "OX" && o < QUESTION_TYPE_MIX.ox) {
        trimmed.push(q);
        o++;
      } else if (q.question_type === "주관식" && s < QUESTION_TYPE_MIX.short) {
        trimmed.push(q);
        s++;
      }
    }
  }
  // 7/7/6을 그대로 지켜야 앱(학습 시작 API)의 유형 검사(5지선다 7·OX 7·주관식 6)를 통과합니다.
  // 20문제에서 한 유형이 1개 모자라면 다른 유형이 늘어난 것이라 앱이 단원을 막습니다.
  const ok =
    counts.choice >= QUESTION_TYPE_MIX.choice &&
    counts.ox >= QUESTION_TYPE_MIX.ox &&
    counts.short >= QUESTION_TYPE_MIX.short &&
    trimmed.length === QUESTIONS_PER_SET;
  return { ok, questions: trimmed, counts, rejected };
}

// 세션에 넣을 정답 후보: 정답 + 허용 복수 정답(중복 제거)
export function answerCandidates(answer, acceptableAnswers) {
  const list = [String(answer ?? "").trim()];
  if (Array.isArray(acceptableAnswers)) {
    for (const item of acceptableAnswers) {
      const text = String(item ?? "").trim();
      if (text && !list.includes(text)) list.push(text);
    }
  }
  return list.filter(Boolean);
}
