import { useState } from 'react'
import { requestPasswordReset } from '../lib/auth.js'
import AuthBrandHeader from './AuthBrandHeader.jsx'

export default function PasswordResetRequestPage() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  const submit = async (event) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      await requestPasswordReset(email)
      setSent(true)
    } catch {
      // 계정 존재 여부가 외부에 노출되지 않도록 오류 문구를 통일합니다.
      setSent(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app login account-center auth-v3" data-subject="kor">
      <main className="page account-page">
        <AuthBrandHeader title="비밀번호 찾기" />
        <section className="card login-form account-card">
          {!sent ? (
            <>
              <p className="sub">가입할 때 사용한 이메일 주소를 입력하면 비밀번호 재설정 링크를 보내드립니다.</p>
              <form className="account-recovery-form" onSubmit={submit}>
                <label className="field">가입 이메일
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" required />
                </label>
                {error && <p className="err" role="alert">{error}</p>}
                <button className="btn block" type="submit" disabled={!validEmail || loading}>{loading ? '메일 요청 중…' : '재설정 메일 보내기'}</button>
              </form>
            </>
          ) : (
            <p className="sub account-message" role="status">해당 이메일로 계정이 존재하고 메일 발송이 가능한 경우 비밀번호 재설정 안내를 보냈습니다. 받은편지함과 스팸함을 확인해 주세요.</p>
          )}
          <a className="account-back-link" href="/">로그인으로 돌아가기</a>
        </section>
      </main>
    </div>
  )
}
