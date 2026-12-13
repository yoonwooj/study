# Step20 실서버(운영) 분리 준비 가이드

작성: 2026-12-13 · 대상: 윤우님

지금은 **개발과 운영이 한 몸**이다.

- 학습 앱: `https://study.yoonwooj.workers.dev` (Cloudflare Worker `study`)
- DB: Supabase `bcrpgtvrvlqfadiqryif` (프로젝트 이름 `main`, Free 플랜)
- GitHub: `yoonwooj/study` 의 `main` 브랜치에 푸시하면 Cloudflare가 자동 배포

이 문서는 **실서버를 따로 세울 때 그대로 따라 하면 되는 순서**를 적은 것이다.
윤우님이 "옮기지 말고 만들어만 둬"라고 했으므로, 지금 있는 서비스는 손대지 않았다.
아래 4단계를 실제로 실행하는 날에만 새 환경이 생긴다.

---

## 0. 미리 만들어 둔 것 (2026-12-13)

| 준비물 | 위치 | 설명 |
| --- | --- | --- |
| 실서버 릴리즈 브랜치 | GitHub `release/prod` | `main` 에서 갈라 둔 빈 릴리즈 브랜치. 여기서 배포하면 운영용 |
| 실서버 Worker 설정 | `wrangler.prod.jsonc` | Worker 이름 `study-prod`, 실서버 Supabase URL 자리 |
| 실서버 환경변수 템플릿 | `.env.production.example` | 빌드할 때 넣을 공개 값 |
| 이 문서 | `docs/production-setup-guide.md` | 전환 순서·체크리스트·복원 방법 |
| 매일 자동 백업 | `.github/workflows/daily-backup.yml` | 매일 03:30 KST, GitHub Actions Artifacts 에 90일 보관 |

`main` 의 배포 설정(`wrangler.jsonc`)은 그대로이므로, 이 파일들을 추가해도 지금 서비스에는 아무 영향이 없다.

---

## 1. 새 Supabase 프로젝트 만들기 (약 10분)

1. https://supabase.com/dashboard → **New project**
2. 이름: `step20-prod`
3. 리전: **Northeast Asia (Seoul) / ap-northeast-2** — 국내 사용자 응답 속도가 가장 좋다
4. DB 비밀번호: 길게 만들고 **vault(피클 보안 보관함)에 저장**해 둔다. 나중에 `pg_dump` 로 스키마를 옮길 때 필요하다
5. 플랜: Free (조직당 활성 프로젝트 2개까지 무료)

> Free 플랜은 **7일 동안 아무 요청이 없으면 프로젝트가 일시정지**된다. 실서버로 쓰는 동안에는 실제 방문이 계속 있어 문제가 없지만, 오픈 전 오래 비워 두면 대시보드에서 다시 켜야 한다.

만든 뒤 **Project Settings → API Keys** 에서 두 값을 확인한다.

- Publishable key (`sb_publishable_…`) → 브라우저용
- Secret key (`sb_secret_…`) → 서버(Worker·백업)용, 절대 공개 금지

---

## 2. 스키마 옮기기 (가장 중요한 단계)

**주의:** 저장소의 `supabase/migrations/` 에는 최근 5개 변경만 파일로 남아 있다.
나머지 테이블·RLS 정책·함수는 Supabase 대시보드 SQL Editor에서 직접 만들어 왔기 때문에,
저 파일들만으로는 새 프로젝트에 같은 DB를 만들 수 없다.
그래서 **지금 DB의 스키마를 통째로 떠서** 새 프로젝트에 넣는다.

### 2-1. 지금 DB의 스키마 덤프

Supabase 대시보드 `bcrpgtvrvlqfadiqryif` → **Project Settings → Database → Connection string → Session pooler** 에서
`postgresql://postgres.bcrpgtvrvlqfadiqryif:…@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres`
주소를 복사한다(비밀번호는 프로젝트를 처음 만들 때 정한 DB 비밀번호).

PC에 PostgreSQL 클라이언트(`pg_dump`)가 있으면:

```bash
pg_dump --schema-only --no-owner --no-privileges \
  --schema=public --schema=private \
  -d "$OLD_DB_URL" -f step20-schema.sql
```

`pg_dump` 가 없으면 Supabase CLI 를 쓴다(Docker 필요):

```bash
npx supabase db dump --db-url "$OLD_DB_URL" --schema public,private -f step20-schema.sql
```

