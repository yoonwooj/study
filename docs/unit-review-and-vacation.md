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
- 돌아가며 뽑는 회전 커서는 **유형(5지선다·OX·주관식) 전체를 관통**합니다. 유형마다 0번 단원에서 다시 시작하지 않으므로
  8단원이면 모든 단원이 2~3문제씩(0문제 단원 없음), 6단원이면 4·4·3·3·3·3, 4단원이면 5·5·5·5로 나뉩니다.
- 방학 총복습의 묶음 단위는 **단원 번호(`unit_number`)**입니다(출판사 `unit_id` 아님). 한 단원에 출판사가 둘이어도 슬롯을 두 배 받지 않습니다.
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

## 방학 기간 설정 · 다음 학기 자동 전환 (2026-12-16 추가)

한 학기가 끝나면 오른쪽 메뉴에 `방학`이 나타나고, 달력에서 방학 시작일~종료일을 고를 수 있습니다.
종료일이 지나면 다음 학기로 자동으로 넘어갑니다.

### 저장 구조

적용 파일: [`supabase/migrations/2026-12-16-vacation-period.sql`](../supabase/migrations/2026-12-16-vacation-period.sql) (실 DB 적용 완료, 재실행 안전)

| 객체 | 역할 |
|---|---|
| `student_vacation_periods` | 학생·학년·학기별 방학 `start_date`·`end_date`, `applied_at`(다음 학기로 넘긴 시각). RLS 켜고 정책 없이 Worker만 접근 |
| `student_subject_semester_complete(student, grade, semester, subject)` | 그 과목·학기의 배포 단원을 모두 끝냈는지(단원평가 미완료가 열려 있으면 false) |
| `set_student_vacation_period(...)` | 방학 기간 저장(보호자 확인·날짜 검증·upsert). 이미 넘어간 학기의 `applied_at`은 건드리지 않음 |
| `apply_vacation_promotion(user, student, grade, semester)` | 1학기 → 2학기, 2학기 → 다음 학년 1학기로 학습 범위·학년을 옮기고 `applied_at` 기록. 다음 학년의 **모든 필수 과목**을 첫 단원·첫 장으로 다시 세움(2026-12-16 보완). 6학년 2학기는 `last_grade`로 넘기지 않음 |
| `get_student_vacation_overview(user, student, grade)` | 과목별로 학기가 끝났는지, 방학 기간이 저장되어 있는지(메뉴·배지·달력용) |
| `get_student_quiz_plan(...)` | 기존 계산(`get_student_quiz_plan_base`)을 감싸 `vacation.period`, `promotion`, `grade_changed`를 더함 |

### 규칙

- **방학 버튼**: `has_vacation`(한 학기라도 끝난 과목이 있음)일 때만 메뉴에 노출합니다. 일반 학습 중에는 숨깁니다.
- **빨간 `N` 배지**: 방학이 시작됐는데 아직 방학 기간을 정하지 않았을 때(`pending`) 햄버거 버튼과 메뉴의 `방학` 옆에 붙습니다. 공지사항 배지와 같은 스타일이고, 기간을 저장하면 사라집니다.
- **방학 중**: 시작일~종료일 사이거나 날짜를 정하지 않았으면 지금처럼 `여름방학 기간입니다.`/`겨울방학 기간입니다.`와 그 학기 20문제 총복습이 나옵니다.
- **종료일 경과(KST)**: 다음 학기로 전환합니다.
  - 1학기 → 같은 학년 2학기(2학기 1단원·첫 장부터)
  - 2학기 → 다음 학년 1학기(1단원·첫 장부터), 학생 학년도 함께 올림
  - 6학년 2학기 → 마지막 학기이므로 6학년 2학기 총복습 유지(`vacation.period.final: true`)
- **진급 시 과목 전환(2026-12-16 보완)**: 1~2학년은 `국어·수학·통합`, 3~6학년은 `국어·사회·과학`이라 **2학년 2학기 → 3학년 1학기**에서 과목이 바뀝니다. 전환은 다음 학년·학기의 `textbook_units`에 있는 과목을 기준으로,
  - 다음 학년에 없는 과목(`수학`·`통합` 등)의 `student_learning_ranges` 행은 **삭제**하고,
  - 그 학년의 모든 과목을 첫 단원·첫 장으로 **UPSERT**(`on conflict (student_id, subject)`)합니다.
  - 이전 코드는 지금 범위에 있는 과목만 옮겨서, 3학년에 없는 `수학`·`통합`의 `unit_id`를 NULL로 덮어썼고(`unit_id`는 NOT NULL) **2→3학년 진급이 통째로 실패**했으며 `사회`·`과학` 범위는 만들어지지 않았습니다. 응답에 `subjects`(다음 학년 과목), `subjects_moved`, `subjects_removed`가 더해집니다.
- **단원 진도 키에 학년 포함**: 예전 키(학생·과목·학기·단원)로는 다음 학년으로 올라간 뒤 지난 학년의 같은 학기 진도가 새 학년 진도처럼 보였습니다. `student_unit_progress` 기본키를 (학생·학년·과목·학기·단원)으로 바꾸고 `record_quiz_completion`·`get_student_quiz_plan_base`도 학년까지 맞춰 읽습니다.
- 전환이 끝난 뒤 예전 학년·학기로 요청이 와도 plan이 새 학년·학기로 계산해 주고 `grade_changed`로 알려 줍니다(기기에 남은 예전 설정 자동 교정).

### API (`POST /api/student-daily-quiz`)

| action | 요청 | 응답 |
|---|---|---|
| `vacation` | `{ student_id, grade }` | `{ ok, grade, has_vacation, pending, subjects[], periods[], primary }` |
| `save_vacation` | `{ student_id, grade, semester, start_date, end_date }` | `{ saved, overview }` |

`plan` 응답에는 `vacation.period {configured,start_date,end_date,active,ended,days_left,final}`, `promotion`, `grade_changed`가 더해집니다.

### 화면

- `src/components/VacationCalendar.jsx`: 한 달 달력에서 시작일→종료일을 눌러 고르고, 저장된 기간은 범위로 표시·수정. 방학이 끝나면 어느 학기로 넘어가는지 안내
- `src/components/SideMenu.jsx`: 학습 그룹의 `방학` 항목 + 빨간 `N` 배지
- `src/components/AppBar.jsx`: 햄버거 버튼 배지(공지 건수 → 없으면 `N`)
- `src/components/DailyPage.jsx`: 방학 카드에 `🌴 시작일 ~ 종료일 · n일 남음`과 `기간 설정/기간 변경` 버튼, 전환 시 안내
- `src/components/App.jsx`: 방학 현황 로드, 기간 저장, 학기 전환 시 학년·학기 자동 반영
