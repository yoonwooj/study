import { useCallback, useEffect, useState } from 'react'
import { checkStudentSession, refreshSessionIfNeeded, releaseStudentSession, refreshGuardianProfiles, isKakaoCallbackUrl } from './lib/auth.js'
import { CORE_N, shuffle, prep, isRight } from './lib/quiz.js'
import { KEYS, load, save, loadUser, saveUser, migrateLegacyUserData } from './lib/storage.js'
import { startStudentDailyQuiz, submitStudentDailyAnswer, discardStudentDailyQuizSession, fetchStudentWrongNotes, saveStudentWrongNotes, deleteStudentWrongNote, withdrawAccount, fetchNotices, submitQuestionReport, pingMemberAccess, fetchStudentVacationOverview, saveStudentVacationPeriod, resetStudentLearningRange } from './lib/supabase.js'
import { canResetTestRange } from './lib/testAccount.js'
import { ymd, streakFrom } from './lib/date.js'
import { editionsOf } from './curriculum.js'
import { SUBJECT_THEME } from './lib/theme.js'
import { defaultSubject } from './lib/subjects.js'
import AppBar from './components/AppBar.jsx'
import SideMenu from './components/SideMenu.jsx'
import WithdrawModal from './components/WithdrawModal.jsx'
import TabBar from './components/TabBar.jsx'
import NotesPage from './components/NotesPage.jsx'
import RecordsPage from './components/RecordsPage.jsx'
import WeekPage from './components/WeekPage.jsx'
import HanjaPage from './components/HanjaPage.jsx'
import DailyWisdomPage from './components/DailyWisdomPage.jsx'
import DailyPage from './components/DailyPage.jsx'
import LoginPage from './components/LoginPage.jsx'
import SignupPage from './components/SignupPage.jsx'
import TrialPage from './components/TrialPage.jsx'
import PaymentPage from './components/PaymentPage.jsx'
import QuizScreen from './components/QuizScreen.jsx'
import ResultScreen from './components/ResultScreen.jsx'
import NoticeModal from './components/NoticeModal.jsx'
import AdminPage from './components/AdminPage.jsx'
import PasswordRecoveryPage from './components/PasswordRecoveryPage.jsx'
import FindIdPage from './components/FindIdPage.jsx'
import PasswordResetRequestPage from './components/PasswordResetRequestPage.jsx'
import StudentPicker from './components/StudentPicker.jsx'
import OAuthCallbackPage from './components/OAuthCallbackPage.jsx'
import SignupCompletePage from './components/SignupCompletePage.jsx'
import LegalPage from './components/LegalPage.jsx'
import InquiryPage from './components/InquiryPage.jsx'
import NoticesPage from './components/NoticesPage.jsx'
import ReportPage from './components/ReportPage.jsx'
import VacationCalendar from './components/VacationCalendar.jsx'
import LandGrabPage from './components/LandGrabPage.jsx'

const SHOW_NOTICE = false // 안내 팝업 임시 비활성화 (다시 켜려면 true)
const HOMEPAGE_URL = 'https://study-homepage.yoonwooj.workers.dev/'
const today = () => new Date().toDateString()

// 공지사항을 읽었는지 계정별로 기기에 기록합니다(`step20:read_notices:${userId}`).
const noticeReadKey = (userId) => `step20:read_notices:${userId}`
function readStoredNoticeIds(userId) {
  if (!userId) return []
  try {
    const parsed = JSON.parse(window.localStorage.getItem(noticeReadKey(userId)) || '[]')
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : []
  } catch { return [] }
}

// 탈퇴한 계정의 흔적이 이 기기에 남지 않도록 계정에 묶인 브라우저 저장소 값을 지웁니다.
const clearAccountLocalData = (session) => {
  const userId = session?.user?.id || ''
  try {
    const stale = []
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i)
      if (!key) continue
      if (key === KEYS.auth || (userId && key.includes(userId))) stale.push(key)
    }
    stale.forEach((key) => window.localStorage.removeItem(key))
    window.localStorage.removeItem('kidsquiz:english-quote-favorites')
    window.localStorage.removeItem('study.remembered-login')
  } catch { /* 저장소 사용이 제한된 환경은 무시 */ }
  try { window.sessionStorage.removeItem('study.kakao-oauth-flow') } catch { /* 무시 */ }
}

const SUBJECT_CODE_BY_NAME = {
  국어: 'kor',
  통합: 'int',
  수학: 'math',
  사회: 'soc',
  과학: 'sci',
  도덕: 'eth',
  영어: 'eng',
}

