import { useEffect, useRef, useState } from 'react'
import { signIn } from '../lib/auth.js'

const REMEMBER_ID_KEY = 'study.remembered-login'
const VISIT_KEY = 'study.has-visited'

function readRememberedLoginId() {
  try { return window.localStorage.getItem(REMEMBER_ID_KEY) || '' } catch { return '' }
}

export default function LoginPage({ onLogin, notice = '' }) {
  const [id, setId] = useState(readRememberedLoginId)
  const [rememberId, setRememberId] = useState(() => Boolean(readRememberedLoginId()))
  const [pw, setPw] = useState('')
  const [showPw, setShowPw] = useState(false)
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
    <div className="app login account-center auth-v3" data-subject="kor">
      <main className="page">
        <header className="auth-header">
          <div className="auth-brand-row">
            <picture className="auth-logo">
              <source srcSet="/daily20-logo-dark.png" media="(prefers-color-scheme: dark)" />
              <img src="/daily20-logo.png" alt="Step20" width="481" height="140" />
            </picture>
            <span className="auth-brand-divider" aria-hidden="true" />
            <h1 className="auth-title">로그인</h1>
          </div>
        </header>
        <form className="card login-form" onSubmit={submit}>
          <label className="field">아이디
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
            }} autoComplete="username" autoCapitalize="none" autoFocus placeholder="가입할 때 만든 아이디를 입력해 주세요" required />
          </label>
          <div className="field">
            <label htmlFor="login-password">비밀번호</label>
            <span className="pw-field">
              <input id="login-password" type={showPw ? 'text' : 'password'} value={pw} onChange={(e) => { setPw(e.target.value); setErr('') }} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
              <button
                type="button"
                className="pw-toggle"
                aria-label={showPw ? '비밀번호 숨기기' : '비밀번호 보기'}
                aria-pressed={showPw}
                aria-controls="login-password"
                tabIndex={0}
                title={showPw ? '비밀번호 숨기기' : '비밀번호 보기'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowPw((shown) => !shown)}
              >
                {showPw ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="6.6" cy="12" r="3.9" /><circle cx="17.4" cy="12" r="3.9" /><path d="M10.75 11.35c.35-1.35 2.15-1.35 2.5 0" /><path d="M3.4 9.9 1.9 8.8" /><path d="M20.6 9.9 22.1 8.8" /><circle cx="6.6" cy="12" r="1.35" fill="currentColor" stroke="none" /><circle cx="17.4" cy="12" r="1.35" fill="currentColor" stroke="none" /></svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="6.6" cy="12" r="3.9" /><circle cx="17.4" cy="12" r="3.9" /><path d="M10.75 11.35c.35-1.35 2.15-1.35 2.5 0" /><path d="M3.4 9.9 1.9 8.8" /><path d="M20.6 9.9 22.1 8.8" /></svg>
                )}
              </button>
            </span>
          </div>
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
      </main>
      {visitToast && (
        <div className="visit-toast" role="status" aria-live="polite">
          {visitToast}
        </div>
      )}
    </div>
  )
}
