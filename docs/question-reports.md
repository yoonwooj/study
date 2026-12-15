# 문제 신고 (question_reports)

문제 풀이 화면에서 학생이 「🚨 오류 신고」로 보낸 신고를 모아 어드민에서 처리하는 기능입니다.

## 흐름

1. `QuizScreen.jsx` — 문제 카드 위 태그 줄 오른쪽에 작은 `🚨 오류 신고` 버튼이 있습니다. 누르면 사유(`정답 오류` · `문장·문제 이상` · `그림 이상` · `기타`)를 고르거나 `사유 없이 바로 신고`로 1~2탭에 접수됩니다. 접수되면 버튼이 `신고됨`으로 바뀌고, 학습 흐름은 끊기지 않습니다.
2. `src/lib/supabase.js`의 `submitQuestionReport()` → `POST /api/question-reports`.
3. Worker가 문제 원문·보기·정답과 학년·학기·과목·단원을 **스냅샷으로 복사해** `public.question_reports`에 저장합니다. 같은 회원이 같은 문제를 이미 신고했으면 새 행을 만들지 않고 기존 신고를 돌려줍니다(중복 신고 방지).
4. `/admin` → `🚨 문제 신고` 탭: 필터(미처리 / 문제 숨김 / 해결됨 / 전체), 목록, 상세 모달에서 `문제 숨기기(격리)` · `해결됨` · `숨김 되돌리기`.

## API

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/api/question-reports` | 로그인 학생/보호자 신고 접수 (`question_id`, `reason`, `student_id` 선택) |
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

## 검증 기록 (2026-12-15)

- 테이블 생성 직후: service_role 삽입·조회 200, 기본 사유 `오류 신고` 확인, anon/authenticated 조회 401(차단) 확인.
- 앱 라이브(테스트 계정 `test03@test03.com`, 3학년 2학기 국어): 문제 카드 오른쪽 `🚨 오류 신고` → `정답 오류` 선택 → `신고됨` + 토스트, 그 자리에서 학습 계속 가능. `사유 없이 바로 신고`(1탭)도 같은 흐름으로 접수.
- 저장된 신고: `question_id 14691`(3학년 2학기 국어 · 사전으로 여는 세상 · OX) 스냅샷 + 사유 `정답 오류` + `pending` 확인.
- 어드민 라이브: `🚨 문제 신고` 탭 빨간 배지 `1` → 상세 모달에서 문제 원문·보기·정답 표시 → `문제 숨기기(격리)` 시 `questions.generation_run_id`가 감사 실행(`bf513d04…`)으로 옮겨지고 신고 상태 `quarantined` + `quarantined_from_run_id`에 원래 실행 저장 확인 → `숨김 되돌리기`로 원래 실행 복원 확인 → 다른 신고는 `해결됨`으로 처리하고 배지가 사라지는 것 확인.
- 주관식 입력칸 placeholder는 초성 문자열만(`ㄱㅂㅌ`) 표시되는 것 확인.
- 검증 뒤 테스트 신고·오답노트·문제 출제 이력 행과 임시 관리자 권한을 모두 지웠습니다(문제 14691·12556은 원래 실행 `0df617e8…`으로 복구).
