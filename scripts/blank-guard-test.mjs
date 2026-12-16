#!/usr/bin/env node
// 주관식 본문 빈칸(밑줄) 자동 보정 규칙 회귀 테스트.
// 워커(worker/question-rules.js)와 브라우저(src/lib/hint.js)가 같은 결과를 내는지 함께 확인합니다.
// 실행: node scripts/blank-guard-test.mjs
import { blankLengthOf, normalizeShortBlank } from "../worker/question-rules.js";
import { blankLengthOf as clientBlankLengthOf, normalizeBlank as clientNormalizeBlank } from "../src/lib/hint.js";

let failed = 0;
const check = (name, actual, expected) => {
  if (actual === expected) {
    console.log(`ok   ${name}`);
    return;
  }
  failed += 1;
  console.log(`FAIL ${name}\n     기대: ${JSON.stringify(expected)}\n     실제: ${JSON.stringify(actual)}`);
};

// 정답 글자 수(공백·문장부호 제외)
check("blankLengthOf 한글 2자", blankLengthOf("작은"), 2);
check("blankLengthOf 띄어쓰기 제외", blankLengthOf("문화 차이"), 4);
check("blankLengthOf 숫자", blankLengthOf("12"), 2);
check("blankLengthOf 마침표 제외", blankLengthOf("나침반."), 3);

// 단일 빈칸: 정답 글자 수로 맞춤
check("2글자 정답에 밑줄 4개 → 밑줄 2개", normalizeShortBlank("물이 ____ 상태가 되었다.", "작은"), "물이 __ 상태가 되었다.");
check("3글자 정답에 밑줄 4개 → 밑줄 3개", normalizeShortBlank("사람을 ____라고 한다.", "나침반"), "사람을 ___라고 한다.");
check("1글자 정답(모음) 밑줄 1개 유지", normalizeShortBlank("벌려 소리 내는 것은 _ 입니다.", "ㅏ"), "벌려 소리 내는 것은 _ 입니다.");
check("1글자 정답에 밑줄 4개 → 1개", normalizeShortBlank("빈칸은 ____이다.", "ㅏ"), "빈칸은 _이다.");
check("숫자 정답 2자 → 밑줄 2개", normalizeShortBlank("답은 ____입니다.", "12"), "답은 __입니다.");
check("이미 맞는 밑줄은 그대로", normalizeShortBlank("물이 __ 상태가 되었다.", "작은"), "물이 __ 상태가 되었다.");
check("빈칸이 없으면 그대로", normalizeShortBlank("무엇일까요?", "작은"), "무엇일까요?");
check("객관식·OX 문장은 호출하지 않음(문장 그대로)", normalizeShortBlank("다음 중 옳은 것은 ____?", ""), "다음 중 옳은 것은 ____?");

// 문장 끝 '? ____' 꼬리 제거
check("빈칸 뒤 '? ____' 제거", normalizeShortBlank("빈칸에 들어갈 말은? ____", "작은"), "빈칸에 들어갈 말은?");
check("앞 빈칸은 맞추고 끝 꼬리는 제거", normalizeShortBlank("____에 들어갈 말은? ____", "작은"), "__에 들어갈 말은?");
check("'초성: __, 모음: __' 같은 목록 빈칸은 건드리지 않음", normalizeShortBlank("글자: '뛰' 초성: ____, 모음: ____", "ㅟ"), "글자: '뛰' 초성: ____, 모음: ____");

// 복수 빈칸
check("복수 빈칸(공통 아님)은 건드리지 않음", normalizeShortBlank("A는 ___이고 B는 ___이다.", "작은"), "A는 ___이고 B는 ___이다.");
check("복수 빈칸(공통)은 모두 같은 길이로", normalizeShortBlank("빈칸에 공통으로 들어갈 말: ___ 과 ___", "작은"), "빈칸에 공통으로 들어갈 말: __ 과 __");

// 안전 범위
check("정답이 없으면 그대로", normalizeShortBlank("빈칸 ____", ""), "빈칸 ____");
check("정답이 너무 길면(20자 초과) 그대로", normalizeShortBlank("빈칸 ____", "가".repeat(21)), "빈칸 ____");

// 브라우저 구현이 워커와 같은 결과를 내는지(같은 규칙 유지)
const cases = [
  ["물이 ____ 상태가 되었다.", "작은"],
  ["사람을 ____라고 한다.", "나침반"],
  ["빈칸에 들어갈 말은? ____", "작은"],
  ["____에 들어갈 말은? ____", "작은"],
  ["글자: '뛰' 초성: ____, 모음: ____", "ㅟ"],
  ["빈칸에 공통으로 들어갈 말: ___ 과 ___", "작은"],
  ["A는 ___이고 B는 ___이다.", "작은"],
  ["답은 ____입니다.", "12"],
  ["빈칸 ____", "가".repeat(21)],
];
for (const [text, answer] of cases) {
  check(`워커·브라우저 동일: ${text.slice(0, 16)}…`, clientNormalizeBlank(text, clientBlankLengthOf(answer)), normalizeShortBlank(text, answer));
}

if (failed) {
  console.log(`\n${failed}건 실패`);
  process.exit(1);
}
console.log("\n전체 통과");
