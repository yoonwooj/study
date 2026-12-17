# 문제 신고 (question_reports)

문제 풀이 화면에서 학생이 「🚨 오류 신고」로 보낸 신고를 모아 어드민에서 처리하는 기능입니다.

## 흐름

1. `QuizScreen.jsx` — 문제 카드 위 태그 줄 오른쪽에 작은 `🚨 오류 신고` 버튼이 있습니다. 누르면 사유 칩(`정답 오류` · `문장·문제 이상` · `그림 이상` · `기타`)이 선택 토글(하나만 선택, 다시 누르면 해제)로 나오고, 그 아래 `자세한 사유를 적어 주세요 (선택)` 입력칸(최대 300자)과 `신고 보내기` 버튼이 있습니다.
   - 보낼 때 사유와 메모를 한 줄로 합칩니다: 둘 다 있으면 `정답 오류 - 보기 2개 다 맞음`, 사유만 있으면 사유, 메모만 있으면 메모, 둘 다 없으면 `오류 신고`.
   - 접수되면 버튼이 `신고됨`으로 바뀌고, 학습 흐름은 끊기지 않습니다. 같은 문제를 이미 신고한 상태면 서버가 기존 신고를 돌려주고 `이미 신고한 문제예요` 토스트가 뜹니다.
2. `src/lib/supabase.js`의 `submitQuestionReport()` → `POST /api/question-reports`.
3. Worker가 문제 원문·보기·정답과 학년·학기·과목·단원을 **스냅샷으로 복사해** `public.question_reports`에 저장합니다. 같은 회원이 같은 문제를 이미 신고했으면 새 행을 만들지 않고 기존 신고를 돌려줍니다(중복 신고 방지).
4. `/admin` → `🚨 문제 신고` 탭: 필터(미처리 / 문제 숨김 / 해결됨 / 전체), 목록, 상세 모달에서 `문제 숨기기(격리)` · `해결됨` · `숨김 되돌리기`.

