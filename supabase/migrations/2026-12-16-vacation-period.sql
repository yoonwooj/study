-- 2026-12-16 방학 기간 설정 · 방학이 끝나면 다음 학기로 자동 전환
--
-- 적용: Supabase SQL Editor에서 이 파일 전체를 실행합니다(재실행 안전).
-- 쓰는 곳: Worker(/api/student-daily-quiz)만 service_role로 접근합니다.
--
-- 흐름
--   1) 한 학기의 모든 단원(단원평가 포함)이 끝나면 오늘의 학습이 방학 총복습이 됩니다.
--   2) 메뉴의 「방학」에서 방학 시작일~종료일을 달력으로 저장합니다(student_vacation_periods).
--   3) 종료일이 지나면(KST) 다음 학기로 넘어갑니다.
--        · 1학기 → 같은 학년 2학기(2학기 1단원부터)
--        · 2학기 → 다음 학년 1학기(1단원부터)
--        · 6학년 2학기는 마지막 학기이므로 그대로 6학년 2학기 총복습을 유지합니다.
--      전환은 학생의 학습 범위(student_learning_ranges)와 학년(student_profiles.grade)을 함께 옮깁니다.
--      과목이 바뀌는 학년(2학년 2학기 → 3학년 1학기: 국어·수학·통합 → 국어·사회·과학)은
--      다음 학년의 과목 전체를 첫 단원으로 다시 세우고 없는 과목의 범위는 지웁니다(아래 4번 주석 참고).
--
-- 방학 기간은 학생·학년·학기마다 하나입니다(예: 3학년 2학기 겨울방학 2026-12-20 ~ 2027-02-28).
--
-- ※ 단원 진도(student_unit_progress)의 키에 학년을 넣습니다.
--    기존 키는 (학생·과목·학기·단원번호)여서, 2학기 방학 뒤 다음 학년으로 올라가면
--    지난 학년의 같은 학기 진도가 새 학년 진도처럼 보였습니다(예: 4-1 기록이 5-1로 보임).
--    학년을 키에 넣고 진도를 읽는 함수(record_quiz_completion·get_student_quiz_plan_base)도 함께 고칩니다.

begin;

-- ── 0) 단원 진도 키에 학년 포함 ─────────────────────────────────────────
alter table public.student_unit_progress drop constraint if exists student_unit_progress_pkey;
alter table public.student_unit_progress
  add constraint student_unit_progress_pkey primary key (student_id, grade, subject, semester, unit_key);

-- 0-1) 세션 완료 기록(학년 포함 키로 upsert)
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
    on conflict (student_id, grade, subject, semester, unit_key) do update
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
      where student_id = v_progress.student_id and grade = v_progress.grade
        and subject = v_progress.subject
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
    where student_id = v_session.student_id and grade = v_session.grade
      and subject = v_session.subject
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

