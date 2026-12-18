#!/usr/bin/env node
// DB 저장 전 자동 검수 게이트(worker/question-gate.js) 회귀 테스트.
// 실행: node scripts/question-gate-test.mjs
//   ① 정상 문항은 통과하고(자동 보정 포함) ② 대표 불량 사례는 사유 코드와 함께 막히는지 확인합니다.
import { gateQuestion, gateQuestions, GATE_VERSION } from "../worker/question-gate.js";

let passed = 0;
let failed = 0;

const ok = (name, condition, detail = "") => {
  if (condition) {
    passed += 1;
    console.log(`ok   ${name}`);
    return;
  }
  failed += 1;
  console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ""}`);
};

const expectPass = (name, input, check = () => true) => {
  const result = gateQuestion(input);
  if (!result.ok) {
    ok(name, false, `통과해야 하는데 막힘: ${result.codes.join("/")} — ${result.reasons.join(" / ")}`);
    return result;
  }
  const detail = check(result);
  ok(name, detail === true, typeof detail === "string" ? detail : "");
  return result;
};

const expectBlock = (name, input, expectedCode) => {
  const result = gateQuestion(input);
  if (result.ok) {
    ok(name, false, `막아야 하는데 통과함(정리본: ${JSON.stringify(result.row.question)})`);
    return result;
  }
  const hit = result.codes.includes(expectedCode);
  ok(name, hit, `기대 코드 ${expectedCode}, 실제 ${result.codes.join("/")} — ${result.reasons.join(" / ")}`);
  return result;
};

// ── 공통 픽스처 ─────────────────────────────────────────────────────
const EXPLANATION = "교과서 개념을 확인하는 해설입니다.";
const choice = (overrides = {}) => ({
  question: "물이 수증기로 변할 때 일어나는 변화로 알맞은 것은?",
  question_type: "객관식",
  options: ["부피가 줄어든다", "부피가 늘어난다", "색이 변한다", "무게가 없어진다", "온도가 내려간다"],
  answer: "부피가 늘어난다",
  explanation: EXPLANATION,
  difficulty: "보통",
  ...overrides,
});
const ox = (overrides = {}) => ({
  question: "물이 얼면 부피가 늘어난다.",
  question_type: "OX",
  options: ["O", "X"],
  answer: "O",
  explanation: EXPLANATION,
  difficulty: "보통",
  ...overrides,
});
const short = (overrides = {}) => ({
  question: "식물이 햇빛을 이용해 양분을 만드는 과정을 ____이라고 한다.",
  question_type: "주관식",
  options: [],
  answer: "광합성",
  explanation: EXPLANATION,
  difficulty: "보통",
  ...overrides,
});
const SVG = '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="120" height="60" fill="#E5E7EB"/><text x="20" y="45" font-size="14" fill="#1F2937">3개</text></svg>';

console.log(`# 저장 전 자동 검수 게이트 회귀 테스트 (${GATE_VERSION})\n`);

// ══ ① 정상 문항 통과 ══════════════════════════════════════════════
console.log("## 정상 문항(통과해야 함)");
expectPass("객관식 5보기·정답 일치", choice());
expectPass("보기 순서가 달라도 정답 하나면 통과", choice({ options: ["색이 변한다", "부피가 늘어난다", "부피가 줄어든다", "무게가 없어진다", "온도가 내려간다"] }));
expectPass("정답 표기 공백 차이는 보기 글자로 보정", choice({ answer: "부피가  늘어난다" }), (result) => (result.row.answer === "부피가 늘어난다" ? true : `정답 보정 실패: ${result.row.answer}`));
expectPass("객관식 발문 끝 밑줄은 제거 후 통과", choice({ question: "물이 수증기로 변할 때 일어나는 변화로 알맞은 것은? ____" }), (result) => (/_+\s*$/.test(result.row.question) ? `끝 밑줄 남음: ${result.row.question}` : true));
expectPass("OX 정답 O/X", ox());
expectPass("OX 정답 ○ 표기는 O로 보정", ox({ answer: "○" }), (result) => (result.row.answer === "O" ? true : `OX 보정 실패: ${result.row.answer}`));
expectPass("주관식 단답형", short());
const corrected = expectPass("주관식 밑줄 길이는 정답 글자 수로 자동 보정", short({ question: "식물이 햇빛을 이용해 양분을 만드는 과정을 ______이라고 한다." }), (result) =>
  result.row.question.includes("___") && !result.row.question.includes("____") ? true : `밑줄 보정 실패: ${result.row.question}`);
