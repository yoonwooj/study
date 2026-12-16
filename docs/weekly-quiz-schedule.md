# 주간 출제: 화~목 전날 오답 복습 · 금요일 주간 핵심 복습

평일 **일반 일일 학습(`daily`)**의 20문제 출제에 주간 규칙을 더했습니다.
`unit_review`(단원평가)·`vacation_review`(방학 총복습) 기간에는 기존 출제 로직(`startReviewQuiz`)을
그대로 쓰고 이 규칙을 적용하지 않습니다. 요일은 **Asia/Seoul** 기준입니다.

## 화~목: 어제 틀린 문제 최대 3개

- **대상**: 어제(KST 달력 날짜) 완료한(`current_index=20`) 같은 자녀·학년·학기·과목의 일반 학습(`kind='daily'`) 세션에서
  실제로 답안을 제출해 **틀린 문제**.
- **무한 반복 방지**: 어제 그 문제가 복습 배지(`is_yesterday_review` 또는 `is_friday_review`)가 붙은
  복습 문항이었으면 제외합니다. 즉 "처음 출제된 신규 문항 중 어제 틀린 것"만 다시 냅니다.
- **개수**: 오래된 순서대로 최대 3개. 문제가 지금 활성(완료된 생성 실행 소속, 형식 유효)일 때만 씁니다.
  어제 배운 단원이 오늘 단원과 달라도 어제 오답이면 포함합니다(문항의 `unit` 표시는 원래 단원 이름).
- **나머지 칸**: `20 - 복습 개수`를 기존과 같은 규칙(처음 보는 문제 우선)으로 채웁니다. 복습 문항의
  유형만큼 유형 쿼터(5지선다 7 · OX 7 · 주관식 6)가 줄어들어 **전체 20문제는 그대로 7/7/6**을 유지합니다.
- **응답**: 복습 문항마다 `is_yesterday_review: true`, 응답 최상위에 `yesterday_review_count`가 붙고,
  퀴즈 화면의 문항 메타 영역(`.tags`)에 `🔄 어제 틀린 문제 복습` 배지를 표시합니다.

## 금요일: 주간 핵심·어려움 복습 20문제

- **수집 범위**: 이번 주 월~목(KST)에 같은 자녀·학년·학기·과목으로 출제·풀이된(답안이 있는) 일반 학습
  문항 중 같은 단원 범위(세션 `unit_key`가 오늘 단원 번호와 같거나, 예전 세션은 `_unit_id`가 오늘 단원
  묶음에 속함)의 문항.
- **① 우선 선발(하루당 최대 5개, 총 20개)**: 요일별(월·화·수·목)로
  - 이번 주에 **틀린 문제**
  - 또는 현재 난이도가 **`어려움`**(`최상` 포함)인 문제
  를 틀린 문제 우선 → 난이도 높은 순 → 출제 순서로 정렬해 하루에 최대 5개씩 고릅니다.
- **② 부족분 자동 보충**: 주중 결석 등으로 20개가 안 채워지면 같은 단원/장의 활성 문제에서
  **`어려움`(최상 포함) → `중간`(DB 값 `보통`) → 남은 활성 문제** 순으로 채웁니다.
  같은 난이도 안에서는 오늘 장(`topic_name`) 문항 → 처음 보는 문항을 먼저 봅니다.
- **응답**: 선발한 20문항 모두 `is_friday_review: true`, 응답 최상위 `is_friday_review: true`가 붙고,
  퀴즈 화면 상단 바(`.qbar`)에 `📌 금요일 주간 핵심 복습` 배지를 표시합니다.

## 공통

- 이어풀기: 진행 중(`current_index < 20`, 만료 전) 세션은 기존처럼 같은 세션을 이어 풉니다.
  세션 문항 JSON에 저장된 복습 플래그도 그대로 내려갑니다.
- 완료·기록: 금요일·복습 문항이 섞인 세션도 `kind='daily'` 세션으로 저장되어 `record_quiz_completion`
  (오답 통계·단원 진도 `sets_done` 증가)과 오답노트 동기화가 기존과 똑같이 동작합니다.
