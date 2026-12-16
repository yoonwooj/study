# 단원평가(7일) · 방학 총복습

학습 앱(`study.yoonwooj.workers.dev`)의 「오늘의 학습」은 이제 세 가지 상태 중 하나입니다.

| 상태 | 화면 | 설명 |
|---|---|---|
| `daily` | `⭐ 오늘의 학습 · 3학년 2학기 · 국어` | 단원의 하루 20문제 세트를 학습 |
| `unit_review` | `단원평가 기간입니다.` | 단원의 예정 세트를 다 마친 뒤 **7일 동안** 단원평가 20문제 |
| `vacation_review` | `여름방학 기간입니다.` / `겨울방학 기간입니다.` | 한 학기 모든 단원이 끝나면 학기 전체 총복습 20문제 |

## 규칙

- 한 단원의 **예정 세트 수 = 그 단원 문제의 `set_no` 종류 수**(현재 모든 단원 5세트, 최대 5).
  하루 20문제 세트를 그만큼 마치면 단원평가가 열립니다(`student_unit_progress.sets_done >= sets_required`).
- 단원평가는 **열린 시각부터 7일** 노출됩니다. 7일 안에 한 번 완료하면 `review_done_at`,
  풀지 않으면 `review_missed_at`이 기록되고 **다음 단원으로 자동 이동**합니다.
- 학습 범위(`student_learning_ranges`)의 단원이 끝나면 다음 단원의 첫 장으로 자동으로 옮겨 줍니다.
  주가 바뀌면 `week_start`만 이번 주 월요일로 갱신되어 「일주일에 한 번 변경」 잠금이 풀립니다.
- 학기(3~8월 1학기, 그 밖 2학기, 또는 저장된 학습 범위)의 **모든 단원이 끝나면** 방학 총복습이 됩니다.
  1학기 → 여름방학 총복습, 2학기 → 겨울방학 총복습(사용자 메시지의 “2학기 끝나면 여름방학”은 겨울방학으로 적용).

## 문제 고르기 (20문제)

- 단원평가·방학 총복습 모두 **5지선다 7 · OX 7 · 주관식 6**으로 맞춥니다(부족하면 다른 유형으로 채움).
- 점수 = 개인 오답률×3 + 전체 오답률×2 + 틀린 횟수 가산 + 본 횟수 가산 + 난이도(최상 1.5·어려움 1.3·보통 1.1).
  → 자주 틀린 문제가 먼저, 나머지는 주제(단원평가)나 단원(방학 총복습)을 돌아가며 고릅니다.
- 기존 기능 그대로: 숫자 키패드 `im`, 초성 힌트 `h`, 🚨 오류 신고, 이어풀기, 세션 만료 7일.

## DB

적용 파일: [`supabase/migrations/2026-12-16-unit-review-vacation.sql`](../supabase/migrations/2026-12-16-unit-review-vacation.sql) (실 DB 적용 완료, 재실행 안전)

| 객체 | 역할 |
|---|---|
| `student_unit_progress` | 학생·과목·학기·단원별 `sets_done`/`sets_required`, 단원평가 기간(`review_started_at`·`review_expires_at`·`review_done_at`·`review_missed_at`·점수) |
| `question_stats` | 문항별 전체 `attempts`/`wrongs` (단원평가 문제 선택용) |
| `student_question_stats` | 문항별 학생 `attempts`/`wrongs` |
| `student_quiz_sessions` 추가 컬럼 | `kind`(daily·unit_review·vacation_review), `topic_name`, `unit_key`(단원 번호), `unit_name`, `stats_recorded_at` |
| `unit_required_sets(bigint[])` | 단원(출판사 묶음)의 예정 세트 수 |
| `record_quiz_completion(session_id, user_id)` | 20문제 완료 시 오답 통계·진도·단원평가 열기/완료를 한 번에 기록(멱등) |
| `get_student_quiz_plan(user, student, grade, subject, semester)` | 오늘의 학습 상태·배울 단원/장·단원평가 남은 일수·방학 여부 |

RLS를 켜고 정책 없이 두어 **Worker(service_role)만** 접근합니다.

지난 학습 기록은 적용 시 한 번 백필됩니다.
- 완료 세션을 날짜별로 세어 `sets_done`을 채웁니다(같은 날 두 세트는 1세트).
- 모든 세션의 답안에서 `question_stats`/`student_question_stats`를 집계합니다.

## API (`POST /api/student-daily-quiz`)

| action | 요청 | 응답 |
|---|---|---|
| `plan` | `{ student_id, grade, subject, semester? }` | `{ state, semester, unit{unit_id,unit_number,unit_name,topic,topics,sets_done,sets_required}, review{key,unit_name,days_left,expires_at,…}, vacation{label,units_total,units_done}, units_total, units_done }` |
| `start` | `{ …기존, mode: 'daily'\|'unit_review'\|'vacation_review' }` | 기존과 같고 `kind`·`label`·`review`·`vacation` 추가 |
| `submit` · `discard` | 기존과 동일 | 기존과 동일 |

- `start`의 `unit_review`는 단원평가 기간이 아니면 `409 { stale: true }`, 이미 끝낸 단원평가는 `{ completed: true }`를 돌려줍니다.
- 20번째 답안을 채점할 때 `record_quiz_completion`을 **기다렸다가** 기록하므로 결과 화면에서 홈으로 돌아오면 다음 상태가 바로 맞게 보입니다.

## 화면

- `src/components/DailyPage.jsx`
  - 히어로 타이틀: `단원평가 기간입니다.` / `여름방학 기간입니다.` / `겨울방학 기간입니다.` (그 밖에는 기존 문구)
  - 진도 카드: 단원평가는 `📝 단원평가` + `D-7`, 방학은 `🎒 여름방학 총복습` + `n/m단원`,
    일반 학습은 `단원명` + `n/5세트` + 진행 막대 + “n세트 더 하면 단원평가가 열려요.”
  - 하단 버튼: `단원평가 풀기 (20문제)` / `여름방학 총복습 풀기 (20문제)` / `겨울방학 총복습 풀기 (20문제)` / `과목 문제 풀기 (20문제)`
- `src/components/QuizScreen.jsx`: 풀이 상단 바에 `단원평가`·`방학 총복습` 배지를 과목 색으로 표시
- `src/styles.css`: `.lesson-*`, `.qkind` (v3 과목 색 변수만 사용, 장식 없음)

## 검증(2026-12-16)

- 세트 5회 완료 → plan `unit_review`(D-7) → 단원평가 20문제(7/7/6·모두 해당 단원) → 완료 후 plan `daily`·다음 단원, 학습 범위 자동 이동
- 방학 모드: 3학년 2학기 사회의 모든 단원 완료 상태에서 `겨울방학 기간입니다.` + `겨울방학 총복습`(2개 단원 11/9문제, 7/7/6)
- 7일 만료: `review_missed_at` 기록 후 다음 단원으로 이동
- 기존 일일 학습: plan `daily` → 20문제 7/7/6 → 채점·이어풀기·저장 안 함 정상, 세션에 `kind`·`unit_key`·`topic_name` 기록
- 테스트 계정(`test03@test03.com`)의 테스트 세션·진도·통계는 검증 후 원복