export default function App() {
  const storedAuth = load(KEYS.auth, null)
  const initialAuth = storedAuth?.access_token ? storedAuth : null
  if (initialAuth?.user?.id) migrateLegacyUserData(initialAuth.user.id)
  const initialSettings = initialAuth?.settings || null
  const initialStudent = initialAuth?.activeStudent || null

  const [tab, setTab] = useState('learn') // learn | note | rec | week | hanja | sci | daily
  const [menuOpen, setMenuOpen] = useState(false)
  const [rangePickerRequest, setRangePickerRequest] = useState(0)
  const [rangeResetting, setRangeResetting] = useState(false)
  const [auth, setAuth] = useState(initialAuth) // Supabase Auth 사용자 세션
  const [activeStudent, setActiveStudent] = useState(initialStudent)
  const activeStorageId = auth?.user?.id && activeStudent?.id ? `${auth.user.id}:${activeStudent.id}` : auth?.user?.id
  const [loginNotice, setLoginNotice] = useState(storedAuth && !storedAuth.access_token ? '로그인 방식이 변경되었습니다. Supabase 계정의 이메일과 비밀번호로 다시 로그인해 주세요.' : '')
  const [, setFocusUnit] = useState(-1)
  const [subj, setSubj] = useState('kor')
  const [catSubject, setCatSubject] = useState(initialSettings?.subject || '') // 테마색용
  const [dailySubject, setDailySubject] = useState(() => defaultSubject(initialSettings?.grade ? Number(initialSettings.grade) : 1))
  const onCatSel = useCallback((s) => setCatSubject(s.subject), [])
  const [grade, setGrade] = useState(initialSettings?.grade ? Number(initialSettings.grade) : 1)
  const [edition, setEdition] = useState('')
  const [sem, setSem] = useState(initialSettings?.semester ? Number(initialSettings.semester) : 1)
  const [, setPicked] = useState([])
  const [run, setRun] = useState(null)
  const [text, setText] = useState('')
  const [records, setRecords] = useState(() => loadUser(KEYS.records, initialAuth?.user?.id && initialStudent?.id ? `${initialAuth.user.id}:${initialStudent.id}` : initialAuth?.user?.id, []))
  const [notes, setNotes] = useState(() => loadUser(KEYS.notes, initialAuth?.user?.id && initialStudent?.id ? `${initialAuth.user.id}:${initialStudent.id}` : initialAuth?.user?.id, []))
  const [daily, setDaily] = useState(() => loadUser(KEYS.daily, initialAuth?.user?.id && initialStudent?.id ? `${initialAuth.user.id}:${initialStudent.id}` : initialAuth?.user?.id, {}))
  const [quizLoading, setQuizLoading] = useState(false)
  const [quizError, setQuizError] = useState('')
  // 단원평가·방학 총복습을 마친 뒤 오늘의 학습 화면이 다음 상태를 다시 불러오게 하는 신호입니다.
  const [planVersion, setPlanVersion] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [dailyGrade, setDailyGrade] = useState(initialSettings?.grade ? Number(initialSettings.grade) : 1)
  const [dailySem, setDailySem] = useState(initialSettings?.semester ? Number(initialSettings.semester) : null)
  const [dailyUnitName, setDailyUnitName] = useState(initialSettings?.unitName || '')
  const [notice, setNotice] = useState(() => SHOW_NOTICE && load(KEYS.notice, '') !== today())
  const [renewalDismissed, setRenewalDismissed] = useState(false)
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false)
  const [withdrawError, setWithdrawError] = useState('')
  // 공지사항: 로그인한 계정 기준으로 읽은 공지 id를 기기에 저장해 새 공지 배지를 계산합니다.
  const [notices, setNotices] = useState([])
  const [noticesLoading, setNoticesLoading] = useState(false)
  const [noticesError, setNoticesError] = useState('')
  const [readNoticeIds, setReadNoticeIds] = useState(() => readStoredNoticeIds(initialAuth?.user?.id))
  // 방학: 한 학기가 끝난 과목이 있는지(메뉴 「방학」 노출)와 방학 기간을 정했는지(빨간 N 배지)를 서버에서 받아 옵니다.
  const [vacationInfo, setVacationInfo] = useState(null)
  const [vacationOpen, setVacationOpen] = useState(false)
  const [vacationSemester, setVacationSemester] = useState(1)
  const [vacationSaving, setVacationSaving] = useState(false)
  const [vacationError, setVacationError] = useState('')
  // 방학이 끝나 다음 학기로 넘어갔을 때 잠깐 보여 주는 안내입니다.
  const [promotionNotice, setPromotionNotice] = useState('')

  // 로그인하면 공개 공지 목록을 받아 오고, 계정이 바뀌면 그 계정이 읽은 공지 목록을 다시 불러옵니다.
  useEffect(() => {
    const userId = auth?.user?.id
    setReadNoticeIds(readStoredNoticeIds(userId))
    if (!userId) { setNotices([]); setNoticesError(''); setNoticesLoading(false); return undefined }
    let alive = true
    setNoticesLoading(true)
    fetchNotices()
      .then((list) => { if (alive) setNotices(list) })
      .catch((error) => { if (alive) setNoticesError(error.message || '공지사항을 불러오지 못했습니다.') })
      .finally(() => { if (alive) setNoticesLoading(false) })
    return () => { alive = false }
  }, [auth?.user?.id])

  // 읽지 않은 공지 수(메뉴 버튼·사이드 메뉴 빨간 배지).
  const unreadNoticeCount = auth?.user?.id
    ? notices.filter((item) => !readNoticeIds.includes(item.id)).length
    : 0

  // 읽은 공지 id를 계정 저장소에 합쳐 저장합니다.
  function markNoticesRead(ids) {
    const userId = auth?.user?.id
    if (!userId || !Array.isArray(ids) || ids.length === 0) return
    setReadNoticeIds((prev) => {
      const next = Array.from(new Set([...prev, ...ids]))
      try { window.localStorage.setItem(noticeReadKey(userId), JSON.stringify(next)) } catch { /* 저장소 사용이 제한된 환경은 무시 */ }
      return next
    })
  }

  // 방학 현황: 한 학기가 끝난 과목이 있으면 메뉴에 「방학」을 보여 주고,
  // 아직 방학 기간을 정하지 않았으면 빨간 N 배지를 답니다.
  const vacationGrade = auth?.settings?.grade != null ? Number(auth.settings.grade) : dailyGrade
  const loadVacationInfo = useCallback(async () => {
    const token = auth?.access_token
    const studentId = activeStudent?.id
    if (!token || !studentId) { setVacationInfo(null); return null }
    try {
      const info = await fetchStudentVacationOverview(token, { grade: vacationGrade, studentId })
      setVacationInfo(info)
      return info
    } catch (error) {
      // 방학 정보를 못 받아도 학습 화면은 그대로 쓸 수 있어야 합니다.
      setVacationInfo(null)
      return null
    }
  }, [auth?.access_token, activeStudent?.id, vacationGrade])

  useEffect(() => {
    let alive = true
    if (!auth?.access_token || !activeStudent?.id) { setVacationInfo(null); return undefined }
    fetchStudentVacationOverview(auth.access_token, { grade: vacationGrade, studentId: activeStudent.id })
      .then((info) => { if (alive) setVacationInfo(info) })
      .catch(() => { if (alive) setVacationInfo(null) })
    return () => { alive = false }
  }, [auth?.access_token, activeStudent?.id, vacationGrade, planVersion])

  // 학기 전환 안내는 잠깐만 보여 주고 사라집니다.
  useEffect(() => {
    if (!promotionNotice) return undefined
    const timer = window.setTimeout(() => setPromotionNotice(''), 9000)
    return () => window.clearTimeout(timer)
  }, [promotionNotice])

  // 공지사항 화면에 들어가면 지금 보이는 공지를 모두 읽음으로 기록해 배지를 바로 지웁니다.
  useEffect(() => {
    if (tab !== 'notices' || !auth?.user?.id || notices.length === 0) return
    markNoticesRead(notices.map((item) => item.id))
  }, [tab, notices, auth?.user?.id])

  useEffect(() => {
    const s = auth?.settings
    if (s?.grade) {
      const g = Number(s.grade)
      setGrade(g)
      setDailyGrade(g)
    }
    if (s?.semester) {
      const sm = Number(s.semester)
      setSem(sm)
      setDailySem(sm)
    }
    setDailyUnitName(s?.unitName || '')
  }, [auth])

  const streak = streakFrom(new Set(Object.keys(daily).map((k) => k.split('|')[0])))
  const editions = subj === 'eng' ? editionsOf(grade) : []
  const ed = subj === 'eng' ? (editions.find((e) => e.id === edition) || editions[0] || {}).id : undefined
  const coreBest = (g, s) =>
    records
      .filter((r) => r.subj === subj && r.g === g && r.s === s && r.kind === 'core' && r.ed === ed)
      .reduce((m, r) => Math.max(m, r.score), -1)
  const reset = () => {
    setPicked([])
    setRun(null)
    setText('')
    setFocusUnit(-1)
  }
  const pickSubj = (sj) => {
    setSubj(sj)
    if (sj === 'eng') {
      setSem(1)
      setGrade((g) => (g < 3 ? 3 : g))
    }
    reset()
  }
  const handleDailySubject = (subjName) => {
    setDailySubject(subjName)
    setCatSubject(subjName)
    setSubj(SUBJECT_CODE_BY_NAME[subjName] || 'kor')
  }
  const handleSubjThemeChange = (code) => {
    setSubj(code)
    setCatSubject(code)
  }
  // student-session 함수가 member_profiles.display_name으로 자녀 이름을 반환합니다.
  // 구버전 데이터와 회원가입 직후 메타데이터도 함께 지원하고, 이메일은 이름이 없을 때만 표시합니다.
  const name = auth
    ? (activeStudent?.display_name || auth.profile?.display_name || auth.profile?.student_name || auth.user?.user_metadata?.student_name || (typeof auth.user === 'string' ? auth.user : auth.user?.email) || '')
    : ''
  const handleLogin = async ({ user, settings, session, needsProfile = false, intent = null }) => {
    try { window.localStorage.removeItem('study.signup-draft') } catch { /* 저장소 사용이 제한된 환경은 무시 */ }
    const verifiedSession = session
    const assignedGrade = Number(verifiedSession?.profile?.grade || verifiedSession?.user?.user_metadata?.grade) || null
    const nextSettings = settings
      ? {
          ...settings,
          grade: Number(settings.grade) || assignedGrade || 1,
          semester: settings.semester != null ? Number(settings.semester) : null,
          unitName: settings.unitName || '',
        }
      : assignedGrade
        ? { grade: assignedGrade, semester: null, unitName: '', subject: defaultSubject(assignedGrade) }
        : null
    const isFamilyAccount =
      verifiedSession?.profile?.is_family === true ||
      verifiedSession?.user?.user_metadata?.is_family === true
    const defaultStudent = !isFamilyAccount && Array.isArray(verifiedSession?.students) && verifiedSession.students.length
      ? (verifiedSession.students.find((student) => student.is_primary) || verifiedSession.students[0])
      : null
    const selectedGrade = Number(defaultStudent?.grade) || nextSettings?.grade || 1
    const selectedSettings = defaultStudent
      ? { grade: selectedGrade, semester: null, unitName: '', subject: defaultSubject(selectedGrade) }
      : nextSettings
    const a = { user, settings: selectedSettings, ...verifiedSession, activeStudent: defaultStudent, ...(needsProfile ? { needsProfile: true } : {}), ...(intent ? { intent } : {}) }
    migrateLegacyUserData(session.user.id)
    setActiveStudent(defaultStudent)
    try { window.localStorage.removeItem(`study:last-activity:${session.user.id}`) } catch { /* 저장소 사용이 제한된 환경은 무시 */ }
    const storageId = defaultStudent ? `${session.user.id}:${defaultStudent.id}` : session.user.id
    setRecords(loadUser(KEYS.records, storageId, []))
    setNotes(loadUser(KEYS.notes, storageId, []))
    setDaily(loadUser(KEYS.daily, storageId, {}))
    setAuth(a)
    setLoginNotice('')
    save(KEYS.auth, a)
    const nextGrade = selectedSettings?.grade || 1
    const nextSubject = selectedSettings?.subject || defaultSubject(nextGrade)
    setGrade(nextGrade)
    setSem(nextSettings?.semester || 1)
    setDailyGrade(nextGrade)
    setDailySem(selectedSettings ? selectedSettings.semester : null)
    setDailyUnitName(selectedSettings?.unitName || '')
    setDailySubject(nextSubject)
    setCatSubject(nextSubject)
    setSubj(SUBJECT_CODE_BY_NAME[nextSubject] || 'kor')
    setEdition('')
    setRun(null)
    setTab('learn')
    setMenuOpen(false)
  }
  const handleSelectStudent = (student) => {
    const grade = Number(student.grade) || 1
    const settings = { grade, semester: null, unitName: '', subject: defaultSubject(grade) }
    const updated = { ...auth, activeStudent: student, settings }
    setActiveStudent(student)
    setAuth(updated)
    save(KEYS.auth, updated)
    const childStorageId = `${auth.user.id}:${student.id}`
    const childRecords = loadUser(KEYS.records, childStorageId, [])
    const childNotes = loadUser(KEYS.notes, childStorageId, [])
    const childDaily = loadUser(KEYS.daily, childStorageId, {})
    const legacyRecords = student.is_primary ? loadUser(KEYS.records, auth.user.id, []) : []
    const legacyNotes = student.is_primary ? loadUser(KEYS.notes, auth.user.id, []) : []
    const legacyDaily = student.is_primary ? loadUser(KEYS.daily, auth.user.id, {}) : {}
    const nextRecords = childRecords.length ? childRecords : legacyRecords
    const nextNotes = childNotes.length ? childNotes : legacyNotes
    const nextDaily = Object.keys(childDaily).length ? childDaily : legacyDaily
    setRecords(nextRecords); setNotes(nextNotes); setDaily(nextDaily)
    if (student.is_primary) {
      if (!childRecords.length && legacyRecords.length) saveUser(KEYS.records, childStorageId, legacyRecords)
      if (!childNotes.length && legacyNotes.length) saveUser(KEYS.notes, childStorageId, legacyNotes)
      if (!Object.keys(childDaily).length && Object.keys(legacyDaily).length) saveUser(KEYS.daily, childStorageId, legacyDaily)
      saveUser(KEYS.records, auth.user.id, [])
      saveUser(KEYS.notes, auth.user.id, [])
      saveUser(KEYS.daily, auth.user.id, {})
    }
    setGrade(grade); setDailyGrade(grade); setSem(1); setDailySem(null)
    setDailySubject(defaultSubject(grade)); setCatSubject(defaultSubject(grade))
    setSubj(SUBJECT_CODE_BY_NAME[defaultSubject(grade)] || 'kor')
    setRun(null); setTab('learn'); setMenuOpen(false)
  }
  const handleSwitchStudent = () => {
    const updated = { ...auth, activeStudent: null }
    setActiveStudent(null)
    setAuth(updated)
    save(KEYS.auth, updated)
    setRun(null)
    setMenuOpen(false)
  }
  const handlePaymentComplete = (result) => {
    const profile = result?.profile || {}
    const grade = Number(profile.grade) || 1
    const settings = { grade, semester: null, unitName: '', subject: defaultSubject(grade) }
    const updated = { ...auth, settings, profile, students: result?.students || auth.students || [], activeStudent: null, subscription: result?.subscription || null }
    setActiveStudent(null)
    setAuth(updated)
    save(KEYS.auth, updated)
    window.location.replace('/')
  }
  // 카카오 첫 로그인에서 추가 정보 입력을 마쳤을 때: 프로필·이용권·자녀 목록을 세션에 반영하고
  // 체험은 학습 화면으로, 정식 회원은 기존 이용권 선택(/payment?mode=member)으로 보냅니다.
  const handleProfileComplete = (result, target = '/') => {
    const profile = result?.profile || {}
    const grade = Number(profile.grade) || 1
    const settings = { grade, semester: null, unitName: '', subject: defaultSubject(grade) }
    const updated = {
      ...auth,
      settings,
      profile,
      students: result?.students || auth.students || [],
      activeStudent: null,
      subscription: result?.subscription || null,
      needsProfile: false,
    }
    setActiveStudent(null)
    setAuth(updated)
    save(KEYS.auth, updated)
    window.location.replace(target)
  }
  const logout = async () => {
    const accessToken = auth?.access_token
    try { window.localStorage.removeItem(`study:last-activity:${auth?.user?.id || 'session'}`) } catch { /* 저장소 사용이 제한된 환경은 무시 */ }
    // 화면과 로컬 세션을 먼저 정리해 서버 응답 지연이 로그아웃을 막지 않게 합니다.
    setAuth(null)
    setActiveStudent(null)
    save(KEYS.auth, null)
    setRecords([]); setNotes([]); setDaily({})
    setQuizError(''); setSubmitError(''); setQuizLoading(false); setSubmitting(false)
    setDailySem(null)
    setDailyUnitName('')
    setDailyGrade(1)
    setGrade(1)
    setSem(1)
    setDailySubject(defaultSubject(1))
    setCatSubject(defaultSubject(1))
    setSubj('kor')
    setEdition('')
    setMenuOpen(false)
    setRun(null)
    setTab('learn')
    // 서버의 기기 세션 해제는 백그라운드에서 처리합니다.
    void releaseStudentSession(accessToken)
  }
  // 회원탈퇴: 서버 검증·삭제가 끝난 뒤에만 로컬 세션을 정리하고 로그인 화면으로 보냅니다.
  const handleWithdraw = async ({ identifier, confirmPhrase }) => {
    if (!auth?.access_token) return
    setWithdrawSubmitting(true)
    setWithdrawError('')
    try {
      await withdrawAccount(auth.access_token, { identifier, confirmPhrase })
    } catch (error) {
      setWithdrawError(error.message || '회원탈퇴를 처리하지 못했습니다.')
      setWithdrawSubmitting(false)
      return
    }
    clearAccountLocalData(auth)
    setWithdrawSubmitting(false)
    setWithdrawError('')
    setMenuOpen(false)
    setAuth(null)
    setActiveStudent(null)
    save(KEYS.auth, null)
    setRecords([]); setNotes([]); setDaily({})
    setQuizError(''); setSubmitError(''); setQuizLoading(false); setSubmitting(false)
    setRun(null)
    setTab('learn')
    setLoginNotice('회원탈퇴가 완료되었습니다. 그동안 이용해 주셔서 감사합니다.')
    window.history.replaceState({}, document.title, '/login')
  }
  useEffect(() => {
    if (!auth?.access_token || Array.isArray(auth.students)) return undefined
    let alive = true
    refreshGuardianProfiles(auth.access_token).then((result) => {
      if (!alive) return
      setAuth((prev) => {
        if (!prev) return prev
        const updated = { ...prev, profile: result.profile || prev.profile, students: result.students || [], subscription: result.subscription || prev.subscription }
        save(KEYS.auth, updated)
        return updated
      })
    }).catch(() => {})
    return () => { alive = false }
  }, [auth?.access_token, auth?.students])

  // 기존 로그인 세션도 패밀리 요금제가 아니면 기본 자녀를 자동 선택합니다.
  useEffect(() => {
    const isFamilyAccount =
      auth?.profile?.is_family === true ||
      auth?.user?.user_metadata?.is_family === true
    if (!auth?.user?.id || isFamilyAccount || activeStudent || !Array.isArray(auth.students) || !auth.students.length) return
    const student = auth.students.find((item) => item.is_primary) || auth.students[0]
    handleSelectStudent(student)
  }, [auth?.user?.id, auth?.students, auth?.profile?.is_family, auth?.user?.user_metadata?.is_family, activeStudent?.id])

  // 오답노트를 서버(Supabase)에서 불러와 기기 간에 같은 목록을 유지합니다.
  // 이 기기에만 남아 있던 예전 오답은 계정·자녀별로 한 번만 서버로 올립니다.
  useEffect(() => {
    if (!auth?.access_token || !auth?.user?.id || !activeStudent?.id) return undefined
    const accessToken = auth.access_token
    const userId = auth.user.id
    const studentId = activeStudent.id
    const storageId = `${userId}:${studentId}`
    const migratedKey = `study:notes-migrated:${storageId}`
    let alive = true
    const syncNotes = async () => {
      const localNotes = loadUser(KEYS.notes, storageId, [])
      let migrated = false
      try { migrated = window.localStorage.getItem(migratedKey) === '1' } catch { /* 저장소 제한 환경 */ }
      let serverNotes
      try {
        serverNotes = await fetchStudentWrongNotes(accessToken, studentId)
      } catch (error) {
        // 서버를 부르지 못하면 지금 화면의 오답을 그대로 둡니다.
        return
      }
      if (!alive) return
      let nextNotes = serverNotes
      if (!migrated) {
        const serverKeys = new Set(serverNotes.map((note) => note.key))
        const onlyLocal = (Array.isArray(localNotes) ? localNotes : [])
          .filter((note) => note?.key && note?.q?.q && !serverKeys.has(note.key))
        if (onlyLocal.length) {
          try {
            await saveStudentWrongNotes(accessToken, studentId, onlyLocal)
            // 서버가 저장한 순서와 맞추기 위해 이 기기 목록을 그대로 보여 줍니다.
            nextNotes = [...onlyLocal, ...serverNotes]
          } catch (error) { /* 다음 진입에서 다시 시도합니다. */ }
        }
        try { window.localStorage.setItem(migratedKey, '1') } catch { /* 저장소 제한 환경 */ }
      }
      if (!alive) return
      setNotes(nextNotes)
      saveUser(KEYS.notes, storageId, nextNotes)
    }
    void syncNotes()
    return () => { alive = false }
  }, [auth?.access_token, auth?.user?.id, activeStudent?.id])

  // 모바일 브라우저의 백그라운드 타이머 정지에 대비해 마지막 활동 시각을 저장하고 복귀 시 다시 확인합니다.
  useEffect(() => {
    if (!auth?.access_token) return undefined

    const idleLimit = 30 * 60 * 1000
    const activityKey = `study:last-activity:${auth?.user?.id || 'session'}`
    let lastActivityAt = 0
    let timer
    let expired = false

    const readLastActivity = () => {
      try {
        const stored = Number(window.localStorage.getItem(activityKey))
        return Number.isFinite(stored) && stored > 0 ? stored : 0
      } catch {
        return lastActivityAt
      }
    }
    const writeLastActivity = (time) => {
      lastActivityAt = time
      try {
        window.localStorage.setItem(activityKey, String(time))
      } catch {
        // 저장소 사용이 제한된 환경에서도 현재 페이지의 타이머는 동작합니다.
      }
    }
    const scheduleExpiryCheck = () => {
      window.clearTimeout(timer)
      const latestActivity = Math.max(lastActivityAt, readLastActivity())
      lastActivityAt = latestActivity
      const remaining = idleLimit - (Date.now() - latestActivity)
      if (remaining <= 0) {
        if (expired) return
        expired = true
        window.alert('자동 로그아웃 안내\n\n30분 동안 이용 기록이 없어 안전을 위해 로그아웃되었습니다.\n다시 이용하시려면 로그인해 주세요.')
        void logout()
        return
      }
      timer = window.setTimeout(scheduleExpiryCheck, remaining)
    }
    const resetIdleTimer = () => {
      if (expired) return
      writeLastActivity(Date.now())
      scheduleExpiryCheck()
    }
    const checkIdleOnReturn = () => {
      if (document.visibilityState === 'visible') scheduleExpiryCheck()
    }
    const handleOtherTabActivity = (event) => {
      if (event.key === activityKey && !expired) scheduleExpiryCheck()
    }

    const existingActivity = readLastActivity()
    if (existingActivity) {
      lastActivityAt = existingActivity
      scheduleExpiryCheck()
    } else {
      resetIdleTimer()
    }

    const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart', 'wheel']
    activityEvents.forEach((eventName) => window.addEventListener(eventName, resetIdleTimer, { passive: true }))
    document.addEventListener('visibilitychange', checkIdleOnReturn)
    window.addEventListener('focus', checkIdleOnReturn)
    window.addEventListener('pageshow', checkIdleOnReturn)
    window.addEventListener('storage', handleOtherTabActivity)

    return () => {
      window.clearTimeout(timer)
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, resetIdleTimer))
      document.removeEventListener('visibilitychange', checkIdleOnReturn)
      window.removeEventListener('focus', checkIdleOnReturn)
      window.removeEventListener('pageshow', checkIdleOnReturn)
      window.removeEventListener('storage', handleOtherTabActivity)
    }
  }, [auth?.access_token, auth?.user?.id])

  useEffect(() => {
    if (!auth?.access_token) return undefined
    let alive = true
    const validateSession = async () => {
      try {
        const refreshed = await refreshSessionIfNeeded(auth)
        if (!alive) return
        if (refreshed.access_token !== auth.access_token || refreshed.refresh_token !== auth.refresh_token) {
          const updated = { ...auth, ...refreshed }
          setAuth(updated)
          save(KEYS.auth, updated)
        }
        const active = await checkStudentSession(refreshed.access_token)
        if (!alive || active) return
        save(KEYS.auth, null)
        setAuth(null)
        setRecords([]); setNotes([]); setDaily({}); setRun(null)
        setLoginNotice('다른 기기에서 같은 계정으로 로그인하여 현재 기기의 접속이 종료되었습니다.')
      } catch (error) {
        if (!alive) return
        if (error.status === 401) {
          save(KEYS.auth, null)
          setAuth(null)
          setRecords([]); setNotes([]); setDaily({}); setRun(null)
          setLoginNotice('로그인 세션이 만료되었습니다. 다시 로그인해 주세요.')
        } else console.warn('세션 확인을 일시적으로 완료하지 못했습니다.', error)
      }
    }
    validateSession()
    const timer = window.setInterval(validateSession, 12000)
    window.addEventListener('focus', validateSession)
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('focus', validateSession) }
  }, [auth?.access_token])

  // 어드민 「접속 현황」용 접속 알림: 로그인 직후·1분마다·다시 화면으로 돌아올 때 조용히 보냅니다.
  useEffect(() => {
    if (!auth?.access_token) return undefined
    let alive = true
    const ping = () => { if (alive) pingMemberAccess(auth.access_token) }
    ping()
    const timer = window.setInterval(ping, 60 * 1000)
    const onVisible = () => { if (document.visibilityState === 'visible') ping() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [auth?.access_token])

  const goMenu = (k) => {
    setMenuOpen(false)
    if (k === 'vacation') {
      // 방학 기간 달력: 지금 방학 중인 학기를 골라 열어 줍니다.
      const primary = vacationInfo?.primary || (Array.isArray(vacationInfo?.periods) ? vacationInfo.periods[0] : null)
      setVacationError('')
      setVacationSemester(Number(primary?.semester) || Number(dailySem) || 1)
      setVacationOpen(true)
      void loadVacationInfo()
      return
    }
    if (k === 'range') {
      const confirmed = window.confirm('단원·장 선택은 일주일에 한 번만 변경할 수 있습니다.\n신중하게 선택해 주세요.\n\n선택 화면으로 이동할까요?')
      if (!confirmed) return
      setTab('learn')
      setRangePickerRequest((request) => request + 1)
      window.scrollTo(0, 0)
      return
    }
    // 공지사항은 누르는 순간 읽음으로 기록해 메뉴 버튼 배지가 바로 사라지게 합니다.
    if (k === 'notices') markNoticesRead(notices.map((item) => item.id))
    setTab(k)
    window.scrollTo(0, 0)
  }

  // 테스트 계정(test0101~test0602) 전용: 단원·장 리셋.
  // 학습 범위·오늘 푼 세션·단원 진도를 처음 상태로 돌려, 주간 잠금을 기다리지 않고
  // 바로 단원·장을 다시 고를 수 있게 합니다. 지난 날짜 기록·오답노트는 그대로 둡니다.
  const handleResetLearningRange = async () => {
    if (!auth?.access_token || !activeStudent?.id || rangeResetting) return
    const confirmed = window.confirm(
      '테스트 계정 전용 기능입니다.\n\n' +
      '단원·장 선택 기록과 오늘 푼 문제, 단원 진도를 처음 상태로 되돌립니다.\n' +
      '지난 날짜의 학습 기록과 오답노트는 그대로 남습니다.\n\n' +
      '지금 리셋하고 단원·장을 다시 고를까요?'
    )
    if (!confirmed) return
    setRangeResetting(true)
    try {
      const result = await resetStudentLearningRange(auth.access_token, { studentId: activeStudent.id })
      const cleared = result?.cleared || {}
      setMenuOpen(false)
      setTab('learn')
      setPlanVersion((version) => version + 1)
      setPromotionNotice(`단원·장을 리셋했어요. 학습 범위 ${Number(cleared.ranges) || 0}건 · 오늘 문제 ${Number(cleared.sessions) || 0}개를 지웠습니다. 단원·장을 다시 골라 주세요.`)
      // 팝업을 바로 열어 범위를 다시 고를 수 있게 합니다.
      setRangePickerRequest((request) => request + 1)
      window.scrollTo(0, 0)
    } catch (error) {
      window.alert(error.message || '단원·장을 리셋하지 못했습니다.')
    } finally {
      setRangeResetting(false)
    }
  }

  // 방학 기간 저장: 종료일이 지나면 서버(plan)가 다음 학기로 넘겨 줍니다.
  const handleSaveVacation = async ({ startDate, endDate }) => {
    if (!auth?.access_token || !activeStudent?.id) return
    setVacationSaving(true)
    setVacationError('')
    try {
      const result = await saveStudentVacationPeriod(auth.access_token, {
        grade: vacationGrade, semester: vacationSemester, startDate, endDate, studentId: activeStudent.id,
      })
      if (result?.overview) setVacationInfo(result.overview)
      setVacationOpen(false)
      setPlanVersion((version) => version + 1)
    } catch (error) {
      setVacationError(error.message || '방학 기간을 저장하지 못했습니다.')
    } finally {
      setVacationSaving(false)
    }
  }

  // 방학이 끝나 다음 학기로 넘어갔을 때: 화면의 학년·학기를 새 값으로 맞춥니다.
  // DailyPage가 plan을 다시 받을 때마다 불릴 수 있어 useCallback으로 고정합니다.
  const handlePromoted = useCallback((info) => {
    const nextGrade = Number(info?.to_grade)
    const nextSemester = Number(info?.to_semester)
    if (!nextGrade || !nextSemester) return
    setGrade(nextGrade)
    setDailyGrade(nextGrade)
    // 학년만 맞추는 경우(기기에 남은 학년 교정)에는 학기는 저장된 학습 범위를 그대로 따릅니다.
    if (info?.source !== 'sync') {
      setSem(nextSemester)
      setDailySem(nextSemester)
    }
    setActiveStudent((prev) => (prev ? { ...prev, grade: nextGrade } : prev))
    setAuth((prev) => {
      if (!prev) return prev
      const settings = { ...(prev.settings || {}), grade: nextGrade, ...(info?.source === 'sync' ? {} : { semester: nextSemester }) }
      const nextStudent = prev.activeStudent ? { ...prev.activeStudent, grade: nextGrade } : prev.activeStudent
      const updated = { ...prev, settings, activeStudent: nextStudent }
      save(KEYS.auth, updated)
      return updated
    })
    setPromotionNotice(info?.source === 'sync'
      ? `학습 학년을 ${nextGrade}학년 ${nextSemester}학기로 맞췄어요.`
      : `방학이 끝나 ${nextGrade}학년 ${nextSemester}학기로 넘어갔어요.`)
    setPlanVersion((version) => version + 1)
  }, [])

  const begin = (qs, label, kind, retry = false, extra = {}) => {
    setText('')
    setSubmitError('')
    setRun({
      qs,
      i: 0,
      ans: null,
      ok: null,
      score: 0,
      wrongs: [],
      finished: false,
      retry,
      saved: false,
      label,
      kind,
      ...extra,
    })
  }
  const startDaily = async (g, s = dailySem, subjName = dailySubject, unitId = null, topicName = '', selectedUnitName = '', mode = 'daily') => {
    const activeGrade = Number(auth?.settings?.grade ?? g) || 1
    const activeSem =
      s != null
        ? Number(s)
        : auth?.settings?.semester != null
          ? Number(auth.settings.semester)
          : 1
    const activeUnit = selectedUnitName || auth?.settings?.unitName || dailyUnitName || ''
    const isReviewLesson = mode === 'unit_review'
    const isVacationLesson = mode === 'vacation_review'
    const seasonLabel = activeSem === 1 ? '여름방학 총복습' : '겨울방학 총복습'
    const label = isReviewLesson
      ? `${activeGrade}학년 ${activeSem}학기 · ${activeUnit} 단원평가`
      : isVacationLesson
        ? `${activeGrade}학년 ${activeSem}학기 · ${seasonLabel}`
        : `${activeGrade}학년${activeSem ? ` ${activeSem}학기` : ''} · ${subjName || ''}${activeUnit ? ` · ${activeUnit}` : ''}${topicName ? ` · ${topicName}` : ''}`
    const kindBadge = isReviewLesson ? '단원평가' : isVacationLesson ? seasonLabel : ''
    setQuizLoading(true)
    setQuizError('')
    try {
      const previewRequested = new URLSearchParams(window.location.search).get('preview') === '1'
      // Visual-only preview: use the existing sample questions directly in QuizScreen.
      // This intentionally bypasses the 20-question server gate and never saves a result.
      const previewSamples = {
        국어: {
          unit: '경험과 관련지으며 이해해요',
          questions: [
            {
              t: 'c',
              q: '다음 글을 읽고 민지의 마음으로 가장 알맞은 것은? “민지는 처음으로 반 친구들 앞에서 책을 읽었다. 목소리가 조금 떨렸지만, 친구들이 끝까지 들어 주고 박수를 보내자 환하게 웃었다.”',
              o: ['친구들이 자신을 놀릴까 봐 화가 났다', '책 읽기가 지루해서 빨리 끝내고 싶었다', '친구들의 응원에 뿌듯하고 기뻤다', '다시는 책을 읽지 않겠다고 생각했다'],
              a: 2,
              e: '친구들이 끝까지 들어 주고 박수를 보내자 민지가 환하게 웃었어요. 응원받은 기쁨과 뿌듯함을 느꼈다고 볼 수 있어요.',
            },
            {
              t: 'ox',
              q: '글을 읽으며 자신의 경험을 떠올리면 인물의 마음과 글의 내용을 더 잘 이해할 수 있어요.',
              a: true,
              e: '자신의 경험과 글의 내용을 연결하면 인물의 마음과 상황을 더 깊이 이해할 수 있어요.',
            },
            {
              t: 's',
              q: '글의 내용과 관련 있는 자신의 경험을 떠올리며 읽는 방법을 무엇이라고 할까요?',
              a: ['경험과 관련지어 읽기', '경험과 관련지으며 읽기', '경험을 떠올리며 읽기', '경험 연결하기'],
              e: '글의 내용과 자신의 경험을 연결하여 읽는 것을 경험과 관련지어 읽기라고 해요.',
            },
          ],
        },
        사회: {
          unit: '사회 변화와 다양한 문화',
          questions: [
            {
              t: 'c',
              q: '다양한 문화가 함께 살아가는 사회에서 가장 바람직한 태도는 무엇일까요?',
              o: ['서로 다른 문화를 존중한다', '나와 다른 문화를 무조건 틀렸다고 한다', '친구의 문화를 놀린다', '한 가지 문화만 인정한다'],
              a: 0,
              e: '사람마다 생활 모습과 문화가 다를 수 있으므로 서로 이해하고 존중하는 태도가 필요해요.',
            },
            {
              t: 'ox',
              q: '서로 다른 문화가 함께 살아가는 사회에서는 나와 다른 문화를 존중하는 태도가 필요해요.',
              a: true,
              e: '문화마다 생활 모습과 생각이 다를 수 있으므로 서로 이해하고 존중해야 해요.',
            },
            {
              t: 's',
              q: '나와 다른 생활 모습이나 문화를 이해하고 소중하게 대하는 태도를 무엇이라고 할까요?',
              a: ['존중', '문화 존중', '서로 존중하기'],
              e: '서로 다른 문화를 소중하게 여기고 인정하는 태도를 존중이라고 해요.',
            },
          ],
        },
        과학: {
          unit: '물체와 물질',
          questions: [
            {
              t: 'c',
              q: '연필을 이루는 물질에 대한 설명으로 알맞은 것은 무엇일까요?',
              o: ['연필은 나무와 흑연 등 여러 물질로 이루어져 있다', '연필은 물만으로 이루어져 있다', '연필은 공기만으로 이루어져 있다', '연필은 유리만으로 이루어져 있다'],
              a: 0,
              e: '연필은 나무로 된 부분과 흑연으로 된 심처럼 여러 물질로 이루어져 있어요.',
            },
            {
              t: 'ox',
              q: '연필은 나무와 흑연처럼 한 가지가 아닌 여러 물질로 이루어져 있어요.',
              a: true,
              e: '연필은 나무로 된 부분과 흑연으로 된 심 등 여러 물질로 이루어져 있어요.',
            },
            {
              t: 's',
              q: '연필의 몸통을 만드는 대표적인 물질 한 가지를 써 보세요.',
              a: ['나무'],
              e: '연필의 몸통은 보통 나무로 만들어요. (제품에 따라 다른 재료를 사용하기도 해요.)',
            },
          ],
        },
      }
      if (previewRequested && !unitId && activeGrade === 3 && previewSamples[subjName]) {
        const sample = previewSamples[subjName]
        const questions = sample.questions.map((item) =>
          item.t === 'c' ? prep(item, sample.unit) : { ...item, unit: sample.unit }
        )
        begin(questions, `3학년 2학기 · ${subjName} 미리보기`, 'daily', true, {
          dgrade: 3, dsem: 2, dsubject: subjName, dunitName: sample.unit,
          previewOnly: true,
        })
        return
      }
      const result = await startStudentDailyQuiz(auth.access_token, {
        studentId: activeStudent?.id, grade: activeGrade, semester: activeSem, subject: subjName, unitName: activeUnit, unitId, topicName, mode,
      })
      if (result.completed) {
        const message = result.message || `오늘의 ${subjName} 과목 문제는 다 풀었습니다.`
        setQuizError(message)
        setPlanVersion((v) => v + 1)
        window.alert(message)
        return
      }
      if (!Array.isArray(result.questions) || result.questions.length === 0 || !result.session_id) {
        throw new Error('문제 세션은 생성되었지만 출제할 문제를 받지 못했습니다. 잠시 후 다시 시도해 주세요.')
      }
      begin(result.questions, label, 'daily', false, {
        dgrade: activeGrade, dsem: activeSem, dsubject: subjName, dunitName: activeUnit, dtopicName: topicName,
        serverBacked: true, serverSessionId: result.session_id, dunitId: unitId,
        lessonMode: result.kind || mode,
        // 금요일 주간 복습(서버가 그날 해당 과목 일일 세션을 20문제 주간 핵심 복습으로 만들면)은 상단 배지로 알려 줍니다.
        kindBadge: result.is_friday_review ? '📌 금요일 주간 핵심 복습' : kindBadge,
        i: Number(result.current_index) || 0,
        score: Number(result.correct_count) || 0,
        resumed: Boolean(result.resumed),
      })
    } catch (error) {
      const message = error.message || '문제를 불러오지 못했습니다.'
      setQuizError(message)
      window.alert(`문제를 불러오지 못했습니다.\n\n오류 내용: ${message}`)
    } finally {
      setQuizLoading(false)
    }
  }
  const startNotes = (list) =>
    begin(
      shuffle(list)
        .slice(0, CORE_N)
        .map((nt) => ({ ...prep(nt.q, nt.unit), _ctx: { subj: nt.subj, g: nt.g, s: nt.s, ed: nt.ed } })),
      '오답노트 복습',
      'note'
    )

  const updateNotes = (fn) =>
    setNotes((p) => {
      const n = fn(p)
      saveUser(KEYS.notes, activeStorageId, n)
      return n
    })
  // 오답노트는 서버(student_wrong_notes)가 원본입니다. 화면을 먼저 바꾸고 서버에 반영합니다.
  const pushNoteToServer = (note) => {
    if (!auth?.access_token || !activeStudent?.id || !note?.key || !note?.q?.q) return
    saveStudentWrongNotes(auth.access_token, activeStudent.id, [note]).catch(() => {})
  }
  const removeNoteFromServer = (key) => {
    if (!auth?.access_token || !activeStudent?.id || !key) return
    deleteStudentWrongNote(auth.access_token, activeStudent.id, key).catch(() => {})
  }
  const delNote = (key) => {
    updateNotes((p) => p.filter((x) => x.key !== key))
    removeNoteFromServer(key)
  }
  // 문제 신고: 풀이 화면의 「오류 신고」 버튼에서 바로 접수합니다.
  // 서버가 문제 원문·학년·과목·단원 스냅샷을 함께 저장하므로 화면은 문제 ID와 사유만 보냅니다.
  const reportQuestion = ({ questionId, reason }) => {
    if (!auth?.access_token) throw new Error('로그인한 뒤에 신고할 수 있어요.')
    return submitQuestionReport(auth.access_token, { questionId, reason, studentId: activeStudent?.id || null })
  }
  const submit = async (v) => {
    const q = run.qs[run.i]
    if (run.serverBacked) {
      setSubmitting(true)
      setSubmitError('')
      try {
        const result = await submitStudentDailyAnswer(auth.access_token, {
          sessionId: run.serverSessionId, questionIndex: run.i, answer: v, studentId: activeStudent?.id,
        })
        const answeredQuestion = { ...q, a: result.correct_answer_value, e: result.explanation || '' }
        const ctx = q._ctx || { subj, g: grade, s: sem, ed }
        const key = `${ctx.subj}|${ctx.g}|${ctx.s}|${ctx.ed ? ctx.ed + '|' : ''}${q.q}`
        const nextNotes = result.is_correct
          ? notes.filter((item) => item.key !== key)
          : notes.some((item) => item.key === key)
            ? notes
            : [{ key, ...ctx, unit: q.unit, at: Date.now(), q: { t: q.t, q: q.q, o: q.o, a: answeredQuestion.a, e: answeredQuestion.e } }, ...notes].slice(0, 300)
        setNotes(nextNotes)
        saveUser(KEYS.notes, activeStorageId, nextNotes)
        setRun({
          ...run,
          ans: v,
          ok: result.is_correct,
          score: run.score + (result.is_correct ? 1 : 0),
          wrongs: result.is_correct ? run.wrongs : [...run.wrongs, answeredQuestion],
          correctAnswerIndex: result.correct_answer_index,
          correctAnswerValue: result.correct_answer_value,
          correctAnswerText: result.correct_answer_text,
          explanation: result.explanation || '',
        })
      } catch (error) {
        if (error.status === 409 && run.serverBacked) {
          try {
            const resumed = await startStudentDailyQuiz(auth.access_token, {
              studentId: activeStudent?.id,
              grade: run.dgrade,
              semester: run.dsem,
              subject: run.dsubject,
              unitId: run.dunitId,
              unitName: run.dunitName,
              topicName: run.dtopicName || '',
              mode: run.lessonMode || 'daily',
            })
            if (resumed.completed) {
              setRun({
                ...run,
                finished: true,
                score: Number(resumed.correct_count ?? run.score) || 0,
                dailyCompleteMessage: resumed.message || `오늘의 ${run.dsubject} 과목 문제는 다 풀었습니다.`,
              })
            } else if (Array.isArray(resumed.questions) && resumed.questions.length) {
              setRun({
                ...run,
                qs: resumed.questions,
                serverSessionId: resumed.session_id,
                kindBadge: resumed.is_friday_review ? '📌 금요일 주간 핵심 복습' : run.kindBadge,
                i: Number(resumed.current_index) || 0,
                score: Number(resumed.correct_count) || 0,
                ans: null,
                ok: null,
                correctAnswerIndex: null,
                correctAnswerValue: null,
                correctAnswerText: '',
                explanation: '',
              })
              setSubmitError('학습 진행 위치를 다시 확인했습니다. 이어서 풀어 주세요.')
            } else {
              setSubmitError('학습 진행 상태를 복구하지 못했습니다. 홈에서 과목을 다시 선택해 주세요.')
            }
          } catch (resumeError) {
            setSubmitError(resumeError.message || '학습 진행 상태를 복구하지 못했습니다.')
          }
        } else {
          setSubmitError(error.message || '답안을 채점하지 못했습니다. 다시 시도해 주세요.')
        }
      } finally {
        setSubmitting(false)
      }
      return
    }
    const ok = isRight(q, v)
    const ctx = q._ctx || { subj, g: grade, s: sem, ed }
    const key = `${ctx.subj}|${ctx.g}|${ctx.s}|${ctx.ed ? ctx.ed + '|' : ''}${q.q}`
    const note = { key, ...ctx, unit: q.unit, at: Date.now(), q: { t: q.t, q: q.q, o: q.o, a: q.a, e: q.e } }
    if (!run.previewOnly) {
      const alreadyNoted = notes.some((item) => item.key === key)
      const nextNotes = ok
        ? notes.filter((item) => item.key !== key)
        : alreadyNoted
          ? notes
          : [note, ...notes].slice(0, 300)
      setNotes(nextNotes)
      saveUser(KEYS.notes, activeStorageId, nextNotes)
      // 서버를 거치지 않는 문제(오답노트 복습·미리보기 제외)도 DB에 반영합니다.
      if (ok) removeNoteFromServer(key)
      else if (!alreadyNoted) pushNoteToServer(note)
    }
    setRun({
      ...run,
      ans: v,
      ok,
      score: run.score + (ok ? 1 : 0),
      wrongs: ok ? run.wrongs : [...run.wrongs, q],
    })
  }
  const next = () => {
    setText('')
    if (run.i + 1 < run.qs.length) return setRun({ ...run, i: run.i + 1, ans: null, ok: null, correctAnswerIndex: null, correctAnswerValue: null, correctAnswerText: '', explanation: '' })
    let saved = false
    if (!run.retry && run.kind !== 'note') {
      const isDaily = run.kind === 'daily'
      const activeSem = isDaily ? (run.dsem ?? 0) : sem
      // 단원평가·방학 총복습도 서버 세션 kind와 같은 종류로 남겨 기록 페이지에서 종류별로 셉니다.
      const recordKind = isDaily && (run.lessonMode === 'unit_review' || run.lessonMode === 'vacation_review')
        ? run.lessonMode
        : run.kind
      const recordSubject = isDaily ? (SUBJECT_CODE_BY_NAME[run.dsubject] || subj) : subj
      const previousRecords = run.serverSessionId
        ? records.filter((record) => record.sessionId !== run.serverSessionId)
        : records
      const r = [
        ...previousRecords,
        {
          ...(run.serverSessionId ? { sessionId: run.serverSessionId } : {}),
          subj: recordSubject,
          g: isDaily ? run.dgrade : grade,
          s: activeSem,
          ed,
          kind: recordKind,
          label: run.label,
          score: run.score,
          total: run.qs.length,
          at: Date.now(),
        },
      ]
      setRecords(r)
      saveUser(KEYS.records, activeStorageId, r)
      saved = true
      if (isDaily) {
        const subjectName = run.dsubject || dailySubject
        const k = activeSem
          ? `${ymd()}|${run.dgrade}|${activeSem}|${subjectName}`
          : `${ymd()}|${run.dgrade}|${subjectName}`
        const d = {
          ...daily,
          [k]: { score: Math.max(daily[k] ? daily[k].score : 0, run.score), total: run.qs.length },
        }
        setDaily(d)
        saveUser(KEYS.daily, activeStorageId, d)
      }
    }
    // 학습 한 세트·단원평가·방학 총복습이 끝나면 오늘의 학습 상태를 새로 받아 오게 합니다.
    setPlanVersion((v) => v + 1)
    return setRun({
      ...run,
      finished: true,
      saved,
      dailyCompleteMessage: run.lessonMode === 'unit_review'
        ? '단원평가를 마쳤어요. 다음 단원으로 넘어갈게요.'
        : run.lessonMode === 'vacation_review'
          ? '오늘의 방학 총복습을 마쳤어요.'
          : run.serverBacked && run.qs.length === 20
            ? `오늘의 ${run.dsubject || dailySubject} 과목 문제는 다 풀었습니다.`
            : '',
    })
  }
  const quit = async () => {
    if (run?.serverBacked && run.serverSessionId) {
      try {
        await discardStudentDailyQuizSession(auth.access_token, {
          sessionId: run.serverSessionId,
          studentId: activeStudent?.id,
        })
      } catch (error) {
        window.alert(error.message || '저장하지 않고 종료하지 못했습니다. 다시 시도해 주세요.')
        return
      }
    }
    setRun(null)
  }

  const savePartialAndQuit = () => {
    if (!run) return
    const answeredCount = run.i + (run.ok !== null ? 1 : 0)
    if (answeredCount <= 0) return

    const partialRun = {
      ...run,
      qs: run.qs.slice(0, answeredCount),
      finished: true,
      partial: true,
      saved: false,
    }
    const canSave = !run.retry && run.kind !== 'note' && !run.previewOnly
    if (canSave) {
      const isDaily = run.kind === 'daily'
      const activeSem = isDaily ? (run.dsem ?? 0) : sem
      const recordSubject = isDaily
        ? (SUBJECT_CODE_BY_NAME[run.dsubject] || subj)
        : subj
      const recordKind = isDaily && (run.lessonMode === 'unit_review' || run.lessonMode === 'vacation_review')
        ? run.lessonMode
        : run.kind
      const resultRecords = [
        ...records,
        {
          subj: recordSubject,
          g: isDaily ? run.dgrade : grade,
          s: activeSem,
          ed,
          kind: recordKind,
          label: run.label,
          ...(run.serverSessionId ? { sessionId: run.serverSessionId, partial: true } : {}),
          score: run.score,
          total: answeredCount,
          at: Date.now(),
        },
      ]
      setRecords(resultRecords)
      saveUser(KEYS.records, activeStorageId, resultRecords)
      partialRun.saved = true

      if (isDaily) {
        const subjectName = run.dsubject || dailySubject
        const key = activeSem
          ? `${ymd()}|${run.dgrade}|${activeSem}|${subjectName}`
          : `${ymd()}|${run.dgrade}|${subjectName}`
        const nextDaily = {
          ...daily,
          [key]: {
            score: Math.max(daily[key] ? daily[key].score : 0, run.score),
            total: answeredCount,
          },
        }
        setDaily(nextDaily)
        saveUser(KEYS.daily, activeStorageId, nextDaily)
      }
    }
    setRun(partialRun)
  }
  const clearAll = () => {
    if (window.confirm('저장된 점수 기록을 모두 지울까요?')) {
      setRecords([])
      saveUser(KEYS.records, activeStorageId, [])
    }
  }
  const hideNoticeToday = () => {
    save(KEYS.notice, today())
    setNotice(false)
  }

  // Supabase 비밀번호 복구 메일의 URL hash를 감지해 학습 화면 대신 재설정 화면을 표시합니다.
  const recoveryParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  if (recoveryParams.get('type') === 'recovery') return <PasswordRecoveryPage />

  // 카카오 로그인 복귀(/auth/callback): 세션 교환 뒤 기존 로그인과 같은 claim 단계를 거칩니다.
  if (isKakaoCallbackUrl()) return <OAuthCallbackPage onLogin={handleLogin} />

  // 관리자 페이지는 학생용 임시 로그인과 분리해 Supabase Auth로 인증합니다.
  const currentPath = window.location.pathname.replace(/\/+$/, '') || '/'
  // 월간 학습결과표는 로그인 없이 고유 코드로 열리는 공개 페이지입니다(카톡·이메일 링크).
  const reportMatch = currentPath.match(/^\/report\/([A-Za-z0-9_-]+)$/)
  if (reportMatch) return <ReportPage code={reportMatch[1]} />
  // 약관·개인정보 처리방침은 로그인 여부와 관계없이 열리는 공개 문서입니다(뒤로가기·닫기 지원).
  if (currentPath === '/terms') return <LegalPage doc="terms" />
  if (currentPath === '/privacy') return <LegalPage doc="privacy" />
  // 1:1 문의는 로그인 여부와 관계없이 열리는 공개 페이지입니다.
  if (currentPath === '/inquiry') return <InquiryPage auth={auth} />
  // 회원탈퇴는 공식 홈페이지 푸터의 '회원탈퇴' 링크(/withdraw)로만 들어옵니다.
  // 로그인 전이면 로그인 안내를 먼저 보여 주고, 로그인하면 바로 탈퇴 화면이 이어집니다.
  if (currentPath === '/withdraw') {
    if (!auth) return <LoginPage onLogin={handleLogin} notice="회원탈퇴는 로그인 후 진행할 수 있습니다. 로그인하면 바로 회원탈퇴 화면으로 이동합니다." />
    return (
      <div className="app withdraw-app" data-subject="kor">
        <main className="page withdraw-page">
          <header className="legal-page-head">
            <button type="button" className="legal-back" onClick={() => window.location.assign(HOMEPAGE_URL)} aria-label="소개 홈페이지로">←</button>
            <div className="legal-page-title">
              <strong>회원탈퇴</strong>
              <small>{auth.user?.email || auth.user?.user_metadata?.login_id || '로그인한 계정'}</small>
            </div>
          </header>
          <p className="legal-page-summary">탈퇴 전 아래 내용을 확인해 주세요. 탈퇴한 계정과 학습 기록은 복구할 수 없습니다.</p>
          <WithdrawModal
            email={auth.user?.email || ''}
            loginId={auth.user?.user_metadata?.login_id || ''}
            paidActive={auth.subscription?.status === 'active' && auth.subscription?.is_trial !== true && new Date(auth.subscription?.ends_at || 0).getTime() > Date.now()}
            submitting={withdrawSubmitting}
            error={withdrawError}
            onClose={() => { if (!withdrawSubmitting) window.location.assign(HOMEPAGE_URL) }}
            onWithdraw={handleWithdraw}
          />
        </main>
      </div>
    )
  }
  // 로그인 전에는 /login에서 아이디·비밀번호를 표시하고, 인증 성공 후에는 학습 화면으로 진입합니다.
  if (currentPath === '/login' && !auth) return <LoginPage onLogin={handleLogin} notice={loginNotice} />
  if (currentPath === '/admin') return <AdminPage />
  if (currentPath === '/signup') return <SignupPage onLogin={handleLogin} />
  if (currentPath === '/trial') return <TrialPage onLogin={handleLogin} />
  if (currentPath === '/payment') return auth
    ? <PaymentPage auth={auth} onComplete={handlePaymentComplete} onLogout={logout} />
    : <LoginPage onLogin={handleLogin} notice={loginNotice} />
  if (currentPath === '/find-id') return <FindIdPage />
  if (currentPath === '/forgot-password') return <PasswordResetRequestPage />
  if (currentPath === '/reset-password') return <PasswordRecoveryPage />

  if (!auth) return <LoginPage onLogin={handleLogin} notice={loginNotice} />
  // 카카오 첫 로그인: 아직 자녀·보호자 정보가 없으면 추가 정보 입력 화면을 먼저 보여줍니다.
  if (auth.needsProfile) return (
    <SignupCompletePage
      auth={auth}
      onComplete={handleProfileComplete}
      onSwitchAccount={() => { void logout(); window.location.replace('/login') }}
      defaultMode={auth.intent === 'trial' ? 'trial' : 'member'}
    />
  )
  const signupMode = auth.user?.user_metadata?.signup_mode
  const isTestAccount = auth.is_test_account === true || auth.user?.app_metadata?.kidsquiz_test_account === true
  // 관리자 테스트 계정은 구독 여부와 관계없이 학습에 진입할 수 있습니다.
  // 일반 로그인은 과거 signup_mode 값과 관계없이 무료체험 화면 대신 정식 이용권 화면으로 안내합니다.
  if (!isTestAccount && !auth.subscription && signupMode === 'trial') {
    return auth.intent === 'trial'
      ? <PaymentPage auth={auth} onComplete={handlePaymentComplete} onLogout={logout} />
      : <PaymentPage auth={auth} onComplete={handlePaymentComplete} mode="member" onLogout={logout} />
  }
  if (!isTestAccount && !auth.subscription && (signupMode === 'member' || auth.settings?.grade == null)) {
    return <PaymentPage auth={auth} onComplete={handlePaymentComplete} mode="member" onLogout={logout} />
  }
  const trialEndTime = auth.subscription?.is_trial ? new Date(auth.subscription.ends_at).getTime() : 0
  const trialDaysLeft = trialEndTime ? Math.ceil((trialEndTime - Date.now()) / 86400000) : null
  // 문제 풀이·결과 화면의 과목 색은 "지금 푸는 문제의 과목"을 기준으로 잡습니다(과목 선택 버튼·하단 CTA와 같은 색).
  const runTheme =
    (run && run.catalogMeta && SUBJECT_THEME[run.catalogMeta.subject]) ||
    (run && run.dsubject && SUBJECT_THEME[run.dsubject]) ||
    subj

  if (run && !run.finished) {
    return (
      <QuizScreen
        run={run}
        subj={subj}
        theme={runTheme}
        text={text}
        onText={setText}
        onSubmit={submit}
        onNext={next}
        onQuit={quit}
        onQuitSave={savePartialAndQuit}
        onReport={reportQuestion}
        submitting={submitting}
        submitError={submitError}
        badge={run.kindBadge || ''}
      />
    )
  }
  if (run && run.finished) {
    return (
      <ResultScreen
        run={run}
        subj={subj}
        theme={runTheme}
        grade={grade}
        sem={sem}
        onRetryWrong={() => begin(shuffle(run.wrongs), run.label, run.kind, true)}
        onHome={() => setRun(null)}
      />
    )
  }

  const special = { note: '오답노트', rec: '과목별 학습 기록', week: '이번주 학습 전체보기', hanja: '📜 하루한자', wisdom: Number(auth.settings?.grade || dailyGrade) <= 2 ? '💬 하루속담' : '💬 영어명언', notices: '📢 공지사항', landgrab: '🗺️ 지식 땅따먹기' }
  // v3: 학습·오답노트·기록 탭은 화면 안에 제목이 있으므로 상단에는 로고만 두고,
  // 하루한자·명언·공지처럼 메뉴에서 들어오는 화면은 기존처럼 제목을 보여 줍니다.
  const showBrandLogo = ['learn', 'daily', 'note', 'rec'].includes(tab)
  const theme =
    special[tab] && tab !== 'rec' && tab !== 'week'
      ? tab
      : SUBJECT_THEME[dailySubject] || SUBJECT_THEME[catSubject] || subj
  const lockedGrade = auth.settings?.grade != null ? Number(auth.settings.grade) : undefined
  const lockedSemester = auth.settings?.semester != null ? Number(auth.settings.semester) : undefined
  const lockedUnitName = auth.settings?.unitName || ''
  const showDaily = tab === 'learn' || tab === 'daily'

  const isFamilyAccount =
    auth?.profile?.is_family === true ||
    auth?.user?.user_metadata?.is_family === true

  if (auth && isFamilyAccount && Array.isArray(auth.students) && auth.students.length > 0 && !activeStudent) {
    return <StudentPicker students={auth.students} guardianName={auth.user?.user_metadata?.guardian_name || ''} onSelect={handleSelectStudent} onLogout={logout} />
  }

  return (
    <div className="app v3" data-subject={theme}>
      <AppBar
        subj={subj}
        onSubj={pickSubj}
        name={name}
        onName={() => setMenuOpen(true)}
        onMenu={() => setMenuOpen(true)}
        hideSubj
        brand={showBrandLogo}
        title={special[tab] || '오늘의 학습'}
        unreadNoticeCount={unreadNoticeCount}
        vacationPending={vacationInfo?.pending === true}
      />
      {!renewalDismissed && auth.subscription?.is_trial && trialDaysLeft !== null && trialDaysLeft <= 2 && (
        <section className="trial-renewal-notice" role="status">
          <div><strong>{trialEndTime <= Date.now() ? '무료 체험이 종료됐어요.' : trialDaysLeft === 0 ? '무료 체험이 오늘 종료돼요.' : '무료 체험이 ' + trialDaysLeft + '일 후 종료돼요.'}</strong><p>학습을 계속하려면 이용권을 연장해 주세요.</p></div>
          <div className="trial-renewal-actions">
            <button type="button" onClick={() => window.location.assign('/payment?mode=extend')}>학습 연장</button>
            <button type="button" className="trial-renewal-dismiss" onClick={() => setRenewalDismissed(true)}>연장 안 하기</button>
          </div>
        </section>
      )}

      {showDaily && (
        <DailyPage
          grade={dailyGrade}
          accessToken={auth.access_token}
          studentId={activeStudent?.id}
          subject={dailySubject}
          onSubject={handleDailySubject}
          onGrade={(g) => {
            const nextG = Number(g)
            setDailyGrade(nextG)
            setGrade(nextG)
            onCatSel({ subject: '' })
          }}
          semester={dailySem}
          onSemester={(s) => {
            const nextS = s != null ? Number(s) : null
            setDailySem(nextS)
            setSem(nextS || 1)
          }}
          unitName={lockedUnitName}
          openRangePickerRequest={rangePickerRequest}
          loading={quizLoading}
          error={quizError}
          onlyGrade={lockedGrade}
          onlySemester={lockedSemester}
          daily={daily}
          streak={streak}
          onStart={startDaily}
          planRefreshToken={planVersion}
          onOpenVacation={() => goMenu('vacation')}
          onPromoted={handlePromoted}
        />
      )}
      {tab === 'note' && (
        <NotesPage
          subj={subj}
          grade={auth.settings?.grade ? Number(auth.settings.grade) : grade}
          notes={notes}
          onDelete={delNote}
          onStart={startNotes}
          onSubjectChange={handleSubjThemeChange}
        />
      )}
      {tab === 'rec' && (
        <RecordsPage
          subj={subj}
          initialGrade={auth.settings?.grade ? Number(auth.settings.grade) : grade}
          initialSemester={lockedSemester || sem || 1}
          records={records}
          coreBest={coreBest}
          accessToken={auth.access_token}
          studentId={activeStudent?.id}
          onClear={clearAll}
          onSubjectChange={handleSubjThemeChange}
        />
      )}
      {tab === 'week' && <WeekPage records={records.filter((r) => Number(r.g) === lockedGrade)} />}
      {tab === 'landgrab' && (
        <LandGrabPage
          key={activeStudent?.id || 'student'}
          accessToken={auth.access_token}
          studentId={activeStudent?.id}
          userId={auth.user?.id}
        />
      )}
      {tab === 'hanja' && <HanjaPage />}
      {tab === 'wisdom' && <DailyWisdomPage grade={lockedGrade || dailyGrade} />}
      {tab === 'notices' && (
        <NoticesPage notices={notices} loading={noticesLoading} error={noticesError} />
      )}

      <TabBar tab={tab} onTab={setTab} noteCount={notes.length} />
      <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} onGo={goMenu} onLogout={logout} onSwitchStudent={handleSwitchStudent} hasMultipleStudents={(auth.students || []).length > 1} name={name} grade={lockedGrade || dailyGrade} unreadNoticeCount={unreadNoticeCount} hasNotices={notices.length > 0} showVacation={vacationInfo?.has_vacation === true} vacationPending={vacationInfo?.pending === true} canResetRange={canResetTestRange(auth)} onResetRange={handleResetLearningRange} rangeResetting={rangeResetting} />
      <VacationCalendar
        open={vacationOpen}
        grade={lockedGrade || dailyGrade}
        semesters={vacationInfo?.periods || []}
        activeSemester={vacationSemester}
        saving={vacationSaving}
        error={vacationError}
        onSemester={setVacationSemester}
        onClose={() => { setVacationOpen(false); setVacationError('') }}
        onSave={handleSaveVacation}
      />
      {promotionNotice && (
        <div className="promotion-toast" role="status">
          <span>{promotionNotice}</span>
          <button type="button" onClick={() => setPromotionNotice('')} aria-label="닫기">확인</button>
        </div>
      )}
      {notice && <NoticeModal onHideToday={hideNoticeToday} onClose={() => setNotice(false)} />}
    </div>
  )
}
// import { useCallback, useEffect, useState } from 'react'
// import { CORE_N, shuffle, prep, isRight } from './lib/quiz.js'
// import { KEYS, load, save } from './lib/storage.js'
// import { ymd, streakFrom } from './lib/date.js'
// import { dailyQs } from './lib/daily.js'
// import { editionsOf } from './curriculum.js'
// import { SUBJECT_THEME } from './lib/theme.js'
// import AppBar from './components/AppBar.jsx'
// import SideMenu from './components/SideMenu.jsx'
// import TabBar from './components/TabBar.jsx'
// import NotesPage from './components/NotesPage.jsx'
// import RecordsPage from './components/RecordsPage.jsx'
// import WeekPage from './components/WeekPage.jsx'
// import HanjaPage from './components/HanjaPage.jsx'
// import SciencePage from './components/SciencePage.jsx'
// import DailyPage from './components/DailyPage.jsx'
// import LoginPage from './components/LoginPage.jsx'
// import QuizScreen from './components/QuizScreen.jsx'
// import ResultScreen from './components/ResultScreen.jsx'
// import NoticeModal from './components/NoticeModal.jsx'

