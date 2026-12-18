import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './AdminPage.css'
import AdminQuestionInspect from './AdminQuestionInspect.jsx'
import './AdminQuestionInspect.css'
import AdminReportQuestionModal from './AdminReportQuestionModal.jsx'
import { requestPasswordReset } from '../lib/auth.js'
import { fetchAdminNotices, createAdminNotice, updateAdminNotice, deleteAdminNotice } from '../lib/supabase.js'
import { visualOf } from '../lib/visual.js'
import { TYPE, isRight, prep } from '../lib/quiz.js'
import { answerPlaceholder, chosungOf, blankLengthOf, normalizeBlank } from '../lib/hint.js'
import { richText, plainText } from '../lib/richText.jsx'

const URL = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
const ADMIN_REMEMBER_ID_KEY = 'study.admin.remembered-email'
const readAdminRememberedEmail = () => { try { return window.localStorage.getItem(ADMIN_REMEMBER_ID_KEY) || '' } catch { return '' } }
const money = (v) => v == null ? '—' : `${Number(v).toLocaleString('ko-KR')}원`
const date = (v) => v ? new Date(v).toLocaleDateString('ko-KR') : '—'
// 접속 현황은 한국 시간 기준으로 보여 줍니다.
const kstMonthOf = (value = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).format(value)
const kstDateTime = (v) => v ? new Date(v).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
const kstClock = (v) => v ? new Date(v).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
const monthLabel = (month) => `${Number(String(month).slice(0, 4))}년 ${Number(String(month).slice(5, 7))}월`
// 어드민에서 볼 수 있는 달 목록(이번 달부터 지난 11개월).
const monthChoices = (count = 12) => {
  const base = new Date()
  const list = []
  for (let i = 0; i < count; i += 1) list.push(kstMonthOf(new Date(base.getFullYear(), base.getMonth() - i, 1)))
  return list
}
const dayLabel = (value) => `${Number(String(value).slice(5, 7))}/${Number(String(value).slice(8, 10))}`
// 회원 목록은 1페이지에 10명씩 보여 주고, 아래 페이징 버튼으로 넘깁니다.
const MEMBER_PAGE_SIZE = 10
// 현재 페이지 주변만 보여 주고 떨어진 페이지는 …로 줄입니다(1 … 4 5 6 … 9).
const memberPageWindow = (page, pageCount) => {
  const last = Math.max(1, pageCount)
  const pages = new Set([1, last, page, page - 1, page + 1])
  if (page <= 3) [2, 3].forEach((n) => pages.add(n))
  if (page >= last - 2) [last - 1, last - 2].forEach((n) => pages.add(n))
  return [...pages].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b)
}
const minutesAgo = (minutes) => (Number(minutes) <= 0 ? '방금' : `${Number(minutes)}분 전`)
const ADMIN_SUBJECTS_BY_GRADE = (grade) => (Number(grade) <= 2 ? ['국어', '수학', '통합'] : ['국어', '사회', '과학'])
const adminTypeLabel = (type) => (type === 'multiple_choice' ? '5지선다' : type === '객관식' ? '5지선다' : type === 'OX' ? 'OX' : '주관식')
// 신고 목록의 문제 제목(발문) 한 줄 미리보기: 밑줄 태그를 뺀 순한 글자로 80자까지만 자릅니다.
const reportPreviewText = (item) => {
  const source = plainText(item?.question?.question || item?.question_text || '').replace(/\s+/g, ' ').trim()
  if (!source) return '문제 원문 없음'
  return source.length > 80 ? `${source.slice(0, 80)}…` : source
}
const adminTypeClass = (type) => (type === 'OX' ? 'ox' : type === '주관식' ? 'short' : 'choice')
// 옛 문제(multiple_choice)는 정답을 보기 번호("1")로 저장해 둔 경우가 있어 보기 위치로 바꿔 줍니다.
const adminAnswerIndex = (row) => {
  const options = Array.isArray(row.options) ? row.options : []
  const direct = options.indexOf(row.answer)
  if (direct >= 0) return direct
  const numeric = Number(String(row.answer ?? '').trim())
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= options.length) return numeric - 1
  return -1
}
const adminAnswerText = (row) => {
  if (row.question_type === '주관식') return row.answer || '—'
  if (row.question_type === 'OX') return row.answer === 'O' || row.answer === true ? 'O' : 'X'
  const index = adminAnswerIndex(row)
  const options = Array.isArray(row.options) ? row.options : []
  return index >= 0 ? `${'①②③④⑤'[index] || ''} ${options[index]}`.trim() : (row.answer || '—')
}
// DB 문제 행을 앱 채점 함수(isRight)가 이해하는 모양으로 바꿉니다.
const toSolveQuestion = (row, unitName) => {
  const base = {
    id: row.id,
    q: row.question,
    e: row.explanation || '',
    unit: unitName,
    image_url: row.image_url || '',
    image_alt: row.image_alt || '',
    svg_markup: row.svg_markup || '',
  }
  if (row.question_type === 'OX') return { ...base, t: 'ox', a: row.answer === 'O' }
  if (row.question_type === '주관식') return { ...base, t: 's', a: [row.answer, ...(Array.isArray(row.acceptable_answers) ? row.acceptable_answers : [])].filter(Boolean) }
  const options = Array.isArray(row.options) ? row.options : []
  return prep({ ...base, t: 'c', o: options, a: Math.max(adminAnswerIndex(row), 0) }, unitName)
}

