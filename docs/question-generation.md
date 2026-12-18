# 문제 생성·삽화·주관식 규칙 (2026-12-14 정비)

이 문서는 `work/study-check`(Step20 학습앱)의 문제 생성 파이프라인을 정리한 것입니다.
규칙 본문은 `worker/question-rules.js` 한 곳에 있고, 매일 생성(Worker 크론)과 대량 생성 스크립트가 같은 모듈을 씁니다.

## 현재 DB 현황 (2026-12-14 실측)

- `textbook_units` 531행 중 검증 완료(`verified`) 504행. 나머지 27행은 테스트 시드.
- 출판사만 다르고 내용이 같은 단원을 **단원명 정규화**(공백·괄호·가운뎃점·앞 번호 제거)로 묶으면 **대표 단원 176개**.
  - 1~3학년 96개(1학년 35, 2학년 37, 3학년 24), 4~6학년 80개(4학년 27, 5학년 26, 6학년 27)
  - 단원번호까지 키에 넣으면 178개가 되는데, 5-2 과학 `열과 우리 생활`·`날씨와 우리 생활`이 출판사마다 번호만 2·3으로 달라 갈라진 것입니다. 내용 기준 176개가 맞습니다.
  - 176개 중 17개(1~2학년 통합)는 세부 주제(`detailed_topics`)가 비어 있어 단원명을 주제로 씁니다.
- `questions` 374개가 38개 단원에만 있고, `unit_daily_targets`는 526행 전부 활성입니다.
- 목표량: 대표 단원 176 × 5세트 × 20문제 = **17,600문제**(1~3학년 9,600 / 4~6학년 8,000).

## 대량 생성 명령

```bash
# 1) 계획만 (OpenAI 호출 없음, 대상·수량·비용 계산 + scripts/out/bulk-plan-<시각>.json)
npm run questions:plan

# 2) 실제 생성 (대표 단원당 5세트 = 100문제)
SUPABASE_SERVICE_ROLE_KEY=... OPENAI_API_KEY=... npm run questions:generate
#   옵션: --grades=1-3 | 4-6 | all   --unit=123   --sets=5   --concurrency=3
#          --model=gpt-5   --force(이미 만든 세트도 다시)   --dry-run(호출 없이 계획만)

# 3) 사진이 필요한 문제만 삽화 생성·Storage 업로드 (기본 300장)
SUPABASE_SERVICE_ROLE_KEY=... OPENAI_API_KEY=... npm run questions:images
#   옵션: --limit=300   --quality=low|medium|high
```

- 모델: 1~3학년 `gpt-4.1-mini`, 4~6학년 `gpt-5`(`modelForGrade`). `--model`로 강제 지정할 수 있습니다.
- 이어달리기: 이미 저장된 `set_no`는 건너뜁니다. 같은 명령을 다시 실행하면 남은 세트부터 이어서 만듭니다.
- 예상 비용(2026-12-14 기준 대략): 텍스트 880세트 약 $13.5(약 1.9만 원), 삽화 300장 `gpt-image-1 low` 약 $3.3. 검증 실패 재시도분은 별도입니다.
- 결과 기록: `scripts/out/bulk-run-<시각>.jsonl`(세트별 저장 수), `scripts/out/image-jobs-<시각>.jsonl`(삽화 작업 목록). `scripts/out/`은 git에 올리지 않습니다.

## 출판사 중복 단원 공유

- 문제는 **대표 단원 한 곳에만** 만듭니다. 대표는 세부 주제가 가장 많은 판본(같으면 문제가 많은 단원, 그다음 id가 작은 단원)입니다.
- 앱은 학생이 고른 단원에서 같은 학년·학기·과목·단원명을 가진 단원을 모두 찾아(`unitGroupMemberIds`) 그 묶음의 문제를 함께 조회합니다. 그래서 비상교육을 고른 학생과 미래엔을 고른 학생이 같은 문제를 받습니다.
- 완료·이어풀기 판정은 "세션에 담긴 문제가 모두 이 단원 묶음 안에 있는가"(`sameUnitGroup`)로 바뀌었습니다.

## 주관식 정답 규칙 (엄격)

사용자 요청: *"답이 문화차이인데 문화적차이 이렇게 쓰면 오답처리 되는 문제 말고 주관식 답이 확실한 것만 출제"*

허용하는 주관식은 다음 세 가지뿐입니다.