// const SHOW_NOTICE = false // 안내 팝업 임시 비활성화 (다시 켜려면 true)
// const today = () => new Date().toDateString()

// const SUBJECT_CODE_BY_NAME = {
//   국어: 'kor',
//   통합: 'int',
//   수학: 'math',
//   사회: 'soc',
//   과학: 'sci',
//   도덕: 'eth',
//   영어: 'eng',
// }

// export default function App() {
//   const initialAuth = load(KEYS.auth, null)
//   const initialSettings = initialAuth?.settings || null

//   const [tab, setTab] = useState('learn') // learn | note | rec | week | hanja | sci | daily
//   const [menuOpen, setMenuOpen] = useState(false)
//   const [auth, setAuth] = useState(initialAuth) // 로그인한 사용자 { user, settings }
//   const [, setFocusUnit] = useState(-1)
//   const [subj, setSubj] = useState('kor')
//   const [catSubject, setCatSubject] = useState(initialSettings?.subject || '') // 테마색용
//   const [dailySubject, setDailySubject] = useState('국어')
//   const onCatSel = useCallback((s) => setCatSubject(s.subject), [])
//   const [grade, setGrade] = useState(initialSettings?.grade ? Number(initialSettings.grade) : 1)
//   const [edition, setEdition] = useState('')
//   const [sem, setSem] = useState(initialSettings?.semester ? Number(initialSettings.semester) : 1)
//   const [, setPicked] = useState([])
//   const [run, setRun] = useState(null)
//   const [text, setText] = useState('')
//   const [records, setRecords] = useState(() => load(KEYS.records, []))
//   const [notes, setNotes] = useState(() => load(KEYS.notes, []))
//   const [daily, setDaily] = useState(() => load(KEYS.daily, {}))
//   const [dailyGrade, setDailyGrade] = useState(initialSettings?.grade ? Number(initialSettings.grade) : 1)
//   const [dailySem, setDailySem] = useState(initialSettings?.semester ? Number(initialSettings.semester) : null)
//   const [dailyUnitName, setDailyUnitName] = useState(initialSettings?.unitName || '')
//   const [notice, setNotice] = useState(() => SHOW_NOTICE && load(KEYS.notice, '') !== today())

