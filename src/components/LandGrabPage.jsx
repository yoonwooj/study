import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import {
  LG_ROWS, LG_COLS, LG_SUBJECTS, lgCoord, lgWeekLabel, lgResultSeenKey, lgTutorialSeenKey,
  fetchLandGrabState, askLandGrabQuestion, answerLandGrabQuestion, runLandGrabTest,
} from '../lib/landGrab.js'
import './LandGrabPage.css'

const LINK_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 15l6-6" /><path d="M11 6l.5-.5a4 4 0 0 1 5.7 5.7l-.5.5" /><path d="M13 18l-.5.5a4 4 0 0 1-5.7-5.7l.5-.5" />
  </svg>
)
const CLOCK_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
  </svg>
)

const TUTORIAL_STEPS = [
  {
    no: 'STEP 1',
    title: '오늘 학습 완료 → 🚩 깃발 1개 받기',
    desc: '오늘 학습을 1과목 끝내면 깃발 1개를 받아요. 깃발은 하루에 1개!',
    art: (
      <svg viewBox="0 0 120 84" aria-hidden="true">
        <rect x="5" y="10" width="56" height="64" rx="12" fill="#F8FAFC" stroke="#E2E8F0" strokeWidth="1.5" />
        <rect x="15" y="21" width="24" height="6" rx="3" fill="#CBD5E1" />
        <rect x="15" y="33" width="36" height="6" rx="3" fill="#E2E8F0" />
        <rect x="15" y="45" width="28" height="6" rx="3" fill="#E2E8F0" />
        <circle cx="50" cy="62" r="11" fill="#ECFDF5" stroke="#10B981" strokeWidth="1.5" />
        <path d="M45 62l3.5 3.5 6.5-7.5" fill="none" stroke="#10B981" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M65 42h8m-3-3 3 3-3 3" fill="none" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="82" y="10" width="32" height="64" rx="12" fill="#FFF7E6" stroke="#FDE4B0" strokeWidth="1.5" />
        <path d="M94 62V22" stroke="#B45309" strokeWidth="3.4" strokeLinecap="round" />
        <path d="M94 23l16 6-16 8z" fill="#F59E0B" />
      </svg>
    ),
  },
  {
    no: 'STEP 2',
    title: '빈 칸을 눌러 1문제 맞히고 내 땅으로!',
    desc: '빈 칸을 고르면 짧은 객관식 문제가 나와요. 맞히면 내 땅, 틀리면 깃발만 사라져요.',
    art: (
      <svg viewBox="0 0 120 84" aria-hidden="true">
        {[0, 1, 2].map((r) => [0, 1, 2].map((c) => {
          const picked = r === 1 && c === 1
          return (
            <rect key={`${r}-${c}`} x={5 + c * 17} y={14 + r * 17} width="14" height="14" rx="4"
              fill={picked ? '#2563EB' : '#FFFFFF'} stroke={picked ? '#2563EB' : '#CBD5E1'} strokeWidth="1.3"
              strokeDasharray={picked ? undefined : '3 2.5'} />
          )
        }))}
        <path d="M58 42h7m-3-3 3 3-3 3" fill="none" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="70" y="8" width="46" height="66" rx="12" fill="#F8FAFC" stroke="#E2E8F0" strokeWidth="1.5" />
        <rect x="77" y="17" width="32" height="6" rx="3" fill="#CBD5E1" />
        <rect x="77" y="30" width="32" height="12" rx="5" fill="#EFF6FF" stroke="#2563EB" strokeWidth="1.4" />
        <circle cx="101" cy="36" r="3.6" fill="#2563EB" />
        <rect x="77" y="46" width="32" height="12" rx="5" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="1.4" />
        <rect x="77" y="62" width="20" height="6" rx="3" fill="#E2E8F0" />
      </svg>
    ),
  },
  {
    no: 'STEP 3',
    title: '3칸 이상 이으면 +2점 · ★ 2배 칸',
    desc: '가로·세로로 내 땅을 3칸 이상 이으면 연결 보너스! ★ 2배 칸은 점령하면 4점이에요.',
    art: (
      <svg viewBox="0 0 120 84" aria-hidden="true">
        <rect x="6" y="18" width="22" height="22" rx="6" fill="#3B82F6" />
        <rect x="30" y="18" width="22" height="22" rx="6" fill="#3B82F6" />
        <rect x="54" y="18" width="22" height="22" rx="6" fill="#2563EB" />
        <rect x="28" y="26" width="30" height="6" fill="#2563EB" />
        <rect x="24" y="48" width="46" height="18" rx="9" fill="#10B981" />
        <text x="47" y="61" textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#FFFFFF" fontFamily="Pretendard, sans-serif">+2점</text>
        <rect x="82" y="14" width="32" height="32" rx="9" fill="#FFF7E6" stroke="#F2C879" strokeWidth="1.5" strokeDasharray="3 2.5" />
        <text x="98" y="31" textAnchor="middle" fontSize="14" fontWeight="800" fill="#F59E0B" fontFamily="Pretendard, sans-serif">★</text>
        <rect x="88" y="34" width="20" height="9" rx="4" fill="#F59E0B" />
        <text x="98" y="41" textAnchor="middle" fontSize="7" fontWeight="800" fill="#FFFFFF" fontFamily="Pretendard, sans-serif">2배</text>
        <text x="98" y="62" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#B45309" fontFamily="Pretendard, sans-serif">4점!</text>
      </svg>
    ),
  },
  {
    no: 'STEP 4',
    title: '일요일 자정 마감 → 1등 결과 발표',
    desc: '일요일 자정에 주간 보드가 끝나고 우승자와 1~3위 결과가 발표돼요.',
    art: (
      <svg viewBox="0 0 120 84" aria-hidden="true">
        <circle cx="60" cy="26" r="17" fill="#FEF3C7" stroke="#FDE4B0" strokeWidth="1.5" />
        <text x="60" y="33" textAnchor="middle" fontSize="19" fontFamily="'Noto Color Emoji','Apple Color Emoji',sans-serif">🏆</text>
        <rect x="20" y="58" width="24" height="20" rx="5" fill="#E5E7EB" />
        <rect x="46" y="46" width="28" height="32" rx="5" fill="#FBBF24" />
        <rect x="76" y="64" width="24" height="14" rx="5" fill="#FCD9A0" />
        <text x="32" y="72" textAnchor="middle" fontSize="10" fontWeight="800" fill="#4B5563" fontFamily="Pretendard, sans-serif">2</text>
        <text x="60" y="67" textAnchor="middle" fontSize="14" fontWeight="800" fill="#78350F" fontFamily="Pretendard, sans-serif">1</text>
        <text x="88" y="74" textAnchor="middle" fontSize="9" fontWeight="800" fill="#78350F" fontFamily="Pretendard, sans-serif">3</text>
      </svg>
    ),
  },
]

