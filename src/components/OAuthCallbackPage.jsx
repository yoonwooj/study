import { useEffect, useRef, useState } from 'react'
import { completeKakaoLogin } from '../lib/auth.js'

// 카카오 인증을 마치고 돌아온 /auth/callback 화면.
// 세션 교환과 기존 로그인과 같은 claim 단계를 마친 뒤 App의 로그인 처리로 넘깁니다.
export default function OAuthCallbackPage({ onLogin }) {
  const [error, setError] = useState('')
  const [slow, setSlow] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return undefined
    started.current = true
    let alive = true
    const timer = window.setTimeout(() => { if (alive) setSlow(true) }, 7000)

    const run = async () => {
      try {
        const result = await completeKakaoLogin()
        if (!alive) return
        const user = result.session?.user
        await onLogin({
          session: result.session,
          user: user?.user_metadata?.name || user?.user_metadata?.full_name || user?.email || '',
          needsProfile: result.needsProfile,
          intent: result.intent,
        })
      } catch (e) {
        if (alive) setError(e.message || '카카오 로그인을 완료하지 못했습니다.')
      } finally {
        window.clearTimeout(timer)
      }
    }
    run()

    return () => { alive = false; window.clearTimeout(timer) }
  }, [onLogin])

  return (
    <div className="app login" data-subject="kor">
      <main className="page signup-page">
        <section className="hero signup-hero oauth-callback-hero">
          <small>KAKAO LOGIN</small>
          <b>{error ? '로그인을 마치지 못했어요' : '카카오 로그인 확인 중'}</b>
          <p>{error ? '아래 안내를 확인한 뒤 다시 시도해 주세요.' : '잠시만 기다려 주세요. 로그인 정보를 확인하고 있어요.'}</p>
        </section>
        <section className="card login-form oauth-callback-card">
          {error ? (
            <>
              <p className="err" role="alert">{error}</p>
              <a className="btn block signup-link" href="/login">로그인 화면으로 돌아가기</a>
            </>
          ) : (
            <>
              <div className="oauth-callback-spinner" aria-hidden="true" />
              <p className="sub" role="status">로그인 정보를 확인하는 중입니다…</p>
              {slow && <p className="signup-note">네트워크가 느리면 조금 더 걸릴 수 있어요. 이 화면이 계속되면 로그인 화면에서 다시 시도해 주세요.</p>}
            </>
          )}
        </section>
      </main>
    </div>
  )
}