//   useEffect(() => {
//     const s = auth?.settings
//     if (s?.grade) {
//       const g = Number(s.grade)
//       setGrade(g)
//       setDailyGrade(g)
//     }
//     if (s?.semester) {
//       const sm = Number(s.semester)
//       setSem(sm)
//       setDailySem(sm)
//     }
//     setDailyUnitName(s?.unitName || '')
//   }, [auth])

//   const streak = streakFrom(new Set(Object.keys(daily).map((k) => k.split('|')[0])))
//   const editions = subj === 'eng' ? editionsOf(grade) : []
//   const ed = subj === 'eng' ? (editions.find((e) => e.id === edition) || editions[0] || {}).id : undefined
//   const coreBest = (g, s) =>
//     records
//       .filter((r) => r.subj === subj && r.g === g && r.s === s && r.kind === 'core' && r.ed === ed)
//       .reduce((m, r) => Math.max(m, r.score), -1)
//   const reset = () => {
//     setPicked([])
//     setRun(null)
//     setText('')
//     setFocusUnit(-1)
//   }
//   const pickSubj = (sj) => {
//     setSubj(sj)
//     if (sj === 'eng') {
//       setSem(1)
//       setGrade((g) => (g < 3 ? 3 : g))
//     }
//     reset()
//   }
//   const handleDailySubject = (subjName) => {
//     setDailySubject(subjName)
//     setCatSubject(subjName)
//     setSubj(SUBJECT_CODE_BY_NAME[subjName] || 'kor')
//   }
//   const name = auth ? auth.user : ''
//   const handleLogin = ({ user, settings }) => {
//     const nextSettings = settings
//       ? {
//           ...settings,
//           grade: Number(settings.grade) || 1,
//           semester: settings.semester != null ? Number(settings.semester) : 1,
//           unitName: settings.unitName || '',
//         }
//       : null
//     const a = { user, settings: nextSettings }
//     setAuth(a)
//     save(KEYS.auth, a)
//     if (nextSettings) {
//       setGrade(nextSettings.grade)
//       setSem(nextSettings.semester)
//       setDailyGrade(nextSettings.grade)
//       setDailySem(nextSettings.semester)
//       setDailyUnitName(nextSettings.unitName)
//       setCatSubject(nextSettings.subject || '')
//     } else {
//       setDailySem(null)
//       setDailyUnitName('')
//     }
//     setRun(null)
//     setTab('learn')
//     setMenuOpen(false)
//   }
//   const logout = () => {
//     setAuth(null)
//     save(KEYS.auth, null)
//     setDailySem(null)
//     setDailyUnitName('')
//     setMenuOpen(false)
//     setRun(null)
//     setTab('learn')
//   }
//   const goMenu = (k) => {
//     setTab(k)
//     setMenuOpen(false)
//     window.scrollTo(0, 0)
//   }

