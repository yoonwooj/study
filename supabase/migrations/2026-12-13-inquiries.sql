-- 1:1 문의(inquiries) 테이블과 접근 권한.
-- 문의 작성은 Cloudflare Worker(service_role)가 대신 저장하고, 조회·상태 변경도
-- 관리자 인증을 거친 Worker API에서만 합니다. 브라우저는 이 테이블을 직접 읽지 않습니다.
-- 다시 실행해도 안전합니다.

create table if not exists public.inquiries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid null references auth.users(id) on delete set null,
  name text not null,
  email text not null,
  title text not null,
  content text not null,
  agreed_privacy boolean not null default true,
  status text not null default 'pending' check (status in ('pending', 'answered')),
  admin_note text null,
  answered_at timestamptz null,
  created_at timestamptz not null default now()
);

comment on table public.inquiries is '1:1 문의 접수 내역. 보유 기간: 문의 처리 완료 후 3년(전자상거래법).';
comment on column public.inquiries.status is 'pending(답변 대기) | answered(답변 완료)';
comment on column public.inquiries.admin_note is '관리자 메모 및 답변 내용';

create index if not exists inquiries_created_at_idx on public.inquiries (created_at desc);
create index if not exists inquiries_status_created_at_idx on public.inquiries (status, created_at desc);
create index if not exists inquiries_user_id_idx on public.inquiries (user_id);

alter table public.inquiries enable row level security;

-- 일반 사용자(anon/authenticated)의 직접 접근은 모두 차단합니다.
revoke all on table public.inquiries from anon, authenticated;
grant all on table public.inquiries to service_role;

-- RLS 정책을 두지 않으므로 anon/authenticated 는 어떤 행도 볼 수 없습니다.
-- (service_role 은 RLS 를 우회하므로 Worker API 만 접근합니다.)
