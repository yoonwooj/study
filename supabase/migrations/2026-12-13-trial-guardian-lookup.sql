-- 무료 체험 신청 전 확인(trial_check)과 신청 이력 기록(record_trial_application)을
-- public 스키마의 SECURITY DEFINER 함수로 옮깁니다.
--
-- 배경: 기존 Edge Function(username-auth)이 private.guardian_trial_* 테이블을
-- PostgREST 로 직접 조회하면서 `PGRST106: Invalid schema: private` 로 500 이 났습니다.
-- private 스키마는 PostgREST 에 노출되지 않으므로, 같은 해시 규칙을 쓰는 public 함수를 두고
-- Worker(service_role)만 실행하도록 권한을 좁힙니다.
--
-- 해시 규칙은 private.capture_guardian_signup_identity / public.stage_guardian_identity 와
-- 동일합니다: hmac-sha256(value, private.guardian_trial_settings.hash_key) → hex.
-- 다시 실행해도 안전합니다.

create or replace function public.check_guardian_trial(p_email text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, extensions
as $$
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

  select hash_key into v_hash_key from private.guardian_trial_settings where singleton = true;
  if v_hash_key is null then
    raise exception '무료 체험 보안 설정이 없습니다.';
  end if;

  v_email_hash := encode(extensions.hmac(convert_to(v_email, 'UTF8'), convert_to(v_hash_key, 'UTF8'), 'sha256'), 'hex');
  v_phone_hash := encode(extensions.hmac(convert_to(v_phone, 'UTF8'), convert_to(v_hash_key, 'UTF8'), 'sha256'), 'hex');

  -- 신청 예약(guardian_trial_applications)과 실제 체험 이력(guardian_trial_history)을 함께 봅니다.
  select
    exists (select 1 from private.guardian_trial_applications a where a.guardian_email_hash = v_email_hash)
    or exists (select 1 from private.guardian_trial_history h where h.guardian_email_hash = v_email_hash)
  into v_email_used;

  select
    exists (select 1 from private.guardian_trial_applications a where a.guardian_phone_hash = v_phone_hash)
    or exists (select 1 from private.guardian_trial_history h where h.guardian_phone_hash = v_phone_hash)
  into v_phone_used;

  return jsonb_build_object(
    'eligible', not (v_email_used or v_phone_used),
    'email_used', v_email_used,
    'phone_used', v_phone_used
  );
end;
$$;

create or replace function public.record_guardian_trial_application(p_email text, p_phone text, p_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, extensions
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_hash_key text;
  v_email_hash text;
  v_phone_hash text;
  v_rows integer := 0;
begin
  if v_email = '' or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    return jsonb_build_object('error', '보호자 이메일 형식이 올바르지 않습니다.');
  end if;
  if v_phone !~ '^01[016789][0-9]{7,8}$' then
    return jsonb_build_object('error', '휴대폰 번호 형식이 올바르지 않습니다.');
  end if;

  select hash_key into v_hash_key from private.guardian_trial_settings where singleton = true;
  if v_hash_key is null then
    raise exception '무료 체험 보안 설정이 없습니다.';
  end if;

  v_email_hash := encode(extensions.hmac(convert_to(v_email, 'UTF8'), convert_to(v_hash_key, 'UTF8'), 'sha256'), 'hex');
  v_phone_hash := encode(extensions.hmac(convert_to(v_phone, 'UTF8'), convert_to(v_hash_key, 'UTF8'), 'sha256'), 'hex');

  -- 이미 예약된 이메일·휴대폰이면 새 행을 만들지 않고 시각·회원 연결만 갱신합니다.
  update private.guardian_trial_applications
     set updated_at = now(),
         user_id = coalesce(p_user_id, user_id)
   where guardian_email_hash = v_email_hash
      or guardian_phone_hash = v_phone_hash;
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  insert into private.guardian_trial_applications (guardian_email_hash, guardian_phone_hash, user_id, status)
  values (v_email_hash, v_phone_hash, p_user_id, 'pending');
  return jsonb_build_object('ok', true, 'duplicate', false);
end;
$$;

-- Worker(service_role)만 실행할 수 있게 하고, 브라우저(anon/authenticated)에서는 막습니다.
revoke all on function public.check_guardian_trial(text, text) from public, anon, authenticated;
revoke all on function public.record_guardian_trial_application(text, text, uuid) from public, anon, authenticated;
grant execute on function public.check_guardian_trial(text, text) to service_role;
grant execute on function public.record_guardian_trial_application(text, text, uuid) to service_role;
