-- 2026-12-16 단원평가(7일 노출) · 방학 총복습(1학기→여름방학, 2학기→겨울방학)
--
-- ※ 이 파일은 최초 적용본입니다. 다시 실행하지 마세요.
--    이후 2026-12-16-vacation-period.sql 이 단원 진도 키에 학년을 더하고 get_student_quiz_plan 을
--    get_student_quiz_plan_base 로 이름을 바꿔 감쌉니다. 이 파일만 다시 실행하면 그 변경이 덮어써집니다.
--    새 환경을 처음부터 만들 때는 이 파일 → 2026-12-16-vacation-period.sql 순서로 실행합니다.
--
-- 적용: Supabase SQL Editor에서 이 파일 전체를 실행합니다(재실행 안전).
-- 쓰는 곳: Worker(/api/student-daily-quiz)만 service_role로 접근합니다.
--   - 학습 앱은 action:'plan' 으로 오늘의 학습 상태(단원 학습 / 단원평가 / 방학 총복습)를 받습니다.
--   - 세션이 20문제를 다 풀면 Worker가 record_quiz_completion()을 호출해 진도·오답 통계를 한 번에 기록합니다.
--
-- 단원 진도 규칙
--   · 단원마다 준비된 세트 수(문제의 set_no 종류, 보통 5세트)만큼 하루 20문제 학습을 마치면 '단원평가'가 열립니다.
--   · 단원평가는 열린 날부터 7일 동안 오늘의 학습에 노출되고, 한 번 완료하거나 7일이 지나면 다음 단원으로 넘어갑니다.
--   · 한 학기의 모든 단원(단원평가 포함)이 끝나면 방학 총복습 모드가 됩니다.

begin;

-- ── 1) 학습 세션에 학습 종류·단원 정보 추가 ──────────────────────────────
alter table public.student_quiz_sessions add column if not exists kind text not null default 'daily';
alter table public.student_quiz_sessions add column if not exists topic_name text;
alter table public.student_quiz_sessions add column if not exists unit_key text;   -- 단원 번호(출판사 공통 키)
alter table public.student_quiz_sessions add column if not exists unit_name text;
alter table public.student_quiz_sessions add column if not exists stats_recorded_at timestamptz;

create index if not exists student_quiz_sessions_kind_idx
  on public.student_quiz_sessions (student_id, subject, kind, created_at desc);

comment on column public.student_quiz_sessions.kind is 'daily(오늘의 학습) · unit_review(단원평가) · vacation_review(방학 총복습)';

-- ── 2) 학생별 단원 진도·단원평가 기간 ────────────────────────────────────
create table if not exists public.student_unit_progress (
  student_id uuid not null,
  user_id uuid not null,
  grade integer not null,
  semester integer not null,
  subject text not null,
  unit_key text not null,                   -- 단원 번호를 문자열로 (출판사만 다른 같은 단원을 하나로 묶음)
  unit_name text not null,
  sets_done integer not null default 0,      -- 완료한 하루 학습 세트 수
  sets_required integer not null default 5,  -- 단원평가 전에 마쳐야 하는 세트 수
  last_set_at timestamptz,
  review_started_at timestamptz,             -- 단원평가가 열린 시각
  review_expires_at timestamptz,             -- 단원평가 노출이 끝나는 시각(+7일)
  review_done_at timestamptz,                -- 단원평가를 완료한 시각
  review_missed_at timestamptz,              -- 7일 안에 풀지 않아 넘어간 시각
  review_score integer,
  review_total integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_unit_progress_pkey primary key (student_id, subject, semester, unit_key)
);

create index if not exists student_unit_progress_student_idx
  on public.student_unit_progress (student_id, subject, semester);

comment on table public.student_unit_progress is '학생별 단원 학습 세트 수와 단원평가 7일 기간. Worker만 접근합니다.';

alter table public.student_unit_progress enable row level security;
revoke all on public.student_unit_progress from anon, authenticated;

