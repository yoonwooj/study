import { SUBJECTS } from '../curriculum.js'

// 왼쪽: 로고(브랜드 탭) 또는 페이지 제목 / 오른쪽: 사용자 이름 + 햄버거 메뉴
// hideSubj가 true면 과목 탭을 아예 그리지 않고, title이 있으면 그 자리에 페이지 제목만 보여줘요.
// brand가 true면 페이지 제목 대신 Step20 로고를 보여 줍니다(v3 학습·오답노트·기록 화면).
// unreadNoticeCount가 1 이상이면 메뉴 버튼 위에 새 공지 배지를 표시합니다.
export default function AppBar({ subj, onSubj, name, onName, onMenu, title, hideSubj, brand = false, unreadNoticeCount = 0 }) {
  const unread = Number(unreadNoticeCount) || 0
  return (
    <header className="appbar">
      {hideSubj ? (
        brand ? (
          <h1 className="ab-brand">
            <img className="brand-logo" src="/daily20-logo.png" alt="Step20" width="481" height="140" />
          </h1>
        ) : title ? <h1 className="ab-title">{title}</h1> : <span />
      ) : (
        <div className="subj" role="group" aria-label="과목 선택">
          {Object.entries(SUBJECTS).map(([k, v]) => <button key={k} aria-pressed={subj === k} onClick={() => onSubj(k)}>{v}</button>)}
        </div>
      )}
      {/* .ab-right: 나중에 로그인하면 사용자 이름이 표시될 자리예요. 지금은 임시로 닉네임(눌러서 변경)을 보여줘요. */}
      <div className="ab-right">
        <p className="name" aria-label="이름">👤 {name}</p>
        <button className="burger" onClick={onMenu} aria-label={unread > 0 ? `메뉴 열기 (새 공지 ${unread}건)` : '메뉴 열기'}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h10M4 17h16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
          {unread > 0 && <span className="burger-badge" aria-label={`새 공지 ${unread}건`}>{unread > 99 ? '99+' : unread}</span>}
        </button>
      </div>
    </header>
  )
}
