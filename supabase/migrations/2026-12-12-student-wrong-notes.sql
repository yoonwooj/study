-- 오답노트를 브라우저 localStorage에서 Supabase DB로 옮기기 위한 스키마.
-- 2026-12-12 Supabase SQL Editor에서 실행해 적용했습니다. 다시 실행해도 안전합니다.
-- 문항 키(note_key)는 프론트(브라우저)와 같은 규칙입니다: 과목|학년|학기|(판본|)문제

create table if not exists student_wrong_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  student_id uuid not null,
  note_key text not null,
  subject text,
  grade int,
  semester int,
  edition text,
  unit text,
  question jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, student_id, note_key)
);

alter table student_wrong_notes enable row level security;

create policy own_wrong_notes on student_wrong_notes
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 기존 student_quiz_sessions의 오답을 한 번 백필합니다.
-- 같은 문항을 나중에 다시 풀어 맞혔다면(최신 답변이 정답) 오답노트에 넣지 않습니다.
insert into student_wrong_notes (user_id, student_id, note_key, subject, grade, semester, unit, question, created_at, updated_at)
select user_id, student_id, note_key, sub, gg::int, ss::int, unit, question, at, now()
from (
  select distinct on (user_id, student_id, sub, gg, ss, q)
    user_id,
    student_id,
    sub || '|' || gg || '|' || ss || '|' || (q->>'q') as note_key,
    sub, gg, ss,
    q->>'unit' as unit,
    jsonb_build_object(
      't', q->>'t',
      'q', q->>'q',
      'o', q->'o',
      'a', q->'a',
      'e', q->>'e'
    ) as question,
    at, ok
  from (
    select s.user_id, s.student_id, s.created_at as at,
      (t.q->'_ctx'->>'subj') as sub,
      (t.q->'_ctx'->>'g') as gg,
      (t.q->'_ctx'->>'s') as ss,
      t.q,
      (av->>'is_correct') as ok
    from student_quiz_sessions s
    cross join lateral jsonb_each(s.answers) an(k, av)
    cross join lateral (select s.questions->((an.k)::int) as q) t
    where t.q is not null
  ) y
  order by user_id, student_id, sub, gg, ss, q, at desc
) z
where ok = 'false'
on conflict (user_id, student_id, note_key) do nothing;