expectPass("주관식 밑줄 없는 문항도 통과", short({ question: "식물이 햇빛을 이용해 양분을 만드는 과정을 무엇이라고 하는가?" }));
expectPass("그림을 가리키는 발문 + 정상 SVG", choice({ question: "그림에서 물이 수증기로 변하는 과정을 고르시오.", svg_markup: SVG }), (result) => (result.row.svg_markup ? true : "SVG 유지 실패"));
expectPass("시각자료가 필요 없는 문항", choice({ question: "다음 설명이 맞는지 판단하시오." }));
expectPass("사진 문제(그림 생성 예정: image_alt만 있음)", choice({ question: "사진 속 동물의 특징으로 알맞은 것은?", image_alt: "참나무 아래 다람쥐" }));
expectPass("표를 가리키는 발문 + SVG 표", choice({ question: "표에서 가장 큰 값을 고르시오.", svg_markup: SVG }));
expectPass("[자료] 블록 안에 '사진'이 있어도 시각자료를 요구하지 않음",
  choice({ question: "다음 자료를 보고, 조선 후기의 변화로 알맞은 것을 고르시오.\n\n[자료]\n- 오래된 사진이 남아 있다.\n- 시장에 쌀이 나온다." }));
expectPass("객관식 발문 끝 밑줄('? ____.')도 제거", choice({ question: "기준으로 활용할 수 없는 것은? ____." }), (result) =>
  !/_/.test(result.row.question) && !/\?\.$/.test(result.row.question) ? true : `정리 실패: ${result.row.question}`);
expectPass("'도형'은 개념어일 뿐이라 시각자료를 요구하지 않음",
  choice({ question: "곤은 선이 다섯 개인 도형은 무엇인가요?" }));
expectPass("OX의 그래프 일반 원리 문장은 시각자료를 요구하지 않음",
  ox({ question: "그래프에서는 막대의 길이가 길수록 수가 많다." }));
expectPass("주관식 숫자 정답이 자·그래프 눈금에 적혀 있는 것은 스포일러 아님",
  short({ question: "그림의 색 테이프는 몇 cm인가요? 숫자만 쓰세요.", answer: "3", svg_markup: '<svg viewBox="0 0 320 120" xmlns="http://www.w3.org/2000/svg"><line x1="20" y1="60" x2="300" y2="60" stroke="#1F2937"/><text x="60" y="50" font-size="12" fill="#1F2937">1</text><text x="120" y="50" font-size="12" fill="#1F2937">2</text><text x="180" y="50" font-size="12" fill="#1F2937">3</text></svg>' }));
ok("자동 보정 문항은 fixedCount로 집계", gateQuestions([short({ question: "과정을 ______이라고 한다." })]).fixedCount === 1);
ok("정상 묶음은 전부 통과", gateQuestions([choice(), ox(), short()]).rejected.length === 0);
// ── 지문 밑줄(<u>) 표시 ──
expectPass("밑줄 친 대상을 <u>로 표시한 문항은 통과", choice({
  question: "다음 글에서 밑줄 친 낱말의 쓰임을 설명한 것을 고르시오.\n\n‘나는 주인공이 어려운 이웃을 돕는 장면이 특히 <u>인상적이었다</u>. 나도 주변을 더 둘러보아야겠다고 다짐했다.’",
  options: ["강하게 마음에 남았다", "아주 오래전 일이었다", "여러 번 반복되었다", "다른 사람과 비교했다", "우연히 알게 되었다"],
  answer: "강하게 마음에 남았다",
}));
expectPass("밑줄을 말하지 않는 문항은 그대로 통과", short({ question: "식물이 햇빛을 이용해 양분을 만드는 과정을 무엇이라고 하는가?" }));
ok("밑줄 태그가 붙은 본문은 자동 보정 후에도 태그가 남음", (() => {
  const result = gateQuestion(short({ question: "‘가볍다’가 쓰인 곳을 찾아 <u>가볍다</u>를 설명하시오.", answer: "무게" }));
  return !result.ok || result.row.question.includes("<u>가볍다</u>");
})());

