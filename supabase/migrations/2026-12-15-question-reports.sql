-- 문제 신고(question_reports) 테이블과 접근 권한.
-- 학생이 문제 풀이 화면에서 신고하면 Cloudflare Worker(service_role)가 문제 원문 스냅샷과 함께 저장하고,
-- 조회·해결 처리·문제 격리(숨김)도 관리자 인증을 거친 Worker API에서만 합니다.
-- 브라우저(anon/authenticated)는 이 테이블을 직접 읽거나 쓸 수 없습니다.
-- 다시 실행해도 안전합니다.

create table if not exists public.question_reports (
  id uuid primary key default gen_random_uuid(),
  -- 문제가 나중에 지워져도 신고 기록은 남깁니다(아래 스냅샷 컬럼에 원문이 있습니다).
  question_id bigint null references public.questions(id) on delete set null,
  student_id uuid null references public.student_profiles(id) on delete set null,
  user_id uuid null references auth.users(id) on delete set null,
  grade smallint null,
  semester smallint null,
  subject text null,
  unit_id bigint null,
  unit_name text null,
  question_type text null,
  question_text text null,
  question_options jsonb null,
  question_answer text null,
  reason text not null default '오류 신고',
  status text not null default 'pending',
  reviewed_at timestamptz null,
  -- 격리 전 원래 generation_run_id. 되돌리기(복구)에 씁니다.
  quarantined_from_run_id uuid null,
  created_at timestamptz not null default now()
);

-- 상태 값은 pending(신고 접수) | resolved(해결 완료) | quarantined(문제 격리·숨김) 세 가지입니다.
alter table public.question_reports drop constraint if exists question_reports_status_check;
alter table public.question_reports
  add constraint question_reports_status_check check (status in ('pending', 'resolved', 'quarantined'));

comment on table public.question_reports is '문제 풀이 중 학생이 보낸 문제 오류 신고. 문제 원문 스냅샷을 함께 보관합니다.';
comment on column public.question_reports.status is 'pending(신고 접수) | resolved(해결 완료) | quarantined(문제 격리·숨김)';
comment on column public.question_reports.reason is '신고 사유(원클릭 신고는 오류 신고)';
comment on column public.question_reports.quarantined_from_run_id is '격리 직전 문제의 generation_run_id (되돌리기용)';

create index if not exists question_reports_created_at_idx on public.question_reports (created_at desc);
create index if not exists question_reports_status_created_at_idx on public.question_reports (status, created_at desc);
create index if not exists question_reports_question_id_idx on public.question_reports (question_id);

alter table public.question_reports enable row level security;

-- 일반 사용자(anon/authenticated)의 직접 접근은 모두 차단하고 Worker(service_role)만 씁니다.
revoke all on table public.question_reports from anon, authenticated;
grant all on table public.question_reports to service_role;

-- RLS 정책을 두지 않으므로 anon/authenticated 는 어떤 행도 볼 수 없습니다.
-- (service_role 은 RLS 를 우회하므로 Worker API 만 접근합니다.)
