import { useEffect, useMemo, useState } from 'react'

// 메뉴 「방학」 달력 — 방학 시작일과 종료일을 달력에서 눌러 고릅니다.
// 저장된 기간은 달력에 표시되고, 다시 눌러 고치면 그대로 저장됩니다.
// 종료일이 지나면 오늘의 학습이 다음 학기(1학기 → 2학기, 2학기 → 다음 학년 1학기)로 넘어갑니다.
const WEEK = ['일', '월', '화', '수', '목', '금', '토']
const ymd = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const parse = (value) => {
  if (!value) return null
  const [y, m, d] = String(value).split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}
const label = (value) => {
  const date = parse(value)
  return date ? `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일` : ''
}
const dayDiff = (from, to) => {
  const a = parse(from)
  const b = parse(to)
  if (!a || !b) return 0
  return Math.round((b - a) / 86400000) + 1
}

export default function VacationCalendar({
  open,
  grade,
  semesters = [],
  activeSemester,
  saving = false,
  error = '',
  onSemester,
  onClose,
  onSave,
}) {
  const active = useMemo(
    () => semesters.find((item) => Number(item.semester) === Number(activeSemester)) || semesters[0] || null,
    [semesters, activeSemester],
  )
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [cursor, setCursor] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })

  // 열 때마다 저장된 기간을 그대로 보여 줍니다.
  useEffect(() => {
    if (!open) return
    const savedStart = active?.start_date || ''
    const savedEnd = active?.end_date || ''
    setStart(savedStart)
    setEnd(savedEnd)
    const base = parse(savedStart) || new Date()
    setCursor(new Date(base.getFullYear(), base.getMonth(), 1))
  }, [open, active?.start_date, active?.end_date, active?.semester])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, saving])

  if (!open) return null

  const today = ymd(new Date())
  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const firstWeekday = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => ymd(new Date(year, month, index + 1))),
  ]
  while (cells.length % 7 !== 0) cells.push(null)

  const pick = (day) => {
    if (!day) return
    if (!start || (start && end)) {
      setStart(day)
      setEnd('')
      return
    }
    if (day < start) {
      setStart(day)
      setEnd('')
      return
    }
    setEnd(day)
  }

  const totalDays = start && end ? dayDiff(start, end) : 0
  const canSave = Boolean(start && end) && !saving
  const lastSemester = Number(grade) >= 6 && Number(active?.semester) === 2
  const nextHint = lastSemester
    ? '6학년 2학기는 마지막 학기라 방학이 끝나도 6학년 2학기 총복습을 이어 가요.'
    : `방학이 끝나면 ${Number(active?.semester) === 1 ? `${grade}학년 2학기` : `${Number(grade) + 1}학년 1학기`} 1단원부터 이어서 학습해요.`

  return (
    <div className="modal vacation-modal" role="dialog" aria-modal="true" aria-labelledby="vacationTitle">
      <section className="modal-card vacation-card">
        <div className="vacation-head">
          <div>
            <small>🌴 {grade}학년 {active?.semester || 1}학기 {active?.label || '방학'}</small>
            <h2 id="vacationTitle">방학 기간 설정</h2>
          </div>
          <button type="button" className="vacation-close" onClick={onClose} aria-label="닫기" disabled={saving}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>

        {semesters.length > 1 && (
          <div className="seg vacation-semesters" role="group" aria-label="방학 학기 선택">
            {semesters.map((item) => (
              <button
                type="button"
                key={item.semester}
                aria-pressed={Number(active?.semester) === Number(item.semester)}
                onClick={() => onSemester && onSemester(item.semester)}
                disabled={saving}
              >
                {item.semester}학기 {item.label}
              </button>
            ))}
          </div>
        )}

        <div className="vacation-month">
          <button type="button" onClick={() => setCursor(new Date(year, month - 1, 1))} aria-label="이전 달" disabled={saving}>‹</button>
          <b>{year}년 {month + 1}월</b>
          <button type="button" onClick={() => setCursor(new Date(year, month + 1, 1))} aria-label="다음 달" disabled={saving}>›</button>
        </div>

        <div className="vacation-grid vacation-week" aria-hidden="true">
          {WEEK.map((day, index) => (
            <span key={day} className={index === 0 ? 'sun' : index === 6 ? 'sat' : ''}>{day}</span>
          ))}
        </div>
        <div className="vacation-grid" role="grid" aria-label="방학 기간 달력">
          {cells.map((day, index) => {
            if (!day) return <span key={`empty-${index}`} className="vacation-day empty" aria-hidden="true" />
            const inRange = Boolean(start && end && day >= start && day <= end)
            const isStart = day === start
            const isEnd = day === end
            return (
              <button
                type="button"
                key={day}
                className={
                  'vacation-day'
                  + (inRange ? ' in-range' : '')
                  + (isStart ? ' edge start' : '')
                  + (isEnd ? ' edge end' : '')
                  + (day === today ? ' today' : '')
                }
                onClick={() => pick(day)}
                aria-pressed={inRange}
                aria-label={label(day)}
                disabled={saving}
              >
                {Number(day.slice(8, 10))}
              </button>
            )
          })}
        </div>

        <p className="vacation-summary">
          {start && end
            ? <><b>{label(start)}</b> ~ <b>{label(end)}</b><span>{totalDays}일</span></>
            : start
              ? <><b>{label(start)}</b> 부터 · 종료일을 눌러 주세요</>
              : '달력에서 방학 시작일을 먼저 눌러 주세요.'}
        </p>
        <p className="vacation-hint">{nextHint}</p>
        {error && <p className="err" role="alert">{error}</p>}

        <div className="modal-btns vacation-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={saving}>취소</button>
          <button
            type="button"
            className="btn"
            disabled={!canSave}
            onClick={() => onSave({ startDate: start, endDate: end })}
          >
            {saving ? '저장 중…' : active?.configured ? '방학 기간 변경' : '방학 기간 저장'}
          </button>
        </div>
      </section>
    </div>
  )
}
