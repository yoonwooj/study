import { useEffect } from 'react'

// 열리면 뒤쪽 화면이 어두워지는(딤 처리) 오른쪽 메뉴 — v3 심플 시안
// 위쪽 '학습' 그룹: 이번주 학습 전체보기 → (방학 중인 학기가 있을 때만) 방학 → 하루한자 → 하루속담/영어명언
// 아래 '소식 · 계정' 그룹: (등록된 공지가 있을 때만) 공지사항 → (다자녀) 학생 변경
// 「🗺️ 지식 땅따먹기」와 「단원·장 선택」은 메뉴 리스트(위 목록)의 맨 마지막 두 항목입니다 —
// 위 그룹들이 끝난 자리에 구분선만 이어 붙이고, 지식 땅따먹기가 단원·장 선택 바로 위에 옵니다.
// 테스트 계정(test0101~test0602)에만 로그아웃 바로 위에 「🔄 단원·장 리셋」을 따로 둡니다.
// 공지사항에는 읽지 않은 공지 건수를 빨간 배지로 표시합니다. 등록된 공지가 0건이면 공지사항 버튼을 숨깁니다.
// 방학은 아직 방학 기간을 정하지 않았을 때 빨간 N 배지를 달아 알려 줍니다.
const ICON = {
  week: <><rect x="3" y="4.5" width="18" height="17" rx="2.5" /><path d="M8 2.5v4M16 2.5v4M3 10h18" /></>,
  range: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>,
  landgrab: <><path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z" /><path d="M9 4v13.5M15 6.5V20" /></>,
  hanja: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h5" /></>,
  wisdom: <><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></>,
  notices: <><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>,
  vacation: <><path d="M3 20h18M5 20V9l7-5 7 5v11" /><path d="M9 20v-6h6v6" /></>,
  students: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></>,
}

const MenuIcon = ({ name }) => (
  <svg className="drawer-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON[name]}</svg>
)

const Chevron = () => (
  <svg className="drawer-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
)

export default function SideMenu({ open, onClose, onGo, onLogout, onSwitchStudent, hasMultipleStudents = false, name, grade = 1, unreadNoticeCount = 0, hasNotices = false, showVacation = false, vacationPending = false, canResetRange = false, onResetRange, rangeResetting = false }) {
  const unread = Number(unreadNoticeCount) || 0
  const landGrabItem = (
    <button type="button" onClick={() => onGo('landgrab')}><MenuIcon name="landgrab" /><span className="drawer-label">지식 땅따먹기</span><Chevron /></button>
  )
  const rangeItem = (
    <button type="button" onClick={() => onGo('range')}><MenuIcon name="range" /><span className="drawer-label">단원·장 선택</span><Chevron /></button>
  )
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
        <div className="drawer-head">
          <b>메뉴</b>
          <button className="drawer-close" onClick={onClose} aria-label="메뉴 닫기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <p className="drawer-sub">{name}님, 오늘도 한 걸음 더!</p>
        <nav className="drawer-groups">
          <div className="drawer-group">
            <span className="drawer-group-label">학습</span>
            <div className="drawer-items">
              <button type="button" onClick={() => onGo('week')}><MenuIcon name="week" /><span className="drawer-label">이번주 학습 전체보기</span><Chevron /></button>
              {showVacation && (
                <button type="button" onClick={() => onGo('vacation')} aria-label={vacationPending ? '방학 기간 설정 (방학 기간을 정해 주세요)' : '방학 기간 설정'}>
                  <MenuIcon name="vacation" />
                  <span className="drawer-label">방학</span>
                  {vacationPending && <span className="drawer-badge" aria-label="방학 기간 미설정">N</span>}
                  <Chevron />
                </button>
              )}
              <button type="button" onClick={() => onGo('hanja')}><MenuIcon name="hanja" /><span className="drawer-label">하루한자</span><Chevron /></button>
              <button type="button" onClick={() => onGo('wisdom')}><MenuIcon name="wisdom" /><span className="drawer-label">{Number(grade) <= 2 ? '하루속담' : '영어명언'}</span><Chevron /></button>
            </div>
          </div>
          {(hasNotices || hasMultipleStudents) && (
            <div className="drawer-group">
              <span className="drawer-group-label">소식 · 계정</span>
              <div className="drawer-items">
                {hasNotices && (
                  <button type="button" onClick={() => onGo('notices')} aria-label={unread > 0 ? `공지사항 (새 공지 ${unread}건)` : '공지사항'}>
                    <MenuIcon name="notices" />
                    <span className="drawer-label">공지사항</span>
                    {unread > 0 && <span className="drawer-badge" aria-label={`새 공지 ${unread}건`}>{unread > 99 ? '99+' : unread}</span>}
                    <Chevron />
                  </button>
                )}
                {hasMultipleStudents && (
                  <button type="button" onClick={onSwitchStudent}><MenuIcon name="students" /><span className="drawer-label">학생 변경</span><Chevron /></button>
                )}
              </div>
            </div>
          )}
          {/* 메뉴 리스트의 맨 마지막 두 항목: 🗺️ 지식 땅따먹기 → 단원·장 선택 (앞 그룹과 같은 목록으로 이어지게 구분선만 붙입니다) */}
          <div className="drawer-tail">
            <div className="drawer-items">{landGrabItem}{rangeItem}</div>
          </div>
        </nav>
        {/* 테스트 계정만: 로그아웃 바로 위에 단원·장 리셋 */}
        {canResetRange && (
          <div className="drawer-last">
            <div className="drawer-items">
              <button type="button" className="drawer-reset" onClick={onResetRange} disabled={rangeResetting} aria-label="단원·장 리셋 (테스트 계정)">
                <span className="drawer-label">{rangeResetting ? '리셋하는 중…' : '🔄 단원·장 리셋'}</span>
              </button>
            </div>
          </div>
        )}
        {/* 회원탈퇴는 공식 홈페이지 푸터의 '회원탈퇴'(/withdraw)에서만 진행합니다. */}
        <div className="drawer-footer">
          <button className="drawer-logout" onClick={onLogout}><MenuIcon name="logout" />로그아웃</button>
        </div>
      </aside>
    </>
  )
}
