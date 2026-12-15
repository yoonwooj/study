# 회원 접속 현황 (어드민)

어드민 **👥 접속 현황** 탭에서 ① 지금 접속 중인 회원 수·목록 ② 회원별 이번 달 접속 기록을 봅니다.
2026-12-15에 추가했고, Worker(`worker/index.js`)와 Supabase(`member_access_logs`)로 동작합니다.

## DB

- 파일: `supabase/migrations/2026-12-15-member-access-logs.sql` (실제 DB 적용 완료, 재실행 안전)
- 테이블 `public.member_access_logs` — 기본키 `(user_id, access_date)`, `access_date`는 **KST 기준 날짜**
  - `first_seen_at` / `last_seen_at`: 그날 처음·마지막 접속 알림 시각
  - `visit_count`: 방문 횟수(30분 이상 끊겼다가 다시 들어오면 +1)
  - `heartbeat_count`: 접속 알림을 받은 횟수(60초에 최대 1회)
- RLS를 켜고 정책을 두지 않습니다. anon/authenticated는 401로 막히고 service_role(Worker)만 읽고 씁니다.
- 함수 `public.touch_member_access(p_user_id)` — 오늘(KST) 행을 upsert 합니다.
  `updated_at`이 60초 이내면 `ON CONFLICT ... DO UPDATE ... WHERE`가 아무 것도 하지 않아서
  12초 세션 확인처럼 요청이 잦아도 DB 쓰기는 회원당 1분에 한 번입니다.

## 접속 알림

- 앱(`src/App.jsx`)은 로그인 상태에서 로그인 직후·1분마다·화면으로 돌아올 때 `POST /api/presence`를 조용히 보냅니다(`src/lib/supabase.js`의 `pingMemberAccess`).
- Worker는 토큰으로 회원을 확인한 뒤(60초 Auth 캐시) `rpc/touch_member_access`만 호출합니다. 실패해도 200으로 답하고 앱은 결과를 쓰지 않으므로 학습에 영향이 없습니다.
- 12초 주기 세션 확인(`student-session` Edge Function)은 그대로 두고, 접속 기록은 별도 1분 알림으로만 남깁니다.

## 어드민 API

`GET /api/admin/access?month=YYYY-MM` (관리자 인증 `admin_users` 필요, 기본값은 이번 달)

```json
{
  "month": "2026-12", "today": "2026-12-15", "server_time": "...",
  "active_window_minutes": 5, "active_count": 1,
  "active": [{ "user_id": "...", "name": "장서준", "login_id": "...", "grade": 3, "minutes_ago": 2, "last_seen_at": "..." }],
  "members": [{ "user_id": "...", "days": 3, "visits": 4, "last_seen_at": "...", "dates": [{ "date": "2026-12-15", "first_seen_at": "...", "last_seen_at": "...", "visits": 1 }] }],
  "summary": { "access_members": 8, "today_members": 5, "total_days": 21, "total_visits": 26 }
}
```

- **현재 접속 중**: 오늘(KST) 행 중 `last_seen_at`이 최근 5분 이내인 회원.
- **이번 달 기록**: `access_date`가 해당 달인 행을 회원별로 묶어 접속 일수·방문 횟수·날짜별 상세로 돌려줍니다.
- 회원 이름·학년은 `member_profiles`, 아이디·이메일은 Auth 사용자에서 가져옵니다.

## 화면

- 상단 패널: `🟢 현재 접속 중 N명` + 최근 5분 안에 활동한 회원 칩(이름 · 학년 · 몇 분 전), 30초마다 자동 갱신.
- 통계 4칸: 이번 달 접속 회원 / 오늘 접속 / 이번 달 접속 일수 합계 / 이번 달 방문 합계.
- 표: 회원 · 학년 · 접속 일수 · 방문 · 최근 접속 · 접속 날짜 칩(최대 12개, 나머지는 +N) · `날짜별 보기`.
- `날짜별 보기` 모달: 그날 처음·마지막 접속 시각과 방문 횟수.
- 달력 입력(`month`)으로 지난달 기록도 볼 수 있습니다.

## 첫 적용 시 채운 값

마이그레이션이 `auth.users.last_sign_in_at`(없으면 `created_at`)을 기준으로 회원마다 한 줄씩 채웁니다.
지난 기록이 없을 때 화면이 비어 보이지 않게 하려는 것으로, "마지막 로그인한 날 접속 1회"로 기록됩니다.