1. 고유명사로 고정된 답 — 인물·지명·국가·역사 사건·작품·작가·문화재 (예: `세종대왕`, `한강`, `임진왜란`)
2. 교과서에 한 단어로 제시되는 핵심 개념어 (예: `광합성`, `증산작용`, `분모`)
3. 순수한 숫자·수식 결과 (단위는 문제 문장에 쓰고 answer에는 숫자만)

금지(객관식·OX로 돌립니다): 조사·관형사로 답이 갈리는 복합 구문(`문화 차이`/`문화적 차이`, `~의`, `~과정`, `~현상`), 두 단어 이상 붙인 답, 서술형 문장, 동의어가 여럿인 개념, 감상·의견.

코드 검증(`isClearShortAnswer`)이 막는 것: 띄어쓰기 있는 정답, 10자 초과, 문장 부호, 서술 어미(`~한다`/`~해요`), `~적`·`~적인`·`~과정`·`~현상`·`~때문`·`~경우`로 끝나는 답, 낱말 안에 `적`·`의`가 들어간 복합어(`문화적차이`, `물질의상태`).

허용 복수 정답(`questions.acceptable_answers`)은 **같은 답의 다른 표기**만 담습니다(숫자↔한글 수사, 띄어쓰기만 다른 고유명사). 세션을 만들 때 정답 배열(`a`)에 합쳐 넣습니다.

### 서버 채점 확인 결과 (2026-12-14, 테스트 계정으로 실측)

`submit_student_answer`는 **공백·앞뒤 공백·마침표를 무시**하고, 세션 문제의 `a` 배열에 든 **복수 정답을 모두 인정**합니다.

| 입력 | 결과 |
|---|---|
| `문화적 차이` (정답 배열에 `문화차이`,`문화적차이`) | 정답 |
| ` 문화적차이 ` | 정답 |
| `문화 차이` | 정답 |
| `문화적` | 오답 |

따라서 DB 함수를 고치지 않고 `acceptable_answers`만 배열에 합치면 됩니다. (실측 후 테스트 세션·이력은 모두 삭제했습니다.)

## 시각자료(SVG·삽화)

- 문제 JSON에 `visual` 객체(`kind`: none/svg/image, `svg`, `image_prompt`, `image_alt`)를 함께 받습니다.
- 2026-12-14부터 프롬프트가 시각자료를 적극 요구합니다: **20문제 세트마다 SVG·삽화가 붙은 문제 최소 2개(권장 3~4개, 최대 6개)**. 도형·그래프·표·지도·실험 장치는 `svg`, 실물·동식물·자연·문화재·생활 장면은 `image`(allowImages=true일 때)로 냅니다. 실측 결과 세트당 약 2.0개(10,920문제 중 1,095개)입니다.
- 문제 배열은 JSON 스키마에서 `minItems/maxItems = 20`으로 고정해 19개·21개 응답을 막습니다. 유형 배분은 `validateQuestionSet`이 객관식 7·OX 7·주관식 6을 **정확히** 요구하며, 어긋나면 두 번째 호출에 실제 개수를 알려 주고 다시 받습니다.
- SVG가 늘어난 만큼 `max_output_tokens`는 16000입니다(6000에서는 gpt-5.1 응답이 중간에 잘려 `Unterminated string` 오류가 났습니다). 대량 스크립트와 `worker/index.js` 둘 다 같은 값입니다.
- SVG는 생성 시 함께 만들고 `questions.svg_markup`에 저장합니다. 화면에서는 `<figure class="qvisual">`로 그리며, 서버와 브라우저(`src/lib/visual.js`, `worker/question-rules.js`) 양쪽에서 허용 태그·속성만 남기는 정제를 거칩니다(script·foreignObject·on*·외부 URL 제거).
- 사진이 필요한 문제만 `image_alt`를 남기고, `--images` 단계에서 `gpt-image-1`으로 만들어 Storage 공개 버킷 `question-images`에 올린 뒤 `image_url`로 연결합니다.
  - 업로드 경로: `questions/<문제 id>.png`
  - 공개 URL: `https://bcrpgtvrvlqfadiqryif.supabase.co/storage/v1/object/public/question-images/questions/<id>.png`
  - 버킷은 2026-12-14에 생성(공개 읽기, 1MB 제한, png/jpeg/webp).

## DB 변경 (2026-12-14 적용됨)