-- ── 3) 문항 오답 통계(전체·학생별) ──────────────────────────────────────
-- 단원평가에서 '가장 많이 틀린 문제'를 고르는 데 씁니다.
create table if not exists public.question_stats (
  question_id bigint primary key,
  unit_id bigint,
  attempts integer not null default 0,
  wrongs integer not null default 0,
  last_wrong_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.student_question_stats (
  student_id uuid not null,
  question_id bigint not null,
  attempts integer not null default 0,
  wrongs integer not null default 0,
  last_wrong_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint student_question_stats_pkey primary key (student_id, question_id)
);

alter table public.question_stats enable row level security;
alter table public.student_question_stats enable row level security;
revoke all on public.question_stats from anon, authenticated;
revoke all on public.student_question_stats from anon, authenticated;

-- ── 4) 단원 세트 수 조회 도우미 ─────────────────────────────────────────
-- 단원(출판사 묶음)에 준비된 세트 수. 문제 set_no 종류가 5가지면 5세트.
create or replace function public.unit_required_sets(p_unit_ids bigint[])
returns integer
language sql
set search_path = public
as $$
  select least(5, greatest(1, coalesce(count(distinct q.set_no), 5)))
  from public.questions q
  where q.unit_id = any (coalesce(p_unit_ids, '{}'::bigint[]))
    and q.set_no is not null
$$;

revoke all on function public.unit_required_sets(bigint[]) from public, anon, authenticated;
grant execute on function public.unit_required_sets(bigint[]) to service_role;

