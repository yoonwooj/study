import { useEffect, useState } from 'react'

// 받침 유무에 따라 '이의/의', '이가/가', '은/는'을 고릅니다.
const hasBatchim = (value) => {
  const text = String(value || '').trim()
  if (!text) return false
  const code = text.charCodeAt(text.length - 1)
  if (code < 0xac00 || code > 0xd7a3) return false
  return (code - 0xac00) % 28 !== 0
}
// 공백을 뺀 값이 한글 완성형 3글자(성+이름 2글자)일 때만 성을 떼고 이름만 씁니다.
// 띄어 쓴 이름("장 서준")은 첫 토큰이 한 글자인 성일 때만 떼고, '우리 아이' 같은 문구는 그대로 둡니다.
const givenName = (value) => {
  const text = String(value || '').trim()
  const compact = text.replace(/\s+/g, '')
  if (!/^[가-힣]{3}$/.test(compact)) return text
  const first = text.split(/\s+/)[0] || ''
  if (/\s/.test(text) && [...first].length !== 1) return text
  return compact.slice(1)
}
const nameUi = (name) => {
  const display = givenName(name)
  return hasBatchim(display) ? `${display}이의` : `${display}의`
}
const nameGa = (name) => (hasBatchim(name) ? `${name}이가` : `${name}가`)

const fmtCount = (value) => Number(value || 0).toLocaleString('ko-KR')
const accuracyClass = (accuracy) => (accuracy >= 80 ? 'good' : accuracy >= 60 ? 'mid' : 'low')

function useNoIndexPage(title) {
  useEffect(() => {
    document.title = title
    let meta = document.querySelector('meta[name="robots"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.setAttribute('name', 'robots')
      document.head.appendChild(meta)
    }
    meta.setAttribute('content', 'noindex, nofollow')
  }, [title])
}

function ReportHeader() {
  return (
    <header className="rp-top">
      <span className="rp-logo">Step<span>20</span></span>
      <span className="rp-top-label">월간 학습결과표</span>
    </header>
  )
}

function InsightList({ report }) {
  const { insights, totals, types } = report
  const shortType = types.find((type) => type.type === 's')
  const bestUnits = insights.best_units || []
  const needsUnits = insights.needs_units || []
  const studyRate = totals.days_elapsed > 0 ? totals.study_days / totals.days_elapsed : 0
  const bestType = (types || [])
    .filter((type) => type.total >= 5 && type.accuracy >= 80)
    .sort((a, b) => b.accuracy - a.accuracy)[0]

  return (
    <div className="rp-insights">
      <div className="rp-insight">
        <div className="rp-tag">잘한 부분</div>
        {bestUnits.length > 0 ? (
          <p>
            가장 정확했던 단원은 <strong>{bestUnits[0].subject} ‘{bestUnits[0].name}’({bestUnits[0].accuracy}%)</strong>예요.
            {bestUnits[1] ? <> <strong>{bestUnits[1].subject} ‘{bestUnits[1].name}’({bestUnits[1].accuracy}%)</strong>도 좋았어요.</> : null}
          </p>
        ) : bestType ? (
          <p><strong>{bestType.label} 유형 {bestType.accuracy}%</strong>로 가장 잘 맞혔어요. 이 감각을 그대로 이어 가요.</p>
        ) : insights.best_subject ? (
          <p><strong>{insights.best_subject.subject} {insights.best_subject.correct}/{insights.best_subject.total}문제</strong>를 맞혔어요. 푼 문제를 하나씩 확인해 보면 좋아요.</p>
        ) : (
          <p>이번 달 학습 기록이 차곡차곡 쌓이고 있어요.</p>
        )}
      </div>
      <div className="rp-insight">
        <div className="rp-tag">챙겨볼 부분</div>
        {needsUnits.length > 0 ? (
          <p>
            조금 더 챙기면 좋은 단원은 <strong>{needsUnits[0].subject} ‘{needsUnits[0].name}’({needsUnits[0].accuracy}%)</strong>예요.
            {needsUnits[1] ? <> <strong>‘{needsUnits[1].name}’({needsUnits[1].accuracy}%)</strong>도 함께 봐 주세요.</> : null}
            {' '}오답노트로 다시 풀어 보면 좋아요.
          </p>
        ) : insights.weakest_subject && insights.weakest_subject.accuracy < 80 ? (
          <p><strong>{insights.weakest_subject.subject}({insights.weakest_subject.accuracy}%)</strong>가 상대적으로 아쉬워요. 틀린 문제를 한 번 더 풀어 봐요.</p>
        ) : (
          <p>단원별 정답률이 고르게 80%를 넘었어요. 지금 흐름을 이어 가요.</p>
        )}
      </div>
      <div className="rp-insight">
        <div className="rp-tag">다음 달 가이드</div>
        <p>
          {studyRate >= 0.8
            ? `${totals.study_days}일 동안 꾸준히 학습했어요. 매일 20문제 습관이 잘 잡혔어요.`
            : `${totals.study_days}일 동안 학습했어요. 다음 달에는 하루 20문제로 리듬을 만들어 봐요.`}
          {shortType && shortType.accuracy < 80
            ? ` 주관식 정답률(${shortType.accuracy}%)을 조금만 올리면 전체 정답률이 더 좋아져요.`
            : ''}
        </p>
      </div>
    </div>
  )
}

