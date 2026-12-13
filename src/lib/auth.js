const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

function config() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Supabase 환경변수가 설정되지 않았습니다.')
}
async function usernameAuth(body, accessToken = '') {
  config()
  const response = await fetch(`${SUPABASE_URL}/functions/v1/username-auth`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.')
  return data
}
export async function checkLoginId(loginId) {
  return usernameAuth({ action: 'check_login_id', login_id: String(loginId).trim().toLowerCase() })
}
export async function reserveLoginId(loginId, email, accessToken = '') {
  return usernameAuth({ action: 'reserve_login_id', login_id: String(loginId).trim().toLowerCase(), email: String(email).trim().toLowerCase() }, accessToken)
}
export async function checkTrialEligibility(email, phone) {
  return trialRequest({ action: 'check', email, phone })
}
export async function recordTrialApplication(email, phone, accessToken = '') {
  return trialRequest({ action: 'record', email, phone }, accessToken)
}
// 무료 체험 신청 이력 확인·기록은 Worker(/api/trial)가 public 스키마 RPC로 처리합니다.
// (private 스키마는 PostgREST에 노출되지 않아 Edge Function 직접 조회가 500으로 실패했습니다.)
async function trialRequest(body, accessToken = '') {
  const response = await fetch('/api/trial', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || '체험 신청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  return data
}
// Supabase Auth 가 돌려주는 영문 에러를 화면에 보여 줄 한국어 안내로 바꿉니다.
export function authErrorMessage(message) {
  const text = String(message || '')
  if (/already registered|user already exists|already been registered|email address.*already/i.test(text)) {
    return '이미 가입된 이메일입니다. 로그인 화면에서 로그인하거나 아이디·비밀번호 찾기를 이용해 주세요.'
  }
  if (/over_email_send_rate_limit|email rate limit exceeded|rate limit/i.test(text)) {
    return '잠시 요청이 많아 인증 메일 발송이 지연되고 있습니다. 몇 분 뒤 다시 시도해 주세요.'
  }
  return text
}

async function authRequest(path, body) {
  config()
  const response = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, { method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.msg || data.message || data.error_description || data.error || '인증 요청에 실패했습니다.')
    error.status = response.status
    throw error
  }
  return data
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function createRecoveryCode() {
  const bytes = new Uint8Array(20)
  window.crypto.getRandomValues(bytes)
  let bits = 0, value = 0, output = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) { bits -= 5; output += RECOVERY_ALPHABET[(value >> bits) & 31] }
  }
  if (bits > 0) output += RECOVERY_ALPHABET[(value << (5 - bits)) & 31]
  return output.match(/.{1,4}/g).join('-')
}
export async function hashRecoveryCode(code) {
  const normalized = String(code || '').toUpperCase().replace(/[^A-Z2-9]/g, '')
  if (normalized.length !== 32) throw new Error('복구 코드 32자를 정확히 입력해 주세요.')
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
export async function saveMyRecoveryCode(accessToken, codeHash) {
  config()
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/set_my_recovery_code`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_code_hash: codeHash }),
  })
  const data = await response.json().catch(() => false)
  if (!response.ok || data !== true) throw new Error('복구 코드를 저장하지 못했습니다. 다시 시도해 주세요.')
  return true
}
export async function findIdByRecoveryCode(code) {
  config()
  const codeHash = await hashRecoveryCode(code)
  const response = await fetch('/api/find-id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code_hash: codeHash }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || '아이디 조회를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  return typeof data.email === 'string' ? data.email : null
}

/* ── 카카오 OAuth 로그인 ───────────────────────────────────────
   Supabase Auth의 OAuth authorize 엔드포인트를 PKCE(S256) 방식으로 호출합니다.
   카카오 로그인 → Supabase 콜백 → /auth/callback?code=... 로 돌아오면
   저장해 둔 code_verifier로 세션을 교환합니다. */
const KAKAO_FLOW_KEY = 'study.kakao-oauth-flow'

export function kakaoRedirectUrl() {
  return `${window.location.origin}/auth/callback`
}

function base64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function readKakaoFlow() {
  try {
    const raw = window.sessionStorage.getItem(KAKAO_FLOW_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && parsed.verifier ? parsed : null
  } catch { return null }
}

function clearKakaoFlow() {
  try { window.sessionStorage.removeItem(KAKAO_FLOW_KEY) } catch { /* 저장소 제한 환경 무시 */ }
}

// 로그인 화면에서 호출: PKCE verifier를 만들어 보관하고 카카오 인증 화면으로 이동합니다.
// intent는 로그인이 끝난 뒤 돌아갈 의도(login·signup·trial)를 담아 추가 정보 입력 기본값으로 씁니다.
export async function startKakaoLogin(intent = 'login') {
  config()
  if (!window.crypto?.subtle || !window.crypto?.getRandomValues) {
    throw new Error('보안 연결(https)에서만 카카오 로그인을 사용할 수 있습니다.')
  }
  // Supabase 프로젝트에서 카카오 Provider가 꺼져 있으면 인증 화면 대신 안내 문구를 보여 줍니다.
  const settings = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
  if (settings?.external && settings.external.kakao === false) {
    throw new Error('카카오 로그인이 아직 준비되지 않았습니다. 이메일로 로그인하거나 잠시 후 다시 시도해 주세요.')
  }
  const verifierBytes = new Uint8Array(32)
  window.crypto.getRandomValues(verifierBytes)
  const verifier = base64Url(verifierBytes)
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = base64Url(new Uint8Array(digest))
  try {
    window.sessionStorage.setItem(KAKAO_FLOW_KEY, JSON.stringify({ verifier, intent, startedAt: Date.now() }))
  } catch {
    throw new Error('로그인 정보를 저장하지 못했습니다. 브라우저의 저장 공간을 확인한 뒤 다시 시도해 주세요.')
  }
  const params = new URLSearchParams({
    provider: 'kakao',
    redirect_to: kakaoRedirectUrl(),
    code_challenge: challenge,
    code_challenge_method: 's256',
  })
  window.location.assign(`${SUPABASE_URL}/auth/v1/authorize?${params.toString()}`)
}

const KAKAO_ERROR_MESSAGES = {
  access_denied: '카카오 로그인이 취소되었습니다. 다시 시도해 주세요.',
  provider_email_needs_verification: '카카오 계정의 이메일 인증이 필요합니다. 카카오 계정 설정에서 이메일을 인증한 뒤 다시 시도해 주세요.',
  email_not_confirmed: '이메일 인증이 필요합니다. 카카오 계정의 이메일을 인증한 뒤 다시 시도해 주세요.',
  bad_oauth_state: '로그인 요청이 만료되었습니다. 처음부터 다시 시도해 주세요.',
  bad_code_verifier: '로그인 요청 정보가 일치하지 않습니다. 처음부터 다시 시도해 주세요.',
}

function redirect(target) {
  try { window.history.replaceState({}, document.title, target) } catch { /* 무시 */ }
}

function kakaoErrorMessage(params) {
  const code = params.get('error') || params.get('error_code') || ''
  const description = params.get('error_description') || ''
  const mapped = KAKAO_ERROR_MESSAGES[code]
  if (mapped) return mapped
  if (description) return `카카오 로그인에 실패했습니다. (${description.replace(/\+/g, ' ')})`
  if (code) return `카카오 로그인에 실패했습니다. (${code})`
  return ''
}

// /auth/callback 뿐 아니라, Supabase의 Redirect URL 허용 목록이 아직 준비되지 않아
// Site URL('/')로 돌아온 경우에도 이 탭에서 카카오 로그인을 시작했다면 콜백으로 처리합니다.
export function isKakaoCallbackUrl() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/'
  if (path === '/auth/callback') return true
  const query = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return Boolean(readKakaoFlow()) && (query.has('code') || hash.has('access_token'))
}

// /auth/callback에서 호출: 코드(또는 implicit 해시)를 세션으로 바꾸고 기존 로그인과 같은
// student-session/claim 단계까지 마칩니다. 아직 자녀·보호자 정보가 없는 신규 회원이면
// needsProfile=true 로 돌려주어 추가 정보 입력 화면으로 이어집니다.
export async function completeKakaoLogin() {
  config()
  const url = new URL(window.location.href)
  const query = url.searchParams
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
  const flow = readKakaoFlow()

  const errorMessage = kakaoErrorMessage(query) || kakaoErrorMessage(hash)
  if (errorMessage) {
    redirect('/auth/callback')
    clearKakaoFlow()
    throw new Error(errorMessage)
  }

  let session = null
  const code = query.get('code')
  if (code) {
    const verifier = flow?.verifier
    if (!verifier) {
      redirect('/auth/callback')
      throw new Error('카카오 로그인 요청 정보를 찾지 못했습니다. 같은 브라우저에서 다시 시도해 주세요.')
    }
    let data
    try {
      data = await authRequest('token?grant_type=pkce', { auth_code: code, code_verifier: verifier })
    } catch (error) {
      redirect('/auth/callback')
      clearKakaoFlow()
      throw new Error(error.message || '카카오 로그인 세션을 만들지 못했습니다.')
    }
    session = normalizeSession(data)
  } else {
    // Supabase 프로젝트가 implicit 흐름으로 돌려준 경우(#access_token=...)도 받아 줍니다.
    const accessToken = hash.get('access_token')
    const refreshToken = hash.get('refresh_token')
    if (!accessToken || !refreshToken) {
      redirect('/auth/callback')
      throw new Error('카카오 로그인 결과를 확인하지 못했습니다. 다시 시도해 주세요.')
    }
    const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}` },
    })
    const user = await userResponse.json().catch(() => null)
    if (!userResponse.ok || !user?.id) {
      redirect('/auth/callback')
      throw new Error('카카오 로그인 사용자 정보를 확인하지 못했습니다. 다시 시도해 주세요.')
    }
    session = {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_at: Number(hash.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(hash.get('expires_in') || 3600),
      user,
    }
  }

  clearKakaoFlow()
  const access = await sessionAction(session.access_token, 'claim')
  const safeSession = stripGuardianPhone(session)
  const profile = access.profile || null
  const intent = flow?.intent || 'login'
  redirect('/')
  return {
    session: {
      ...safeSession,
      profile,
      students: access.students || [],
      subscription: access.subscription || null,
      provider: 'kakao',
    },
    needsProfile: !profile?.grade || !session.user?.user_metadata?.login_id,
    intent,
  }
}

