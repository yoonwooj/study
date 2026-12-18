# DB 저장 전 자동 검수 게이트

AI가 만든 문제를 Supabase `questions` 테이블에 넣기 **직전에** 코드로 한 번 더 거르는 장치입니다.
예전에는 다 저장하고 나중에 사람이 버려서 크레딧과 시간이 같이 날아갔습니다. 이제 결함이 있는 문항은
DB에 들어가지 않고, 왜 걸렸는지 사유 코드가 로그에 남습니다.

- 게이트 본체: `worker/question-gate.js` (외부 의존성·네트워크 호출 없음, 비용 0원)
- 적용 지점
  - `worker/index.js` → `insertQuestions()` (일일 생성 `generateDaily` 저장 경로)
  - `scripts/bulk-generate-questions.mjs` → 대량 생성 저장 경로
  - `scripts/validate-questions.mjs` → 이미 저장된 문제를 사후 검수하는 CLI
- 회귀 테스트: `scripts/question-gate-test.mjs`
- AI 2차 교차 검수(내용 검수, OpenAI 크레딧 사용): `scripts/lib/question-ai-check.mjs`

이미 DB에 있는 문제는 건드리지 않습니다(신규 INSERT만 검사). 기존 문제 정리는 별도 작업입니다.

## 1. 판정 규칙

### 유형별

| 유형 | 규칙 | 사유 코드 |
| --- | --- | --- |
| 객관식 | 보기가 정확히 5개 | `CHOICE_OPTION_COUNT` |
| 객관식 | 빈 보기 없음 | `CHOICE_OPTION_EMPTY` |
| 객관식 | 보기끼리 중복 없음(공백·문장부호 무시하고 비교) | `CHOICE_OPTION_DUPLICATE` |
| 객관식 | 정답이 보기 중 정확히 1개(띄어쓰기만 다르면 그 보기 글자로 보정) | `CHOICE_ANSWER_NOT_FOUND`, `CHOICE_ANSWER_AMBIGUOUS` |
| 객관식 | 발문 끝의 무의미한 밑줄(`_+$`, `? ____.` 포함)은 자동 제거 | (자동 보정, `발문 끝 밑줄 제거`) |
| OX | 보기가 정확히 `['O','X']` | `OX_OPTIONS` |
| OX | 정답이 `O` 또는 `X`(`○`, `×`, 소문자 허용·보정) | `OX_ANSWER` |
| OX | 발문에 빈칸(`_`) 금지 | `OX_BLANK` |
| OX | 발문에 `다음 중` 금지 | `OX_CHOICE_PHRASE` |
| 주관식 | 보기 없음(있으면 자동 제거) | (자동 보정) |
| 주관식 | 정답이 비어 있지 않은 단일 확실 정답(`worker/question-rules.js`의 `isClearShortAnswer`) | `SHORT_ANSWER_WEAK` |
| 주관식 | 정답에 괄호 설명·복수 후보 금지 | `SHORT_ANSWER_PAREN`, `SHORT_ANSWER_ALTERNATIVES` |
| 주관식 | 빈칸 밑줄 개수 = 정답 글자 수(공백 제외). 어긋나면 자동 보정, 고칠 수 없으면 차단 | `SHORT_BLANK_MISMATCH` |

### 공통 금지 패턴

| 규칙 | 사유 코드 |
| --- | --- |
| 발문에 본문 텍스트 표(`|`, `<table>`) | `INLINE_TABLE` |
| 발문에 박스문자 표(`┌─┬─┐` 등) | `BOX_DRAWING_TABLE` |
| 그림 내용을 괄호로 대신 적은 문구(`(동그라미 6개 그림)` 등) | `SPOILER_VISUAL_PAREN` |
| 깨진 템플릿 문구(`이 문장은 ___ 이다`, `다음 ___에 들어갈`, 빈칸만 있는 발문) | `BROKEN_TEMPLATE` |
| 발문·정답·해설·유형 누락 | `PROMPT_MISSING`, `ANSWER_MISSING`, `EXPLANATION_MISSING`, `TYPE_INVALID` |

### 시각자료

