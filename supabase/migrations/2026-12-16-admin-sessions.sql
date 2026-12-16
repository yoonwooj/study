-- 2026-12-16: 어드민 페이지 동시 접속 세션 제한(임시 최대 2개 세션)
-- 윤우님 요청: "어드민 페이지 내가 말할때까지만 두명이 동시 접속 할 수 있게"
--
-- Supabase Auth 로그인 1개(access token의 session_id claim)를 1개 세션으로 셉니다.
-- worker/index.js 의 requireAdmin 이 admin_sessions 에서 revoked_at is null 인 행만 허용하고,
-- 새 로그인이 등록될 때 최근 2개만 남기고 오래된 세션은 revoked_at 을 채운 뒤
-- admin_revoke_session 으로 auth.sessions 행을 지워 access/refresh token 을 모두 무효화합니다.
create table if not exists public.admin_sessions (
  session_id uuid primary key,
  user_id uuid not null,
  email text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists admin_sessions_active_idx
  on public.admin_sessions (created_at desc)
  where revoked_at is null;

comment on table public.admin_sessions is '어드민 페이지 동시 접속 세션(임시 최대 2개). worker가 service_role로만 읽고 씁니다.';

alter table public.admin_sessions enable row level security;
revoke all on public.admin_sessions from public, anon, authenticated;
grant all on public.admin_sessions to service_role;

-- auth 스키마는 PostgREST에 노출되지 않으므로, 세션 폐기(로그아웃)용 SECURITY DEFINER RPC를 둡니다.
-- service_role(Worker)만 실행할 수 있습니다.
create or replace function public.admin_revoke_session(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from auth.sessions where id = p_session_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_revoke_session(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_session(uuid) to service_role;