const subjectOf = (code) => LG_SUBJECTS[code] || { label: '?', ico: '❓' }
const ownerClass = (slot) => (slot === 0 ? 'mine' : slot === 1 ? 'opp1' : slot === 2 ? 'opp2' : 'empty')

function readFlag(key) {
  try { return window.localStorage.getItem(key) === '1' } catch { return false }
}
function writeFlag(key) {
  try { window.localStorage.setItem(key, '1') } catch { /* 저장소 제한 환경 */ }
}
function readResultSeen(key) {
  try { return window.localStorage.getItem(key) || '' } catch { return '' }
}
function writeResultSeen(key, boardId) {
  try { if (boardId) window.localStorage.setItem(key, String(boardId)) } catch { /* 저장소 제한 환경 */ }
}

function RankingTable({ participants }) {
  const medals = ['🥇', '🥈', '🥉']
  return (
    <div className="lg-rank-table" role="table" aria-label="최종 순위표">
      <div className="lg-rank-head" role="row">
        <span role="columnheader">참가자</span>
        <span role="columnheader">땅 수</span>
        <span role="columnheader">연결 보너스</span>
        <span role="columnheader">총점</span>
      </div>
      {participants.map((p) => (
        <div key={p.slot} className={'lg-result-row' + (p.is_me ? ' me' : '')} role="row">
          <span className="lg-result-name" role="cell">
            {p.rank <= 3
              ? <span className="lg-result-medal" aria-hidden="true">{medals[p.rank - 1]}</span>
              : <span className="lg-result-medal num" aria-hidden="true">{p.rank}</span>}
            <b>{p.is_me ? '나' : p.name}</b>
          </span>
          <span className="num" role="cell">{p.tiles}칸<small>기본 {p.base}점</small></span>
          <span className="num plus" role="cell">+{p.bonus}점</span>
          <span className="num total" role="cell">{p.total}점</span>
        </div>
      ))}
    </div>
  )
}