| 규칙 | 사유 코드 |
| --- | --- |
| 발문(지시문)이 그림·사진·표·그래프·지도·도형을 가리키는데 `svg_markup`도 `image_url`도 없음 | `VISUAL_REQUIRED_MISSING` |
| `svg_markup`이 허용 태그·속성으로 정리되지 않음(문법 오류) | `SVG_INVALID` |
| `svg_markup`에 `viewBox` 없음 | `SVG_NO_VIEWBOX` |
| `svg_markup` 태그가 닫히지 않음 | `SVG_UNBALANCED` |
| SVG 안에 정답을 빨간 글씨로 표시했거나, 주관식 정답 글자가 그대로 보임 | `SVG_ANSWER_SPOILER` |
| SVG 안의 빈칸 밑줄 길이와 정답 글자 수가 다름 | `SVG_BLANK_MISMATCH` |

참고
- 시각자료 참조는 **지시문**에서만 봅니다. `[자료]`·`[안내문]`·`[책 차례]` 같은 인용 블록 안의
  '사진'·'지도'는 그림을 가리키는 것이 아니므로 통과합니다.
- 사진 문제(`image_alt`만 있고 `image_url`은 없는 상태)는 `--images` 단계에서 파일이 채워지는 정상 흐름이라
  시각자료가 있는 것으로 봅니다(`gateQuestion(row, { allowPendingImages: false })`로 끌 수 있음).

### 자동 보정 우선

"버리는 문제 0건"이 목표라서, 고칠 수 있는 것은 고쳐서 저장합니다.
발문 공백 정리, 정답 보기 글자 맞추기, `○/×` → `O/X`, 주관식 밑줄 길이 맞추기, 발문 끝 밑줄 제거,
SVG 안전 정리, 주관식 보기 제거. 보정 내역은 결과의 `fixes`에 남습니다.

## 2. 쓰는 법

```bash
# 회귀 테스트(정상 통과 + 대표 불량 25종 차단)
node scripts/question-gate-test.mjs

# 저장된 문제 검수(읽기 전용, DB 수정 없음)
node scripts/validate-questions.mjs --db --grade=3 --subject=수학 --limit=100
node scripts/validate-questions.mjs --db --unit=176 --json=scripts/out/gate-report.json

# 파일로 받은 문제 검수
node scripts/validate-questions.mjs --file=questions.json --all

# AI 2차 교차 검수까지(OpenAI 크레딧 사용)
node scripts/validate-questions.mjs --db --unit=176 --ai
```

종료 코드는 결함이 있으면 1, 모두 통과하면 0입니다. 결과 JSON에는 문항별 판정·사유 코드·자동 보정 내역이 들어갑니다.

## 3. AI 2차 교차 검수

`scripts/lib/question-ai-check.mjs`의 `crossCheckQuestions(questions, { apiKey })`가 문항 8개씩 묶어
모델에게 "정답이 하나로 확정되는가 / 팩트 오류 / 학년 수준 / 시각자료 불일치 / 빈칸 불일치"를 묻고,
지적된 문항만 사유와 함께 돌려줍니다.

- **저장 경로에서는 자동 실행하지 않습니다.** 호출마다 크레딧이 들어서, 크론·대량 생성에 붙이면
  문제 20개당 한 번씩 요금이 더 나갑니다. 필요할 때 `--ai`로만 돌립니다.
- 2026-12-16 기준 OpenAI 크레딧 소진(`429 credit_balance_exhausted`) 상태라 실제 지적 결과는
  아직 없습니다. 크레딧을 채운 뒤 `--ai`로 확인하십시오.

## 4. 검증 결과 (2026-12-16)

- 회귀 테스트: **49개 검사 전부 통과** — 정상 19건 통과(자동 보정 포함), 불량 26건 차단, 묶음 판정 4건.
- DB 표본(최근 1,000문항, 읽기 전용): 통과 985 / 차단 15 / 자동 보정 404
  - 차단 사유: `VISUAL_REQUIRED_MISSING` 8, `OX_BLANK` 2, `SVG_BLANK_MISMATCH` 2, `SVG_ANSWER_SPOILER` 2, `OX_CHOICE_PHRASE` 1
  - 표본에서 확인한 실제 결함 예: 발문은 "다음 표는 ~"인데 표가 없음, OX 발문에 `____합니다`가 남음,
    SVG 표의 `토의 ______`(6칸)와 정답 `결론`(2글자) 불일치, SVG 축에 정답 `기온`이 그대로 적힘
  - 이 표본은 게이트 도입 전에 만들어진 문제라 **수정하지 않았습니다.** 게이트는 이후 저장분에만 적용됩니다.
- 코드 생성기 산출물 대조(참고): `work/q-recover-and-gen-2026-12-16/new_math.json` 452문항 → **452건 전부 통과**,
  44건 자동 보정. (그 스크립트는 REST로 직접 넣으므로 저장 전에 `--file`로 한 번 통과시키는 것을 권장합니다.)

