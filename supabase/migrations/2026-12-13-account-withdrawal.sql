-- 회원탈퇴(보호자 본인 요청) 시 개인정보를 파기하고, 무료 체험 중복 방지용 단방향 해시만 남깁니다.
-- 2026-12-13 Supabase SQL Editor에서 실행해 적용했습니다. 다시 실행해도 안전합니다.
--
-- public 스키마의 회원·자녀·학습·오답·이용권 테이블은 auth.users를 ON DELETE CASCADE로
-- 참조하므로, Worker가 마지막에 Supabase Auth 사용자를 삭제하면 함께 삭제됩니다.
-- 이 함수는 Auth 사용자 삭제 전에 private 스키마에 남는 개인정보를 정리합니다.

-- 탈퇴 후에는 체험 이력의 복원 가능한 휴대폰 암호문을 지울 수 있도록 NULL을 허용합니다.
-- (중복 방지에 쓰는 guardian_email_hash·guardian_phone_hash는 그대로 유지)
alter table private.guardian_trial_history alter column phone_encrypted drop not null;

create or replace function public.withdraw_account_data(p_user_id uuid, p_email text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_recovery integer := 0;
  v_signup integer := 0;
  v_login_ids integer := 0;
  v_trials integer := 0;
  v_applications integer := 0;
begin
  if p_user_id is null then
    raise exception '사용자 식별 정보가 없습니다.';
  end if;

  -- 관리자 계정은 실수로 지우지 않도록 데이터 정리 단계에서도 한 번 더 막습니다.
  if exists (select 1 from public.admin_users a where a.user_id = p_user_id)
     or exists (
       select 1 from auth.users u
       where u.id = p_user_id and coalesce(u.raw_app_meta_data->>'role', '') = 'admin'
     ) then
    raise exception '관리자 계정은 탈퇴할 수 없습니다.';
  end if;

  -- 비밀번호 찾기 복구 코드 해시
  delete from private.account_recovery_codes where user_id = p_user_id;
  get diagnostics v_recovery = row_count;

  -- 무료 체험 등록 단계에서 잠시 보관하던 이메일·휴대폰 정보(암호문 포함)
  delete from private.guardian_signup_identity where user_id = p_user_id;
  get diagnostics v_signup = row_count;

  -- 로그인 아이디 예약(아이디·이메일). 가입 직후 예약 행은 user_id가 비어 있을 수 있어 이메일로도 지웁니다.
  delete from private.guardian_login_ids
   where user_id = p_user_id
      or (p_email is not null and lower(email) = lower(p_email));
  get diagnostics v_login_ids = row_count;

  -- 무료 체험 중복 방지용 해시 행은 유지하고, 복원 가능한 휴대폰 암호문만 삭제합니다.
  update private.guardian_trial_history
     set phone_encrypted = null
   where first_user_id = p_user_id;
  get diagnostics v_trials = row_count;

  -- 이메일·휴대폰 단방향 해시는 유지하고, 회원 식별자 연결만 끊습니다.
  update private.guardian_trial_applications
     set user_id = null, updated_at = now()
   where user_id = p_user_id;
  get diagnostics v_applications = row_count;

  return jsonb_build_object(
    'ok', true,
    'account_recovery_codes', v_recovery,
    'guardian_signup_identity', v_signup,
    'guardian_login_ids', v_login_ids,
    'guardian_trial_history', v_trials,
    'guardian_trial_applications', v_applications
  );
end;
$$;

-- 회원이 다른 사람의 user_id로 호출할 수 없도록 service_role만 실행할 수 있게 합니다.
revoke all on function public.withdraw_account_data(uuid, text) from public;
revoke all on function public.withdraw_account_data(uuid, text) from anon;
revoke all on function public.withdraw_account_data(uuid, text) from authenticated;
grant execute on function public.withdraw_account_data(uuid, text) to service_role;

-- student_wrong_notes는 2026-12-12에 FK 없이 만들어져 Auth 사용자 삭제가 전파되지 않았습니다.
-- 탈퇴한 계정의 오답노트가 남지 않도록 Auth 사용자 FK(ON DELETE CASCADE)를 붙입니다.
-- 먼저 이미 삭제된 계정의 고아 행을 정리합니다.
delete from public.student_wrong_notes n
 where not exists (select 1 from auth.users u where u.id = n.user_id);

alter table public.student_wrong_notes
  add constraint student_wrong_notes_user_fk
  foreign key (user_id) references auth.users(id) on delete cascade;

