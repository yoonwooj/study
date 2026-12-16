-- 🗺️ 지식 땅따먹기(land_grab) 주간 5×5 보드 · 참가자 · 칸 · 깃발 · 풀이 시도 테이블과 접근 권한.
-- 2026-12-16 Supabase SQL Editor에서 실제 적용했습니다. 다시 실행해도 안전합니다.
-- 브라우저(anon/authenticated)는 직접 읽거나 쓸 수 없고, Cloudflare Worker(service_role)만 접근합니다.
-- 모든 API 호출은 Worker(/api/land-grab)에서 로그인 사용자·자녀 소유권을 다시 확인한 뒤 처리합니다.

-- 1) 주간 보드: 자녀 1명 × 주(월요일 시작일) 1개
create table if not exists public.land_grab_boards (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.student_profiles(id) on delete cascade,
  user_id uuid null,
  week_start date not null,
  grade smallint not null,
  -- open(진행 중) | finished(주간 종료 · 25칸 완판)
  status text not null default 'open',
  -- week_end(주간 마감) | board_full(25칸 완판)
  finish_reason text null,
  finished_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint land_grab_boards_student_week_key unique (student_id, week_start),
  constraint land_grab_boards_status_check check (status in ('open', 'finished')),
  constraint land_grab_boards_finish_reason_check check (finish_reason is null or finish_reason in ('week_end', 'board_full'))
);

comment on table public.land_grab_boards is '지식 땅따먹기 주간 보드. 자녀 1명 × 주(월요일)마다 1개, 나 + AI 상대 2명이 5×5 칸을 두고 경쟁합니다.';
comment on column public.land_grab_boards.week_start is '그 주 월요일 날짜(Asia/Seoul). 일요일 자정에 마감합니다.';
comment on column public.land_grab_boards.status is 'open(진행 중) | finished(마감)';
comment on column public.land_grab_boards.finish_reason is 'week_end(일요일 자정 마감) | board_full(25칸 완판)';

create index if not exists land_grab_boards_student_week_idx
  on public.land_grab_boards (student_id, week_start desc);
create index if not exists land_grab_boards_status_idx
  on public.land_grab_boards (status, week_start desc);

-- 2) 참가자: 슬롯 0 = 나, 슬롯 1·2 = 상대(랜덤 별명의 AI 상대)
create table if not exists public.land_grab_participants (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.land_grab_boards(id) on delete cascade,
  slot smallint not null,
  display_name text not null,
  is_ai boolean not null default false,
  student_id uuid null references public.student_profiles(id) on delete set null,
  -- AI 상대의 정답 확률(0~1)과 다음에 땅을 노리는 시각
  accuracy numeric(4, 3) null,
  study_rate numeric(4, 3) null,
  next_move_at timestamptz null,
  created_at timestamptz not null default now(),
  constraint land_grab_participants_slot_key unique (board_id, slot),
  constraint land_grab_participants_slot_check check (slot between 0 and 2)
);

comment on table public.land_grab_participants is '땅따먹기 보드 참가자(나 1명 + AI 상대 2명). 실명 대신 별명만 저장·표시합니다.';

create index if not exists land_grab_participants_board_idx
  on public.land_grab_participants (board_id, slot);
create index if not exists land_grab_participants_next_move_idx
  on public.land_grab_participants (board_id, next_move_at);

-- 3) 5×5 칸: 과목(국어·수학·상식·한자)과 ★ 2배 칸, 점령한 참가자
create table if not exists public.land_grab_tiles (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.land_grab_boards(id) on delete cascade,
  row smallint not null,
  col smallint not null,
  subject text not null,
  is_star boolean not null default false,
  owner_participant_id uuid null references public.land_grab_participants(id) on delete set null,
  owner_slot smallint null,
  claimed_at timestamptz null,
  constraint land_grab_tiles_pos_key unique (board_id, row, col),
  constraint land_grab_tiles_pos_check check (row between 0 and 4 and col between 0 and 4),
  constraint land_grab_tiles_subject_check check (subject in ('kor', 'math', 'sang', 'hanja'))
);

