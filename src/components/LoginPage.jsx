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
    <div className="app login account-center" data-subject="kor">
      <main className="page">
        <section className="hero"><small>Step20</small><b>로그인</b></section>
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
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12C4.67 7.67 8.11 5.56 12 5.56c3.89 0 7.33 2.11 10 6.44-2.67 4.33-6.11 6.44-10 6.44S4.67 16.33 2 12Z" /><circle cx="12" cy="12" r="3.1" /><path d="M3.78 3 20.22 21" /></svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12C4.67 7.67 8.11 5.56 12 5.56c3.89 0 7.33 2.11 10 6.44-2.67 4.33-6.11 6.44-10 6.44S4.67 16.33 2 12Z" /><circle cx="12" cy="12" r="3.1" /></svg>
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