export default function ReportPage({ code }) {
  const [state, setState] = useState({ loading: true, error: '', report: null })
  useNoIndexPage('월간 학습결과표 · Step20')

  useEffect(() => {
    let alive = true
    setState({ loading: true, error: '', report: null })
    fetch(`/api/report/${encodeURIComponent(code)}`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || '결과표를 불러오지 못했어요.')
        return data
      })
      .then((data) => {
        if (!alive) return
        if (data?.report) document.title = `${data.report.month_label} 월간 학습결과표 · Step20`
        setState({ loading: false, error: '', report: data.report || null })
      })
      .catch((error) => {
        if (alive) setState({ loading: false, error: error.message || '결과표를 불러오지 못했어요.', report: null })
      })
    return () => { alive = false }
  }, [code])

  if (state.loading) {
    return (
      <div className="report-page">
        <div className="rp-wrap">
          <ReportHeader />
          <section className="rp-card rp-loading" aria-live="polite">
            <span className="rp-spinner" aria-hidden="true" />
            <p>결과표를 불러오는 중이에요…</p>
          </section>
        </div>
      </div>
    )
  }

  if (state.error || !state.report) {
    return (
      <div className="report-page">
        <div className="rp-wrap">
          <ReportHeader />
          <section className="rp-card rp-error">
            <div className="rp-empty-icon" aria-hidden="true">🔎</div>
            <h1>결과표를 찾을 수 없어요</h1>
            <p>{state.error || '링크가 만료되었거나 주소가 올바르지 않아요. 보호자에게 새 링크를 요청해 주세요.'}</p>
            <a className="rp-btn" href="/">학습 앱으로 가기</a>
          </section>
        </div>
      </div>
    )
  }

  const report = state.report
  const name = report.student?.name || '우리 아이'
  const weekMap = new Map((report.weeks || []).map((week) => [week.week, week]))
  const totalWeeks = Math.max(Math.ceil((report.period?.days || 28) / 7), ...(report.weeks || []).map((week) => week.week))
  const chartWeeks = Array.from({ length: totalWeeks }, (_, index) => weekMap.get(index + 1) || { week: index + 1, label: `${index + 1}주차`, accuracy: null, total: 0 })
  const firstWeek = report.weeks?.[0]
  const lastWeek = report.weeks?.[report.weeks.length - 1]
  const growth = firstWeek && lastWeek && report.weeks.length >= 2 && firstWeek.accuracy != null && lastWeek.accuracy != null
    ? lastWeek.accuracy - firstWeek.accuracy
    : null
  const units = report.units || []
  const shownUnits = units.slice(0, 8)

  return (
    <div className="report-page">
      <div className="rp-wrap">
        <ReportHeader />

        <section className="rp-greeting">
          <span className="rp-greeting-badge">스텝이</span>
          <p>
            안녕하세요, 스텝이예요! 우리 <strong>{nameUi(name)}</strong> {report.month_label} 월간 학습결과표를 보내드려요.
          </p>
        </section>

        {!report.has_data ? (
          <section className="rp-card rp-empty">
            <div className="rp-empty-icon" aria-hidden="true">🌱</div>
            <h1>아직 {report.month_label} 학습 기록이 없어요</h1>
            <p>매일 20문제를 풀면 {nameGa(name)} 다음 결과표에 이번 달 기록이 담겨요.</p>
            <a className="rp-btn" href="/">학습하러 가기</a>
          </section>
        ) : (
          <article className="rp-card">
            <div className="rp-head">
              <div>
                <h1>{report.month_label} 월간 학습결과표</h1>
                <p className="rp-period">{report.period.start} ~ {report.period.end} 학습 기록</p>
              </div>
              <div className="rp-kpis">
                <div><span>푼 문제</span><strong>{fmtCount(report.totals.questions)}문제</strong></div>
                <div><span>평균 정답률</span><strong className="rp-green">{report.totals.accuracy}%</strong></div>
                <div><span>학습일</span><strong>{report.totals.study_days} / {report.totals.days_elapsed}일</strong></div>
              </div>
            </div>

            <div className="rp-body">
              <div className="rp-charts">
                <div className="rp-subhead"><span>과목별 정답률</span></div>
                {(report.subjects || []).map((subject) => (
                  <div className="rp-bar-row" key={subject.subject}>
                    <div className="rp-bar-meta">
                      <span>{subject.subject}</span>
                      <span>{subject.correct} / {subject.total} ({subject.accuracy}%)</span>
                    </div>
                    <div className="rp-bar-track">
                      <div className="rp-bar-fill" style={{ width: `${subject.accuracy || 0}%` }} />
                    </div>
                  </div>
                ))}

                {chartWeeks.length > 0 && (
                  <div className="rp-trend">
                    <div className="rp-subhead">
                      <span>주차별 정답률</span>
                      {growth !== null && (
                        <em className={growth >= 0 ? 'up' : 'down'}>
                          {growth >= 0 ? `+${growth}%p 성장` : `${growth}%p`}
                        </em>
                      )}
                    </div>
                    <div className="rp-weeks" style={{ gridTemplateColumns: `repeat(${chartWeeks.length}, minmax(0, 1fr))` }}>
                      {chartWeeks.map((week) => (
                        <div className={`rp-week${week.accuracy == null ? ' empty' : ''}`} key={week.week}>
                          <span className="rp-week-val">{week.accuracy == null ? '–' : `${week.accuracy}%`}</span>
                          <div className="rp-week-track">
                            {week.accuracy != null && <div className="rp-week-bar" style={{ height: `${Math.max(week.accuracy, 2)}%` }} />}
                          </div>
                          <span className="rp-week-label">{week.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {report.types?.length > 0 && (
                  <div className="rp-types" aria-label="문제 유형별 정답률">
                    {report.types.map((type) => (
                      <span key={type.type}>{type.label} <b>{type.accuracy}%</b></span>
                    ))}
                  </div>
                )}
              </div>

              <InsightList report={report} />
            </div>

            <div className="rp-encourage">
              <span className="rp-encourage-badge">스텝이의 한마디</span>
              <p>{report.encouragement}</p>
            </div>

            {units.length > 0 && (
              <section className="rp-units">
                <div className="rp-subhead">
                  <span>단원별 요약</span>
                  <small>푼 문제가 많은 단원부터</small>
                </div>
                <ul>
                  {shownUnits.map((unit) => (
                    <li key={`${unit.subject}-${unit.name}`}>
                      <div className="rp-unit-name">
                        <b>{unit.name}</b>
                        <small>{unit.subject}</small>
                      </div>
                      <span className="rp-unit-count">{unit.correct} / {unit.total}</span>
                      <span className={`rp-acc ${accuracyClass(unit.accuracy)}`}>{unit.accuracy}%</span>
                    </li>
                  ))}
                </ul>
                {units.length > shownUnits.length && (
                  <p className="rp-more">그 외 {units.length - shownUnits.length}개 단원도 결과에 함께 담겼어요.</p>
                )}
              </section>
            )}
          </article>
        )}

        <p className="rp-foot">Step20 · 매일 20문제로 만드는 한 달의 성장</p>
      </div>
    </div>
  )
}
