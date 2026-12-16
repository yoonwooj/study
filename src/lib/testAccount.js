// 테스트 계정(test0101~test0602, 1~6학년 각 2개)만 메뉴에 「🔄 단원·장 리셋」 버튼을 보여 줍니다.
// 화면에서 숨기는 것과 별개로 Worker(reset_range)가 서버에서 다시 확인하므로,
// 일반 회원이나 다른 테스트 계정(test01 등)은 버튼이 보이지 않고 API도 403으로 거절됩니다.
const RANGE_RESET_LOGIN_ID = /^test0[1-6]0[12]$/

export function canResetTestRange(auth) {
  const loginId = String(auth?.user?.user_metadata?.login_id || '').trim().toLowerCase()
  if (RANGE_RESET_LOGIN_ID.test(loginId)) return true
  // 로그인 아이디 메타데이터가 없는 예전 계정은 테스트 계정 이메일(test0101@step20.test)로 확인합니다.
  const email = String(auth?.user?.email || '').trim().toLowerCase()
  const local = email.endsWith('@step20.test') ? email.slice(0, -'@step20.test'.length) : ''
  return RANGE_RESET_LOGIN_ID.test(local)
}
