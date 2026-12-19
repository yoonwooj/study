import { useEffect, useRef, useState } from 'react'
import { TYPE, answerText } from '../lib/quiz.js'
import { answerPlaceholder, chosungOf, hintLength, blankLengthOf, normalizeBlank, shortRevealHint } from '../lib/hint.js'
import { visualOf } from '../lib/visual.js'
import { richText } from '../lib/richText.jsx'

export default function QuizScreen({ run, subj, theme, text, onText, onSubmit, onNext, onQuit, onQuitSave, onReport, submitting = false, submitError = '', badge = '' }) {
  const [showQuitConfirm, setShowQuitConfirm] = useState(false)
  // 문제 신고: 버튼 → 사유 칩 선택 + 자세한 사유 입력(선택) → 신고 보내기로 접수되고, 학습은 그대로 이어집니다.
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportMemo, setReportMemo] = useState('')
  const [reportSent, setReportSent] = useState({})
  const [reportBusy, setReportBusy] = useState(false)
  const [reportToast, setReportToast] = useState('')
  useEffect(() => {
    if (!reportToast) return undefined
    const timer = setTimeout(() => setReportToast(''), 2800)
    return () => clearTimeout(timer)
  }, [reportToast])
  // 주관식은 입력칸에 포커스가 남아 아이폰 키보드가 올라온 채로 정답 시트가 뜹니다.
  // 그 상태에서는 하단 고정 시트의 그려진 위치와 탭이 닿는 위치가 어긋나 '다음 문제'가 눌리지 않습니다.
  // ①「확인」을 누르는 순간 키보드를 내리고 ② 시트를 키보드 위(visual viewport)에 붙여 항상 누를 수 있게 합니다.
  const inputRef = useRef(null)
  const bodyRef = useRef(null)
  const [keyboardInset, setKeyboardInset] = useState(0)
  // 주관식 '힌트보기': 누르면 인풋창 안에 힌트를 3초만 보여 줍니다.
  // 힌트는 입력칸 value 가 아니라 덮어 그리는 표시(hintText)라서 답안으로 제출되지 않고,
  // 사용자가 직접 입력하기 시작하면 바로 지워 입력을 방해하지 않습니다.
  const [hintLeft, setHintLeft] = useState(0)
  const [hintText, setHintText] = useState('')
  useEffect(() => {
    if (hintLeft <= 0) return undefined
    const timer = setTimeout(() => setHintLeft((n) => Math.max(0, n - 1)), 1000)
    return () => clearTimeout(timer)
  }, [hintLeft])
  // 문제가 바뀌거나 화면을 떠날 때 남은 3초 타이머·힌트를 정리합니다(타이머 정리는 위 effect cleanup).
  useEffect(() => {
    setHintLeft(0)
    setHintText('')
  }, [run.i, run.qs?.[run.i]?.id])
  // 시트를 키보드 위로 올리는 값은 '주관식 입력칸에 실제로 포커스가 있으며 소프트 키보드가 올라온' 경우에만 씁니다.
  // iOS 사파리는 주소창·툴바·스크롤 때문에 window.innerHeight와 visual viewport가 늘 조금 어긋나므로,
  // 그 작은 차이(주소창 높이 남짓)는 키보드로 보지 않고 140px 넘게 가려졌을 때만 키보드로 판단합니다.
  // 그래서 O/X·5지선다에서는 --sheet-inset이 항상 0으로 남아 시트가 화면 바닥(bottom:0)에 붙습니다.
  useEffect(() => {
    const vvp = typeof window !== 'undefined' ? window.visualViewport : null
    if (!vvp) return undefined
    const update = () => {
      const input = inputRef.current
      const isShort = run?.qs?.[run.i]?.t === 's'
      const focused = Boolean(input) && document.activeElement === input
      if (!isShort || !focused) { setKeyboardInset(0); return }
      const hidden = Math.round(window.innerHeight - vvp.height - vvp.offsetTop)
      setKeyboardInset(hidden > 140 ? hidden : 0)
    }
    update()
    vvp.addEventListener('resize', update)
    vvp.addEventListener('scroll', update)
    // 포커스가 들어오고(키보드 올라옴) 빠질 때(키보드 내려감) 바로 다시 계산해 시트를 따라 내립니다.
    // focusout은 아직 activeElement가 바뀌기 전에 오므로 한 틈 뒤에 한 번 더 계산합니다.
    const onFocusOut = () => setTimeout(update, 0)
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      vvp.removeEventListener('resize', update)
      vvp.removeEventListener('scroll', update)
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', onFocusOut)
    }
  }, [run.i])
  // 다음 문제로 넘어가면(run.i 변경) 이전 문제에서 내렸던 스크롤이 그대로 남아 새 문제가 화면 중간부터 보입니다.
  // 문제마다 맨 위에서 시작하도록 창과 본문 스크롤을 함께 초기화합니다. (문제를 시작할 때도 같은 효과)
  useEffect(() => {
    if (typeof window === 'undefined') return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    // iOS 사파리는 루트·바디 두 곳을 직접 눌러야 확실히 올라갑니다.
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
    // 본문이 안에서 스크롤되는 화면(넓은 PC 화면 등)에서도 같은 문제가 생기지 않게 함께 올립니다.
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [run.i])
  const answeredCount = run.i + (run.ok !== null ? 1 : 0)
  const canSavePartial = answeredCount > 0 && !run.retry && run.kind !== 'note' && !run.previewOnly
  const q = run.qs[run.i]
  const answered = run.ok !== null
  const correctIndex = run.serverBacked ? run.correctAnswerIndex : q.a
  const correctValue = run.serverBacked ? run.correctAnswerValue : q.a
  const visual = visualOf(q)
  // 주관식은 정답 자체 대신 초성 힌트만 입력칸에 보여 줍니다(서버 세션은 h, 오답노트·미리보기는 정답으로 계산).
  const shortHint = q.t === 's'
    ? (run.serverBacked ? (q.h || '') : chosungOf(Array.isArray(q.a) ? q.a[0] : q.a))
    : ''
  const mark = (right, picked) => (answered ? (right ? ' right' : picked ? ' wrong' : '') : '')
  // 주관식 본문 빈칸(밑줄) 길이는 정답 글자 수와 같아야 합니다(서버가 맞춰 내려주고,
  // 브라우저에 남은 예전 응답·오답노트는 화면에서 한 번 더 맞춥니다). 힌트 글자 수를 우선 쓰고,
  // 숫자 정답처럼 힌트가 없는 경우 정답으로 계산합니다.
  const blankCount = q.t === 's'
    ? (hintLength(shortHint) || blankLengthOf(Array.isArray(q.a) ? q.a[0] : q.a))
    : 0
  const questionText = blankCount ? normalizeBlank(q.q, blankCount) : q.q
  // 채점이 시작되면(정답 시트가 뜨면) 남아 있는 힌트 표시를 바로 끕니다.
  useEffect(() => {
    if (run.ok !== null) setHintLeft(0)
  }, [run.ok])
  // 채점 요청 전에 키보드를 먼저 내립니다. iOS는 사용자 탭 안에서 호출한 blur()는 즉시 반영합니다.
  const sendShortAnswer = () => {
    setHintLeft(0)
    try { inputRef.current?.blur() } catch { /* 포커스가 없으면 무시 */ }
    onSubmit(text)
  }
  // 서버 세션은 서버가 미리 뽑아 둔 hh(한 글자·모음 힌트)를 쓰고,
  // 미리보기·오답노트·다시 풀기처럼 정답을 브라우저가 가진 문제는 버튼을 누를 때 랜덤으로 뽑습니다.
  const revealAnswer = Array.isArray(q.a) ? q.a[0] : q.a
  const canHint = q.t === 's' && Boolean(run.serverBacked ? q.hh : revealAnswer)
  const showHint = () => {
    if (hintLeft > 0 || answered || submitting) return
    const next = run.serverBacked ? (q.hh || '') : shortRevealHint(revealAnswer)
    if (!next) return
    setHintText(next)
    setHintLeft(3)
  }
  // 키보드가 막 닫히는 순간 아이폰이 첫 번째 탭의 click을 삼키는 경우가 있어,
  // 시트의 '다음 문제'는 터치 좌표가 거의 움직이지 않은 pointerup에서도 한 번 받아 줍니다(중복 진행 방지 잠금 포함).
  const nextTapRef = useRef({ at: 0, x: null, y: null })
  const goNext = () => {
    const now = Date.now()
    if (now - nextTapRef.current.at < 400) return
    nextTapRef.current = { at: now, x: null, y: null }
    onNext()
  }
  const rememberNextTouch = (e) => { nextTapRef.current = { at: nextTapRef.current.at, x: e.clientX, y: e.clientY } }
  const tapNext = (e) => {
    const start = nextTapRef.current
    if (start.x == null) return
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 14) return
    goNext()
  }
  // 문제 ID가 있는 실제 출제 문제만 신고할 수 있습니다(미리보기·오답노트 복습 항목은 문제 ID가 없습니다).
  const canReport = Boolean(onReport && q.id)
  const reported = Boolean(q.id && reportSent[q.id])
  // 선택한 사유와 직접 적은 메모를 한 줄로 합쳐 서버에 보냅니다(둘 다 없으면 '오류 신고').
  const reportDetail = reportMemo.trim().slice(0, 300)
  const reportText = reportReason && reportDetail
    ? `${reportReason} - ${reportDetail}`
    : (reportReason || reportDetail || '오류 신고')
  const toggleReason = (reason) => {
    if (reportBusy) return
    setReportReason((current) => (current === reason ? '' : reason))
  }
  const sendReport = async () => {
    if (!canReport || reportBusy) return
    setReportBusy(true)
    try {
      const result = await onReport({ questionId: q.id, reason: reportText })
      setReportSent((prev) => ({ ...prev, [q.id]: true }))
      setReportOpen(false)
      setReportReason('')
      setReportMemo('')
      setReportToast(result?.duplicate ? '이미 신고한 문제예요' : '신고 접수 완료! 확인해서 고칠게요')
    } catch (error) {
      setReportToast(error?.message || '신고를 보내지 못했어요')
    } finally {
      setReportBusy(false)
    }
  }
  return (
    <div className="app quiz" data-subject={theme || subj}>
      <header className="qbar">
        <button className="icon" onClick={() => setShowQuitConfirm(true)} aria-label="그만하기">✕</button>
        {badge && <span className="qkind">{badge}</span>}
        <div className="progress"><span style={{ width: `${((run.i + (answered ? 1 : 0)) / run.qs.length) * 100}%` }} /></div>
        <span className="count">{run.i + 1}/{run.qs.length}</span>
      </header>
      <main className="qbody" ref={bodyRef}>
        <p className="tags">
          <span>{run.previewOnly ? q.unit : run.retry ? '다시 풀기' : q.unit}</span><span>{TYPE[q.t]}</span>
          {q.is_yesterday_review === true && <span className="qflag">🔄 어제 틀린 문제 복습</span>}
          {canReport && (
            <button
              type="button"
              className={'qreport' + (reported ? ' sent' : '')}
              aria-expanded={reportOpen}
              disabled={reported || reportBusy}
              onClick={() => { if (!reported) setReportOpen((open) => !open) }}
            >{reported ? '신고됨' : '🚨 오류 신고'}</button>
          )}
        </p>
        {reportOpen && !reported && (
          <form
            className="qreport-pop"
            aria-label="문제 신고 사유"
            onSubmit={(e) => { e.preventDefault(); sendReport() }}
          >
            <p>어떤 점이 이상한가요?</p>
            <div className="qreport-reasons" role="group" aria-label="신고 사유 선택">
              {['정답 오류', '문장·문제 이상', '그림 이상', '기타'].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  className={'qreport-chip' + (reportReason === reason ? ' on' : '')}
                  aria-pressed={reportReason === reason}
                  disabled={reportBusy}
                  onClick={() => toggleReason(reason)}
                >{reason}</button>
              ))}
            </div>
            <input
              className="qreport-memo"
              value={reportMemo}
              onChange={(e) => setReportMemo(e.target.value.slice(0, 300))}
              maxLength={300}
              disabled={reportBusy}
              placeholder="자세한 사유를 적어 주세요 (선택)"
              aria-label="자세한 사유"
            />
            <div className="qreport-foot">
              <button type="submit" className="qreport-send" disabled={reportBusy}>{reportBusy ? '보내는 중…' : '신고 보내기'}</button>
              <button type="button" className="qreport-cancel" disabled={reportBusy} onClick={() => setReportOpen(false)}>닫기</button>
            </div>
          </form>
        )}
        <h2 className="qtext">{richText(questionText)}</h2>
        {visual && (
          <figure className="qvisual">
            {visual.kind === 'image'
              ? <img src={visual.url} alt={visual.alt} loading="lazy" decoding="async" />
              : <div className="qvisual-svg" role="img" aria-label={visual.alt} dangerouslySetInnerHTML={{ __html: visual.svg }} />}
          </figure>
        )}
        {q.t === 'c' && (
          <div className="opts">
            {q.o.map((o, k) => (
              <button key={k} className={'opt' + mark(k === correctIndex, k === run.ans)} disabled={answered || submitting} onClick={() => onSubmit(k)}><i>{k + 1}</i>{richText(o)}</button>
            ))}
          </div>
        )}
        {q.t === 'ox' && (
          <div className="ox">
            {[true, false].map((v) => (
              <button key={String(v)} className={'ox-b' + mark(v === correctValue, v === run.ans)} disabled={answered || submitting} onClick={() => onSubmit(v)}>{v ? 'O' : 'X'}</button>
            ))}
          </div>
        )}
        {q.t === 's' && (
          <div className="short-box">
            <form className="short" noValidate onSubmit={(e) => { e.preventDefault(); if (!answered && !submitting && text.trim()) sendShortAnswer() }}>
              <div className={'short-field' + (hintLeft > 0 ? ' hint-on' : '')}>
                <input ref={inputRef} value={text} onChange={(e) => { if (hintLeft > 0) setHintLeft(0); onText(e.target.value) }} disabled={answered || submitting} placeholder={answerPlaceholder(shortHint)} aria-label="정답 입력" inputMode={q.im || 'text'} {...(q.im === 'numeric' ? { pattern: '[0-9]*' } : {})} autoFocus enterKeyHint="done" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} />
                {hintLeft > 0 && !answered && <span className="short-hint" role="status" aria-live="polite">{hintText}</span>}
              </div>
              <button className="btn" type="submit" disabled={answered || submitting || !text.trim()}>확인</button>
            </form>
            {canHint && !answered && (
              <button
                type="button"
                className={'hint-btn' + (hintLeft > 0 ? ' showing' : '')}
                disabled={hintLeft > 0 || submitting}
                onClick={showHint}
              >
                <span className="hint-btn-ic" aria-hidden="true">💡</span>{hintLeft > 0 ? `힌트 표시 중 (${hintLeft}초)` : '힌트보기'}
              </button>
            )}
          </div>
        )}
        {submitting && <p className="sub qnote" role="status">정답을 확인하고 있어요…</p>}
        {submitError && <p className="err qnote" role="alert">{submitError}</p>}
      </main>
      {reportToast && <p className="qreport-toast" role="status">{reportToast}</p>}
      {answered && (
        <div className={'sheet ' + (run.ok ? 'ok' : 'no')} role="status" style={keyboardInset ? { '--sheet-inset': `${keyboardInset}px` } : undefined}>
          <div className="sheet-in">
            <b>{run.ok ? '🎉 정답이에요!' : '😢 아쉬워요'}</b>
            {!run.ok && <p>정답: <strong>{run.serverBacked ? run.correctAnswerText : answerText(q)}</strong></p>}
            <p className="why">{richText(run.serverBacked ? run.explanation : q.e)}</p>
            <button
              className="btn block"
              onClick={goNext}
              onPointerDown={rememberNextTouch}
              onPointerUp={tapNext}
            >{run.i + 1 >= run.qs.length ? '결과 보기' : '다음 문제'}</button>
          </div>
        </div>
      )}
      {showQuitConfirm && (
        <div className="quiz-exit-backdrop">
          <section className="quiz-exit-dialog" role="dialog" aria-modal="true" aria-labelledby="quiz-exit-title">
            <h2 id="quiz-exit-title">학습을 종료할까요?</h2>
            <p>지금까지 답변한 {answeredCount}문제의 점수를 저장할 수 있어요.</p>
            {!canSavePartial && <small>저장할 수 있는 답변이 없거나, 다시 풀기·미리보기 학습입니다.</small>}
            <div className="quiz-exit-actions">
              <button type="button" className="btn" disabled={!canSavePartial} onClick={() => { setShowQuitConfirm(false); onQuitSave?.() }}>저장</button>
              <button type="button" className="btn ghost" onClick={onQuit}>저장 안 함</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