-- 0-2) 오늘의 학습 계산(진도를 학년까지 맞춰 읽도록)
create or replace function public.get_student_quiz_plan_base(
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
    where p.student_id = p_student_id and p.grade = p_grade and p.subject = p_subject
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
      where student_id = p_student_id and grade = p_grade and subject = p_subject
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
        where student_id = p_student_id and grade = p_grade and subject = p_subject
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
      where p.student_id = p_student_id and p.grade = p_grade and p.subject = p_subject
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

revoke all on function public.get_student_quiz_plan_base(uuid, uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.get_student_quiz_plan_base(uuid, uuid, integer, text, integer) to service_role;

-- ── 1) 방학 기간 ─────────────────────────────────────────────────────────
create table if not exists public.student_vacation_periods (
  student_id uuid not null,
  user_id uuid not null,
  grade integer not null,
  semester integer not null,
  start_date date not null,
  end_date date not null,
  applied_at timestamptz,                    -- 종료일이 지나 다음 학기로 넘긴 시각(한 번만)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_vacation_periods_pkey primary key (student_id, grade, semester),
  constraint student_vacation_periods_semester check (semester in (1, 2)),
  constraint student_vacation_periods_range check (end_date >= start_date)
);

create index if not exists student_vacation_periods_student_idx
  on public.student_vacation_periods (student_id);

comment on table public.student_vacation_periods is '학생별 방학 기간(시작일~종료일). 종료일이 지나면 다음 학기로 전환합니다. Worker만 접근합니다.';

alter table public.student_vacation_periods enable row level security;
revoke all on public.student_vacation_periods from anon, authenticated;

-- ── 2) 한 과목·학기의 모든 단원이 끝났는지 ───────────────────────────────
-- get_student_quiz_context가 문제를 배포한 단원만 오늘의 학습에 넣으므로 같은 조건으로 셉니다.
create or replace function public.student_subject_semester_complete(
  p_student_id uuid,
  p_grade integer,
  p_semester integer,
  p_subject text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total integer := 0;
  v_done integer := 0;
  v_open integer := 0;
begin
  select count(distinct tu.unit_number) into v_total
  from public.textbook_units tu
  where tu.grade = p_grade and tu.semester = p_semester and tu.subject = p_subject
    and tu.publisher not in ('TEST-SEED', '테스트용(임시)')
    and (
      exists (select 1 from public.unit_daily_targets target where target.unit_id = tu.id and target.is_active = true)
      or exists (
        select 1 from public.questions q
        join public.generation_runs gr on gr.id = q.generation_run_id
        where q.unit_id = tu.id and gr.source_type = 'prebuilt' and gr.status = 'completed'
      )
    );

  if v_total = 0 then
    return false;
  end if;

  select count(distinct p.unit_key),
         count(*) filter (
           where p.review_started_at is not null
             and p.review_done_at is null
             and p.review_expires_at > now()
         )
    into v_done, v_open
  from public.student_unit_progress p
  where p.student_id = p_student_id and p.grade = p_grade and p.subject = p_subject and p.semester = p_semester
    and (
      p.review_done_at is not null
      or p.review_missed_at is not null
      or p.review_expires_at <= now()
    );

  return v_done >= v_total and v_open = 0;
end;
$$;

revoke all on function public.student_subject_semester_complete(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.student_subject_semester_complete(uuid, integer, integer, text) to service_role;

-- ── 3) 방학 기간 저장 ───────────────────────────────────────────────────
create or replace function public.set_student_vacation_period(
  p_user_id uuid,
  p_student_id uuid,
  p_grade integer,
  p_semester integer,
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grade integer;
  v_row public.student_vacation_periods;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  select grade into v_grade
  from public.student_profiles
  where id = p_student_id and guardian_user_id = p_user_id;

  if v_grade is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if p_grade <> v_grade then
    return jsonb_build_object('ok', false, 'reason', 'grade_mismatch', 'allowed_grade', v_grade);
  end if;
  if p_semester not in (1, 2) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_semester');
  end if;
  if p_start_date is null or p_end_date is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_range');
  end if;
  if p_end_date < p_start_date then
    return jsonb_build_object('ok', false, 'reason', 'invalid_range');
  end if;
  if p_start_date < v_today - 400 or p_end_date > v_today + 400 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_range');
  end if;

  insert into public.student_vacation_periods as vp
    (student_id, user_id, grade, semester, start_date, end_date, created_at, updated_at)
  values
    (p_student_id, p_user_id, p_grade, p_semester, p_start_date, p_end_date, now(), now())
  on conflict (student_id, grade, semester) do update
    set start_date = excluded.start_date,
        end_date = excluded.end_date,
        user_id = excluded.user_id,
        updated_at = now()
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'grade', v_row.grade,
    'semester', v_row.semester,
    'start_date', v_row.start_date,
    'end_date', v_row.end_date,
    'applied', v_row.applied_at is not null,
    'active', v_today between v_row.start_date and v_row.end_date,
    'ended', v_today > v_row.end_date,
    'days_left', v_row.end_date - v_today
  );
end;
$$;

revoke all on function public.set_student_vacation_period(uuid, uuid, integer, integer, date, date) from public, anon, authenticated;
grant execute on function public.set_student_vacation_period(uuid, uuid, integer, integer, date, date) to service_role;

-- ── 4) 방학이 끝난 뒤 다음 학기로 전환 ──────────────────────────────────
-- 1학기 → 2학기, 2학기 → 다음 학년 1학기. 6학년 2학기는 마지막 학기라 그대로 둡니다.
-- ※ 진급할 때 그 학년의 과목 전체를 다시 세웁니다(2026-12-16 보완).
--    1~2학년은 국어·수학·통합, 3~6학년은 국어·사회·과학이라 2학년 2학기 → 3학년 1학기에서 과목이 바뀝니다.
--    기존 코드는 지금 학습 범위에 있는 과목만 옮겨서, 수학·통합을 3학년 단원으로 찾지 못해 unit_id를 NULL로
--    덮어썼고(student_learning_ranges.unit_id는 NOT NULL) 2→3학년 진급이 통째로 실패했으며,
--    새 과목인 사회·과학 범위는 아예 만들어지지 않았습니다.
--    이제 다음 학년·학기의 교과서 단원이 있는 과목을 기준으로,
--      · 다음 학년에 없는 과목(수학·통합 등)의 학습 범위 행은 지우고,
--      · 모든 과목을 그 학년 첫 단원·첫 장으로 UPSERT합니다.
create or replace function public.apply_vacation_promotion(
  p_user_id uuid,
  p_student_id uuid,
  p_grade integer,
  p_semester integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grade integer;
  v_next_grade integer;
  v_next_sem integer;
  v_subject text;
  v_subjects text[];
  v_next_unit_id bigint;
  v_next_topic text;
  v_week_start date;
  v_complete boolean := false;
  v_moved integer := 0;
  v_removed integer := 0;
begin
  select grade into v_grade
  from public.student_profiles
  where id = p_student_id and guardian_user_id = p_user_id;
  if v_grade is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if p_semester = 1 then
    v_next_grade := p_grade;
    v_next_sem := 2;
  else
    v_next_grade := p_grade + 1;
    v_next_sem := 1;
  end if;

  -- 6학년 2학기: 다음 학년이 없으므로 총복습을 그대로 이어 갑니다.
  if v_next_grade > 6 then
    return jsonb_build_object('ok', false, 'reason', 'last_grade', 'grade', p_grade, 'semester', p_semester);
  end if;

  -- 방학 기간을 먼저 설정해 두었더라도, 그 학기가 실제로 끝났을 때만 넘깁니다.
  for v_subject in
    select distinct tu.subject from public.textbook_units tu
    where tu.grade = p_grade and tu.semester = p_semester
      and tu.publisher not in ('TEST-SEED', '테스트용(임시)')
  loop
    if v_complete then
      exit;
    end if;
    v_complete := public.student_subject_semester_complete(p_student_id, p_grade, p_semester, v_subject);
  end loop;

  if not v_complete then
    return jsonb_build_object('ok', false, 'reason', 'not_complete');
  end if;

  -- 다음 학년·학기의 필수 과목(교과서 단원이 있는 과목).
  -- 1~2학년은 국어·수학·통합, 3~6학년은 국어·사회·과학이라 2→3학년에서 과목이 바뀝니다.
  select array_agg(t.subject order by t.subject) into v_subjects
  from (
    select distinct tu.subject
    from public.textbook_units tu
    where tu.grade = v_next_grade and tu.semester = v_next_sem
      and tu.publisher not in ('TEST-SEED', '테스트용(임시)')
  ) t;

  if coalesce(array_length(v_subjects, 1), 0) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_next_subjects', 'grade', v_next_grade, 'semester', v_next_sem);
  end if;

  v_week_start := ((now() at time zone 'Asia/Seoul')::date
                   - (extract(isodow from (now() at time zone 'Asia/Seoul')::date)::integer - 1))::date;

  -- 다음 학년에 없는 과목(2→3학년의 수학·통합 등)은 학습 범위에서 정리합니다.
  delete from public.student_learning_ranges r
  where r.student_id = p_student_id
    and not (r.subject = any (v_subjects));
  get diagnostics v_removed = row_count;

  -- 다음 학년·학기의 모든 과목을 첫 단원·첫 장으로 UPSERT합니다.
  foreach v_subject in array v_subjects loop
    v_next_unit_id := null;
    v_next_topic := null;
    select tu.id,
           coalesce(
             (select (t.value ->> 'topic_title')
              from jsonb_array_elements(coalesce(tu.detailed_topics, '[]'::jsonb)) as t(value)
              where coalesce(t.value ->> 'topic_title', '') <> ''
              order by coalesce((t.value ->> 'topic_order')::integer, 0)
              limit 1),
             tu.unit_name
           )
      into v_next_unit_id, v_next_topic
    from public.textbook_units tu
    where tu.grade = v_next_grade and tu.semester = v_next_sem and tu.subject = v_subject
      and tu.publisher not in ('TEST-SEED', '테스트용(임시)')
    order by tu.unit_number, tu.id
    limit 1;

    -- 단원이 아직 없는 과목은 행을 만들지 않습니다(unit_id NOT NULL).
    if v_next_unit_id is null then
      continue;
    end if;

    insert into public.student_learning_ranges
      (user_id, student_id, grade, semester, subject, unit_id, topic_name, week_start, updated_at)
    values
      (p_user_id, p_student_id, v_next_grade, v_next_sem, v_subject, v_next_unit_id, v_next_topic, v_week_start, now())
    on conflict (student_id, subject) do update
      set user_id = excluded.user_id,
          grade = excluded.grade,
          semester = excluded.semester,
          unit_id = excluded.unit_id,
          topic_name = excluded.topic_name,
          week_start = excluded.week_start,
          updated_at = now();

    v_moved := v_moved + 1;
  end loop;

  -- 다음 학년으로 올라갈 때만 학생 학년을 바꿉니다(1학기 → 2학기는 학년 그대로).
  if v_next_grade <> p_grade then
    update public.student_profiles
    set grade = v_next_grade, updated_at = now()
    where id = p_student_id;
  end if;

  update public.student_vacation_periods
  set applied_at = coalesce(applied_at, now()), updated_at = now()
  where student_id = p_student_id and grade = p_grade and semester = p_semester;

  return jsonb_build_object(
    'ok', true,
    'from_grade', p_grade,
    'from_semester', p_semester,
    'to_grade', v_next_grade,
    'to_semester', v_next_sem,
    'subjects', to_jsonb(v_subjects),
    'subjects_moved', v_moved,
    'subjects_removed', v_removed,
    'applied_at', now()
  );
end;
$$;

revoke all on function public.apply_vacation_promotion(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.apply_vacation_promotion(uuid, uuid, integer, integer) to service_role;

-- ── 5) 방학 현황(메뉴 배지·달력) ────────────────────────────────────────
create or replace function public.get_student_vacation_overview(
  p_user_id uuid,
  p_student_id uuid,
  p_grade integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grade integer;
  v_subject text;
  v_sem integer;
  v_complete boolean;
  v_period public.student_vacation_periods;
  v_items jsonb := '[]'::jsonb;
  v_periods jsonb;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_pending boolean := false;
  v_has boolean := false;
begin
  select grade into v_grade
  from public.student_profiles
  where id = p_student_id and guardian_user_id = p_user_id;
  if v_grade is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if p_grade <> v_grade then
    return jsonb_build_object('ok', false, 'reason', 'grade_mismatch', 'allowed_grade', v_grade);
  end if;

  for v_subject, v_sem in
    select tu.subject, tu.semester
    from public.textbook_units tu
    where tu.grade = p_grade
      and tu.publisher not in ('TEST-SEED', '테스트용(임시)')
      and (
        exists (select 1 from public.unit_daily_targets target where target.unit_id = tu.id and target.is_active = true)
        or exists (
          select 1 from public.questions q
          join public.generation_runs gr on gr.id = q.generation_run_id
          where q.unit_id = tu.id and gr.source_type = 'prebuilt' and gr.status = 'completed'
        )
      )
    group by tu.subject, tu.semester
    order by tu.semester desc, tu.subject
  loop
    v_complete := public.student_subject_semester_complete(p_student_id, p_grade, v_sem, v_subject);
    if not v_complete then
      continue;
    end if;

    v_has := true;
    v_period := null;
    select * into v_period
    from public.student_vacation_periods
    where student_id = p_student_id and grade = p_grade and semester = v_sem;

    if v_period.student_id is null then
      v_pending := true;
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'subject', v_subject,
      'semester', v_sem,
      'label', case when v_sem = 1 then '여름방학' else '겨울방학' end,
      'configured', v_period.student_id is not null,
      'start_date', v_period.start_date,
      'end_date', v_period.end_date,
      'active', (v_period.student_id is not null and v_today between v_period.start_date and v_period.end_date),
      'ended', (v_period.student_id is not null and v_today > v_period.end_date),
      'days_left', case when v_period.student_id is null then null else v_period.end_date - v_today end
    ));
  end loop;

  select coalesce(jsonb_agg(period order by semester desc), '[]'::jsonb)
    into v_periods
  from (
    select distinct (item ->> 'semester')::integer as semester,
           jsonb_build_object(
             'grade', p_grade,
             'semester', (item ->> 'semester')::integer,
             'label', case when (item ->> 'semester')::integer = 1 then '여름방학' else '겨울방학' end,
             'configured', (item ->> 'configured')::boolean,
             'start_date', item -> 'start_date',
             'end_date', item -> 'end_date',
             'active', (item ->> 'active')::boolean,
             'ended', (item ->> 'ended')::boolean,
             'days_left', item -> 'days_left'
           ) as period
    from jsonb_array_elements(v_items) as t(item)
  ) s;

  return jsonb_build_object(
    'ok', true,
    'grade', p_grade,
    'has_vacation', v_has,
    'pending', v_pending,
    'subjects', v_items,
    'periods', v_periods,
    'primary', case when jsonb_array_length(v_periods) > 0 then v_periods -> 0 else null end
  );
