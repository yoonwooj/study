import { useEffect, useState } from 'react'
import { todayLabel, ymd } from '../lib/date.js'
import { SUBJECT_THEME } from '../lib/theme.js'
import { fetchStudentLearningCatalog } from '../lib/supabase.js'

const DAILY_N = 20

const SUBJECTS_BY_GRADE = {
  1: ['국어', '통합', '바른생활'],
  2: ['국어', '통합', '바른생활'],
  3: ['국어', '사회', '과학'],
  4: ['국어', '사회', '과학'],
  5: ['국어', '사회', '과학'],
  6: ['국어', '사회', '과학'],
}

const SUBJECT_TO_CODE = {
  국어: 'kor',
  통합: 'mor',
  바른생활: 'mor',
  사회: 'soc',
  과학: 'sci',
}

export default function DailyPage({
  grade,
  accessToken,
  subject,
  onSubject,
  semester = null,
  onSemester,
  daily,
  streak,
  onStart,
  onlyGrade,
  onlySemester,
  unitName = '',
  loading = false,
  error = '',
}) {
  const activeGrade = onlyGrade ?? grade
  const activeSem = semester != null ? Number(semester) : (onlySemester != null ? Number(onlySemester) : 1)
  const gradeSubjects = SUBJECTS_BY_GRADE[activeGrade] || SUBJECTS_BY_GRADE[1]

  const [innerSubject, setInnerSubject] = useState(subject || gradeSubjects[0])
  const [catalogByKey, setCatalogByKey] = useState({})
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [rangeConfigs, setRangeConfigs] = useState({})
  const [showRangePicker, setShowRangePicker] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const activeSubject = subject && gradeSubjects.includes(subject)
    ? subject
    : gradeSubjects.includes(innerSubject)
      ? innerSubject
      : gradeSubjects[0]
  const selectedUnitId = rangeConfigs[activeSubject]?.unitId || ''
  const selectedTopic = rangeConfigs[activeSubject]?.topic || ''
  const updateActiveRange = (patch) => setRangeConfigs((prev) => ({ ...prev, [activeSubject]: { ...(prev[activeSubject] || {}), ...patch } }))

  useEffect(() => {
    if (!gradeSubjects.includes(activeSubject)) {
      const next = gradeSubjects[0]
      setInnerSubject(next)
      if (onSubject) onSubject(next)
    }
  }, [activeGrade])

  const handleSelectSubject = (subjName) => {
    setInnerSubject(subjName)
    if (onSubject) onSubject(subjName)
  }

  const catalogKey = (subjName) => `${activeGrade}|${activeSem}|${subjName}`
  const activeCatalogKey = catalogKey(activeSubject)
  const catalogUnits = catalogByKey[activeCatalogKey] || []

  useEffect(() => {
    let alive = true
    const key = activeCatalogKey
    if (catalogByKey[key]) {
      setCatalogLoading(false)
      setCatalogError('')
      return () => { alive = false }
    }
    setCatalogLoading(true)
    setCatalogError('')
    if (!accessToken) {
      setCatalogLoading(false)
      return () => { alive = false }
    }
    fetchStudentLearningCatalog(accessToken, {
      grade: activeGrade,
      semester: activeSem,
      subject: activeSubject,
    }).then((result) => {
      if (!alive) return
      setCatalogByKey((prev) => ({ ...prev, [key]: Array.isArray(result.units) ? result.units : [] }))
    }).catch((error) => {
      if (alive) setCatalogError(error.message || '단원 목록을 불러오지 못했습니다.')
    }).finally(() => {
      if (alive) setCatalogLoading(false)
    })
    return () => { alive = false }
  }, [accessToken, activeGrade, activeSem, activeSubject, activeCatalogKey, catalogByKey[activeCatalogKey]])

  const openRangePicker = () => {
    setShowRangePicker(true)
    if (!accessToken) return
    // 팝업을 연 동안 나머지 과목 단원도 미리 받아 과목 이동 시 재요청 대기를 없앤다.
    gradeSubjects
      .filter((subjName) => subjName !== activeSubject && !catalogByKey[catalogKey(subjName)])
      .forEach((subjName) => {
        const key = catalogKey(subjName)
        fetchStudentLearningCatalog(accessToken, {
          grade: activeGrade,
          semester: activeSem,
          subject: subjName,
        }).then((result) => {
          setCatalogByKey((prev) => ({ ...prev, [key]: Array.isArray(result.units) ? result.units : [] }))
        }).catch(() => {})
      })
  }

  const selectedUnit = catalogUnits.find((unit) => String(unit.id) === String(selectedUnitId))
  const topics = (selectedUnit?.detailed_topics || [])
    .map((topic) => topic.topic_title)
    .filter(Boolean)
  // 세부 주제가 아직 등록되지 않은 단원은 단원명 자체를 학습 범위로 사용한다.
  // Worker도 detailed_topics가 비어 있으면 unit_name을 허용 주제로 처리한다.
  const selectableTopics = topics.length ? topics : (selectedUnit ? [selectedUnit.unit_name] : [])
  const configuredSubjects = gradeSubjects.filter((subjName) => Boolean(rangeConfigs[subjName]?.unitId && rangeConfigs[subjName]?.topic))
  const missingSubjects = gradeSubjects.filter((subjName) => !configuredSubjects.includes(subjName))

  const handleCloseRangePicker = () => {
    if (missingSubjects.length > 0) {
      window.alert('아직 학습 범위를 선택하지 않은 과목이 있습니다. ' + missingSubjects.join(', ') + ' 과목의 학기·단원·장을 선택해 주세요.')
      return
    }
    setShowRangePicker(false)
  }

  const handleCompleteSubjectRange = () => {
    if (!selectedUnitId || !selectedTopic || !selectedUnit) return
    setShowRangePicker(false)
    onStart(activeGrade, activeSem, activeSubject, selectedUnitId, selectedTopic, selectedUnit.unit_name || '')
  }

  const today = ymd()
  const recKey = activeSem
    ? `${today}|${activeGrade}|${activeSem}|${activeSubject}`
    : `${today}|${activeGrade}|${activeSubject}`
  const rec = daily[recKey]
  const doneCount = gradeSubjects.filter((subjName) => {
    const key = activeSem
      ? `${today}|${activeGrade}|${activeSem}|${subjName}`
      : `${today}|${activeGrade}|${subjName}`
    return Boolean(daily[key])
  }).length
  const showSemesterRow = typeof onSemester === 'function'

  return (
    <>
      <main className="page">
        <section className="hero">
          <small>{todayLabel()}</small>
          <b>⭐ 오늘의 학습 · {activeGrade}학년{activeSem ? ` ${activeSem}학기` : ''} · {activeSubject}</b>
        </section>

        <section className="card streak">
          <div><b>🔥 {streak}일 연속</b><small>오늘 완료한 과목 {doneCount}/{gradeSubjects.length}</small></div>
        </section>

        <section className="sel">
          <div className="sel-row">
            <span className="lbl">문제 풀 과목</span>
            <div className="subject-pills" role="group" aria-label="문제 풀 과목 선택">
              {gradeSubjects.map((subjName) => (
                <button
                  type="button"
                  key={subjName}
                  data-theme={SUBJECT_THEME[subjName] || SUBJECT_TO_CODE[subjName] || 'kor'}
                  aria-pressed={activeSubject === subjName}
                  onClick={() => handleSelectSubject(subjName)}
                >
                  {subjName}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="learning-range-trigger"
            onClick={openRangePicker}
            aria-haspopup="dialog"
            aria-expanded={showRangePicker}
          >
            <span>
              <small>이번 주 학습 범위 · {configuredSubjects.length}/{gradeSubjects.length}과목 설정 완료</small>
              <strong>{activeSubject}: {selectedUnit ? selectedUnit.unit_name : '단원 미선택'} · {selectedTopic || '장 미선택'}</strong>
            </span>
            <span className="learning-range-edit">변경 <b aria-hidden="true">⌄</b></span>
          </button>

          {showRangePicker && (
            <div className="learning-range-backdrop" role="presentation" onMouseDown={(event) => {
              if (event.target === event.currentTarget) handleCloseRangePicker()
            }}>
              <section className="learning-range-dialog" role="dialog" aria-modal="true" aria-labelledby="learning-range-title">
                <div className="learning-range-heading">
                  <div>
                    <small>이번 주에 배울 장·단원 선택입니다.</small>
                    <h2 id="learning-range-title">과목별 학기 · 단원 · 장 선택</h2>
                    <p className="learning-range-notice">일주일에 한 번만 변경하니 신중하게 선택해 주세요.</p>
                  </div>
                  <button type="button" className="learning-range-close" onClick={handleCloseRangePicker} aria-label="닫기">×</button>
                </div>
                <div className="learning-range-field">
                  <span>과목</span>
                  <div className="subject-pills learning-range-subjects" role="group" aria-label="과목별 학습 범위 설정">
                    {gradeSubjects.map((subjName) => (
                      <button type="button" key={subjName} data-theme={SUBJECT_THEME[subjName] || SUBJECT_TO_CODE[subjName] || 'kor'} aria-pressed={activeSubject === subjName} onClick={() => handleSelectSubject(subjName)}>
                        {subjName}{rangeConfigs[subjName]?.unitId && rangeConfigs[subjName]?.topic ? ' ✓' : ''}
                      </button>
                    ))}
                  </div>
                </div>
                {showSemesterRow && (
                  <div className="learning-range-field">
                    <span>학기</span>
                    <div className="seg" role="group" aria-label="학기 선택">
                      {[1, 2].map((s) => (
                        <button type="button" key={s} aria-pressed={activeSem === s} onClick={() => { if (activeSem !== s) { setRangeConfigs({}); setCatalogByKey({}) } onSemester(s) }}>
                          {s}학기
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <label className="learning-range-field">
                  <span>단원</span>
                  <select
                    value={selectedUnitId}
                    onChange={(event) => {
                      updateActiveRange({ unitId: event.target.value, topic: '' })
                    }}
                    disabled={catalogLoading || catalogUnits.length === 0}
                  >
                    <option value="">단원을 선택해 주세요</option>
                    {catalogUnits.map((unit) => (
                      <option key={unit.id} value={unit.id}>{unit.unit_number}. {unit.unit_name}</option>
                    ))}
                  </select>
                </label>
                <label className="learning-range-field">
                  <span>장</span>
                  <select
                    value={selectedTopic}
                    onChange={(event) => updateActiveRange({ topic: event.target.value })}
                    disabled={!selectedUnit || selectableTopics.length === 0}
                  >
                    <option value="">장을 선택해 주세요</option>
                    {selectableTopics.map((topic, index) => <option key={index} value={topic}>{topic}</option>)}
                  </select>
                </label>
                {selectedUnit && topics.length === 0 && <p className="sub">세부 학습 주제가 아직 등록되지 않아 단원 전체를 학습 범위로 선택합니다.</p>}
                {catalogError && <p className="err" role="alert">{catalogError}</p>}
                <button
                  type="button"
                  className="btn block"
                  disabled={catalogLoading || !selectedUnitId || !selectedTopic}
                  onClick={handleCompleteSubjectRange}
                >
                  {activeSubject} 설정 완료
                </button>
              </section>
            </div>
          )}
          {selectedUnit && selectableTopics.length === 0 && <p className="sub">이 단원에는 선택할 수 있는 세부 학습 주제(장)가 아직 등록되지 않았습니다.</p>}

          {!showRangePicker && !catalogLoading && !catalogError && catalogUnits.length === 0 && (
            <p className="sub">선택한 학기·과목에 현재 배포 가능한 단원이 없습니다.</p>
          )}
          {catalogError && <p className="err" role="alert">{catalogError}</p>}
        </section>

        <section className="card">
          <h2>{activeSubject} 문제 풀기</h2>
          <p className="sub">선택한 범위에 등록된 문제를 출제합니다. 준비된 문제 수에 따라 20개보다 적을 수 있어요. 틀린 문제는 오답노트에 모여요.</p>
          {rec && <p className="best">🏅 오늘 최고 점수 {rec.score}/{rec.total}</p>}
          {error && <p className="err" role="alert">{error}</p>}
        </section>
      </main>

      <div className="cta">
        <div className="cta-in">
          <button
            type="button"
            className="btn block"
            disabled={loading || catalogLoading}
            onClick={() => {
              if (!selectedUnitId || !selectedTopic) {
                setShowRangePicker(true)
                return
              }
              onStart(activeGrade, activeSem, activeSubject, selectedUnitId, selectedTopic, selectedUnit?.unit_name || '')
            }}
          >
            {loading ? '문제 준비 중…' : `${activeSubject} 문제 풀기`}
          </button>
        </div>
      </div>
    </>
  )
}
// import { useMemo } from 'react'
// import { dailyQs, DAILY_N } from '../lib/daily.js'
// import { dayIndex, todayLabel, ymd } from '../lib/date.js'

// export default function DailyPage({ grade, onGrade, daily, streak, onStart, onlyGrade }) {
//   const grades = onlyGrade ? [onlyGrade] : [1, 2, 3, 4, 5, 6]
//   const day = dayIndex()
//   const plan = useMemo(() => dailyQs(grade, day), [grade, day])
//   const today = ymd()
//   const rec = daily[`${today}|${grade}`]
//   const doneCount = grades.filter((g) => daily[`${today}|${g}`]).length
//   const cnt = (sj) => plan.filter((q) => q._ctx.subj === sj).length
//   return (
//     <>
//       <main className="page">
//         <section className="hero"><small>{todayLabel()}</small><b>⭐ 오늘의 학습 · {grade}학년</b></section>
//         <section className="card streak">
//           <div><b>🔥 {streak}일 연속</b><small>오늘 완료한 학년 {doneCount}/{grades.length}</small></div>
//         </section>
//         <section className="sel">
//           <div className="sel-row"><span className="lbl">학년</span>
//             <div className="grades" role="group" aria-label="학년 선택">
//               {grades.map((g) => (
//                 <button key={g} aria-pressed={g === grade} onClick={() => onGrade(g)}><b>{g}</b><small>{daily[`${today}|${g}`] ? '✓완료' : '학년'}</small></button>
//               ))}
//             </div>
//           </div>
//         </section>
//         <section className="card">
//           <h2>오늘의 {plan.length}문제</h2>
//           <ul className="ulist">
//             <li><span>국</span>국어<em>{cnt('kor')}문제</em></li>
//             <li><span>도</span>도덕<em>{cnt('mor')}문제</em></li>
//           </ul>
//           <p className="sub">날짜가 바뀌면 새 문제가 나와요. 틀린 문제는 오답노트에 모여요.</p>
//           {rec && <p className="best">🏅 오늘 최고 점수 {rec.score}/{rec.total}</p>}
//         </section>
//       </main>
//       <div className="cta"><div className="cta-in">
//         <button className="btn block" disabled={plan.length === 0} onClick={() => onStart(grade)}>{plan.length === 0 ? '문제 준비 중' : rec ? `다시 풀기 (${Math.min(plan.length, DAILY_N)}문제)` : `오늘의 학습 시작 (${Math.min(plan.length, DAILY_N)}문제)`}</button>
//       </div></div>
//     </>
//   )
// }