function ResultModal({ modal, onClose }) {
  const result = modal?.result || null
  const kind = modal?.kind || 'empty'
  useEffect(() => {
    if (!modal) return undefined
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, onClose])

  if (!result) {
    return (
      <div className="lg-modal-scrim" onClick={onClose}>
        <section className="lg-result-card" role="dialog" aria-modal="true" aria-label="주간 결과" onClick={(e) => e.stopPropagation()}>
          <div className="lg-result-head">
            <div>
              <span className="lg-result-eyebrow">🏆 주간 결과</span>
              <h2 className="lg-result-title">아직 발표된 결과가 없어요</h2>
            </div>
            <button type="button" className="lg-result-close" aria-label="닫기" onClick={onClose}>✕</button>
          </div>
          <div className="lg-result-hero">
            <div className="lg-trophy muted" aria-hidden="true">🏆</div>
            <p className="lg-result-note">이번 주 5×5 지식 지도가 25칸 모두 차거나<br />일요일 자정이 지나면 우승자와 1~3위 결과가 발표돼요.</p>
          </div>
          <button type="button" className="lg-result-btn-ok" onClick={onClose}>확인</button>
        </section>
      </div>
    )
  }

  const winner = result.winner
  const winnerName = winner?.is_me ? '나' : (winner?.name || '우승자')
  const isLastWeek = kind === 'lastweek'
  const reasonText = result.reason === 'board_full' ? '25칸 완판!' : '일요일 자정 마감'

  return (
    <div className="lg-modal-scrim" onClick={onClose}>
      <section className="lg-result-card" role="dialog" aria-modal="true" aria-label={`${isLastWeek ? '지난주' : '이번 주'} 지식 땅따먹기 결과`} onClick={(e) => e.stopPropagation()}>
        <div className="lg-result-head">
          <div>
            <span className="lg-result-eyebrow">🏆 {isLastWeek ? '지난주 결과' : '주간 결과'} · {reasonText}</span>
            <h2 className="lg-result-title">{lgWeekLabel(result.week_start, result.week_end)} 최종 결과</h2>
            <span className="lg-result-week">지식 땅따먹기 주간 순위표</span>
          </div>
          <button type="button" className="lg-result-close" aria-label="결과 닫기" onClick={onClose}>✕</button>
        </div>

        <div className="lg-result-hero">
          <div className="lg-trophy" aria-hidden="true">🏆</div>
          <span className="lg-winner-label">우승자</span>
          <strong className="lg-winner-name">{winnerName}</strong>
          <span className="lg-winner-score">총점 <b>{winner?.total ?? 0}점</b></span>
          {result.me_won ? (
            <span className="lg-cheer">🎉 축하해요! 내가 1위 우승자!</span>
          ) : result.me ? (
            <p className="lg-result-note">내 순위는 {result.me.rank}위 · {result.me.total}점! 다음 주에 다시 도전해 봐요.</p>
          ) : null}
        </div>

        <RankingTable participants={result.participants || []} />
        <div className="lg-result-formula">
          <span>기본 2점</span><b>·</b><span>★ 2배 칸 4점</span><b>·</b><span>3칸 이상 연결 +2점씩</span><b>=</b><span><b>총점</b></span>
        </div>
        <button type="button" className="lg-result-btn-ok" onClick={onClose}>확인</button>
      </section>
    </div>
  )
}