// ══ ② 대표 불량 사례 차단 ═════════════════════════════════════════
console.log("\n## 불량 사례(막아야 함)");
expectBlock("① 객관식 보기가 4개", choice({ options: ["부피가 줄어든다", "부피가 늘어난다", "색이 변한다", "무게가 없어진다"] }), "CHOICE_OPTION_COUNT");
expectBlock("② 객관식 보기 중복(공백·문장부호만 다름)", choice({ options: ["부피가 늘어난다", "부피가늘어난다.", "색이 변한다", "무게가 없어진다", "온도가 내려간다"] }), "CHOICE_OPTION_DUPLICATE");
expectBlock("③ 객관식 정답이 보기에 없음", choice({ answer: "부피가 그대로다" }), "CHOICE_ANSWER_NOT_FOUND");
expectBlock("④ 객관식 정답이 두 보기와 겹침(복수 정답)", choice({ options: ["부피가 늘어난다", "부피가 늘어난다!", "색이 변한다", "무게가 없어진다", "온도가 내려간다"] }), "CHOICE_OPTION_DUPLICATE");
expectBlock("⑤ OX 보기가 ['맞다','틀리다']", ox({ options: ["맞다", "틀리다"] }), "OX_OPTIONS");
expectBlock("⑥ OX 발문에 빈칸", ox({ question: "물이 얼면 부피가 ____ 늘어난다." }), "OX_BLANK");
expectBlock("⑦ OX 발문에 '다음 중'", ox({ question: "다음 중 물이 얼 때의 변화로 맞는 것은?" }), "OX_CHOICE_PHRASE");
expectBlock("⑧ 주관식 정답이 서술형", short({ answer: "변한다" }), "SHORT_ANSWER_WEAK");
expectBlock("⑨ 주관식 정답에 괄호 설명", short({ answer: "광합성(양분을 만드는 것)" }), "SHORT_ANSWER_PAREN");
expectBlock("⑩ 주관식 정답에 복수 후보", short({ answer: "광합성 또는 엽록소" }), "SHORT_ANSWER_ALTERNATIVES");
expectBlock("⑪ 발문에 본문 텍스트 표(|)", choice({ question: "| 이름 | 수량 |\n| 사과 | 3 |\n표에서 사과의 수량을 고르시오." }), "INLINE_TABLE");
expectBlock("⑫ 발문에 박스문자 표", choice({ question: "┌───┬───┐\n│과일│수량│\n└───┴───┘\n표에서 사과의 수량을 고르시오." }), "BOX_DRAWING_TABLE");
expectBlock("⑬ 그림 스포일러 괄호", choice({ question: "다음 (동그라미 6개 그림)에서 몇 개를 지웠는지 고르시오." }), "SPOILER_VISUAL_PAREN");
expectBlock("⑭ 깨진 템플릿 문구", choice({ question: "이 문장은 ___ 이다. 옳은 것을 고르시오." }), "BROKEN_TEMPLATE");
expectBlock("⑮ 그림을 가리키는데 시각자료 없음", choice({ question: "그림에서 물이 수증기로 변하는 과정을 고르시오." }), "VISUAL_REQUIRED_MISSING");
expectBlock("⑯ 사진 문제인데 시각자료·그림 생성 정보가 없음", choice({ question: "사진 속 동물의 특징으로 알맞은 것은?" }), "VISUAL_REQUIRED_MISSING");
expectBlock("⑯-2 OX가 '위의 표'를 가리키는데 표가 없음", ox({ question: "위의 표에서 학교에 간 아이 수가 줄었다는 설명은 옳은가?" }), "VISUAL_REQUIRED_MISSING");
expectBlock("⑰ SVG에 viewBox 없음", choice({ question: "그림에서 색이 칠해진 칸의 수를 고르시오.", svg_markup: '<svg xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="20" height="20" fill="#10B981"/></svg>' }), "SVG_NO_VIEWBOX");
expectBlock("⑱ SVG 태그가 닫히지 않음", choice({ question: "그림을 보고 칸의 수를 고르시오.", svg_markup: '<svg viewBox="0 0 320 200"><g><rect x="10" y="10" width="20" height="20" fill="#10B981"></svg>' }), "SVG_UNBALANCED");
expectBlock("⑲ SVG에 정답을 빨간 글씨로 표시", short({ question: "그림의 빈칸에 들어갈 값을 쓰시오.", answer: "12", svg_markup: '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><text x="10" y="40" font-size="14" fill="red">12</text></svg>' }), "SVG_ANSWER_SPOILER");
expectBlock("⑳ SVG 안 주관식 정답 그대로 노출", short({ question: "그림에서 가장 위층에 깔린 것을 쓰시오.", answer: "자갈", svg_markup: '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="60" height="40" fill="#10B981"/><text x="20" y="40" font-size="14" fill="#1F2937">자갈</text></svg>' }), "SVG_ANSWER_SPOILER");
expectPass("표 칸의 값을 라벨에 적는 것은 스포일러 아님", short({ question: "표에서 색이 칠해진 칸의 수를 쓰시오.", answer: "3", svg_markup: SVG }));
expectBlock("㉑ SVG 빈칸과 정답 글자 수 불일치", short({ question: "그림의 빈칸에 들어갈 말을 쓰시오.", answer: "광합성", svg_markup: '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><text x="10" y="40" font-size="14" fill="#1F2937">____</text></svg>' }), "SVG_BLANK_MISMATCH");
expectBlock("㉒ 정답 없음", ox({ answer: "" }), "ANSWER_MISSING");
expectBlock("㉓ 해설 없음", ox({ explanation: " " }), "EXPLANATION_MISSING");
expectBlock("㉔ 유형 값 오류", ox({ question_type: "단답형" }), "TYPE_INVALID");
expectBlock("㉕ 발문이 빈칸·기호만", ox({ question: "____ ?" }), "BROKEN_TEMPLATE");
expectBlock("㉖ '밑줄 친'을 가리키는데 <u> 표시가 없음", choice({
  question: "다음 글에서 밑줄 친 낱말의 쓰임을 설명한 것을 고르시오.\n\n‘나는 주인공이 어려운 이웃을 돕는 장면이 특히 인상적이었다. 나도 주변을 더 둘러보아야겠다고 다짐했다.’",
  options: ["강하게 마음에 남았다", "아주 오래전 일이었다", "여러 번 반복되었다", "다른 사람과 비교했다", "우연히 알게 되었다"],
  answer: "강하게 마음에 남았다",
}), "UNDERLINE_MARKUP_MISSING");
expectBlock("㉗ 밑줄 태그 짝이 맞지 않음", choice({
  question: "다음 글에서 밑줄 친 낱말의 뜻을 고르시오.\n\n‘마음이 아주 <u>가볍다.’",
  options: ["무게가 적다", "기분이 좋다", "소리가 작다", "색이 옅다", "키가 작다"],
  answer: "기분이 좋다",
}), "UNDERLINE_TAGS_UNBALANCED");
expectBlock("㉘ 밑줄이 빈칸만 가리킴", short({
  question: "다음 글에서 밑줄 친 낱말을 쓰시오.\n\n‘나는 <u>____</u>을 읽었다.’",
  answer: "책",
}), "UNDERLINE_BLANK_TARGET");
expectBlock("㉙ 허용하지 않는 태그", choice({
  question: "다음 글에서 밑줄 친 낱말의 뜻을 고르시오.\n\n‘마음이 아주 <span>가볍다</span>.’",
  options: ["무게가 적다", "기분이 좋다", "소리가 작다", "색이 옅다", "키가 작다"],
  answer: "기분이 좋다",
}), "MARKUP_NOT_ALLOWED");

