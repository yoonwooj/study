-- 🚩 테스트 계정(test0101~test0602) 하루 15개 깃발 지원
-- 2026-12-16 Supabase SQL Editor에서 실제 적용합니다. 다시 실행해도 안전합니다.
--
-- 기존 land_grab_flags는 (student_id, flag_date)당 1개만 허용했습니다.
-- 테스트 계정도 매일 15개를 받으려면 같은 날짜에 여러 행이 필요하므로
-- flag_seq(1~15)를 추가하고 UNIQUE를 (student_id, flag_date, flag_seq)로 넓힙니다.
-- 일반 학생은 계속 하루 1개(flag_seq = 1)만 지급합니다.

alter table public.land_grab_flags
  add column if not exists flag_seq smallint not null default 1;

alter table public.land_grab_flags
  drop constraint if exists land_grab_flags_day_key;

alter table public.land_grab_flags
  drop constraint if exists land_grab_flags_day_seq_key;
alter table public.land_grab_flags
  add constraint land_grab_flags_day_seq_key unique (student_id, flag_date, flag_seq);

alter table public.land_grab_flags
  drop constraint if exists land_grab_flags_flag_seq_check;
alter table public.land_grab_flags
  add constraint land_grab_flags_flag_seq_check check (flag_seq between 1 and 15);

comment on table public.land_grab_flags is '지식 땅따먹기 깃발. 일반 학생은 그 날 학습 세션을 20문제까지 마치면 하루 1개(flag_seq=1) 지급, 테스트 계정(test0101~test0602)은 매일 15개(flag_seq=1~15) 지급하고, 칸에 도전할 때 1개 씁니다.';
comment on column public.land_grab_flags.flag_seq is '같은 날 발급된 깃발 순번(1~15). 일반 학생은 항상 1, 테스트 계정은 오늘 몫을 1~15까지 채웁니다.';