export default function LandGrabPage({ accessToken, studentId, userId }) {
  const [state, setState] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)
  const [toast, setToast] = useState('')
  const [askBusy, setAskBusy] = useState(false)
  const [answerBusy, setAnswerBusy] = useState(false)
  const [quiz, setQuiz] = useState(null)
  const [picked, setPicked] = useState(null)
  const [answerResult, setAnswerResult] = useState(null)
  const [sheetError, setSheetError] = useState('')
  const [resultModal, setResultModal] = useState(null)
  const [testBusy, setTestBusy] = useState('')

  const tutorialKey = lgTutorialSeenKey(userId, studentId)
  const resultSeenKey = lgResultSeenKey(userId, studentId)
  const [tutorialOpen, setTutorialOpen] = useState(() => !readFlag(tutorialKey))

  useEffect(() => {
    setTutorialOpen(!readFlag(tutorialKey))
  }, [tutorialKey])

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(''), 3400)
    return () => window.clearTimeout(timer)
  }, [toast])

  const applyState = useCallback((data, { auto = true } = {}) => {
    setState(data)
    if (!auto) return
    const seen = readResultSeen(resultSeenKey)
    if (data?.just_finished_last_week && data.last_week && seen !== data.last_week.board_id) {
      setResultModal({ result: data.last_week, kind: 'lastweek' })
      writeResultSeen(resultSeenKey, data.last_week.board_id)
    } else if (data?.board?.status === 'finished' && data.board_result && seen !== data.board_result.board_id) {
      setResultModal({ result: data.board_result, kind: 'board' })
      writeResultSeen(resultSeenKey, data.board_result.board_id)
    }
  }, [resultSeenKey])

  const loadState = useCallback(async ({ auto = true, silent = false } = {}) => {
    if (!accessToken || !studentId) return null
    if (!silent) setLoading(true)
    setError('')
    try {
      const data = await fetchLandGrabState(accessToken, studentId)
      applyState(data, { auto })
      return data
    } catch (err) {
      if (!silent) setError(err.message || '지식 땅따먹기를 불러오지 못했어요.')
      return null
    } finally {
      if (!silent) setLoading(false)
    }
  }, [accessToken, studentId, applyState])

  useEffect(() => {
    setSelected(null)
    setQuiz(null)
    setPicked(null)
    setAnswerResult(null)
    setResultModal(null)
    setToast('')
    void loadState()
  }, [loadState])

  const board = state?.board || null
  const me = state?.me || null
  const flags = state?.flags || { available: 0, today_studied: false, today_flag_earned: false }
  // 테스트 계정(test0101~test0602)은 매일 15개 깃발을 받아요(일반 계정은 하루 1개).
  const isTestFlagAccount = state?.can_test === true
  const noFlagMessage = isTestFlagAccount
    ? '오늘의 테스트 깃발 15개를 모두 썼어요. 내일 다시 15개가 채워져요.'
    : '깃발이 없어요. 오늘 학습을 완료하면 깃발 1개를 받아요.'

  const tileByKey = useMemo(() => {
    const map = new Map()
    for (const tile of board?.tiles || []) map.set(`${tile.row},${tile.col}`, tile)
    return map
  }, [board])

  const participantBySlot = useMemo(() => {
    const map = {}
    for (const p of board?.participants || []) map[p.slot] = p
    return map
  }, [board])

  const myBadges = useMemo(() => {
    const map = new Map()
    for (const group of me?.groups || []) {
      if (!group?.anchor) continue
      map.set(`${group.anchor[0]},${group.anchor[1]}`, group)
    }
    return map
  }, [me])

  const selectedTile = selected ? tileByKey.get(`${selected.row},${selected.col}`) : null

  function dismissTutorial() {
    setTutorialOpen(false)
    writeFlag(tutorialKey)
  }

  function openResultModal(result, kind) {
    setResultModal({ result, kind })
    if (result?.board_id) writeResultSeen(resultSeenKey, result.board_id)
  }

  function handleResultButton() {
    if (state?.last_week) openResultModal(state.last_week, 'lastweek')
    else if (state?.board_result) openResultModal(state.board_result, 'board')
    else setResultModal({ result: null, kind: 'empty' })
  }

  function handleTileClick(tile) {
    if (!board) return
    if (board.status !== 'open') {
      setToast('이번 주 보드가 끝났어요. 🏆 결과를 확인해 보세요.')
      return
    }
    if (tile.owner_slot != null) {
      setToast('이미 누군가 차지한 칸이에요. 빈 칸을 골라 주세요.')
      return
    }
    setSelected({ row: tile.row, col: tile.col })
  }

  async function openQuiz() {
    if (!selected || !selectedTile || askBusy) return
    if (board?.status !== 'open') { setToast('이번 주 보드가 끝났어요.'); return }
    if (flags.available < 1) { setToast(noFlagMessage); return }
    setAskBusy(true)
    setSheetError('')
    setPicked(null)
    setAnswerResult(null)
    try {
      const data = await askLandGrabQuestion(accessToken, { studentId, row: selected.row, col: selected.col })
      setQuiz(data)
    } catch (err) {
      setToast(err.message || '문제를 불러오지 못했어요.')
      if (err.status === 409) void loadState({ auto: false, silent: true })
    } finally {
      setAskBusy(false)
    }
  }

  async function submitAnswer() {
    if (!quiz || picked == null || answerBusy || answerResult) return
    setAnswerBusy(true)
    setSheetError('')
    try {
      const res = await answerLandGrabQuestion(accessToken, { studentId, attemptId: quiz.attempt_id, answerIndex: picked })
      setState((prev) => (prev ? {
        ...prev,
        board: res.board,
        me: res.me,
        ranking: res.ranking,
        flags: { ...prev.flags, available: res.flags_available },
        board_result: res.result ?? prev.board_result,
        last_week: res.last_week ?? prev.last_week,
      } : prev))

      const explanation = res.explanation || quiz.question.explanation || ''
      let message = ''
      if (res.correct) {
        message = res.claimed
          ? `정답이에요! ${lgCoord(quiz.tile.row, quiz.tile.col)} 칸을 점령했어요!`
          : '정답이에요! 하지만 다른 친구가 먼저 이 칸을 차지했어요.'
      } else {
        message = `오답이에요! 정답은 ${(res.correct_index ?? quiz.question.correct_index) + 1}번 “${quiz.question.options[(res.correct_index ?? quiz.question.correct_index)]}”이에요.`
      }
      message += `\n${explanation || (res.correct ? '정답을 맞혀 땅따먹기 보드에 반영했어요.' : '다른 칸에 다시 도전해 보세요.')}`

      setQuiz(null)
      setPicked(null)
      setAnswerResult(null)
      setSheetError('')
      setSelected(null)
      setToast(message)
    } catch (err) {
      setSheetError(err.message || '답안을 확인하지 못했어요.')
      if (err.status === 409 && err.data?.already_answered) {
        setQuiz(null); setPicked(null); setAnswerResult(null); setSelected(null)
        void loadState({ auto: false, silent: true })
      }
    } finally {
      setAnswerBusy(false)
    }
  }

  function closeSheet() {
    if (askBusy || answerBusy) return
    const finishedResult = answerResult?.board_finished ? answerResult.result : null
    setQuiz(null)
    setPicked(null)
    setAnswerResult(null)
    setSheetError('')
    setSelected(null)
    if (finishedResult) openResultModal(finishedResult, 'board')
  }

  async function handleTest(action) {
    if (!accessToken || testBusy) return
    setTestBusy(action)
    try {
      if (action === 'test_reset') {
        const res = await runLandGrabTest(accessToken, studentId, 'test_reset')
        setResultModal(null)
        setSelected(null)
        setQuiz(null)
        setPicked(null)
        setAnswerResult(null)
        await loadState({ auto: false })
        setToast(`테스트 보드를 리셋했어요. (보드 ${res?.cleared?.boards ?? 0}개 · 깃발 ${res?.cleared?.flags ?? 0}개)`)
      } else if (action === 'test_demo_result') {
        const res = await runLandGrabTest(accessToken, studentId, 'test_demo_result')
        await loadState({ auto: false, silent: true })
        if (res?.result) openResultModal(res.result, 'lastweek')
      } else if (action === 'test_fill_board') {
        const res = await runLandGrabTest(accessToken, studentId, 'test_fill_board')
        setState(res)
        if (res?.board_result) openResultModal(res.board_result, 'board')
      }
    } catch (err) {
      setToast(err.message || '테스트 도구를 실행하지 못했어요.')
    } finally {
      setTestBusy('')
    }
  }

  if (loading && !state) {
    return (
      <main className="page lg-page">
        <section className="lg-state-card">🗺️ 이번 주 지식 지도를 펼치는 중…</section>
      </main>
    )
  }

  if (error && !state) {
    return (
      <main className="page lg-page">
        <section className="lg-state-card" role="alert">
          {error}
          <br />
          <button type="button" onClick={() => loadState()}>다시 불러오기</button>
        </section>
      </main>
    )
  }

  if (!board) {
    return (
      <main className="page lg-page">
        <section className="lg-state-card">🗺️ 이번 주 지식 지도를 준비하고 있어요.</section>
      </main>
    )
  }

  const boardFinished = board.status === 'finished'
  const coord = selectedTile ? lgCoord(selectedTile.row, selectedTile.col) : ''

  let dockIcon = <span className="lg-em">🗺️</span>
  let dockTitle = '빈 칸을 선택해 주세요'
  let dockSub = '문제를 맞히면 내 땅이 돼요 · ★ 2배 칸은 4점!'
  if (boardFinished) {
    dockIcon = <span className="lg-em">🏆</span>
    dockTitle = '이번 주 보드가 끝났어요!'
    dockSub = '결과에서 우승자와 1~3위를 확인해 보세요.'
  } else if (selectedTile) {
    const subj = subjectOf(selectedTile.subject)
    dockIcon = selectedTile.is_star ? <span style={{ color: '#F59E0B', fontWeight: 800 }}>★</span> : (subj.hanja ? <span className="hanja-glyph">漢</span> : <span>{subj.ico}</span>)
    dockTitle = (
      <>
        {coord} · {selectedTile.is_star ? <><span className="star-inline">★</span> 2배 </> : ''}{subj.label} 칸 선택됨
      </>
    )
    const adjacentMine = [[selectedTile.row - 1, selectedTile.col], [selectedTile.row + 1, selectedTile.col],
      [selectedTile.row, selectedTile.col - 1], [selectedTile.row, selectedTile.col + 1]]
      .some(([r, c]) => tileByKey.get(`${r},${c}`)?.owner_slot === 0)
    if (flags.available < 1) dockSub = noFlagMessage
    else if (adjacentMine) dockSub = '점령하면 내 땅과 이어져 연결 보너스가 커져요'
    else if (selectedTile.is_star) dockSub = '점령하면 4점! ★ 2배 칸이에요'
    else dockSub = '점령하면 2점 · 내 땅과 이으면 연결 보너스!'
  }

  const rewardSub = isTestFlagAccount
    ? '테스트 계정 · 매일 깃발 15개 지급'
    : flags.today_studied
      ? '오늘 학습 완료! 깃발 1개를 받았어요'
      : '오늘 학습 완료 시 1개 지급'

  return (
    <main className="page lg-page">
      <div className="lg-headrow">
        <span className="lg-deadline">{CLOCK_SVG}일요일 자정 마감</span>
        <div className="lg-head-actions">
          <button type="button" className="lg-result-btn" onClick={handleResultButton} aria-label={state?.last_week ? '지난주 결과 보기' : '주간 결과 보기'}>
            🏆 {state?.last_week ? '지난주 결과' : '결과 보기'}
          </button>
          <button type="button" className="lg-help" onClick={() => setTutorialOpen(true)} aria-label="게임 방법 보기" title="게임 방법">?</button>
        </div>
      </div>

      <div className="lg-reward">
        <span className="lg-flag-badge"><span className="lg-em">🚩</span>오늘의 깃발 <b>{flags.available}개</b></span>
        <span className="lg-reward-sub">{rewardSub}</span>
      </div>

      <section className="lg-summary" aria-label="내 점수와 이번 주 순위">
        <div className="lg-sum-row">
          <div className="lg-sum-item"><span className="lg-sum-k">내 땅</span><span className="lg-sum-v blue">{me?.tiles ?? 0}칸</span></div>
          <span className="lg-sum-div" />
          <div className="lg-sum-item"><span className="lg-sum-k">연결 보너스</span><span className="lg-sum-v green">+{me?.bonus ?? 0}점</span></div>
          <span className="lg-sum-div" />
          <div className="lg-sum-item"><span className="lg-sum-k">이번 주 순위</span><span className="lg-sum-v ink">{me?.rank ?? '-'}위</span></div>
        </div>
        <div className="lg-rank-row">
          {(board.participants || []).map((p) => (
            <span key={p.slot} className={'lg-rank-chip' + (p.is_me ? ' me' : '') + (p.rank === 1 ? ' r1' : '')}>
              <i>{p.rank}</i>{p.is_me ? '나' : p.name} <b>{p.total}점</b>
            </span>
          ))}
        </div>
      </section>

      <section className="lg-board-card" aria-label="5×5 지식 땅따먹기 보드">
        <div className="lg-board-head">
          <div className="lg-board-title">이번 주 지식 지도 <small>25칸</small></div>
          <div className="lg-legend">
            {[...(board.participants || [])].sort((a, b) => a.slot - b.slot).map((p) => (
              <span key={p.slot} className="lg-lg"><i className={`lg-dot slot${p.slot}`} />{p.is_me ? '나' : p.name}</span>
            ))}
          </div>
        </div>
        <div className="lg-board-wrap">
          <div className="lg-grid">
            <span className="lg-axis" />
            {LG_COLS.map((n) => <span key={n} className="lg-axis">{n}</span>)}
            {LG_ROWS.map((rowLabel, r) => (
              <Fragment key={rowLabel}>
                <span className="lg-axis">{rowLabel}</span>
                {LG_COLS.map((_, c) => {
                  const tile = tileByKey.get(`${r},${c}`)
                  if (!tile) return <span key={c} />
                  const owner = tile.owner_slot
                  const isSelected = owner == null && selected && selected.row === r && selected.col === c
                  const right = tileByKey.get(`${r},${c + 1}`)
                  const below = tileByKey.get(`${r + 1},${c}`)
                  const cls = ['lg-cell', owner == null ? 'empty' : ownerClass(owner)]
                  if (tile.is_star) cls.push('star-cell')
                  if (isSelected) cls.push('selected')
                  if (owner != null && right && right.owner_slot === owner) cls.push('link-r')
                  if (owner != null && below && below.owner_slot === owner) cls.push('link-d')
                  const subj = subjectOf(tile.subject)
                  const badge = owner === 0 ? myBadges.get(`${r},${c}`) : null
                  const ownerLabel = owner == null ? '빈 칸' : owner === 0 ? '내 땅' : `${participantBySlot[owner]?.name || '상대'} 땅`
                  return (
                    <button
                      key={c}
                      type="button"
                      className={cls.join(' ')}
                      data-coord={lgCoord(r, c)}
                      aria-label={`${lgCoord(r, c)} ${tile.is_star ? '★ 2배 ' : ''}${subj.label} ${ownerLabel}`}
                      aria-pressed={isSelected ? 'true' : undefined}
                      onClick={() => handleTileClick(tile)}
                    >
                      {isSelected && <span className="lg-sel-tag">선택</span>}
                      {tile.is_star ? (
                        <span className="c-star"><span className="star">★</span><span className="x2">2배</span></span>
                      ) : subj.hanja ? (
                        <span className="c-ico hanja-glyph">漢</span>
                      ) : (
                        <span className="c-ico">{subj.ico}</span>
                      )}
                      <span className="c-lab">{subj.label}</span>
                      {badge && (
                        <span className="lg-conn-badge">{LINK_SVG}{badge.size}칸 연결 +{badge.bonus}점</span>
                      )}
                    </button>
                  )
                })}
              </Fragment>
            ))}
          </div>
        </div>
      </section>

      <div className="lg-rule-hint">
        <span className="lg-em">💡</span>
        <span className="lg-hint-lines">
          <span>가로·세로로 <b>내 땅을 이으면 연결 보너스</b>!</span>
          <span><b>★ 2배 칸</b>은 점령하면 점수가 2배예요.</span>
        </span>
      </div>

      {state?.can_test && (
        <details className="lg-test-tools">
          <summary>🧪 테스트 도구 (테스트 계정 전용)</summary>
          <div className="lg-test-buttons">
            <button type="button" disabled={!!testBusy} onClick={() => handleTest('test_demo_result')}>{testBusy === 'test_demo_result' ? '만드는 중…' : '🏆 지난주 결과 샘플 보기'}</button>
            <button type="button" disabled={!!testBusy} onClick={() => handleTest('test_fill_board')}>{testBusy === 'test_fill_board' ? '채우는 중…' : '🧪 25칸 완판 테스트'}</button>
            <button type="button" disabled={!!testBusy} onClick={() => handleTest('test_reset')}>{testBusy === 'test_reset' ? '리셋 중…' : '🔄 땅따먹기 리셋'}</button>
          </div>
          <p className="lg-test-note">test0101~test0602 계정에서만 보입니다. 일반 계정에는 보이지 않고 API에서도 거절돼요.</p>
        </details>
      )}

      <div className="lg-dock">
        <div className="lg-dock-in">
          <div className="lg-selected-card">
            <div className="lg-sel-ico">{dockIcon}</div>
            <div className="lg-sel-copy">
              <b>{dockTitle}</b>
              <small>{dockSub}</small>
            </div>
          </div>
          {boardFinished ? (
            <button type="button" className="lg-cta-btn amber" onClick={handleResultButton}>🏆 주간 결과 보기</button>
          ) : (
            <button
              type="button"
              className="lg-cta-btn"
              disabled={!selected || flags.available < 1 || askBusy}
              onClick={openQuiz}
            >
              {askBusy
                ? '문제 준비 중…'
                : !selected
                  ? '빈 칸을 먼저 선택해 주세요'
                  : flags.available < 1
                    ? (isTestFlagAccount ? '깃발 없음 · 내일 다시 15개 채워짐' : '깃발이 없어요 · 오늘 학습 완료 시 1개 지급')
                    : <>문제 맞히고 땅 차지하기 <span className="flag-use">(🚩 1개 사용)</span></>}
            </button>
          )}
        </div>
      </div>

      {quiz && (
        <>
          <div className="lg-sheet-scrim" onClick={closeSheet} aria-hidden="true" />
          <section className="lg-sheet" role="dialog" aria-modal="true" aria-label={`${lgCoord(quiz.tile.row, quiz.tile.col)} 칸 점령 퀴즈`}>
            <div className="lg-sheet-top">
              <div className="lg-sheet-tags">
                <span className="lg-sheet-eyebrow">
                  {quiz.tile.is_star
                    ? <><span className="star">★</span> 2배 칸 도전! <em>·</em> <span className="subj">{quiz.tile.subject_label}</span></>
                    : <span className="subj">🗺️ {quiz.tile.subject_label} 칸 도전!</span>}
                </span>
                <span className="lg-tag-cell">{lgCoord(quiz.tile.row, quiz.tile.col)} 칸</span>
              </div>
              <button type="button" className="lg-sheet-close" onClick={closeSheet} aria-label="닫기" disabled={askBusy || answerBusy}>✕</button>
            </div>
            <p className="lg-q-text">{quiz.question.text}</p>
            <div className="lg-opts" role="group" aria-label="답안 선택">
              {quiz.question.options.map((opt, i) => {
                let cls = 'lg-opt'
                if (answerResult) {
                  if (i === answerResult.correct_index) cls += ' right'
                  else if (i === picked) cls += ' wrong'
                } else if (picked === i) {
                  cls += ' chosen'
                }
                return (
                  <button
                    key={i}
                    type="button"
                    className={cls}
                    disabled={!!answerResult || answerBusy}
                    aria-pressed={picked === i}
                    onClick={() => { if (!answerResult) { setPicked(i); setSheetError('') } }}
                  >
                    <span className="num">{i + 1}</span>
                    <span className="txt">{opt}</span>
                    <span className="mark">✓</span>
                  </button>
                )
              })}
            </div>

            {answerResult ? (
              answerResult.correct ? (
                <div className={'lg-capture-note' + (answerResult.claimed ? ' right' : '')}>
                  <span className="ic">🎉</span>
                  <div>
                    <b>{answerResult.claimed
                      ? `정답이에요! ${lgCoord(quiz.tile.row, quiz.tile.col)} 칸을 점령했어요!`
                      : '정답이에요! 하지만 다른 친구가 먼저 이 칸을 차지했어요.'}</b>
                    <small>{answerResult.explanation || '정답을 맞혀서 내 땅이 되었어요.'}</small>
                  </div>
                </div>
              ) : (
                <div className="lg-capture-note wrong">
                  <span className="ic">😢</span>
                  <div>
                    <b>아쉬워요! 정답은 {answerResult.correct_index + 1}번 “{quiz.question.options[answerResult.correct_index]}”이에요.</b>
                    <small>{answerResult.explanation || '틀리면 깃발 1개만 소모되고, 다른 칸에 다시 도전할 수 있어요.'}</small>
                  </div>
                </div>
              )
            ) : (
              <div className="lg-capture-note">
                <span className="ic">🎯</span>
                <div>
                  <b>정답이면 {lgCoord(quiz.tile.row, quiz.tile.col)} 칸을 바로 점령해요!</b>
                  <small>틀리면 깃발 1개만 소모되고, 다른 칸에 다시 도전할 수 있어요.</small>
                </div>
              </div>
            )}

            {sheetError && <p className="lg-sheet-err" role="alert">{sheetError}</p>}

            {answerResult ? (
              <button type="button" className="lg-sheet-btn" onClick={closeSheet}>
                {answerResult.board_finished ? '🏆 주간 결과 확인하기' : '보드로 돌아가기'}
              </button>
            ) : (
              <button type="button" className="lg-sheet-btn" disabled={picked == null || answerBusy} onClick={submitAnswer}>
                {answerBusy ? '확인하는 중…' : '정답 확인하고 땅 차지하기'}
              </button>
            )}
          </section>
        </>
      )}

      {resultModal && <ResultModal modal={resultModal} onClose={() => setResultModal(null)} />}

      {tutorialOpen && (
        <div className="lg-tutorial" role="dialog" aria-modal="true" aria-label="지식 땅따먹기 게임 방법">
          <div className="lg-tutorial-card">
            <div className="lg-tutorial-head">
              <div>
                <small>🗺️ 지식 땅따먹기</small>
                <h2>이렇게 하는 거예요!</h2>
              </div>
              <button type="button" className="lg-tutorial-close" aria-label="게임 방법 닫기" onClick={dismissTutorial}>✕</button>
            </div>
            <div className="lg-tutorial-steps">
              {TUTORIAL_STEPS.map((step) => (
                <div className="lg-tutorial-step" key={step.no}>
                  {step.art}
                  <div className="lg-tut-copy">
                    <span className="lg-tut-no">{step.no}</span>
                    <b>{step.title}</b>
                    <small>{step.desc}</small>
                  </div>
                </div>
              ))}
            </div>
            <div className="lg-tutorial-actions">
              <button type="button" className="lg-tut-never" onClick={dismissTutorial}>다시 보지 않기</button>
              <button type="button" className="lg-tut-start" onClick={dismissTutorial}>게임 시작하기</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="lg-toast" role="status">{toast}</div>}
    </main>
  )
}