### 2-2. 새 프로젝트에 넣기

1. 새 프로젝트(`step20-prod`) → **SQL Editor**
2. `step20-schema.sql` 내용을 붙여 넣고 실행
3. 이어서 `supabase/admin-setup.sql` 의 관리자 등록 한 줄은 **새 프로젝트의 관리자 계정 ID** 로 다시 실행
4. 확인: **Table Editor** 에서 아래 표들이 모두 보여야 한다

`guardian_accounts`, `member_profiles`, `student_profiles`, `subscriptions`,
`student_quiz_sessions`, `student_question_history`, `student_wrong_notes`, `student_learning_ranges`,
`textbook_units`, `textbook_catalog_records`, `unit_daily_targets`, `questions`, `daily_wisdom`, `hanja_dictionary`,
`generation_runs`, `inquiries`, `notices`, `admin_users`, `admin_deleted_members`, …

5. 함수(RPC)도 함께 와야 한다: `get_student_quiz_context`, `submit_student_answer`,
   `get_latest_student_quiz_questions_by_topic_v2`, `check_guardian_trial`,
   `record_guardian_trial_application`, `withdraw_account_data`

### 2-3. 데이터는 따로

- **교과서·문제 콘텐츠**(`textbook_units`, `textbook_catalog_records`, `questions`, `daily_wisdom`, `hanja_dictionary`)는
  아래 "5. 백업 복원" 방식으로 옮기면 된다. 회원 정보가 아니므로 그대로 복사해도 된다.
- **회원·학습 기록**은 개발 데이터(테스트 계정, 테스트 자녀)가 섞여 있으므로 그대로 옮기지 말고,
  실제 회원만 골라 옮기는 것을 권한다. 운영을 새로 시작한다면 비워 두고 시작해도 된다.
- Storage 버킷과 Edge Functions(`admin-members`, `student-daily-quiz`, `student-session`)는 스키마 덤프에 포함되지 않는다.
  지금은 Worker가 주 경로라 급하지 않지만, 쓰고 있다면 새 프로젝트에서 따로 배포해야 한다.

### 2-4. Auth 설정

새 프로젝트 → **Authentication → URL Configuration**

- Site URL: `https://study.step20.co.kr` (도메인 전까지는 Worker 주소)
- Redirect URLs: `https://study.step20.co.kr/**`, `https://study-prod.<계정>.workers.dev/**`
- **Authentication → Providers → Email**: 이메일+비밀번호 로그인 사용(지금과 동일)
- 이메일 확인 메일은 기본 메일러로 시간당 2통 제한이 있으므로, 실제 회원을 받기 전에
  도메인 등록 후 Resend/SMTP 연결을 권장한다(`handoffs/✉️-supabase-step20-이메일-템플릿-한국어화/` 참고)

---

## 3. Cloudflare Worker `study-prod` 배포

### 3-1. 비밀값 넣기

```bash
cd work/study-check
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY -c wrangler.prod.jsonc
npx wrangler secret put SUPABASE_ANON_KEY          -c wrangler.prod.jsonc
npx wrangler secret put OPENAI_API_KEY             -c wrangler.prod.jsonc
# 필요하면: ADMIN_TEST_TOKEN
```

먼저 `wrangler.prod.jsonc` 의 `SUPABASE_URL` 을 새 프로젝트 주소로 바꾼다.
(바꾸지 않으면 자리표시자 주소로 배포되어 바로 실패한다 — 개발 DB로 조용히 흘러가지 않게 일부러 이렇게 두었다.)

### 3-2. 배포

- 손으로: `npm run build && npx wrangler deploy -c wrangler.prod.jsonc`
- 자동(권장): Cloudflare 대시보드 → Workers & Pages → **Create → Worker `study-prod`** →
  **Settings → Build** 에서
  - Branch: `release/prod`
  - Build command: `npm run build`
  - Deploy command: `npx wrangler deploy -c wrangler.prod.jsonc`
  이렇게 하면 `release/prod` 에 푸시할 때만 실서버가 갱신되고, `main` 푸시는 지금처럼 `study` 로 간다.

### 3-3. 확인

- Worker `study-prod` → **Settings → Trigger Events** 에 Cron `0 19 * * *` (KST 04:00) 있는지
- 배포 주소에서 회원가입 → 로그인 → 문제 풀이 1회 → Supabase `student_quiz_sessions` 에 행이 쌓이는지
- `generation_runs` 에 다음 새벽 실행 결과가 남는지

