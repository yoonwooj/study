import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { visualOf } from '../lib/visual.js'
import { blankLengthOf, normalizeBlank } from '../lib/hint.js'
import { richText } from '../lib/richText.jsx'

// 학년별 과목: 1~2학년은 국어·수학·통합, 3~6학년은 국어·사회·과학.
const subjectsOf = (grade) => (Number(grade) <= 2 ? ['국어', '수학', '통합'] : ['국어', '사회', '과학'])
// 문제 신고 팝업(AdminReportQuestionModal)도 같은 배지·정답 표기를 쓰도록 내보냅니다.
export const typeLabel = (type) => (type === 'OX' ? 'OX' : type === '주관식' ? '주관식' : '객관식')
export const typeClass = (type) => (type === 'OX' ? 'ox' : type === '주관식' ? 'short' : 'choice')
// 최근 추가된 문제(48시간 이내 created_at)는 카드 상단에 빨간 N 배지를 달아 한눈에 구분합니다.
// 72시간으로 넓히면 12월 14일 대량 생성분(14,060문제)까지 포함되므로, 신규 1,487문제(12월 16일)만 걸리는 48시간을 씁니다.
const NEW_QUESTION_WINDOW_MS = 48 * 60 * 60 * 1000
const isNewQuestion = (row) => {
  const created = Date.parse(row?.created_at || '')
  return Number.isFinite(created) && Date.now() - created <= NEW_QUESTION_WINDOW_MS
}
// 검수에서 고친 횟수: 수정할 때마다 DB 트리거가 edit_count를 1씩 올려 둡니다.
// edit_count가 아직 없는 옛 행은 edited_at만 있어도 '수정 1회'로 보여 줍니다.
export const editCountOf = (row) => {
  const count = Number(row?.edit_count) || 0
  if (count > 0) return count
  return row?.edited_at ? 1 : 0
}
// 옛 문제는 정답을 보기 번호("1")로 저장해 둔 경우가 있어 보기 위치로 바꿔 줍니다.
export const answerIndexOf = (row) => {
  const options = Array.isArray(row.options) ? row.options : []
  const direct = options.indexOf(row.answer)
  if (direct >= 0) return direct
  const numeric = Number(String(row.answer ?? '').trim())
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= options.length) return numeric - 1
  return -1
}
export const answerTextOf = (row) => {
  if (row.question_type === '주관식') return row.answer || '—'
  if (row.question_type === 'OX') return String(row.answer).toUpperCase().startsWith('O') || row.answer === true ? 'O' : 'X'
  const index = answerIndexOf(row)
  const options = Array.isArray(row.options) ? row.options : []
  return index >= 0 ? `${'①②③④⑤'[index] || ''} ${options[index]}`.trim() : (row.answer || '—')
}

