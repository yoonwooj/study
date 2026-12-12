import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LEGAL_META, LegalBody } from './LegalContent.jsx'

const other = (doc) => (doc === 'terms' ? 'privacy' : 'terms')

// 체크박스 라벨 안에서 열리는 약관·개인정보 처리방침 모달입니다.
// 라벨 안쪽에서 클릭이 일어나도 체크박스가 토글되지 않도록 body로 포털해 그립니다.
export default function LegalModal({ doc, onClose, onSwitch }) {
  const meta = LEGAL_META[doc] || LEGAL_META.terms
  const next = LEGAL_META[other(doc)]

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  const stop = (event) => { event.preventDefault(); event.stopPropagation() }

  return createPortal(
    <div
      className="legal-modal"
      role="presentation"
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); onClose?.() }}
    >
      <div
        className="legal-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={meta.title}
        onClick={stop}
      >
        <div className="legal-modal-head">
          <div className="legal-modal-title">
            <strong>{meta.title}</strong>
            <small>시행일 {meta.effective}</small>
          </div>
          <button type="button" className="legal-close" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onClose?.() }} aria-label="약관 창 닫기">✕</button>
        </div>
        <div className="legal-modal-body">
          <LegalBody doc={doc} />
        </div>
        <div className="legal-modal-foot">
          <button
            type="button"
            className="legal-switch"
            onClick={(event) => { event.preventDefault(); event.stopPropagation(); onSwitch?.(other(doc)) }}
          >
            {next.short} 보기 →
          </button>
          <button type="button" className="btn legal-confirm" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onClose?.() }}>확인</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
