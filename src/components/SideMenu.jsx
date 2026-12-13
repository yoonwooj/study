import { useEffect } from 'react'

// 열리면 뒤쪽 화면이 어두워지는(딤 처리) 오른쪽 메뉴
// 순서: (등록된 공지가 있을 때만) 공지사항 → 이번주 학습 전체보기 → 하루한자 → 하루속담/영어명언 → 단원·장 선택 → (다자녀) 학생 변경
// 공지사항 버튼에는 읽지 않은 공지 건수를 빨간 배지로 표시합니다.
// 등록된(노출 중인) 공지가 0건이면 공지사항 버튼을 숨깁니다.
export default function SideMenu({ open, onClose, onGo, onLogout, onSwitchStudent, hasMultipleStudents = false, name, grade = 1, unreadNoticeCount = 0, hasNotices = false }) {
  const unread = Number(unreadNoticeCount) || 0
  useEffect(() => {
    if (!open) return undefined
    const h = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])

  return (
    <>
      <div className={'dim' + (open ? ' on' : '')} onClick={onClose} aria-hidden="true" />
      <aside className={'drawer' + (open ? ' on' : '')} role="dialog" aria-modal="true" aria-label="메뉴">
        <div className="drawer-head"><b>메뉴</b><button className="icon" onClick={onClose} aria-label="메뉴 닫기">✕</button></div>
        <p className="sub">{name}님, 오늘도 한 걸음 더!</p>
        <nav className="drawer-list">
          {hasNotices && (
            <button onClick={() => onGo('notices')} aria-label={unread > 0 ? `공지사항 (새 공지 ${unread}건)` : '공지사항'}>
              <span>📢</span>공지사항
              {unread > 0 && <span className="drawer-badge" aria-label={`새 공지 ${unread}건`}>{unread > 99 ? '99+' : unread}</span>}
              <i>›</i>
            </button>
          )}
          {[
            { k: 'week', icon: '📅', label: '이번주 학습 전체보기' },
            { k: 'hanja', icon: '📜', label: '하루한자' },
            { k: 'wisdom', icon: '💬', label: Number(grade) <= 2 ? '하루속담' : '영어명언' },
          ].map((it) => (
            <button key={it.k} onClick={() => onGo(it.k)}><span>{it.icon}</span>{it.label}<i>›</i></button>
          ))}
          <button onClick={() => onGo('range')}><span>📚</span>단원·장 선택<i>›</i></button>
          {hasMultipleStudents && <button onClick={onSwitchStudent}><span>👨‍👧‍👦</span>학생 변경<i>›</i></button>}
        </nav>
        {/* 회원탈퇴는 공식 홈페이지 푸터의 '회원탈퇴'(/withdraw)에서만 진행합니다. */}
        <button className="logout" onClick={onLogout}>로그아웃</button>
      </aside>
    </>
  )
}