---

## 4. 도메인 연결 (선택이지만 오픈 전 권장)

1. 도메인 구매: 2026-12-12 확인 기준 `step20.co.kr`·`step20.kr` 은 미등록, `step20.com` 은 이미 등록됨
2. Cloudflare 에 도메인 추가 → 네임서버 변경
3. Worker `study-prod` → **Settings → Domains & Routes → Add custom domain** → `study.step20.co.kr`
4. `wrangler.prod.jsonc` 의 `routes` 주석을 풀고 다시 배포하면 설정 파일에도 남는다
5. Supabase Auth 의 Site URL / Redirect URLs 를 새 도메인으로 갱신
6. (나중에 카카오 로그인을 켤 때) 카카오 디벨로퍼스의 플랫폼·Redirect URI 도 새 도메인으로 갱신

---

## 5. 자동 백업 (이미 매일 돌아감)

`main` 에 올린 `.github/workflows/daily-backup.yml` 이 **매일 03:30 KST** 에 자동 실행된다.

- 하는 일: Supabase REST 에서 23개 테이블 + Auth 계정 목록을 JSON 으로 받아 → gzip → **AES-256-GCM 암호화** → Artifacts 보관
- 보관: Actions → 실행 기록 → `supabase-backup-YYYY-MM-DD` (90일)
- 요약: 실행 화면 맨 아래 Job Summary 에 테이블별 행 수가 표로 남는다
- 수동 실행: Actions → 매일 새벽 Supabase 백업 → **Run workflow** (특정 테이블만 골라 실행 가능)

2026-12-13 21:42 첫 수동 실행 결과: 23개 테이블·1,811행·Auth 10명이 254KB 암호화 파일로 백업되었고,
그 파일을 같은 키로 풀어 내용까지 확인했다. 이후로는 매일 자동으로 한 번씩 돈다.

> 이 저장소는 공개 저장소다. 그래서 백업 파일은 **항상 암호화해서** 올린다(스크립트가 기본으로 암호화하고,
> 암호구절이 없으면 아예 실행되지 않는다). 로그와 요약에는 행 수·테이블 이름만 남고 실제 데이터는 남지 않는다.

필요한 GitHub Secrets (Settings → Secrets and variables → Actions):

| 이름 | 값 |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Secret key (`sb_secret_…`) |
| `BACKUP_ENCRYPTION_KEY` | 백업 암호구절(8자 이상). vault 에도 같은 값이 저장되어 있다 |
| `SUPABASE_URL` | (선택) 비워 두면 지금 프로젝트를 백업 |

> **키 교체 알림(2027년 초 이전에 할 일)**
> Supabase가 예전 JWT 기반 키(anon·service_role)를 **2027년 초에 없앤다**고 공지했다.
> 지금 저장소 Secret 에는 예전 service_role JWT 가 들어 있어 당장은 잘 돌지만,
> 그 전에 **새 Secret key**(`sb_secret_…`)로 바꿔야 백업이 멈추지 않는다.
> Supabase → Project Settings → API Keys → Secret keys 에서 전용 키(예: `github_backup`)를 만들고,
> GitHub → Settings → Secrets and variables → Actions → `SUPABASE_SERVICE_ROLE_KEY` → **Update** 에 붙여넣는다.
> (GitHub 이 본인 확인 메일을 보내면 윤우님이 한 번 확인해 주면 된다.)

**복호화 방법**

```bash
BACKUP_ENCRYPTION_KEY='…' node scripts/decrypt-backup.mjs supabase-backup-2026-12-13.json.gz.enc
# → supabase-backup-2026-12-13.json 생성
```

JSON 구조는 이렇다.

```json
{
  "backup_date": "2026-12-13",
  "source": { "supabase_host": "…", "project_ref": "…" },
  "groups": [
    { "key": "members", "label": "회원·계정",
      "tables": [ { "name": "member_profiles", "row_count": 10, "rows": [ … ] } ] }
  ],
  "auth_users": { "row_count": 10, "rows": [ … ] },
  "failures": []
}
```

**복원(급할 때)**

1. 위 명령으로 JSON 을 푼다
2. 새 프로젝트 SQL Editor 에서 **부모 테이블부터** 넣는다
   `auth.users` → `guardian_accounts` → `member_profiles` → `student_profiles` → `subscriptions` → 학습 기록 순서