// 「📚 문제 검수」 탭: 학년 → 학기 → 과목 → 단원 → 장 순으로 좁혀 고른 범위의 활성 문제를
// 정답·해설까지 그대로 펼쳐 보여 주고, 카드마다 🚨 신고로 question_reports에 접수합니다.
export default function AdminQuestionInspect({ workerRequest, onReported }) {
  const [grade, setGrade] = useState(1)
  const [semester, setSemester] = useState(1)
  const [subject, setSubject] = useState('국어')
  const [units, setUnits] = useState([])
  const [comboTotal, setComboTotal] = useState(0)
  const [unitId, setUnitId] = useState('')
  const [topic, setTopic] = useState('')
  const [data, setData] = useState(null)
  const [reported, setReported] = useState([])
  const [loadingUnits, setLoadingUnits] = useState(false)
  const [loadingQuestions, setLoadingQuestions] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [openReport, setOpenReport] = useState(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const requestRef = useRef(0)
  const subjects = useMemo(() => subjectsOf(grade), [grade])

  const loadUnits = useCallback(async (next = {}) => {
    const g = next.grade ?? grade
    const s = next.semester ?? semester
    const sub = next.subject ?? subject
    const seq = requestRef.current + 1
    requestRef.current = seq
    setLoadingUnits(true); setLoadingQuestions(false)
    setError(''); setNote(''); setMessage('')
    setUnits([]); setUnitId(''); setTopic(''); setData(null); setComboTotal(0)
    try {
      const res = await workerRequest(`/api/admin/question-inspect?grade=${g}&semester=${s}&subject=${encodeURIComponent(sub)}`)
      if (requestRef.current !== seq) return
      setUnits(Array.isArray(res.units) ? res.units : [])
      setComboTotal(Number(res.total) || 0)
      if (res.message) setNote(res.message)
    } catch (e) {
      if (requestRef.current === seq && e.status !== 401) setError(e.message || '단원 목록을 불러오지 못했습니다.')
    } finally {
      if (requestRef.current === seq) setLoadingUnits(false)
    }
  }, [grade, semester, subject, workerRequest])

  useEffect(() => { loadUnits() }, [grade, semester, subject]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadQuestions = async (nextUnitId, nextTopic) => {
    const seq = requestRef.current + 1
    requestRef.current = seq
    setLoadingQuestions(true); setError(''); setMessage('')
    try {
      const params = new URLSearchParams({
        grade: String(grade), semester: String(semester), subject,
        unitId: String(nextUnitId), topic: nextTopic || '',
      })
      const res = await workerRequest(`/api/admin/question-inspect?${params.toString()}`)
      if (requestRef.current !== seq) return
      setData(res)
      setReported(Array.isArray(res.reported_question_ids) ? res.reported_question_ids.map(Number) : [])
    } catch (e) {
      if (requestRef.current === seq && e.status !== 401) setError(e.message || '문제를 불러오지 못했습니다.')
    } finally {
      if (requestRef.current === seq) setLoadingQuestions(false)
    }
  }

  const changeGrade = (value) => {
    const next = Number(value)
    const list = subjectsOf(next)
    setGrade(next)
    setSubject(list.includes(subject) ? subject : list[0])
  }
  const changeUnit = (value) => { setUnitId(value); setTopic(''); if (value) loadQuestions(value, '') }
  const changeTopic = (value) => { setTopic(value); if (unitId) loadQuestions(unitId, value) }

  const selectedUnit = useMemo(
    () => units.find((unit) => String(unit.representative_id) === String(unitId)) || null,
    [units, unitId],
  )
  const selectedTopicLabel = useMemo(() => {
    if (!selectedUnit) return ''
    if (!topic) return '장 전체'
    if (topic === '__none') return '장 미지정'
    return topic
  }, [selectedUnit, topic])

  const submitReport = async (row) => {
    if (saving) return
    setSaving(true); setError(''); setMessage('')
    try {
      const res = await workerRequest('/api/admin/question-reports', {
        method: 'POST',
        body: JSON.stringify({ question_id: row.id, reason }),
      })
      setReported((prev) => (prev.includes(Number(row.id)) ? prev : [...prev, Number(row.id)]))
      setOpenReport(null); setReason('')
      setMessage(res?.duplicate
        ? `#${row.id} 문제는 이미 신고가 접수되어 있습니다. 🚨 문제 신고 탭에서 확인할 수 있습니다.`
        : `#${row.id} 문제를 신고 접수했습니다. 🚨 문제 신고 탭에서 확인할 수 있습니다.`)
      if (onReported) onReported()
    } catch (e) {
      if (e.status !== 401) setError(e.message || '신고를 접수하지 못했습니다.')
    } finally {
      setSaving(false)
    }
  }

  const reportedSet = useMemo(() => new Set((reported || []).map(Number)), [reported])

  return (
    <>
      <section className="admin-q-panel">
        <div className="admin-q-filters">
          <label>학년
            <select value={grade} onChange={(e) => changeGrade(e.target.value)}>
              {[1, 2, 3, 4, 5, 6].map((g) => <option key={g} value={g}>{g}학년</option>)}
            </select>
          </label>
          <label>학기
            <select value={semester} onChange={(e) => { setSemester(Number(e.target.value)) }}>
              <option value={1}>1학기</option>
              <option value={2}>2학기</option>
            </select>
          </label>
          <label>과목
            <select value={subject} onChange={(e) => { setSubject(e.target.value) }}>
              {subjects.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="admin-q-unit">단원
            <select value={unitId} onChange={(e) => changeUnit(e.target.value)} disabled={loadingUnits || !units.length}>
              <option value="">{units.length ? '단원을 선택해 주세요' : '출제 가능한 단원이 없습니다'}</option>
              {units.map((unit) => (
                <option key={unit.representative_id} value={unit.representative_id}>
                  {unit.unit_number}. {unit.unit_name} · {unit.question_count}문제
                </option>
              ))}
            </select>
          </label>
          <label className="admin-q-unit">장
            <select value={topic} onChange={(e) => changeTopic(e.target.value)} disabled={!unitId || loadingQuestions}>
              <option value="">장 전체{selectedUnit ? ` (${selectedUnit.question_count}문제)` : ''}</option>
              {(selectedUnit?.topics || []).map((item) => (
                <option key={item.title} value={item.title}>{item.title} · {item.count}문제</option>
              ))}
              {selectedUnit?.untopiced_count > 0 && (
                <option value="__none">장 미지정 · {selectedUnit.untopiced_count}문제</option>
              )}
            </select>
          </label>
          <button type="button" className="light" onClick={() => (unitId ? loadQuestions(unitId, topic) : loadUnits())} disabled={loadingUnits || loadingQuestions}>
            {loadingUnits || loadingQuestions ? '불러오는 중…' : '새로고침'}
          </button>
        </div>
        {!unitId && !loadingUnits && !!units.length && (
          <p className="admin-q-note">
            {grade}학년 {semester}학기 {subject} · 단원 {units.length}개 · 출제 가능한 활성 문제 {comboTotal.toLocaleString()}문제.
            단원을 고르면 장별로 다시 좁힐 수 있습니다.
          </p>
        )}
        {note && <p className="admin-q-note">{note}</p>}
      </section>

      {data?.unit && (
        <div className="admin-q-summary">
          <div>
            <b>{data.unit.unit_number}. {data.unit.unit_name} · {selectedTopicLabel}</b>
            <small>
              {data.unit.grade}학년 {data.unit.semester}학기 {data.unit.subject}
              {(data.unit.publishers || []).length ? ` · 출판사 ${data.unit.publishers.join(', ')}` : ''}
              {' · '}출제 가능 활성 문제 <b className="admin-qi-count">{(data.question_total ?? 0).toLocaleString()}문제</b>
              {(data.hidden_total ?? 0) > 0 && (
                <em className="admin-qi-hidden-note">{` · 🙈 학생 출제 제외 ${data.hidden_total.toLocaleString()}문제`}</em>
              )}
              {data.truncated ? ` (앞 ${data.questions.length}문제만 표시)` : ''}
            </small>
          </div>
        </div>
      )}

      {error && <div className="admin-error wide" role="alert">{error}</div>}
      {message && <div className="admin-qi-message" role="status">{message}</div>}

      {loadingQuestions ? (
        <p className="admin-q-empty">문제를 불러오는 중…</p>
      ) : (
        <div className="admin-q-list">
          {(data?.questions || []).map((row, index) => {
            const visual = visualOf(row)
            const acceptable = Array.isArray(row.acceptable_answers) ? row.acceptable_answers.filter(Boolean) : []
            const rightIndex = answerIndexOf(row)
            const isReported = reportedSet.has(Number(row.id))
            // 검수에서 문구·보기·정답을 고친 문제(questions.edited_at, edit_count)는 빨간 보더와 수정 횟수 배지로 표시합니다.
            const editCount = editCountOf(row)
            // 학생 출제 제외(🙈)로 보관하며 edited_at만 찍힌 문제는 '수정'으로 세지 않습니다(실제 수정 횟수 edit_count 기준).
            const isEdited = row.student_hidden ? (Number(row.edit_count) || 0) > 0 : editCount > 0
            const isNew = isNewQuestion(row)
            const questionText = row.question_type === '주관식'
              ? normalizeBlank(row.question, blankLengthOf(row.answer))
              : row.question
            return (
              <article className={'admin-q-card' + (isEdited ? ' is-edited' : '')} key={row.id}>
                <div className="admin-q-head">
                  <span className="admin-q-no">{index + 1}</span>
                  {isNew && <span className="admin-qi-new-badge" title="최근 48시간 이내 추가된 새 문제" aria-label="새로 추가된 문제">N</span>}
                  <span className="admin-qi-id">#{row.id}</span>
                  <i className={`admin-q-badge ${typeClass(row.question_type)}`}>{typeLabel(row.question_type)}</i>
                  <span className="admin-q-meta">
                    난이도 {row.difficulty || '—'} · {row.topic_name || '장 미지정'}
                    {row.set_no ? ` · ${row.set_no}세트` : ''}
                  </span>
                  <div className="admin-qi-actions">
                    {row.student_hidden && (
                      <em className="admin-qi-hidden" title="학생 출제에서 제외되어 어드민에서만 보이는 문제" aria-label="학생 출제 제외">🙈 학생 출제 제외</em>
                    )}
                    {isEdited && <em className="admin-qi-edited" title={`검수에서 ${editCount}번 수정한 문제`} aria-label={`수정 ${editCount}회`}>✏️ 수정 {editCount}회</em>}
                    {isReported && <em className="admin-qi-reported">신고 접수됨</em>}
                    <button
                      type="button"
                      className="admin-qi-report-btn"
                      onClick={() => { setOpenReport(openReport === row.id ? null : row.id); setReason(''); setMessage('') }}
                    >
                      🚨 신고
                    </button>
                  </div>
                </div>
                {openReport === row.id && (
                  <form className="admin-qi-report-form" onSubmit={(e) => { e.preventDefault(); submitReport(row) }}>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={300}
                      autoFocus
                      placeholder="신고 사유 (비우고 바로 접수해도 됩니다 → '어드민 검수 중 신고')"
                      aria-label="신고 사유"
                    />
                    <button type="submit" disabled={saving}>{saving ? '접수 중…' : '신고 접수'}</button>
                    <button type="button" className="light" onClick={() => { setOpenReport(null); setReason('') }} disabled={saving}>취소</button>
                  </form>
                )}
                <p className="admin-q-text">{richText(questionText)}</p>
                {visual && (visual.kind === 'image'
                  ? <figure className="admin-q-visual admin-qi-visual"><img src={visual.url} alt={visual.alt} loading="lazy" /></figure>
                  : <figure className="admin-q-visual admin-qi-visual" role="img" aria-label={visual.alt} dangerouslySetInnerHTML={{ __html: visual.svg }} />)}
                {Array.isArray(row.options) && row.options.length > 0 && (
                  <ol className="admin-q-options">
                    {(row.question_type === 'OX' ? ['O', 'X'] : row.options).map((option, k) => {
                      const isRight = row.question_type === 'OX' ? (String(row.answer).toUpperCase().startsWith('O') ? k === 0 : k === 1) : k === rightIndex
                      return <li key={k} className={isRight ? 'right' : ''}>{k + 1}. {richText(option)}{isRight ? ' ✓' : ''}</li>
                    })}
                  </ol>
                )}
                <div className="admin-q-answer">
                  <span>정답 <b>{answerTextOf(row)}</b></span>
                  {acceptable.length > 0 && <span className="admin-q-acceptable">허용 정답: {acceptable.join(', ')}</span>}
                </div>
                {row.explanation
                  ? <p className="admin-q-why">해설 · {richText(row.explanation)}</p>
                  : <p className="admin-q-why admin-qi-no-why">해설 없음</p>}
                {isEdited && row.edit_note && (
                  <p className="admin-qi-edit-note">수정 내용 · {row.edit_note}</p>
                )}
              </article>
            )
          })}
          {unitId && !loadingQuestions && !(data?.questions || []).length && (
            <p className="admin-q-empty">선택한 장에 출제 가능한 문제가 없습니다. 장 전체로 다시 확인해 보세요.</p>
          )}
          {!unitId && !units.length && !loadingUnits && !note && (
            <p className="admin-q-empty">단원 목록을 불러오지 못했습니다. 새로고침을 눌러 주세요.</p>
          )}
        </div>
      )}
    </>
  )
}
