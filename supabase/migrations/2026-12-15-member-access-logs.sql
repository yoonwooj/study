-- 2026-12-15 회원 접속 현황: 현재 접속 중인 회원 / 회원별 이번 달 접속 기록
--
-- 적용: Supabase SQL Editor에서 이 파일 전체를 실행합니다(재실행 안전).
-- 쓰는 곳: Worker(/api/presence, /api/admin/access)만 service_role로 접근합니다.
--   - 로그인한 앱이 1분에 한 번 접속 알림을 보내면 touch_member_access()가 오늘(KST) 행을 만들고 갱신합니다.
--   - 60초 안에 다시 온 알림은 무시하고(조건부 UPDATE), 30분 이상 비었다가 돌아오면 방문 횟수를 +1 합니다.

begin;

create table if not exists public.member_access_logs (
  user_id uuid not null references auth.users(id) on delete cascade,
  access_date date not null,                       -- KST 기준 날짜
  first_seen_at timestamptz not null default now(), -- 그날 처음 접속한 시각
  last_seen_at timestamptz not null default now(),  -- 마지막 접속 알림 시각
  visit_count integer not null default 1,           -- 그날 방문 횟수(30분 이상 끊기면 새 방문)
  heartbeat_count integer not null default 1,       -- 접속 알림을 받은 횟수(60초 간격)
  updated_at timestamptz not null default now(),
  constraint member_access_logs_pkey primary key (user_id, access_date)
);

create index if not exists member_access_logs_day_seen_idx
  on public.member_access_logs (access_date desc, last_seen_at desc);
create index if not exists member_access_logs_seen_idx
  on public.member_access_logs (last_seen_at desc);

comment on table public.member_access_logs is '회원별 KST 날짜 접속 기록. 앱의 접속 알림(touch_member_access)으로만 쌓입니다.';

-- RLS를 켜고 정책을 두지 않습니다. anon/authenticated는 직접 읽고 쓸 수 없고,
-- service_role(Worker)만 RLS를 우회해 접근합니다.
alter table public.member_access_logs enable row level security;
revoke all on public.member_access_logs from anon, authenticated;

create or replace function public.touch_member_access(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_now timestamptz := now();
begin
  if p_user_id is null then
    return;
  end if;

  insert into public.member_access_logs as l
    (user_id, access_date, first_seen_at, last_seen_at, visit_count, heartbeat_count, updated_at)
  values
    (p_user_id, v_today, v_now, v_now, 1, 1, v_now)
  on conflict (user_id, access_date) do update
    set heartbeat_count = l.heartbeat_count + 1,
        visit_count = l.visit_count + case when l.last_seen_at < v_now - interval '30 minutes' then 1 else 0 end,
        last_seen_at = v_now,
        updated_at = v_now
    where l.updated_at < v_now - interval '60 seconds';
end;
$$;

revoke all on function public.touch_member_access(uuid) from public, anon, authenticated;
grant execute on function public.touch_member_access(uuid) to service_role;

-- 첫 적용 때 지난 접속 흔적을 한 줄씩 채워 둡니다(마지막 로그인 시각 = 그날 접속한 날).
insert into public.member_access_logs
  (user_id, access_date, first_seen_at, last_seen_at, visit_count, heartbeat_count, updated_at)
select u.id,
       (coalesce(u.last_sign_in_at, u.created_at) at time zone 'Asia/Seoul')::date,
       coalesce(u.last_sign_in_at, u.created_at),
       coalesce(u.last_sign_in_at, u.created_at),
       1, 1, now()
from auth.users u
where coalesce(u.last_sign_in_at, u.created_at) is not null
on conflict (user_id, access_date) do nothing;

commit;
