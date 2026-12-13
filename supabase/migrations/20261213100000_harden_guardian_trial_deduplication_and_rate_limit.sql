create table if not exists private.guardian_trial_rate_limits (
  ip_hash text primary key check (ip_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now()
);

alter table private.guardian_trial_rate_limits enable row level security;
revoke all on table private.guardian_trial_rate_limits from public, anon, authenticated, service_role;
create index if not exists guardian_trial_rate_limits_updated_idx
  on private.guardian_trial_rate_limits (updated_at);

create or replace function public.consume_guardian_trial_rate_limit(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog', 'private'
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_count integer;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('step20-trial-ip:' || p_ip_hash, 0));

  insert into private.guardian_trial_rate_limits (
    ip_hash, window_started_at, request_count, updated_at
  ) values (
    p_ip_hash, v_now, 1, v_now
  )
  on conflict (ip_hash) do update set
    window_started_at = case
      when private.guardian_trial_rate_limits.window_started_at <= v_now - interval '1 hour'
        then v_now
      else private.guardian_trial_rate_limits.window_started_at
    end,
    request_count = case
      when private.guardian_trial_rate_limits.window_started_at <= v_now - interval '1 hour'
        then 1
      else private.guardian_trial_rate_limits.request_count + 1
    end,
    updated_at = v_now
  returning request_count into v_count;

  delete from private.guardian_trial_rate_limits
  where updated_at < v_now - interval '2 days';

  return v_count <= 30;
end;
$function$;

revoke all on function public.consume_guardian_trial_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_guardian_trial_rate_limit(text) to service_role;

-- 신청서 작성 중인 임시 이력은 중복 사용의 증거가 아닙니다.
-- 실제 무료 체험이 발급된 guardian_trial_history만 중복 여부 판단에 사용합니다.
create or replace function public.check_guardian_trial(p_email text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'private', 'extensions'
as $function$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_hash_key text;
  v_email_hash text;
  v_phone_hash text;
  v_email_used boolean := false;
  v_phone_used boolean := false;
begin
  if v_email = '' or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    return jsonb_build_object('error', '보호자 이메일 형식이 올바르지 않습니다.');
  end if;
  if v_phone !~ '^01[016789][0-9]{7,8}$' then
    return jsonb_build_object('error', '휴대폰 번호 형식이 올바르지 않습니다.');
  end if;

  select hash_key into v_hash_key
  from private.guardian_trial_settings
  where singleton = true;

  if v_hash_key is null then
    raise exception '무료 체험 보안 설정이 없습니다.';
  end if;

  v_email_hash := encode(
    extensions.hmac(convert_to(v_email, 'UTF8'), convert_to(v_hash_key, 'UTF8'), 'sha256'),
    'hex'
  );
  v_phone_hash := encode(
    extensions.hmac(convert_to(v_phone, 'UTF8'), convert_to(v_hash_key, 'UTF8'), 'sha256'),
    'hex'
  );

  select exists (
    select 1 from private.guardian_trial_history
    where guardian_email_hash = v_email_hash
  ) into v_email_used;

  select exists (
    select 1 from private.guardian_trial_history
    where guardian_phone_hash = v_phone_hash
  ) into v_phone_used;

  return jsonb_build_object(
    'eligible', not (v_email_used or v_phone_used),
    'email_used', v_email_used,
    'phone_used', v_phone_used
  );
end;
$function$;

revoke all on function public.check_guardian_trial(text, text) from public, anon, authenticated;
grant execute on function public.check_guardian_trial(text, text) to service_role;

-- 미인증 신청 기록 RPC는 더 이상 사용하지 않습니다.
revoke all on function public.record_guardian_trial_application(text, text, uuid)
  from public, anon, authenticated, service_role;
