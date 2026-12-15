import { useEffect, useState } from 'react'
import { todayLabel, ymd } from '../lib/date.js'
import { SUBJECT_THEME } from '../lib/theme.js'
import { fetchStudentLearningCatalog, fetchStudentLearningRanges, saveStudentLearningRange } from '../lib/supabase.js'

const DAILY_N = 20

const SUBJECTS_BY_GRADE = {
  1: ['국어', '수학', '통합'],
  2: ['국어', '수학', '통합'],
  3: ['국어', '사회', '과학'],
  4: ['국어', '사회', '과학'],
  5: ['국어', '사회', '과학'],
  6: ['국어', '사회', '과학'],
}

const SUBJECT_TO_CODE = {
  국어: 'kor',
  통합: 'mor',
  수학: 'math',
  사회: 'soc',
  과학: 'sci',
}

export default function DailyPage({
  grade,
  accessToken,
  studentId,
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
  openRangePickerRequest = 0,
  loading = false,
  error = '',
}) {
  const activeGrade = onlyGrade ?? grade
  const gradeSubjects = SUBJECTS_BY_GRADE[activeGrade] || SUBJECTS_BY_GRADE[1]

  const [innerSubject, setInnerSubject] = useState(subject || gradeSubjects[0])
  const [catalogByKey, setCatalogByKey] = useState({})
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [rangeConfigs, setRangeConfigs] = useState({})
  const [lockedSubjects, setLockedSubjects] = useState([])
  const [showRangePicker, setShowRangePicker] = useState(false)
  const [isFirstRangeSetup, setIsFirstRangeSetup] = useState(false)
  const [pendingNextSubject, setPendingNextSubject] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [rangeSaving, setRangeSaving] = useState(false)
  const [rangeLoading, setRangeLoading] = useState(false)
  const [rangeError, setRangeError] = useState('')
  const activeSubject = subject && gradeSubjects.includes(subject)
    ? subject
    : gradeSubjects.includes(innerSubject)
      ? innerSubject
      : gradeSubjects[0]
  const activeSem = Number(rangeConfigs[activeSubject]?.semester || semester || onlySemester || 1)
  const selectedUnitId = rangeConfigs[activeSubject]?.unitId || ''
  const selectedTopic = rangeConfigs[activeSubject]?.topic || ''
  const updateActiveRange = (patch) => setRangeConfigs((prev) => ({ ...prev, [activeSubject]: { ...(prev[activeSubject] || {}), ...patch } }))

  useEffect(() => {
    if (!accessToken) return
    let alive = true
    setRangeLoading(true)
    fetchStudentLearningRanges(accessToken, activeGrade, studentId)
      .then((result) => {
        if (!alive) return
        const nextConfigs = {}
        const nextLocked = []
        ;(result.ranges || []).forEach((row) => {
          nextConfigs[row.subject] = { unitId: String(row.unit_id), topic: row.topic_name, semester: Number(row.semester) }
          if (row.week_start === result.week_start) nextLocked.push(row.subject)
        })
        setRangeConfigs(nextConfigs)
        setLockedSubjects(nextLocked)
        const configuredCount = gradeSubjects.filter((subjName) =>
          Boolean(nextConfigs[subjName]?.unitId && nextConfigs[subjName]?.topic)
        ).length
        // 학습 범위가 한 과목도 없는 학생에게만 선택 창을 자동으로 엽니다.
        // 이미 한 과목 이상 설정해 둔 학생이 '다른 과목은 다음에 선택하기'로 닫으면
        // 새로고침·재로그인 때마다 다시 강제로 뜨지 않습니다.
        if (configuredCount === 0) {
          // 1·2학년 첫 학습 범위 설정은 국어부터 시작합니다.
          setInnerSubject('국어')
          if (onSubject) onSubject('국어')
        }
        setIsFirstRangeSetup(configuredCount === 0)
        setShowRangePicker(configuredCount === 0)
      })
      .catch((error) => { if (alive) setRangeError(error.message || '저장된 학습 범위를 불러오지 못했습니다.') })
      .finally(() => { if (alive) setRangeLoading(false) })
    return () => { alive = false }
  }, [accessToken, activeGrade, studentId])

  useEffect(() => {
    if (!pendingNextSubject) return
    setInnerSubject(pendingNextSubject)
    if (onSubject) onSubject(pendingNextSubject)
    setShowRangePicker(true)
    setPendingNextSubject('')
  }, [pendingNextSubject, onSubject])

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
  // 같은 학년·학기에 같은 번호·이름의 단원을 출판사별로 여러 개 배포합니다.
  // (예: 3학년 1학기 사회 '2. 일상에서 만나는 과거' – 아이스크림미디어·비상교육)
  // 목록에는 단원명당 한 번만 보여 주고, 대표 단원은 문제가 가장 많이 준비된 것을 고릅니다.
  const catalogUnits = (() => {
    const source = catalogByKey[activeCatalogKey] || []
    const seen = new Set()
    const unique = source.filter((unit) => {
      const id = String(unit.id)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    const groups = new Map()
    unique.forEach((unit) => {
      const key = `${unit.unit_number}|${unit.unit_name}`
      const current = groups.get(key)
      if (!current || Number(unit.question_count || 0) > Number(current.question_count || 0)) groups.set(key, unit)
    })
    return [...groups.values()].sort((a, b) =>
      (Number(a.unit_number) || 0) - (Number(b.unit_number) || 0) ||
      String(a.unit_name).localeCompare(String(b.unit_name), 'ko'))
  })()
  const catalogUnitLabel = (unit) => `${unit.unit_number}. ${unit.unit_name}`

  useEffect(() => {
    if (openRangePickerRequest <= 0 || !accessToken) return
    let alive = true
    setRangeError('')
    setIsFirstRangeSetup(false)
    setShowRangePicker(true)
    setRangeLoading(true)
    fetchStudentLearningRanges(accessToken, activeGrade, studentId)
      .then((result) => {
        if (!alive) return
        const nextConfigs = {}
        const nextLocked = []
        ;(result.ranges || []).forEach((row) => {
          nextConfigs[row.subject] = { unitId: String(row.unit_id), topic: row.topic_name, semester: Number(row.semester) }
          if (row.week_start === result.week_start) nextLocked.push(row.subject)
        })
        setRangeConfigs(nextConfigs)
        setLockedSubjects(nextLocked)
      })
      .catch((error) => { if (alive) setRangeError(error.message || '저장된 학습 범위를 불러오지 못했습니다.') })
      .finally(() => { if (alive) setRangeLoading(false) })
    return () => { alive = false }
  }, [openRangePickerRequest, accessToken, activeGrade, studentId])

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
      studentId,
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
  }, [accessToken, studentId, activeGrade, activeSem, activeSubject, activeCatalogKey, catalogByKey[activeCatalogKey]])

  const openRangePicker = () => {
    setIsFirstRangeSetup(false)
    setShowRangePicker(true)
    if (!accessToken) return
    // 팝업을 연 동안 나머지 과목 단원도 미리 받아 과목 이동 시 재요청 대기를 없앤다.
    gradeSubjects
      .filter((subjName) => subjName !== activeSubject && !catalogByKey[catalogKey(subjName)])
      .forEach((subjName) => {
        const key = catalogKey(subjName)
        fetchStudentLearningCatalog(accessToken, {
          studentId,
          grade: activeGrade,
          semester: activeSem,
          subject: subjName,
        }).then((result) => {
          setCatalogByKey((prev) => ({ ...prev, [key]: Array.isArray(result.units) ? result.units : [] }))
        }).catch(() => {})
      })
  }

  const selectedUnit = catalogUnits.find((unit) => String(unit.id) === String(selectedUnitId))
  const topics = [...new Set((selectedUnit?.detailed_topics || [])
    .slice()
    .sort((a, b) => (Number(a.topic_order) || 0) - (Number(b.topic_order) || 0))
    .map((topic) => topic.topic_title)
    .filter(Boolean))]
  // 세부 주제가 아직 등록되지 않은 단원은 단원명 자체를 학습 범위로 사용한다.
  // Worker도 detailed_topics가 비어 있으면 unit_name을 허용 주제로 처리한다.
  const selectableTopics = topics.length ? topics : (selectedUnit ? [selectedUnit.unit_name] : [])
  const configuredSubjects = gradeSubjects.filter((subjName) => Boolean(rangeConfigs[subjName]?.unitId && rangeConfigs[subjName]?.topic))
  const missingSubjects = gradeSubjects.filter((subjName) => !configuredSubjects.includes(subjName))

  // 이용권이 없거나 로그인·자녀 정보 문제로 학습을 시작할 수 없는 상태에서는
  // 모달을 닫을 수 있어야 메뉴(로그아웃)나 다른 화면으로 나갈 수 있습니다.
  const rangeBlockedByAccess = /이용권|체험|로그인|자녀를 선택|권한/.test(`${rangeError || ''} ${catalogError || ''}`)

  const handleCloseRangePicker = () => {
    // 범위를 아직 불러오는 중이면 확인할 수 없으므로 닫기를 막지 않습니다.
    if (rangeLoading) {
      setShowRangePicker(false)
      return
    }
    // 이용권·계정 문제로 막힌 상태라면 1과목 설정을 강요하지 않고 닫습니다.
    if (rangeBlockedByAccess) {
      setShowRangePicker(false)
      return
    }
    // 한 과목도 설정하지 않았을 때만 닫기를 막습니다.
    if (configuredSubjects.length === 0) {
      window.alert('최소 1개 과목의 학습 범위를 설정해 주세요.')
      return
    }
    if (missingSubjects.length > 0) {
      const goNext = window.confirm(`아직 설정하지 않은 과목(${missingSubjects.join(', ')})이 있습니다.\n다른 과목은 다음에 선택하시겠습니까?`)
      if (!goNext) {
        // 설정된 과목을 보고 있었다면 아직 설정하지 않은 과목으로 이동해 이어서 고르게 합니다.
        if (!missingSubjects.includes(activeSubject)) handleSelectSubject(missingSubjects[0])
        return
      }
      setShowRangePicker(false)
      // 지금 과목이 미설정이면 설정된 첫 과목으로 바꿔 바로 문제를 풀 수 있게 합니다.
      if (!configuredSubjects.includes(activeSubject)) handleSelectSubject(configuredSubjects[0])
      return
    }
    setShowRangePicker(false)
  }

  const handleCompleteSubjectRange = async () => {
    if (!selectedUnitId || !selectedTopic || !selectedUnit || rangeSaving) return
    if (lockedSubjects.includes(activeSubject)) {
      window.alert('이 과목의 이번 주 학습 범위는 이미 저장되어 변경할 수 없습니다.')
      return
    }
    setRangeSaving(true)
    setRangeError('')
    try {
      await saveStudentLearningRange(accessToken, { studentId, grade: activeGrade, semester: activeSem, subject: activeSubject, unitId: selectedUnitId, topicName: selectedTopic })
      setRangeConfigs((prev) => ({ ...prev, [activeSubject]: { unitId: selectedUnitId, topic: selectedTopic, semester: activeSem } }))
      setLockedSubjects((prev) => prev.includes(activeSubject) ? prev : [...prev, activeSubject])
      const nextSubject = gradeSubjects.find((name) => name !== activeSubject && !lockedSubjects.includes(name) && !(rangeConfigs[name]?.unitId && rangeConfigs[name]?.topic))
      setShowRangePicker(false)
      if (nextSubject) setPendingNextSubject(nextSubject)
      else window.alert('모든 과목의 이번 주 학습 범위가 저장되었습니다.')
    } catch (error) {
      setRangeError(error.message || '학습 범위를 저장하지 못했습니다.')
    } finally {
      setRangeSaving(false)
    }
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
          <div className="streak-left">
            <span className="streak-icon" aria-hidden="true">🔥</span>
            <div className="streak-copy">
              <b>{streak}일 연속</b>
              <small>오늘 완료한 과목 {doneCount}/{gradeSubjects.length}</small>
            </div>
          </div>
          <span className="streak-count">{doneCount} / {gradeSubjects.length}</span>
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

          {showRangePicker && (
            <div className="learning-range-backdrop" role="presentation" onMouseDown={(event) => {
              if (event.target === event.currentTarget) handleCloseRangePicker()
            }}>
              <section className="learning-range-dialog" role="dialog" aria-modal="true" aria-labelledby="learning-range-title">
                <div className="learning-range-heading">
                  <div>
                    <small>{isFirstRangeSetup ? <>처음 접속하셨네요!<br className="learning-range-mobile-break" /> 지금 학교에서 배우고 있는 과목의 장·단원을 선택해 주세요.</> : '이번 주에 배울 장·단원 선택입니다.'}</small>
                    <h2 id="learning-range-title">과목별 학기 · 단원 · 장 선택</h2>
                    <p className="learning-range-notice">{isFirstRangeSetup ? '일주일에 한 번 변경 가능해요.' : '일주일에 한 번만 변경하니 신중하게 선택해 주세요.'}</p>
                  </div>
                  <button type="button" className="learning-range-close" onClick={handleCloseRangePicker} aria-label="닫기">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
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
                        <button type="button" key={s} aria-pressed={activeSem === s} disabled={lockedSubjects.includes(activeSubject)} onClick={() => { if (activeSem !== s) { updateActiveRange({ semester: s, unitId: '', topic: '' }); onSemester(s) } }}>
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
                    disabled={catalogLoading || rangeLoading || catalogUnits.length === 0 || lockedSubjects.includes(activeSubject)}
                  >
                    <option value="">단원을 선택해 주세요</option>
                    {catalogUnits.map((unit) => (
                      <option key={unit.id} value={unit.id}>{catalogUnitLabel(unit)}</option>
                    ))}
                  </select>
                </label>
                <label className="learning-range-field">
                  <span>장</span>
                  <select
                    value={selectedTopic}
                    onChange={(event) => updateActiveRange({ topic: event.target.value })}
                    disabled={rangeLoading || !selectedUnit || selectableTopics.length === 0 || lockedSubjects.includes(activeSubject)}
                  >
                    <option value="">장을 선택해 주세요</option>
                    {selectableTopics.map((topic, index) => <option key={index} value={topic}>{topic}</option>)}
                  </select>
                </label>
                {selectedUnit && topics.length === 0 && <p className="sub">세부 학습 주제가 아직 등록되지 않아 단원 전체를 학습 범위로 선택합니다.</p>}
                {catalogError && <p className="err" role="alert">{catalogError}</p>}
                {rangeError && <p className="err" role="alert">{rangeError}</p>}
                {lockedSubjects.includes(activeSubject) && <p className="sub">이번 주 학습 범위로 저장되어 변경할 수 없습니다. 다음 주 월요일에 다음 장으로 자동 이동합니다.</p>}
                <button
                  type="button"
                  className="btn block"
                  disabled={catalogLoading || rangeSaving || rangeLoading || lockedSubjects.includes(activeSubject) || !selectedUnitId || !selectedTopic}
                  onClick={handleCompleteSubjectRange}
                >
                  {rangeSaving ? '저장 중…' : lockedSubjects.includes(activeSubject) ? '이번 주 설정 완료' : activeSubject + ' 설정 완료'}
                </button>
                {rangeBlockedByAccess && (
                  <button type="button" className="btn ghost block learning-range-skip" onClick={() => setShowRangePicker(false)}>
                    닫고 메뉴로 나가기
                  </button>
                )}
                {configuredSubjects.length > 0 && missingSubjects.length > 0 && (
                  <button type="button" className="btn ghost block learning-range-skip" onClick={handleCloseRangePicker}>
                    다른 과목은 다음에 선택하기
                  </button>
                )}
              </section>
            </div>
          )}
          {selectedUnit && selectableTopics.length === 0 && <p className="sub">이 단원에는 선택할 수 있는 세부 학습 주제(장)가 아직 등록되지 않았습니다.</p>}

          {!showRangePicker && !catalogLoading && !catalogError && catalogUnits.length === 0 && (
            <p className="sub">선택한 학기·과목에 현재 배포 가능한 단원이 없습니다.</p>
          )}
          {catalogError && <p className="err" role="alert">{catalogError}</p>}
        </section>
        {error && <p className="err" role="alert">{error}</p>}

      </main>

      <div className="cta">
        <div className="cta-in">
          <button
            type="button"
            className="btn block"
            disabled={loading || (rangeLoading && !(rangeConfigs[activeSubject]?.unitId && rangeConfigs[activeSubject]?.topic))}
            onClick={() => {
              const activeConfigured = Boolean(rangeConfigs[activeSubject]?.unitId && rangeConfigs[activeSubject]?.topic)
              if (!activeConfigured) {
                // 아직 이 과목의 학습 범위가 없으면 안내만 하지 않고 선택 창을 바로 엽니다.
                setShowRangePicker(true)
                return
              }
              if (!selectedUnitId || !selectedTopic) {
                window.alert('메뉴에서 단원·장 선택을 먼저 완료해 주세요.')
                return
              }
              // 단원 상세 목록이 늦게 도착해도 저장된 unitId/topic으로 바로 시작합니다.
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