`questions` 테이블에 다음 컬럼을 추가했습니다(Table Editor로 적용, REST 재조회 확인).

| 컬럼 | 타입 | 용도 |
|---|---|---|
| `image_url` | text | 삽화 공개 URL |
| `image_alt` | text | 삽화 설명(접근성) |
| `svg_markup` | text | 도형·그래프·표 SVG |
| `acceptable_answers` | jsonb | 허용 복수 정답 배열 |
| `set_no` | int4 | 단원 안 세트 번호(1~5) |

`unit_groups` 같은 묶음 테이블은 만들지 않았습니다. 단원 묶음은 `grade/semester/subject + 정규화 단원명`으로 코드에서 계산합니다(워커는 해당 학기·과목 단원 20~30행만 읽음).

## 생성 실행 기록(`generation_runs`)

- `generation_runs.generation_date`는 **유니크**입니다. 그래서 대량 생성은 고정 날짜 `2026-01-01`, `source_type='bulk'` 행 하나를 만들어 모든 문제를 여기에 묶습니다.
- 이유: 앱이 쓰는 `get_latest_student_quiz_questions_by_topic_v2` RPC는 **완료(`completed`) 상태 실행에 속한 문제만** 내려 줍니다(실측). `generation_run_id`가 NULL이거나 실패(`failed`) 실행에 속한 문제는 앱에 나오지 않습니다.
- `--plan`은 이 행을 만들지 않습니다(첫 `--generate` 때 자동 생성).

## 어드민 「문제 검수」 탭

관리자 페이지(`/admin`) 아래쪽의 `📚 문제 검수` 탭은 **학년 → 학기 → 과목 → 단원 → 장** 순으로 좁혀서 그 범위에 실제로 출제되는 **활성 문제 전부**를 한 화면에 보여 줍니다(최대 400문제, 그 이상이면 앞 400개만 표시).

- 활성 문제 = 완료(`completed`)된 생성 실행에 속한 문제(앱과 같은 기준). 신고로 격리된 실행·`TEST-SEED`/`테스트용(임시)` 단원은 빠지고, `장 전체`를 고르면 그 단원의 활성 문제 총 개수가 나옵니다.
- 장(소주제)은 `textbook_units.detailed_topics`의 `topic_title`을 교과서 순서대로 보여 주고, 옆에 그 장의 활성 문제 수를 붙입니다. 장이 비어 있는 옛 문제는 `장 미지정`으로 따로 모읍니다.
- 카드에는 문제 ID(`#id`), 유형, 난이도, 장(`topic_name`), 세트 번호, 발문, 시각자료(`image_url` 또는 `svg_markup`, 앱과 같은 비율), 보기(정답 표시), 정답(강조), 허용 복수 정답, 해설이 모두 나옵니다.
- 카드마다 `🚨 신고` 버튼: 인라인 사유 입력칸에서 바로 접수할 수 있고(비우면 `어드민 검수 중 신고`), 접수한 신고는 학생 신고와 같은 `question_reports`에 들어가 `🚨 문제 신고` 탭에서 그대로 보입니다. 이미 미처리 신고가 있는 문제는 카드에 `신고 접수됨` 배지가 붙습니다.
- API: `GET /api/admin/question-inspect?grade=&semester=&subject=` (단원별 장·활성 문제 수) / `GET /api/admin/question-inspect?grade=&semester=&subject=&unitId=&topic=` (`topic` 비면 장 전체, `__none`이면 장 미지정). 신고는 `POST /api/admin/question-reports`.
- 관리자 인증은 다른 어드민 API와 동일하게 `requireAdmin`을 거칩니다.

### 학생 출제 제외 · 어드민 전용 보관(`ADMIN_ONLY:` 실행)

특정 주제의 문제를 **학생 출제에서만 빼고** 어드민 검수에는 그대로 남겨 둘 때 씁니다(2026-12-18 「안녕」 관련 79문제가 첫 적용 → 같은 날 삽화 있는 문항·다른 단원 예문 문항 40건을 복원하고 **39건(2457 포함)만 보관** 중).