async function updateAccountMetadata(accessToken, data) {
  config()
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(body.msg || body.message || body.error_description || '계정 정보를 저장하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return body
}

// 카카오로 처음 들어온 보호자 계정에 보호자 유형과 자녀 정보를 계정 메타데이터에 기록합니다.
// student-session의 claim/complete_trial이 이 값을 기준으로 member_profiles를 만듭니다.
export async function saveKakaoGuardianCredentials(accessToken, loginId, password) {
  const normalizedLoginId = String(loginId || '').trim().toLowerCase()
  if (!/^[a-z][a-z0-9]{3,15}$/.test(normalizedLoginId)) throw new Error('로그인 아이디 형식이 올바르지 않습니다.')
  await updateAccountMetadata(accessToken, { login_id: normalizedLoginId, account_type: 'guardian' })
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.msg || body.message || body.error_description || '학생 로그인 비밀번호를 저장하지 못했습니다.')
  return body
}

export async function saveKakaoGuardianProfile(accessToken, { studentName, schoolName, schoolCode, educationOffice, grade, mode }) {
  return updateAccountMetadata(accessToken, {
    account_type: 'guardian',
    signup_mode: mode === 'trial' ? 'trial' : 'member',
    student_name: studentName,
    school_name: schoolName,
    school_code: schoolCode || null,
    education_office: educationOffice || null,
    grade: Number(grade),
  })
}