//   const begin = (qs, label, kind, retry = false, extra = {}) => {
//     setText('')
//     setRun({
//       qs,
//       i: 0,
//       ans: null,
//       ok: null,
//       score: 0,
//       wrongs: [],
//       finished: false,
//       retry,
//       saved: false,
//       label,
//       kind,
//       ...extra,
//     })
//   }
//   const startDaily = (g, s = dailySem, subjName = dailySubject, uName = dailyUnitName) => {
//     const activeGrade = Number(auth?.settings?.grade ?? g) || 1
//     const activeSem =
//       auth?.settings?.semester != null
//         ? Number(auth.settings.semester)
//         : s != null
//           ? Number(s)
//           : null
//     const activeUnit = auth?.settings?.unitName ?? uName ?? ''
//     const label = `${activeGrade}학년${activeSem ? ` ${activeSem}학기` : ''}${activeUnit ? ` · ${activeUnit}` : subjName ? ` · ${subjName}` : ''}`
//     begin(
//       dailyQs(activeGrade, undefined, activeSem, activeUnit),
//       label,
//       'daily',
//       false,
//       { dgrade: activeGrade, dsem: activeSem, dsubject: subjName, dunitName: activeUnit }
//     )
//   }
//   const startNotes = (list) =>
//     begin(
//       shuffle(list)
//         .slice(0, CORE_N)
//         .map((nt) => ({ ...prep(nt.q, nt.unit), _ctx: { subj: nt.subj, g: nt.g, s: nt.s, ed: nt.ed } })),
//       '오답노트 복습',
//       'note'
//     )