3. 한 테이블 예시 (JSON 배열을 그대로 붙여 넣기):

```sql
insert into member_profiles
select * from jsonb_populate_recordset(null::member_profiles, '[
  {"user_id":"…","display_name":"…"}
]'::jsonb)
on conflict (user_id) do nothing;
```

4. `auth_users` 는 **계정 목록 확인용**이다. 비밀번호는 백업에 없으므로 그대로 로그인되지 않는다.
   새 프로젝트에서 같은 이메일로 계정을 만들고 "비밀번호 재설정" 메일로 다시 열게 하는 편이 안전하다.

**백업에 빠지는 것** (알고 있어야 함)

- `student_sessions`: 기기 세션 토큰 — 복원 대상이 아니어서 일부러 뺐다
- `private` 스키마(`guardian_login_ids`, `guardian_trial_history`): Data API 에 노출되어 있지 않아 빠진다.
  필요하면 대시보드 SQL Editor 에서 한 번 내려받아 둔다:

```sql
select json_agg(t) from private.guardian_login_ids t;
select json_agg(t) from private.guardian_trial_history t;
```

- Storage 파일, Edge Functions 코드, Auth 설정값(메일 템플릿 등)은 백업 대상이 아니다.

### 운영 전환 후 백업은 어디를 보나

스케줄 워크플로는 **저장소 기본 브랜치(`main`)에 있는 것**이 돈다. 그래서 전환하는 날:

1. GitHub Secrets 의 `SUPABASE_URL` 을 실서버 프로젝트 URL 로 바꾼다
2. `SUPABASE_SERVICE_ROLE_KEY` 를 실서버 프로젝트의 Secret key 로 바꾼다
3. `BACKUP_ENCRYPTION_KEY` 는 그대로 둔다(예전 백업도 계속 열 수 있어야 하므로)

전환 전까지는 지금 DB가 매일 백업되고, 전환 후에는 실서버 DB가 매일 백업된다.
개발 DB도 계속 백업하고 싶다면 `SUPABASE_URL` 을 바꾸지 말고 워크플로를 하나 더 복제해
`DEV_SUPABASE_SERVICE_ROLE_KEY` 같은 별도 Secret 을 쓰는 방법이 있다.

---

## 6. 전환 당일 체크리스트

**전환 전**

- [ ] 새 Supabase 프로젝트에 테이블·함수·RLS 가 모두 있는지 Table Editor 로 확인
- [ ] `wrangler.prod.jsonc` 의 `SUPABASE_URL` 을 실제 주소로 교체
- [ ] Worker `study-prod` Secret 3종(서비스키·anon·OpenAI) 등록
- [ ] Supabase Auth Site URL / Redirect URL 을 실서버 주소로
- [ ] 시험 계정으로 회원가입 → 로그인 → 문제 풀이 → 오답노트 → 공지 → 1:1 문의까지 한 바퀴
- [ ] 새벽 문제 생성이 `generation_runs` 에 성공으로 남는지 (하루 지나 확인)

**전환**

- [ ] `release/prod` 브랜치를 최신 `main` 과 맞춘다(`git merge main`)
- [ ] Worker `study-prod` 배포 → 도메인 연결
- [ ] 기존 `study` Worker 는 그대로 둔다(문제가 생기면 즉시 되돌릴 수 있게)

**전환 후**

- [ ] GitHub Secrets 의 `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY` 를 실서버 값으로 교체
- [ ] 백업 워크플로를 수동 실행해 실서버가 백업되는지 확인
- [ ] 며칠 뒤 예전 `study` Worker 를 쉬게 할지 결정(바로 지우지 말 것)

**되돌리기(롤백)**

- 도메인: Cloudflare Domains 에서 custom domain 을 `study` Worker 로 되돌린다
- 앱: `release/prod` 를 이전 커밋으로 되돌려 배포하거나, `study` Worker 주소를 다시 안내
- DB: 실서버에서 잘못된 일이 생기면 백업 JSON 으로 복원(위 5장). 스키마는 그대로 두고 데이터만 되돌린다

---

## 7. 이번에 일부러 하지 않은 것

- 실서버 프로젝트·Worker·도메인을 실제로 만들지 않았다 (윤우님 지시: "옮기지 말고 만들어만 둬")
- `main` 의 배포 설정·Supabase·Cloudflare 를 건드리지 않았다
- 결제(PG) 연동은 여전히 보류 상태다