function normalizeSession(data) {
  if (!data?.access_token || !data?.refresh_token || !data?.user) throw new Error('로그인 세션을 만들지 못했습니다.')
  return { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600), user: data.user }
}
function stripGuardianPhone(session) {
  const metadata = session?.user?.user_metadata
  if (!metadata || !Object.prototype.hasOwnProperty.call(metadata, 'guardian_phone')) return session
  const { guardian_phone: _phone, ...safeMetadata } = metadata
  return { ...session, user: { ...session.user, user_metadata: safeMetadata } }
}
function getDeviceId() {
  let id = window.localStorage.getItem('study_device_id')
  if (!id) {
    id = window.crypto.randomUUID()
    window.localStorage.setItem('study_device_id', id)
  }
  return id
}

async function sessionAction(accessToken, action, extra = {}) {
  config()
  const response = await fetch(`${SUPABASE_URL}/functions/v1/student-session`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, device_id: getDeviceId(), ...extra }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || '기기 로그인 확인에 실패했습니다.')
    error.status = response.status
    throw error
  }
  return data
}
export async function requestPasswordReset(email) {
  config()
  const redirectTo = `${window.location.origin}/reset-password`
  const response = await fetch(`${SUPABASE_URL}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(email).trim() }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.msg || data.message || data.error_description || '재설정 메일을 요청하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return true
}

export async function requestIdLookupLink(email) {
  config()
  const redirectTo = `${window.location.origin}/find-id`
  const response = await fetch(`${SUPABASE_URL}/auth/v1/otp?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(email).trim().toLowerCase(), create_user: false }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.msg || data.message || data.error_description || '확인 메일을 요청하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return true
}