//   const updateNotes = (fn) =>
//     setNotes((p) => {
//       const n = fn(p)
//       save(KEYS.notes, n)
//       return n
//     })
//   const delNote = (key) => updateNotes((p) => p.filter((x) => x.key !== key))
//   const submit = (v) => {
//     const q = run.qs[run.i]
//     const ok = isRight(q, v)
//     const ctx = q._ctx || { subj, g: grade, s: sem, ed }
//     const key = `${ctx.subj}|${ctx.g}|${ctx.s}|${ctx.ed ? ctx.ed + '|' : ''}${q.q}`
//     if (ok) {
//       updateNotes((p) => (p.some((x) => x.key === key) ? p.filter((x) => x.key !== key) : p))
//     } else {
//       updateNotes((p) =>
//         p.some((x) => x.key === key)
//           ? p
//           : [{ key, ...ctx, unit: q.unit, at: Date.now(), q: { t: q.t, q: q.q, o: q.o, a: q.a, e: q.e } }, ...p].slice(0, 300)
//       )
//     }
//     setRun({
//       ...run,
//       ans: v,
//       ok,
//       score: run.score + (ok ? 1 : 0),
//       wrongs: ok ? run.wrongs : [...run.wrongs, q],
//     })
//   }
//   const next = () => {
//     setText('')
//     if (run.i + 1 < run.qs.length) return setRun({ ...run, i: run.i + 1, ans: null, ok: null })
//     let saved = false
//     if (!run.retry && run.kind !== 'note') {
//       const isDaily = run.kind === 'daily'
//       const activeSem = isDaily ? (run.dsem ?? 0) : sem
//       const r = [
//         ...records,
//         {
//           subj,
//           g: isDaily ? run.dgrade : grade,
//           s: activeSem,
//           ed,
//           kind: run.kind,
//           label: run.label,
//           score: run.score,
//           total: run.qs.length,
//           at: Date.now(),
//         },
//       ]
//       setRecords(r)
//       save(KEYS.records, r)
//       saved = true
//       if (isDaily) {
//         const k = activeSem ? `${ymd()}|${run.dgrade}|${activeSem}` : `${ymd()}|${run.dgrade}`
//         const d = {
//           ...daily,
//           [k]: { score: Math.max(daily[k] ? daily[k].score : 0, run.score), total: run.qs.length },
//         }
//         setDaily(d)
//         save(KEYS.daily, d)
//       }
//     }
//     return setRun({ ...run, finished: true, saved })
//   }
//   const quit = () => {
//     if (window.confirm('풀이를 그만할까요? (점수는 저장되지 않아요)')) setRun(null)
//   }
//   const clearAll = () => {
//     if (window.confirm('저장된 점수 기록을 모두 지울까요?')) {
//       setRecords([])
//       save(KEYS.records, [])
//     }
//   }
//   const hideNoticeToday = () => {
//     save(KEYS.notice, today())
//     setNotice(false)
//   }