-- ── 5) 세션 완료 기록: 오답 통계 + 단원 진도 + 단원평가 열기/닫기 ────────
create or replace function public.record_quiz_completion(p_session_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.student_quiz_sessions;
  v_answered integer;
  v_required integer;
  v_progress public.student_unit_progress;
  v_review_opened boolean := false;
begin
  select * into v_session
  from public.student_quiz_sessions
  where id = p_session_id and user_id = p_user_id and student_id is not null;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_session.stats_recorded_at is not null then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  select count(*) into v_answered
  from jsonb_object_keys(coalesce(v_session.answers, '{}'::jsonb));

  if v_answered < 20 then
    return jsonb_build_object('ok', false, 'reason', 'incomplete', 'answered', v_answered);
  end if;

  -- (1) 전체 문항 오답 통계
  with qa as (
    select (elem ->> 'id')::bigint as qid,
           nullif(elem ->> '_unit_id', '')::bigint as uid,
           coalesce((v_session.answers -> (ord - 1)::text ->> 'is_correct')::boolean, false) as correct
    from jsonb_array_elements(coalesce(v_session.questions, '[]'::jsonb)) with ordinality as t(elem, ord)
    where v_session.answers ? (ord - 1)::text
  )
  insert into public.question_stats as qs (question_id, unit_id, attempts, wrongs, last_wrong_at, updated_at)
  select qa.qid, qa.uid, 1,
         case when qa.correct then 0 else 1 end,
         case when qa.correct then null else now() end,
         now()
  from qa
  where qa.qid is not null
  on conflict (question_id) do update
    set attempts = qs.attempts + 1,
        wrongs = qs.wrongs + excluded.wrongs,
        last_wrong_at = coalesce(excluded.last_wrong_at, qs.last_wrong_at),
        unit_id = coalesce(excluded.unit_id, qs.unit_id),
        updated_at = now();

  -- (2) 학생별 문항 오답 통계
  with qa as (
    select (elem ->> 'id')::bigint as qid,
           nullif(elem ->> '_unit_id', '')::bigint as uid,
           coalesce((v_session.answers -> (ord - 1)::text ->> 'is_correct')::boolean, false) as correct
    from jsonb_array_elements(coalesce(v_session.questions, '[]'::jsonb)) with ordinality as t(elem, ord)
    where v_session.answers ? (ord - 1)::text
  )
  insert into public.student_question_stats as ss (student_id, question_id, attempts, wrongs, last_wrong_at, updated_at)
  select v_session.student_id, qa.qid, 1,
         case when qa.correct then 0 else 1 end,
         case when qa.correct then null else now() end,
         now()
  from qa
  where qa.qid is not null
  on conflict (student_id, question_id) do update
    set attempts = ss.attempts + 1,
        wrongs = ss.wrongs + excluded.wrongs,
        last_wrong_at = coalesce(excluded.last_wrong_at, ss.last_wrong_at),
        updated_at = now();

  update public.student_quiz_sessions
  set stats_recorded_at = now()
  where id = p_session_id;

  -- (3) 단원 진도
  if v_session.kind = 'daily' and v_session.unit_key is not null then
    v_required := public.unit_required_sets(array(
      select tu.id from public.textbook_units tu
      where tu.grade = v_session.grade and tu.semester = v_session.semester
        and tu.subject = v_session.subject and tu.unit_number::text = v_session.unit_key
    ));

    insert into public.student_unit_progress as p
      (student_id, user_id, grade, semester, subject, unit_key, unit_name,
       sets_done, sets_required, last_set_at, created_at, updated_at)
    values
      (v_session.student_id, v_session.user_id, v_session.grade, v_session.semester, v_session.subject,
       v_session.unit_key, coalesce(v_session.unit_name, ''), 1, v_required, now(), now(), now())
    on conflict (student_id, subject, semester, unit_key) do update
      set sets_done = p.sets_done + 1,
          sets_required = greatest(p.sets_required, excluded.sets_required),
          unit_name = coalesce(nullif(excluded.unit_name, ''), p.unit_name),
          last_set_at = now(),
          updated_at = now()
    returning * into v_progress;

    -- 예정 세트를 모두 마쳤고 아직 단원평가를 열지 않았다면 7일짜리 단원평가를 엽니다.
    if v_progress.sets_done >= v_progress.sets_required
       and v_progress.review_started_at is null then
      update public.student_unit_progress
      set review_started_at = now(),
          review_expires_at = now() + interval '7 days',
          review_total = 20,
          updated_at = now()
      where student_id = v_progress.student_id and subject = v_progress.subject
        and semester = v_progress.semester and unit_key = v_progress.unit_key;
      v_review_opened := true;
    end if;

  elsif v_session.kind = 'unit_review' and v_session.unit_key is not null then
    update public.student_unit_progress
    set review_done_at = coalesce(review_done_at, now()),
        review_missed_at = null,
        review_score = v_session.correct_count,
        review_total = coalesce(review_total, 20),
        updated_at = now()
    where student_id = v_session.student_id and subject = v_session.subject
      and semester = v_session.semester and unit_key = v_session.unit_key;
  end if;

  return jsonb_build_object(
    'ok', true,
    'kind', v_session.kind,
    'unit_key', v_session.unit_key,
    'review_opened', v_review_opened,
    'sets_done', coalesce(v_progress.sets_done, 0),
    'sets_required', coalesce(v_progress.sets_required, 0)
  );
end;
$$;

revoke all on function public.record_quiz_completion(uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_quiz_completion(uuid, uuid) to service_role;

-- ── 6) 오늘의 학습 상태(단원 학습 / 단원평가 / 방학 총복습) ──────────────
create or replace function public.get_student_quiz_plan(
  p_user_id uuid,
  p_student_id uuid,
  p_grade integer,
  p_subject text,
  p_semester integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sem integer;
  v_ctx jsonb;
  v_unit_ids bigint[];
  v_week_start date;
  v_group record;
  v_progress public.student_unit_progress;
  v_has_progress boolean;
  v_required integer;
  v_finished boolean;
  v_range public.student_learning_ranges;
  v_has_range boolean := false;
  v_range_number integer;
  v_range_unit record;
  v_range_finished boolean := false;
  v_has_range_unit boolean := false;
  v_target record;
  v_has_target boolean := false;
  v_next record;
  v_has_next boolean := false;
  v_first_unfinished record;
  v_has_first boolean := false;
  v_after_range record;
  v_has_after boolean := false;
  v_total integer := 0;
  v_done integer := 0;
  v_review_group record;
  v_review public.student_unit_progress;
  v_has_review boolean := false;
  v_topics text[];
  v_topic text;
  v_start_index integer := 0;
  v_topic_index integer := 0;
  v_unit_json jsonb := null;
  v_review_json jsonb := null;
  v_vacation_json jsonb := null;
  v_state text := 'daily';
  v_target_sets integer := 0;
begin
  -- 학기 정하기: 요청 값 → 저장된 학습 범위 → 3~8월은 1학기, 그 밖은 2학기
  v_sem := p_semester;
  if v_sem is null then
    select semester into v_sem
    from public.student_learning_ranges
    where student_id = p_student_id and subject = p_subject
    order by updated_at desc limit 1;
  end if;
  if v_sem is null then
    v_sem := case when extract(month from (now() at time zone 'Asia/Seoul')) between 3 and 8 then 1 else 2 end;
  end if;

  v_ctx := public.get_student_quiz_context(p_user_id, p_student_id, p_grade, v_sem, p_subject);
  if coalesce((v_ctx ->> 'ok')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'reason', v_ctx ->> 'reason', 'allowed_grade', v_ctx -> 'allowed_grade');
  end if;

  select array_agg((elem ->> 'id')::bigint) into v_unit_ids
  from jsonb_array_elements(coalesce(v_ctx -> 'units', '[]'::jsonb)) as t(elem);

  v_week_start := ((now() at time zone 'Asia/Seoul')::date
                   - (extract(isodow from (now() at time zone 'Asia/Seoul')::date)::integer - 1))::date;

  select * into v_range
  from public.student_learning_ranges
  where student_id = p_student_id and subject = p_subject
  order by updated_at desc limit 1;
  v_has_range := v_range.unit_id is not null;
  if v_has_range then
    select tu.unit_number into v_range_number from public.textbook_units tu where tu.id = v_range.unit_id limit 1;
  end if;

  -- 출판사만 다른 같은 단원을 번호로 묶어 순서대로 훑습니다.
  for v_group in
    select tu.unit_number,
           (array_agg(tu.unit_name order by tu.id))[1] as unit_name,
           min(tu.id) as rep_id,
           array_agg(tu.id) as ids
    from public.textbook_units tu
    where tu.id = any (coalesce(v_unit_ids, '{}'::bigint[]))
    group by tu.unit_number
    order by tu.unit_number
  loop
    v_total := v_total + 1;
    v_required := public.unit_required_sets(v_group.ids);

    select * into v_progress
    from public.student_unit_progress p
    where p.student_id = p_student_id and p.subject = p_subject
      and p.semester = v_sem and p.unit_key = v_group.unit_number::text;
    v_has_progress := v_progress.unit_key is not null;

    -- 예정 세트를 다 마쳤는데 아직 단원평가가 열리지 않은 단원은 지금 엽니다.
    if v_has_progress
       and v_progress.review_started_at is null
       and v_progress.review_done_at is null
       and v_progress.review_missed_at is null
       and v_progress.sets_done >= v_required then
      update public.student_unit_progress
      set review_started_at = now(),
          review_expires_at = now() + interval '7 days',
          review_total = coalesce(review_total, 20),
          updated_at = now()
      where student_id = p_student_id and subject = p_subject
        and semester = v_sem and unit_key = v_progress.unit_key;
      v_progress.review_started_at := now();
      v_progress.review_expires_at := now() + interval '7 days';
      v_progress.sets_required := v_required;
    end if;

    -- 7일이 지나도록 풀지 않은 단원평가는 '넘어감'으로 정리합니다.
    v_finished := false;
    if v_has_progress then
      if v_progress.review_done_at is not null or v_progress.review_missed_at is not null then
        v_finished := true;
      elsif v_progress.review_started_at is not null and v_progress.review_expires_at <= now() then
        update public.student_unit_progress
        set review_missed_at = review_expires_at, updated_at = now()
        where student_id = p_student_id and subject = p_subject
          and semester = v_sem and unit_key = v_progress.unit_key;
        v_progress.review_missed_at := v_progress.review_expires_at;
        v_finished := true;
      end if;
    end if;

    if v_finished then
      v_done := v_done + 1;
    end if;

    -- 지금 열려 있는 단원평가 중 만료가 가장 이른 것을 고릅니다.
    if v_has_progress
       and v_progress.review_started_at is not null
       and not v_finished
       and v_progress.review_expires_at > now() then
      if not v_has_review or v_progress.review_expires_at < v_review.review_expires_at then
        v_review := v_progress;
        v_review_group := v_group;
        v_has_review := true;
      end if;
    end if;

    -- 학습 범위가 가리키는 단원
    if v_has_range and v_range.semester = v_sem and v_range_number = v_group.unit_number then
      v_range_unit := v_group;
      v_range_finished := v_finished;
      v_has_range_unit := true;
    end if;

    -- 아직 끝나지 않은 첫 단원 / 학습 범위 다음의 첫 단원
    if not v_finished then
      if not v_has_first then
        v_first_unfinished := v_group;
        v_has_first := true;
      end if;
      if v_has_range and v_range_number is not null
         and v_group.unit_number > v_range_number
         and not v_has_after then
        v_after_range := v_group;
        v_has_after := true;
      end if;
    end if;
  end loop;

  -- 학습 범위의 단원이 끝났으면 다음 단원으로 자동 이동합니다.
  if v_has_range and v_range.semester = v_sem and v_range_finished then
    if v_has_after then
      v_next := v_after_range;
      v_has_next := true;
    elsif v_has_first then
      v_next := v_first_unfinished;
      v_has_next := true;
    end if;
    if v_has_next then
      v_topics := array(
        select (t.value ->> 'topic_title')
        from public.textbook_units tu
        cross join jsonb_array_elements(coalesce(tu.detailed_topics, '[]'::jsonb)) as t(value)
        where tu.id = v_next.rep_id
          and coalesce(t.value ->> 'topic_title', '') <> ''
        order by coalesce((t.value ->> 'topic_order')::integer, 0)
      );
      if array_length(v_topics, 1) is null then
        v_topics := array[v_next.unit_name];
      end if;
      update public.student_learning_ranges
      set unit_id = v_next.rep_id,
          grade = p_grade,
          semester = v_sem,
          topic_name = v_topics[1],
          week_start = v_week_start,
          updated_at = now()
      where student_id = p_student_id and subject = p_subject;
      v_range.unit_id := v_next.rep_id;
      v_range.semester := v_sem;
      v_range.topic_name := v_topics[1];
      v_range_number := v_next.unit_number;
      v_range_unit := v_next;
      v_range_finished := false;
    end if;
  end if;

  if v_has_review then
    -- 단원평가 기간
    v_state := 'unit_review';
    v_required := public.unit_required_sets(v_review_group.ids);
    v_unit_json := jsonb_build_object(
      'key', v_review.unit_key,
      'unit_number', v_review_group.unit_number,
      'unit_id', v_review_group.rep_id,
      'unit_name', v_review.unit_name,
      'sets_done', v_review.sets_done,
      'sets_required', v_required
    );
    v_review_json := jsonb_build_object(
      'key', v_review.unit_key,
      'unit_id', v_review_group.rep_id,
      'unit_name', v_review.unit_name,
      'started_at', v_review.review_started_at,
      'expires_at', v_review.review_expires_at,
      'days_left', greatest(1, ceil(extract(epoch from (v_review.review_expires_at - now())) / 86400)::integer),
      'score', v_review.review_score,
      'total', coalesce(v_review.review_total, 20)
    );
  elsif v_total > 0 and v_done >= v_total then
    -- 모든 단원(단원평가 포함)이 끝남 → 방학 총복습
    v_state := 'vacation_review';
    v_vacation_json := jsonb_build_object(
      'label', case when v_sem = 1 then '여름방학 총복습' else '겨울방학 총복습' end,
      'season', case when v_sem = 1 then '여름방학' else '겨울방학' end,
      'semester', v_sem,
      'units_total', v_total,
      'units_done', v_done
    );
  else
    -- 오늘의 학습: 학습 범위의 단원(끝나지 않았으면) 또는 다음에 배울 단원
    v_state := 'daily';
    if v_has_range and v_range.semester = v_sem and not v_range_finished and v_has_range_unit then
      v_target := v_range_unit;
      v_has_target := true;
    end if;
    if not v_has_target and v_has_first then
      v_target := v_first_unfinished;
      v_has_target := true;
    end if;

    if not v_has_target and v_total > 0 then
      -- 모든 단원이 끝났지만 위 조건에 걸리지 않은 예외 → 방학 총복습으로 안내
      v_state := 'vacation_review';
      v_vacation_json := jsonb_build_object(
        'label', case when v_sem = 1 then '여름방학 총복습' else '겨울방학 총복습' end,
        'season', case when v_sem = 1 then '여름방학' else '겨울방학' end,
        'semester', v_sem,
        'units_total', v_total,
        'units_done', v_done
      );
    elsif not v_has_target then
      -- 이 학기·과목에 아직 배포된 단원이 없음
      v_state := 'daily';
    else
      select * into v_progress
      from public.student_unit_progress p
      where p.student_id = p_student_id and p.subject = p_subject
        and p.semester = v_sem and p.unit_key = v_target.unit_number::text;
      v_target_sets := coalesce(v_progress.sets_done, 0);

      v_topics := array(
        select (t.value ->> 'topic_title')
        from public.textbook_units tu
        cross join jsonb_array_elements(coalesce(tu.detailed_topics, '[]'::jsonb)) as t(value)
        where tu.id = v_target.rep_id
          and coalesce(t.value ->> 'topic_title', '') <> ''
        order by coalesce((t.value ->> 'topic_order')::integer, 0)
      );
      if array_length(v_topics, 1) is null then
        v_topics := array[v_target.unit_name];
      end if;

      -- 학생이 고른 장이 있으면 그 장부터 세트 수만큼 돌아가며 학습합니다.
      v_start_index := 0;
      if v_has_range and v_range.topic_name is not null and v_range_number = v_target.unit_number then
        v_start_index := coalesce(array_position(v_topics, v_range.topic_name) - 1, 0);
        if v_start_index < 0 then
          v_start_index := 0;
        end if;
      end if;
      v_topic_index := (v_start_index + v_target_sets) % array_length(v_topics, 1);
      v_topic := v_topics[v_topic_index + 1];

      v_unit_json := jsonb_build_object(
        'key', v_target.unit_number::text,
        'unit_number', v_target.unit_number,
        'unit_id', v_target.rep_id,
        'unit_name', v_target.unit_name,
        'topic', v_topic,
        'topic_index', v_topic_index,
        'topics', to_jsonb(v_topics),
        'topics_total', array_length(v_topics, 1),
        'sets_done', v_target_sets,
        'sets_required', public.unit_required_sets(v_target.ids)
      );
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'grade', p_grade,
    'subject', p_subject,
    'semester', v_sem,
    'week_start', v_week_start,
    'state', v_state,
    'unit', v_unit_json,
    'review', v_review_json,
    'vacation', v_vacation_json,
    'units_total', v_total,
    'units_done', v_done
  );
end;
$$;

revoke all on function public.get_student_quiz_plan(uuid, uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.get_student_quiz_plan(uuid, uuid, integer, text, integer) to service_role;

-- ── 7) 지난 학습 기록 백필 ───────────────────────────────────────────────
-- (1) 문항 오답 통계: 지금까지 저장된 세션의 답안에서 한 번만 집계합니다.
insert into public.question_stats as qs (question_id, unit_id, attempts, wrongs, last_wrong_at, updated_at)
select qa.qid, max(qa.uid), count(*),
       count(*) filter (where not qa.correct),
       max(qa.at) filter (where not qa.correct),
       now()
from (
  select s.created_at as at,
         (elem ->> 'id')::bigint as qid,
         nullif(elem ->> '_unit_id', '')::bigint as uid,
         coalesce((s.answers -> (ord - 1)::text ->> 'is_correct')::boolean, false) as correct
  from public.student_quiz_sessions s
  cross join lateral jsonb_array_elements(coalesce(s.questions, '[]'::jsonb)) with ordinality as t(elem, ord)
  where s.answers ? (ord - 1)::text
) qa
where qa.qid is not null
group by qa.qid
on conflict (question_id) do nothing;

insert into public.student_question_stats as ss (student_id, question_id, attempts, wrongs, last_wrong_at, updated_at)
select qa.student_id, qa.qid, count(*),
       count(*) filter (where not qa.correct),
       max(qa.at) filter (where not qa.correct),
       now()
from (
  select s.student_id, s.created_at as at,
         (elem ->> 'id')::bigint as qid,
         coalesce((s.answers -> (ord - 1)::text ->> 'is_correct')::boolean, false) as correct
  from public.student_quiz_sessions s
  cross join lateral jsonb_array_elements(coalesce(s.questions, '[]'::jsonb)) with ordinality as t(elem, ord)
  where s.student_id is not null and s.answers ? (ord - 1)::text
) qa
where qa.qid is not null
group by qa.student_id, qa.qid
on conflict (student_id, question_id) do nothing;

-- (2) 단원 진도: 지금까지 완료한 하루 학습 세션을 날짜별로 세어 세트 수를 채웁니다.
insert into public.student_unit_progress as p
  (student_id, user_id, grade, semester, subject, unit_key, unit_name,
   sets_done, sets_required, last_set_at, created_at, updated_at)
select s.student_id, (array_agg(s.user_id))[1], s.grade, s.semester, s.subject,
       tu.unit_number::text, max(tu.unit_name),
       count(distinct (s.created_at at time zone 'Asia/Seoul')::date),
       5,
       max(s.created_at), now(), now()
from public.student_quiz_sessions s
join public.textbook_units tu
  on tu.id = nullif(s.questions -> 0 ->> '_unit_id', '')::bigint
where s.current_index = 20
  and s.student_id is not null
  and coalesce(s.kind, 'daily') = 'daily'
group by s.student_id, s.grade, s.semester, s.subject, tu.unit_number
on conflict (student_id, subject, semester, unit_key) do update
  set sets_done = greatest(p.sets_done, excluded.sets_done),
      last_set_at = greatest(coalesce(p.last_set_at, excluded.last_set_at), excluded.last_set_at),
      updated_at = now();

-- 백필한 단원의 세트 수는 실제 준비된 세트 수로 맞춥니다.
update public.student_unit_progress p
set sets_required = public.unit_required_sets(array(
      select tu.id from public.textbook_units tu
      where tu.grade = p.grade and tu.semester = p.semester
        and tu.subject = p.subject and tu.unit_number::text = p.unit_key
    )),
    updated_at = now()
where exists (
    select 1 from public.textbook_units tu
    where tu.grade = p.grade and tu.semester = p.semester
      and tu.subject = p.subject and tu.unit_number::text = p.unit_key
);

-- 지난 세션은 이미 기록된 것으로 표시해 두 번 집계되지 않게 합니다.
update public.student_quiz_sessions
set stats_recorded_at = coalesce(stats_recorded_at, now())
where current_index = 20 and stats_recorded_at is null;

commit;