## 5. 오탐을 줄이기 위한 판단 기준

게이트는 '버리는 문제 0건'을 목표로 하므로, 시각자료 판정을 일부러 좁혔습니다.
- `도형`·`자료`는 개념어·글자료에도 쓰이므로 시각자료 키워드에서 제외.
- `그래프`·`표`는 `다음/위/아래` 지시어나 `~를 보고`, `~에서`가 붙을 때만 특정 자료를 가리키는 것으로 봄.
  (`그래프에서는 막대가 길수록 수가 많다` 같은 일반 원리 OX는 통과)
- OX는 지시어(`다음/위/아래 그래프·표`)가 있을 때만 시각자료를 요구.
- SVG 스포일러는 그 글자에 빨간 색이 직접 걸린 경우와, 숫자가 아닌 주관식 정답 글자가 그림 안에 보이는 경우만 차단.
  (자·표·그래프 눈금에 적힌 숫자는 정상 자료로 봅니다.)

## 6. 지문 밑줄(<u>) 표시 규칙 (2026-12-16 추가)

발문이 **"밑줄 친 'OO'"**처럼 지문 속 어구를 가리키면, 문제 본문의 그 글자에 실제 `<u>...</u>`가 있어야 합니다.
표시가 없으면 학생 화면에는 밑줄이 그려지지 않아 무엇을 묻는 문제인지 알 수 없습니다.
(2026-12-16 6학년 1학기 국어 검수 중 윤우님이 발견한 결함 — 활성 203문항 중 `<u>`가 있는 문항은 0건이었습니다.)

| 코드 | 막는 경우 |
| --- | --- |
| `UNDERLINE_MARKUP_MISSING` | 발문에 `밑줄 친`·`밑줄 그은`이 있는데 본문에 `<u>`가 없음 |
| `UNDERLINE_TAGS_UNBALANCED` | `<u>` 여는 태그와 닫는 태그 수가 다름 |
| `UNDERLINE_EMPTY` | `<u></u>` 빈 태그 |
| `UNDERLINE_BLANK_TARGET` | `<u>____</u>`처럼 밑줄이 빈칸만 가리킴 |
| `MARKUP_NOT_ALLOWED` | `<u>`·`<b>`·`<i>`·`<br>` 밖의 태그(`<span>` 등) |

- 생성 프롬프트(`worker/question-rules.js` `UNDERLINE_RULES`)도 같은 규칙을 모델에게 지시합니다.
- 화면은 `src/lib/richText.jsx`의 `richText()`가 `<u>`만 실제 밑줄 요소(`.q-underline`)로 바꿔 그립니다
  (`dangerouslySetInnerHTML` 없이 허용 태그만 요소로 만들어 XSS 위험이 없습니다).
- `밑줄에 들어갈 말`처럼 빈칸(`____`)을 가리키는 표현은 이 규칙의 대상이 아닙니다.
- 회귀 테스트는 `node scripts/question-gate-test.mjs` (밑줄 규칙 5건 포함 56건 통과).

## 7. 빈칸 자리 물음표·정답 노출 규칙 (2026-12-18 게이트 v9 추가)

1학년 국어 신고에서 드러난 두 결함을 전 학년 재발 방지용으로 추가했습니다.
(윤우님 지시: "문재에 답이 있거나 빈칸에 알맞운 말을 쑤라고 했눈데 물음표 표시되있어")

| 코드 | 막는 경우 |
| --- | --- |
| `QMARK_PLACEHOLDER` | 발문·그림(표) 안 빈칸 자리에 `?`가 남음 — 예: 표 칸의 `?`, `?에 들어갈`, `5 + ? = 9`, `( ? )` |
| `ANSWER_LEAKED_IN_PROMPT` | 정답(보기·주관식 낱말)이 따옴표 지문 밖 발문에 그대로 적혀 있음 |

- 문장 끝의 물음표, `물음표(?)`처럼 문장 부호를 이름으로 부르는 문장은 정상으로 통과합니다.
- 객관식은 정답 보기만 발문에 있고 다른 보기는 없을 때만 차단하며, 별·동그라미 개수 비교처럼
  다른 보기도 함께 나오면 통과합니다. 따옴표 안 지문·보기 나열·긴 지문 읽기 문제도 제외합니다.
- 회귀 테스트: `node scripts/question-gate-test.mjs` (v9 규칙 9건 포함 101건 통과)