//   if (!auth) return <LoginPage onLogin={handleLogin} />

//   const runTheme = (run && run.catalogMeta && SUBJECT_THEME[run.catalogMeta.subject]) || subj

//   if (run && !run.finished) {
//     return (
//       <QuizScreen
//         run={run}
//         subj={subj}
//         theme={runTheme}
//         text={text}
//         onText={setText}
//         onSubmit={submit}
//         onNext={next}
//         onQuit={quit}
//       />
//     )
//   }
//   if (run && run.finished) {
//     return (
//       <ResultScreen
//         run={run}
//         subj={subj}
//         theme={runTheme}
//         grade={grade}
//         sem={sem}
//         onRetryWrong={() => begin(shuffle(run.wrongs), run.label, run.kind, true)}
//         onHome={() => setRun(null)}
//       />
//     )
//   }

//   const special = { hanja: '📜 하루한자', sci: '🔬 과학상식', rec: '과목별 학습' }
//   const theme =
//     special[tab] && tab !== 'rec'
//       ? tab
//       : SUBJECT_THEME[dailySubject] || SUBJECT_THEME[catSubject] || subj
//   const lockedGrade = auth.settings?.grade != null ? Number(auth.settings.grade) : undefined
//   const lockedSemester = auth.settings?.semester != null ? Number(auth.settings.semester) : undefined
//   const lockedUnitName = auth.settings?.unitName || ''
//   const showDaily = tab === 'learn' || tab === 'daily'

//   return (
//     <div className="app" data-subject={theme}>
//       <AppBar
//         subj={subj}
//         onSubj={pickSubj}
//         name={name}
//         onName={() => setMenuOpen(true)}
//         onMenu={() => setMenuOpen(true)}
//         hideSubj
//         title={special[tab] || '오늘의 학습'}
//       />

//       {showDaily && (
//         <DailyPage
//           grade={dailyGrade}
//           subject={dailySubject}
//           onSubject={handleDailySubject}
//           onGrade={(g) => {
//             const nextG = Number(g)
//             setDailyGrade(nextG)
//             setGrade(nextG)
//             onCatSel({ subject: '' })
//           }}
//           semester={dailySem}
//           onSemester={(s) => {
//             const nextS = s != null ? Number(s) : null
//             setDailySem(nextS)
//             setSem(nextS || 1)
//           }}
//           unitName={lockedUnitName}
//           onlyGrade={lockedGrade}
//           onlySemester={lockedSemester}
//           daily={daily}
//           streak={streak}
//           onStart={startDaily}
//         />
//       )}
//       {tab === 'note' && <NotesPage subj={subj} notes={notes} onDelete={delNote} onStart={startNotes} />}
//       {tab === 'rec' && (
//         <RecordsPage
//           subj={subj}
//           initialGrade={auth.settings?.grade ? Number(auth.settings.grade) : grade}
//           records={records}
//           coreBest={coreBest}
//           onClear={clearAll}
//         />
//       )}
//       {tab === 'week' && <WeekPage records={records} />}
//       {tab === 'hanja' && <HanjaPage />}
//       {tab === 'sci' && <SciencePage />}

//       <TabBar tab={tab} onTab={setTab} noteCount={notes.length} />
//       <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} onGo={goMenu} onLogout={logout} name={name} />
//       {notice && <NoticeModal onHideToday={hideNoticeToday} onClose={() => setNotice(false)} />}
//     </div>
//   )
// }
// 2차 정상
// import { useCallback, useState } from 'react'
// import { CORE_N, shuffle, prep, isRight } from './lib/quiz.js'
// import { KEYS, load, save } from './lib/storage.js'
// import { ymd, streakFrom } from './lib/date.js'
// import { dailyQs } from './lib/daily.js'
// import { editionsOf } from './curriculum.js'
// import { SUBJECT_THEME } from './lib/theme.js'
// import AppBar from './components/AppBar.jsx'
// import SideMenu from './components/SideMenu.jsx'
// import TabBar from './components/TabBar.jsx'
// import NotesPage from './components/NotesPage.jsx'
// import RecordsPage from './components/RecordsPage.jsx'
// import WeekPage from './components/WeekPage.jsx'
// import HanjaPage from './components/HanjaPage.jsx'
// import SciencePage from './components/SciencePage.jsx'
// import DailyPage from './components/DailyPage.jsx'
// import LoginPage from './components/LoginPage.jsx'
// import QuizScreen from './components/QuizScreen.jsx'
// import ResultScreen from './components/ResultScreen.jsx'
// import NoticeModal from './components/NoticeModal.jsx'

// const SHOW_NOTICE = false // 안내 팝업 임시 비활성화 (다시 켜려면 true)
// const today = () => new Date().toDateString()

// export default function App() {
//   const [tab, setTab] = useState('learn') // learn | note | rec | week | hanja | sci | daily
//   const [menuOpen, setMenuOpen] = useState(false)
//   const [auth, setAuth] = useState(() => load(KEYS.auth, null)) // 로그인한 사용자 { user, settings }
//   const [, setFocusUnit] = useState(-1)
//   const [subj, setSubj] = useState('kor')
//   const [catSubject, setCatSubject] = useState('') // 테마색용
//   const onCatSel = useCallback((s) => setCatSubject(s.subject), [])
//   const [grade, setGrade] = useState(1)
//   const [edition, setEdition] = useState('')
//   const [sem, setSem] = useState(1)
//   const [, setPicked] = useState([])
//   const [run, setRun] = useState(null)
//   const [text, setText] = useState('')
//   const [records, setRecords] = useState(() => load(KEYS.records, []))
//   const [notes, setNotes] = useState(() => load(KEYS.notes, []))
//   const [daily, setDaily] = useState(() => load(KEYS.daily, {}))
//   const [dailyGrade, setDailyGrade] = useState(1)
//   const [dailySem, setDailySem] = useState(null) // null이면 전체 학기, 숫자(1|2)면 해당 학기만
//   const [notice, setNotice] = useState(() => SHOW_NOTICE && load(KEYS.notice, '') !== today())

//   const streak = streakFrom(new Set(Object.keys(daily).map((k) => k.split('|')[0])))
//   const editions = subj === 'eng' ? editionsOf(grade) : []
//   const ed = subj === 'eng' ? (editions.find((e) => e.id === edition) || editions[0] || {}).id : undefined
//   const coreBest = (g, s) =>
//     records
//       .filter((r) => r.subj === subj && r.g === g && r.s === s && r.kind === 'core' && r.ed === ed)
//       .reduce((m, r) => Math.max(m, r.score), -1)
//   const reset = () => {
//     setPicked([])
//     setRun(null)
//     setText('')
//     setFocusUnit(-1)
//   }
//   const pickSubj = (sj) => {
//     setSubj(sj)
//     if (sj === 'eng') {
//       setSem(1)
//       setGrade((g) => (g < 3 ? 3 : g))
//     }
//     reset()
//   }
//   const name = auth ? auth.user : ''
//   const handleLogin = ({ user, settings }) => {
//     const a = { user, settings: settings || null } // settings: 로그인 화면의 ⚙ 설정 (학년·학기·단원)
//     setAuth(a)
//     save(KEYS.auth, a)
//     if (settings) {
//       setGrade(settings.grade)
//       setSem(settings.semester)
//       setDailyGrade(settings.grade)
//       setDailySem(settings.semester)
//       setCatSubject(settings.subject || '')
//     } else {
//       setDailySem(null)
//     }
//     setRun(null)
//     setTab('learn')
//     setMenuOpen(false)
//   }
//   const logout = () => {
//     setAuth(null)
//     save(KEYS.auth, null)
//     setDailySem(null)
//     setMenuOpen(false)
//     setRun(null)
//     setTab('learn')
//   }
//   const goMenu = (k) => {
//     setTab(k)
//     setMenuOpen(false)
//     window.scrollTo(0, 0)
//   }

//   const begin = (qs, label, kind, retry = false, extra = {}) => {
//     setText('')
//     setRun({
//       qs,
//       i: 0,
//       ans: null,
//       ok: null,
//       score: 0,
//       wrongs: [],
//       finished: false,
//       retry,
//       saved: false,
//       label,
//       kind,
//       ...extra,
//     })
//   }
//   const startDaily = (g, s = dailySem) => {
//     const activeSem = auth?.settings?.semester ?? s ?? null
//     begin(
//       dailyQs(g, undefined, activeSem),
//       `${g}학년${activeSem ? ` ${activeSem}학기` : ''}`,
//       'daily',
//       false,
//       { dgrade: g, dsem: activeSem }
//     )
//   }
//   const startNotes = (list) =>
//     begin(
//       shuffle(list)
//         .slice(0, CORE_N)
//         .map((nt) => ({ ...prep(nt.q, nt.unit), _ctx: { subj: nt.subj, g: nt.g, s: nt.s, ed: nt.ed } })),
//       '오답노트 복습',
//       'note'
//     )

//   const updateNotes = (fn) =>
//     setNotes((p) => {
//       const n = fn(p)
//       save(KEYS.notes, n)
//       return n
//     })
//   const delNote = (key) => updateNotes((p) => p.filter((x) => x.key !== key))
//   const submit = (v) => {
//     const q = run.qs[run.i]
//     const ok = isRight(q, v)
//     const ctx = q._ctx || { subj, g: grade, s: sem, ed }
//     const key = `${ctx.subj}|${ctx.g}|${ctx.s}|${ctx.ed ? ctx.ed + '|' : ''}${q.q}`
//     if (ok) {
//       updateNotes((p) => (p.some((x) => x.key === key) ? p.filter((x) => x.key !== key) : p))
//     } else {
//       updateNotes((p) =>
//         p.some((x) => x.key === key)
//           ? p
//           : [{ key, ...ctx, unit: q.unit, at: Date.now(), q: { t: q.t, q: q.q, o: q.o, a: q.a, e: q.e } }, ...p].slice(0, 300)
//       )
//     }
//     setRun({
//       ...run,
//       ans: v,
//       ok,
//       score: run.score + (ok ? 1 : 0),
//       wrongs: ok ? run.wrongs : [...run.wrongs, q],
//     })
//   }
//   const next = () => {
//     setText('')
//     if (run.i + 1 < run.qs.length) return setRun({ ...run, i: run.i + 1, ans: null, ok: null })
//     let saved = false
//     if (!run.retry && run.kind !== 'note') {
//       const isDaily = run.kind === 'daily'
//       const activeSem = isDaily ? (run.dsem ?? 0) : sem
//       const r = [
//         ...records,
//         {
//           subj,
//           g: isDaily ? run.dgrade : grade,
//           s: activeSem,
//           ed,
//           kind: run.kind,
//           label: run.label,
//           score: run.score,
//           total: run.qs.length,
//           at: Date.now(),
//         },
//       ]
//       setRecords(r)
//       save(KEYS.records, r)
//       saved = true
//       if (isDaily) {
//         const k = activeSem ? `${ymd()}|${run.dgrade}|${activeSem}` : `${ymd()}|${run.dgrade}`
//         const d = {
//           ...daily,
//           [k]: { score: Math.max(daily[k] ? daily[k].score : 0, run.score), total: run.qs.length },
//         }
//         setDaily(d)
//         save(KEYS.daily, d)
//       }
//     }
//     return setRun({ ...run, finished: true, saved })
//   }
//   const quit = () => {
//     if (window.confirm('풀이를 그만할까요? (점수는 저장되지 않아요)')) setRun(null)
//   }
//   const clearAll = () => {
//     if (window.confirm('저장된 점수 기록을 모두 지울까요?')) {
//       setRecords([])
//       save(KEYS.records, [])
//     }
//   }
//   const hideNoticeToday = () => {
//     save(KEYS.notice, today())
//     setNotice(false)
//   }

//   if (!auth) return <LoginPage onLogin={handleLogin} />

//   const runTheme = (run && run.catalogMeta && SUBJECT_THEME[run.catalogMeta.subject]) || subj

//   if (run && !run.finished) {
//     return (
//       <QuizScreen
//         run={run}
//         subj={subj}
//         theme={runTheme}
//         text={text}
//         onText={setText}
//         onSubmit={submit}
//         onNext={next}
//         onQuit={quit}
//       />
//     )
//   }
//   if (run && run.finished) {
//     return (
//       <ResultScreen
//         run={run}
//         subj={subj}
//         theme={runTheme}
//         grade={grade}
//         sem={sem}
//         onRetryWrong={() => begin(shuffle(run.wrongs), run.label, run.kind, true)}
//         onHome={() => setRun(null)}
//       />
//     )
//   }

//   const special = { hanja: '📜 하루한자', sci: '🔬 과학상식', rec: '과목별 학습' }
//   const theme = special[tab] && tab !== 'rec' ? tab : (SUBJECT_THEME[catSubject] || subj)
//   const lockedGrade = auth.settings ? auth.settings.grade : undefined
//   const lockedSemester = auth.settings ? auth.settings.semester : undefined
//   const showDaily = tab === 'learn' || tab === 'daily'

