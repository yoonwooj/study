import { useEffect, useState } from 'react'
import { SUBJECTS } from '../curriculum.js'
import { CORE_N, answerText } from '../lib/quiz.js'
import { loadEbsLectureLinks, findUnitLecture, lectureLabel } from '../lib/ebsLecture.js'
import { richText } from '../lib/richText.jsx'

const SUBJECT_NAMES = {
  kor: '국어',
  math: '수학',
  mor: '도덕',
  soc: '사회',
  sci: '과학',
  eth: '도덕',
  eng: '영어',
  int: '통합',
}

const GRADE_SUBJECT_CODES = {
  1: ['kor', 'math', 'int'],
  2: ['kor', 'math', 'int'],
  3: ['kor', 'soc', 'sci'],
  4: ['kor', 'soc', 'sci'],
  5: ['kor', 'soc', 'sci'],
  6: ['kor', 'soc', 'sci'],
}

const labelOfSubject = (code, grade) => {
  if ((code === 'eth' || code === 'mor') && Number(grade) <= 2) return '통합'
  if (code === 'eth' || code === 'mor') return '도덕'
  return SUBJECTS[code] || SUBJECT_NAMES[code] || code || '과목'
}

const matchesNoteSubject = (noteSubj, selectedSubj, grade) => {
  if (!noteSubj) return selectedSubj === 'kor'
  if (noteSubj === selectedSubj) return true
  if (noteSubj === 'mor' || noteSubj === 'eth') {
    if (Number(grade) <= 2) return selectedSubj === 'int'
    return selectedSubj === 'eth'
  }
  return false
}

export default function NotesPage({ subj, grade = 1, notes, onDelete, onStart, onSubjectChange }) {
  const activeGrade = Number(grade) || 1
  const gradeSubjects = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]

  const gradeNotes = notes.filter((x) => Number(x.g) === activeGrade)

  const [selectedSubj, setSelectedSubj] = useState(() =>
    gradeSubjects.includes(subj) ? subj : gradeSubjects[0]
  )

  useEffect(() => {
    const nextSubjects = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]
    if (nextSubjects.includes(subj)) {
      setSelectedSubj(subj)
    } else if (!nextSubjects.includes(selectedSubj)) {
      const fallback = nextSubjects[0]
      setSelectedSubj(fallback)
      if (onSubjectChange) onSubjectChange(fallback)
    }
  }, [activeGrade, subj])

  const handleSelectSubj = (code) => {
    setSelectedSubj(code)
    if (onSubjectChange) onSubjectChange(code)
  }

  const shown = gradeNotes.filter((x) => matchesNoteSubject(x.subj, selectedSubj, activeGrade))

  const [ebsLinks, setEbsLinks] = useState(null)
  useEffect(() => {
    let alive = true
    loadEbsLectureLinks().then((data) => { if (alive) setEbsLinks(data) })
    return () => { alive = false }
  }, [])

  // 오답노트에 담긴 단원마다 EBS 만점왕 강의를 하나씩 찾습니다(같은 단원은 한 번만).
  // 통합(1~2학년)·한글 놀이처럼 EBS 강좌가 없는 단원은 자연스럽게 빠집니다.
  const unitLectures = (() => {
    if (!ebsLinks || shown.length === 0) return []
    const seen = new Set()
    const found = []
    shown.forEach((nt) => {
      const unit = nt.unit || ''
      const grade = Number(nt.g) || activeGrade
      const dedupeKey = `${grade}|${nt.s || ''}|${unit}`
      if (!unit || seen.has(dedupeKey)) return
      const lecture = findUnitLecture(ebsLinks, {
        grade,
        semester: nt.s ? Number(nt.s) : null,
        subject: labelOfSubject(nt.subj, grade),
        unitName: unit,
      })
      if (!lecture) return
      seen.add(dedupeKey)
      found.push({ key: dedupeKey, unit, lecture })
    })
    return found
  })()

  return (
    <>
      <main className="page notes-page" data-subject={selectedSubj}>
        <section className="hero" data-subject={selectedSubj}>
          <small>{activeGrade}학년 · {labelOfSubject(selectedSubj, activeGrade)} 오답노트</small>
          <b>틀린 문제 {shown.length}개</b>
        </section>

        <section className="sel">
          <div className="sel-row">
            <div className="subject-pills" role="group" aria-label="과목 선택">
              {gradeSubjects.map((code) => (
                <button
                  type="button"
                  key={code}
                  data-theme={code === 'mor' ? 'eth' : code}
                  aria-pressed={selectedSubj === code}
                  onClick={() => handleSelectSubj(code)}
                >
                  {labelOfSubject(code, activeGrade)}
                </button>
              ))}
            </div>
          </div>
        </section>

        {shown.length === 0 ? (
          <p className="sub empty">
            틀린 문제가 없어요. 🎉<br />
            문제를 풀다 틀리면 여기에 모여요.
          </p>
        ) : (
          <>
            {unitLectures.length > 0 && (
              <section className="card ebs-lecture" aria-label="단원별 EBS 개념 강의">
                <div className="ebs-lecture-head">
                  <b>📺 틀린 단원 개념 강의</b>
                  <small>무료 · EBS 로그인 후 전체 재생</small>
                </div>
                {unitLectures.map(({ key, unit, lecture }) => (
                  <a
                    key={key}
                    className="ebs-lecture-row"
                    href={lecture.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span className="ebs-lecture-unit">{unit}</span>
                    <span className="ebs-lecture-meta">
                      {`${lecture.course} · ${lecture.no}강 '${lectureLabel(lecture)}'`}
                    </span>
                    <span className="ebs-lecture-go">EBS에서 보기 →</span>
                  </a>
                ))}
              </section>
            )}
            <p className="sub">다시 풀어서 맞히면 오답노트에서 자동으로 사라져요.</p>
            {shown.map((nt) => (
              <div key={nt.key} className="note">
                <div className="note-top">
                  <span className="meta">
                    {labelOfSubject(nt.subj, activeGrade)} · {nt.unit}
                  </span>
                  <button
                    type="button"
                    className="del"
                    onClick={() => onDelete(nt.key)}
                    aria-label="오답노트에서 삭제"
                  >
                    ✕
                  </button>
                </div>
                <b>{richText(nt.q.q)}</b>
                <p>정답: <strong>{answerText(nt.q)}</strong></p>
                <p className="why">{richText(nt.q.e)}</p>
              </div>
            ))}
          </>
        )}
      </main>

      <div className="cta" data-subject={selectedSubj}>
        <div className="cta-in">
          <button
            type="button"
            className="btn block"
            disabled={shown.length === 0}
            onClick={() => onStart(shown)}
          >
            {shown.length === 0
              ? '풀 문제가 없어요'
              : `📝 ${Math.min(shown.length, CORE_N)}문제 다시 풀기`}
          </button>
        </div>
      </div>
    </>
  )
}
