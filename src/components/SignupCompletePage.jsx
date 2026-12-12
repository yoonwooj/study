import { useState } from 'react'
import { checkLoginId, reserveLoginId, completeTrialSetup, refreshGuardianProfiles, saveKakaoGuardianCredentials, saveKakaoGuardianProfile } from '../lib/auth.js'
import SchoolPicker from './SchoolPicker.jsx'

const GRADES = [1, 2, 3, 4, 5, 6]

function friendlyError(error) {
  const message = error?.message || '정보를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.'
  if (message.includes('이메일 인증')) {
    return '카카오 계정의 이메일 인증이 확인되지 않았습니다. 카카오 계정에서 이메일을 인증한 뒤 다시 시도해 주세요.'
  }
  if (message.includes('이미 무료 체험')) return message
  if (error?.status === 409) return message
  return message
}

// 카카오로 처음 로그인한 보호자가 보호자·자녀 정보를 한 번만 입력하는 화면.
// 기존 TrialPage/PaymentPage와 같은 항목(휴대폰·자녀 이름·학교·학년)에
// 체험/정식 모드 선택을 더하고, student-session의 기존 등록 단계를 그대로 사용합니다.
export default function SignupCompletePage({ auth, onComplete, onSwitchAccount, defaultMode = 'trial' }) {
  const [phone, setPhone] = useState('')
  const [loginId, setLoginId] = useState(() => auth?.user?.user_metadata?.login_id || '')
  const [loginIdChecked, setLoginIdChecked] = useState(() => Boolean(auth?.user?.user_metadata?.login_id))
  const [loginIdMessage, setLoginIdMessage] = useState('')
  const [checkingId, setCheckingId] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [studentName, setStudentName] = useState(() => auth?.user?.user_metadata?.student_name || '')
  const [school, setSchool] = useState(null)
  const [grade, setGrade] = useState(() => String(auth?.user?.user_metadata?.grade || 3))
  const [mode, setMode] = useState(defaultMode === 'member' ? 'member' : 'trial')
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const accountLabel = auth?.user?.email && !String(auth.user.email).includes('@kakao.')
    ? auth.user.email
    : (auth?.user?.user_metadata?.name || auth?.user?.user_metadata?.full_name || '카카오 계정')

  const verifyLoginId = async () => {
    setLoginIdMessage('')
    if (!/^[a-z][a-z0-9]{3,15}$/.test(loginId)) return setLoginIdMessage('영문 소문자로 시작하는 4~16자의 영문 소문자·숫자 조합으로 입력해 주세요.')
    setCheckingId(true)
    try {
      const result = await checkLoginId(loginId)
      setLoginIdChecked(result.available === true)
      setLoginIdMessage(result.available ? '사용할 수 있는 아이디입니다.' : '이미 사용 중인 아이디입니다.')
    } catch (e) {
      setLoginIdChecked(false)
      setLoginIdMessage(e.message || '아이디 중복 확인에 실패했습니다.')
    } finally { setCheckingId(false) }
  }

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    const normalizedPhone = phone.replace(/[^0-9]/g, '')
    if (!/^[a-z][a-z0-9]{3,15}$/.test(loginId) || !loginIdChecked) return setError('학생 로그인 아이디 중복 확인을 완료해 주세요.')
    if (password.length < 8) return setError('학생 로그인 비밀번호는 8자 이상 입력해 주세요.')
    if (password !== passwordConfirm) return setError('비밀번호가 서로 일치하지 않습니다.')
    if (!/^01[016789]\d{7,8}$/.test(normalizedPhone)) return setError('보호자 휴대폰 번호를 정확히 입력해 주세요.')
    if (!studentName.trim()) return setError('자녀 이름을 입력해 주세요.')
    if (!school?.school_name) return setError('학교 검색으로 자녀의 학교를 선택해 주세요.')
    if (!agreed) return setError('서비스 이용 및 개인정보 수집·이용에 동의해 주세요.')

    setLoading(true)
    try {
      await reserveLoginId(loginId, auth.user.email, auth.access_token)
      await saveKakaoGuardianCredentials(auth.access_token, loginId, password)
      await saveKakaoGuardianProfile(auth.access_token, {
        studentName: studentName.trim(),
        schoolName: school.school_name,
        schoolCode: school.sd_schul_code,
        educationOffice: school.atpt_ofcdc_sc_nm,
        grade,
        mode,
      })

      if (mode === 'trial') {
        const trial = await completeTrialSetup(auth.access_token, {
          guardian_phone: normalizedPhone,
          student_name: studentName.trim(),
          school_name: school.school_name,
          grade: Number(grade),
        })
        let refreshed = null
        try { refreshed = await refreshGuardianProfiles(auth.access_token) } catch { /* 체험 응답만으로도 진행 */ }
        onComplete({
          profile: refreshed?.profile || trial?.profile || { grade: Number(grade), display_name: studentName.trim(), school_name: school.school_name },
          subscription: refreshed?.subscription || trial?.subscription || null,
          students: refreshed?.students || [],
          mode,
        }, '/')
      } else {
        const refreshed = await refreshGuardianProfiles(auth.access_token)
        onComplete({
          profile: refreshed?.profile || { grade: Number(grade), display_name: studentName.trim(), school_name: school.school_name },
          subscription: refreshed?.subscription || null,
          students: refreshed?.students || [],
          mode,
        }, '/payment?mode=member')
      }
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app login" data-subject="kor">
      <main className="page signup-page">
        <section className="hero signup-hero oauth-complete-hero">
          <small>KAKAO · 마지막 단계</small>
          <b>자녀 정보를 한 번만 입력해 주세요</b>
          <p>카카오 로그인은 완료됐어요. 학습에 사용할 보호자 연락처와 자녀 정보를 입력하면 바로 시작할 수 있어요.</p>
          <div className="signup-trial"><strong>{mode === 'trial' ? '14일 무료' : '정식 회원'}</strong><span>{mode === 'trial' ? '자동 결제 없음 · 카드 등록 없음' : '이용권 선택 화면으로 이어집니다'}</span></div>
        </section>

        <form className="card signup-card" onSubmit={submit}>
          <div className="signup-section-title signup-grid-full"><span>01</span><div><strong>보호자 정보</strong><small>카카오 계정으로 로그인되어 있습니다.</small></div></div>
          <div className="signup-form-grid">
            <label className="field">카카오 계정
              <input type="text" value={accountLabel} readOnly />
            </label>
            <div className="field">학생 로그인 아이디
              <div className="id-check-row"><input type="text" value={loginId} onChange={(e) => { setLoginId(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0,16)); setLoginIdChecked(false); setLoginIdMessage(''); setError('') }} autoComplete="username" placeholder="예: student123" maxLength={16} required /><button type="button" className="id-check-button" onClick={verifyLoginId} disabled={checkingId || !loginId}>{checkingId ? '확인 중' : '중복 확인'}</button></div>
              {loginIdMessage && <small className={loginIdChecked ? 'id-check-ok' : 'id-check-message'} role="status">{loginIdMessage}</small>}
              <small className="id-help">영문 소문자로 시작하는 4~16자, 영문 소문자와 숫자만 사용</small>
            </div>
            <label className="field">학생 로그인 비밀번호
              <input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} autoComplete="new-password" minLength={8} placeholder="8자 이상 입력" required />
            </label>
            <label className="field">비밀번호 확인
              <input type="password" value={passwordConfirm} onChange={(e) => { setPasswordConfirm(e.target.value); setError('') }} autoComplete="new-password" minLength={8} placeholder="비밀번호를 한 번 더 입력" required />
            </label>
            <label className="field">보호자 휴대폰 번호
              <input type="tel" inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => { setPhone(e.target.value.replace(/[^0-9-]/g, '').slice(0, 13)); setError('') }} placeholder="010-0000-0000" required />
            </label>
          </div>
          <p className="signup-note">휴대폰 번호는 무료 체험 중복 확인을 위해 서버에서 해시·암호화 처리합니다. 문자 본인인증은 하지 않습니다.</p>

          <div className="signup-divider" />
          <div className="signup-section-title signup-grid-full"><span>02</span><div><strong>자녀 정보</strong><small>학습에 참여할 자녀의 정보를 입력해 주세요.</small></div></div>
          <div className="signup-form-grid">
            <label className="field">학생 이름
              <input type="text" value={studentName} onChange={(e) => { setStudentName(e.target.value.slice(0, 20)); setError('') }} autoComplete="off" placeholder="학생 이름" maxLength={20} required />
            </label>
            <label className="field">현재 학년
              <select value={grade} onChange={(e) => { setGrade(e.target.value); setError('') }}>
                {GRADES.map((g) => <option key={g} value={g}>{g}학년</option>)}
              </select>
            </label>
            <div className="field signup-grid-full"><SchoolPicker value={school} onChange={(value) => { setSchool(value); setError('') }} /></div>
          </div>

          <div className="signup-divider" />
          <div className="signup-section-title signup-grid-full"><span>03</span><div><strong>이용 방식</strong><small>무료 체험과 정식 회원 중에서 고르세요.</small></div></div>
          <div className="oauth-plan-grid" role="radiogroup" aria-label="이용 방식 선택">
            <label className={`oauth-plan${mode === 'trial' ? ' selected' : ''}`}>
              <input type="radio" name="oauth-plan" value="trial" checked={mode === 'trial'} onChange={() => { setMode('trial'); setError('') }} />
              <span><strong>14일 무료 체험</strong><small>카드 등록 없이 14일 동안 학습 · 최초 1회</small></span>
            </label>
            <label className={`oauth-plan${mode === 'member' ? ' selected' : ''}`}>
              <input type="radio" name="oauth-plan" value="member" checked={mode === 'member'} onChange={() => { setMode('member'); setError('') }} />
              <span><strong>정식 회원</strong><small>정보를 저장하고 이용권 선택 화면으로 이동</small></span>
            </label>
          </div>

          <label className="signup-consent">
            <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setError('') }} />
            <span><strong>(필수)</strong> 회원가입 및 학습 서비스 제공을 위한 보호자 이메일·휴대폰 번호와 자녀 이름·학교·학년의 수집·이용, 서비스 이용약관 및 개인정보 처리방침에 동의합니다.</span>
          </label>

          {error && <p className="err" role="alert">{error}</p>}

          <button className="btn block signup-submit" type="submit" disabled={!phone || !loginIdChecked || password.length < 8 || password !== passwordConfirm || !studentName.trim() || !school?.school_name || !agreed || loading}>
            {loading ? '저장 중…' : mode === 'trial' ? '무료 체험 등록하고 시작하기' : '정보 저장하고 계속하기'}
          </button>

          <nav className="login-help-links" aria-label="계정 변경">
            <a href="/login" onClick={(e) => { e.preventDefault(); onSwitchAccount?.() }}>다른 카카오 계정으로 로그인</a>
          </nav>
        </form>
      </main>
    </div>
  )
}