//   return (
//     <div className="app" data-subject={theme}>
//       <AppBar
//         subj={subj}
//         onSubj={pickSubj}
//         name={name}
//         onName={() => setMenuOpen(true)}
//         onMenu={() => setMenuOpen(true)}
//         hideSubj
//         title={special[tab] || '오늘의 학습'}
//       />

//       {showDaily && (
//         <DailyPage
//           grade={dailyGrade}
//           onGrade={(g) => {
//             setDailyGrade(g)
//             setGrade(g)
//             onCatSel({ subject: '' })
//           }}
//           semester={dailySem}
//           onSemester={(s) => {
//             setDailySem(s)
//             setSem(s)
//           }}
//           onlyGrade={lockedGrade}
//           onlySemester={lockedSemester}
//           daily={daily}
//           streak={streak}
//           onStart={startDaily}
//         />
//       )}
//       {tab === 'note' && <NotesPage subj={subj} notes={notes} onDelete={delNote} onStart={startNotes} />}
//       {tab === 'rec' && (
//         <RecordsPage
//           subj={subj}
//           initialGrade={auth.settings ? auth.settings.grade : grade}
//           records={records}
//           coreBest={coreBest}
//           onClear={clearAll}
//         />
//       )}
//       {tab === 'week' && <WeekPage records={records} />}
//       {tab === 'hanja' && <HanjaPage />}
//       {tab === 'sci' && <SciencePage />}

//       <TabBar tab={tab} onTab={setTab} noteCount={notes.length} />
//       <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} onGo={goMenu} onLogout={logout} name={name} />
//       {notice && <NoticeModal onHideToday={hideNoticeToday} onClose={() => setNotice(false)} />}
//     </div>
//   )
// }

// import { useCallback, useState } from 'react'
// import { MAX_UNITS, CORE_N, shuffle, prep, isRight, coreQs, unitQs } from './lib/quiz.js'
// import { KEYS, load, save } from './lib/storage.js'
// import { ymd, streakFrom } from './lib/date.js'
// import { dailyQs } from './lib/daily.js'
// import { unitsOf, editionsOf } from './curriculum.js'
// import { SUBJECT_THEME } from './lib/theme.js'
// import AppBar from './components/AppBar.jsx'
// import SideMenu from './components/SideMenu.jsx'
// import TabBar from './components/TabBar.jsx'
// import CatalogLearnPage from './components/CatalogLearnPage.jsx'
// import NotesPage from './components/NotesPage.jsx'
// import RecordsPage from './components/RecordsPage.jsx'
// import WeekPage from './components/WeekPage.jsx'
// import HanjaPage from './components/HanjaPage.jsx'
// import SciencePage from './components/SciencePage.jsx'
// import DailyPage from './components/DailyPage.jsx'
// import LoginPage from './components/LoginPage.jsx'
// import QuizScreen from './components/QuizScreen.jsx'
// import ResultScreen from './components/ResultScreen.jsx'
// import NoticeModal from './components/NoticeModal.jsx'

// const SHOW_PAGE_TITLE = true // 하루한자·과학상식에서 과목 탭 대신 제목을 보여줄지 (false면 빈 칸)
// const SHOW_NOTICE = false // 안내 팝업 임시 비활성화 (다시 켜려면 true)
// const today = () => new Date().toDateString()

// export default function App() {
//   const [tab, setTab] = useState('learn') // learn | note | rec | week | hanja | sci
//   const [menuOpen, setMenuOpen] = useState(false)
//   const [auth, setAuth] = useState(() => load(KEYS.auth, null)) // 로그인한 사용자 { user }
//   const [focusUnit, setFocusUnit] = useState(-1)
//   const [subj, setSubj] = useState('kor')
//   const [catSubject, setCatSubject] = useState('') // 카탈로그에서 고른 과목 이름 (테마색용)
//   const onCatSel = useCallback((s) => setCatSubject(s.subject), [])
//   const [grade, setGrade] = useState(1)
//   const [edition, setEdition] = useState('')
//   const [sem, setSem] = useState(1)
//   const [mode, setMode] = useState('unit')
//   const [picked, setPicked] = useState([])
//   const [run, setRun] = useState(null)
//   const [text, setText] = useState('')
//   const [records, setRecords] = useState(() => load(KEYS.records, []))
//   const [notes, setNotes] = useState(() => load(KEYS.notes, []))
//   const [noteGrade, setNoteGrade] = useState('all')
//   const [daily, setDaily] = useState(() => load(KEYS.daily, {}))
//   const [dailyGrade, setDailyGrade] = useState(1)
//   const [notice, setNotice] = useState(() => SHOW_NOTICE && load(KEYS.notice, '') !== today())

//   const streak = streakFrom(new Set(Object.keys(daily).map((k) => k.split('|')[0])))
//   const editions = subj === 'eng' ? editionsOf(grade) : []
//   const ed = subj === 'eng' ? (editions.find((e) => e.id === edition) || editions[0] || {}).id : undefined
//   const coreBest = (g, s) => records.filter((r) => r.subj === subj && r.g === g && r.s === s && r.kind === 'core' && r.ed === ed).reduce((m, r) => Math.max(m, r.score), -1)
//   const reset = () => { setPicked([]); setRun(null); setText(''); setFocusUnit(-1) }
//   const pickSubj = (sj) => {
//     setSubj(sj)
//     if (sj === 'eng') { setSem(1); setGrade((g) => (g < 3 ? 3 : g)) }
//     reset()
//   }
//   const pickGrade = (g) => { setGrade(g); setDailyGrade(g); setEdition(''); reset() }
//   const pickSem = (s) => { setSem(s); reset() }
//   const pickMode = (m) => { setMode(m); if (m === 'core') setPicked([]) }
//   const toggle = (i) => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : p.length < MAX_UNITS ? [...p, i] : p))
//   const name = auth ? auth.user : ''
//   const handleLogin = ({ user, settings }) => {
//     const a = { user, settings: settings || null } // settings: 로그인 화면의 ⚙ 설정 (학년·학기·과목·단원)
//     setAuth(a); save(KEYS.auth, a)
//     if (settings) { setGrade(settings.grade); setSem(settings.semester); setDailyGrade(settings.grade); setCatSubject(settings.subject) }
//     setRun(null); setTab('learn'); setMenuOpen(false)
//   }
//   const logout = () => { setAuth(null); save(KEYS.auth, null); setMenuOpen(false); setRun(null); setTab('learn') }
//   const goMenu = (k) => { setTab(k); setMenuOpen(false); window.scrollTo(0, 0) }

//   const begin = (qs, label, kind, retry = false, extra = {}) => {
//     setText('')
//     setRun({ qs, i: 0, ans: null, ok: null, score: 0, wrongs: [], finished: false, retry, saved: false, label, kind, ...extra })
//   }
//   const startDaily = (g) => begin(dailyQs(g), `${g}학년`, 'daily', false, { dgrade: g })
//   const startCatalog = (qs, label, meta) => {
//     setGrade(meta.grade)
//     setSem(meta.semester)
//     const subjectKey = ({ '국어': 'kor', '통합': 'mor', '수학': 'math', '사회': 'soc', '과학': 'sci', '도덕': 'eth' })[meta.subject] || 'kor'
//     setSubj(subjectKey)
//     begin(qs, label, 'unit', false, { catalogMeta: meta })
//   }
//   const startCore = () => begin(coreQs(subj, grade, sem, ed), '학기 핵심 문제', 'core')
//   const startUnits = () => {
//     const units = unitsOf(subj, grade, sem, ed)
//     const order = [...picked].sort((a, b) => a - b)
//     begin(order.flatMap((i) => unitQs(subj, grade, sem, i, ed)), order.map((i) => units[i]).join(', '), 'unit')
//   }
//   const startNotes = (list) => begin(
//     shuffle(list).slice(0, CORE_N).map((nt) => ({ ...prep(nt.q, nt.unit), _ctx: { subj: nt.subj, g: nt.g, s: nt.s, ed: nt.ed } })),
//     '오답노트 복습', 'note')

//   const updateNotes = (fn) => setNotes((p) => { const n = fn(p); save(KEYS.notes, n); return n })
//   const delNote = (key) => updateNotes((p) => p.filter((x) => x.key !== key))
//   const submit = (v) => {
//     const q = run.qs[run.i]
//     const ok = isRight(q, v)
//     const ctx = q._ctx || { subj, g: grade, s: sem, ed }
//     const key = `${ctx.subj}|${ctx.g}|${ctx.s}|${ctx.ed ? ctx.ed + '|' : ''}${q.q}`
//     if (ok) updateNotes((p) => (p.some((x) => x.key === key) ? p.filter((x) => x.key !== key) : p))
//     else updateNotes((p) => (p.some((x) => x.key === key) ? p : [{ key, ...ctx, unit: q.unit, at: Date.now(), q: { t: q.t, q: q.q, o: q.o, a: q.a, e: q.e } }, ...p].slice(0, 300)))
//     setRun({ ...run, ans: v, ok, score: run.score + (ok ? 1 : 0), wrongs: ok ? run.wrongs : [...run.wrongs, q] })
//   }
//   const next = () => {
//     setText('')
//     if (run.i + 1 < run.qs.length) return setRun({ ...run, i: run.i + 1, ans: null, ok: null })
//     let saved = false
//     if (!run.retry && run.kind !== 'note') {
//       const isDaily = run.kind === 'daily'
//       const r = [...records, { subj, g: isDaily ? run.dgrade : grade, s: isDaily ? 0 : sem, ed, kind: run.kind, label: run.label, score: run.score, total: run.qs.length, at: Date.now() }]
//       setRecords(r); save(KEYS.records, r); saved = true
//       if (isDaily) {
//         const k = `${ymd()}|${run.dgrade}`
//         const d = { ...daily, [k]: { score: Math.max(daily[k] ? daily[k].score : 0, run.score), total: run.qs.length } }
//         setDaily(d); save(KEYS.daily, d)
//       }
//     }
////     return setRun({
//      ...run,
//      finished: true,
//      saved,
//      dailyCompleteMessage: run.serverBacked && run.qs.length === 20
//        ? `오늘의 ${run.dsubject || dailySubject} 과목 문제는 다 풀었습니다.`
//        : '',
//    })
////   }
//   const quit = () => { if (window.confirm('풀이를 그만할까요? (점수는 저장되지 않아요)')) setRun(null) }
//   const clearAll = () => { if (window.confirm('저장된 점수 기록을 모두 지울까요?')) { setRecords([]); save(KEYS.records, []) } }
//   const hideNoticeToday = () => { save(KEYS.notice, today()); setNotice(false) }

//   if (!auth) return <LoginPage onLogin={handleLogin} />

//   // 문제 풀이·결과 화면의 테마: 카탈로그에서 시작했으면 그 과목 색, 아니면 기존 과목 키
//   const runTheme = (run && run.catalogMeta && SUBJECT_THEME[run.catalogMeta.subject]) || subj

//   if (run && !run.finished) {
//     return <QuizScreen run={run} subj={subj} theme={runTheme} text={text} onText={setText} onSubmit={submit} onNext={next} onQuit={quit} />
//   }
//   if (run && run.finished) {
//     return <ResultScreen run={run} subj={subj} theme={runTheme} grade={grade} sem={sem} onRetryWrong={() => begin(shuffle(run.wrongs), run.label, run.kind, true)} onHome={() => setRun(null)} />
//   }

//   // 하루한자·과학상식은 과목과 별개의 테마색을 쓰고, 상단의 과목 탭 대신 제목을 보여줘요.
//   const special = { hanja: '📜 하루한자', sci: '🔬 과학상식' }
//   const theme = special[tab] ? tab : (SUBJECT_THEME[catSubject] || subj)

//   return (
//     <div className="app" data-subject={theme}>
//       <AppBar subj={subj} onSubj={pickSubj} name={name} onName={() => setMenuOpen(true)} onMenu={() => setMenuOpen(true)} hideSubj title={special[tab] || '단원별 학습'} />

//       {tab === 'learn' && (
//         <CatalogLearnPage initialGrade={grade} initialSemester={sem} lock={auth.settings || null} onStart={startCatalog} onSelectionChange={onCatSel} />
//       )}
//       {tab === 'note' && <NotesPage subj={subj} notes={notes} noteGrade={noteGrade} onNoteGrade={setNoteGrade} onDelete={delNote} onStart={startNotes} />}
//       {tab === 'rec' && <RecordsPage subj={subj} records={records} coreBest={coreBest} onClear={clearAll} />}
//       {tab === 'daily' && <DailyPage grade={dailyGrade} onGrade={setDailyGrade} onlyGrade={auth.settings ? auth.settings.grade : undefined} daily={daily} streak={streak} onStart={startDaily} />}
//       {tab === 'week' && <WeekPage records={records} />}
//       {tab === 'hanja' && <HanjaPage />}
//       {tab === 'sci' && <SciencePage />}

//       <TabBar tab={tab} onTab={setTab} noteCount={notes.length} />
//       <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} onGo={goMenu} onLogout={logout} name={name} />
//       {notice && <NoticeModal onHideToday={hideNoticeToday} onClose={() => setNotice(false)} />}
//     </div>
//   )
// }
