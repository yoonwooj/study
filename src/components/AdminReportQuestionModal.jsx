import { useEffect, useId, useRef } from 'react'
import { visualOf } from '../lib/visual.js'
import { blankLengthOf, normalizeBlank } from '../lib/hint.js'
import { richText } from '../lib/richText.jsx'
import { answerIndexOf, answerTextOf, editCountOf, typeClass, typeLabel } from './AdminQuestionInspect.jsx'
import './AdminReportQuestionModal.css'

// 신고 목록에서 문제 제목(발문)을 누르면 뜨는 문제 전체 보기 팝업.
// 「📚 문제 검수」 카드(AdminQuestionInspect)와 같은 부품·클래스를 써서 표기가 어긋나지 않게 합니다.
const kstDateTime = (v) => (v ? new Date(v).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—')
const date = (v) => (v ? new Date(v).toLocaleDateString('ko-KR') : '—')
const statusLabel = (status) => (status === 'resolved' ? '해결됨' : status === 'quarantined' ? '문제 숨김' : '미처리')

export default function AdminReportQuestionModal({ report, onClose }) {
  const titleId = useId()
  const closeRef = useRef(null)

  // Escape로 닫고, 열려 있는 동안 뒤 화면은 스크롤되지 않게 합니다. 닫으면 원래 포커스로 돌립니다.
  useEffect(() => {
    if (!report) return undefined
    const prevOverflow = document.body.style.overflow
    const prevFocus = document.activeElement
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose?.() }
    }
    document.addEventListener('keydown', onKey)
    try { closeRef.current?.focus() } catch {}
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKey)
      try { if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus() } catch {}
    }
  }, [report, onClose])

  if (!report) return null

  // 목록 API가 붙여 준 원본 문제. 없으면(삭제된 문제) 신고 접수 당시 스냅샷으로 대신 보여 줍니다.
  const q = report.question || null
  const qtype = q?.question_type ?? report.question_type
  const rawQuestion = q?.question ?? report.question_text ?? ''
  const questionText = qtype === '주관식'
    ? normalizeBlank(rawQuestion, blankLengthOf(q?.answer ?? report.question_answer))
    : rawQuestion
  const options = Array.isArray(q?.options) ? q.options : (Array.isArray(report.question_options) ? report.question_options : [])
  const answerSource = q || { question_type: report.question_type, options, answer: report.question_answer }
  const rightIndex = answerIndexOf(answerSource)
  const acceptable = Array.isArray(q?.acceptable_answers) ? q.acceptable_answers.filter(Boolean) : []
  const visual = visualOf(q)
  const isEdited = q ? (q.student_hidden ? (Number(q.edit_count) || 0) > 0 : editCountOf(q) > 0) : false
  const editCount = editCountOf(q)
  const oxRight = ['O', 'X'].findIndex((value) => answerTextOf(answerSource) === value)
  const context = [
    report.grade ? `${report.grade}학년` : '',
    report.semester ? `${report.semester}학기` : '',
    report.subject,
    report.unit_name,
  ].filter(Boolean).join(' · ') || '문제 정보 없음'

  return (
    <div
      className="admin-modal-bg rqm-bg"
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div
        className="admin-modal rqm"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rqm-head">
          <div className="rqm-head-main">
            <div className="rqm-badges">
              <span className="admin-qi-id">#{q?.id ?? report.question_id ?? '—'}</span>
              <i className={`admin-q-badge ${typeClass(qtype)}`}>{typeLabel(qtype)}</i>
              <span className="rqm-chip">난이도 {q?.difficulty || '—'}</span>
              {q?.set_no ? <span className="rqm-chip">{q.set_no}세트</span> : null}
              {q?.student_hidden && (
                <em className="admin-qi-hidden" title="학생 출제에서 제외되어 어드민에서만 보이는 문제" aria-label="학생 출제 제외">🙈 학생 출제 제외</em>
              )}
              {q?.quarantined && <em className="rqm-quarantined" title="신고로 학생 출제에서 숨겨진 문제">🚫 문제 숨김 · 출제 제외</em>}
              {isEdited && (
                <em className="admin-qi-edited" title={`검수에서 ${editCount}번 수정한 문제`} aria-label={`수정 ${editCount}회`}>✏️ 수정 {editCount}회</em>
              )}
            </div>
            <h2 id={titleId}>{context}</h2>
            <p className="rqm-sub">
              {q?.topic_name ? `${q.topic_name} · ` : ''}
              신고일 {date(report.created_at)} · <i className={`status ${report.status === 'pending' ? 'off' : 'on'}`}>{statusLabel(report.status)}</i>
            </p>
          </div>
          <button type="button" className="modal-x rqm-close" onClick={onClose} aria-label="문제 팝업 닫기" ref={closeRef}>×</button>
        </header>

        <div className="rqm-body">
          {!q && (
            <p className="rqm-missing" role="note">원본 문제를 찾지 못해 신고 접수 당시 저장된 내용을 보여 줍니다.</p>
          )}

          <p className="admin-q-text rqm-text">{richText(questionText || '문제 원문이 없습니다.')}</p>

          {visual && (visual.kind === 'image'
            ? <figure className="admin-q-visual admin-qi-visual rqm-visual"><img src={visual.url} alt={visual.alt} loading="lazy" /></figure>
            : <figure className="admin-q-visual admin-qi-visual rqm-visual" role="img" aria-label={visual.alt} dangerouslySetInnerHTML={{ __html: visual.svg }} />)}

          {(qtype === 'OX' || options.length > 0) && (
            <ol className="admin-q-options rqm-options">
              {(qtype === 'OX' ? ['O', 'X'] : options).map((option, k) => {
                const isRight = qtype === 'OX' ? k === oxRight : k === rightIndex
                return (
                  <li key={k} className={isRight ? 'right' : ''}>
                    {qtype === 'OX' ? '' : `${k + 1}. `}
                    {richText(option)}{isRight ? ' ✓' : ''}
                  </li>
                )
              })}
            </ol>
          )}

          <div className="admin-q-answer rqm-answer">
            <span>정답 <b>{answerTextOf(answerSource)}</b></span>
            {acceptable.length > 0 && <span className="admin-q-acceptable">허용 답안: {acceptable.join(', ')}</span>}
          </div>

          <section className="rqm-section">
            <h3>해설</h3>
            {q?.explanation
              ? <p className="admin-q-why rqm-why">{richText(q.explanation)}</p>
              : <p className="admin-q-why admin-qi-no-why rqm-why">해설 없음</p>}
          </section>

          {(isEdited || q?.edit_note) && (
            <section className="rqm-section rqm-edit">
              <h3>검수 수정 기록</h3>
              <p className="rqm-edit-meta">
                {isEdited ? `수정 ${editCount}회` : '수정'}
                {q?.edited_at ? ` · ${kstDateTime(q.edited_at)}` : ''}
              </p>
              {q?.edit_note && <p className="admin-qi-edit-note">수정 내용 · {q.edit_note}</p>}
            </section>
          )}

          <section className="rqm-section rqm-report">
            <h3>신고 내용</h3>
            <p className="rqm-report-reason">{report.reason || '오류 신고'}</p>
          </section>
        </div>
      </div>
    </div>
  )
}
