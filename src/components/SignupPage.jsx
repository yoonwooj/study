import { useEffect, useState } from 'react'
import { signUp, checkLoginId, authErrorMessage } from '../lib/auth.js'
import SchoolPicker from './SchoolPicker.jsx'
import KakaoLoginButton from './KakaoLoginButton.jsx'
import { GuardianConsentText } from './LegalContent.jsx'

const SIGNUP_DRAFT_KEY = 'study.signup-draft'

function readSignupDraft() {
  try {
    const draft = JSON.parse(window.localStorage.getItem(SIGNUP_DRAFT_KEY) || 'null')
    return draft && typeof draft === 'object' ? draft : {}
  } catch { return {} }
}

function saveSignupDraft(draft) {
  try { window.localStorage.setItem(SIGNUP_DRAFT_KEY, JSON.stringify(draft)) } catch {}
}

function AuthBrandHeader({ title, sub = '' }) {
  return (
    <header className="auth-header auth-header-signup">
      <div className="auth-brand-row">
        <picture className="auth-logo">
          <source srcSet="/daily20-logo-dark.png" media="(prefers-color-scheme: dark)" />
          <img src="/daily20-logo.png" alt="Step20" width="481" height="140" />
        </picture>
        <span className="auth-brand-divider" aria-hidden="true" />
        <h1 className="auth-title">{title}</h1>
      </div>
      {sub && <p className="auth-sub">{sub}</p>}
    </header>
  )
}