// ── 2026-12-16 추가: 보기·정답이 발문에 그대로 있는 결함 ──────────────
expectBlock("㉚ 발문에 보기 3개 이상이 그대로 나열됨", choice({
  question: "다음 중 바른 자세로 글자를 읽는 자세가 아닌 것은? 책에서 너무 멀리 앉기, 등을 곧게 펴기, 양손으로 책 받치기, 눈과 책 거리를 적당히 하기, 몸을 앞으로 숙이기",
  options: ["책에서 너무 멀리 앉기", "등을 곧게 펴기", "양손으로 책 받치기", "눈과 책 거리를 적당히 하기", "몸을 앞으로 숙이기"],
  answer: "몸을 앞으로 숙이기",
}), "PROMPT_LISTS_OPTIONS");
expectBlock("㉛ 정답 보기가 발문에 그대로 복사됨", choice({
  question: "다음 중 사실을 중심으로 쓴 글은 무엇인가요? “오늘은 비가 와서 운동회가 취소되었다.”",
  options: ["오늘은 기분이 너무 좋아서 신났다", "오늘은 비가 와서 운동회가 취소되었다", "오늘은 내가 최고다", "오늘은 모두가 함께 웃었다", "오늘은 학교에서 재미있는 일을 했다"],
  answer: "오늘은 비가 와서 운동회가 취소되었다",
}), "ANSWER_COPIED_IN_PROMPT");
expectPass("인용문을 분석하라는 발문은 막지 않음(밑줄 친 문장 고치기)", choice({
  question: "다음 글에서 밑줄 친 부분을 바르게 고친 것을 고르시오.\n\n‘<u>나는 학교에 갔다. 그리고 밥을 먹었다.</u>’",
  options: ["나는 학교에 갔다. 그리고 밥을 먹었다.", "나는 학교에 가서 밥을 먹었다.", "나는 학교에 갔다. 밥을 먹었다.", "나는 학교에 간다. 밥은 먹었다.", "나는 학교에 갔다. 그러나 밥을 먹었다."],
  answer: "나는 학교에 가서 밥을 먹었다.",
}), (result) => (result.fixes.length >= 0 ? true : "발문을 인용문 분석으로 오인해 막았습니다."));
// ── 2026-12-16 추가: 발문이 SVG 표·그림 내용을 그대로 다시 적는 결함 ──────────
expectBlock("㉜ 발문 불릿이 SVG 표 내용을 그대로 옮김(과학 지시약 문제)", choice({
  question: "어떤 미지의 용액에 세 가지 지시약을 각각 떨어뜨렸더니 아래 그림과 같이 색이 변했습니다. 이 용액의 성질로 가장 알맞은 것은 무엇인가요?\n\n- 리트머스 종이: 파란색 → 빨간색\n- 페놀프탈레인 용액: 무색 그대로\n- BTB 용액: 노란색",
  options: ["산성 용액일 가능성이 크다", "강한 염기성 용액일 가능성이 크다", "중성 용액일 가능성이 크다", "기체라서 성질을 알 수 없다", "온도만 높아진 물이라서 산성도와 관계없다"],
  answer: "산성 용액일 가능성이 크다",
  svg_markup: '<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg"><text x="20" y="30" font-size="12" fill="#1F2937">리트머스</text><text x="120" y="30" font-size="12" fill="#1F2937">파란색 → 빨간색</text><text x="20" y="60" font-size="12" fill="#1F2937">페놀프탈레인</text><text x="120" y="60" font-size="12" fill="#1F2937">무색 → 무색</text><text x="20" y="90" font-size="12" fill="#1F2937">BTB</text><text x="120" y="90" font-size="12" fill="#1F2937">파란색 → 노란색</text></svg>',
}), "PROMPT_REPEATS_VISUAL");
expectBlock("㉝ 발문에 '그림 설명:' 불릿으로 그림 내용을 다시 적음", choice({
  question: "그림은 한 도시의 현재와 미래 모습을 나타낸 것입니다. 미래 사회의 변화로 알맞은 것은?\n\n그림 설명:\n- 현재: 매연이 많이 나오고 교통 정체가 심함.\n- 미래: 자율 주행 전기 버스가 달리고 태양 전지판이 설치됨.",
  options: ["휘발유 자동차가 늘어난다", "자율 주행 전기 버스가 교통과 대기 오염을 줄인다", "도로가 더 붐빈다", "전기가 부족해진다", "차가 모두 느리게 달린다"],
  answer: "자율 주행 전기 버스가 교통과 대기 오염을 줄인다",
  svg_markup: '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><text x="20" y="30" font-size="12" fill="#1F2937">현재</text><text x="120" y="30" font-size="12" fill="#1F2937">미래</text><text x="20" y="60" font-size="12" fill="#1F2937">매연</text><text x="120" y="60" font-size="12" fill="#1F2937">자율주행전기버스</text><text x="120" y="90" font-size="12" fill="#1F2937">태양전지판</text></svg>',
}), "PROMPT_REPEATS_VISUAL");
expectBlock("㉞ 그림 속 긴 화살표 순서를 발문에 그대로 씀", short({
  question: "그림은 기관계를 이어서 나타낸 것입니다. ①에 들어갈 기관계를 쓰세요.\n\n입→위→작은창자 → ① → 콩팥",
  answer: "순환기관",
  svg_markup: '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><text x="20" y="40" font-size="12" fill="#1F2937">소화기관</text><text x="120" y="40" font-size="12" fill="#1F2937">①</text><text x="220" y="40" font-size="12" fill="#1F2937">배설기관</text><text x="20" y="80" font-size="12" fill="#1F2937">입→위→작은창자 → ① → 콩팥</text></svg>',
}), "PROMPT_REPEATS_VISUAL");
expectPass("표의 항목 이름을 발문에서 자연스럽게 말하는 것은 통과", choice({
  question: "다음 표는 같은 양의 공기를 넣은 풍선을 차가운 곳과 따뜻한 곳에 두었을 때 부피를 조사한 것입니다. 표를 보고 알 수 있는 사실로 옳은 것은?",
  svg_markup: '<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg"><text x="20" y="30" font-size="12" fill="#1F2937">차가운 곳</text><text x="120" y="30" font-size="12" fill="#1F2937">따뜻한 곳</text><text x="20" y="60" font-size="12" fill="#1F2937">5℃</text><text x="120" y="60" font-size="12" fill="#1F2937">30℃</text></svg>',
}));
expectPass("빈칸을 가리키는 (_) 는 '빈칸'으로 자동 정리", short({
  question: "식물이 자라는 데 필요한 것이 빠진 빈칸(_)에 들어갑니다. 햇빛, 물, 그리고 _.",
  answer: "흙",
}), (result) => (result.row.question.includes("빈칸(_)") ? "(_) 가 그대로 남았습니다." : true));

