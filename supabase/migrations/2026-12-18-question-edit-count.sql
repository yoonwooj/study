-- 2026-12-18: 어드민 「📚 문제 검수」에 수정 횟수(수정 N회)를 표시하기 위한 컬럼과 자동 증가 트리거
-- edit_count : 검수에서 문제를 수정한 횟수 (0이면 손대지 않은 문제, 1 이상이면 수정한 문제)
--
-- · edited_at이 NULL → 값으로 바뀌거나, 이미 값이 있던 edited_at이 다른 시각으로 바뀔 때마다
--   1씩 자동으로 올라갑니다. 어드민·워커·스크립트·SQL Editor 등 어느 경로로 수정해도 동일합니다.
-- · 호출한 쪽이 edit_count를 함께 지정한 경우(이력 복원·마이그레이션 등)에는 그 값을 그대로 둡니다.
-- · 다시 실행해도 안전합니다.
alter table public.questions add column if not exists edit_count integer not null default 0;

comment on column public.questions.edit_count is '검수에서 문제를 수정한 횟수 (edited_at이 바뀔 때마다 1씩 증가, 어드민 문제 검수에 수정 N회로 표시)';

create or replace function public.questions_bump_edit_count()
returns trigger
language plpgsql
as $$
begin
  if new.edited_at is distinct from old.edited_at
     and new.edited_at is not null
     and new.edit_count is not distinct from old.edit_count then
    new.edit_count := coalesce(old.edit_count, 0) + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists questions_bump_edit_count on public.questions;
create trigger questions_bump_edit_count
before update of edited_at on public.questions
for each row execute function public.questions_bump_edit_count();