export default function SignupPage({ onLogin }) {
  const [email, setEmail] = useState(() => readSignupDraft().email || '')
  const [loginId, setLoginId] = useState(() => readSignupDraft().loginId || '')
  const [loginIdChecked, setLoginIdChecked] = useState(false)
  const [loginIdMessage, setLoginIdMessage] = useState('')
  const [checkingId, setCheckingId] = useState(false)
  const [phone, setPhone] = useState(() => readSignupDraft().phone || '')
  const [studentName, setStudentName] = useState(() => readSignupDraft().studentName || '')
  const [school, setSchool] = useState(() => readSignupDraft().school || null)
  const [grade, setGrade] = useState(() => readSignupDraft().grade || '3')
  const [familyPlan, setFamilyPlan] = useState(() => Boolean(readSignupDraft().familyPlan))
  const [extraChildren, setExtraChildren] = useState(() => Array.isArray(readSignupDraft().extraChildren) ? readSignupDraft().extraChildren : [])
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [agreed, setAgreed] = useState(() => Boolean(readSignupDraft().agreed))
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [emailConfirmation, setEmailConfirmation] = useState(false)

  useEffect(() => {
    saveSignupDraft({ email, loginId, phone, studentName, school, grade, familyPlan, extraChildren, agreed })
  }, [email, loginId, phone, studentName, school, grade, familyPlan, extraChildren, agreed])

  const phoneValid = /^01[016789]\d{7,8}$/.test(phone.replace(/[^0-9]/g, ''))
  const extraChildrenValid = !familyPlan || extraChildren.every((child) => child.name.trim() && child.school?.school_name && child.grade)
  const submitDisabled = !email || !loginIdChecked || !phoneValid || !studentName.trim() || !school?.school_name || password.length < 8 || password !== passwordConfirm || !extraChildrenValid || !agreed || loading
  const submitDisabledReason = loading ? '가입 정보를 확인하고 있습니다.' :
    !loginId ? '로그인 아이디를 입력해 주세요.' :
    !loginIdChecked ? '로그인 아이디 입력 후 [중복 확인]을 눌러 주세요.' :
    !email ? '보호자 이메일을 입력해 주세요.' :
    password.length < 8 ? '비밀번호를 8자 이상 입력해 주세요.' :
    password !== passwordConfirm ? '비밀번호 확인이 일치하지 않습니다.' :
    !phoneValid ? '보호자 휴대폰 번호를 확인해 주세요.' :
    !studentName.trim() ? '자녀 이름을 입력해 주세요.' :
    !school?.school_name ? '학교 검색 후 목록에서 학교를 선택해 주세요.' :
    !extraChildrenValid ? '추가 자녀의 이름·학교·학년을 모두 입력해 주세요.' :
    !agreed ? '필수 약관에 동의해 주세요.' : ''

  const verifyLoginId = async () => {
    setLoginIdMessage('')
    if (!/^[a-z][a-z0-9]{3,15}$/.test(loginId)) return setLoginIdMessage('영문 소문자로 시작하는 4~16자의 영문 소문자·숫자 조합으로 입력해 주세요.')
    setCheckingId(true)
    try {
      const result = await checkLoginId(loginId)
      setLoginIdChecked(result.available === true)
      setLoginIdMessage(result.available ? '사용할 수 있는 아이디입니다.' : '이미 사용 중인 아이디입니다.')
    } catch (error) { setLoginIdChecked(false); setLoginIdMessage(error.message || '중복 확인에 실패했습니다.') }
    finally { setCheckingId(false) }
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!/^[a-z][a-z0-9]{3,15}$/.test(loginId) || !loginIdChecked) return setError('로그인 아이디 중복 확인을 완료해 주세요.')
    if (!/^01[016789]\d{7,8}$/.test(phone.replace(/[^0-9]/g, ''))) return setError('보호자 휴대폰 번호를 정확히 입력해 주세요.')
    if (!studentName.trim() || !school?.school_name) return setError('자녀 이름과 학교를 입력해 주세요.')
    if (familyPlan && extraChildren.some((child) => !child.name.trim() || !child.school?.school_name || !child.grade)) return setError('추가 자녀의 이름·학교·학년을 모두 입력해 주세요.')
    if (password !== passwordConfirm) return setError('비밀번호가 서로 일치하지 않습니다.')
    if (!agreed) return setError('서비스 이용 및 개인정보 처리에 동의해 주세요.')
    setLoading(true)
    saveSignupDraft({ email, loginId, phone, studentName, school, grade, familyPlan, extraChildren, agreed })
    try {
      try {
        window.sessionStorage.setItem('study.pending-guardian-phone', phone.replace(/[^0-9]/g, ''))
        window.sessionStorage.setItem('study.pending-student-name', studentName.trim())
        window.sessionStorage.setItem('study.pending-school-name', school.school_name)
        window.sessionStorage.setItem('study.pending-grade', grade)
      } catch {}
      const result = await signUp(email, password, loginId, 'member', { student_name: studentName.trim(), school_name: school.school_name, school_code: school.sd_schul_code, education_office: school.atpt_ofcdc_sc_nm, grade, is_family: familyPlan, family_children: familyPlan ? extraChildren.map((child) => ({ student_name: child.name.trim(), school_name: child.school.school_name, school_code: child.school.sd_schul_code, education_office: child.school.atpt_ofcdc_sc_nm, grade: Number(child.grade) })) : [] })
      if (result.session) {
        try { window.localStorage.removeItem(SIGNUP_DRAFT_KEY) } catch {}
        await onLogin({ session: result.session, user: result.session.user.email })
        window.location.replace('/payment?mode=member')
      } else {
        setEmailConfirmation(true)
      }
    } catch (e) {
      setError(authErrorMessage(e.message) || '회원가입에 실패했습니다.')
    } finally {
      setLoading(false)
    }
  }

  if (emailConfirmation) {
    return (
      <div className="app login auth-v3" data-subject="kor">
        <main className="page signup-page">
          <AuthBrandHeader title="이메일을 확인해 주세요" sub="보호자 계정 등록이 접수되었습니다." />
          <section className="card login-form signup-card signup-confirm-card">
            <div className="signup-success-icon" aria-hidden="true">✉</div>
            <h2>인증 메일을 보냈어요</h2>
            <p className="sub"><strong>{email}</strong> 주소로 발송된 인증 링크를 눌러 가입을 완료해 주세요.</p>
            <p className="signup-note">이메일 인증을 완료한 뒤 로그인해 주세요. 입력한 보호자·자녀 정보는 그대로 저장되며, 2주 무료 체험은 무료 체험 신청 화면에서 별도로 신청할 수 있습니다.</p>
            <a className="btn block signup-link" href="/login">로그인 화면으로 이동</a>
          </section>
        </main>
      </div>
    )
  }

  return (
    <div className="app login auth-v3" data-subject="kor">
      <main className="page signup-page">
        <AuthBrandHeader
          title="보호자 회원가입"
          sub="보호자와 자녀 정보를 한 번에 입력하고 계정을 만들어 주세요."
        />

        <form className="card login-form signup-card auth-card" onSubmit={submit}>
          <KakaoLoginButton intent="signup" label="카카오로 가입하기" hint="카카오 계정으로 가입하면 자녀 정보는 다음 화면에서 한 번만 입력해요." />
          <div className="oauth-divider signup-grid-full" role="separator" aria-label="이메일로 가입"><span>또는 이메일로 직접 입력</span></div>
          <div className="signup-section-title signup-grid-full">
            <span>01</span><div><strong>보호자 정보</strong><small>로그인 정보와 보호자 연락처를 입력해 주세요.</small></div>
          </div>
          <div className="signup-form-grid">
            <div className="field signup-grid-full">로그인 아이디
              <div className="id-check-row"><input type="text" value={loginId} onChange={(e) => { setLoginId(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0,16)); setLoginIdChecked(false); setLoginIdMessage(''); setError('') }} autoComplete="username" placeholder="예: parent123" maxLength={16} required /><button type="button" className="id-check-button" onClick={verifyLoginId} disabled={checkingId || !loginId}>{checkingId ? '확인 중' : '중복 확인'}</button></div>
              {loginIdMessage && <small className={loginIdChecked ? 'id-check-ok' : 'id-check-message'} role="status">{loginIdMessage}</small>}
              <small className="id-help">영문 소문자로 시작하는 4~16자, 영문 소문자와 숫자만 사용</small>
            </div>
            <label className="field signup-grid-full">보호자 이메일
              <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setError('') }} autoComplete="email" autoCapitalize="none" placeholder="parent@example.com" required />
            </label>
            <label className="field">비밀번호
              <input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} autoComplete="new-password" minLength={8} placeholder="8자 이상 입력" required />
            </label>
            <label className="field">비밀번호 확인
              <input type="password" value={passwordConfirm} onChange={(e) => { setPasswordConfirm(e.target.value); setError('') }} autoComplete="new-password" minLength={8} placeholder="비밀번호를 한 번 더 입력" required />
            </label>
            <label className="field signup-grid-full">보호자 휴대폰 번호
              <input type="tel" inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => { setPhone(e.target.value.replace(/[^0-9-]/g, '').slice(0, 13)); setError('') }} placeholder="010-0000-0000" required />
            </label>
          </div>

          <div className="signup-divider" />
          <div className="signup-section-title signup-grid-full">
            <span>02</span><div><strong>자녀 정보</strong><small>학습에 사용할 자녀의 정보를 입력해 주세요.</small></div>
          </div>
          <div className="signup-form-grid">
            <label className="field">학생 이름
              <input type="text" value={studentName} onChange={(e) => { setStudentName(e.target.value.slice(0, 20)); setError('') }} autoComplete="off" placeholder="학생 이름" maxLength={20} required />
            </label>
            <label className="field">현재 학년
              <select value={grade} onChange={(e) => { setGrade(e.target.value); setError('') }}>
                {[1, 2, 3, 4, 5, 6].map((g) => <option key={g} value={g}>{g}학년</option>)}
              </select>
            </label>
            <div className="field signup-grid-full"><SchoolPicker value={school} onChange={(value) => { setSchool(value); setError('') }} /></div>
          </div>

          <div className="family-plan-option signup-grid-full">
            <label className="signup-consent family-plan-check">
              <input type="checkbox" checked={familyPlan} onChange={(e) => { setFamilyPlan(e.target.checked); if (!e.target.checked) setExtraChildren([]); setError('') }} />
              <span><strong>패밀리 요금제</strong><br />월 7,900원으로 자녀 최대 3명까지 이용할 수 있어요.</span>
            </label>
            {familyPlan && (
              <div className="family-children-list">
                {extraChildren.map((child, index) => (
                  <section className="family-child-card" key={index}>
                    <div className="family-child-heading"><strong>추가 자녀 {index + 2}</strong><button type="button" onClick={() => setExtraChildren((prev) => prev.filter((_, i) => i !== index))}>삭제</button></div>
                    <div className="signup-form-grid">
                      <label className="field">학생 이름
                        <input value={child.name} onChange={(e) => setExtraChildren((prev) => prev.map((item, i) => i === index ? { ...item, name: e.target.value.slice(0,20) } : item))} maxLength={20} placeholder="학생 이름" />
                      </label>
                      <label className="field">현재 학년
                        <select value={child.grade} onChange={(e) => setExtraChildren((prev) => prev.map((item, i) => i === index ? { ...item, grade: e.target.value } : item))}>
                          <option value="">학년 선택</option>
                          {[1,2,3,4,5,6].map((g) => <option key={g} value={g}>{g}학년</option>)}
                        </select>
                      </label>
                      <div className="field signup-grid-full"><SchoolPicker value={child.school} onChange={(schoolValue) => setExtraChildren((prev) => prev.map((item, i) => i === index ? { ...item, school: schoolValue } : item))} /></div>
                    </div>
                  </section>
                ))}
                {extraChildren.length < 2 && <button className="btn family-add-child" type="button" onClick={() => setExtraChildren((prev) => [...prev, { name: '', school: null, grade: '3' }])}>+ 자녀 추가</button>}
              </div>
            )}
          </div>

          <label className="signup-consent">
            <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setError('') }} />
            <span><GuardianConsentText mode="signup" /></span>
          </label>
          <p className="signup-note">무료 체험은 상단의 2주 체험 메뉴에서 별도로 신청할 수 있습니다.</p>
          {error && <p className="err" role="alert">{error}</p>}
          <button className="btn block signup-submit" type="submit" disabled={submitDisabled}>
            {loading ? '가입 처리 중…' : '회원가입'}
          </button>
          {submitDisabledReason && <small className="signup-note" role="status">{submitDisabledReason}</small>}
        </form>
      </main>
    </div>
  )
}