- 세션 완료/이어풀기 판정(`sameUnitGroup`)은 `is_yesterday_review` 문항의 `_unit_id`를 제외하고 봅니다
  (어제 다른 단원 문제가 섞여도 오늘 세트로 인식).
- 구현: `worker/weekly-review.js`의 `collectYesterdayWrongReview`·`pickFridayWeeklyReview`,
  `worker/index.js`의 `startQuiz` 일일 분기. DB 스키마 변경은 없습니다.
- 화면: `src/components/QuizScreen.jsx`의 `.qflag` 배지, `src/App.jsx`의 금요일 상단 배지, `src/styles.css`.
- `/api/health` build 문자열을 `2026-12-16-weekly-review-v2`로 올려 배포 확인에 씁니다.

## 검증(로컬 워커 + 실 DB, 2026-12-16)

- 화요일(2026-12-15) 시드 세션에 신규 오답 3(다른 단원 1 포함) + 복습 배지 오답 2 → 수요일 start 결과
  20문제·7/7/6·복습 3문항(`is_yesterday_review`) 정확히 포함, 복습 배지 오답 2개 제외, 다른 단원 문항의
  단원명 정상 표시, 이어풀기(1문제 후 재시작) 플래그 유지, 20문제 완료 후 `sets_done` +1·재시작 시
  `completed:true` 확인.
- 다음 날(목요일 시뮬레이션) 전날 세션의 복습 배지 오답은 다시 뽑히지 않고, 신규 오답 1개만 후보가 됨 확인.
- 금요일(2026-12-18 시뮬레이션) 월~목 4세션(하루 20문제, 각 오답 2 + 어려움 다수) → 하루 정확히 5개씩
  총 20개, 기대한 상위 5개 집합과 일치, 모두 `is_friday_review` 표시.
- 금요일 부족분: 월요일 1세션에 후보 2개만 있는 경우(다른 단원 세션 제외) → 주간 2개 + 같은 단원 활성
  `어려움` 18개로 20문제, 다른 단원 문항 0개.
- 테스트 계정(`test03@test03.com`) 데이터는 검증 후 100% 원복.

## 라이브 검증(배포 `c745b4c`·`5fbef9f`, 2026-12-16)

- 라이브 `POST /api/student-daily-quiz` (수요일, test03): 어제(12-15) 세션에 신규 오답 3개(다른 단원 1개 포함)·
  복습 배지 오답 2개를 심고 `start` → 20문제·7/7/6·복습 3문항(`is_yesterday_review`) 정확히 포함,
  복습 배지 오답 2개 제외, 응답 플래그·단원명 정상. 1문제 후 재시작 `resumed:true` 유지,
  20문제 완료 후 `sets_done` 1/5·재시작 `completed:true`. 다음 날 후보(모듈 검증)에서 복습 배지 오답 제외.
- 라이브 `unit_review`: 단원 5 세트 완료 상태에서 `plan.state=unit_review` → `start mode=unit_review`가
  20문제·7/7/6·`kind=unit_review`·단원 92 전용, 주간 복습 플래그 없음.
- 라이브 `vacation_review`: 6단원 모두 완료 상태에서 `plan.state=vacation_review`(`겨울방학 총복습`) →
  `start mode=vacation_review`가 20문제·7/7/6·`kind=vacation_review`·6개 단원(88~93) 분산, 주간 복습 플래그 없음.
- 라이브 평일 기본(어제 세션 없음): 20문제·7/7/6·`yesterday_review_count:0`·`is_friday_review:false`, 플래그 0개.
- 라이브 화면 캡처: `work/weekly-review-verify/screenshots/live-yesterday-review-badge-pc.png`
  (실제 live 세션에서 `🔄 어제 틀린 문제 복습` 배지), `friday-review-badge-pc.png`·`friday-review-badge-mobile.png`
  (라이브 프런트엔드에 금요일 응답을 주입한 `📌 금요일 주간 핵심 복습` 배지 화면 확인).
