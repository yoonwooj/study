import { useState } from 'react'
import { startKakaoLogin } from '../lib/auth.js'

// 카카오 로그인 시작 버튼. intent는 로그인 뒤 추가 정보 입력 화면의 기본값을 정합니다.
export default function KakaoLoginButton({ intent = 'login', label = '카카오로 시작하기', hint = '' }) {
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')

  const start = async () => {
    setError('')
    setStarting(true)
    try {
      await startKakaoLogin(intent)
    } catch (e) {
      setError(e.message || '카카오 로그인을 시작하지 못했습니다.')
      setStarting(false)
    }
  }

  return (
    <div className="kakao-login-wrap">
      <button type="button" className="kakao-login" onClick={start} disabled={starting}>
        <svg className="kakao-login-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path fill="currentColor" d="M12 3.2c-5.3 0-9.6 3.33-9.6 7.44 0 2.6 1.7 4.88 4.26 6.2-.19.7-.68 2.55-.78 2.95-.12.5.18.49.38.36.16-.1 2.53-1.72 3.56-2.42.71.1 1.45.16 2.18.16 5.3 0 9.6-3.33 9.6-7.45S17.3 3.2 12 3.2Z" />
        </svg>
        <span>{starting ? '카카오 로그인으로 이동 중…' : label}</span>
      </button>
      {hint && <small className="kakao-login-hint">{hint}</small>}
      {error && <small className="kakao-login-error" role="alert">{error}</small>}
    </div>
  )
}
