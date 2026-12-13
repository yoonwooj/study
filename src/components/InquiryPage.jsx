import { useState } from 'react'
import { submitInquiry } from '../lib/inquiry.js'

// 이전 버튼으로 돌아갈 화면이 없을 때는 서비스 소개 홈페이지로 이동합니다(약관 페이지와 동일).
const HOMEPAGE_URL = 'https://study-homepage.yoonwooj.workers.dev/'

const LIMITS = { name: 40, email: 200, title: 120, content: 4000 }

function initialName(auth) {
  return auth?.profile?.display_name || auth?.user?.user_metadata?.guardian_name || ''
}
function initialEmail(auth) {
  return auth?.user?.email || ''
}

// 로그인 여부와 관계없이 열리는 1:1 문의 페이지입니다.
export default function InquiryPage({ auth }) {
  const [name, setName] = useState(() => initialName(auth))
  const [email, setEmail] = useState(() => initialEmail(auth))
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else window.location.assign(HOMEPAGE_URL)
  }
  // 접수 완료 화면에서는 로그인 화면이 아니라 서비스 소개 홈페이지로 이동합니다.
  const goHomepage = () => {
    window.location.assign(HOMEPAGE_URL)
  }

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    const trimmed = { name: name.trim(), email: email.trim(), title: title.trim(), content: content.trim() }
    if (!trimmed.name) return setError('이름(보호자명)을 입력해 주세요.')
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed.email)) return setError('답변 받을 이메일 주소를 정확히 입력해 주세요.')
    if (trimmed.title.length < 2) return setError('제목을 2자 이상 입력해 주세요.')
    if (trimmed.content.length < 5) return setError('문의 내용을 5자 이상 입력해 주세요.')
    if (!agreed) return setError('개인정보 수집·이용에 동의해야 문의를 보낼 수 있습니다.')
    setLoading(true)
    try {
      await submitInquiry({ ...trimmed, agreed_privacy: true }, auth?.access_token || '')
      setSubmitted(true)
    } catch (e) {
      setError(e.message || '문의를 접수하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app legal-app" data-subject="kor">
      <main className="page legal-page inquiry-page">
        <header className="legal-page-head">
          <button type="button" className="legal-back" onClick={goBack} aria-label="이전 화면으로">←</button>
          <div className="legal-page-title">
            <strong>1:1 문의</strong>
            <small>보내 주신 문의는 답변 받을 이메일로 회신드립니다.</small>
          </div>
        </header>

        {submitted ? (
          <section className="card inquiry-done">
            <div className="signup-success-icon" aria-hidden="true">✉</div>
            <h2>문의가 접수되었습니다</h2>
            <p className="sub">
              <strong>{email.trim()}</strong> 주소로 답변을 보내 드립니다. 접수 내용은 확인 후 순차적으로 답변드리며,
              문의 내용은 처리 완료 후 3년간 보관했다가 파기합니다.
            </p>
            <button type="button" className="btn block" onClick={goHomepage}>홈페이지로 이동</button>
            {auth && <a className="login-help-links inquiry-back-link" href="/">학습 화면으로 돌아가기</a>}
          </section>
        ) : (
          <form className="card inquiry-form" onSubmit={submit}>
            <div className="signup-section-title signup-grid-full">
              <span>01</span>
              <div>
                <strong>문의 작성</strong>
                <small>답변에 필요한 정보만 받습니다.</small>
              </div>
            </div>
            <div className="signup-form-grid">
              <label className="field">이름(보호자명)
                <input
                  type="text"
                  value={name}
                  onChange={(e) => { setName(e.target.value.slice(0, LIMITS.name)); setError('') }}
                  maxLength={LIMITS.name}
                  placeholder="예: 홍길동"
                  autoComplete="name"
                  required
                />
              </label>
              <label className="field">답변 받을 이메일
                <input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value.slice(0, LIMITS.email)); setError('') }}
                  maxLength={LIMITS.email}
                  placeholder="parent@example.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  required
                />
              </label>
              <label className="field signup-grid-full">제목
                <input
                  type="text"
                  value={title}
                  onChange={(e) => { setTitle(e.target.value.slice(0, LIMITS.title)); setError('') }}
                  maxLength={LIMITS.title}
                  placeholder="문의 제목을 입력해 주세요"
                  required
                />
              </label>
              <label className="field signup-grid-full">내용
                <textarea
                  value={content}
                  onChange={(e) => { setContent(e.target.value.slice(0, LIMITS.content)); setError('') }}
                  maxLength={LIMITS.content}
                  rows={8}
                  placeholder="문의 내용을 자세히 적어 주세요. (아이디, 학습 중인 학년, 문제 화면 등을 알려 주시면 더 빠르게 도와드릴 수 있습니다.)"
                  required
                />
              </label>
            </div>

            <section className="inquiry-consent" aria-label="개인정보 수집·이용 안내">
              <h3>개인정보 수집·이용 동의 (필수)</h3>
              <ul>
                <li><b>수집 항목</b> 이름(보호자명), 답변 받을 이메일, 문의 내용</li>
                <li><b>이용 목적</b> 1:1 문의 접수 및 답변 회신</li>
                <li><b>보유 기간</b> 문의 처리 완료 후 3년 (전자상거래 등에서의 소비자보호에 관한 법률 기준)</li>
                <li><b>동의 거부 권리</b> 동의를 거부할 수 있으나, 이 경우 1:1 문의 접수가 제한됩니다.</li>
              </ul>
              <label className="signup-consent">
                <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setError('') }} />
                <span>위 개인정보 수집·이용에 동의합니다. (필수)</span>
              </label>
              <p className="inquiry-privacy-link">
                자세한 내용은 <a href="/privacy" target="_blank" rel="noreferrer">개인정보 처리방침</a>에서 확인할 수 있습니다.
              </p>
            </section>

            {error && <p className="err" role="alert">{error}</p>}
            <button className="btn block signup-submit" type="submit" disabled={loading || !agreed}>
              {loading ? '문의 보내는 중…' : '문의 보내기'}
            </button>
            <p className="signup-note">보내 주신 문의는 관리자 확인 후 이메일로 답변드립니다. 답변까지 영업일 기준 1~2일 정도 걸릴 수 있습니다.</p>
          </form>
        )}
      </main>
    </div>
  )
}
