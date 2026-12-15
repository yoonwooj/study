import { useEffect, useState } from 'react'
import { TYPE, answerText } from '../lib/quiz.js'
import { answerPlaceholder, chosungOf } from '../lib/hint.js'
import { visualOf } from '../lib/visual.js'

export default function QuizScreen({ run, subj, text, onText, onSubmit, onNext, onQuit, onQuitSave, onReport, submitting = false, submitError = '' }) {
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
    <div className="app quiz" data-subject={subj}>
      <header className="qbar">
        <button className="icon" onClick={() => setShowQuitConfirm(true)} aria-label="그만하기">✕</button>
        <div className="progress"><span style={{ width: `${((run.i + (answered ? 1 : 0)) / run.qs.length) * 100}%` }} /></div>
        <span className="count">{run.i + 1}/{run.qs.length}</span>
      </header>
      <main className="qbody">
        <p className="tags">
          <span>{run.previewOnly ? q.unit : run.retry ? '다시 풀기' : q.unit}</span><span>{TYPE[q.t]}</span>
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
        <h2 className="qtext">{q.q}</h2>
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
              <button key={k} className={'opt' + mark(k === correctIndex, k === run.ans)} disabled={answered || submitting} onClick={() => onSubmit(k)}><i>{k + 1}</i>{o}</button>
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
          <form className="short" onSubmit={(e) => { e.preventDefault(); if (!answered && text.trim()) onSubmit(text) }}>
            <input value={text} onChange={(e) => onText(e.target.value)} disabled={answered || submitting} placeholder={answerPlaceholder(shortHint)} aria-label="정답 입력" autoFocus />
            <button className="btn" type="submit" disabled={answered || submitting || !text.trim()}>확인</button>
          </form>
        )}
      </main>
      {submitError && <p className="err" role="alert">{submitError}</p>}
      {reportToast && <p className="qreport-toast" role="status">{reportToast}</p>}
      {submitting && <p className="sub" role="status">정답을 확인하고 있어요…</p>}
      {answered && (
        <div className={'sheet ' + (run.ok ? 'ok' : 'no')} role="status">
          <div className="sheet-in">
            <b>{run.ok ? '🎉 정답이에요!' : '😢 아쉬워요'}</b>
            {!run.ok && <p>정답: <strong>{run.serverBacked ? run.correctAnswerText : answerText(q)}</strong></p>}
            <p className="why">{run.serverBacked ? run.explanation : q.e}</p>
            <button className="btn block" onClick={onNext}>{run.i + 1 >= run.qs.length ? '결과 보기' : '다음 문제'}</button>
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
