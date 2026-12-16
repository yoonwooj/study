-- 2026-12-16: 어드민 「📚 문제 검수」에서 수정한 문제를 빨간 보더로 표시하기 위한 컬럼
-- edited_at : 검수에서 문구·보기·정답을 고친 시각 (null 이면 손대지 않은 문제)
-- edit_note  : 무엇을 어떻게 고쳤는지 한 줄 메모 (검수 카드에 그대로 보입니다)
alter table public.questions add column if not exists edited_at timestamptz;
alter table public.questions add column if not exists edit_note text;

comment on column public.questions.edited_at is '검수에서 문구·보기·정답을 고친 문제의 수정 시각 (어드민 문제 검수에서 빨간 보더로 표시)';
comment on column public.questions.edit_note is '검수 수정 메모 (무엇을 어떻게 고쳤는지)';

create index if not exists questions_edited_at_idx on public.questions (edited_at) where edited_at is not null;
