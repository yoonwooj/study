-- 공지사항(notices) 테이블과 접근 권한.
-- 작성·수정·삭제는 Cloudflare Worker(service_role)가 관리자 인증을 거친 뒤 처리하고,
-- 학습 앱은 Worker의 GET /api/notices 로 노출된 공지만 받아 봅니다.
-- 브라우저(anon/authenticated)는 is_published = true 인 공지만 직접 읽을 수 있습니다.
-- 다시 실행해도 안전합니다.

create table if not exists public.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  content text not null,
  is_pinned boolean not null default false,
  is_published boolean not null default true,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.notices is '서비스 공지사항. 상단 고정(is_pinned)·노출 여부(is_published)를 관리자 페이지에서 관리합니다.';
comment on column public.notices.is_pinned is 'true면 공지 목록 맨 위에 중요 공지로 고정됩니다.';
comment on column public.notices.is_published is 'false면 학습 앱 공지 목록에 나오지 않습니다(비공개).';

create index if not exists notices_order_idx on public.notices (is_pinned desc, created_at desc);
create index if not exists notices_published_idx on public.notices (is_published, created_at desc);

alter table public.notices enable row level security;

-- 공개된 공지는 누구나 읽을 수 있습니다. 비공개 공지는 service_role(Worker)만 봅니다.
drop policy if exists notices_public_read on public.notices;
create policy notices_public_read on public.notices
  for select to anon, authenticated
  using (is_published = true);

revoke insert, update, delete on public.notices from anon, authenticated;
grant select on public.notices to anon, authenticated;
grant all on table public.notices to service_role;
