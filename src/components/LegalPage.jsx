import { LEGAL_META, LegalBody } from './LegalContent.jsx'

const other = (doc) => (doc === 'terms' ? 'privacy' : 'terms')

// 로그인 여부와 관계없이 열리는 약관·개인정보 처리방침 전체 페이지입니다.
export default function LegalPage({ doc }) {
  const meta = LEGAL_META[doc] || LEGAL_META.terms
  const next = LEGAL_META[other(doc)]

  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else window.location.assign('/')
  }

  return (
    <div className="app legal-app" data-subject="kor">
      <main className="page legal-page">
        <header className="legal-page-head">
          <button type="button" className="legal-back" onClick={goBack} aria-label="이전 화면으로">←</button>
          <div className="legal-page-title">
            <strong>{meta.title}</strong>
            <small>시행일 {meta.effective}</small>
          </div>
          <a className="legal-home" href="/">홈</a>
        </header>

        <p className="legal-page-summary">{meta.summary}</p>

        <article className="card legal-page-doc">
          <LegalBody doc={doc} />
        </article>

        <nav className="legal-page-links" aria-label="다른 약관 보기">
          <a href={`/${other(doc)}`}>{next.title} 보기</a>
          <button type="button" className="btn ghost" onClick={goBack}>닫기</button>
        </nav>
      </main>
    </div>
  )
}
