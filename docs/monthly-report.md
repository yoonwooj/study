# 월간 학습결과표 (`/report/:code`)

2026-12-13 추가. 카카오 알림톡·이메일 버튼에서 바로 열 수 있는 고유 코드 기반 결과표입니다.
보호자가 `기록` 탭에서 월을 고르고 **결과표 만들기**를 누르면 링크가 만들어지고, 링크를 받은 사람은
로그인 없이 그 달의 학습 기록을 볼 수 있습니다.

## 구성

| 위치 | 역할 |
|---|---|
| `supabase/migrations/2026-12-13-monthly-reports.sql` | `monthly_reports` 테이블·RLS·권한 |
| `worker/index.js` `handleCreateReport` | `POST /api/report/create` (보호자 로그인) |
| `worker/index.js` `handlePublicReport` | `GET /api/report/:code` (비로그인 공개) |
| `src/components/ReportPage.jsx` | `/report/:code` 화면 |
| `src/components/RecordsPage.jsx` | 월 선택·링크 생성 UI |

## `monthly_reports`

| 컬럼 | 설명 |
|---|---|
| `id` | uuid 기본키 |
| `report_code` | 32자 hex(128비트 난수) 공개 코드, unique |
| `user_id` | 보호자 계정 id (Worker만 사용, 응답에 나가지 않음) |
| `student_id` | `student_profiles.id` |
| `year_month` | `YYYY-MM` (한국 시간 기준) |
| `created_at` | 생성 시각 |
| `expires_at` | 만료 시각(기본 365일). 지나면 공개 조회가 404/410 |

RLS: 보호자는 자기 `user_id` 행만 `select`할 수 있고, 생성·수정은 Worker의 `service_role`만 합니다.
`anon`에게는 권한을 주지 않습니다.

## API

### `POST /api/report/create`

```json
{ "student_id": "<uuid>", "year_month": "2026-12" }
```

- `Authorization: Bearer <Supabase access token>` 필요. 자녀 소유권(`guardian_user_id`)을 확인합니다.
- 같은 자녀·월에 유효한 링크가 있으면 그대로 돌려줍니다(`reused: true`).
- 응답: `{ ok, reused, code, path, url, year_month, created_at, expires_at }`
- 아직 끝나지 않은 달, `YYYY-MM` 형식이 아닌 값은 400.

### `GET /api/report/:code`

- 비로그인 공개. `Cache-Control: no-store`.
- 응답에는 **학생 이름·학년, 기간, 푼 문제 수·정답률·학습일, 과목별·단원별·유형별 집계, 주차별 정답률,
  한 줄 격려**만 담깁니다. 보호자 이메일·전화번호·계정 id·학교명은 담지 않습니다.
- 학습 기록이 없는 달도 200으로 `has_data: false`를 돌려주고, 화면에서 안내 문구를 보여 줍니다.

집계 원천은 `student_quiz_sessions`의 `answers`(문항별 `is_correct`)와 `questions[].unit`입니다.
`created_at`을 한국 시간 월 경계(`YYYY-MM-01T00:00:00+09:00`)로 잘라 읽습니다.

## 확인 방법

`기록` 탭 → **월간 학습결과표** → 기준 월 선택 → **결과표 만들기** → **결과표 열기**.
같은 월에 다시 만들면 기존 링크를 재사용합니다. 만료·정리가 필요하면 `monthly_reports` 행을 지우면 됩니다.