comment on table public.land_grab_tiles is '지식 땅따먹기 5×5 칸. row·col은 0~4이며 owner_slot이 비어 있으면 빈 칸입니다.';
comment on column public.land_grab_tiles.is_star is 'true면 ★ 2배 칸(점령 시 2점 대신 4점).';

create index if not exists land_grab_tiles_board_idx
  on public.land_grab_tiles (board_id, row, col);

-- 4) 깃발: 그 날 학습을 1과목 이상 마치면 하루 1개 지급(자녀 × 날짜 1개)
create table if not exists public.land_grab_flags (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.student_profiles(id) on delete cascade,
  flag_date date not null,
  source text not null default 'daily_study',
  earned_at timestamptz not null default now(),
  used_at timestamptz null,
  used_board_id uuid null references public.land_grab_boards(id) on delete set null,
  constraint land_grab_flags_day_key unique (student_id, flag_date)
);

comment on table public.land_grab_flags is '지식 땅따먹기 깃발. 그 날 학습 세션을 20문제까지 마치면 하루 1개 지급하고, 칸에 도전할 때 1개 씁니다.';
comment on column public.land_grab_flags.flag_date is '깃발을 받은 날(Asia/Seoul). 깃발은 그 주(월~일) 안에 씁니다.';

create index if not exists land_grab_flags_student_idx
  on public.land_grab_flags (student_id, flag_date desc);

-- 5) 풀이 시도: 문제를 낸 시점의 스냅샷과 서버만 아는 정답 위치(answer_index)
create table if not exists public.land_grab_attempts (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.land_grab_boards(id) on delete cascade,
  student_id uuid not null references public.student_profiles(id) on delete cascade,
  participant_id uuid not null references public.land_grab_participants(id) on delete cascade,
  row smallint not null,
  col smallint not null,
  subject text not null,
  is_star boolean not null default false,
  question_source text not null,
  question_id bigint null,
  question_text text not null,
  options jsonb not null,
  answer_index smallint not null,
  explanation text null,
  status text not null default 'pending',
  is_correct boolean null,
  created_at timestamptz not null default now(),
  answered_at timestamptz null,
  expires_at timestamptz not null,
  constraint land_grab_attempts_status_check check (status in ('pending', 'correct', 'wrong', 'expired'))
);

comment on table public.land_grab_attempts is '지식 땅따먹기 칸 도전 문제. 정답 위치(answer_index)는 서버(Worker)만 읽고 브라우저로 내려보내지 않습니다.';

create index if not exists land_grab_attempts_student_idx
  on public.land_grab_attempts (student_id, created_at desc);
create index if not exists land_grab_attempts_board_idx
  on public.land_grab_attempts (board_id, created_at desc);

-- 접근 권한: RLS를 켜고 anon/authenticated 직접 접근을 모두 막습니다. 정책 없음 = service_role만 통과.
alter table public.land_grab_boards enable row level security;
alter table public.land_grab_participants enable row level security;
alter table public.land_grab_tiles enable row level security;
alter table public.land_grab_flags enable row level security;
alter table public.land_grab_attempts enable row level security;

revoke all on table public.land_grab_boards from anon, authenticated;
revoke all on table public.land_grab_participants from anon, authenticated;
revoke all on table public.land_grab_tiles from anon, authenticated;
revoke all on table public.land_grab_flags from anon, authenticated;
revoke all on table public.land_grab_attempts from anon, authenticated;

grant all on table public.land_grab_boards to service_role;
grant all on table public.land_grab_participants to service_role;
grant all on table public.land_grab_tiles to service_role;
grant all on table public.land_grab_flags to service_role;
grant all on table public.land_grab_attempts to service_role;
