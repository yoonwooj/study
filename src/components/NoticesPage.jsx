import { useState } from 'react'

// 2026.12.13 형태로 보여 줍니다.
function dateText(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

// 학습 앱 공지사항 게시판입니다. 상단 고정 공지가 먼저 나오고,
// 목록에서는 본문을 2줄만 보여 주다가 카드를 누르면 전체 내용이 펼쳐집니다.
export default function NoticesPage({ notices = [], loading = false, error = '' }) {
  const [opened, setOpened] = useState(() => new Set())
  const toggle = (id) => setOpened((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const pinnedCount = notices.filter((item) => item.is_pinned).length

  return (
    <main className="page notices-page">
      <section className="notices-summary">
        <div>
          <h2>공지사항</h2>
          <p>서비스 점검과 새로운 학습 소식을 이곳에서 알려드려요.</p>
        </div>
        {notices.length > 0 && (
          <span className="notices-summary-count">
            전체 {notices.length}건{pinnedCount > 0 ? ` · 중요 ${pinnedCount}건` : ''}
          </span>
        )}
      </section>

      {loading && <p className="notices-empty">공지사항을 불러오는 중…</p>}
      {!loading && error && <p className="notices-empty">{error}</p>}
      {!loading && !error && notices.length === 0 && <p className="notices-empty">등록된 공지사항이 없습니다.</p>}

      {notices.length > 0 && (
        <ul className="notices-list">
          {notices.map((item) => {
            const open = opened.has(item.id)
            const content = String(item.content || '')
            const long = content.length > 70 || content.split('\n').length > 2
            return (
              <li key={item.id} className={'notice-card' + (item.is_pinned ? ' pinned' : '') + (open ? ' open' : '')}>
                <button type="button" className="notice-toggle" onClick={() => toggle(item.id)} aria-expanded={open}>
                  <span className="notice-meta">
                    {item.is_pinned && <span className="notice-pin">중요</span>}
                    <span className="notice-date">{dateText(item.created_at)}</span>
                  </span>
                  <strong className="notice-title">{item.title}</strong>
                  <span className={'notice-body' + (open ? '' : ' clamped')}>{content}</span>
                  {long && <span className="notice-more">{open ? '접기' : '전체 내용 보기'}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}