// 2026-12-16 사회 전수검수에서 드러난 결함 유형
expectBlock("한자·가나가 섞인 발문(권力)", short({
  question: "민주주의에서 시민이 대표를 뽑을 수 있는 권力을 무엇이라고 하나요?", answer: "참정권",
}), "NON_HANGUL_SCRIPT");
expectBlock("옛 용어 '문화재' 사용(유형문화재)", choice({
  question: "조상들이 남긴 건물과 탑처럼 눈으로 볼 수 있는 국가유산의 갈래는?",
  options: ["무형문화재", "천연기념물", "유형문화재", "세계유산", "사적지"],
  answer: "유형문화재",
}), "LEGACY_HERITAGE_TERM");
expectBlock("정답 보기만 다른 보기보다 2배 이상 길어 답이 드러남", choice({
  question: "학교 앞 교차로 사고 원인을 조사하려고 합니다. 자료를 여러 가지에서 고르게 모으는 방법은?",
  options: ["한 시간만 관찰한다.", "학생에게만 묻는다.", "아침, 점심, 저녁으로 나누어 여러 날 동안 관찰하고, 학생과 학부모, 운전자에게 모두 설문을 한다.", "친구 한 명에게만 묻는다.", "가게 주인에게만 묻는다."],
  answer: "아침, 점심, 저녁으로 나누어 여러 날 동안 관찰하고, 학생과 학부모, 운전자에게 모두 설문을 한다.",
}), "CHOICE_ANSWER_OVERLONG");
expectPass("국가유산 용어로 쓴 정상 문항은 통과", choice({
  question: "나라가 지정해 보호하는 역사적인 장소를 무엇이라고 하나요?",
  options: ["무형유산", "사적", "천연기념물", "국보", "보물"],
  answer: "사적",
}));