## API

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/api/question-reports` | 로그인 학생/보호자 신고 접수 (`question_id`, `reason` 최대 300자, `student_id` 선택) |
| POST | `/api/admin/question-reports` | 어드민 검수 중 신고 접수 (`question_id`, `reason` 비우면 `어드민 검수 중 신고`, 관리자 계정을 신고자로 기록) |
| GET | `/api/admin/question-reports?status=all` | 관리자 목록 + 상태별 건수(`counts.pending`이 탭 빨간 배지) |
| PATCH | `/api/admin/question-reports/:id` | `{ "status": "resolved" }` · `{ "status": "quarantined" }` · `{ "action": "restore" }` |

관리자 인증은 기존 `requireAdmin()`(Supabase Auth 토큰 + `admin_users`)을 그대로 씁니다.

## 문제 격리(숨김) 방식

문제를 삭제하지 않고 `questions.generation_run_id`를 감사 실행 `bf513d04-f67f-46ef-af0f-491f7e1acb78`(status=failed)으로 옮깁니다.
앱 출제 RPC는 완료(completed) 실행의 문제만 내려주므로 그 문제는 즉시 출제에서 빠집니다.
되돌리기는 `question_reports.quarantined_from_run_id`에 저장해 둔 원래 실행으로 되돌립니다.
같은 문제에 들어온 다른 미처리 신고도 함께 `quarantined`로 바뀝니다.

## 테이블

`supabase/migrations/2026-12-15-question-reports.sql` — RLS 켜고 anon/authenticated 직접 접근 차단, service_role(Worker)만 접근합니다.
상태: `pending`(접수) · `resolved`(해결 완료) · `quarantined`(문제 숨김).

## 어드민 표시

- 목록(`🚨 문제 신고` 탭)의 `사유` 칸: 200~340px 폭 안에서 줄바꿈되어 표(table)가 옆으로 늘어나지 않습니다.
- 상세 모달: `신고 사유` 아래에 사유 전문이 여러 줄로 그대로 보이고, 구분점 `·`는 사유 끝에 붙어 상태 배지 앞에서 줄바꿈되지 않습니다(`.admin-report-reason-text::after`).

## 수정한 문제 표시 (2026-12-16, 2026-12-18 수정 횟수 추가)

검수에서 문구·보기·정답을 고친 문제를 `📚 문제 검수` 목록에서 바로 찾을 수 있게 했습니다.

- `questions.edited_at`(timestamptz), `questions.edit_note`(text) 컬럼 — `supabase/migrations/2026-12-16-question-edits.sql`.
- `questions.edit_count`(integer not null default 0) 컬럼과 자동 증가 트리거 `questions_bump_edit_count` — `supabase/migrations/2026-12-18-question-edit-count.sql`.
  - `edited_at`이 새로 바뀔 때(처음 수정이거나 다시 수정) `edit_count`가 1씩 올라갑니다. 어드민·워커·스크립트·SQL Editor 어느 경로로 `edited_at`을 갱신해도 자동으로 적용됩니다.
  - 호출한 쪽이 `edit_count`를 함께 지정하면 그 값을 그대로 둡니다(이력 복원·마이그레이션용).
  - 2026-12-18 초기값: `edited_at`이 있는 3,527건에 작업 기록·백업의 이전 `edited_at` 시각을 모아 실제 수정 횟수(1~7회)를 채웠습니다(1회 1,886 · 2회 934 · 3회 443 · 4회 178 · 5회 65 · 6회 19 · 7회 2).
- `/api/admin/question-inspect` 응답에 `edited_at`·`edit_note`·`edit_count`가 함께 내려가고, 카드에 **빨간 보더(2px #dc2626)**, `✏️ 수정 N회` 배지, `수정 내용 ·` 메모가 붙습니다.
  - `edit_count`가 0이어도 `edited_at`이 있으면 옛 행 호환으로 `수정 1회`로 보여 줍니다.
- 신고 없이 전수 점검에서 고친 문제도, 예전에 신고가 `resolved`로 처리된 문제도 `edited_at`을 채워 빨간 보더로 보입니다.

## 2026-12-16 전수 처리 기록

- 미처리(`pending`) 신고 72건을 모두 처리: 수정 51건, 격리 15건, 확인 후 그대로 6건(`resolved`). 남은 `pending` 0건.
- 정답이 여러 개거나(밑침·받침 보기) 정답이 틀린 문항, 단원 주제와 무관한 문항은 격리.
- 보기 ①이 발문에 인용된 글과 똑같던 문항(3284·3285·3324·3327)은 보기 ①을 다른 잘못된 고치기로 바꾸고, 중복된 `밑줄:` 줄을 지움.
- 신고에 없던 같은 유형(발문에 보기·정답이 그대로 나열된 문항)도 전수 점검해 27건을 고쳤습니다.
- 재발 방지: `worker/question-gate.js` 에 `PROMPT_LISTS_OPTIONS`(보기 3개 이상이 발문에 나열됨), `ANSWER_COPIED_IN_PROMPT`(정답 보기가 발문에 그대로 인용됨), `빈칸(_)` 정리 규칙을 추가하고 `GATE_VERSION`을 `2026-12-16-gate-v4`로 올렸습니다.

## 검증 기록 (2026-12-15)

- 테이블 생성 직후: service_role 삽입·조회 200, 기본 사유 `오류 신고` 확인, anon/authenticated 조회 401(차단) 확인.
- 앱 라이브(테스트 계정 `test03@test03.com`, 3학년 2학기 국어): 문제 카드 오른쪽 `🚨 오류 신고` → `정답 오류` 선택 → `신고됨` + 토스트, 그 자리에서 학습 계속 가능. `사유 없이 바로 신고`(1탭)도 같은 흐름으로 접수.
- 저장된 신고: `question_id 14691`(3학년 2학기 국어 · 사전으로 여는 세상 · OX) 스냅샷 + 사유 `정답 오류` + `pending` 확인.
- 어드민 라이브: `🚨 문제 신고` 탭 빨간 배지 `1` → 상세 모달에서 문제 원문·보기·정답 표시 → `문제 숨기기(격리)` 시 `questions.generation_run_id`가 감사 실행(`bf513d04…`)으로 옮겨지고 신고 상태 `quarantined` + `quarantined_from_run_id`에 원래 실행 저장 확인 → `숨김 되돌리기`로 원래 실행 복원 확인 → 다른 신고는 `해결됨`으로 처리하고 배지가 사라지는 것 확인.
- 주관식 입력칸 placeholder는 초성 문자열만(`ㄱㅂㅌ`) 표시되는 것 확인.
- 검증 뒤 테스트 신고·오답노트·문제 출제 이력 행과 임시 관리자 권한을 모두 지웠습니다(문제 14691·12556은 원래 실행 `0df617e8…`으로 복구).

### 직접 사유 입력칸 (2026-12-15 11:40~11:55)

- 코드: `QuizScreen.jsx`(사유 칩 토글·입력칸·`신고 보내기`·`reportText` 합치기), `styles.css`(칩 선택 상태 · 입력칸 · 전송 버튼 · 414px 이하 여백), `worker/index.js`(`reason` 저장 길이 40자 → 300자), `AdminPage.jsx`/`AdminPage.css`(목록 사유 칸·모달 사유 표시).
- 커밋: `7927b83`(기능), `e1bab73`(모달 구분점) → main 푸시로 Cloudflare Workers Builds 자동 배포(둘 다 success).
- 라이브(테스트 계정 `test03@test03.com`, 3학년 2학기 국어): `기타` 칩 + 134자 메모 → `신고 보내기` → `신고 접수 완료!` 토스트 + 버튼 `신고됨`. 저장된 행은 `question_id 12561` · `reason` 139자(`기타 - …`) · `pending` — 기존 40자 제한을 넘는 사유가 잘리지 않고 저장됨. 칩은 누르면 파랗게 선택되고 다시 누르면 해제됨.
- 좁은 화면: 375px·414px 폭에서 확인. 375px에서 사유 칩 2줄·입력칸 296px·`신고 보내기` 245px + `닫기`가 한 줄에 들어가고 문서 폭 362px로 가로 스크롤 없음. 414px에서는 칩 4개가 한 줄, 문서 폭 400px. 입력칸 글자 크기는 16px(iOS 자동 확대 없음).
- 어드민 라이브: 목록 사유 칸에서 139자 사유가 288px 폭 · 122px 높이로 여러 줄 표시, 모달에서도 전문이 3줄로 표시되고 `·`가 사유 끝에 붙음.
- 검증 뒤 테스트 신고 1건과 임시 관리자 권한(`test03` user)을 삭제했습니다. 기존에 들어와 있던 6학년 신고 1건(`#3278`, 다른 사용자)은 건드리지 않았습니다. 검증 중 만든 테스트 학습 세션 2건과 미니 화면용 iframe은 그대로 두었습니다(테스트 계정 전용 데이터).