end;
$$;

revoke all on function public.get_student_vacation_overview(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.get_student_vacation_overview(uuid, uuid, integer) to service_role;

-- ── 6) 오늘의 학습 plan에 방학 기간·전환 반영 ───────────────────────────
-- 기존 계산 함수는 이름만 바꿔 그대로 두고, 그 위에 방학 기간과 자동 전환을 얹습니다.
do $$
begin
  if to_regprocedure('public.get_student_quiz_plan(uuid,uuid,integer,text,integer)') is not null
     and to_regprocedure('public.get_student_quiz_plan_base(uuid,uuid,integer,text,integer)') is null then
    alter function public.get_student_quiz_plan(uuid, uuid, integer, text, integer)
      rename to get_student_quiz_plan_base;
  end if;
end;
$$;

revoke all on function public.get_student_quiz_plan_base(uuid, uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.get_student_quiz_plan_base(uuid, uuid, integer, text, integer) to service_role;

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
  v_plan jsonb;
  v_actual_grade integer;
  v_grade integer := p_grade;
  v_sem integer := p_semester;
  v_changed jsonb := null;
  v_period public.student_vacation_periods;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_promo jsonb := null;
  v_period_json jsonb := null;
  v_extra jsonb := '{}'::jsonb;
begin
  select grade into v_actual_grade
  from public.student_profiles
  where id = p_student_id and guardian_user_id = p_user_id;
  if v_actual_grade is null then
    return jsonb_build_object('ok', false, 'reason', 'grade_not_assigned');
  end if;

  -- 이미 학년이 올라간 학생에게 예전 학년 요청이 오면 새 학년·학기로 계산합니다.
  if v_actual_grade > p_grade then
    v_grade := v_actual_grade;
    if p_semester is null or p_semester = 2 then
      v_sem := 1;
    end if;
    v_changed := jsonb_build_object(
      'from_grade', p_grade, 'to_grade', v_actual_grade,
      'from_semester', 2, 'to_semester', 1
    );
  elsif p_semester = 1 and exists (
    select 1 from public.student_vacation_periods
    where student_id = p_student_id and grade = p_grade and semester = 1 and applied_at is not null
  ) then
    -- 1학기 방학이 끝나 2학기로 넘어간 학생에게 1학기 요청이 오면 2학기로 계산합니다.
    v_sem := 2;
    v_changed := jsonb_build_object(
      'from_grade', p_grade, 'to_grade', p_grade,
      'from_semester', 1, 'to_semester', 2
    );
  end if;

  v_plan := public.get_student_quiz_plan_base(p_user_id, p_student_id, v_grade, p_subject, v_sem);
  if coalesce((v_plan ->> 'ok')::boolean, false) is not true then
    return v_plan;
  end if;

  if v_changed is not null then
    v_plan := v_plan || jsonb_build_object('grade_changed', v_changed);
  end if;

  if (v_plan ->> 'state') <> 'vacation_review' then
    return v_plan;
  end if;

  v_sem := coalesce((v_plan ->> 'semester')::integer, v_sem, 1);

  select * into v_period
  from public.student_vacation_periods
  where student_id = p_student_id and grade = v_grade and semester = v_sem;

  v_period_json := jsonb_build_object(
    'configured', v_period.student_id is not null,
    'start_date', v_period.start_date,
    'end_date', v_period.end_date,
    'active', (v_period.student_id is not null and v_today between v_period.start_date and v_period.end_date),
    'ended', (v_period.student_id is not null and v_today > v_period.end_date),
    'days_left', case when v_period.student_id is null then null else v_period.end_date - v_today end,
    'final', (v_grade = 6 and v_sem = 2)
  );

  -- 방학 기간이 끝났으면 다음 학기로 넘기고, 그 사실을 화면에 알립니다.
  if v_period.student_id is not null and v_period.applied_at is null and v_today > v_period.end_date then
    v_promo := public.apply_vacation_promotion(p_user_id, p_student_id, v_grade, v_sem);
    if coalesce((v_promo ->> 'ok')::boolean, false) then
      v_extra := v_extra || jsonb_build_object('promotion', v_promo);
    elsif (v_promo ->> 'reason') = 'last_grade' then
      v_period_json := v_period_json || jsonb_build_object('final', true);
    end if;
  end if;

  v_plan := jsonb_set(v_plan, '{vacation,period}', v_period_json, true);

  return v_plan || v_extra;
end;
$$;

revoke all on function public.get_student_quiz_plan(uuid, uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.get_student_quiz_plan(uuid, uuid, integer, text, integer) to service_role;

comment on function public.get_student_quiz_plan(uuid, uuid, integer, text, integer) is '오늘의 학습 상태(단원 학습/단원평가/방학 총복습) + 방학 기간 + 방학 종료 후 다음 학기 자동 전환';

commit;