// ── 2026-12-16 추가: 주관식 빈칸 뒤 조사·받침 불일치와 글자 겹침 ──────────
expectBlock("㊺ 빈칸 뒤 조사 받침 불일치(확인라는 → 확인이라는)", short({
  question: "토론에서 네 말은 __라는 뜻이야?라고 되묻는 절차는 무엇인가요? 알맞은 한 단어를 쓰세요.",
  answer: "확인",
}), "BLANK_PARTICLE_MISMATCH");
expectBlock("㊻ 빈칸 뒤 이중 조사 표기(을(를))", short({
  question: "대화할 때는 ___을(를) 지켜야 한다. 빈칸에 알맞은 말을 쓰시오.",
  answer: "말차례",
}), "BLANK_PARTICLE_MISMATCH");
expectBlock("㊼ 빈칸 뒤 조사 받침 불일치(도움를 → 도움을)", short({
  question: "우리 이웃과 사이좋게 지내려면 서로 __를 해야 해요. 빈칸에 알맞은 말을 쓰세요.",
  answer: "도움",
}), "BLANK_PARTICLE_MISMATCH");
expectBlock("㊽ 받침 뒤에는 '으로'(평창로 → 평창으로)", short({
  question: "겨울 방학에 가족과 함께 __로 여행을 다녀왔다. 빈칸에 알맞은 지명을 쓰시오.",
  answer: "평창",
}), "BLANK_PARTICLE_MISMATCH");
expectBlock("㊾ 정답 뒤 같은 글자 겹침(마지막으로으로)", short({
  question: "발표를 마무리하며 ‘_____으로’라고 말하세요. 빈칸에 알맞은 말을 쓰시오.",
  answer: "마지막으로",
}), "BLANK_ANSWER_DUPLICATE");
expectBlock("㊿ 정답 뒤 낱말 겹침(3주차주차)", short({
  question: "그래프에서 막대가 급격히 커지는 시기는 ___주차입니다.",
  answer: "3주차",
}), "BLANK_ANSWER_DUPLICATE");
expectBlock("51 서술형 정답 뒤 '이다'가 붙음(춥다이다)", short({
  question: "‘한랭하다’를 고유어로 바꾸면 __이다. 빈칸에 알맞은 말을 쓰세요.",
  answer: "춥다",
}), "BLANK_PARTICLE_MISMATCH");
expectBlock("52 숫자 정답 받침 불일치(3를 → 3을)", short({
  question: "9에서 5를 빼면 4가 됩니다. 9에서 _를 빼야 6이 될까요?",
  answer: "3",
}), "BLANK_PARTICLE_MISMATCH");
expectPass("빈칸 뒤 조사가 정답 받침에 맞음(흐름을)", short({
  question: "이야기의 __을 파악한다고 한다. 빈칸에 알맞은 말을 쓰시오.",
  answer: "흐름",
}));
expectPass("숫자 정답 받침에 맞는 조사(3을)", short({
  question: "9에서 _을 빼야 6이 될까요? 빈칸에 알맞은 수를 쓰시오.",
  answer: "3",
}));
expectPass("'이다'는 모음으로 끝나는 정답 뒤에도 허용(태극기이다)", short({
  question: "우리나라의 국기는 ___이다. 빈칸에 알맞은 말을 쓰시오.",
  answer: "태극기",
}));
expectPass("빈칸 바로 뒤가 아닌 이중 조사 표기는 막지 않음", short({
  question: "괄호 안의 '을(를)'처럼 두 형태를 쓴 표기를 무엇이라고 할까요? 정답은 __이다.",
  answer: "조사",
}));