export async function readLoginIdFromMagicLink() {
  config()
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const accessToken = params.get('access_token')
  if (params.get('type') !== 'magiclink' || !accessToken) return null

  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}` },
  })
  const user = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error('이메일 인증을 확인하지 못했습니다. 메일의 링크를 다시 열어 주세요.')

  // 아이디 확인에 사용한 임시 인증 세션은 바로 폐기합니다.
  await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}` },
  }).catch(() => {})
  window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`)

  const loginId = user?.user_metadata?.login_id
  if (!loginId) throw new Error('이 계정에서 로그인 아이디를 찾지 못했습니다. 가입 이메일로 로그인해 주세요.')
  return String(loginId)
}

export async function signIn(identifier, password) {
  const value = String(identifier).trim()
  const data = value.includes('@')
    ? await authRequest('token?grant_type=password', { email: value, password })
    : await usernameAuth({ action: 'login', login_id: value.toLowerCase(), password })
  const session = normalizeSession(data.session || data)
  const access = await sessionAction(session.access_token, 'claim')
  const safeSession = stripGuardianPhone(session)
  return { ...safeSession, profile: access.profile || null, students: access.students || [], subscription: access.subscription || null, is_test_account: access.is_test_account === true }
}
export async function signUp(email, password, loginId = '', signupMode = 'member', profile = {}) {
  const normalizedEmail = String(email).trim().toLowerCase()
  const normalizedLoginId = String(loginId).trim().toLowerCase()
  const redirect = encodeURIComponent(window.location.origin)
  let data
  try {
    data = await authRequest(`signup?redirect_to=${redirect}`, {
      email: normalizedEmail,
      password,
      data: { account_type: 'guardian', signup_mode: signupMode, ...(normalizedLoginId ? { login_id: normalizedLoginId } : {}), ...(profile?.student_name ? { student_name: profile.student_name } : {}), ...(profile?.school_name ? { school_name: profile.school_name } : {}), ...(profile?.school_code ? { school_code: profile.school_code } : {}), ...(profile?.education_office ? { education_office: profile.education_office } : {}), ...(profile?.grade ? { grade: Number(profile.grade) } : {}), ...(profile?.is_family ? { is_family: true, family_children: Array.isArray(profile.family_children) ? profile.family_children.slice(0, 2) : [] } : { is_family: false, family_children: [] }) },
    })
  } catch (error) {
    throw error
  }
  if (normalizedLoginId) await reserveLoginId(normalizedLoginId, normalizedEmail)
  if (!data.session) return { needsEmailConfirmation: true }
  const session = normalizeSession(data.session)
  const access = await sessionAction(session.access_token, 'claim')
  const safeSession = stripGuardianPhone(session)
  return { session: { ...safeSession, profile: access.profile || null, students: access.students || [], subscription: access.subscription || null } }
}
let refreshPromise = null
export async function refreshSessionIfNeeded(session) {
  if (!session?.refresh_token) throw new Error('로그인 세션이 없습니다.')
  if (Number(session.expires_at || 0) > Math.floor(Date.now() / 1000) + 120) return session
  if (!refreshPromise) {
    refreshPromise = authRequest('token?grant_type=refresh_token', { refresh_token: session.refresh_token }).then(normalizeSession).finally(() => { refreshPromise = null })
  }
  return refreshPromise
}
export async function checkStudentSession(accessToken) {
  return (await sessionAction(accessToken, 'check')).active === true
}
export async function releaseStudentSession(accessToken) {
  if (!accessToken) return
  try { await sessionAction(accessToken, 'release') } catch { /* 네트워크 오류여도 로컬 로그아웃은 진행 */ }
}

export async function completeTrialSetup(accessToken, profile) {
  return sessionAction(accessToken, 'complete_trial', profile)
}


export async function searchSchools(query, regionCode) {
  config()
  const response = await fetch(`${SUPABASE_URL}/functions/v1/search-schools`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: String(query || '').trim(), region_code: String(regionCode || '') }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || '학교 검색에 실패했습니다.')
  return Array.isArray(data.schools) ? data.schools : []
}

export async function refreshGuardianProfiles(accessToken) {
  return sessionAction(accessToken, 'claim')
}