async function request(path, options = {}) {
  const res = await fetch(`${URL}${path}`, { ...options, headers: { apikey: KEY, 'Content-Type': 'application/json', ...(options.headers || {}) } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(data.msg || data.message || data.error_description || data.error || '요청에 실패했습니다.')
    error.status = res.status
    throw error
  }
  return data
}

export default function AdminPage() {
  const [session, setSession] = useState(() => { try { return JSON.parse(sessionStorage.getItem('quiz_admin_session') || 'null') } catch { return null } })
  const [sessionNotice, setSessionNotice] = useState('')
  const tokenRef = useRef(session?.access_token || null)
  const [email, setEmail] = useState(readAdminRememberedEmail)
  const [rememberEmail, setRememberEmail] = useState(() => Boolean(readAdminRememberedEmail()))
  const [password, setPassword] = useState('')
  const [resetMessage, setResetMessage] = useState('')
  const [resetLoading, setResetLoading] = useState(false)
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordMessage, setPasswordMessage] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [members, setMembers] = useState([])
  const [deletedMembers, setDeletedMembers] = useState([])
  const [memberView, setMemberView] = useState('active')
  const [memberPage, setMemberPage] = useState(1)
  const memberListRef = useRef(null)
  // 접속 현황: 현재 접속 중인 회원과 이번 달 회원별 접속 기록.
  const [access, setAccess] = useState(null)
  const [accessMonth, setAccessMonth] = useState(() => kstMonthOf())
  const [accessSearch, setAccessSearch] = useState('')
  const [accessLoading, setAccessLoading] = useState(false)
  const [selectedAccess, setSelectedAccess] = useState(null)
  const [inquiries, setInquiries] = useState([])
  const [inquiryFilter, setInquiryFilter] = useState('all')
  const [selectedInquiry, setSelectedInquiry] = useState(null)
  const [inquiryNote, setInquiryNote] = useState('')
  const [inquiryStatus, setInquiryStatus] = useState('pending')
  const [inquirySaving, setInquirySaving] = useState(false)
  // 문제 신고: 학생이 보낸 신고 목록과 상태별 건수(탭 빨간 배지 = 미처리).
  const [questionReports, setQuestionReports] = useState([])
  const [reportCounts, setReportCounts] = useState({ pending: 0, resolved: 0, quarantined: 0, total: 0 })
  const [reportFilter, setReportFilter] = useState('pending')
  const [selectedReport, setSelectedReport] = useState(null)
  const [previewReport, setPreviewReport] = useState(null)
  const closePreviewReport = useCallback(() => setPreviewReport(null), [])
  const [reportSaving, setReportSaving] = useState(false)
  // 공지사항 관리: 작성할 공지와 전체(비공개 포함) 공지 목록.
  const [notices, setNotices] = useState([])
  // ── 문제 검수 탭 상태 ─────────────────────────────
  const [questionGrade, setQuestionGrade] = useState(3)
  const [questionSemester, setQuestionSemester] = useState(2)
  const [questionSubject, setQuestionSubject] = useState('국어')
  const [questionUnits, setQuestionUnits] = useState([])
  const [questionUnitId, setQuestionUnitId] = useState('')
  const [questionSet, setQuestionSet] = useState('')
  const [questionSets, setQuestionSets] = useState([])
  const [questionRows, setQuestionRows] = useState([])
  const [questionUnit, setQuestionUnit] = useState(null)
  const [questionNote, setQuestionNote] = useState('')
  const [questionLoading, setQuestionLoading] = useState(false)
  const [quoteAudioBusy, setQuoteAudioBusy] = useState(false)
  const [quoteAudioProgress, setQuoteAudioProgress] = useState(null)
  const [quoteAudioError, setQuoteAudioError] = useState('')
  const [solveMode, setSolveMode] = useState(false)
  const [solveList, setSolveList] = useState([])
  const [solvePos, setSolvePos] = useState(0)
  const [solveText, setSolveText] = useState('')
  const [solveAns, setSolveAns] = useState(null)
  const [solveResults, setSolveResults] = useState([])
  const [solveDone, setSolveDone] = useState(false)
  const [noticeTitle, setNoticeTitle] = useState('')
  const [noticeContent, setNoticeContent] = useState('')
  const [noticePinned, setNoticePinned] = useState(false)
  const [noticeSaving, setNoticeSaving] = useState(false)
  const [noticeMessage, setNoticeMessage] = useState('')
  const [summary, setSummary] = useState({ total: 0, active: 0, expired: 0, no_subscription: 0 })
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)
  const [editing, setEditing] = useState(null)
  const [editName, setEditName] = useState('')
  const [editGrade, setEditGrade] = useState('')
  const [plan, setPlan] = useState('3')
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10))
  const [payStatus, setPayStatus] = useState('manual')
  const [amount, setAmount] = useState('')
  const [memo, setMemo] = useState('')
  const [testLoginId, setTestLoginId] = useState('')
  const [testEmail, setTestEmail] = useState('')
  const [testPassword, setTestPassword] = useState('')
  const [testName, setTestName] = useState('')
  const [testGrade, setTestGrade] = useState('3')
  const [testSuccess, setTestSuccess] = useState('')
  const [testPanelOpen, setTestPanelOpen] = useState(false)

  useEffect(() => { tokenRef.current = session?.access_token || null }, [session?.access_token])

  // Supabase access token은 1시간이면 만료됩니다. 401이 오면 refresh_token으로 한 번 갱신해 보고,
  // 그것도 안 되면 세션을 정리해 다시 로그인할 수 있게 안내합니다.
  const endSession = (message) => {
    try { sessionStorage.removeItem('quiz_admin_session') } catch {}
    tokenRef.current = null
    setSession(null); setMembers([]); setDeletedMembers([]); setInquiries([]); setSelectedInquiry(null); setNotices([])
    setPassword('')
    setSessionNotice(message)
  }
  const refreshAdminSession = async () => {
    const refreshToken = session?.refresh_token
    if (!refreshToken) return null
    try {
      const data = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: refreshToken }) })
      if (!data?.access_token) return null
      const next = { access_token: data.access_token, refresh_token: data.refresh_token || refreshToken, user: data.user || session.user }
      tokenRef.current = next.access_token
      try { sessionStorage.setItem('quiz_admin_session', JSON.stringify(next)) } catch {}
      setSession(next)
      return next.access_token
    } catch { return null }
  }
  const callAdmin = async (payload, retried = false) => {
    const token = tokenRef.current
    if (!token) throw Object.assign(new Error('관리자 로그인이 필요합니다.'), { status: 401 })
    try {
      return await request('/functions/v1/admin-members', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) })
    } catch (e) {
      if (e.status === 401 && !retried) {
        const next = await refreshAdminSession()
        if (next) return callAdmin(payload, true)
        endSession('관리자 로그인 시간이 만료되었습니다. 다시 로그인해 주세요.')
        throw Object.assign(new Error('관리자 로그인 시간이 만료되었습니다. 다시 로그인해 주세요.'), { status: 401 })
      }
      if (e.status === 403) throw new Error('관리자 권한이 없습니다. 관리자 계정으로 로그인해 주세요.')
      throw e
    }
  }
  const loadMembers = async () => {
    if (!tokenRef.current) return
    setLoading(true); setError('')
    try { const data = await callAdmin({ action: 'list' }); setMembers(data.members || []); setSummary(data.summary || summary) }
    catch (e) { if (e.status !== 401) setError(e.message) }
    finally { setLoading(false) }
  }
  const loadDeletedMembers = async () => {
    if (!tokenRef.current) return
    setLoading(true); setError('')
    try { const data = await callAdmin({ action: 'list_deleted' }); setDeletedMembers(data.deleted_members || []) }
    catch (e) { if (e.status !== 401) setError(e.message) }
    finally { setLoading(false) }
  }

  const generateQuoteAudio = async () => {
    if (quoteAudioBusy) return
    setQuoteAudioBusy(true)
    setQuoteAudioError('')
    setQuoteAudioProgress({ generated: 0, total: 100, remaining: 100 })
    let generated = 0
    let remaining = 100
    try {
      while (remaining > 0) {
        const data = await workerRequest('/api/admin/quote-audio/generate', {
          method: 'POST',
          body: JSON.stringify({ limit: 3 }),
        })
        remaining = Number(data.remaining) || 0
        generated = Math.max(0, (Number(data.total) || 100) - remaining)
        setQuoteAudioProgress({ generated, total: Number(data.total) || 100, remaining })
        if (data.failures?.length) throw new Error(data.failures[0].error || '음성 파일 생성에 실패했습니다.')
        if (!data.generated && remaining > 0) throw new Error('새로 생성된 파일이 없지만 남은 명언이 있습니다. 다시 시도해 주세요.')
      }
    } catch (e) {
      setQuoteAudioError(e.message || '명언 음성 생성 중 오류가 발생했습니다.')
    } finally {
      setQuoteAudioBusy(false)
    }
  }

  // 1:1 문의는 Worker(/api/admin/inquiries)가 관리자 인증을 확인하고 조회·수정합니다.
  const workerRequest = async (path, options = {}, retried = false) => {
    if (!tokenRef.current) throw Object.assign(new Error('관리자 로그인이 필요합니다.'), { status: 401 })
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenRef.current}`, ...(options.headers || {}) },
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 401) {
      // 최대 2개 세션 제한에서 밀려난 세션: 갱신을 시도하지 않고 바로 안내합니다.
      if (data.code !== 'ADMIN_SESSION_REVOKED' && !retried) {
        const next = await refreshAdminSession()
        if (next) return workerRequest(path, options, true)
      }
      const message = (data.code === 'ADMIN_SESSION_REVOKED' || data.code === 'ADMIN_SESSION_REQUIRED') && data.error
        ? data.error
        : '관리자 로그인 시간이 만료되었습니다. 다시 로그인해 주세요.'
      endSession(message)
      throw Object.assign(new Error(message), { status: 401 })
    }
    if (res.status === 403) throw new Error('관리자 권한이 없습니다. 관리자 계정으로 로그인해 주세요.')
    if (!res.ok) throw new Error(data.error || '요청에 실패했습니다.')
    return data
  }
  // 문의는 전체를 한 번에 받아 두고 상태 필터·검색은 화면에서 처리합니다.
  const loadInquiries = async () => {
    if (!tokenRef.current) return
    setLoading(true); setError('')
    try { const data = await workerRequest('/api/admin/inquiries?status=all'); setInquiries(data.inquiries || []) }
    catch (e) { if (e.status !== 401) setError(e.message) }
    finally { setLoading(false) }
  }
  // 문제 신고도 Worker(/api/admin/question-reports)가 관리자 인증을 확인하고 조회·처리합니다.
  const loadQuestionReports = async () => {
    if (!tokenRef.current) return
    setLoading(true); setError('')
    try {
      const data = await workerRequest('/api/admin/question-reports?status=all')
      setQuestionReports(Array.isArray(data.reports) ? data.reports : [])
      if (data.counts) setReportCounts(data.counts)
    } catch (e) { if (e.status !== 401) setError(e.message) }
    finally { setLoading(false) }
  }
  // 접속 현황: Worker(/api/admin/access)가 관리자 인증 후 현재 접속자와 월간 기록을 돌려줍니다.
  const loadAccess = async ({ month = accessMonth, silent = false } = {}) => {
    if (!tokenRef.current) return
    if (!silent) setAccessLoading(true)
    setError('')
    try {
      const data = await workerRequest(`/api/admin/access?month=${encodeURIComponent(month)}`)
      setAccess(data)
    } catch (e) { if (e.status !== 401) setError(e.message || '접속 현황을 불러오지 못했습니다.') }
    finally { if (!silent) setAccessLoading(false) }
  }
  // 최대 2개 세션 제한: 다른 기기에서 로그인해 이 세션이 밀려났는지 20초마다 조용히 확인합니다.
  // (밀려난 세션이면 workerRequest가 401 code를 받아 바로 로그인 화면으로 돌려보냅니다.)
  useEffect(() => {
    if (!session?.access_token) return undefined
    let alive = true
    const check = async () => {
      if (!alive || !tokenRef.current) return
      try { await workerRequest('/api/admin/sessions/status') } catch {}
    }
    const timer = window.setInterval(check, 20 * 1000)
    window.addEventListener('focus', check)
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('focus', check) }
  }, [session?.access_token])
  // 접속 현황 탭을 열어 둔 동안 30초마다 "현재 접속 중" 숫자를 조용히 새로 고칩니다.
  useEffect(() => {
    if (memberView !== 'access' || !session?.access_token) return undefined
    const timer = window.setInterval(() => loadAccess({ silent: true }), 30 * 1000)
    return () => window.clearInterval(timer)
  }, [memberView, accessMonth, session?.access_token])
  const visibleAccessMembers = useMemo(() => {
    const keyword = accessSearch.trim().toLowerCase()
    return (access?.members || []).filter((m) => `${m.name || ''} ${m.email || ''} ${m.login_id || ''}`.toLowerCase().includes(keyword))
  }, [access, accessSearch])
  // 해결됨 / 문제 격리(숨김) / 숨김 되돌리기.
  const updateReport = async (report, payload) => {
    if (!report || reportSaving) return
    setReportSaving(true); setError('')
    try {
      const data = await workerRequest(`/api/admin/question-reports/${encodeURIComponent(report.id)}`, { method: 'PATCH', body: JSON.stringify(payload) })
      setSelectedReport(data.report || null)
      await loadQuestionReports()
    } catch (e) { if (e.status !== 401) setError(e.message || '신고를 처리하지 못했습니다.') }
    finally { setReportSaving(false) }
  }
  // 로그인 직후 회원 목록과 문의·공지 목록을 함께 불러와 탭에 바로 보이게 합니다.
  useEffect(() => {
    if (!session?.access_token) return
    tokenRef.current = session.access_token
    loadMembers()
    loadInquiries()
    loadAdminNotices()
    loadQuestionReports()
  }, [session?.access_token])
  const refreshCurrent = () => {
    if (memberView === 'notices') return loadAdminNotices()
    if (memberView === 'inquiries') return loadInquiries()
    if (memberView === 'reports') return loadQuestionReports()
    if (memberView === 'deleted') return loadDeletedMembers()
    if (memberView === 'access') return loadAccess()
    if (memberView === 'questions') return questionUnitId ? loadQuestions() : loadQuestionUnits()
    return loadMembers()
  }
  const openInquiry = (item) => { setSelectedInquiry(item); setInquiryNote(item.admin_note || ''); setInquiryStatus(item.status || 'pending') }
  const saveInquiry = async (e) => {
    e.preventDefault()
    if (!selectedInquiry) return
    setInquirySaving(true); setError('')
    try {
      const data = await workerRequest(`/api/admin/inquiries/${encodeURIComponent(selectedInquiry.id)}`, { method: 'PATCH', body: JSON.stringify({ status: inquiryStatus, admin_note: inquiryNote }) })
      setSelectedInquiry(data.inquiry || null)
      await loadInquiries()
      window.alert('문의 상태와 관리자 메모를 저장했습니다.')
    } catch (e) { if (e.status !== 401) setError(e.message || '문의를 저장하지 못했습니다.') }
    finally { setInquirySaving(false) }
  }

  const login = async (e) => {
    e.preventDefault(); setLoading(true); setError('')
    try {
      const data = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) })
      const next = { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user }
      // 어드민 세션 등록: 최대 2개 세션만 유지하고, 3번째 로그인이면 가장 오래된 세션을 종료합니다.
      const regRes = await fetch('/api/admin/sessions/register', { method: 'POST', headers: { Authorization: `Bearer ${data.access_token}` } })
      const regData = await regRes.json().catch(() => ({}))
      if (!regRes.ok) throw new Error(regData.error || '관리자 세션을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요.')
      sessionStorage.setItem('quiz_admin_session', JSON.stringify(next)); setSessionNotice(''); setError(''); setPassword(''); setSession(next)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }
  const logout = async () => {
    // 로그아웃한 세션은 자리를 비워 다른 기기가 접속할 수 있게 합니다.
    try {
      if (tokenRef.current) await fetch('/api/admin/sessions/release', { method: 'POST', headers: { Authorization: `Bearer ${tokenRef.current}` } })
    } catch {}
    sessionStorage.removeItem('quiz_admin_session'); tokenRef.current = null; setPassword(''); setSession(null); setMembers([]); setInquiries([]); setSessionNotice('')
  }
  const openPasswordModal = () => {
    setNewPassword(''); setConfirmPassword(''); setPasswordError(''); setPasswordMessage(''); setPasswordModalOpen(true)
  }
  const changeAdminPassword = async (e) => {
    e.preventDefault()
    setPasswordError(''); setPasswordMessage('')
    if (newPassword.length < 8) { setPasswordError('새 비밀번호는 8자 이상 입력해 주세요.'); return }
    if (newPassword !== confirmPassword) { setPasswordError('새 비밀번호가 서로 일치하지 않습니다.'); return }
    setPasswordSaving(true)
    try {
      await request('/auth/v1/user', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ password: newPassword }),
      })
      setPasswordMessage('비밀번호가 변경되었습니다. 다음 로그인부터 새 비밀번호를 사용해 주세요.')
      setNewPassword(''); setConfirmPassword('')
      window.setTimeout(() => setPasswordModalOpen(false), 1400)
    } catch (e) {
      setPasswordError(e.message || '비밀번호를 변경하지 못했습니다.')
    } finally { setPasswordSaving(false) }
  }
  const sendPasswordReset = async () => {
    if (!email.trim()) { setError('비밀번호 재설정 메일을 받을 이메일을 입력해 주세요.'); return }
    setResetLoading(true); setError(''); setResetMessage('')
    try {
      await requestPasswordReset(email.trim())
      setResetMessage('비밀번호 재설정 메일을 보냈습니다. 이메일의 안내에 따라 비밀번호를 변경해 주세요.')
    } catch (e) { setError(e.message || '재설정 메일을 보내지 못했습니다.') }
    finally { setResetLoading(false) }
  }
  const filtered = useMemo(() => members.filter((m) => {
    const text = `${m.email || ''} ${m.login_id || ''} ${m.profile?.display_name || ''}`.toLowerCase()
    const match = text.includes(search.toLowerCase())
    const s = m.subscription
    const statusMatch = filter === 'all' || (filter === 'active' && s?.status === 'active' && new Date(s.ends_at) >= new Date()) || (filter === 'expired' && s && new Date(s.ends_at) < new Date()) || (filter === 'none' && !s)
    return match && statusMatch
  }), [members, search, filter])
  // 검색어나 필터가 바뀌면 페이징을 1페이지로 되돌리고, 10명씩 잘라서 보여 줍니다.
  const memberPageCount = Math.max(1, Math.ceil(filtered.length / MEMBER_PAGE_SIZE))
  const memberPageSafe = Math.min(Math.max(1, memberPage), memberPageCount)
  const pagedMembers = filtered.slice((memberPageSafe - 1) * MEMBER_PAGE_SIZE, memberPageSafe * MEMBER_PAGE_SIZE)
  const memberRangeStart = filtered.length ? (memberPageSafe - 1) * MEMBER_PAGE_SIZE + 1 : 0
  const memberRangeEnd = Math.min(memberPageSafe * MEMBER_PAGE_SIZE, filtered.length)
  const goMemberPage = (page) => {
    setMemberPage(Math.min(Math.max(1, page), memberPageCount))
    // 페이지를 넘기면 목록 맨 위로 돌아가 새로 나온 회원부터 보이게 합니다.
    window.requestAnimationFrame(() => { try { memberListRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) } catch {} })
  }
  useEffect(() => { setMemberPage(1) }, [search, filter, memberView])
  // 답변 대기(pending) 문의만 탭의 빨간 배지에 표시합니다. 답변 완료로 바꾸면 숫자가 줄고 0건이면 사라집니다.
  const pendingInquiryCount = useMemo(() => inquiries.filter((item) => item.status === 'pending').length, [inquiries])
  const visibleInquiries = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return inquiries.filter((item) => (inquiryFilter === 'all' || item.status === inquiryFilter)
      && `${item.name || ''} ${item.email || ''} ${item.title || ''}`.toLowerCase().includes(keyword))
  }, [inquiries, inquiryFilter, search])
  // 미처리(pending) 신고만 탭의 빨간 배지에 표시합니다. 해결·격리로 바꾸면 숫자가 줄고 0건이면 사라집니다.
  const pendingReportCount = reportCounts.pending || 0
  const visibleReports = useMemo(
    () => questionReports.filter((item) => reportFilter === 'all' || item.status === reportFilter),
    [questionReports, reportFilter],
  )

  // 공지사항은 Worker(/api/admin/notices)가 관리자 인증을 확인하고 전체(비공개 포함)를 다룹니다.
  const callNotice = async (fn, ...args) => {
    try { return await fn(tokenRef.current || '', ...args) }
    catch (e) {
      if (e.status === 401) {
        const next = await refreshAdminSession()
        if (next) return fn(next, ...args)
        endSession('관리자 로그인 시간이 만료되었습니다. 다시 로그인해 주세요.')
      }
      if (e.status === 403) throw new Error('관리자 권한이 없습니다. 관리자 계정으로 로그인해 주세요.')
      throw e
    }
  }
  const loadAdminNotices = async () => {
    if (!tokenRef.current) return
    setLoading(true); setError('')
    try { setNotices(await callNotice(fetchAdminNotices)) }
    catch (e) { if (e.status !== 401) setError(e.message) }
    finally { setLoading(false) }
  }
  const addNotice = async (e) => {
    e.preventDefault()
    if (!tokenRef.current) return
    setNoticeSaving(true); setError(''); setNoticeMessage('')
    const pinned = noticePinned
    try {
      await callNotice(createAdminNotice, { title: noticeTitle, content: noticeContent, is_pinned: pinned })
      setNoticeTitle(''); setNoticeContent(''); setNoticePinned(false)
      setNoticeMessage(pinned ? '공지를 상단 고정으로 등록했습니다.' : '공지를 등록했습니다.')
      await loadAdminNotices()
    } catch (e) { if (e.status !== 401) setError(e.message || '공지를 등록하지 못했습니다.') }
    finally { setNoticeSaving(false) }
  }
  const toggleNoticePublished = async (item) => {
    setError('')
    try {
      const saved = await callNotice(updateAdminNotice, item.id, { is_published: !item.is_published })
      setNotices((prev) => prev.map((row) => row.id === item.id ? (saved || row) : row))
      setNoticeMessage(saved?.is_published ? '공지를 다시 노출했습니다.' : '공지를 숨김 처리했습니다.')
    } catch (e) { if (e.status !== 401) setError(e.message || '공지 노출 상태를 바꾸지 못했습니다.') }
  }
  const removeNotice = async (item) => {
    if (!window.confirm(`공지 "${item.title}"을(를) 삭제할까요?\n\n삭제한 공지는 되돌릴 수 없습니다.`)) return
    setError(''); setNoticeMessage('')
    try {
      await callNotice(deleteAdminNotice, item.id)
      setNotices((prev) => prev.filter((row) => row.id !== item.id))
      setNoticeMessage('공지를 삭제했습니다.')
    } catch (e) { if (e.status !== 401) setError(e.message || '공지를 삭제하지 못했습니다.') }
  }

  // ── 문제 검수 ─────────────────────────────────────────
  // 단원 목록(출판사만 다른 단원은 하나로 묶음)과 그 단원의 문제 20개를 읽어 옵니다.
  const loadQuestionUnits = async ({ grade = questionGrade, semester = questionSemester, subject = questionSubject } = {}) => {
    setQuestionLoading(true); setError(''); setQuestionNote('')
    try {
      const data = await workerRequest(`/api/admin/questions?grade=${grade}&semester=${semester}&subject=${encodeURIComponent(subject)}`)
      const units = Array.isArray(data.units) ? data.units : []
      setQuestionUnits(units)
      setQuestionRows([]); setQuestionUnit(null); setQuestionSets([]); setQuestionSet('')
      setSolveMode(false); setSolveDone(false)
      if (data.message) setQuestionNote(data.message)
      const keep = units.find((unit) => String(unit.representative_id) === String(questionUnitId))
      setQuestionUnitId(keep ? String(keep.representative_id) : '')
    } catch (e) { if (e.status !== 401) setError(e.message || '단원 목록을 불러오지 못했습니다.') }
    finally { setQuestionLoading(false) }
  }
  const loadQuestions = async ({ unitId = questionUnitId, setNo = questionSet } = {}) => {
    if (!unitId) { setQuestionRows([]); setQuestionUnit(null); return }
    setQuestionLoading(true); setError(''); setQuestionNote('')
    try {
      const params = new URLSearchParams({ grade: String(questionGrade), semester: String(questionSemester), subject: questionSubject, unitId: String(unitId), limit: '20' })
      if (setNo) params.set('set', String(setNo))
      const data = await workerRequest(`/api/admin/questions?${params.toString()}`)
      setQuestionUnits(Array.isArray(data.units) ? data.units : questionUnits)
      setQuestionUnit(data.unit || null)
      setQuestionSets(Array.isArray(data.sets) ? data.sets : [])
      setQuestionRows(Array.isArray(data.questions) ? data.questions : [])
      setSolveMode(false); setSolveDone(false)
      if (!(data.questions || []).length) setQuestionNote(`이 단원에 아직 문제가 없습니다. (등록 ${data.total ?? 0}문제)`)
    } catch (e) { if (e.status !== 401) setError(e.message || '문제를 불러오지 못했습니다.') }
    finally { setQuestionLoading(false) }
  }
  const changeQuestionGrade = (value) => {
    const grade = Number(value)
    const subjects = ADMIN_SUBJECTS_BY_GRADE(grade)
    const subject = subjects.includes(questionSubject) ? questionSubject : subjects[0]
    setQuestionGrade(grade); setQuestionSubject(subject); setQuestionUnitId('')
    loadQuestionUnits({ grade, semester: questionSemester, subject })
  }
  const changeQuestionSemester = (value) => {
    const semester = Number(value)
    setQuestionSemester(semester); setQuestionUnitId('')
    loadQuestionUnits({ grade: questionGrade, semester, subject: questionSubject })
  }
  const changeQuestionSubject = (value) => {
    setQuestionSubject(value); setQuestionUnitId('')
    loadQuestionUnits({ grade: questionGrade, semester: questionSemester, subject: value })
  }
  const changeQuestionUnit = (value) => {
    setQuestionUnitId(value); setQuestionSet('')
    loadQuestions({ unitId: value, setNo: '' })
  }
  const changeQuestionSet = (value) => {
    setQuestionSet(value)
    loadQuestions({ unitId: questionUnitId, setNo: value })
  }
  const startSolve = () => {
    if (!questionRows.length) return
    setSolveList(questionRows.map((row) => toSolveQuestion(row, questionUnit?.unit_name || '')))
    setSolvePos(0); setSolveText(''); setSolveAns(null); setSolveResults([]); setSolveDone(false); setSolveMode(true)
  }
  const submitSolve = (value) => {
    if (solveAns) return
    const q = solveList[solvePos]
    if (!q) return
    const ok = isRight(q, value)
    setSolveAns({ value, ok })
    setSolveResults((prev) => [...prev, { ok, q }])
  }
  const nextSolve = () => {
    if (solvePos + 1 >= solveList.length) { setSolveDone(true); return }
    setSolvePos((pos) => pos + 1); setSolveText(''); setSolveAns(null)
  }

  const openEdit = (member) => { setEditing(member); setEditName(member.profile?.display_name || ''); setEditGrade(member.profile?.grade ? String(member.profile.grade) : '') }
  const saveProfile = async (e) => { e.preventDefault(); if (!editing) return; setLoading(true); setError(''); try { await callAdmin({ action: 'update_profile', user_id: editing.id, display_name: editName, grade: editGrade }); setEditing(null); await loadMembers() } catch (e) { setError(e.message) } finally { setLoading(false) } }
  const openSubscription = (member) => { setSelected(member); setPlan('3'); const currentEnd = member.subscription?.status === 'active' ? new Date(member.subscription.ends_at) : new Date(); if (member.subscription?.status === 'active' && currentEnd > new Date()) currentEnd.setDate(currentEnd.getDate() + 1); const localDate = new Date(currentEnd.getTime() - currentEnd.getTimezoneOffset() * 60000).toISOString().slice(0, 10); setStartDate(localDate); setPayStatus('manual'); setAmount(''); setMemo('') }
  const saveSubscription = async (e) => {
    e.preventDefault(); if (!selected) return
    setLoading(true); setError('')
    try {
      await callAdmin({ action: 'save_subscription', user_id: selected.id, plan_months: plan === 'trial' ? 3 : Number(plan), is_trial: plan === 'trial', starts_at: `${startDate}T00:00:00+09:00`, status: 'active', payment_status: payStatus, amount_krw: amount, memo })
      setSelected(null); await loadMembers()
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  const createTestAccount = async (e) => {
    e.preventDefault()
    const accounts = Array.from({ length: 12 }, (_, index) => {
      const grade = Math.floor(index / 2) + 1
      const number = index % 2 + 1
      const loginId = `test0${grade}0${number}`
      return { login_id: loginId, email: `${loginId}@step20.test`, password: `${loginId}!@`, display_name: `${grade}학년 테스트 학생 ${number}`, grade }
    })
    if (!window.confirm('1~6학년 테스트 계정 12개를 생성할까요?\n각 학년 2개씩, 비밀번호는 아이디 뒤에 !@가 붙습니다.')) return
    setLoading(true); setError(''); setTestSuccess('')
    try {
      const data = await callAdmin({ action: 'create_test_users', accounts })
      setTestSuccess(`테스트 계정 ${data.created.length}개 생성 완료 · 각 계정에 12개월 테스트 이용권 자동 지급`)
      await loadMembers()
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }
  const toggleTestAccount = async (member) => {
    const nextIsTest = !member.is_test
    const message = nextIsTest
      ? '이 회원을 운영자 테스트 계정으로 지정할까요? 무료 체험 중복 제한이 이 계정에만 적용되지 않습니다.'
      : '테스트 지정을 해제할까요? 이후 무료 체험은 일반 회원과 동일하게 중복 제한을 적용합니다.'
    if (!window.confirm(message)) return
    setLoading(true); setError('')
    try {
      await callAdmin({ action: 'set_test_account', user_id: member.id, is_test: nextIsTest })
      await loadMembers()
      window.alert(nextIsTest ? '테스트 계정으로 지정했습니다.' : '테스트 계정 지정을 해제했습니다.')
    } catch (e) {
      setError(e.message || '테스트 계정 설정을 변경하지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }


  const deleteTestAccount = async (member) => {
    if (!member.is_test) return
    const confirmed = window.confirm(`테스트 계정 ${member.email || member.profile?.display_name || ''}을(를) 삭제할까요?\\n\\n회원 목록에서는 제거되고, 삭제 계정 관리에 이메일·이름·학년·삭제일이 보관됩니다. 실제 로그인 계정과 연결 데이터는 삭제되며 복구할 수 없습니다.`)
    if (!confirmed) return
    setLoading(true); setError('')
    try {
      await callAdmin({ action: 'delete_test_user', user_id: member.id })
      setMembers((current) => current.filter((item) => item.id !== member.id))
      await Promise.all([loadMembers(), loadDeletedMembers()])
      window.alert('테스트 계정이 삭제되고 삭제 계정 관리에 보관되었습니다.')
    } catch (e) {
      setError(e.message || '테스트 계정을 삭제하지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }

  if (!session) return <main className="admin-shell"><form className="admin-login" onSubmit={login}><div className="admin-mark">Step20<span>ADMIN</span></div><h1>관리자 로그인</h1><p>관리자 계정으로 로그인해 주세요.</p><label>이메일<input type="email" value={email} onChange={(e) => { const value = e.target.value; setEmail(value); setError(''); setResetMessage(''); if (rememberEmail) { try { if (value) window.localStorage.setItem(ADMIN_REMEMBER_ID_KEY, value); else window.localStorage.removeItem(ADMIN_REMEMBER_ID_KEY) } catch {} } }} required autoComplete="username" /></label><label>비밀번호<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label><div className="admin-login-options"><label className="admin-remember"><input type="checkbox" checked={rememberEmail} onChange={(e) => { const checked = e.target.checked; setRememberEmail(checked); try { if (checked && email) window.localStorage.setItem(ADMIN_REMEMBER_ID_KEY, email); else window.localStorage.removeItem(ADMIN_REMEMBER_ID_KEY) } catch {} }} /><span>아이디 저장</span></label><button type="button" className="admin-forgot" onClick={sendPasswordReset} disabled={resetLoading || !email.trim()}>{resetLoading ? '메일 전송 중…' : '비밀번호 찾기'}</button></div>{sessionNotice && <div className="admin-error" role="alert">{sessionNotice}</div>}{error && <div className="admin-error" role="alert">{error}</div>}{resetMessage && <div className="admin-reset-success" role="status">{resetMessage}</div>}<button type="submit" disabled={loading}>{loading ? '확인 중…' : '로그인'}</button><a href="/" className="admin-back">학습 서비스로 돌아가기</a></form></main>

  return <main className="admin-shell"><header className="admin-header"><div><div className="admin-mark">Step20<span>ADMIN</span></div><p>회원 및 구독 관리</p></div><div className="admin-actions"><span>{session.user?.email}</span><button className="light" onClick={refreshCurrent}>새로고침</button><button className="light" onClick={openPasswordModal}>비밀번호 변경</button><button className="light" onClick={logout}>로그아웃</button></div></header>
    <section className="admin-content"><div className="admin-title"><div><h1>회원 관리</h1><p>가입 회원의 학습 허용 학년, 구독 상태와 이용 기간을 관리합니다.</p></div><span className="admin-live">SUPABASE 연결</span></div>
      <div className="admin-stats"><article><span>전체 회원</span><strong>{summary.total.toLocaleString()}</strong></article><article><span>구독 이용 중</span><strong>{summary.active.toLocaleString()}</strong></article><article><span>기간 만료</span><strong>{summary.expired.toLocaleString()}</strong></article><article><span>미구독 회원</span><strong>{summary.no_subscription.toLocaleString()}</strong></article></div>
      <section className={'test-create-panel' + (testPanelOpen ? ' open' : '')}><button type="button" className="test-create-toggle" onClick={() => setTestPanelOpen((open) => !open)} aria-expanded={testPanelOpen} aria-controls="test-create-body"><span className="test-create-toggle-text"><strong className="test-create-heading">테스트 계정 만들기</strong><span className="test-create-desc">이메일 인증 없이 생성되며, 12개월 테스트 이용권이 자동으로 지급됩니다.</span></span><span className="test-create-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7.5 10 12.5 15 7.5" /></svg></span></button><div className="test-create-body" id="test-create-body"><div className="test-create-body-inner" inert={testPanelOpen ? undefined : ''}><div className="test-bulk-info"><strong>생성 대상: 12개 계정</strong><span>1~6학년 각 2개 · 아이디 test0101~test0602</span><span>이메일: 아이디@step20.test</span><span>비밀번호: 아이디 뒤에 !@ 추가</span><span>각 계정에 12개월 테스트 이용권 자동 지급</span></div><button type="button" onClick={createTestAccount} disabled={loading}>{loading ? "12개 계정 생성 중…" : "1~6학년 테스트 계정 12개 생성"}</button>{testSuccess && <div className="test-success">{testSuccess}</div>}</div></div></section>
      <div className="admin-member-tabs"><button className={memberView === 'active' ? 'selected' : ''} onClick={() => { setMemberView('active'); loadMembers() }}>회원 목록</button><button className={memberView === 'access' ? 'selected' : ''} onClick={() => { setMemberView('access'); setError(''); setAccessSearch(''); loadAccess() }}>👥 접속 현황{access?.active_count > 0 && <span className="admin-tab-live-dot" aria-label={`현재 접속 ${access.active_count}명`} />}</button><button className={memberView === 'deleted' ? 'selected' : ''} onClick={() => { setMemberView('deleted'); loadDeletedMembers() }}>삭제 계정 관리</button><button className={memberView === 'inquiries' ? 'selected' : ''} onClick={() => { setMemberView('inquiries'); loadInquiries() }}>1:1 문의{pendingInquiryCount > 0 && <span className="admin-tab-badge" aria-label={`새 문의 ${pendingInquiryCount}건`}>{pendingInquiryCount}</span>}</button><button className={memberView === 'notices' ? 'selected' : ''} onClick={() => { setMemberView('notices'); setError(''); setNoticeMessage(''); loadAdminNotices() }}>공지사항{notices.length > 0 && <span className="admin-tab-count">{notices.length}</span>}</button><button className={memberView === 'questions' ? 'selected' : ''} onClick={() => { setMemberView('questions'); setError(''); setQuestionNote(''); setSolveMode(false); if (!questionUnits.length) loadQuestionUnits() }}>✏️ 문제 풀기</button><button className={memberView === 'reports' ? 'selected' : ''} onClick={() => { setMemberView('reports'); setError(''); setSelectedReport(null); loadQuestionReports() }}>🚨 문제 신고{pendingReportCount > 0 && <span className="admin-tab-badge" aria-label={`미처리 신고 ${pendingReportCount}건`}>{pendingReportCount}</span>}</button><button className={memberView === 'audio' ? 'selected' : ''} onClick={() => { setMemberView('audio'); setQuoteAudioError('') }}>명언 음성</button><button className={memberView === 'inspect' ? 'selected' : ''} onClick={() => { setMemberView('inspect'); setError(''); setQuestionNote('') }}>📚 문제 검수</button></div>
      {memberView === 'questions' ? <>
        <section className="admin-q-panel">
          <div className="admin-q-filters">
            <label>학년<select value={questionGrade} onChange={(e) => changeQuestionGrade(e.target.value)}>{[1, 2, 3, 4, 5, 6].map((g) => <option key={g} value={g}>{g}학년</option>)}</select></label>
            <label>학기<select value={questionSemester} onChange={(e) => changeQuestionSemester(e.target.value)}><option value={1}>1학기</option><option value={2}>2학기</option></select></label>
            <label>과목<select value={questionSubject} onChange={(e) => changeQuestionSubject(e.target.value)}>{ADMIN_SUBJECTS_BY_GRADE(questionGrade).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
            <label className="admin-q-unit">단원<select value={questionUnitId} onChange={(e) => changeQuestionUnit(e.target.value)} disabled={questionLoading || !questionUnits.length}><option value="">{questionUnits.length ? '단원을 선택해 주세요' : '문제가 있는 단원이 없습니다'}</option>{questionUnits.map((unit) => <option key={unit.representative_id} value={unit.representative_id}>{unit.unit_number}. {unit.unit_name} · {unit.question_count}문제</option>)}</select></label>
            {questionSets.length > 0 && <label>세트<select value={questionSet} onChange={(e) => changeQuestionSet(e.target.value)}><option value="">전체에서 앞 20문제</option>{questionSets.map((setNo) => <option key={setNo} value={setNo}>{setNo}세트</option>)}</select></label>}
            <button className="light" onClick={() => loadQuestions()} disabled={!questionUnitId || questionLoading}>{questionLoading ? '불러오는 중…' : '새로고침'}</button>
          </div>
          {questionNote && <p className="admin-q-note">{questionNote}</p>}
        </section>
        {questionUnit && !solveMode && (
          <div className="admin-q-summary">
            <div>
              <b>{questionUnit.unit_number}. {questionUnit.unit_name}</b>
              <small>{questionUnit.grade}학년 {questionUnit.semester}학기 {questionUnit.subject} · 출판사 {(questionUnit.publishers || []).join(', ')} · 전체 {questionUnit.question_count}문제{questionSets.length ? ` · 세트 ${questionSets.join(', ')}` : ''}</small>
              {questionUnit.topics?.length > 0 && <small className="admin-q-topics">세부 주제: {questionUnit.topics.join(' / ')}</small>}
            </div>
            <button onClick={startSolve} disabled={!questionRows.length}>{questionRows.length}문제 직접 풀어보기</button>
          </div>
        )}
        {solveMode ? (
          <section className="admin-solve">
            <div className="admin-solve-head">
              <div><b>문제 풀어보기</b><small>{questionUnit?.unit_name} · {Math.min(solvePos + 1, solveList.length)}/{solveList.length}</small></div>
              <div className="admin-solve-head-actions">
                <span className="admin-solve-score">맞힘 {solveResults.filter((item) => item.ok).length}/{solveResults.length}</span>
                <button className="light" onClick={() => { setSolveMode(false); setSolveDone(false) }}>목록으로</button>
              </div>
            </div>
            {solveDone ? (
              <div className="admin-solve-done">
                <h3>{solveResults.filter((item) => item.ok).length} / {solveList.length} 문제를 맞혔습니다</h3>
                <p>틀린 문제는 아래에서 그대로 확인할 수 있습니다.</p>
                <ul>{solveResults.map((item, index) => <li key={index} className={item.ok ? 'ok' : 'no'}><b>{index + 1}. {item.ok ? '정답' : '오답'}</b><span>{richText(item.q.q)}</span></li>)}</ul>
                <button onClick={startSolve}>다시 풀기</button>
              </div>
            ) : (() => {
              const q = solveList[solvePos]
              if (!q) return null
              const visual = visualOf(q)
              return (
                <div className="admin-solve-body">
                  <p className="admin-solve-no">{solvePos + 1}번 · {TYPE[q.t]}</p>
                  <h3>{richText(q.q)}</h3>
                  {visual && (visual.kind === 'image'
                    ? <figure className="admin-q-visual"><img src={visual.url} alt={visual.alt} loading="lazy" /></figure>
                    : <figure className="admin-q-visual" role="img" aria-label={visual.alt} dangerouslySetInnerHTML={{ __html: visual.svg }} />)}
                  {q.t === 'c' && <div className="admin-solve-options">{(q.o || []).map((option, index) => <button key={index} type="button" className={`admin-solve-opt${solveAns && index === q.a ? ' right' : ''}${solveAns && solveAns.value === index && index !== q.a ? ' wrong' : ''}`} disabled={Boolean(solveAns)} onClick={() => submitSolve(index)}>{index + 1}. {option}</button>)}</div>}
                  {q.t === 'ox' && <div className="admin-solve-ox">{[true, false].map((value) => <button key={String(value)} type="button" className={`admin-solve-opt${solveAns && value === q.a ? ' right' : ''}${solveAns && solveAns.value === value && value !== q.a ? ' wrong' : ''}`} disabled={Boolean(solveAns)} onClick={() => submitSolve(value)}>{value ? 'O' : 'X'}</button>)}</div>}
                  {q.t === 's' && <form className="admin-solve-short" onSubmit={(e) => { e.preventDefault(); if (!solveText.trim() || solveAns) return; submitSolve(solveText) }}><input value={solveText} onChange={(e) => setSolveText(e.target.value)} placeholder={answerPlaceholder(chosungOf(Array.isArray(q.a) ? q.a[0] : q.a))} aria-label="정답 입력" disabled={Boolean(solveAns)} /><button disabled={Boolean(solveAns) || !solveText.trim()}>확인</button></form>}
                  {solveAns && (
                    <div className={`admin-solve-feedback ${solveAns.ok ? 'ok' : 'no'}`}>
                      <b>{solveAns.ok ? '정답입니다' : '틀렸습니다'}</b>
                      <p>정답: {q.t === 'c' ? `${'①②③④⑤'[q.a] || ''} ${q.o?.[q.a] || ''}` : q.t === 'ox' ? (q.a ? 'O' : 'X') : (q.a || []).join(' 또는 ')}</p>
                      {q.e && <p className="admin-solve-why">{richText(q.e)}</p>}
                      <button onClick={nextSolve}>{solvePos + 1 >= solveList.length ? '결과 보기' : '다음 문제'}</button>
                    </div>
                  )}
                </div>
              )
            })()}
          </section>
        ) : (
          <div className="admin-q-list">
            {questionRows.map((row, index) => {
              const visual = visualOf(row)
              const acceptable = Array.isArray(row.acceptable_answers) ? row.acceptable_answers.filter(Boolean) : []
              const rightIndex = adminAnswerIndex(row)
              // 검수 화면도 학생 화면과 같은 밑줄 길이로 보여 줍니다.
              const questionText = row.question_type === '주관식'
                ? normalizeBlank(row.question, blankLengthOf(row.answer))
                : row.question
              return (
                <article className="admin-q-card" key={row.id}>
                  <div className="admin-q-head">
                    <span className="admin-q-no">{index + 1}</span>
                    <i className={`admin-q-badge ${adminTypeClass(row.question_type)}`}>{adminTypeLabel(row.question_type)}</i>
                    {row.student_hidden && (
                      <em className="admin-qi-hidden" title="학생 출제에서 제외되어 어드민에서만 보이는 문제" aria-label="학생 출제 제외">🙈 학생 출제 제외</em>
                    )}
                    <span className="admin-q-meta">{row.topic_name || '주제 미지정'} · 난이도 {row.difficulty || '—'}{row.set_no ? ` · ${row.set_no}세트` : ''}</span>
                  </div>
                  <p className="admin-q-text">{richText(questionText)}</p>
                  {visual && (visual.kind === 'image'
                    ? <figure className="admin-q-visual"><img src={visual.url} alt={visual.alt} loading="lazy" /></figure>
                    : <figure className="admin-q-visual" role="img" aria-label={visual.alt} dangerouslySetInnerHTML={{ __html: visual.svg }} />)}
                  {Array.isArray(row.options) && row.options.length > 0 && (
                    <ol className="admin-q-options">{(row.question_type === 'OX' ? ['O', 'X'] : row.options).map((option, k) => {
                      const isRight = row.question_type === 'OX' ? (row.answer === 'O' ? k === 0 : k === 1) : k === rightIndex
                      return <li key={k} className={isRight ? 'right' : ''}>{k + 1}. {richText(option)}{isRight ? ' ✓' : ''}</li>
                    })}</ol>
                  )}
                  <div className="admin-q-answer">
                    <span>정답 <b>{adminAnswerText(row)}</b></span>
                    {acceptable.length > 0 && <span className="admin-q-acceptable">허용 정답: {acceptable.join(', ')}</span>}
                  </div>
                  {row.explanation && <p className="admin-q-why">{row.explanation}</p>}
                </article>
              )
            })}
            {!questionRows.length && <p className="admin-q-empty">{questionLoading ? '불러오는 중…' : '단원을 선택하면 문제가 나옵니다.'}</p>}
          </div>
        )}
        {error && <div className="admin-error wide">{error}</div>}
      </> : memberView === 'reports' ? <>
        <div className="admin-toolbar">
          <div className="admin-filter-tabs">{[['pending', '미처리'], ['quarantined', '문제 숨김'], ['resolved', '해결됨'], ['all', '전체']].map(([value, label]) => <button key={value} className={reportFilter === value ? 'selected' : ''} onClick={() => setReportFilter(value)}>{label}{reportCounts[value] != null ? ` ${reportCounts[value]}` : ''}</button>)}</div>
          <span>{visibleReports.length}건</span>
        </div>
        {error && <div className="admin-error wide">{error}</div>}
        <div className="admin-table-wrap"><table><thead><tr><th>신고일</th><th>상태</th><th>문제</th><th>사유</th><th>관리</th></tr></thead><tbody>{visibleReports.map((item) => <tr key={item.id}><td>{date(item.created_at)}</td><td><i className={`status ${item.status === 'pending' ? 'off' : 'on'}`}>{item.status === 'resolved' ? '해결됨' : item.status === 'quarantined' ? '문제 숨김' : '미처리'}</i></td><td className="admin-report-cell"><b>{[item.grade ? `${item.grade}학년` : '', item.subject, item.unit_name].filter(Boolean).join(' · ') || '문제 정보 없음'}</b><button type="button" className="admin-report-qbtn" onClick={() => { setError(''); setPreviewReport(item) }} aria-haspopup="dialog" title="문제 전체 보기"><span className="admin-report-qno">#{item.question_id ?? '—'}</span><span className="admin-report-qtitle">{reportPreviewText(item)}</span></button></td><td className="admin-report-reason">{item.reason || '오류 신고'}</td><td><button className="small" onClick={() => { setError(''); setSelectedReport(item) }}>내용 보기</button></td></tr>)}{!visibleReports.length && <tr><td colSpan="5" className="empty">{loading ? '불러오는 중…' : questionReports.length ? '조건에 맞는 신고가 없습니다.' : '아직 접수된 신고가 없습니다.'}</td></tr>}</tbody></table></div>
      </> : memberView === 'audio' ? <>
        <section className="admin-q-panel">
          <h2>신규 영어 명언 MP3 미리 생성</h2>
          <p>새로 추가된 명언 100개의 영어 원문을 미국식 영어 음성으로 생성해 Supabase Storage에 저장합니다. 이미 저장된 파일은 다시 만들지 않습니다.</p>
          <div className="admin-q-filters">
            <button onClick={generateQuoteAudio} disabled={quoteAudioBusy}>{quoteAudioBusy ? '음성 생성 중…' : quoteAudioProgress?.remaining === 0 ? '생성 완료 · 다시 확인' : '명언 음성 100개 생성 시작'}</button>
          </div>
          {quoteAudioProgress && <p className="admin-q-note" role="status">생성 {quoteAudioProgress.generated} / {quoteAudioProgress.total}개 · 남은 파일 {quoteAudioProgress.remaining}개</p>}
          {quoteAudioError && <div className="admin-error wide" role="alert">{quoteAudioError}</div>}
          {quoteAudioProgress?.remaining === 0 && !quoteAudioBusy && !quoteAudioError && <div className="admin-reset-success" role="status">100개 음성 파일 생성 및 저장이 완료되었습니다.</div>}
        </section>
      </> : memberView === 'notices' ? <>
        <section className="admin-notice-form">
          <h2>새 공지 작성</h2>
          <p>학습 앱 메뉴의 공지사항에 바로 나갑니다. 상단 고정을 켜면 중요 공지로 목록 맨 위에 고정됩니다.</p>
          <form onSubmit={addNotice}>
            <label>제목<input value={noticeTitle} onChange={(e) => setNoticeTitle(e.target.value)} maxLength={120} minLength={2} placeholder="예: 12월 17일 새벽 서비스 점검 안내" required /></label>
            <label>내용<textarea value={noticeContent} onChange={(e) => setNoticeContent(e.target.value.slice(0, 8000))} rows={5} maxLength={8000} minLength={2} placeholder="공지 내용을 입력해 주세요." required /></label>
            <div className="admin-notice-form-foot">
              <label className="admin-notice-pin"><input type="checkbox" checked={noticePinned} onChange={(e) => setNoticePinned(e.target.checked)} /><span>상단 고정(중요)</span></label>
              <button disabled={noticeSaving}>{noticeSaving ? '등록 중…' : '공지 등록'}</button>
            </div>
          </form>
          {noticeMessage && <div className="admin-reset-success" role="status">{noticeMessage}</div>}
        </section>
        {error && <div className="admin-error wide">{error}</div>}
        <div className="admin-table-wrap"><table><thead><tr><th>등록일</th><th>상태</th><th>제목</th><th>고정</th><th>관리</th></tr></thead><tbody>{notices.map((item) => <tr key={item.id}><td>{date(item.created_at)}</td><td><i className={`status ${item.is_published ? 'on' : 'off'}`}>{item.is_published ? '노출 중' : '숨김'}</i></td><td className="admin-notice-cell"><b>{item.title}</b><small>{String(item.content || '').slice(0, 80)}{String(item.content || '').length > 80 ? '…' : ''}</small></td><td>{item.is_pinned ? <i className="status on">중요</i> : <span className="admin-notice-none">—</span>}</td><td><button className="small" onClick={() => toggleNoticePublished(item)} disabled={loading}>{item.is_published ? '숨김 처리' : '다시 노출'}</button> <button className="small danger" onClick={() => removeNotice(item)}>삭제</button></td></tr>)}{!notices.length && <tr><td colSpan="5" className="empty">{loading ? '불러오는 중…' : '등록된 공지가 없습니다. 위에서 첫 공지를 작성해 보세요.'}</td></tr>}</tbody></table></div>
      </> : memberView === 'inquiries' ? <>
        <div className="admin-toolbar"><div className="admin-filter-tabs">{[['all', '전체'], ['pending', '답변 대기'], ['answered', '답변 완료']].map(([value, label]) => <button key={value} className={inquiryFilter === value ? 'selected' : ''} onClick={() => setInquiryFilter(value)}>{label}</button>)}</div><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="이름·이메일·제목 검색"/><span>{visibleInquiries.length}건</span></div>
        {error && <div className="admin-error wide">{error}</div>}
        <div className="admin-table-wrap"><table><thead><tr><th>접수일</th><th>상태</th><th>이름</th><th>이메일</th><th>제목</th><th>관리</th></tr></thead><tbody>{visibleInquiries.map((item) => <tr key={item.id}><td>{date(item.created_at)}</td><td><i className={`status ${item.status === 'answered' ? 'on' : 'off'}`}>{item.status === 'answered' ? '답변 완료' : '답변 대기'}</i></td><td><b>{item.name}</b></td><td>{item.email}</td><td className="admin-inquiry-title">{item.title}</td><td><button className="small" onClick={() => openInquiry(item)}>내용 보기</button></td></tr>)}{!visibleInquiries.length && <tr><td colSpan="6" className="empty">{loading ? '불러오는 중…' : inquiries.length ? '조건에 맞는 문의가 없습니다.' : '접수된 문의가 없습니다.'}</td></tr>}</tbody></table></div>
      </> : memberView === 'access' ? <>
        <section className="admin-access-panel">
          <div className="admin-access-live">
            <span className={`admin-access-live-badge${access?.active_count ? ' on' : ''}`}><span className="admin-access-dot" aria-hidden="true" />현재 접속 중 <b>{access?.active_count ?? '—'}명</b></span>
            <div className="admin-access-live-text"><b>최근 {access?.active_window_minutes ?? 5}분 안에 학습 앱을 사용한 회원</b><small>{access ? `${kstDateTime(access.server_time)} 기준 · 30초마다 자동 갱신` : '불러오는 중…'}</small></div>
            <button className="light" onClick={() => loadAccess()} disabled={accessLoading}>{accessLoading ? '확인 중…' : '새로고침'}</button>
          </div>
          <div className="admin-access-chips">
            {(access?.active || []).length ? access.active.map((m) => <span className="admin-access-chip" key={m.user_id}><b>{m.name || m.login_id || m.email || '이름 미등록'}</b><i>{m.grade ? `${m.grade}학년` : '학년 미설정'} · {minutesAgo(m.minutes_ago)}</i></span>) : <p className="admin-access-empty">{accessLoading ? '불러오는 중…' : '지금 접속 중인 회원이 없습니다.'}</p>}
          </div>
        </section>
        <div className="admin-stats">
          <article><span>{monthLabel(accessMonth)} 접속 회원</span><strong>{(access?.summary?.access_members ?? 0).toLocaleString()}명</strong></article>
          <article><span>오늘 접속 회원</span><strong>{(access?.summary?.today_members ?? 0).toLocaleString()}명</strong></article>
          <article><span>이번 달 접속 일수 합계</span><strong>{(access?.summary?.total_days ?? 0).toLocaleString()}일</strong></article>
          <article><span>이번 달 방문 합계</span><strong>{(access?.summary?.total_visits ?? 0).toLocaleString()}회</strong></article>
        </div>
        <div className="admin-toolbar"><select value={accessMonth} onChange={(e) => { setAccessMonth(e.target.value); loadAccess({ month: e.target.value }) }} aria-label="접속 기록을 볼 달">{monthChoices().map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select><input value={accessSearch} onChange={(e) => setAccessSearch(e.target.value)} placeholder="이름·아이디·이메일 검색" /><span>{visibleAccessMembers.length}명</span></div>
        {error && <div className="admin-error wide">{error}</div>}
        <div className="admin-table-wrap"><table><thead><tr><th>회원</th><th>학년</th><th>접속 일수</th><th>방문</th><th>최근 접속</th><th>접속 날짜</th><th>관리</th></tr></thead><tbody>{visibleAccessMembers.map((m) => <tr key={m.user_id}><td className="admin-member-cell"><b>{m.name || '이름 미등록'}{m.is_test && <em className="test-tag">테스트</em>}</b><small>{m.login_id ? `아이디: ${m.login_id}` : (m.email || m.user_id)}</small></td><td>{m.grade ? `${m.grade}학년` : '—'}</td><td><b className="admin-access-days">{m.days}일</b></td><td>{m.visits}회</td><td>{kstDateTime(m.last_seen_at)}</td><td className="admin-access-days-cell">{m.dates.slice(0, 12).map((day) => <i key={day.date}>{dayLabel(day.date)}</i>)}{m.dates.length > 12 && <i className="more">+{m.dates.length - 12}</i>}</td><td><button className="small" onClick={() => setSelectedAccess(m)}>날짜별 보기</button></td></tr>)}{!visibleAccessMembers.length && <tr><td colSpan="7" className="empty">{accessLoading ? '불러오는 중…' : access?.members?.length ? '조건에 맞는 회원이 없습니다.' : `${monthLabel(accessMonth)}에는 아직 접속 기록이 없습니다.`}</td></tr>}</tbody></table></div>
        <p className="admin-footnote">접속 일수는 앱을 켜 둔 날 수, 방문은 30분 이상 끊겼다가 다시 들어온 횟수입니다. 날짜별 보기에서 그날 처음·마지막 접속 시각을 확인할 수 있습니다.</p>
      </> : memberView === 'active' ? <>
        <div className="admin-toolbar" ref={memberListRef}><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="이메일 또는 이름 검색"/><select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">전체 회원</option><option value="active">구독 이용 중</option><option value="expired">기간 만료</option><option value="none">미구독</option></select><span>{filtered.length}명</span></div>
        {error && <div className="admin-error wide">{error}</div>}
        <div className="admin-table-wrap"><table><thead><tr><th>회원</th><th>자녀별 학년</th><th>가입일</th><th>구독 상품</th><th>이용 기간</th><th>결제 상태</th><th>관리</th></tr></thead><tbody>{pagedMembers.map((m) => { const s = m.subscription; const active = s?.status === 'active' && new Date(s.ends_at) >= new Date(); return <tr key={m.id}><td className="admin-member-cell"><b>{m.profile?.display_name || '보호자 이름 미등록'}</b>{m.is_test && <em className="test-tag">테스트</em>}{(m.guardian?.is_family || (m.students || []).length > 1) && <em className="family-tag">패밀리</em>}<small>{m.email || m.phone || m.id}</small><small className="admin-login-id">아이디: {m.login_id || '미등록'}</small></td><td>{(m.students || []).length > 1 ? `자녀 ${m.students.length}명` : (m.students || []).length === 1 ? `${m.students[0].grade || "미설정"}학년` : (m.profile?.grade ? `${m.profile.grade}학년` : '미설정')}</td><td>{date(m.created_at)}</td><td>{s ? (s.is_trial ? '2주 체험' : `${s.plan_months}개월`) : '미구독'}</td><td>{s ? `${date(s.starts_at)} ~ ${date(s.ends_at)}` : '—'}</td><td><i className={`status ${active ? 'on' : s ? 'off' : 'none'}`}>{active ? '이용 중' : s ? '만료/중지' : '미구독'}</i><small>{s?.payment_status === 'paid' ? '결제 완료' : s?.payment_status === 'pending' ? '결제 대기' : s?.payment_status === 'refunded' ? '환불' : s ? '수동 등록' : ''}</small></td><td><button className="small" onClick={() => openEdit(m)}>회원정보</button> <button className="small" onClick={() => openSubscription(m)}>구독 관리</button> <button className="small" onClick={() => toggleTestAccount(m)}>{m.is_test ? '테스트 해제' : '테스트 지정'}</button> {m.is_test && <button className="small danger" onClick={() => deleteTestAccount(m)} disabled={loading}>테스트 삭제</button>}</td></tr> })}{!pagedMembers.length && <tr><td colSpan="7" className="empty">{loading ? '불러오는 중…' : '표시할 회원이 없습니다.'}</td></tr>}</tbody></table></div>
        {memberPageCount > 1 && (
          <nav className="admin-pager" aria-label="회원 목록 페이지 이동">
            <div className="admin-pager-buttons">
              <button type="button" onClick={() => goMemberPage(memberPageSafe - 1)} disabled={memberPageSafe <= 1}>이전</button>
              {memberPageWindow(memberPageSafe, memberPageCount).map((pageNo, index, list) => (
                <Fragment key={pageNo}>
                  {index > 0 && pageNo - list[index - 1] > 1 && <span className="admin-pager-ellipsis">…</span>}
                  <button type="button" className={pageNo === memberPageSafe ? 'on' : ''} aria-current={pageNo === memberPageSafe ? 'page' : undefined} onClick={() => goMemberPage(pageNo)}>{pageNo}</button>
                </Fragment>
              ))}
              <button type="button" onClick={() => goMemberPage(memberPageSafe + 1)} disabled={memberPageSafe >= memberPageCount}>다음</button>
            </div>
            <p className="admin-pager-range">총 <b>{filtered.length.toLocaleString()}명</b> 중 {memberRangeStart}–{memberRangeEnd} 표시</p>
          </nav>
        )}
      </> : memberView === 'inspect' ? <AdminQuestionInspect workerRequest={workerRequest} onReported={loadQuestionReports} /> : <>
        <div className="admin-toolbar"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="삭제된 이메일 또는 이름 검색"/><span>{deletedMembers.filter((m) => `${m.email || ''} ${m.display_name || ''}`.toLowerCase().includes(search.toLowerCase())).length}명</span></div>
        {error && <div className="admin-error wide">{error}</div>}
        <div className="admin-table-wrap"><table><thead><tr><th>회원</th><th>학년</th><th>원래 가입일</th><th>삭제일</th><th>삭제 사유</th><th>계정 유형</th></tr></thead><tbody>{deletedMembers.filter((m) => `${m.email || ''} ${m.display_name || ''}`.toLowerCase().includes(search.toLowerCase())).map((m) => <tr key={m.id}><td><b>{m.display_name || '이름 미등록'}</b><small>{m.email || m.phone || m.user_id}</small></td><td>{m.grade ? `${m.grade}학년` : '—'}</td><td>{date(m.original_created_at)}</td><td>{date(m.deleted_at)}</td><td>{m.deletion_reason || '관리자 삭제'}</td><td>{m.is_test ? '테스트 계정' : '일반 계정'}</td></tr>)}{!deletedMembers.length && <tr><td colSpan="6" className="empty">{loading ? '불러오는 중…' : '삭제된 계정이 없습니다.'}</td></tr>}</tbody></table></div>
      </>}

      <p className="admin-footnote">테스트 지정은 관리자만 할 수 있으며, 지정된 계정만 무료 체험 중복 제한을 예외 적용합니다. 일반 회원의 이메일·휴대폰 중복 제한은 유지됩니다. 실제 카드 결제 및 자동 갱신은 결제 PG 연동 후 활성화해야 합니다.</p>
    </section>
    {selectedInquiry && <div className="admin-modal-bg" onClick={() => !inquirySaving && setSelectedInquiry(null)}><form className="admin-modal admin-inquiry-modal" onSubmit={saveInquiry} onClick={(e) => e.stopPropagation()}><button type="button" className="modal-x" onClick={() => !inquirySaving && setSelectedInquiry(null)}>×</button><h2>{selectedInquiry.title}</h2><p>{selectedInquiry.name} · {selectedInquiry.email} · {date(selectedInquiry.created_at)}</p><div className="admin-inquiry-content">{selectedInquiry.content}</div>{selectedInquiry.answered_at && <p className="admin-inquiry-answered">답변 완료일 {date(selectedInquiry.answered_at)}</p>}<label>상태<select value={inquiryStatus} onChange={(e) => setInquiryStatus(e.target.value)}><option value="pending">답변 대기</option><option value="answered">답변 완료</option></select></label><label>관리자 메모 / 답변 내용<textarea value={inquiryNote} onChange={(e) => setInquiryNote(e.target.value.slice(0, 2000))} placeholder="답변 내용이나 처리 메모를 남겨 주세요." maxLength={2000} rows={6} /></label>{error && <div className="admin-error" role="alert">{error}</div>}<button disabled={inquirySaving}>{inquirySaving ? '저장 중…' : '저장'}</button></form></div>}
    {previewReport && <AdminReportQuestionModal report={previewReport} onClose={closePreviewReport} />}
    {selectedReport && <div className="admin-modal-bg" onClick={() => !reportSaving && setSelectedReport(null)}><div className="admin-modal admin-report-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true"><button type="button" className="modal-x" onClick={() => !reportSaving && setSelectedReport(null)}>×</button><h2>문제 신고 #{selectedReport.question_id ?? '—'}</h2><p>{[selectedReport.grade ? `${selectedReport.grade}학년` : '', selectedReport.semester ? `${selectedReport.semester}학기` : '', selectedReport.subject, selectedReport.unit_name].filter(Boolean).join(' · ') || '문제 정보 없음'} · {date(selectedReport.created_at)}</p><p className="admin-report-meta">신고 사유 <b className="admin-report-reason-text">{selectedReport.reason || '오류 신고'}</b><i className={`status ${selectedReport.status === 'pending' ? 'off' : 'on'}`}>{selectedReport.status === 'resolved' ? '해결됨' : selectedReport.status === 'quarantined' ? '문제 숨김' : '미처리'}</i></p><div className="admin-report-question"><b>문제 원문</b><p>{richText(selectedReport.question_text || '문제 원문을 저장하지 못했습니다.')}</p>{Array.isArray(selectedReport.question_options) && selectedReport.question_options.length > 0 && <ol>{selectedReport.question_options.map((option, index) => <li key={index}>{richText(option)}</li>)}</ol>}<small>정답: {selectedReport.question_answer || '—'}</small></div>{error && <div className="admin-error" role="alert">{error}</div>}<div className="admin-report-actions"><button type="button" className="danger" disabled={reportSaving || !selectedReport.question_id || selectedReport.status === 'quarantined'} onClick={() => updateReport(selectedReport, { status: 'quarantined' })}>문제 숨기기(격리)</button><button type="button" disabled={reportSaving || !selectedReport.question_id} onClick={() => updateReport(selectedReport, { status: 'resolved' })}>해결됨</button>{selectedReport.status === 'quarantined' && <button type="button" className="light" disabled={reportSaving} onClick={() => updateReport(selectedReport, { action: 'restore' })}>숨김 되돌리기</button>}</div><p className="admin-report-hint">문제 숨기기를 누르면 이 문제가 앱 출제에서 바로 빠지고 신고는 '문제 숨김'으로 바뀝니다. 삭제하지 않고 숨기기만 하며 '숨김 되돌리기'로 언제든 복구할 수 있습니다.</p></div></div>}
    {selectedAccess && <div className="admin-modal-bg" onClick={() => setSelectedAccess(null)}><div className="admin-modal admin-access-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true"><button type="button" className="modal-x" onClick={() => setSelectedAccess(null)}>×</button><h2>{selectedAccess.name || selectedAccess.email || '회원'} 접속 기록</h2><p>{monthLabel(accessMonth)} · 접속 {selectedAccess.days}일 · 방문 {selectedAccess.visits}회 · 마지막 접속 {kstDateTime(selectedAccess.last_seen_at)}</p><ul className="admin-access-detail">{selectedAccess.dates.map((day) => <li key={day.date}><b>{monthLabel(day.date.slice(0, 7))} {Number(day.date.slice(8, 10))}일</b><span>처음 {kstClock(day.first_seen_at)} · 마지막 {kstClock(day.last_seen_at)} · 방문 {day.visits}회</span></li>)}</ul></div></div>}
    {passwordModalOpen && <div className="admin-modal-bg" onClick={() => !passwordSaving && setPasswordModalOpen(false)}><form className="admin-modal" onSubmit={changeAdminPassword} onClick={(e) => e.stopPropagation()}><button type="button" className="modal-x" onClick={() => !passwordSaving && setPasswordModalOpen(false)}>×</button><h2>관리자 비밀번호 변경</h2><p>{session.user?.email}</p><label>새 비밀번호<input type="password" value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setPasswordError(''); setPasswordMessage('') }} minLength={8} autoComplete="new-password" placeholder="8자 이상 입력" required /></label><label>새 비밀번호 확인<input type="password" value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setPasswordError(''); setPasswordMessage('') }} minLength={8} autoComplete="new-password" placeholder="새 비밀번호 다시 입력" required /></label>{passwordError && <div className="admin-error" role="alert">{passwordError}</div>}{passwordMessage && <div className="admin-reset-success" role="status">{passwordMessage}</div>}<button disabled={passwordSaving || !newPassword || !confirmPassword}>{passwordSaving ? '변경 중…' : '비밀번호 변경'}</button></form></div>}
    {editing && <div className="admin-modal-bg" onClick={() => setEditing(null)}><form className="admin-modal" onSubmit={saveProfile} onClick={(e) => e.stopPropagation()}><button type="button" className="modal-x" onClick={() => setEditing(null)}>×</button><h2>회원 정보 / 학습 허용 학년</h2><p>{editing.email}</p>{(editing.students || []).length > 0 ? <div className="admin-student-list"><strong>등록된 자녀 정보 ({editing.students.length}명)</strong>{editing.students.map((student) => <div key={student.id}><strong>{student.display_name || '이름 미등록'}</strong><span>{student.grade ? `${student.grade}학년` : '학년 미설정'} · {student.school_name || '학교 미등록'}</span></div>)}</div> : <><label>학생 이름<input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="학생 이름" /></label><label>허용 학년<select value={editGrade} onChange={(e) => setEditGrade(e.target.value)}><option value="">학년 미지정</option>{[1,2,3,4,5,6].map((g) => <option key={g} value={g}>{g}학년만 학습 허용</option>)}</select></label><button disabled={loading}>{loading ? '저장 중…' : '회원 정보 저장'}</button></>}</form></div>}
    {selected && <div className="admin-modal-bg" onClick={() => setSelected(null)}><form className="admin-modal" onSubmit={saveSubscription} onClick={(e) => e.stopPropagation()}><button type="button" className="modal-x" onClick={() => setSelected(null)}>×</button><h2>구독 등록 / 연장</h2><p>{selected.profile?.display_name || selected.email}</p><label>구독 기간<select value={plan} onChange={(e) => setPlan(e.target.value)}><option value="trial">2주 무료 체험</option><option value="3">3개월</option><option value="6">6개월</option><option value="12">12개월</option></select></label><label>시작일<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required /></label><label>결제 상태<select value={payStatus} onChange={(e) => setPayStatus(e.target.value)}><option value="manual">수동 등록</option><option value="paid">결제 완료</option><option value="pending">결제 대기</option><option value="refunded">환불</option></select></label><label>결제 금액(원)<input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="예: 39000" /></label><label>관리 메모<textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="운영자 메모" /></label><button disabled={loading}>{loading ? '저장 중…' : '구독 저장'}</button></form></div>}
  </main>
}