// ── 숫자 바로 뒤 조사 받침 불일치(2026-12-17 윤우님 신고: "5656는 46보다 작다") ──
console.log("\n## 숫자 뒤 조사 받침(은/는·이/가·을/를·과/와·으로/로)");
expectPass("숫자 뒤 '는'을 받침 있는 '은'으로 바로잡음(56는 → 56은)", ox({
  question: "56는 46보다 작다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "X",
}), (result) => (result.row.question.startsWith("56은 46보다 작다") ? true : `발문: ${result.row.question}`));
expectPass("숫자 뒤 '를'을 '을'로 바로잡음(6를 → 6을)", choice({
  question: "37 + 6는 얼마인가요?",
  explanation: "37에 6를 더하면 43입니다.",
}), (result) => (result.row.question === "37 + 6은 얼마인가요?" && result.row.explanation.startsWith("37에 6을") ? true : `발문/해설: ${result.row.question} / ${result.row.explanation}`));
expectPass("받침 없는 수에는 '는' 그대로(24는)", ox({
  question: "24는 짝수이다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "O",
}));
expectPass("1·7·8은 ㄹ 받침이라 '로'(1로)", ox({
  question: "1로 나누면 그대로이다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "O",
}));
expectPass("0·3·6은 '으로'(63로 → 63으로)", choice({
  explanation: "9×7은 63로 계산됩니다.",
}), (result) => (result.row.explanation.includes("63으로") ? true : `해설: ${result.row.explanation}`));
expectPass("단위 명사가 끼면 건드리지 않음(24시간은·3가지)", ox({
  question: "24시간은 하루이다. 3가지 색으로 나눌 수 있다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "O",
}));
expectPass("연도는 수 겹침으로 보지 않음(2020은)", ox({
  question: "2020은 윤년이다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "O",
}));
expectBlock("수가 두 번 겹쳐 찍힌 오타(5656는)", ox({
  question: "5656는 46보다 작다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "X",
}), "NUMBER_DOUBLED");
expectBlock("수가 두 번 겹쳐 찍힌 오타(2929는)", ox({
  question: "2929는 39보다 크다. 맞으면 O, 틀리면 X를 고르세요.",
  answer: "X",
}), "NUMBER_DOUBLED");
expectPass("주관식 묶음·낱개 문제(답 64, 빈칸 2칸)", short({
  question: "10개씩 묶음 6개와 낱개 4개가 있습니다. 모두 몇 개인가요? __개",
  answer: "64",
}));

// 묶음 판정: 통과·차단이 섞여도 통과분만 남는지
const mixed = gateQuestions([choice(), ox({ options: ["맞다", "틀리다"] }), short({ answer: "변한다" }), short()]);
ok("묶음에서 불량 2건만 걸러지고 정상 2건은 남음", mixed.accepted.length === 2 && mixed.rejected.length === 2,
  `accepted=${mixed.accepted.length} rejected=${mixed.rejected.length}`);
ok("차단 건은 사유 코드를 남김", mixed.rejected.every((item) => item.codes.length > 0 && item.reasons.length > 0));

console.log(`\n결과: ${passed} 통과 / ${failed} 실패`);
if (failed) {
  console.log("게이트 규칙이 깨졌습니다. worker/question-gate.js 를 확인하세요.");
  process.exitCode = 1;
}

