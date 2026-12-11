import { useEffect, useRef, useState } from 'react'
import { signIn } from '../lib/auth.js'
import KakaoLoginButton from './KakaoLoginButton.jsx'

const REMEMBER_ID_KEY = 'study.remembered-login'
const VISIT_KEY = 'study.has-visited'

function readRememberedEmail() {
  try { return window.localStorage.getItem(REMEMBER_ID_KEY) || '' } catch { return '' }
}

export default function LoginPage({ onLogin, notice = '' }) {
  const [id, setId] = useState(readRememberedEmail)
  const [rememberId, setRememberId] = useState(() => Boolean(readRememberedEmail()))
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [visitToast, setVisitToast] = useState('')
  const visitType = useRef(null)

  useEffect(() => {
    if (!visitType.current) {
      try {
        const hasVisited = window.localStorage.getItem(VISIT_KEY) === '1'
        visitType.current = hasVisited ? 'returning' : 'first'
        window.localStorage.setItem(VISIT_KEY, '1')
      } catch {
        visitType.current = 'first'
      }
    }

    if (visitType.current !== 'first') return

    setVisitToast('처음 방문하셨네요! 학습페이지를 즐겨찾기에 추가하면 다음에 더 편리하게 이용할 수 있어요.')
    const timer = window.setTimeout(() => setVisitToast(''), 4000)
    return () => window.clearTimeout(timer)
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    setErr('')
    setLoading(true)
    try {
      const session = await signIn(id, pw)
      await onLogin({ session, user: session.user.email })
    } catch (error) {
      setErr(error.message || '로그인에 실패했습니다.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app login account-center" data-subject="kor">
      <main className="page">
        <section className="hero"><small>kids quiz</small><b>로그인</b></section>
        <form className="card login-form" onSubmit={submit}>
          <label className="field">아이디 또는 이메일
            <input type="text" value={id} onChange={(e) => {
              const value = e.target.value
              setId(value)
              setErr('')
              if (rememberId) {
                try {
                  if (value) window.localStorage.setItem(REMEMBER_ID_KEY, value)
                  else window.localStorage.removeItem(REMEMBER_ID_KEY)
                } catch {}
              }
            }} autoComplete="username" autoCapitalize="none" autoFocus required />
          </label>
          <label className="field">비밀번호
            <input type="password" value={pw} onChange={(e) => { setPw(e.target.value); setErr('') }} autoComplete="current-password" required />
          </label>
          <div className="login-utility-row">
            <label className="remember-id">
              <input type="checkbox" checked={rememberId} onChange={(e) => {
                const checked = e.target.checked
                setRememberId(checked)
                try {
                  if (checked && id) window.localStorage.setItem(REMEMBER_ID_KEY, id)
                  else window.localStorage.removeItem(REMEMBER_ID_KEY)
                } catch {}
              }} />
              <span>아이디 기억하기</span>
            </label>
          </div>
          {notice && <p className="sub" role="status">{notice}</p>}
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn block" type="submit" disabled={!id || !pw || loading}>{loading ? '로그인 중…' : '로그인'}</button>
          <nav className="login-help-links" aria-label="계정 도움말">
            <a href="/find-id">아이디 찾기</a>
            <span aria-hidden="true">·</span>
            <a href="/forgot-password">비밀번호 찾기</a>

          </nav>
        </form>
        <div className="oauth-divider" role="separator" aria-label="다른 로그인 방법"><span>또는</span></div>
        <KakaoLoginButton intent="login" label="카카오로 시작하기" hint="카카오 계정이 있으면 회원가입 없이 바로 시작할 수 있어요." />
      </main>
      {visitToast && (
        <div className="visit-toast" role="status" aria-live="polite">
          {visitToast}
        </div>
      )}
    </div>
  )
}
