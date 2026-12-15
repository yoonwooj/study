# Cloudflare Worker 설정

문제 생성과 학생용 문제 제공은 Cloudflare Worker에서 처리합니다. Supabase는 회원 인증, 구독 확인, 문제/학습 세션 저장에 사용합니다.

## Cloudflare 배포 설정

저장소 루트의 `wrangler.jsonc`가 Worker 엔트리포인트와 정적 파일, 매일 실행할 Cron Trigger를 정의합니다.

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Worker entrypoint: `worker/index.js`
- Cron: `0 19 * * *` (UTC, 한국 시간 매일 오전 4시) — **2026-12-16부터 꺼 둠** (아래 "매일 문제 생성" 참고)

Cloudflare Workers & Pages에서 Worker `study`를 열고 **Settings → Variables and Secrets**에 다음 값을 Secret으로 등록하세요.

| 이름 | 값 |
|---|---|
| `SUPABASE_URL` | Supabase 프로젝트 URL |
| `SUPABASE_ANON_KEY` | Supabase Publishable/anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role/secret key |
| `OPENAI_API_KEY` | OpenAI API 키 |

선택 변수 `OPENAI_MODEL`은 기본값이 `gpt-4o-mini`입니다. 필요한 경우 일반 변수로 등록할 수 있습니다.

**주의:** 서비스 역할 키와 OpenAI 키를 GitHub 코드, `.env`의 `VITE_*` 변수, 브라우저에 절대 넣지 마세요. Cloudflare Worker Secret에만 저장합니다.

## 로컬 개발

1. 터미널 1에서 `npx wrangler dev --port 8787` 실행
2. 터미널 2에서 `npm run dev` 실행
3. Vite의 `/api/*` 프록시가 로컬 Worker로 요청을 전달합니다.

로컬 Worker에도 위 환경변수가 필요합니다. `.dev.vars` 파일을 로컬에 만들되 Git에 올리지 마세요.

## 매일 문제 생성

> **2026-12-16 현재 Cron Trigger는 꺼 두었습니다.** OpenAI 크레딧 소진(429 `credit_balance_exhausted`)으로 12-11~12-16 6일 연속 0/20 실패해서 `wrangler.jsonc`의 `triggers` 블록을 주석 처리했습니다. OpenAI 크레딧을 충전한 뒤 그 주석을 풀고 `main`에 커밋·푸시하면 Workers Builds가 배포하며 Cron이 다시 켜집니다. `/api/generation-status` 조회, `/api/admin/test-generate-one` 수동 생성 같은 API는 그대로 동작합니다.

Cloudflare Cron Trigger가 한국 시간 오전 4시에 실행됩니다. 활성화된 `unit_daily_targets`의 실제 단원을 기준으로 단원당 20문제를 OpenAI로 생성하고 Supabase `questions`에 저장합니다. 학생에게는 정답/해설을 제외한 문제만 전달하며, 제출 후 서버가 채점 결과와 해설을 돌려줍니다.

OpenAI API 사용량 잔액이 없으면 생성이 실패합니다. ChatGPT 구독과 OpenAI API 결제는 별도입니다.

## 현재 교과 단원 범위

현재 실제 단원 데이터와 활성 배포 대상으로 확인된 범위는 다음과 같습니다.

- 1학년: 1·2학기 통합
- 2학년: 1·2학기 통합
- 3학년: 1학기 사회

3학년 2학기 사회·과학은 예측/테스트 데이터이고, 4~6학년은 테스트용 단원 외에 검증된 배포 단원이 아직 없습니다. 해당 학년의 교과서 단원과 활성 배포 대상을 등록한 뒤 생성할 수 있습니다. 테스트용 단원은 Worker에서 제외합니다.

### 주관식 단답형 출제 규칙

주관식 6문제는 자동 채점이 흔들리지 않도록 교과서 핵심 단어 1개(1~6자) 또는 순수 숫자 하나만 정답이 되게 생성합니다. 단위가 있는 값은 단위를 문제 문장에 적고 `answer`에는 숫자만 넣으며, 띄어쓰기·동의어로 답이 갈릴 수 있는 문제는 빈칸 글자 수 힌트로 정답을 하나로 좁힙니다.

생성 결과는 `worker/index.js`의 `isClearShortAnswer`로 다시 검증합니다. 공백을 뺀 정답이 12자를 넘거나 마침표·서술 어미(`~다`, `~요`)로 끝나는 문장형 정답은 버리고, 그래서 20문제 배분(5지선다 7·OX 7·주관식 6)이 깨지면 보정 문구를 붙여 한 번만 다시 생성합니다. 이 검증은 새로 만든 문제에만 적용하고, 이미 DB에 쌓인 문제의 조회 필터(`isValidQuestion`)는 건드리지 않습니다.