- `generation_runs`에 `status='failed'`, `error_message`가 `ADMIN_ONLY:`로 시작하는 행을 하나 만들고, 그 문제들의 `generation_run_id`를 이 행으로 옮깁니다.
- 학생 출제 RPC(`get_latest_student_quiz_questions_by_topic_v2`)는 완료(`completed`) 실행의 문제만 내려 주므로 옮긴 문제는 즉시 출제에서 빠집니다. **앱 코드 수정 없이** 학생 화면에서 사라집니다.
- 어드민 `📚 문제 검수`는 완료 실행 목록에 `ADMIN_ONLY:` 실행을 더해 그 문제도 계속 보여 주고, 카드에 `🙈 학생 출제 제외` 배지를 달며 요약에 `학생 출제 제외 N문제`를 함께 적습니다. 단원·장별 개수는 학생 출제 기준(활성) 그대로라서 `출제 가능 활성 문제` 수는 줄지 않습니다.
- 문제 행에는 `edited_at`·`edit_note`를 남깁니다. 검수 메모가 없던 문제는 `학생 출제 제외(안녕 관련) · 어드민 전용 보관 · 원래 실행 xxxxxxxx`, 이미 수정 메모가 있던 문제는 그 메모를 살리고 뒤에 ` · 학생 출제 제외`만 덧붙입니다.
- `edit_count`는 `edited_at`이 바뀔 때 DB 트리거가 1 올립니다. 같은 PATCH에 기존 `edit_count`를 함께 넣어도 트리거가 이겨서 +1 되므로(2026-12-18 확인), 숨김·복원 직후 `edit_count`만 따로 한 번 더 PATCH해 되돌립니다(숨김/복원은 '수정'이 아니므로 수정 횟수 배지가 늘지 않게).
- 되돌리기: 백업 JSON(`work/q-hide-annyeong-2026-12-18/backup-2026-12-18.json`)의 `generation_run_id` 원래 값으로 각 문제를 되돌리면 다시 출제됩니다.
- 신고로 인한 격리(`QUESTION_REPORT_QUARANTINE_RUN`, `bf513d04…`)와는 다릅니다. 격리는 어드민 검수에서도 빠지고, `ADMIN_ONLY:`는 어드민에 남습니다.

기존 `✏️ 문제 풀기` 탭(구 「문제 검수」)은 학년·학기·과목·단원을 고르면 그 단원(출판사만 다른 같은 단원 전체)의 문제를 20개씩 보여 줍니다.

- 문제 유형 배지(5지선다/OX/주관식), 질문, 삽화(`image_url`), SVG(`svg_markup`), 보기, 정답, 허용 복수 정답, 해설을 모두 보여 줍니다.
- 상단 `[N문제 직접 풀어보기]` 버튼을 누르면 같은 화면에서 문제를 한 문제씩 풀어 보고 바로 채점(맞힘 수·틀린 문제 목록)할 수 있습니다.
- API: `GET /api/admin/questions?grade=&semester=&subject=` (단원 목록, 출판사 묶음·문제 수) / `GET /api/admin/questions?grade=&semester=&subject=&unitId=&set=&limit=20` (문제 목록)
- 관리자 인증은 다른 어드민 API와 동일하게 `requireAdmin`을 거칩니다. 테스트 시드(`TEST-SEED`, `테스트용(임시)`)만 목록에서 제외합니다.
- 이 탭은 생성 실행과 상관없이 단원의 모든 문제를 보여 주므로, `ADMIN_ONLY:` 실행으로 학생 출제에서 뺀 문제도 카드에 `🙈 학생 출제 제외` 배지가 붙습니다.

## 아직 남은 것

- `OPENAI_API_KEY`가 없어 실제 생성은 한 문제도 만들지 않았습니다. 키를 넣고 `npm run questions:plan` → `questions:generate` → `questions:images` 순서로 실행하면 됩니다.
- 매일 새벽 크론(`generateDaily`)은 여전히 학년별 1단원 20문제만 만듭니다. 대량 생성과 같은 규칙 모듈을 쓰지만, SVG만 만들고 삽화(이미지)는 만들지 않습니다(비용 보호).
- 오답노트에는 문제 본문·보기·정답만 저장하고 SVG/삽화는 저장하지 않습니다(localStorage 용량 보호). 복습 화면에서는 시각자료 없이 나옵니다.

## 지문 밑줄 표시

지문 속 어구를 가리키는 문제는 본문에 `<u>...</u>`를 넣습니다(예: `‘…장면이 특히 <u>인상적이었다</u>.’`).
발문이 "밑줄 친"이라고 하는데 태그가 없으면 저장 게이트가 막습니다(`UNDERLINE_MARKUP_MISSING`). 자세한 규칙은 [question-gate.md](question-gate.md) 6절.