// ── 2026-12-17 삽화 정비: 표 안 데이터 글자는 주관식 정답 노출로 보지 않음 ──
{
  const tableRow = {
    question: '다음 표에서 사과를 가장 많이 좋아하는 학생은 누구인가요?',
    question_type: '주관식',
    answer: '지훈',
    options: [],
    explanation: '표를 보고 값을 비교한다.',
    svg_markup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><title>좋아하는 과일 표</title><rect x="12" y="0" width="296" height="30" fill="#EDF2FA"/><line x1="12" y1="0" x2="12" y2="110" stroke="#CBD5E1"/><line x1="120" y1="0" x2="120" y2="110" stroke="#CBD5E1"/><line x1="220" y1="0" x2="220" y2="110" stroke="#CBD5E1"/><line x1="308" y1="0" x2="308" y2="110" stroke="#CBD5E1"/><line x1="12" y1="30" x2="308" y2="30" stroke="#8FA3BF"/><line x1="12" y1="70" x2="308" y2="70" stroke="#CBD5E1"/><line x1="12" y1="110" x2="308" y2="110" stroke="#CBD5E1"/><rect x="12" y="0" width="296" height="110" fill="none" stroke="#8FA3BF"/><text x="66" y="20">학생</text><text x="170" y="20">사과</text><text x="264" y="20">배</text><text x="66" y="90">지훈</text><text x="170" y="50">5</text><text x="264" y="50">3</text></svg>',
  };
  const good = gateQuestion(tableRow);
  ok('표 안 값(행 이름)이 주관식 정답과 같아도 통과', good.ok, good.ok ? '' : `막힘: ${good.codes.join('/')}`);
  const leaky = { ...tableRow, svg_markup: tableRow.svg_markup.replace('<text x="66" y="90">지훈</text>', '<text x="66" y="90">민수</text>').replace('</svg>', '<text x="150" y="118">지훈</text></svg>') };
  const bad = gateQuestion(leaky);
  ok('표 밖에 적은 정답은 계속 차단', !bad.ok && (bad.codes || []).includes('SVG_ANSWER_SPOILER'), bad.ok ? '통과해 버림' : '');
}


// ── 2026-12-18 게이트 v9: 빈칸 자리 물음표·정답 노출(윤우님 1학년 국어 신고) ──
{
  const tableSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 96" role="img"><title>표</title><rect x="12" y="0" width="296" height="92" fill="none" stroke="#8FA3BF"/><text x="80" y="20">과일</text><text x="80" y="50">사과</text><text x="234" y="50">?</text></svg>';
  expectBlock("그림(표) 안 빈칸 자리에 물음표가 남으면 차단",
    short({ question: "표에서 빈칸에 들어갈 낱말을 쓰세요.", answer: "사과", svg_markup: tableSvg, question_type: "주관식" }),
    "QMARK_PLACEHOLDER");
  expectBlock("발문의 '?에 들어갈' 물음표 빈칸도 차단",
    short({ question: "표에서 ?에 들어갈 알맞은 수를 고르세요.", answer: "3", svg_markup: SVG }),
    "QMARK_PLACEHOLDER");
  expectPass("문장 끝 물음표는 정상(시각자료 없는 문항)",
    short({ question: "식물이 햇빛을 이용해 양분을 만드는 과정을 무엇이라고 하는가?", answer: "광합성" }));
  expectPass("문장 부호 문제의 '물음표(?)' 언급은 통과",
    choice({ question: "다음 글에서 물음표(?) 대신 들어갈 알맞은 문장 부호를 고르세요. \"오늘 날씨가 좋아___\"", options: ["마침표", "쉼표", "느낌표", "따옴표", "말줄임표"], answer: "마침표" }));
  expectBlock("객관식: 정답 보기만 발문에 그대로 적혀 있으면 차단",
    choice({ question: "그림에 있는 건물은 학교입니다. 그림의 건물을 가리키는 낱말을 고르세요.", options: ["집", "시장", "학교", "놀이터", "병원"], answer: "학교", svg_markup: SVG }),
    "ANSWER_LEAKED_IN_PROMPT");
  expectPass("객관식: 별·동그라미 개수 비교처럼 다른 보기도 발문에 있으면 통과",
    choice({ question: "별 4개와 동그라미 6개가 있습니다. 어느 것이 수가 더 큰가요?", options: ["별", "동그라미", "같다", "모른다", "둘 다 아님"], answer: "동그라미" }));
  expectPass("객관식: 따옴표 안 지문에 정답 낱말이 있는 읽기 문제는 통과",
    choice({ question: "다음 글을 읽고 중심 생각을 고르세요. \u201c비가 오면 우산을 쓴다. 그래서 우리는 우산을 좋아한다.\u201d", options: ["비가 온다.", "우산을 좋아한다.", "우산은 싸다.", "날씨가 춥다.", "소풍을 간다."], answer: "우산을 좋아한다." }));
  expectBlock("주관식: 정답 낱말이 발문에 그대로 적혀 있으면 차단",
    short({ question: "내 집 근처에 살면서 자주 마주치는 이웃을 가리키는 낱말을 한 단어로 쓰세요.", answer: "이웃" }),
    "ANSWER_LEAKED_IN_PROMPT");
  expectPass("주관식: 보기에 정답 낱말이 나열된 문제는 통과",
    short({ question: "식물이 햇빛을 이용해 양분을 만드는 과정을 무엇이라고 하는가? (보기: 증산, 광합성, 호흡)", answer: "광합성" }));
}

console.log(`\n결과: ${passed} 통과 / ${failed} 실패`);
process.exit(failed ? 1 : 0);
