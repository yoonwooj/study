-- 월간 학습결과표 링크(monthly_reports) 테이블.
-- 카카오 알림톡·이메일 버튼에서 바로 열 수 있는 고유 코드(/report/:code)를 보관합니다.
-- 코드는 Worker가 128비트 난수(32자 hex)로 만들고, 조회는 Worker의 service_role이 처리하므로
-- 브라우저(anon)에는 테이블을 열지 않습니다. 다시 실행해도 안전합니다.

create table if not exists public.monthly_reports (
  id uuid primary key default gen_random_uuid(),
  report_code text not null unique,
  user_id uuid not null,
  student_id uuid not null,
  year_month text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

comment on table public.monthly_reports is '월간 학습결과표 공개 링크. report_code로 비로그인 조회하며 보호자 이메일·전화번호는 저장하지 않습니다.';
comment on column public.monthly_reports.report_code is '추측할 수 없는 공개 링크 코드(32자 hex). Worker가 생성합니다.';
comment on column public.monthly_reports.year_month is '결과표 기준 월(YYYY-MM, 한국 시간).';
comment on column public.monthly_reports.expires_at is '링크 만료 시각. 지나면 GET /api/report/:code 가 404를 돌려줍니다.';

create index if not exists monthly_reports_student_month_idx
  on public.monthly_reports (student_id, year_month, created_at desc);

alter table public.monthly_reports enable row level security;

-- 보호자는 자기 계정으로 만든 결과표 행만 직접 읽을 수 있습니다(생성·수정은 Worker만).
drop policy if exists monthly_reports_owner_read on public.monthly_reports;
create policy monthly_reports_owner_read on public.monthly_reports
  for select to authenticated
  using (user_id = auth.uid());

revoke all on public.monthly_reports from anon, authenticated;
grant select on public.monthly_reports to authenticated;
grant all on table public.monthly_reports to service_role;
