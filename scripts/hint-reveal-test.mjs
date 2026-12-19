#!/usr/bin/env node
// 주관식 '힌트보기' 표시 문자열(3초 노출) 회귀 테스트.
// 워커(worker/question-rules.js)와 브라우저(src/lib/hint.js)가 같은 결과를 내는지 함께 확인합니다.
// 실행: node scripts/hint-reveal-test.mjs
import { shortRevealHint as workerHint } from "../worker/question-rules.js";
import { shortRevealHint as clientHint } from "../src/lib/hint.js";

let failed = 0;
const check = (name, actual, expected) => {
  if (actual === expected) {
    console.log(`ok   ${name}`);
    return;
  }
  failed += 1;
  console.log(`FAIL ${name}\n     기대: ${JSON.stringify(expected)}\n     실제: ${JSON.stringify(actual)}`);
};

// 2글자 이상: 공백이 아닌 한 글자만 랜덤으로 보이고, 나머지는 '_' 로 가림
check("민주주의 rng 0 → 첫 글자", workerHint("민주주의", () => 0), "민 _ _ _");
check("민주주의 rng 0.25 → 두 번째 글자", workerHint("민주주의", () => 0.25), "_ 주 _ _");
check("민주주의 rng 0.5 → 세 번째 글자", workerHint("민주주의", () => 0.5), "_ _ 주 _");
check("민주주의 rng 0.99 → 마지막 글자", workerHint("민주주의", () => 0.99), "_ _ _ 의");
check("지도 rng 0 → 지 _", workerHint("지도", () => 0), "지 _");
check("지도 rng 0.5 → _ 도", workerHint("지도", () => 0.5), "_ 도");
check("공백이 있는 정답(문화 존중) rng 0.5 → 존", workerHint("문화 존중", () => 0.5), "_ _  존 _");
check("공백이 있는 정답(문화 존중) rng 0.75 → 중", workerHint("문화 존중", () => 0.75), "_ _  _ 중");
check("숫자 2자(12) rng 0.5 → _ 2", workerHint("12", () => 0.5), "_ 2");
check("앞뒤 공백은 trim 후 계산", workerHint("  지도  ", () => 0), "지 _");

// 1글자 한글 완성형: 중성 모음
check("산 → 모음 힌트: ㅏ", workerHint("산"), "모음 힌트: ㅏ");
check("실 → 모음 힌트: ㅣ", workerHint("실"), "모음 힌트: ㅣ");
check("힘 → 모음 힌트: ㅣ", workerHint("힘"), "모음 힌트: ㅣ");
check("극 → 모음 힌트: ㅡ", workerHint("극"), "모음 힌트: ㅡ");
check("뛰 → 모음 힌트: ㅟ", workerHint("뛰"), "모음 힌트: ㅟ");
check("'  산  ' trim 후 모음 힌트", workerHint("  산  "), "모음 힌트: ㅏ");

// 1글자 비한글: 안전한 안내
check("숫자 1 → 한 자리 숫자", workerHint("1"), "한 자리 숫자");
check("영문 1글자 → 1글자", workerHint("A"), "1글자");
check("낱자 모음 1글자 → 1글자", workerHint("ㅏ"), "1글자");
check("빈 정답 → 빈 문자열", workerHint(""), "");
check("공백만 → 빈 문자열", workerHint("   "), "");

// 워커·브라우저 같은 규칙(같은 rng → 같은 결과)
const cases = [
  ["민주주의", 0.25],
  ["지도", 0.5],
  ["문화 존중", 0.75],
  ["12", 0.9],
  ["산", 0.4],
  ["실", 0.4],
  ["뛰", 0.4],
  ["1", 0.4],
  ["A", 0.4],
  ["", 0.4],
];
for (const [answer, roll] of cases) {
  check(`워커·브라우저 동일: ${JSON.stringify(answer)} rng ${roll}`, clientHint(answer, () => roll), workerHint(answer, () => roll));
}

if (failed) {
  console.log(`\n${failed}건 실패`);
  process.exit(1);
}
console.log("\n전체 통과");
