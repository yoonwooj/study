import { useEffect, useState } from 'react'

// 회원탈퇴 2단계 확인 모달.
// 1) 현재 로그인한 보호자 이메일 또는 로그인 아이디, 2) 확인 문구 '탈퇴합니다'가
// 모두 맞아야 빨간 회원탈퇴 버튼이 활성화됩니다. 서버에서도 같은 값을 다시 검증합니다.
export default function WithdrawModal({
  email = '',
  loginId = '',
  paidActive = false,
  submitting = false,
  error = '',
  onClose,
  onWithdraw,
}) {
  const [identifier, setIdentifier] = useState('')
  const [phrase, setPhrase] = useState('')

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !submitting) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, submitting])

  const normalized = identifier.trim().toLowerCase()
  const identifierOk = Boolean(normalized) && (
    normalized === String(email || '').trim().toLowerCase() ||
    (Boolean(loginId) && normalized === String(loginId).trim().toLowerCase())
  )
  const phraseOk = phrase.trim() === '탈퇴합니다'
  const canSubmit = identifierOk && phraseOk && !submitting

  const submit = (e) => {
    e.preventDefault()
    if (!canSubmit) return
    onWithdraw({ identifier: identifier.trim(), confirmPhrase: phrase.trim() })
  }

  return (
    <div className="modal withdraw-modal" role="dialog" aria-modal="true" aria-labelledby="withdrawTitle">
      <form className="modal-card withdraw-card" onSubmit={submit}>
        <h2 id="withdrawTitle">회원탈퇴</h2>
        <p className="withdraw-lead">탈퇴하면 아래 정보가 즉시 삭제되고 복구할 수 없습니다.</p>
        <ul className="withdraw-list">
          <li>보호자 계정 정보(이메일·로그인 아이디·휴대폰 번호)</li>
          <li>자녀 이름·학교·학년 정보</li>
          <li>학습 기록, 오답노트, 즐겨찾기</li>
        </ul>
        <p className="withdraw-note">
          무료 체험 중복 방지를 위한 이메일·휴대폰 단방향 해시값과 법령에서 정한 계약·결제 기록은
          개인정보 처리방침에 따라 따로 보관됩니다.
        </p>
        {paidActive && (
          <div className="withdraw-warning" role="alert">
            현재 유료 이용권이 활성화되어 있습니다. 환불이 필요하시면 탈퇴 전 먼저 환불을 신청해 주세요.
            탈퇴 시 남은 이용 기간이 소멸됩니다.
          </div>
        )}
        <label className="field withdraw-field">
          <span>확인 1 · 현재 로그인한 보호자 이메일 또는 로그인 아이디</span>
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={email || loginId || '이메일 또는 로그인 아이디'}
            autoComplete="off"
            disabled={submitting}
          />
        </label>
        <label className="field withdraw-field">
          <span>확인 2 · 아래에 <b>탈퇴합니다</b>를 그대로 입력해 주세요</span>
          <input
            type="text"
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="탈퇴합니다"
            autoComplete="off"
            disabled={submitting}
          />
        </label>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="modal-btns withdraw-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={submitting}>취소</button>
          <button type="submit" className="btn no" disabled={!canSubmit}>{submitting ? '처리 중…' : '회원탈퇴'}</button>
        </div>
      </form>
    </div>
  )
}
