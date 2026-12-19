import {
  answerCandidates,
  buildQuestionPrompt,
  chosungHint,
  modelForGrade,
  normalizeShortBlank,
  normalizeUnitName,
  questionJsonSchema,
  sanitizeSvgMarkup,
  shortRevealHint,
  SHORT_ANSWER_RETRY_NOTE,
  topicTitles as unitTopicTitles,
  unitGroupKey,
  validateQuestionSet,
} from "./question-rules.js";
import { GATE_VERSION, gateQuestions, summarizeRejections } from "./question-gate.js";
import {
  LG_SIZE,
  LG_SUBJECT_LABEL,
  lgAddDays,
  lgDatesBetween,
  lgSeoulIso,
  lgWeekEnd,
  lgGenerateTiles,
  lgPickPersonas,
  lgScoreBoard,
  lgPickAiTile,
  LG_DEMO_OWNER_GRID,
  lgDemoLayoutStars,
} from "./land-grab.js";
import { pickStaticQuestion, pickHanjaQuestion } from "./land-grab-questions.js";
import {
  collectYesterdayWrongReview,
  pickFridayWeeklyReview,
  questionTypeKey,
  seoulWeekdayOf,
  validQuestionRow,
} from "./weekly-review.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...CORS_HEADERS, ...extraHeaders } });
}
function seoulParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value instanceof Date ? value : new Date(value));
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return { year: get("year"), month: get("month"), day: get("day") };
}
function seoulDate() {
  const { year, month, day } = seoulParts();
  return `${year}-${month}-${day}`;
}
function seoulDay(value) {
  const { year, month, day } = seoulParts(value);
  return `${year}-${month}-${day}`;
}
function currentSeoulMonth() {
  const { year, month } = seoulParts();
  return `${year}-${month}`;
}
function normalize(value) {
  return String(value ?? "").replace(/[\s.,!?]/g, "").toLowerCase();
}
function shuffle(values) {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// 주관식 정답 비교용: 공백·유니코드 표기 차이만 정리해 같은 답을 묶습니다.
function shortAnswerKey(row) {
  return String(row?.answer ?? "").normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase();
}

// 주관식은 가능한 한 서로 다른 정답을 먼저 고르고, 중복이 불가피하면 같은 정답이 이웃하지 않게 섞습니다.
function arrangeQuizQuestions(rows) {
  const remaining = shuffle(rows);
  const out = [];
  while (remaining.length) {
    const previous = out[out.length - 1];
    const previousKey = previous && questionTypeKey(previous) === "short" ? shortAnswerKey(previous) : "";
    let index = remaining.findIndex((row) =>
      !(previousKey && questionTypeKey(row) === "short" && shortAnswerKey(row) === previousKey)
    );
    if (index < 0) index = 0;
    out.push(remaining.splice(index, 1)[0]);
  }
  return out;
}
function answerText(q) {
  if (q.t === "c") return `${["①", "②", "③", "④", "⑤"][Number(q.a)] || ""} ${q.o?.[Number(q.a)] || ""}`.trim();
  if (q.t === "ox") return q.a ? "O" : "X";
  return Array.isArray(q.a) ? String(q.a[0] ?? "") : String(q.a ?? "");
}
// 주관식 주 정답이 공백을 뺀 순수 정수/소수일 때만 모바일 숫자 키패드 힌트(im)를 붙입니다.
// 정답 원문은 내려주지 않고 입력 칸의 inputmode만 고르게 하며, 단위·분수·음수·한글·영문 등은 비워 둡니다.
// 허용 답안(acceptable_answers)이 섞여 있어도 주 정답(a[0]) 기준으로 판단합니다.
function shortInputMode(answer) {
  const text = String(answer ?? "").replace(/\s+/g, "");
  if (/^\d+$/.test(text)) return "numeric";
  if (/^\d+\.\d+$/.test(text)) return "decimal";
  return "";
}
// Supabase project URL is a public endpoint, not a secret. Keep the known project URL
// as a safe fallback so a missing Cloudflare variable does not block student requests.
const DEFAULT_SUPABASE_URL = "https://bcrpgtvrvlqfadiqryif.supabase.co";
function supabaseUrl(env) {
  return env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
}
function envCheck(env) {
  // Database-only endpoints use the server-side key; user authentication
  // checks SUPABASE_ANON_KEY separately in authenticate().
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Cloudflare Worker Secret SUPABASE_SERVICE_ROLE_KEY가 등록되지 않았습니다.");
  }
}
async function supabase(env, path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("apikey", env.SUPABASE_SERVICE_ROLE_KEY);
  headers.set("authorization", `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`);
  if (options.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`${supabaseUrl(env)}/rest/v1/${path}`, { ...options, headers });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(`Supabase 오류(${response.status}): ${typeof data === "string" ? data : JSON.stringify(data)}`);
  return data;
}
// Supabase REST는 한 번에 최대 1000행을 돌려줍니다. 넓은 범위를 셀 때는 페이지를 넘겨가며 읽습니다.
async function supabaseAll(env, path, { pageSize = 1000, maxRows = 60000 } = {}) {
  const out = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const separator = path.includes("?") ? "&" : "?";
    const page = await supabase(env, `${path}${separator}limit=${pageSize}&offset=${offset}`);
    if (!Array.isArray(page) || !page.length) break;
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

// 토큰 확인 결과를 짧게 기억하는 자리(Worker 인스턴스 안에서만 유지).
const AUTH_CACHE_TTL_MS = 60 * 1000;
const AUTH_CACHE_MAX = 500;
const authCache = new Map();
async function authenticate(request, env) {
  if (!env.SUPABASE_ANON_KEY) {
    throw new Error("Cloudflare Worker Secret SUPABASE_ANON_KEY가 등록되지 않았습니다.");
  }
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const now = Date.now();
  const cached = authCache.get(token);
  if (cached && cached.until > now) return cached.user;
  if (cached) authCache.delete(token);
  const response = await fetch(`${supabaseUrl(env)}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = await response.json();
  // 앱은 문제를 푸는 동안 같은 토큰으로 채점·오답노트 요청을 연달아 보냅니다.
  // 1분 안의 같은 요청은 방금 확인한 사용자 정보를 그대로 써서 Auth 왕복을 한 번 줄입니다.
  // (토큰 원문을 키로 쓰고, 토큰 만료 시각을 넘기지 않습니다)
  if (user?.id) {
    if (authCache.size >= AUTH_CACHE_MAX) pruneAuthCache(now);
    const expMs = tokenExpiryMs(token);
    const until = expMs ? Math.min(now + AUTH_CACHE_TTL_MS, expMs) : now + AUTH_CACHE_TTL_MS;
    if (until > now) authCache.set(token, { user, until });
  }
  return user;
}
function pruneAuthCache(now) {
  for (const [key, value] of authCache) {
    if (value.until <= now) authCache.delete(key);
  }
  // 만료된 것이 없는데도 가득 찼다면 오래된 것부터 버려 메모리를 지킵니다.
  for (const key of authCache.keys()) {
    if (authCache.size < AUTH_CACHE_MAX * 0.8) break;
    authCache.delete(key);
  }
}
// JWT의 exp(초)를 서명 확인 없이 읽습니다. 캐시 수명을 줄이는 데만 씁니다.
function tokenClaims(token) {
  try {
    const payload = String(token || "").split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded));
    return claims && typeof claims === "object" ? claims : null;
  } catch {
    return null;
  }
}
function tokenExpiryMs(token) {
  const claims = tokenClaims(token);
  return Number(claims?.exp) > 0 ? Number(claims.exp) * 1000 : 0;
}
async function getOwnedStudent(body, user, env) {
  const studentId = String(body.student_id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(studentId)) return null;
  const rows = await supabase(env, `student_profiles?select=id,display_name,school_name,grade,is_primary&id=eq.${studentId}&guardian_user_id=eq.${user.id}&limit=1`);
  return rows?.[0] || null;
}

// 오답노트 키는 브라우저(localStorage)와 같은 규칙을 씁니다: 과목|학년|학기|(판본|)문제
function wrongNoteKey({ subj, g, s, ed, question }) {
  return `${subj}|${g}|${s}|${ed ? ed + "|" : ""}${question}`;
}
function wrongNoteRow(ctx, question) {
  return {
    subject: ctx.subj || null,
    grade: Number(ctx.g) || null,
    semester: ctx.s == null || ctx.s === "" ? null : Number(ctx.s),
    edition: ctx.ed || null,
    unit: question.unit || null,
    question: {
      t: question.t,
      q: question.q,
      ...(question.o ? { o: question.o } : {}),
      a: question.a,
      e: question.e || "",
    },
  };
}
// 채점 결과를 오답노트에 반영합니다. 틀리면 upsert, 맞히면 삭제.
// 오답노트 저장 실패가 이미 저장된 답안 응답을 막지 않도록 호출부에서 감쌉니다.
async function syncWrongNoteFromAnswer(env, userId, studentId, ctx, question, isCorrect) {
  if (!ctx?.subj || question?.q == null) return;
  const key = wrongNoteKey({ subj: ctx.subj, g: ctx.g, s: ctx.s, ed: ctx.ed, question: question.q });
  if (isCorrect) {
    await supabase(env,
      `student_wrong_notes?user_id=eq.${userId}&student_id=eq.${studentId}&note_key=eq.${encodeURIComponent(key)}`,
      { method: "DELETE", headers: { Prefer: "return=minimal" } });
    return;
  }
  await supabase(env, "student_wrong_notes?on_conflict=user_id,student_id,note_key", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: userId,
      student_id: studentId,
      note_key: key,
      ...wrongNoteRow(ctx, question),
      updated_at: new Date().toISOString(),
    }),
  });
}

async function getStudentQuizPlan(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  // 기기에 남아 있는 학년이 서버 자녀 정보와 다를 수 있습니다(방학이 끝나 학년이 올라간 경우).
  // 계획은 언제나 자녀의 실제 학년으로 계산하고, 달라졌으면 plan이 grade_changed로 알려 줍니다.
  const grade = Number(student.grade);
  if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년 값이 올바르지 않습니다." }, 400);
  const subject = String(body.subject || "").trim();
  if (!subject) return json({ error: "과목을 선택해 주세요." }, 400);
  const semester = body.semester == null || body.semester === "" ? null : Number(body.semester);
  if (semester !== null && ![1, 2].includes(semester)) return json({ error: "학기 값이 올바르지 않습니다." }, 400);
  const plan = await getQuizPlan(env, user.id, student.id, grade, subject, semester);
  if (!plan?.ok) {
    const messages = {
      subscription_inactive: "유효한 이용권이 없습니다. 관리자에게 이용권 등록을 요청해 주세요.",
      grade_not_assigned: "관리자가 학습 허용 학년을 아직 지정하지 않았습니다. 관리자에게 문의해 주세요.",
      grade_mismatch: `이 계정은 ${plan?.allowed_grade}학년 학습만 이용할 수 있습니다.`,
    };
    return json({ error: messages[plan?.reason] || "학습 정보를 확인하지 못했습니다." }, 403);
  }
  return json(plan);
}

// ── 기록 페이지: 현재 학년·학기의 일반 학습·단원평가·방학 총복습 기록 ──────────
// 학기 탭은 학생이 학습 범위에서 처음 고른 학기 하나만 보여 주고, 기록은 기기에 저장된
// 값이 아니라 서버 세션(student_quiz_sessions)과 단원 진도(student_unit_progress)에서
// 현재 학년·학기 기준으로 모아 줍니다. 방학이 끝나면 학습 범위가 다음 학기로 옮겨지므로
// 학기도 함께 새 학기로 따라갑니다.
async function getStudentRecords(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const grade = Number(student.grade);
  if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년 정보를 확인할 수 없습니다." }, 400);

  let rangeRows = [];
  let sessionRows = [];
  let progressRows = [];
  try {
    [rangeRows, sessionRows, progressRows] = await Promise.all([
      supabase(env, `student_learning_ranges?select=grade,semester,subject,updated_at&user_id=eq.${user.id}&student_id=eq.${student.id}&order=updated_at.desc`),
      supabase(env, `student_quiz_sessions?select=id,grade,semester,subject,kind,topic_name,unit_key,unit_name,correct_count,current_index,created_at&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}&current_index=eq.20&order=created_at.asc&limit=1000`),
      supabase(env, `student_unit_progress?select=unit_key,unit_name,subject,semester,sets_done,sets_required,review_started_at,review_expires_at,review_done_at,review_missed_at,review_score,review_total&student_id=eq.${student.id}&grade=eq.${grade}&order=semester.asc,unit_key.asc`).catch(() => []),
    ]);
  } catch (error) {
    console.error("Student records lookup failed:", error);
    return json({ error: "학습 기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }

  // 과목별 현재 학기: 학생이 학습 범위에서 고른 학기(방학이 끝나면 다음 학기로 옮겨집니다).
  // 범위가 없는 과목은 가장 최근에 고른 범위의 학기 → 3~8월 1학기 / 그 밖 2학기 순으로 정합니다.
  const semesters = {};
  let primarySemester = null;
  for (const row of rangeRows || []) {
    const semester = Number(row.semester);
    if (![1, 2].includes(semester)) continue;
    const subject = String(row.subject || "").trim();
    if (!subject || semesters[subject]) continue;
    semesters[subject] = semester;
    if (primarySemester === null) primarySemester = semester;
  }
  if (primarySemester === null) {
    const month = Number(seoulParts().month);
    primarySemester = month >= 3 && month <= 8 ? 1 : 2;
  }

  const records = (sessionRows || []).map((row) => {
    const kind = row.kind === "unit_review" || row.kind === "vacation_review" ? row.kind : "daily";
    const subject = String(row.subject || "").trim();
    const semester = Number(row.semester) || 1;
    const unitName = String(row.unit_name || "").trim();
    const topicName = String(row.topic_name || "").trim();
    const season = semester === 1 ? "여름방학 총복습" : "겨울방학 총복습";
    const label = kind === "unit_review"
      ? `${unitName || "단원"} 단원평가`
      : kind === "vacation_review"
        ? season
        : [subject, unitName, topicName].filter(Boolean).join(" · ") || "오늘의 학습";
    return {
      sessionId: row.id,
      subj: SUBJECT_CODE_BY_NAME[subject] || "kor",
      subject,
      g: grade,
      s: semester,
      kind,
      unitKey: row.unit_key == null ? null : String(row.unit_key),
      unitName: unitName || null,
      topicName: topicName || null,
      label,
      score: Number(row.correct_count) || 0,
      total: 20,
      at: new Date(row.created_at).getTime() || 0,
      createdAt: row.created_at || null,
    };
  });

  const progress = (progressRows || []).map((row) => ({
    unitKey: row.unit_key == null ? null : String(row.unit_key),
    unitName: row.unit_name || "",
    subject: row.subject || "",
    subj: SUBJECT_CODE_BY_NAME[row.subject] || "kor",
    semester: Number(row.semester) || 1,
    setsDone: Number(row.sets_done) || 0,
    setsRequired: Number(row.sets_required) || 5,
    reviewStatus: row.review_done_at ? "done" : row.review_missed_at ? "missed" : row.review_started_at ? "open" : "none",
    reviewDoneAt: row.review_done_at || null,
    reviewScore: row.review_score == null ? null : Number(row.review_score),
    reviewTotal: row.review_total == null ? null : Number(row.review_total),
  }));

  return json({ ok: true, grade, semester: primarySemester, semesters, records, progress });
}

// ── 방학 기간 ────────────────────────────────────────────────────────────
// 메뉴의 「방학」 배지와 달력이 쓰는 현황입니다. 한 학기가 끝난 과목이 있는지와,
// 그 학기의 방학 기간이 저장되어 있는지를 함께 돌려줍니다.
async function getStudentVacation(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const grade = Number(student.grade);
  if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년 값이 올바르지 않습니다." }, 400);
  const overview = await supabase(env, "rpc/get_student_vacation_overview", {
    method: "POST",
    body: JSON.stringify({ p_user_id: user.id, p_student_id: student.id, p_grade: grade }),
  });
  if (!overview?.ok) {
    const messages = {
      grade_mismatch: `이 계정은 ${overview?.allowed_grade}학년 학습만 이용할 수 있습니다.`,
      not_found: "학습할 자녀를 선택해 주세요.",
    };
    return json({ error: messages[overview?.reason] || "방학 정보를 확인하지 못했습니다." }, 403);
  }
  return json(overview);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
async function saveStudentVacation(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const grade = Number(student.grade);
  const semester = Number(body.semester);
  if (![1, 2].includes(semester)) return json({ error: "학기 값이 올바르지 않습니다." }, 400);
  const startDate = String(body.start_date || "").trim();
  const endDate = String(body.end_date || "").trim();
  if (!DATE_ONLY.test(startDate) || !DATE_ONLY.test(endDate)) {
    return json({ error: "달력에서 방학 시작일과 종료일을 선택해 주세요." }, 400);
  }
  if (endDate < startDate) return json({ error: "종료일은 시작일보다 빠를 수 없습니다." }, 400);

  const saved = await supabase(env, "rpc/set_student_vacation_period", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: user.id, p_student_id: student.id, p_grade: grade,
      p_semester: semester, p_start_date: startDate, p_end_date: endDate,
    }),
  });
  if (!saved?.ok) {
    const messages = {
      invalid_range: "방학 기간이 올바르지 않습니다. 시작일과 종료일을 다시 확인해 주세요.",
      invalid_semester: "학기 값이 올바르지 않습니다.",
      grade_mismatch: `이 계정은 ${saved?.allowed_grade}학년 학습만 이용할 수 있습니다.`,
      not_found: "학습할 자녀를 선택해 주세요.",
    };
    return json({ error: messages[saved?.reason] || "방학 기간을 저장하지 못했습니다." }, 400);
  }

  const overview = await supabase(env, "rpc/get_student_vacation_overview", {
    method: "POST",
    body: JSON.stringify({ p_user_id: user.id, p_student_id: student.id, p_grade: grade }),
  });
  return json({ saved, overview: overview?.ok ? overview : null });
}

async function getStudentCatalog(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  // 학년은 자녀 정보를 따릅니다(기기에 남은 예전 학년으로 단원 목록이 비지 않게).
  const grade = Number(student.grade);
  const semester = body.semester == null || body.semester === "" ? null : Number(body.semester);
  const subject = String(body.subject || "").trim();
  if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년 값이 올바르지 않습니다." }, 400);
  if (semester !== null && ![1, 2].includes(semester)) return json({ error: "학기 값이 올바르지 않습니다." }, 400);
  if (!subject) return json({ error: "과목을 선택해 주세요." }, 400);
  const context = await supabase(env, "rpc/get_student_quiz_context", {
    method: "POST",
    body: JSON.stringify({ p_user_id: user.id, p_student_id: student.id, p_grade: grade, p_semester: semester, p_subject: subject }),
  });
  if (!context?.ok) {
    const messages = {
      subscription_inactive: "유효한 이용권이 없습니다. 관리자에게 이용권 등록을 요청해 주세요.",
      grade_not_assigned: "관리자가 학습 허용 학년을 아직 지정하지 않았습니다. 관리자에게 문의해 주세요.",
      grade_mismatch: `이 계정은 ${context.allowed_grade}학년 학습만 이용할 수 있습니다.`,
    };
    return json({ error: messages[context?.reason] || "학습 정보를 확인하지 못했습니다." }, 403);
  }
  const allowed = Array.isArray(context.units) ? context.units : [];
  if (!allowed.length) return json({ units: [] });
  const ids = allowed.map((unit) => unit.id);
  const [detailRows, questionRows] = await Promise.all([
    supabase(env, `textbook_units?select=id,detailed_topics&id=in.(${ids.join(",")})`),
    // 같은 단원명을 여러 출판사가 갖고 있을 때, 화면은 문제가 실제로 준비된 단원을 대표로 보여 줍니다.
    supabase(env, `questions?select=unit_id&unit_id=in.(${ids.join(",")})&limit=5000`),
  ]);
  const details = new Map((detailRows || []).map((row) => [String(row.id), row.detailed_topics || []]));
  const questionCounts = new Map();
  for (const row of questionRows || []) {
    const key = String(row.unit_id);
    questionCounts.set(key, (questionCounts.get(key) || 0) + 1);
  }
  return json({
    units: allowed.map((unit) => ({
      ...unit,
      detailed_topics: details.get(String(unit.id)) || [],
      question_count: questionCounts.get(String(unit.id)) || 0,
    })),
  });
}

function mondayOfSeoulWeek() {
  const [year, month, day] = seoulDate().split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function topicTitles(unit) {
  const topics = (Array.isArray(unit?.detailed_topics) ? unit.detailed_topics : [])
    .map((item) => ({ title: String(item?.topic_title || "").trim(), order: Number(item?.topic_order) || 0 }))
    .filter((item) => item.title)
    .sort((a, b) => a.order - b.order)
    .map((item) => item.title);
  return topics.length ? topics : [String(unit?.unit_name || "").trim()].filter(Boolean);
}

async function advanceWeeklyRange(row, weekStart, env) {
  // 단원 진도(하루 세트 → 단원평가 → 다음 단원)는 get_student_quiz_plan이 이끕니다.
  // 주가 바뀌면 '이번 주 학습 범위는 한 번만 바꿀 수 있다'는 잠금만 풀어 줍니다.
  return { ...row, week_start: weekStart, updated_at: new Date().toISOString() };
}

async function getStudentLearningRanges(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const grade = Number(body.grade);
  if (grade !== Number(student.grade)) return json({ error: "선택한 자녀의 학년 정보와 일치하지 않습니다." }, 403);
  if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년 값이 올바르지 않습니다." }, 400);
  const weekStart = mondayOfSeoulWeek();
  const rows = await supabase(env,
    `student_learning_ranges?select=grade,semester,subject,unit_id,topic_name,week_start,updated_at&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}`);
  const updated = [];
  for (const row of rows || []) {
    const next = row.week_start < weekStart
      ? await advanceWeeklyRange(row, weekStart, env)
      : row;
    if (next !== row) {
      await supabase(env, "student_learning_ranges?on_conflict=student_id,subject", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ ...next, user_id: user.id, student_id: student.id }),
      });
    }
    updated.push(next);
  }
  return json({ week_start: weekStart, ranges: updated });
}

async function saveStudentLearningRange(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const grade = Number(body.grade);
  if (grade !== Number(student.grade)) return json({ error: "선택한 자녀의 학년 정보와 일치하지 않습니다." }, 403);
  const semester = Number(body.semester);
  const subject = String(body.subject || "").trim();
  const unitId = Number(body.unit_id);
  const topicName = String(body.topic_name || "").trim();
  if (![1, 2, 3, 4, 5, 6].includes(grade) || ![1, 2].includes(semester) || !subject || !Number.isInteger(unitId) || !topicName) {
    return json({ error: "학년·학기·과목·단원·장을 확인해 주세요." }, 400);
  }
  const weekStart = mondayOfSeoulWeek();
  const existing = await supabase(env,
    `student_learning_ranges?select=grade,semester,subject,unit_id,topic_name,week_start,updated_at&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}&subject=eq.${encodeURIComponent(subject)}&limit=1`);
  if (existing?.[0]) {
    const savedRange = existing[0];
    // 이번 주에 이미 정한 범위는 바꿀 수 없고, 지난주 범위는 이번 주에 한 번 바꿀 수 있습니다.
    if (savedRange.week_start >= weekStart) {
      return json({ error: "이번 주 학습 범위는 이미 저장되어 변경할 수 없습니다.", locked: true }, 409);
    }
  }
  const units = await supabase(env,
    `textbook_units?select=id,unit_name,detailed_topics&id=eq.${unitId}&grade=eq.${grade}&semester=eq.${semester}&subject=eq.${encodeURIComponent(subject)}&limit=1`);
  const unit = units?.[0];
  if (!unit) return json({ error: "선택한 단원을 확인할 수 없습니다." }, 400);
  if (!topicTitles(unit).includes(topicName)) return json({ error: "선택한 장이 해당 단원에 포함되어 있지 않습니다." }, 400);
  const saved = await supabase(env, "student_learning_ranges?on_conflict=student_id,subject", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      user_id: user.id, student_id: student.id, grade, semester, subject, unit_id: unitId,
      topic_name: topicName, week_start: weekStart, updated_at: new Date().toISOString(),
    }),
  });
  return json({ ok: true, range: saved?.[0] || null, week_start: weekStart });
}

// ── 테스트 계정(test0101~test0602) 전용: 단원·장 리셋 ─────────────────────────
// 테스트 계정이 '이번 주 학습 범위는 한 번만 변경' 잠금을 기다리지 않고 다시 단원·장을
// 고를 수 있도록, 그 자녀의 학습 범위·오늘 푼 세션·단원 진도만 지웁니다.
// 지난 날짜에 푼 세션(기록 페이지)과 오답노트는 그대로 두어 학습 기록을 보존합니다.
const RANGE_RESET_LOGIN_IDS = /^test0[1-6]0[12]$/;
function canResetStudentRange(user) {
  const loginId = String(user?.user_metadata?.login_id || "").trim().toLowerCase();
  if (RANGE_RESET_LOGIN_IDS.test(loginId)) return true;
  // 로그인 아이디 메타데이터가 비어 있는 예전 계정은 테스트 계정 이메일(test0101@step20.test)로 확인합니다.
  const email = String(user?.email || "").trim().toLowerCase();
  const local = email.endsWith("@step20.test") ? email.slice(0, -"@step20.test".length) : "";
  return RANGE_RESET_LOGIN_IDS.test(local);
}
async function resetStudentLearningRange(body, user, env) {
  // 화면에서 버튼을 숨겨도 서버에서 반드시 다시 확인합니다. 다른 계정이 부르면 403으로 거절합니다.
  if (!canResetStudentRange(user)) {
    return json({ error: "테스트 계정(test0101~test0602)에서만 사용할 수 있습니다." }, 403);
  }
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const scope = `user_id=eq.${user.id}&student_id=eq.${student.id}`;
  const todayStart = encodeURIComponent(`${seoulDate()}T00:00:00+09:00`);
  try {
    const [ranges, sessions, progress] = await Promise.all([
      supabase(env, `student_learning_ranges?${scope}&select=student_id`, { method: "DELETE", headers: { Prefer: "return=representation" } }),
      supabase(env, `student_quiz_sessions?${scope}&created_at=gte.${todayStart}&select=id`, { method: "DELETE", headers: { Prefer: "return=representation" } }),
      supabase(env, `student_unit_progress?student_id=eq.${student.id}&select=student_id`, { method: "DELETE", headers: { Prefer: "return=representation" } }),
    ]);
    return json({
      ok: true,
      student_id: student.id,
      cleared: {
        ranges: Array.isArray(ranges) ? ranges.length : 0,
        sessions: Array.isArray(sessions) ? sessions.length : 0,
        progress: Array.isArray(progress) ? progress.length : 0,
      },
    });
  } catch (error) {
    console.error("Test range reset failed:", error);
    return json({ error: "단원·장을 리셋하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 출판사만 다른 단원 묶기 · 시각자료 붙이기 ─────────────────────────────
// 같은 학년·학기·과목에서 단원명이 같으면 출판사만 다르고 내용이 같은 단원이다.
// 문제는 대표 단원에 한 번만 만들고, 어떤 출판사를 고른 학생에게도 같은 문제를 내보낸다.
async function unitGroupMemberIds(env, unit) {
  const ownId = Number(unit.id);
  try {
    const rows = await supabase(env,
      `textbook_units?select=id,grade,semester,subject,unit_name&grade=eq.${Number(unit.grade)}&semester=eq.${Number(unit.semester)}&subject=eq.${encodeURIComponent(unit.subject)}&limit=200`);
    const key = unitGroupKey(unit);
    const ids = (rows || [])
      .filter((row) => unitGroupKey(row) === key)
      .map((row) => Number(row.id))
      .filter((id) => Number.isFinite(id));
    return ids.length ? ids : [ownId];
  } catch (error) {
    console.error("Unit group lookup failed:", error);
    return [ownId];
  }
}
// 세션에 담긴 문제가 모두 이번 학습 범위(단원 묶음) 안에 있는지 확인합니다.
function sameUnitGroup(sessionUnitIds, groupIds) {
  const saved = [...sessionUnitIds].filter((id) => Number.isFinite(id));
  if (!saved.length) return false;
  return saved.every((id) => groupIds.has(Number(id)));
}
// 화~목에 끼워 넣은 '어제 틀린 문제 복습'은 어제 배운 다른 단원 문제일 수 있습니다.
// 복습 문항은 오늘 학습 범위를 판단할 때 빼고, 나머지 신규 문항이 모두 이번 단원 묶음에
// 속하는지로 완료·이어풀기 세션을 찾습니다.
function sessionGroupUnitIds(questions) {
  return new Set((questions || [])
    .filter((question) => question && question.is_yesterday_review !== true)
    .map((question) => Number(question._unit_id)));
}
// 그림·SVG·허용 복수 정답은 세션을 만들 때 필요한 문제에만 따로 읽어 옵니다.
// (DB 컬럼이 아직 없는 환경에서도 학습이 막히지 않도록 실패는 빈 값으로 처리합니다.)
async function questionExtrasById(env, rows) {
  const ids = [...new Set((rows || []).map((row) => Number(row.id)).filter((id) => Number.isFinite(id)))];
  if (!ids.length) return new Map();
  try {
    const extras = await supabase(env,
      `questions?select=id,image_url,image_alt,svg_markup,acceptable_answers&id=in.(${ids.join(",")})`);
    return new Map((extras || []).map((row) => [String(row.id), row]));
  } catch (error) {
    console.error("Question visual lookup failed:", error);
    return new Map();
  }
}

// ── 단원평가 · 방학 총복습 ────────────────────────────────────────────────
// 학생이 단원의 예정 세트(보통 5세트)를 모두 마치면 7일 동안 단원평가가 열리고,
// 단원평가를 마치거나 7일이 지나면 다음 단원으로 넘어갑니다. 한 학기의 모든 단원이
// 끝나면 여름방학/겨울방학 총복습이 됩니다. 진도 계산은 DB 함수(get_student_quiz_plan)가 맡습니다.
const SUBJECT_CODE_BY_NAME = { "국어": "kor", "수학": "math", "통합": "mor", "도덕": "mor", "사회": "soc", "과학": "sci" };
const DIFFICULTY_WEIGHT = { "최상": 1.5, "어려움": 1.3, "보통": 1.1, "쉬움": 1.0 };
// 단원·주제 키는 숫자(단원 번호)면 숫자 순, 글자면 사전 순으로 고정합니다.
// 뽑기 순서가 요청마다 달라지지 않게 항상 같은 순서를 씁니다.
function compareBucketKey(a, b) {
  const textA = String(a);
  const textB = String(b);
  const numA = textA.trim() === "" ? NaN : Number(textA);
  const numB = textB.trim() === "" ? NaN : Number(textB);
  const aIsNum = Number.isFinite(numA);
  const bIsNum = Number.isFinite(numB);
  if (aIsNum && bIsNum) return numA - numB;
  if (aIsNum) return -1;
  if (bIsNum) return 1;
  return textA.localeCompare(textB, "ko", { numeric: true });
}

async function getQuizPlan(env, userId, studentId, grade, subject, semester) {
  return supabase(env, "rpc/get_student_quiz_plan", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: userId, p_student_id: studentId, p_grade: grade,
      p_subject: subject, p_semester: semester,
    }),
  });
}

async function recordQuizCompletion(env, sessionId, userId) {
  try {
    return await supabase(env, "rpc/record_quiz_completion", {
      method: "POST",
      body: JSON.stringify({ p_session_id: sessionId, p_user_id: userId }),
    });
  } catch (error) {
    console.error("Quiz completion record failed:", error);
    return null;
  }
}

// 단원평가·방학 총복습 20문제: 이 학생이 많이 틀린 문제 → 전체 학생 오답률 → 어려운 문제 순으로
// 점수를 매기고, 5지선다 7 · OX 7 · 주관식 6의 균형을 지키며 주제(단원)를 고루 섞습니다.
async function pickReviewQuestions(env, rows, { studentId, count = 20, groupOf }) {
  const ids = [...new Set(rows.map((row) => Number(row.id)).filter((id) => Number.isFinite(id)))];
  if (!ids.length) return [];
  const [globalRows, studentRows] = await Promise.all([
    supabase(env, `question_stats?select=question_id,attempts,wrongs&question_id=in.(${ids.join(",")})`).catch(() => []),
    supabase(env, `student_question_stats?select=question_id,attempts,wrongs&student_id=eq.${studentId}&question_id=in.(${ids.join(",")})`).catch(() => []),
  ]);
  const globalStats = new Map((globalRows || []).map((row) => [String(row.question_id), row]));
  const studentStats = new Map((studentRows || []).map((row) => [String(row.question_id), row]));
  const scoreOf = (row) => {
    const mine = studentStats.get(String(row.id));
    const all = globalStats.get(String(row.id));
    const myRatio = mine && Number(mine.attempts) > 0 ? Number(mine.wrongs) / Number(mine.attempts) : 0;
    const allRatio = all && Number(all.attempts) > 0 ? Number(all.wrongs) / Number(all.attempts) : 0;
    const weight = DIFFICULTY_WEIGHT[row.difficulty] || 1.0;
    const wrongBonus = mine ? Math.min(Number(mine.wrongs) || 0, 5) * 0.2 : 0;
    const seenBonus = mine ? Math.min(Number(mine.attempts) || 0, 4) * 0.08 : 0;
    return myRatio * 3 + allRatio * 2 + wrongBonus + seenBonus + (weight - 1);
  };
  const typeOf = (row) => questionTypeKey(row);
  const groupKey = (row) => (groupOf ? groupOf(row) : String(row.unit_id));

  // 버킷(단원·주제) 순서는 유형과 상관없이 문제 풀 전체로 한 번만 정합니다.
  // 유형마다 자기 목록의 등장 순서로 버킷을 만들면 유형끼리 순서가 달라져 회전이 어긋납니다.
  const bucketKeys = [...new Set(rows.map(groupKey))].sort(compareBucketKey);

  // 주제·단원을 번갈아 가며 뽑아 한 곳에 몰리지 않게 합니다.
  // startIndex는 유형별로 이어 받는 회전 커서입니다. 유형마다 0에서 다시 시작하면
  // 버킷 수가 유형 쿼터(7·7·6)보다 많을 때 뒤쪽 단원이 통째로 0문제가 되고,
  // 6단원처럼 적을 때는 여분이 같은 단원에 몰립니다.
  // (8단원 → 3·3·3·3·2·2·2·2, 6단원 → 4·4·3·3·3·3, 4단원 → 5·5·5·5)
  const takeSpread = (list, n, pickedIds, startIndex = 0) => {
    const buckets = new Map();
    for (const row of list) {
      if (pickedIds.has(String(row.id))) continue;
      const key = groupKey(row);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(row);
    }
    const out = [];
    const total = bucketKeys.length;
    if (!total || n <= 0) return { picked: out, next: 0 };
    let pos = ((startIndex % total) + total) % total;
    let next = pos;
    let round = 0;
    while (out.length < n && round < 50) {
      let added = false;
      for (let step = 0; step < total && out.length < n; step += 1) {
        const row = buckets.get(bucketKeys[pos])?.shift();
        if (row) {
          out.push(row);
          pickedIds.add(String(row.id));
          next = (pos + 1) % total;
          added = true;
        }
        pos = (pos + 1) % total;
      }
      round += 1;
      if (!added) break;
    }
    return { picked: out, next };
  };

  const byType = { choice: [], ox: [], short: [] };
  for (const row of rows) byType[typeOf(row)]?.push(row);
  for (const list of Object.values(byType)) list.sort((a, b) => scoreOf(b) - scoreOf(a));

  // 주관식은 정답이 서로 다른 문제를 우선 후보로 분리합니다.
  // 서로 다른 정답만으로 목표 수량을 채우지 못할 때에만 같은 정답 문제를 보충합니다.
  const uniqueShort = [];
  const repeatedShort = [];
  const seenShortAnswers = new Set();
  for (const row of byType.short) {
    const key = shortAnswerKey(row);
    if (!key || seenShortAnswers.has(key)) repeatedShort.push(row);
    else {
      seenShortAnswers.add(key);
      uniqueShort.push(row);
    }
  }

  const picked = [];
  const pickedIds = new Set();
  const quota = { choice: 7, ox: 7, short: 6 };
  // 회전 커서를 유형에서 유형으로 넘겨, 20문제 전체가 단원을 한 바퀴 돌며 채워지게 합니다.
  let cursor = 0;
  for (const type of ["choice", "ox"]) {
    const taken = takeSpread(byType[type], quota[type], pickedIds, cursor);
    picked.push(...taken.picked);
    cursor = taken.next;
  }
  const uniqueTaken = takeSpread(uniqueShort, quota.short, pickedIds, cursor);
  picked.push(...uniqueTaken.picked);
  cursor = uniqueTaken.next;
  if (uniqueTaken.picked.length < quota.short) {
    const repeatedTaken = takeSpread(repeatedShort, quota.short - uniqueTaken.picked.length, pickedIds, cursor);
    picked.push(...repeatedTaken.picked);
    cursor = repeatedTaken.next;
  }
  if (picked.length < count) {
    const rest = [...rows].filter((row) => !pickedIds.has(String(row.id))).sort((a, b) => scoreOf(b) - scoreOf(a));
    for (const row of rest) {
      if (picked.length >= count) break;
      if (pickedIds.has(String(row.id))) continue;
      picked.push(row);
      pickedIds.add(String(row.id));
    }
  }
  return arrangeQuizQuestions(picked).slice(0, count);
}

async function startReviewQuiz({ user, env, student, grade, semester, subject, units, mode }) {
  const plan = await getQuizPlan(env, user.id, student.id, grade, subject, semester);
  if (!plan?.ok) {
    const messages = {
      subscription_inactive: "유효한 이용권이 없습니다. 관리자에게 이용권 등록을 요청해 주세요.",
      grade_not_assigned: "관리자가 학습 허용 학년을 아직 지정하지 않았습니다. 관리자에게 문의해 주세요.",
      grade_mismatch: `이 계정은 ${plan?.allowed_grade}학년 학습만 이용할 수 있습니다.`,
    };
    return json({ error: messages[plan?.reason] || "학습 정보를 확인하지 못했습니다." }, 403);
  }
  const nowIso = encodeURIComponent(new Date().toISOString());
  let unitIds = [];
  let unitKey = null;
  let unitName = "";
  let kind = mode;
  let label = "";

  if (mode === "unit_review") {
    if (plan.state !== "unit_review" || !plan.review?.key) {
      return json({ error: "지금은 단원평가 기간이 아닙니다. 오늘의 학습을 다시 확인해 주세요.", stale: true }, 409);
    }
    unitKey = String(plan.review.key);
    unitName = String(plan.review.unit_name || "");
    label = `${unitName} 단원평가`;
    const selected = units.filter((unit) => String(unit.unit_number) === unitKey);
    if (!selected.length) return json({ error: "단원평가를 준비할 단원을 찾지 못했습니다." }, 404);
    const groupIdSets = await Promise.all(selected.map((unit) => unitGroupMemberIds(env, unit)));
    unitIds = [...new Set(groupIdSets.flat().map(Number))];
  } else {
    unitIds = [...new Set(units.map((unit) => Number(unit.id)).filter((id) => Number.isFinite(id)))];
    label = String(plan.vacation?.label || (Number(semester) === 1 ? "여름방학 총복습" : "겨울방학 총복습"));
    if (plan.state !== "vacation_review") {
      return json({ error: "아직 방학 총복습 기간이 아닙니다. 오늘의 학습을 다시 확인해 주세요.", stale: true }, 409);
    }
  }
  if (!unitIds.length) return json({ error: "학습할 단원이 준비되지 않았습니다." }, 404);

  // 이미 끝낸 단원평가는 다시 만들지 않고 완료로 안내합니다(완료 기록이 비었으면 지금 채웁니다).
  if (mode === "unit_review") {
    const windowStart = plan.review.started_at ? encodeURIComponent(plan.review.started_at) : encodeURIComponent(new Date(Date.now() - 8 * 86400000).toISOString());
    const doneRows = await supabase(env,
      `student_quiz_sessions?select=id&user_id=eq.${user.id}&student_id=eq.${student.id}&kind=eq.unit_review&semester=eq.${Number(plan.semester) || semester}&unit_key=eq.${encodeURIComponent(unitKey)}&current_index=eq.20&created_at=gte.${windowStart}&order=created_at.desc&limit=1`);
    if (doneRows?.length) {
      await recordQuizCompletion(env, doneRows[0].id, user.id);
      return json({ completed: true, kind, message: `${unitName} 단원평가를 마쳤습니다. 다음 단원으로 넘어갈게요.` });
    }
    const resumeRows = await supabase(env,
      `student_quiz_sessions?select=id,questions,current_index,correct_count,answers&user_id=eq.${user.id}&student_id=eq.${student.id}&kind=eq.unit_review&semester=eq.${Number(plan.semester) || semester}&unit_key=eq.${encodeURIComponent(unitKey)}&current_index=gte.0&current_index=lt.20&created_at=gte.${windowStart}&expires_at=gt.${nowIso}&order=created_at.desc&limit=3`);
    if (resumeRows?.length) return json(resumeSessionPayload(resumeRows[0], { kind, unitName, review: plan.review }));
  } else {
    const todayStart = encodeURIComponent(`${seoulDate()}T00:00:00+09:00`);
    const doneRows = await supabase(env,
      `student_quiz_sessions?select=id&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}&kind=eq.vacation_review&semester=eq.${Number(plan.semester) || semester}&subject=eq.${encodeURIComponent(subject)}&current_index=eq.20&created_at=gte.${todayStart}&limit=1`);
    if (doneRows?.length) {
      return json({ completed: true, kind, message: `오늘의 ${label} 문제는 다 풀었습니다.` });
    }
    const resumeRows = await supabase(env,
      `student_quiz_sessions?select=id,questions,current_index,correct_count,answers&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}&kind=eq.vacation_review&semester=eq.${Number(plan.semester) || semester}&subject=eq.${encodeURIComponent(subject)}&current_index=gte.0&current_index=lt.20&expires_at=gt.${nowIso}&order=created_at.desc&limit=3`);
    if (resumeRows?.length) return json(resumeSessionPayload(resumeRows[0], { kind, unitName: label, vacation: plan.vacation }));
  }

  const poolRows = await supabase(env, "rpc/get_latest_student_quiz_questions_by_topic_v2", {
    method: "POST",
    body: JSON.stringify({ p_unit_ids: unitIds, p_topic_name: null }),
  });
  const valid = (poolRows || []).filter(validQuestionRow);
  if (valid.length < 10) {
    return json({ error: "이 단원의 문제가 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요." }, 409);
  }
  // 방학 총복습은 출판사(unit_id)가 아니라 단원 번호로 묶습니다.
  // 한 단원에 출판사가 둘이면(예: 과학 3단원) unit_id 기준 버킷은 그 단원만 슬롯을 두 배 받아
  // 9·5·3·3처럼 쏠리고, 단원평가는 주제(topic_name) 단위로 묶습니다.
  const unitNumberById = new Map(units
    .filter((unit) => unit.unit_number != null && String(unit.unit_number) !== "")
    .map((unit) => [String(unit.id), String(unit.unit_number)]));
  const groupOf = mode === "unit_review"
    ? (row) => String(row.topic_name || row.unit_id)
    : (row) => {
        const number = unitNumberById.get(String(row.unit_id)) ??
          (row.unit_number != null && String(row.unit_number) !== "" ? String(row.unit_number) : "");
        return number ? `unit:${number}` : `unit_id:${row.unit_id}`;
      };
  const pickedRows = await pickReviewQuestions(env, valid, { studentId: student.id, count: 20, groupOf });

  const unitNameById = new Map(units.map((unit) => [String(unit.id), unit.unit_name]));
  const extrasById = await questionExtrasById(env, pickedRows);
  const fallbackUnitName = unitName || units[0]?.unit_name || "";
  const picked = pickedRows.map((row) => {
    const isChoice = ["객관식", "multiple_choice"].includes(row.question_type);
    const isOx = row.question_type === "OX";
    const options = isChoice ? shuffle(row.options) : isOx ? ["O", "X"] : undefined;
    const extra = extrasById.get(String(row.id)) || {};
    const svg = extra.svg_markup ? sanitizeSvgMarkup(extra.svg_markup) : "";
    const hint = isChoice || isOx ? "" : chosungHint(row.answer);
    // 힌트보기(3초 표시): 정답 대신 서버가 한 글자만 랜덤으로 뽑아 미리 만든 표시 문자열.
    const reveal = isChoice || isOx ? "" : shortRevealHint(row.answer);
    const inputMode = isChoice || isOx ? "" : shortInputMode(row.answer);
    return {
      id: String(row.id),
      _unit_id: Number(row.unit_id),
      t: isChoice ? "c" : isOx ? "ox" : "s",
      // 주관식 밑줄은 정답 글자 수와 항상 같게 맞춰 내려 줍니다(객관식·OX 문장은 건드리지 않음).
      q: isChoice || isOx ? row.question : normalizeShortBlank(row.question, row.answer),
      ...(options ? { o: options } : {}),
      ...(hint ? { h: hint } : {}),
      ...(reveal ? { hh: reveal } : {}),
      ...(inputMode ? { im: inputMode } : {}),
      a: isChoice ? options.indexOf(row.answer) : isOx ? row.answer === "O" : answerCandidates(row.answer, extra.acceptable_answers),
      e: row.explanation || "",
      unit: unitNameById.get(String(row.unit_id)) || fallbackUnitName,
      ...(extra.image_url ? { image_url: String(extra.image_url) } : {}),
      ...(extra.image_alt ? { image_alt: String(extra.image_alt) } : {}),
      ...(svg ? { svg_markup: svg } : {}),
      _ctx: { subj: SUBJECT_CODE_BY_NAME[subject] || "kor", g: grade, s: Number(plan.semester) || semester || 1 },
    };
  });

  const inserted = await supabase(env, "student_quiz_sessions?select=id", {
    method: "POST",
    headers: { prefer: "return=representation" },
    body: JSON.stringify({
      user_id: user.id, student_id: student.id, grade, semester: Number(plan.semester) || semester, subject, questions: picked,
      current_index: 0, correct_count: 0, kind, unit_key: unitKey, unit_name: unitName || label,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }),
  });
  const session = Array.isArray(inserted) ? inserted[0] : null;
  if (!session?.id) return json({ error: "학습 세션을 만들지 못했습니다." }, 500);
  return json({
    session_id: session.id,
    kind,
    label,
    unit_name: unitName || label,
    review: plan.review || null,
    vacation: plan.vacation || null,
    questions: picked.map(({ a, e, _unit_id, ...question }) => question),
  });
}

// 이어풀기 응답: 예전에 만든 세션에 없을 수 있는 초성 힌트(h)·입력 모드(im)를 정답으로 다시 계산합니다.
function resumeSessionPayload(row, extra = {}) {
  const answered = row.answers && typeof row.answers === "object" ? row.answers : {};
  let actualIndex = 0;
  while (Object.prototype.hasOwnProperty.call(answered, String(actualIndex))) actualIndex += 1;
  const correctCount = Object.values(answered).filter((item) => item?.is_correct === true).length;
  return {
    session_id: row.id,
    questions: (row.questions || []).map(({ a, e, _unit_id, ...question }) => {
      if (question.t !== "s") return question;
      const primary = Array.isArray(a) ? a[0] : a;
      // 예전에 만들어진 세션도 화면에 나가기 전에 밑줄을 정답 글자 수에 맞춥니다.
      const next = { ...question, q: normalizeShortBlank(question.q, primary) };
      if (!next.h) next.h = chosungHint(primary);
      if (!next.hh) next.hh = shortRevealHint(primary);
      if (!next.im) {
        const im = shortInputMode(primary);
        if (im) next.im = im;
      }
      return next;
    }),
    current_index: actualIndex,
    correct_count: correctCount,
    resumed: true,
    ...extra,
  };
}

async function startQuiz(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const grade = Number(body.grade);
  if (grade !== Number(student.grade)) return json({ error: "선택한 자녀의 학년 정보와 일치하지 않습니다." }, 403);
  const requestedSemester = body.semester == null || body.semester === "" ? null : Number(body.semester);
  const subject = String(body.subject || "").trim();
  const unitName = String(body.unitName || "").trim();
  const requestedUnitId = body.unitId == null || body.unitId === "" ? null : Number(body.unitId);
  const topicName = String(body.topicName || "").trim();
  // Explicit preview mode always uses the prepared grade 3, semester 2 sample set,
  // regardless of the student's saved semester preference.
  const previewMode = body.preview === true && grade === 3 &&
    ["국어", "사회", "과학"].includes(subject);
  const semester = previewMode ? 2 : requestedSemester;
  const mode = ["unit_review", "vacation_review"].includes(String(body.mode || ""))
    ? String(body.mode)
    : "daily";
  if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년 값이 올바르지 않습니다." }, 400);
  if (semester !== null && ![1, 2].includes(semester)) return json({ error: "학기 값이 올바르지 않습니다." }, 400);
  if (!subject) return json({ error: "과목을 선택해 주세요." }, 400);

  // Validate subscription/grade and fetch the active units in one database request.
  const context = await supabase(env, "rpc/get_student_quiz_context", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: user.id,
      p_student_id: student.id,
      p_grade: grade,
      p_semester: semester,
      p_subject: subject,
    }),
  });
  if (!context?.ok) {
    if (context?.reason === "subscription_inactive") {
      return json({ error: "유효한 이용권이 없습니다. 관리자에게 이용권 등록을 요청해 주세요." }, 403);
    }
    if (context?.reason === "grade_not_assigned") {
      return json({ error: "관리자가 학습 허용 학년을 아직 지정하지 않았습니다. 관리자에게 문의해 주세요." }, 403);
    }
    if (context?.reason === "grade_mismatch") {
      return json({ error: `이 계정은 ${context.allowed_grade}학년 학습만 이용할 수 있습니다.` }, 403);
    }
    return json({ error: "학습 정보를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }

  const units = Array.isArray(context.units) ? context.units : [];
  if (mode !== "daily" && !previewMode) {
    return startReviewQuiz({ user, env, student, grade, semester: semester || 1, subject, units, mode });
  }
  if (!units.length) {
    return json({ error: `${grade}학년 ${semester ? semester + "학기 " : ""}${subject} 과목은 아직 검증된 문제 배포 단원이 준비되지 않았습니다.` }, 404);
  }

  let selectedUnits = units;
  if (requestedUnitId != null) {
    selectedUnits = units.filter((unit) => Number(unit.id) === requestedUnitId);
    if (!selectedUnits.length) return json({ error: "선택한 단원이 현재 학습 가능한 단원이 아닙니다." }, 400);
  } else if (unitName) {
    selectedUnits = units.filter((unit) => unit.unit_name === unitName);
  }
  if (topicName && requestedUnitId == null) {
    return json({ error: "세부 주제를 선택하려면 단원을 먼저 선택해 주세요." }, 400);
  }
  // 선택한 단원과 내용이 같은(출판사만 다른) 단원까지 함께 조회해, 어느 출판사를 골라도 같은 문제를 받게 합니다.
  const groupIdSets = selectedUnits.length <= 3
    ? await Promise.all(selectedUnits.map((unit) => unitGroupMemberIds(env, unit)))
    // 단원을 여러 개 한꺼번에 고른 경우에는 묶음 조회를 건너뜁니다(요청 수 절약).
    : [selectedUnits.map((unit) => Number(unit.id))];
  const unitIds = [...new Set(groupIdSets.flat().map(Number))];
  const groupIdSet = new Set(unitIds);

  // A completed set is final for the Seoul calendar day; an unfinished set resumes
  // from the server-side current_index instead of creating a new random set.
  if (!previewMode) {
    const todayStart = encodeURIComponent(`${seoulDate()}T00:00:00+09:00`);
    const completedRows = await supabase(env,
      `student_quiz_sessions?select=id,questions,current_index,correct_count,answers&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}&semester=eq.${semester}&subject=eq.${encodeURIComponent(subject)}&kind=eq.daily&current_index=eq.20&created_at=gte.${todayStart}&order=created_at.desc&limit=10`);
    const matchingCompleted = (completedRows || []).find((row) => {
      const answered = row.answers && typeof row.answers === "object" ? row.answers : {};
      let prefix = 0;
      while (Object.prototype.hasOwnProperty.call(answered, String(prefix))) prefix += 1;
      const completedUnits = sessionGroupUnitIds(row.questions);
      return prefix >= 20 && sameUnitGroup(completedUnits, groupIdSet);
    });
    if (matchingCompleted) {
      return json({ completed: true, subject, message: `오늘의 ${subject} 과목 문제는 다 풀었습니다.` });
    }

    // Repair legacy sessions where current_index advanced but accepted answers were
    // not stored. Never treat an empty/partial answer map as a completed quiz.
    for (const row of completedRows || []) {
      const answered = row.answers && typeof row.answers === "object" ? row.answers : {};
      let prefix = 0;
      while (Object.prototype.hasOwnProperty.call(answered, String(prefix))) prefix += 1;
      const rowUnits = sessionGroupUnitIds(row.questions);
      if (prefix < 20 && sameUnitGroup(rowUnits, groupIdSet)) {
        const correctCount = Object.values(answered).filter((item) => item?.is_correct === true).length;
        await supabase(env, `student_quiz_sessions?id=eq.${row.id}&user_id=eq.${user.id}&student_id=eq.${student.id}`, {
          method: "PATCH",
          body: JSON.stringify({ current_index: prefix, correct_count: correctCount }),
        });
      }
    }

    const resumeRows = await supabase(env,
      `student_quiz_sessions?select=id,questions,current_index,correct_count,answers&user_id=eq.${user.id}&student_id=eq.${student.id}&grade=eq.${grade}&semester=eq.${semester}&subject=eq.${encodeURIComponent(subject)}&kind=eq.daily&current_index=gte.0&current_index=lt.20&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&order=created_at.desc&limit=10`);
    const resume = (resumeRows || []).find((row) => {
      const rowUnits = sessionGroupUnitIds(row.questions);
      return sameUnitGroup(rowUnits, groupIdSet);
    });
    if (resume) {
      const answered = resume.answers && typeof resume.answers === "object" ? resume.answers : {};
      let actualIndex = 0;
      while (Object.prototype.hasOwnProperty.call(answered, String(actualIndex))) actualIndex += 1;
      const correctCount = Object.values(answered).filter((item) => item?.is_correct === true).length;
      if (Number(resume.current_index) !== actualIndex || Number(resume.correct_count) !== correctCount) {
        await supabase(env, `student_quiz_sessions?id=eq.${resume.id}&user_id=eq.${user.id}&student_id=eq.${student.id}`, {
          method: "PATCH",
          body: JSON.stringify({ current_index: actualIndex, correct_count: correctCount }),
        });
      }
      return json({
        session_id: resume.id,
        // 이 변경 전에 만들어진 세션에는 초성 힌트(h)·입력 모드(im)가 없으므로 저장된 정답으로 다시 계산합니다.
        questions: resume.questions.map(({ a, e, _unit_id, ...question }) => {
          if (question.t !== "s") return question;
          const primary = Array.isArray(a) ? a[0] : a;
          // 이어풀기 세션도 저장된 정답으로 밑줄을 다시 맞춰 화면에 내보냅니다.
          const next = { ...question, q: normalizeShortBlank(question.q, primary) };
          if (!next.h) next.h = chosungHint(primary);
          if (!next.hh) next.hh = shortRevealHint(primary);
          if (!next.im) {
            const im = shortInputMode(primary);
            if (im) next.im = im;
          }
          return next;
        }),
        current_index: actualIndex,
        correct_count: correctCount,
        resumed: true,
        is_friday_review: (resume.questions || []).some((question) => question?.is_friday_review === true),
      });
    }
  }

  // These reads are independent: fetch the student's history, question pool and
  // (when needed) topic validation together to avoid serial database round trips.
  // The service key remains inside the Worker; history is never sent to the browser.
  const [historyRows, initialPool, topicRows] = await Promise.all([
    supabase(env,
      `student_question_history?select=question_id&user_id=eq.${user.id}&student_id=eq.${student.id}&unit_id=in.(${unitIds.join(",")})`),
    supabase(env, "rpc/get_latest_student_quiz_questions_by_topic_v2", {
      method: "POST",
      body: JSON.stringify({ p_unit_ids: unitIds, p_topic_name: topicName || null }),
    }),
    topicName
      ? supabase(env, `textbook_units?select=id,detailed_topics&id=in.(${unitIds.join(",")})&limit=200`)
      : Promise.resolve(null),
  ]);
  if (topicName) {
    // 단원 묶음 안의 출판사마다 세부 주제 이름이 조금씩 다를 수 있어, 모두 합쳐서 허용합니다.
    const allowedTopics = [...new Set((topicRows || [])
      .flatMap((row) => (row.detailed_topics || []).map((topic) => topic.topic_title))
      .filter(Boolean))];
    if (!allowedTopics.length) allowedTopics.push(selectedUnits[0]?.unit_name);
    if (!allowedTopics.includes(topicName)) return json({ error: "선택한 세부 주제가 해당 단원에 없습니다." }, 400);
  }
  const seenQuestionIds = new Set((historyRows || []).map((row) => String(row.question_id)));
  const isValidQuestion = validQuestionRow;
  const questionLimit = previewMode ? 1 : 20;

  // 선택한 장(소주제)의 문제를 우선 담고, 유형별 7/7/6에 부족한 만큼만 같은 단원의
  // 다른 문제로 보충합니다. 장 문제가 적거나 없어도 단원 전체로 통째로 덮어쓰지 않습니다.
  const topicValid = topicName ? (initialPool || []).filter(isValidQuestion) : [];
  const topicIds = new Set(topicValid.map((row) => String(row.id)));
  let valid = topicName ? topicValid : (initialPool || []).filter(isValidQuestion);
  if (topicName) {
    const topicCounts = { choice: 0, ox: 0, short: 0 };
    for (const row of topicValid) topicCounts[questionTypeKey(row)] += 1;
    const topicShort = previewMode
      ? topicValid.length === 0
      : topicValid.length < questionLimit || topicCounts.choice < 7 || topicCounts.ox < 7 || topicCounts.short < 6;
    if (topicShort) {
      const unitPool = await supabase(env, "rpc/get_latest_student_quiz_questions_by_topic_v2", {
        method: "POST",
        body: JSON.stringify({ p_unit_ids: unitIds, p_topic_name: null }),
      });
      const unitValid = (unitPool || []).filter(isValidQuestion);
      if (previewMode) {
        // 미리보기는 1문제만 보여 주므로 장 문제가 없을 때만 단원 문제를 씁니다.
        if (!topicValid.length) valid = unitValid;
      } else {
        // 같은 단원의 전체 활성 풀(장 문제 포함)에서 중복 없이 합칩니다.
        const merged = new Map();
        for (const row of topicValid) merged.set(String(row.id), row);
        for (const row of unitValid) merged.set(String(row.id), row);
        valid = [...merged.values()];
      }
    }
  }
  // ── 주간 출제 개편(평일 일반 일일 학습 daily에만 적용) ─────────────────────
  // 화~목: 어제 처음 틀린 문제(복습 배지가 아닌 신규 문항) 최대 3개를 오늘 세트에 포함합니다.
  // 금요일: 이번 주 월~목에 출제·풀이한 문항 중 틀린 문제·어려움 문제를 하루당 최대 5개씩
  // 우선 선발하고, 부족분은 같은 단원/장의 어려움 → 중간(보통) → 남은 활성 문제로 채웁니다.
  // 단원평가(unit_review)·방학 총복습(vacation_review)은 startReviewQuiz가 맡고 이 블록을 타지 않습니다.
  const todaySeoul = seoulDate();
  const weekdaySeoul = seoulWeekdayOf(todaySeoul);
  const weeklyReviewActive = !previewMode && questionLimit === 20;
  let yesterdayReviewRows = [];
  let fridayReviewRows = null;
  if (weeklyReviewActive && weekdaySeoul >= 2 && weekdaySeoul <= 4) {
    try {
      yesterdayReviewRows = await collectYesterdayWrongReview({
        db: (path, options) => supabase(env, path, options),
        userId: user.id, studentId: student.id, grade, semester, subject,
        today: todaySeoul, limit: 3,
      });
    } catch (error) {
      console.error("Yesterday wrong review selection failed:", error);
      yesterdayReviewRows = [];
    }
  } else if (weeklyReviewActive && weekdaySeoul === 5) {
    try {
      fridayReviewRows = await pickFridayWeeklyReview({
        db: (path, options) => supabase(env, path, options),
        userId: user.id, studentId: student.id, grade, semester, subject,
        selectedUnits, unitIds, groupIdSet, topicName,
        today: todaySeoul, count: questionLimit, dailyCap: 5,
        seenQuestionIds,
      });
    } catch (error) {
      console.error("Friday weekly review selection failed:", error);
      fridayReviewRows = null;
    }
  }
  const yesterdayReviewIds = new Set(yesterdayReviewRows.map((row) => String(row.id)));
  const reviewRows = fridayReviewRows || yesterdayReviewRows;
  const pickPool = valid.filter((row) => !yesterdayReviewIds.has(String(row.id)));

  // Topic-specific pools can contain fewer than 20 questions while daily generation
  // gradually distributes a unit's question set across its detailed topics.
  const minimumQuestions = previewMode || requestedUnitId != null || topicName ? 1 : 20;
  if (!fridayReviewRows) {
    const availableTotal = new Set([...valid.map((row) => String(row.id)), ...reviewRows.map((row) => String(row.id))]).size;
    if (availableTotal < minimumQuestions) {
      return json({ error: topicName
        ? `선택한 주제 '${topicName}'의 문제가 아직 준비되지 않았습니다. 해당 주제의 문제 배포 후 이용해 주세요.`
        : previewMode
          ? `현재 ${grade}학년 ${subject} 미리보기 문제가 없습니다.`
          : `현재 ${grade}학년 ${subject}에 배포된 문제가 ${availableTotal}개입니다. 20문제 세트가 준비되면 학습할 수 있습니다.` }, 409);
    }
  }

  if (!previewMode && !fridayReviewRows) {
    const typeCounts = {
      choice: pickPool.filter((row) => questionTypeKey(row) === "choice").length,
      ox: pickPool.filter((row) => questionTypeKey(row) === "ox").length,
      short: pickPool.filter((row) => questionTypeKey(row) === "short").length,
    };
    const reviewTypeCounts = { choice: 0, ox: 0, short: 0 };
    for (const row of reviewRows) reviewTypeCounts[questionTypeKey(row)] += 1;
    if (topicName) {
      // 장을 고른 경우에는 같은 단원 전체 활성 풀이 20문제를 채울 수 있으면
      // 유형이 일부 부족해도 남은 활성 문제로 채워 항상 20문제를 맞춥니다(가능한 만큼 7/7/6).
      const availableCount = pickPool.length + reviewRows.length;
      if (availableCount < questionLimit) {
        return json({
          error: `선택한 장 '${topicName}'과 단원의 문제가 20문제보다 적어 학습 세트를 만들 수 없습니다. (${availableCount}/20개)`,
          question_counts: typeCounts,
        }, 409);
      }
    } else {
      const need = {
        choice: Math.max(0, 7 - reviewTypeCounts.choice),
        ox: Math.max(0, 7 - reviewTypeCounts.ox),
        short: Math.max(0, 6 - reviewTypeCounts.short),
      };
      if (typeCounts.choice < need.choice || typeCounts.ox < need.ox || typeCounts.short < need.short) {
        return json({
          error: `선택한 단원의 유형별 문제가 부족합니다. 5지선다형 ${typeCounts.choice}/${7 - reviewTypeCounts.choice}개, OX형 ${typeCounts.ox}/${7 - reviewTypeCounts.ox}개, 주관식 ${typeCounts.short}/${6 - reviewTypeCounts.short}개입니다. 부족한 문제를 보충한 뒤 이용해 주세요.`,
          question_counts: typeCounts,
        }, 409);
      }
    }
  }

  const unitNameById = new Map(selectedUnits.map((unit) => [String(unit.id), unit.unit_name]));
  // Prefer never-answered questions. If the remaining fresh pool is smaller than
  // the requested set, fill the rest from previously answered questions without
  // duplicating a question inside this quiz.
  // 화~목이면 어제 틀린 문제 복습을 먼저 넣고, 금요일이면 주간 복습 20문제를 그대로 씁니다.
  const pickedRows = fridayReviewRows ? [...fridayReviewRows] : [...reviewRows];
  const pickedIds = new Set(pickedRows.map((row) => String(row.id)));
  const pickFrom = (candidates, count) => {
    const fresh = candidates.filter((row) => !pickedIds.has(String(row.id)) && !seenQuestionIds.has(String(row.id)));
    const used = candidates.filter((row) => !pickedIds.has(String(row.id)) && seenQuestionIds.has(String(row.id)));
    const selected = [...shuffle(fresh), ...shuffle(used)].slice(0, Math.max(0, count));
    selected.forEach((row) => {
      pickedRows.push(row);
      pickedIds.add(String(row.id));
    });
  };
  if (!fridayReviewRows && questionLimit === 20) {
    // Daily 20-question set: keep the three formats balanced (7/7/6).
    // 화~목에는 먼저 넣은 복습 문항의 유형만큼 쿼터가 줄어들어 전체 합은 20문제 그대로입니다.
    for (const [type, quota] of [["choice", 7], ["ox", 7], ["short", 6]]) {
      const pickedOfType = pickedRows.filter((row) => questionTypeKey(row) === type).length;
      const needOfType = Math.max(0, quota - pickedOfType);
      // 선택한 장이 있으면 그 장의 문제를 유형별로 먼저 최대한 담습니다.
      if (topicName && needOfType > 0) {
        pickFrom(pickPool.filter((row) => topicIds.has(String(row.id)) && questionTypeKey(row) === type), needOfType);
      }
      const pickedAfterTopic = pickedRows.filter((row) => questionTypeKey(row) === type).length;
      if (pickedAfterTopic < quota) {
        // 장에서 부족한 유형만 같은 단원의 다른 문제에서 보충합니다(이미 뽑힌 ID 제외).
        const fillPool = topicName ? pickPool.filter((row) => !topicIds.has(String(row.id))) : pickPool;
        pickFrom(fillPool.filter((row) => questionTypeKey(row) === type), quota - pickedAfterTopic);
      }
    }
    if (pickedRows.length < questionLimit) {
      // 유형별 7/7/6을 채우고도 20문제가 안 되면 남은 활성 문제로 나머지를 채웁니다.
      pickFrom(pickPool, questionLimit - pickedRows.length);
    }
  }
  // Preview mode is one sample question; normal daily sets must meet the exact
  // 7/7/6 type allocation above and are never silently filled with another type.
  if (previewMode && pickedRows.length === 0) {
    const candidate = shuffle(valid)[0];
    if (candidate) pickedRows.push(candidate);
  }
  const orderedPickedRows = fridayReviewRows ? pickedRows : shuffle(pickedRows);
  // 그림·SVG·허용 복수 정답은 고른 문제에만 한 번에 읽어 붙입니다.
  const extrasById = await questionExtrasById(env, orderedPickedRows);
  // 화~목 어제 오답 복습은 다른 단원 문제일 수 있어, 뽑힌 문제의 단원 이름을 함께 채웁니다.
  const missingUnitIds = [...new Set(orderedPickedRows
    .map((row) => Number(row.unit_id))
    .filter((id) => Number.isFinite(id) && !unitNameById.has(String(id))))];
  if (missingUnitIds.length) {
    const extraUnits = await supabase(env,
      `textbook_units?select=id,unit_name&id=in.(${missingUnitIds.join(",")})`).catch(() => []);
    for (const unit of extraUnits || []) unitNameById.set(String(unit.id), unit.unit_name);
  }
  const fallbackUnitName = selectedUnits[0]?.unit_name || unitName || "";
  const picked = orderedPickedRows.map((row) => {
    const isChoice = ["객관식", "multiple_choice"].includes(row.question_type);
    const isOx = row.question_type === "OX";
    const options = isChoice ? shuffle(row.options) : isOx ? ["O", "X"] : undefined;
    const extra = extrasById.get(String(row.id)) || {};
    const svg = extra.svg_markup ? sanitizeSvgMarkup(extra.svg_markup) : "";
    // 주관식은 정답을 내려주지 않고 입력칸에 표시할 초성 힌트와 숫자 키패드 힌트만 함께 보냅니다.
    const hint = isChoice || isOx ? "" : chosungHint(row.answer);
    // 힌트보기(3초 표시): 정답 대신 서버가 한 글자만 랜덤으로 뽑아 미리 만든 표시 문자열.
    const reveal = isChoice || isOx ? "" : shortRevealHint(row.answer);
    const inputMode = isChoice || isOx ? "" : shortInputMode(row.answer);
    return {
      id: String(row.id),
      _unit_id: Number(row.unit_id),
      t: isChoice ? "c" : isOx ? "ox" : "s",
      // 주관식 밑줄은 정답 글자 수와 항상 같게 맞춰 내려 줍니다(객관식·OX 문장은 건드리지 않음).
      q: isChoice || isOx ? row.question : normalizeShortBlank(row.question, row.answer),
      ...(options ? { o: options } : {}),
      ...(hint ? { h: hint } : {}),
      ...(reveal ? { hh: reveal } : {}),
      ...(inputMode ? { im: inputMode } : {}),
      // 주관식은 정답 자체 + 허용 복수 정답을 함께 저장합니다(서버가 모두 정답으로 인정).
      a: isChoice ? options.indexOf(row.answer) : isOx ? row.answer === "O" : answerCandidates(row.answer, extra.acceptable_answers),
      e: row.explanation || "",
      unit: unitNameById.get(String(row.unit_id)) || fallbackUnitName,
      ...(extra.image_url ? { image_url: String(extra.image_url) } : {}),
      ...(extra.image_alt ? { image_alt: String(extra.image_alt) } : {}),
      ...(svg ? { svg_markup: svg } : {}),
      ...(yesterdayReviewIds.has(String(row.id)) ? { is_yesterday_review: true } : {}),
      ...(fridayReviewRows ? { is_friday_review: true } : {}),
      _ctx: { subj: ({ "국어": "kor", "수학": "math", "통합": "mor", "도덕": "mor", "사회": "soc", "과학": "sci" })[subject] || "kor", g: grade, s: semester || selectedUnits.find((unit) => String(unit.id) === String(row.unit_id))?.semester || 1 },
    };
  });
  const inserted = await supabase(env, "student_quiz_sessions?select=id", {
    method: "POST",
    headers: { prefer: "return=representation" },
    body: JSON.stringify({
      user_id: user.id, student_id: student.id, grade, semester, subject, questions: picked,
      current_index: 0, correct_count: 0,
      kind: "daily",
      topic_name: topicName || null,
      unit_key: selectedUnits[0]?.unit_number != null ? String(selectedUnits[0].unit_number) : null,
      unit_name: selectedUnits[0]?.unit_name || unitName || null,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }),
  });
  const session = Array.isArray(inserted) ? inserted[0] : null;
  if (!session?.id) return json({ error: "학습 세션을 만들지 못했습니다." }, 500);
  return json({
    session_id: session.id,
    questions: picked.map(({ a, e, _unit_id, ...question }) => question),
    is_friday_review: Boolean(fridayReviewRows),
    yesterday_review_count: yesterdayReviewIds.size,
  });
}

async function discardQuizSession(body, user, env) {
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const sessionId = String(body.session_id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
    return json({ error: "학습 세션 정보가 올바르지 않습니다." }, 400);
  }
  await supabase(env,
    `student_quiz_sessions?id=eq.${sessionId}&user_id=eq.${user.id}&student_id=eq.${student.id}`,
    { method: "DELETE", headers: { Prefer: "return=minimal" } }
  );
  return json({ ok: true });
}

async function submitAnswer(body, user, env, executionCtx) {
  // 세션은 start 단계에서 보호자-자녀 소유권을 확인한 뒤 생성됩니다.
  // 아래 RPC가 user_id + student_id + session_id를 함께 검증하므로
  // 매 답안마다 student_profiles를 다시 조회하는 왕복은 생략합니다.
  const sessionId = String(body.session_id || "");
  const index = Number(body.question_index);
  if (!sessionId || !Number.isInteger(index) || index < 0 || index >= 20) {
    return json({ error: "답안 요청 정보가 올바르지 않습니다." }, 400);
  }

  // Atomically validate ownership/order/expiry and advance the session in one DB request.
  const result = await supabase(env, "rpc/submit_student_answer", {
    method: "POST",
    body: JSON.stringify({
      p_session_id: sessionId,
      p_user_id: user.id,
      p_student_id: body.student_id,
      p_question_index: index,
      p_answer: body.answer,
    }),
  });
  if (!result?.ok) {
    if (result?.reason === "subscription_inactive") {
      return json({ error: "유효한 이용권이 없습니다. 학습 이용권을 확인해 주세요." }, 403);
    }
    if (result?.reason === "invalid_index") return json({ error: "답안 순서가 올바르지 않습니다." }, 400);
    if (result?.reason === "question_missing") return json({ error: "문제를 찾을 수 없습니다." }, 404);
    if (result?.reason === "expired") return json({ error: "학습 세션 유효기간이 지났습니다. 다시 문제를 시작해 주세요." }, 409);
    if (result?.reason === "already_submitted") return json({ error: "이 문제의 답안은 이미 저장되어 있습니다. 다음 문제로 이동해 주세요." }, 409);
    if (result?.reason === "out_of_order") return json({ error: "현재 학습 위치와 답안 순서가 일치하지 않습니다. 학습을 다시 열어 이어서 풀어 주세요." }, 409);
    return json({ error: "학습 세션을 확인할 수 없습니다. 문제를 다시 열어 주세요." }, 409);
  }

  const q = result.question;
  // 오답노트 동기화는 채점 응답을 기다리게 하지 않도록 백그라운드(waitUntil)에서 처리합니다.
  // _ctx가 없는 예전 세션의 세션 조회까지 함께 넘겨, 응답 경로에서 왕복이 늘지 않게 합니다.
  const syncWrongNotes = async () => {
    try {
      let questionContext = q?._ctx || null;
      if (!questionContext?.subj) {
        const sessionRows = await supabase(env,
          `student_quiz_sessions?select=subject,grade,semester&id=eq.${sessionId}&user_id=eq.${user.id}&student_id=eq.${body.student_id}&limit=1`);
        const sessionRow = sessionRows?.[0];
        if (sessionRow) {
          const subj = ({ "국어": "kor", "수학": "math", "통합": "mor", "도덕": "mor", "사회": "soc", "과학": "sci" })[sessionRow.subject] || "kor";
          questionContext = { subj, g: sessionRow.grade, s: sessionRow.semester };
        }
      }
      await syncWrongNoteFromAnswer(env, user.id, body.student_id, questionContext, q, Boolean(result.is_correct));
    } catch (error) {
      console.error("Wrong-note sync failed:", error);
    }
  };
  if (executionCtx?.waitUntil) executionCtx.waitUntil(syncWrongNotes());
  else await syncWrongNotes();
  // 마지막(20번째) 문제를 채점하면 단원 진도와 단원평가 상태를 바로 기록합니다.
  // 바로 반영해야 결과 화면에서 홈으로 돌아갈 때 다음 단원/단원평가가 맞게 보입니다.
  if (index === 19) await recordQuizCompletion(env, sessionId, user.id);
  return json({
    is_correct: Boolean(result.is_correct),
    correct_answer_value: q.a,
    correct_answer_index: q.t === "c" ? Number(q.a) : null,
    correct_answer_text: answerText(q),
    explanation: q.e || "",
    next_index: index + 1,
  });
}

function outputText(payload) {
  if (typeof payload.output_text === "string") return payload.output_text;
  for (const item of payload.output || []) for (const part of item.content || []) {
    if (part.type === "output_text" && typeof part.text === "string") return part.text;
  }
  throw new Error("OpenAI 응답에서 문제 JSON을 찾지 못했습니다.");
}
// 주관식·시각자료 규칙과 검증은 worker/question-rules.js 한 곳에 있습니다.
// 대량 생성 스크립트도 같은 모듈을 쓰므로 규칙이 갈라지지 않습니다.
async function createQuestions(unit, env, options = {}) {
  if (!env.OPENAI_API_KEY) throw new Error("Cloudflare Worker Secret OPENAI_API_KEY가 등록되지 않았습니다.");
  const allowImages = options.allowImages === true;
  const model = options.model || env.OPENAI_MODEL || modelForGrade(unit.grade);
  const schema = questionJsonSchema({ topics: unitTopicTitles(unit).length ? unitTopicTitles(unit) : [unit.unit_name], allowImages });
  const prompt = buildQuestionPrompt({ unit, setNo: options.setNo || 1, totalSets: options.totalSets || 1, allowImages });
  const askOnce = async (inputText) => {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        input: [{ role: "user", content: [{ type: "input_text", text: inputText }] }],
        max_output_tokens: 16000,
        text: { format: { type: "json_schema", name: "daily_questions", strict: true, schema } },
      }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(`OpenAI API 오류(${response.status}): ${JSON.stringify(payload).slice(0, 350)}`);
    return JSON.parse(outputText(payload));
  };
  // 주관식 단답형 검증이 빡빡해져 한 문제만 걸러도 20문제 배분이 깨질 수 있으므로,
  // 검증에 실패하면 보정 문구를 붙여 한 번만 다시 요청한다(단원당 최대 2회 호출).
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const parsed = await askOnce(attempt === 1 ? prompt : `${prompt}\n\n${SHORT_ANSWER_RETRY_NOTE}`);
    const checked = validateQuestionSet(parsed.questions, { allowImages });
    if (checked.ok) {
      if (attempt > 1) console.warn(`문제 재생성으로 검증 통과: ${unit.grade}학년 ${unit.subject} ${unit.unit_name}`);
      return checked.questions;
    }
    const firstReject = checked.rejected[0];
    lastError = new Error(`문제 검증 실패: 전체 ${checked.questions.length}/20, 5지선다 ${checked.counts.choice}/7, OX ${checked.counts.ox}/7, 주관식 ${checked.counts.short}/6${firstReject ? ` (사유 예: ${firstReject.reason})` : ""}`);
  }
  throw lastError;
}


async function generateOneTestQuestion(env) {
  envCheck(env);
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY Secret이 없습니다.");
  // 1학년 2학기 국어 1단원: 검증된 교과서 단원만 사용합니다.
  const rows = await supabase(env,
    "textbook_units?select=id,grade,semester,subject,publisher,unit_number,unit_name,learning_goal,verification_status,source_note,detailed_topics&id=eq.58&limit=1");
  const unit = rows?.[0];
  if (!unit || Number(unit.grade) !== 1 || Number(unit.semester) !== 2 ||
      unit.subject !== "국어" || !["verified", "official_curriculum_verified"].includes(unit.verification_status)) {
    throw new Error("테스트용 1학년 국어 단원의 검증 상태를 확인할 수 없습니다.");
  }
  const topics = (unit.detailed_topics || []).map((topic) => topic.topic_title).filter(Boolean);
  const topicOptions = topics.length ? topics : [unit.unit_name];
  const schema = {
    type: "object", additionalProperties: false,
    properties: {
      question: { type: "string" },
      topic_name: { type: "string", enum: topicOptions },
      question_type: { type: "string", enum: ["객관식"] },
      options: { type: "array", items: { type: "string" }, minItems: 5, maxItems: 5 },
      answer: { type: "string" },
      explanation: { type: "string" },
      difficulty: { type: "string", enum: ["어려움"] },
    },
    required: ["question", "topic_name", "question_type", "options", "answer", "explanation", "difficulty"],
  };
  const prompt = `초등학교 1학년 2학기 국어 평가 문항을 딱 1개만 만든다.
반드시 5지선다 객관식 한 문제만 작성한다. 5개 보기는 서로 달라야 하며 정답은 정확히 하나여야 한다.
난이도는 최상으로 하되 1학년 교육과정 안에서 배운 개념을 새로운 상황에 적용하거나 비교·추론해야 풀 수 있게 만든다.
단순 암기, 교과서 문장 그대로 묻기, 교육과정 밖 지식, 어려운 어휘는 금지한다.
오답은 1학년 학생이 할 법한 그럴듯한 오개념으로 만든다. 해설은 어린이가 이해할 수 있게 짧고 정확하게 쓴다.
단원: ${unit.unit_number}. ${unit.unit_name}
세부 주제: ${topicOptions.join(" / ")}
학습 정보: ${unit.learning_goal || "세부 학습 정보 미확인"}
출처: ${unit.source_note || "추가 출처 메모 없음"}
topic_name은 세부 주제 목록 중 하나와 정확히 일치시킨다.
정확히 한 문제만 출력하고, 다른 설명은 덧붙이지 않는다.`;
  // 비용 보호: API 호출은 최대 1회. 재시도·저장·generation_runs 기록을 하지 않습니다.
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: env.OPENAI_MODEL || "gpt-4o-mini",
      input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
      max_output_tokens: 1000,
      text: { format: { type: "json_schema", name: "single_test_question", strict: true, schema } },
    }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`OpenAI API 오류(${response.status}): ${JSON.stringify(payload).slice(0, 350)}`);
  const parsed = JSON.parse(outputText(payload));
  const q = parsed;
  if (!q || typeof q.question !== "string" || !q.question.trim() ||
      !topicOptions.includes(q.topic_name) || q.question_type !== "객관식" ||
      !Array.isArray(q.options) || q.options.length !== 5 ||
      q.options.some((option) => typeof option !== "string" || !option.trim()) ||
      new Set(q.options).size !== 5 || !q.options.includes(q.answer) ||
      typeof q.explanation !== "string" || !q.explanation.trim() || q.difficulty !== "어려움") {
    throw new Error("생성된 1문제의 형식 검증에 실패했습니다. 비용 보호를 위해 재요청하지 않았습니다.");
  }
  return {
    status: "success",
    saved: false,
    api_calls: 1,
    model: env.OPENAI_MODEL || "gpt-4o-mini",
    unit: { grade: unit.grade, semester: unit.semester, subject: unit.subject, unit_name: unit.unit_name },
    question: q,
  };
}

// ── 저장 전 자동 검수 게이트 ─────────────────────────────────────────────
// `questions` 테이블에 INSERT하기 직전에 worker/question-gate.js 로 한 번 더 검사합니다.
// 통과한 문항만 저장하고, 걸린 문항은 사유 코드와 함께 로그·generation_runs에 남깁니다.
// 대량 생성 스크립트(scripts/bulk-generate-questions.mjs)도 같은 게이트를 씁니다.
// 이미 DB에 있는 문제는 이 경로로 건드리지 않습니다(신규 INSERT만 검사).
async function insertQuestions(env, rows, { label = "문제 저장" } = {}) {
  const gated = gateQuestions(rows);
  if (gated.rejected.length) {
    console.warn(`[검수 게이트] ${label}: ${gated.rejected.length}/${rows.length}건 차단`, summarizeRejections(gated.rejected));
  }
  if (!gated.accepted.length) {
    return { inserted: 0, fixed: gated.fixedCount, rejected: gated.rejected };
  }
  await supabase(env, "questions", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify(gated.accepted),
  });
  return { inserted: gated.accepted.length, fixed: gated.fixedCount, rejected: gated.rejected };
}

async function generateDaily(env) {
  envCheck(env);
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY Secret이 없습니다.");
  const date = seoulDate();
  const existingRows = await supabase(env, `generation_runs?select=id,status,started_at&generation_date=eq.${date}&limit=1`);
  let run = existingRows?.[0];
  // One attempt per Seoul calendar day: prevents repeated Cron invocations from spending credits again.
  if (run) return {
    status: run.status === "completed" ? "already_completed" : "already_attempted",
    generation_date: date,
    previous_status: run.status,
  };

  const targets = await supabase(env, "unit_daily_targets?select=unit_id&is_active=eq.true");
  const ids = [...new Set((targets || []).map((target) => target.unit_id))];
  if (!ids.length) return { status: "skipped", reason: "no_active_targets", generation_date: date };
  const allUnits = await supabase(env,
    `textbook_units?select=id,grade,semester,subject,publisher,unit_number,unit_name,learning_goal,verification_status,source_note,detailed_topics&id=in.(${ids.join(",")})&order=grade.asc,semester.asc,subject.asc,unit_number.asc`);
  // Safety gate: only units explicitly verified against the original textbook table of contents may generate questions.
  // Current catalog records are unverified, so generation safely skips them until verification_status is set to "verified".
  const semesterTwoUnits = (allUnits || []).filter((unit) =>
    Number(unit.semester) === 2 &&
    ["verified", "official_curriculum_verified"].includes(unit.verification_status) &&
    !["TEST-SEED", "테스트용(임시)"].includes(unit.publisher)
  );
  if (!semesterTwoUnits.length) return { status: "skipped", reason: "no_verified_semester_two_units", generation_date: date };

  // Credit guard: generate at most one 20-question unit for each grade per day.
  // This caps the daily workload at 6 OpenAI requests / 120 questions.
  const dayNumber = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
  const units = [];
  for (let grade = 1; grade <= 6; grade++) {
    const gradeUnits = semesterTwoUnits
      .filter((unit) => Number(unit.grade) === grade)
      .sort((a, b) => String(a.subject).localeCompare(String(b.subject), "ko") || Number(a.unit_number) - Number(b.unit_number));
    if (gradeUnits.length) units.push(gradeUnits[dayNumber % gradeUnits.length]);
  }
  if (!units.length) return { status: "skipped", reason: "no_grade_targets", generation_date: date };

  if (run?.id) {
    await supabase(env, `questions?generation_run_id=eq.${run.id}`, { method: "DELETE" });
    await supabase(env, `generation_runs?id=eq.${run.id}`, {
      method: "PATCH", body: JSON.stringify({
        status: "running", requested_count: units.length * 20, generated_count: 0,
        error_message: null, started_at: new Date().toISOString(), finished_at: null,
      }),
    });
  } else {
    const created = await supabase(env, "generation_runs?select=id", {
      method: "POST", headers: { prefer: "return=representation" },
      body: JSON.stringify({
        generation_date: date, status: "running", requested_count: units.length * 20,
        generated_count: 0, started_at: new Date().toISOString(),
      }),
    });
    run = created?.[0];
  }
  if (!run?.id) throw new Error("문제 생성 실행 기록을 만들지 못했습니다.");

  let generated = 0;
  const errors = [];
  for (let offset = 0; offset < units.length; offset += 3) {
    const batch = units.slice(offset, offset + 3);
    const results = await Promise.all(batch.map(async (unit) => {
      try {
        const questions = await createQuestions(unit, env);
        const rows = questions.map((q) => ({
          unit_id: unit.id, question: q.question, question_type: q.question_type, topic_name: q.topic_name,
          options: q.options, answer: q.answer, explanation: q.explanation,
          difficulty: q.difficulty, generation_run_id: run.id,
          acceptable_answers: q.acceptable_answers || [],
          svg_markup: q.visual?.kind === "svg" ? q.visual.svg : null,
          image_alt: q.visual?.kind === "svg" ? (q.visual.image_alt || null) : null,
        }));
        const saved = await insertQuestions(env, rows, { label: `${unit.grade}학년 ${unit.subject} ${unit.unit_name}` });
        if (saved.rejected.length) {
          return {
            count: saved.inserted,
            error: `${unit.grade}학년 ${unit.subject} ${unit.unit_name}: 검수 게이트 ${saved.rejected.length}건 차단 — ${summarizeRejections(saved.rejected, 3)}`,
          };
        }
        return { count: saved.inserted };
      } catch (error) {
        return { count: 0, error: `${unit.grade}학년 ${unit.subject} ${unit.unit_name}: ${error.message || String(error)}` };
      }
    }));
    for (const result of results) {
      generated += result.count;
      if (result.error) errors.push(result.error);
    }
    await supabase(env, `generation_runs?id=eq.${run.id}`, {
      method: "PATCH",
      body: JSON.stringify({ generated_count: generated, error_message: errors.join("\n").slice(0, 4000) || null }),
    });
  }
  const requested = units.length * 20;
  const status = generated === requested ? "completed" : generated > 0 ? "partial" : "failed";
  await supabase(env, `generation_runs?id=eq.${run.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status, generated_count: generated, error_message: errors.join("\n").slice(0, 4000) || null, finished_at: new Date().toISOString() }),
  });
  return { status, generation_date: date, requested_count: requested, generated_count: generated, unit_count: units.length, errors };
}

async function testQuestionStorage(env) {
  // 저장 연결 점검용 임시 행을 만들었다 바로 지우는 경로입니다(학생에게 노출되지 않음).
  // 새 문제를 적재하는 생성 경로가 아니므로 저장 전 검수 게이트를 적용하지 않습니다.
  envCheck(env);
  const sourceRows = await supabase(env,
    "questions?select=unit_id,question,question_type,options,answer,explanation,difficulty&options=not.is.null&limit=20");
  const source = (sourceRows || []).find((row) =>
    row.unit_id && typeof row.question === "string" &&
    Array.isArray(row.options) && row.options.length === 4 &&
    row.options.includes(row.answer)
  );
  if (!source) throw new Error("복사할 기존 객관식 문제가 없습니다.");

  const marker = "[저장 테스트 후 자동 삭제] ";
  const inserted = await supabase(env, "questions?select=id,question", {
    method: "POST",
    headers: { prefer: "return=representation" },
    body: JSON.stringify({
      unit_id: source.unit_id,
      question: marker + source.question,
      question_type: source.question_type || "객관식",
      options: source.options,
      answer: source.answer,
      explanation: source.explanation || "저장 기능 테스트",
      difficulty: source.difficulty || "보통",
      generation_run_id: null,
    }),
  });
  const testRow = Array.isArray(inserted) ? inserted[0] : null;
  if (!testRow?.id) throw new Error("테스트 문제 INSERT 결과를 확인하지 못했습니다.");

  let verified = false;
  let cleanup = false;
  try {
    const check = await supabase(env, `questions?select=id,question&id=eq.${testRow.id}&limit=1`);
    verified = Array.isArray(check) && check.length === 1 && check[0].question === marker + source.question;
  } finally {
    await supabase(env, `questions?id=eq.${testRow.id}`, { method: "DELETE" });
    cleanup = true;
  }
  return {
    status: verified && cleanup ? "passed" : "failed",
    inserted_and_read_back: verified,
    temporary_row_deleted: cleanup,
    tested_table: "questions",
  };
}

function wrongNoteForClient(row) {
  const question = row.question || {};
  // 오답노트 복습에서도 주관식 주 정답이 순수 숫자면 숫자 키패드가 뜨도록 입력 모드 힌트를 붙입니다.
  const inputMode = question.t === "s" ? shortInputMode(Array.isArray(question.a) ? question.a[0] : question.a) : "";
  // 오답노트 복습 화면도 같은 규칙으로 밑줄을 맞춥니다.
  if (question.t === "s") question.q = normalizeShortBlank(question.q, Array.isArray(question.a) ? question.a[0] : question.a);
  return {
    key: row.note_key,
    subj: row.subject,
    g: row.grade,
    s: row.semester,
    ...(row.edition ? { ed: row.edition } : {}),
    unit: row.unit || "",
    at: row.created_at ? Date.parse(row.created_at) : Date.now(),
    q: inputMode ? { ...question, im: inputMode } : question,
  };
}

async function listWrongNotes(student, user, env) {
  const rows = await supabase(env,
    `student_wrong_notes?select=note_key,subject,grade,semester,edition,unit,question,created_at&user_id=eq.${user.id}&student_id=eq.${student.id}&order=created_at.desc&limit=300`);
  return json({ notes: (rows || []).map(wrongNoteForClient) });
}

async function saveWrongNotes(body, student, user, env) {
  const incoming = Array.isArray(body.notes) ? body.notes : body.note ? [body.note] : [];
  const rows = [];
  for (const note of incoming) {
    const key = String(note?.key || "").trim();
    const question = note?.q;
    if (!key || !question || typeof question.q !== "string" || !question.q.trim()) continue;
    rows.push({
      user_id: user.id,
      student_id: student.id,
      note_key: key,
      ...wrongNoteRow({ subj: note.subj, g: note.g, s: note.s, ed: note.ed }, question),
      created_at: Number(note.at) > 0 ? new Date(Number(note.at)).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  }
  if (!rows.length) return json({ ok: true, saved: 0 });
  await supabase(env, "student_wrong_notes?on_conflict=user_id,student_id,note_key", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows.slice(0, 300)),
  });
  return json({ ok: true, saved: Math.min(rows.length, 300) });
}

async function removeWrongNote(body, url, student, user, env) {
  const keys = [
    ...(Array.isArray(body.keys) ? body.keys : []),
    ...(body.note_key ? [body.note_key] : []),
    ...(url.searchParams.get("note_key") ? [url.searchParams.get("note_key")] : []),
  ].map((key) => String(key || "").trim()).filter(Boolean);
  const unique = [...new Set(keys)].slice(0, 50);
  if (!unique.length) return json({ error: "삭제할 오답을 지정해 주세요." }, 400);
  const filter = unique.map((key) => encodeURIComponent(key)).join(",");
  await supabase(env,
    `student_wrong_notes?user_id=eq.${user.id}&student_id=eq.${student.id}&note_key=in.(${filter})`,
    { method: "DELETE", headers: { Prefer: "return=minimal" } });
  return json({ ok: true, deleted: unique.length });
}

async function handleWrongNotes(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const user = await authenticate(request, env);
  if (!user?.id) return json({ error: "로그인이 필요합니다." }, 401);
  const url = new URL(request.url);
  let body = {};
  if (request.method !== "GET") {
    try { body = await request.json(); } catch { body = {}; }
  }
  const studentId = request.method === "GET" ? url.searchParams.get("student_id") : body.student_id;
  const student = await getOwnedStudent({ student_id: studentId }, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  try {
    if (request.method === "GET") return await listWrongNotes(student, user, env);
    if (request.method === "POST") return await saveWrongNotes(body, student, user, env);
    if (request.method === "DELETE") return await removeWrongNote(body, url, student, user, env);
    return json({ error: "지원하지 않는 요청입니다." }, 405);
  } catch (error) {
    return json({ error: error.message || "오답노트 요청을 처리하지 못했습니다." }, 500);
  }
}

async function handleRecoveryLookup(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try {
    envCheck(env);
    const body = await request.json();
    const codeHash = String(body?.code_hash || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(codeHash)) {
      return json({ error: "복구 코드 형식이 올바르지 않습니다." }, 400);
    }

    // Hash the client IP together with the server-only key; never persist raw IP addresses.
    const clientIp = request.headers.get("cf-connecting-ip") || "unknown";
    const rateKey = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(clientIp + ":" + env.SUPABASE_SERVICE_ROLE_KEY)
    );
    const ipHash = Array.from(new Uint8Array(rateKey), (b) => b.toString(16).padStart(2, "0")).join("");
    const email = await supabase(env, "rpc/lookup_email_by_recovery_code_limited", {
      method: "POST",
      body: JSON.stringify({ p_code_hash: codeHash, p_ip_hash: ipHash }),
    });
    return json({ email: typeof email === "string" ? email : null });
  } catch (error) {
    console.error("Recovery lookup failed:", error);
    return json({ error: "아이디 조회를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

async function handleApi(request, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const user = await authenticate(request, env);
  if (!user?.id) return json({ error: "로그인이 필요합니다." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
  try {
    if (body.action === "catalog") return await getStudentCatalog(body, user, env);
    if (body.action === "plan") return await getStudentQuizPlan(body, user, env);
    if (body.action === "vacation") return await getStudentVacation(body, user, env);
    if (body.action === "save_vacation") return await saveStudentVacation(body, user, env);
    if (body.action === "records") return await getStudentRecords(body, user, env);
    if (body.action === "get_ranges") return await getStudentLearningRanges(body, user, env);
    if (body.action === "save_range") return await saveStudentLearningRange(body, user, env);
    if (body.action === "reset_range") return await resetStudentLearningRange(body, user, env);
    if (body.action === "start") return await startQuiz(body, user, env);
    if (body.action === "submit") return await submitAnswer(body, user, env, ctx);
    if (body.action === "discard") return await discardQuizSession(body, user, env);
    return json({ error: "지원하지 않는 요청입니다." }, 400);
  } catch (error) {
    return json({ error: error.message || "요청 처리 중 오류가 발생했습니다." }, 500);
  }
}

// ── 회원 탈퇴 ────────────────────────────────────────────────
// 본인 확인(보호자 이메일 또는 로그인 아이디 + 확인 문구)을 서버에서도 다시 검증한 뒤,
// private 스키마에 남는 보관 정보(로그인 아이디·복구 코드·휴대폰 암호문)를 정리하고
// 마지막에 Supabase Auth 사용자를 삭제합니다. Auth 사용자가 삭제되면 public 스키마의
// 회원·자녀·학습·오답·이용권 행은 ON DELETE CASCADE로 함께 삭제됩니다.
// 무료 체험 중복 방지용 단방향 해시(private.guardian_trial_history)는 남깁니다.
async function handleGenerateQuoteAudio(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  try {
    if (!env.OPENAI_API_KEY) return json({ error: "Cloudflare Worker에 OPENAI_API_KEY가 등록되어 있지 않습니다." }, 500);
    const body = await request.json().catch(() => ({}));
    const limit = Math.max(1, Math.min(3, Number(body.limit) || 3));
    const rows = await supabase(env,
      "daily_wisdom?select=id,content,audio_url&category=eq.quote&is_active=eq.true&display_order=gte.251&display_order=lte.353&order=display_order.asc");
    const pending = (rows || []).filter((row) => !row.audio_url).slice(0, limit);
    let generated = 0;
    const failures = [];
    for (const row of pending) {
      try {
        const speech = await fetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
          body: JSON.stringify({
            model: "gpt-4o-mini-tts",
            voice: "marin",
            input: String(row.content || "").slice(0, 4096),
            instructions: "Speak clearly in a natural, warm American English voice suitable for elementary school students. Read the supplied quotation exactly as written. Do not add any words, introductions, or explanations.",
            response_format: "mp3",
            speed: 0.95,
          }),
        });
        if (!speech.ok) {
          const detail = await speech.text();
          throw new Error(`OpenAI 음성 생성 오류(${speech.status}): ${detail.slice(0, 300)}`);
        }
        const audio = await speech.arrayBuffer();
        if (!audio.byteLength) throw new Error("생성된 음성 파일이 비어 있습니다.");
        const objectPath = `${row.id}.mp3`;
        const upload = await fetch(`${supabaseUrl(env)}/storage/v1/object/quote-audio/${objectPath}`, {
          method: "POST",
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
            "content-type": "audio/mpeg",
            "x-upsert": "true",
            "cache-control": "public, max-age=31536000, immutable",
          },
          body: audio,
        });
        if (!upload.ok) throw new Error(`음성 파일 저장 오류(${upload.status}): ${(await upload.text()).slice(0, 250)}`);
        const audioUrl = `${supabaseUrl(env)}/storage/v1/object/public/quote-audio/${objectPath}`;
        await supabase(env, `daily_wisdom?id=eq.${row.id}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ audio_url: audioUrl }),
        });
        generated += 1;
      } catch (error) {
        failures.push({ id: row.id, error: error.message || String(error) });
        break;
      }
    }
    const remaining = (rows || []).filter((row) => !row.audio_url).length - generated;
    return json({ ok: failures.length === 0, generated, total: rows?.length || 0, remaining: Math.max(0, remaining), failures });
  } catch (error) {
    console.error("Quote audio generation failed:", error);
    return json({ error: error.message || "명언 음성을 생성하지 못했습니다." }, 500);
  }
}

function normalizedIdentifier(value) {
  return String(value ?? "").trim().toLowerCase();
}
async function isAdminAccount(user, env) {
  if (user?.app_metadata?.role === "admin") return true;
  const rows = await supabase(env, `admin_users?select=user_id&user_id=eq.${user.id}&limit=1`);
  return Array.isArray(rows) && rows.length > 0;
}
async function listAuthUsers(env) {
  // 어드민 회원 목록과 접속 현황이 같은 이름·이메일을 쓰도록 Auth 사용자를 페이지로 읽어 옵니다.
  const users = [];
  for (let page = 1; page <= 10; page += 1) {
    const response = await fetch(`${supabaseUrl(env)}/auth/v1/admin/users?page=${page}&per_page=1000`, {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });
    if (!response.ok) break;
    const data = await response.json().catch(() => null);
    const batch = Array.isArray(data?.users) ? data.users : [];
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}
async function deleteAuthUser(userId, env) {
  const response = await fetch(`${supabaseUrl(env)}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  // 이미 지워진 계정은 탈퇴가 끝난 상태이므로 성공으로 봅니다.
  if (response.ok || response.status === 404) return true;
  const raw = await response.text();
  throw new Error(`Supabase Auth 삭제 오류(${response.status}): ${raw.slice(0, 300)}`);
}
async function handleWithdraw(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const user = await authenticate(request, env);
  if (!user?.id) return json({ error: "로그인이 필요합니다." }, 401);
  let body = {};
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }

  const identifier = normalizedIdentifier(body.identifier);
  const phrase = String(body.confirm_phrase ?? "").trim();
  const email = normalizedIdentifier(user.email);
  const loginId = normalizedIdentifier(user.user_metadata?.login_id);
  if (!identifier || !(identifier === email || (loginId && identifier === loginId))) {
    return json({ error: "현재 로그인한 보호자 이메일 또는 로그인 아이디와 일치하지 않습니다." }, 400);
  }
  if (phrase !== "탈퇴합니다") {
    return json({ error: "확인 문구로 '탈퇴합니다'를 정확히 입력해 주세요." }, 400);
  }
  try {
    if (await isAdminAccount(user, env)) return json({ error: "관리자 계정은 탈퇴할 수 없습니다." }, 400);
  } catch (error) {
    return json({ error: error.message || "계정 유형을 확인하지 못했습니다." }, 500);
  }
  try {
    const cleanup = await supabase(env, "rpc/withdraw_account_data", {
      method: "POST",
      body: JSON.stringify({ p_user_id: user.id, p_email: user.email || null }),
    });
    await deleteAuthUser(user.id, env);
    return json({ ok: true, deleted: cleanup || {} });
  } catch (error) {
    console.error("Account withdrawal failed:", error);
    return json({ error: "회원탈퇴를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// Cloudflare's static asset layer answers a ranged request with 200 and the whole
// file, which makes iOS Safari abandon MP3 playback. Read the whole file and answer
// Range requests here so Safari gets a real 206 Partial Content.
async function handleAudio(request, env) {
  const url = new URL(request.url);
  const assetRes = await env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
  if (!assetRes.ok) return assetRes;
  const buf = await assetRes.arrayBuffer();
  const total = buf.byteLength;
  const headers = new Headers({
    "content-type": assetRes.headers.get("content-type") || "audio/mpeg",
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=86400",
  });
  const etag = assetRes.headers.get("etag");
  if (etag) headers.set("etag", etag);
  const bodyFor = (body) => (request.method === "HEAD" ? null : body);
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)/i.exec(rangeHeader.trim());
    const rawStart = match ? match[1] : "";
    const rawEnd = match ? match[2] : "";
    // "bytes=-500" is a suffix range: the last 500 bytes, so it also ends at total - 1.
    const suffixRange = rawStart === "" && rawEnd !== "";
    let start = rawStart === ""
      ? (suffixRange ? Math.max(0, total - Number(rawEnd)) : NaN)
      : Number(rawStart);
    let end = suffixRange || rawEnd === "" ? total - 1 : Number(rawEnd);
    end = Math.min(end, total - 1);
    if (!match || Number.isNaN(start) || start >= total || start > end) {
      headers.set("content-range", `bytes */${total}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("content-range", `bytes ${start}-${end}/${total}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(bodyFor(buf.slice(start, end + 1)), { status: 206, headers });
  }
  headers.set("content-length", String(total));
  return new Response(bodyFor(buf), { status: 200, headers });
}

// ── 무료 체험 신청 확인 · 이력 기록 ───────────────────────
// 기존 Edge Function(username-auth)은 private.guardian_trial_* 테이블을 PostgREST 로
// 직접 조회해서 `PGRST106: Invalid schema: private` 500 이 났습니다. private 스키마는
// 노출되지 않으므로, 같은 해시 규칙을 쓰는 public SECURITY DEFINER 함수를
// service_role 로만 호출하도록 Worker 로 옴겼습니다.
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_PATTERN = /^01[016789]\d{7,8}$/;
function normalizeInquiryEmail(value) {
  return String(value || "").trim().toLowerCase();
}
async function handleTrial(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  let body = {};
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }

  // 미인증 사용자가 타인의 이메일·휴대폰을 선점하지 못하도록 신청 기록 기능은 중단합니다.
  // 실제 무료 체험 이력은 이메일 인증이 완료된 뒤 student-session/complete_trial에서만 기록합니다.
  if (body.action === "record") {
    return json({ error: "이메일 인증 후 보호자 계정으로 로그인해 무료 체험을 등록해 주세요." }, 410);
  }
  if (body.action !== "check") return json({ error: "지원하지 않는 요청입니다." }, 400);

  const email = normalizeInquiryEmail(body.email);
  const phone = String(body.phone || "").replace(/[^0-9]/g, "");
  if (!EMAIL_PATTERN.test(email) || email.length > 200) return json({ error: "보호자 이메일 형식이 올바르지 않습니다." }, 400);
  if (!PHONE_PATTERN.test(phone)) return json({ error: "휴대폰 번호 형식이 올바르지 않습니다." }, 400);

  try {
    // Cloudflare가 전달한 실제 접속 IP를 서버 비밀키로 HMAC 처리해 원본 IP는 저장하지 않습니다.
    const clientIp = request.headers.get("cf-connecting-ip") || "unknown";
    const rateKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.SUPABASE_SERVICE_ROLE_KEY),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const rateDigest = await crypto.subtle.sign(
      "HMAC",
      rateKey,
      new TextEncoder().encode("step20-trial:" + clientIp)
    );
    const ipHash = Array.from(new Uint8Array(rateDigest), (b) => b.toString(16).padStart(2, "0")).join("");
    const allowed = await supabase(env, "rpc/consume_guardian_trial_rate_limit", {
      method: "POST",
      body: JSON.stringify({ p_ip_hash: ipHash }),
    });
    if (allowed !== true) {
      return json({ error: "무료 체험 확인 요청이 많습니다. 1시간 후 다시 시도해 주세요." }, 429, { "retry-after": "3600" });
    }

    const result = await supabase(env, "rpc/check_guardian_trial", {
      method: "POST",
      body: JSON.stringify({ p_email: email, p_phone: phone }),
    });
    if (result?.error) return json({ error: result.error }, 400);
    return json({
      eligible: result?.eligible === true,
      email_used: result?.email_used === true,
      phone_used: result?.phone_used === true,
    });
  } catch (error) {
    console.error("Trial request failed:", error);
    return json({ error: "체험 이력을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 1:1 문의 ─────────────────────────────────────────────
const INQUIRY_STATUSES = ["pending", "answered"];
const INQUIRY_LIMITS = { name: 40, email: 200, title: 120, content: 4000, note: 2000 };
async function handleInquirySubmit(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  let body = {};
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
  const name = String(body.name || "").trim();
  const email = normalizeInquiryEmail(body.email);
  const title = String(body.title || "").trim();
  const content = String(body.content || "").trim();
  if (name.length < 1 || name.length > INQUIRY_LIMITS.name) return json({ error: "이름을 1~40자로 입력해 주세요." }, 400);
  if (!EMAIL_PATTERN.test(email) || email.length > INQUIRY_LIMITS.email) return json({ error: "답변 받을 이메일 형식이 올바르지 않습니다." }, 400);
  if (title.length < 2 || title.length > INQUIRY_LIMITS.title) return json({ error: "제목을 2~120자로 입력해 주세요." }, 400);
  if (content.length < 5 || content.length > INQUIRY_LIMITS.content) return json({ error: "문의 내용을 5~4000자로 입력해 주세요." }, 400);
  if (body.agreed_privacy !== true) return json({ error: "개인정보 수집·이용에 동의해야 문의를 보낼 수 있습니다." }, 400);
  let user = null;
  try { user = await authenticate(request, env); } catch { user = null; }
  try {
    const rows = await supabase(env, "inquiries?select=id,created_at", {
      method: "POST",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({ user_id: user?.id || null, name, email, title, content, agreed_privacy: true }),
    });
    return json({ ok: true, id: rows?.[0]?.id || null, created_at: rows?.[0]?.created_at || null }, 201);
  } catch (error) {
    console.error("Inquiry insert failed:", error);
    return json({ error: "문의를 접수하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}
// ── 어드민 페이지 동시 접속 세션 (임시 최대 2개) ─────────────────────────────
// 2026-12-16 윤우님 요청: "어드민 페이지 내가 말할때까지만 두명이 동시 접속 할 수 있게"
// Supabase Auth 로그인 1개(access token의 session_id claim)를 1개 세션으로 셉니다.
// admin_sessions 에 활성(revoked_at is null) 행이 있는 세션만 관리자 API를 통과시키고,
// 새 로그인이 등록되면 최근 2개만 남기고 오래된 세션은 revoked_at 을 채운 뒤 auth.sessions 행을
// 지워 access/refresh 토큰과 Edge Function(admin-members)까지 무효로 만듭니다.
const ADMIN_MAX_SESSIONS = 2;
const ADMIN_SESSION_REVOKED_MESSAGE = "다른 기기에서 관리자 로그인이 시작되어 이 기기의 접속이 종료되었습니다. 다시 로그인해 주세요.";
function bearerToken(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
}
function adminSessionIdOf(token) {
  const sid = String(tokenClaims(token)?.session_id || "");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sid) ? sid : "";
}
async function adminSessionState(env, token) {
  const sessionId = adminSessionIdOf(token);
  if (!sessionId) return { active: false, revoked: false, sessionId: "" };
  try {
    const rows = await supabase(env, `admin_sessions?select=session_id,revoked_at&session_id=eq.${sessionId}&limit=1`);
    const row = Array.isArray(rows) ? rows[0] : null;
    return { active: !!row && !row.revoked_at, revoked: !!row && !!row.revoked_at, sessionId };
  } catch (error) {
    console.error("Admin session lookup failed:", error);
    return { active: false, revoked: false, sessionId };
  }
}
function adminRevokedJson() {
  return json({ error: ADMIN_SESSION_REVOKED_MESSAGE, code: "ADMIN_SESSION_REVOKED" }, 401);
}
async function revokeAdminSession(env, sessionId) {
  if (!sessionId) return;
  await supabase(env, `admin_sessions?session_id=eq.${sessionId}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ revoked_at: new Date().toISOString() }),
  });
  // auth.sessions 행을 지워 access/refresh 토큰을 모두 무효로 만듭니다(service_role 전용 RPC).
  try {
    await supabase(env, "rpc/admin_revoke_session", { method: "POST", body: JSON.stringify({ p_session_id: sessionId }) });
  } catch (error) {
    console.error("Admin session revoke failed:", error);
  }
}
async function registerAdminSession(env, user, token) {
  const sessionId = adminSessionIdOf(token);
  if (!sessionId) return null;
  const now = new Date().toISOString();
  await supabase(env, "admin_sessions?on_conflict=session_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ session_id: sessionId, user_id: user.id, email: user.email || null, created_at: now, last_seen_at: now }),
  });
  const rows = await supabase(env, "admin_sessions?select=session_id&revoked_at=is.null&order=created_at.desc&limit=100");
  const active = Array.isArray(rows) ? rows : [];
  const evicted = active.slice(ADMIN_MAX_SESSIONS);
  for (const row of evicted) await revokeAdminSession(env, row.session_id);
  // 오래된 폐기 기록은 정리합니다(최근 7일만 보관).
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  try { await supabase(env, `admin_sessions?revoked_at=not.is.null&revoked_at=lt.${cutoff}`, { method: "DELETE", headers: { Prefer: "return=minimal" } }); } catch {}
  return { active: Math.min(active.length, ADMIN_MAX_SESSIONS), evicted: evicted.map((row) => row.session_id) };
}
async function handleAdminSessionRegister(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const token = bearerToken(request);
  const user = await authenticate(request, env);
  if (!user?.id) {
    const state = await adminSessionState(env, token);
    return state.revoked ? adminRevokedJson() : json({ error: "관리자 로그인이 필요합니다." }, 401);
  }
  let allowed = false;
  try { allowed = await isAdminAccount(user, env); } catch { allowed = false; }
  if (!allowed) return json({ error: "관리자 권한이 없습니다." }, 403);
  if (!adminSessionIdOf(token)) return json({ error: "관리자 세션 정보를 확인하지 못했습니다." }, 400);
  try {
    const state = await adminSessionState(env, token);
    if (state.revoked) return adminRevokedJson();
    if (state.active) return json({ ok: true, max: ADMIN_MAX_SESSIONS, active: 1, evicted: 0, already: true });
    const result = await registerAdminSession(env, user, token);
    return json({ ok: true, max: ADMIN_MAX_SESSIONS, active: result.active, evicted: result.evicted.length });
  } catch (error) {
    console.error("Admin session register failed:", error);
    return json({ error: "관리자 세션을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}
async function handleAdminSessionStatus(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  try {
    const rows = await supabase(env, "admin_sessions?select=session_id&revoked_at=is.null");
    return json({ ok: true, max: ADMIN_MAX_SESSIONS, active: Array.isArray(rows) ? rows.length : 0 });
  } catch (error) {
    console.error("Admin session status failed:", error);
    return json({ ok: true, max: ADMIN_MAX_SESSIONS });
  }
}
async function handleAdminSessionRelease(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const sessionId = adminSessionIdOf(bearerToken(request));
  if (!sessionId) return json({ error: "관리자 세션 정보를 확인하지 못했습니다." }, 400);
  try {
    const rows = await supabase(env, `admin_sessions?select=session_id,revoked_at,user_id&session_id=eq.${sessionId}&limit=1`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (row && !row.revoked_at) await revokeAdminSession(env, sessionId);
    return json({ ok: true });
  } catch (error) {
    console.error("Admin session release failed:", error);
    return json({ error: "로그아웃 처리에 실패했습니다." }, 500);
  }
}
async function requireAdmin(request, env) {
  const token = bearerToken(request);
  const user = await authenticate(request, env);
  if (!user?.id) {
    const state = await adminSessionState(env, token);
    return { error: state.revoked ? adminRevokedJson() : json({ error: "관리자 로그인이 필요합니다." }, 401) };
  }
  let allowed = false;
  try { allowed = await isAdminAccount(user, env); } catch { allowed = false; }
  if (!allowed) return { error: json({ error: "관리자 권한이 없습니다." }, 403) };
  const state = await adminSessionState(env, token);
  if (!state.active) return { error: state.revoked ? adminRevokedJson() : json({ error: "관리자 세션이 확인되지 않았습니다. 다시 로그인해 주세요.", code: "ADMIN_SESSION_REQUIRED" }, 401) };
  return { user };
}
async function handleAdminInquiries(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const afterAdmin = url.pathname.replace(/^\/api\/admin\/inquiries/, "").replace(/^\//, "");
  const listFields = "id,user_id,name,email,title,content,status,admin_note,answered_at,created_at";
  try {
    if (request.method === "GET" && !afterAdmin) {
      const status = String(url.searchParams.get("status") || "all");
      const filter = INQUIRY_STATUSES.includes(status) ? `&status=eq.${status}` : "";
      const rows = await supabase(env, `inquiries?select=${listFields}&order=created_at.desc&limit=200${filter}`);
      return json({ inquiries: Array.isArray(rows) ? rows : [] });
    }
    if (request.method === "PATCH" && afterAdmin) {
      const id = decodeURIComponent(afterAdmin);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        return json({ error: "문의 번호가 올바르지 않습니다." }, 400);
      }
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
      const patch = {};
      if (body.status !== undefined) {
        if (!INQUIRY_STATUSES.includes(String(body.status))) return json({ error: "문의 상태가 올바르지 않습니다." }, 400);
        patch.status = String(body.status);
        patch.answered_at = patch.status === "answered" ? new Date().toISOString() : null;
      }
      if (body.admin_note !== undefined) {
        const note = String(body.admin_note ?? "").trim();
        if (note.length > INQUIRY_LIMITS.note) return json({ error: "관리자 메모는 2000자까지 저장됩니다." }, 400);
        patch.admin_note = note || null;
      }
      if (!Object.keys(patch).length) return json({ error: "변경할 내용이 없습니다." }, 400);
      const rows = await supabase(env, `inquiries?id=eq.${id}&select=${listFields}`, {
        method: "PATCH",
        headers: { prefer: "return=representation" },
        body: JSON.stringify(patch),
      });
      if (!Array.isArray(rows) || !rows.length) return json({ error: "해당 문의를 찾지 못했습니다." }, 404);
      return json({ inquiry: rows[0] });
    }
    return json({ error: "지원하지 않는 요청입니다." }, 405);
  } catch (error) {
    console.error("Admin inquiry request failed:", error);
    return json({ error: "문의를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 어드민 문제 검수 ─────────────────────────────────
// 관리자 페이지 「문제 검수」 탭이 단원별 문제를 읽고 직접 풀어볼 수 있도록 내려 줍니다.
const ADMIN_QUESTION_FIELDS = "id,unit_id,question,question_type,options,answer,acceptable_answers,explanation,difficulty,topic_name,image_url,image_alt,svg_markup,set_no,created_at,generation_run_id";

// 같은 학년·학기·과목에서 단원명이 같은 단원을 한 묶음으로 돌려 줍니다(앱과 같은 기준).
// 5-2 과학처럼 출판사마다 2·3단원 번호가 서로 바뀐 단원도 이름으로 묶이도록 단원 번호는 키에 넣지 않습니다.
function groupAdminUnits(units, countByUnit) {
  const groups = new Map();
  for (const unit of units || []) {
    const key = normalizeUnitName(unit.unit_name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(unit);
  }
  return [...groups.entries()].map(([key, members]) => {
    const sorted = [...members].sort((a, b) => Number(a.id) - Number(b.id));
    const count = sorted.reduce((sum, unit) => sum + (countByUnit.get(Number(unit.id)) || 0), 0);
    return {
      group_key: key,
      unit_number: sorted[0].unit_number,
      unit_name: sorted[0].unit_name,
      representative_id: sorted[0].id,
      member_ids: sorted.map((unit) => unit.id),
      publishers: [...new Set(sorted.map((unit) => unit.publisher))],
      question_count: count,
    };
  }).sort((a, b) => (Number(a.unit_number) || 0) - (Number(b.unit_number) || 0) || String(a.unit_name).localeCompare(String(b.unit_name), "ko"));
}

async function handleAdminQuestions(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return json({ error: "GET 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  try {
    const grade = Number(url.searchParams.get("grade"));
    const semester = Number(url.searchParams.get("semester"));
    const subject = String(url.searchParams.get("subject") || "").trim();
    const unitId = Number(url.searchParams.get("unitId") || 0);
    if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년을 1~6 중에서 선택해 주세요." }, 400);
    if (![1, 2].includes(semester)) return json({ error: "학기를 선택해 주세요." }, 400);
    if (!subject) return json({ error: "과목을 선택해 주세요." }, 400);

    const units = await supabase(env,
      `textbook_units?select=id,grade,semester,subject,publisher,unit_number,unit_name,detailed_topics,verification_status&grade=eq.${grade}&semester=eq.${semester}&subject=eq.${encodeURIComponent(subject)}&order=unit_number.asc&limit=200`);
    // 검수 탭은 아직 'verified'로 올리지 않은 단원(기존 문제가 쌓인 예측 단원 포함)도 보여 줍니다.
    // 테스트 시드만 빼고, 출판사만 다른 같은 단원은 한 줄로 묶습니다.
    const usable = (units || []).filter((unit) => !["TEST-SEED", "테스트용(임시)"].includes(unit.publisher));
    if (!usable.length) return json({ units: [], questions: [], message: `${grade}학년 ${semester}학기 ${subject}에 등록된 단원이 없습니다.` });

    const ids = usable.map((unit) => Number(unit.id));
    const questionRows = await supabaseAll(env, `questions?select=unit_id,set_no&unit_id=in.(${ids.join(",")})`, { maxRows: 40000 });
    const countByUnit = new Map();
    for (const row of questionRows || []) {
      const key = Number(row.unit_id);
      countByUnit.set(key, (countByUnit.get(key) || 0) + 1);
    }
    const unitGroups = groupAdminUnits(usable, countByUnit);
    if (!unitId) return json({ units: unitGroups, questions: [] });

    const group = unitGroups.find((item) => item.member_ids.map(Number).includes(unitId)) || null;
    if (!group) return json({ error: "선택한 단원을 찾지 못했습니다.", units: unitGroups, questions: [] }, 404);
    const memberIds = group.member_ids.join(",");
    const setParam = url.searchParams.get("set");
    const setNo = setParam == null || setParam === "" ? null : Number(setParam);
    const setFilter = setNo ? `&set_no=eq.${setNo}` : "";
    const requested = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 100);
    // 학생 출제에서만 빼 둔 문제(ADMIN_ONLY 실행)는 여기서도 🙈 배지로 표시합니다.
    const adminOnlyIds = await adminOnlyRunIds(env);
    const questions = await supabase(env,
      `questions?select=${ADMIN_QUESTION_FIELDS}&unit_id=in.(${memberIds})${setFilter}&order=set_no.asc.nullsfirst,id.asc&limit=${requested}`);
    const memberIdSet = new Set(group.member_ids.map(Number));
    const setRows = questionRows.filter((row) => memberIdSet.has(Number(row.unit_id)));
    const sets = [...new Set((setRows || []).map((row) => row.set_no).filter((value) => value != null))].sort((a, b) => a - b);
    const representative = usable.find((unit) => Number(unit.id) === Number(group.representative_id)) || usable[0];
    return json({
      units: unitGroups,
      unit: {
        ...group,
        grade,
        semester,
        subject,
        topics: (representative?.detailed_topics || []).map((topic) => topic.topic_title).filter(Boolean),
      },
      sets,
      set_no: setNo,
      questions: Array.isArray(questions)
        // 어드민 검수 화면도 학생 화면과 같은 밑줄 길이로 보여 줘야 지적할 것이 없다.
        ? questions.map((row) => {
          // 학생 출제에서만 빼 둔(ADMIN_ONLY) 문제는 카드에 🙈 배지를 달아 헷갈리지 않게 합니다.
          const marked = adminOnlyIds.includes(row?.generation_run_id) ? { ...row, student_hidden: true } : row
          return marked?.question_type === "주관식"
            ? { ...marked, question: normalizeShortBlank(marked.question, marked.answer) }
            : marked
        })
        : [],
      total: group.question_count,
    });
  } catch (error) {
    console.error("Admin question review failed:", error);
    return json({ error: "문제를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 어드민 문제 검수(학년 → 학기 → 과목 → 단원 → 장) ─────────────────────
// 「📚 문제 검수」 탭은 위에서부터 차례로 좁혀 고른 장(단원 안 소주제)에 실제로 출제되는
// 활성 문제를 전부 한 화면에 늘어놓고, 정답·해설까지 바로 보며 신고하는 검수 화면입니다.
// 활성 문제 = 앱과 같은 기준(완료된 생성 실행에 속한 문제). 신고로 격리된 실행은 완료가 아니라 자동으로 빠집니다.
// 테스트 시드 단원(TEST-SEED·테스트용(임시))은 목록에서 뺍니다.
const INSPECT_TEST_PUBLISHERS = ["TEST-SEED", "테스트용(임시)"];
// edit_count: edited_at이 바뀔 때마다 DB 트리거(questions_bump_edit_count)가 1씩 올려 둔 검수 수정 횟수.
const INSPECT_QUESTION_FIELDS = "id,unit_id,question,question_type,options,answer,acceptable_answers,explanation,difficulty,topic_name,image_url,image_alt,svg_markup,set_no,generation_run_id,created_at,edited_at,edit_note,edit_count";
const INSPECT_MAX_QUESTIONS = 400;
// 완료된 생성 실행 목록은 5분 동안 기억해 매 요청마다 DB를 다시 읽지 않습니다.
let activeRunCache = { at: 0, ids: [] };
async function activeGenerationRunIds(env) {
  const now = Date.now();
  if (activeRunCache.ids.length && now - activeRunCache.at < 5 * 60 * 1000) return activeRunCache.ids;
  const rows = await supabase(env, "generation_runs?select=id&status=eq.completed&limit=500");
  const ids = (Array.isArray(rows) ? rows : [])
    .map((row) => row.id)
    .filter((id) => id && id !== QUESTION_REPORT_QUARANTINE_RUN);
  if (ids.length) activeRunCache = { at: now, ids };
  return ids;
}
// 「학생 출제 제외(어드민 전용 보관)」 실행: 생성 실행의 error_message가 이 표시로 시작하면
// 그 실행에 속한 문제는 학생에게 나가지 않고(status=failed라 출제 RPC가 내려 주지 않음)
// 어드민 「📚 문제 검수」에서만 계속 보입니다. 문제를 지우지 않고 되돌릴 수 있게 보관만 합니다.
const ADMIN_ONLY_RUN_PREFIX = "ADMIN_ONLY:";
async function adminOnlyRunIds(env) {
  const rows = await supabase(env,
    `generation_runs?select=id&status=eq.failed&error_message=like.${encodeURIComponent(`${ADMIN_ONLY_RUN_PREFIX}*`)}&limit=100`);
  return (Array.isArray(rows) ? rows : [])
    .map((row) => row.id)
    .filter((id) => id && id !== QUESTION_REPORT_QUARANTINE_RUN);
}
// 출판사만 다른 같은 단원들의 장(소주제) 목록을 교과서 순서(topic_order)로 합칩니다.
function inspectTopicTitles(units) {
  const seen = new Map();
  for (const unit of units || []) {
    for (const topic of Array.isArray(unit?.detailed_topics) ? unit.detailed_topics : []) {
      const title = String(topic?.topic_title || "").trim();
      if (!title || seen.has(title)) continue;
      seen.set(title, Number(topic?.topic_order) || 0);
    }
  }
  return [...seen.entries()].sort((a, b) => a[1] - b[1]).map(([title]) => title);
}
function inspectTopicBreakdown(units, rows) {
  const titles = inspectTopicTitles(units);
  // 출판사별 장 이름을 모두 합치면 띄어쓰기·문장부호만 다른 제목과 0문제 장이 수십 줄씩 보여
  // 검수 필터가 지저분해집니다. 실제 활성 문제가 있는 장만 장 목록에 남깁니다.
  const topics = titles
    .map((title) => ({
      title,
      count: rows.filter((row) => String(row.topic_name || "") === title).length,
    }))
    .filter((item) => item.count > 0);
  // 장이 비어 있는 문제(옛 세트)는 어느 장에도 안 들어가므로 따로 세어 둡니다.
  const untopiced_count = rows.filter((row) => !titles.includes(String(row.topic_name || ""))).length;
  return { topics, untopiced_count };
}
async function handleAdminQuestionInspect(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return json({ error: "GET 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  try {
    const grade = Number(url.searchParams.get("grade"));
    const semester = Number(url.searchParams.get("semester"));
    const subject = String(url.searchParams.get("subject") || "").trim();
    const unitId = Number(url.searchParams.get("unitId") || 0);
    // topic이 비어 있으면 '장 전체', '__none'이면 장이 지정되지 않은 문제만 봅니다.
    const topic = String(url.searchParams.get("topic") || "").trim();
    if (![1, 2, 3, 4, 5, 6].includes(grade)) return json({ error: "학년을 1~6 중에서 선택해 주세요." }, 400);
    if (![1, 2].includes(semester)) return json({ error: "학기를 선택해 주세요." }, 400);
    if (!subject) return json({ error: "과목을 선택해 주세요." }, 400);
    if (topic && topic !== "__none" && topic.length > 200) return json({ error: "장 이름이 올바르지 않습니다." }, 400);

    const units = await supabase(env,
      `textbook_units?select=id,grade,semester,subject,publisher,unit_number,unit_name,detailed_topics,verification_status&grade=eq.${grade}&semester=eq.${semester}&subject=eq.${encodeURIComponent(subject)}&order=unit_number.asc&limit=200`);
    const usable = (units || []).filter((unit) => !INSPECT_TEST_PUBLISHERS.includes(unit.publisher));
    if (!usable.length) return json({ units: [], total: 0, message: `${grade}학년 ${semester}학기 ${subject}에 등록된 단원이 없습니다.` });

    const runIds = await activeGenerationRunIds(env);
    if (!runIds.length) return json({ units: [], total: 0, message: "출제 가능한 문제(완료된 생성 실행)가 아직 없습니다." });
    // 학생 출제에서만 빼 둔 실행(어드민 전용 보관)은 단원·장별 개수에는 넣지 않고(출제 가능 수 유지),
    // 단원을 고른 뒤 문제 목록에만 🙈 배지와 함께 더합니다.
    const adminOnlyIds = await adminOnlyRunIds(env);

    // 이 학년·학기·과목 단원에 속한 활성 문제의 단원·장 목록만 읽어 옵니다(문제 본문은 고른 뒤에 읽습니다).
    const ids = usable.map((unit) => Number(unit.id));
    const indexRows = await supabaseAll(env,
      `questions?select=id,unit_id,topic_name&unit_id=in.(${ids.join(",")})&generation_run_id=in.(${runIds.join(",")})&order=id.asc`,
      { maxRows: 30000 });
    const countByUnit = new Map();
    for (const row of indexRows || []) {
      const key = Number(row.unit_id);
      countByUnit.set(key, (countByUnit.get(key) || 0) + 1);
    }
    const unitGroups = groupAdminUnits(usable, countByUnit).map((group) => {
      const memberIds = group.member_ids.map(Number);
      const memberUnits = usable.filter((unit) => memberIds.includes(Number(unit.id)));
      const groupRows = (indexRows || []).filter((row) => memberIds.includes(Number(row.unit_id)));
      return { ...group, ...inspectTopicBreakdown(memberUnits, groupRows) };
    });
    const total = (indexRows || []).length;
    if (!unitId) {
      return json({ units: unitGroups, total, grade, semester, subject });
    }

    const group = unitGroups.find((item) => item.member_ids.map(Number).includes(unitId)) || null;
    if (!group) return json({ error: "선택한 단원을 찾지 못했습니다.", units: unitGroups, total }, 404);
    const filters = [
      `unit_id=in.(${group.member_ids.join(",")})`,
    ];
    if (topic && topic !== "__none") filters.push(`topic_name=eq.${encodeURIComponent(topic)}`);
    const fetchInspectRows = (runList) => supabaseAll(env,
      `questions?select=${INSPECT_QUESTION_FIELDS}&${filters.join("&")}&generation_run_id=in.(${runList.join(",")})&order=set_no.asc.nullsfirst,id.asc`,
      { maxRows: 4000 });
    const [studentFetched, hiddenFetched] = await Promise.all([
      fetchInspectRows(runIds),
      adminOnlyIds.length ? fetchInspectRows(adminOnlyIds) : Promise.resolve([]),
    ]);
    // 장 이름에 쉼표·괄호가 들어가는 경우가 있어, '장 미지정'은 목록을 받은 뒤 코드에서 걸러 냅니다.
    const keepTopic = (rows) => (topic === "__none"
      ? (rows || []).filter((row) => {
        const titles = group.topics.map((item) => String(item.title));
        return !titles.includes(String(row.topic_name || ""));
      })
      : (rows || []));
    const studentRows = keepTopic(studentFetched);
    const hiddenRows = keepTopic(hiddenFetched).map((row) => ({ ...row, student_hidden: true }));
    // 학생에게 나가는 문제와 학생 출제에서만 뺀 문제를 세트·ID 순서로 함께 보여 줍니다.
    const questions = [...studentRows, ...hiddenRows].sort((a, b) => {
      const sa = a.set_no == null ? Number.MAX_SAFE_INTEGER : Number(a.set_no);
      const sb = b.set_no == null ? Number.MAX_SAFE_INTEGER : Number(b.set_no);
      if (sa !== sb) return sa - sb;
      return Number(a.id) - Number(b.id);
    });
    // 이미 접수된(미처리) 신고가 있는 문제는 카드에 '신고 접수됨' 배지를 답니다.
    const pending = await supabase(env, "question_reports?select=question_id&status=eq.pending&limit=1000");
    const reported = [...new Set((Array.isArray(pending) ? pending : [])
      .map((row) => Number(row.question_id))
      .filter((id) => Number.isInteger(id) && id > 0))];
    return json({
      units: unitGroups,
      total,
      unit: {
        ...group,
        grade,
        semester,
        subject,
        publishers: group.publishers,
      },
      topic: topic || null,
      question_total: studentRows.length,
      hidden_total: hiddenRows.length,
      truncated: questions.length > INSPECT_MAX_QUESTIONS,
      questions: questions.slice(0, INSPECT_MAX_QUESTIONS)
        .map((row) => (row?.question_type === "주관식"
          ? { ...row, question: normalizeShortBlank(row.question, row.answer) }
          : row)),
      reported_question_ids: reported,
    });
  } catch (error) {
    console.error("Admin question inspect failed:", error);
    return json({ error: "문제를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 공지사항 ─────────────────────────────────────────────
// 학습 앱은 공개된 공지만(Worker의 GET /api/notices) 받아 보고,
// 어드민 페이지는 관리자 인증을 거쳐 전체 공지를 조회·작성·수정·삭제합니다.
const NOTICE_LIMITS = { title: 120, content: 8000 };
const NOTICE_PUBLIC_FIELDS = "id,title,content,is_pinned,created_at,updated_at";
const NOTICE_ADMIN_FIELDS = "id,title,content,is_pinned,is_published,created_by,created_at,updated_at";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// 작성(POST)은 제목·내용이 모두 필요하고, 수정(PATCH)은 보낸 항목만 바꿉니다.
function parseNoticeInput(body, partial = false) {
  const patch = {};
  if (!partial || body.title !== undefined) {
    const title = String(body.title ?? "").trim();
    if (title.length < 2 || title.length > NOTICE_LIMITS.title) return { error: `제목을 2~${NOTICE_LIMITS.title}자로 입력해 주세요.` };
    patch.title = title;
  }
  if (!partial || body.content !== undefined) {
    const content = String(body.content ?? "").trim();
    if (content.length < 2 || content.length > NOTICE_LIMITS.content) return { error: `내용을 2~${NOTICE_LIMITS.content}자로 입력해 주세요.` };
    patch.content = content;
  }
  if (body.is_pinned !== undefined) patch.is_pinned = body.is_pinned === true;
  if (body.is_published !== undefined) patch.is_published = body.is_published === true;
  return { patch };
}
async function handlePublicNotices(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return json({ error: "GET 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  try {
    const rows = await supabase(env, `notices?select=${NOTICE_PUBLIC_FIELDS}&is_published=eq.true&order=is_pinned.desc,created_at.desc&limit=100`);
    return json({ ok: true, notices: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error("Notice list failed:", error);
    return json({ error: "공지사항을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}
async function handleAdminNotices(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const afterAdmin = url.pathname.replace(/^\/api\/admin\/notices/, "").replace(/^\//, "");
  try {
    if (request.method === "GET" && !afterAdmin) {
      const rows = await supabase(env, `notices?select=${NOTICE_ADMIN_FIELDS}&order=is_pinned.desc,created_at.desc&limit=200`);
      return json({ notices: Array.isArray(rows) ? rows : [] });
    }
    if (request.method === "POST" && !afterAdmin) {
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
      const parsed = parseNoticeInput(body);
      if (parsed.error) return json({ error: parsed.error }, 400);
      const rows = await supabase(env, `notices?select=${NOTICE_ADMIN_FIELDS}`, {
        method: "POST",
        headers: { prefer: "return=representation" },
        body: JSON.stringify({ ...parsed.patch, created_by: auth.user.id }),
      });
      if (!Array.isArray(rows) || !rows.length) return json({ error: "공지를 등록하지 못했습니다." }, 500);
      return json({ notice: rows[0] }, 201);
    }
    if ((request.method === "PATCH" || request.method === "DELETE") && afterAdmin) {
      const id = decodeURIComponent(afterAdmin);
      if (!UUID_PATTERN.test(id)) return json({ error: "공지 번호가 올바르지 않습니다." }, 400);
      if (request.method === "DELETE") {
        const rows = await supabase(env, `notices?id=eq.${id}&select=id`, { method: "DELETE", headers: { prefer: "return=representation" } });
        if (!Array.isArray(rows) || !rows.length) return json({ error: "해당 공지를 찾지 못했습니다." }, 404);
        return json({ ok: true, deleted: rows[0].id });
      }
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
      const parsed = parseNoticeInput(body, true);
      if (parsed.error) return json({ error: parsed.error }, 400);
      if (!Object.keys(parsed.patch).length) return json({ error: "변경할 내용이 없습니다." }, 400);
      const rows = await supabase(env, `notices?id=eq.${id}&select=${NOTICE_ADMIN_FIELDS}`, {
        method: "PATCH",
        headers: { prefer: "return=representation" },
        body: JSON.stringify({ ...parsed.patch, updated_at: new Date().toISOString() }),
      });
      if (!Array.isArray(rows) || !rows.length) return json({ error: "해당 공지를 찾지 못했습니다." }, 404);
      return json({ notice: rows[0] });
    }
    return json({ error: "지원하지 않는 요청입니다." }, 405);
  } catch (error) {
    console.error("Admin notice request failed:", error);
    return json({ error: "공지를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 월간 학습결과표 ────────────────────────────────────────────
// 보호자가 만든 공개 링크(/report/:code)로 그 달의 실제 풀이 기록을 집계합니다.
// 링크는 128비트 난수 코드라 추측할 수 없고, 응답에는 학생 이름·학년·학습 통계만 담습니다.
// 보호자 이메일·전화번호·계정 ID·학교명은 절대 내보내지 않습니다.
const REPORT_CODE_PATTERN = /^[a-f0-9]{32}$/;
const REPORT_SUBJECT_ORDER = ["국어", "수학", "통합", "사회", "과학", "도덕", "영어"];
const REPORT_TYPE_LABELS = { c: "5지선다", ox: "OX형", s: "주관식" };
const REPORT_TTL_DAYS = 365;

function createReportCode() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}
function monthBounds(yearMonth) {
  const [year, month] = yearMonth.split("-").map(Number);
  const start = `${yearMonth}-01T00:00:00+09:00`;
  const end = month === 12
    ? `${year + 1}-01-01T00:00:00+09:00`
    : `${year}-${String(month + 1).padStart(2, "0")}-01T00:00:00+09:00`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start, end, daysInMonth, days: Array.from({ length: daysInMonth }, (_, index) => index + 1) };
}
function reportPercent(correct, total) {
  return total > 0 ? Math.round((correct / total) * 100) : null;
}
function reportWeek(day) {
  return Math.min(5, Math.floor((day - 1) / 7) + 1);
}
function subjectOrder(name) {
  const index = REPORT_SUBJECT_ORDER.indexOf(name);
  return index < 0 ? REPORT_SUBJECT_ORDER.length : index;
}
function aggregateReportSessions(sessions) {
  const subjects = new Map();
  const types = new Map();
  const weeks = new Map();
  const units = new Map();
  const studyDays = new Set();
  let total = 0;
  let correct = 0;

  for (const session of sessions) {
    const answers = session?.answers && typeof session.answers === "object" ? session.answers : {};
    const questions = Array.isArray(session?.questions) ? session.questions : [];
    const subjectName = String(session?.subject || "").trim() || "기타";
    const sessionDay = seoulDay(session?.created_at || new Date());
    let answered = 0;

    for (const [key, value] of Object.entries(answers)) {
      const question = questions[Number(key)];
      if (!question) continue;
      const isCorrect = value?.is_correct === true;
      answered += 1;
      total += 1;
      if (isCorrect) correct += 1;

      const subject = subjects.get(subjectName) || { subject: subjectName, total: 0, correct: 0, units: new Map() };
      subject.total += 1;
      if (isCorrect) subject.correct += 1;
      const unitName = String(question.unit || "").trim();
      if (unitName) {
        const subjectUnit = subject.units.get(unitName) || { name: unitName, total: 0, correct: 0 };
        subjectUnit.total += 1;
        if (isCorrect) subjectUnit.correct += 1;
        subject.units.set(unitName, subjectUnit);

        const allUnit = units.get(unitName) || { name: unitName, subject: subjectName, total: 0, correct: 0 };
        allUnit.total += 1;
        if (isCorrect) allUnit.correct += 1;
        units.set(unitName, allUnit);
      }
      subjects.set(subjectName, subject);

      const typeKey = question.t === "c" ? "c" : question.t === "ox" ? "ox" : "s";
      const type = types.get(typeKey) || { type: typeKey, label: REPORT_TYPE_LABELS[typeKey], total: 0, correct: 0 };
      type.total += 1;
      if (isCorrect) type.correct += 1;
      types.set(typeKey, type);

      const weekNumber = reportWeek(Number(sessionDay.slice(8, 10)));
      const week = weeks.get(weekNumber) || { week: weekNumber, total: 0, correct: 0 };
      week.total += 1;
      if (isCorrect) week.correct += 1;
      weeks.set(weekNumber, week);
    }
    if (answered > 0) studyDays.add(sessionDay);
  }

  const subjectList = [...subjects.values()]
    .map((subject) => ({
      subject: subject.subject,
      total: subject.total,
      correct: subject.correct,
      accuracy: reportPercent(subject.correct, subject.total),
      units: [...subject.units.values()]
        .map((unit) => ({ ...unit, accuracy: reportPercent(unit.correct, unit.total) }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "ko")),
    }))
    .sort((a, b) => subjectOrder(a.subject) - subjectOrder(b.subject) || b.total - a.total);

  const unitList = [...units.values()]
    .map((unit) => ({ ...unit, accuracy: reportPercent(unit.correct, unit.total) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "ko"));

  const rankedUnits = unitList.filter((unit) => unit.total >= 3);
  const bestUnits = rankedUnits
    .filter((unit) => unit.accuracy >= 70)
    .sort((a, b) => b.accuracy - a.accuracy || b.total - a.total)
    .slice(0, 2);
  const needsUnits = rankedUnits
    .filter((unit) => unit.accuracy < 70)
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total)
    .slice(0, 2);
  const rankedSubjects = subjectList.filter((subject) => subject.total >= 10);
  const bestSubject = rankedSubjects
    .slice()
    .sort((a, b) => b.accuracy - a.accuracy || b.total - a.total)[0] || null;
  const weakestSubject = rankedSubjects
    .slice()
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total)[0] || null;

  return {
    total,
    correct,
    studyDays: [...studyDays].sort(),
    subjects: subjectList,
    units: unitList,
    types: ["c", "ox", "s"]
      .filter((type) => types.has(type))
      .map((type) => {
        const item = types.get(type);
        return { ...item, accuracy: reportPercent(item.correct, item.total) };
      }),
    weeks: [...weeks.values()]
      .sort((a, b) => a.week - b.week)
      .map((week) => ({ ...week, label: `${week.week}주차`, accuracy: reportPercent(week.correct, week.total) })),
    insights: {
      best_units: bestUnits,
      needs_units: needsUnits,
      best_subject: bestSubject,
      weakest_subject: weakestSubject,
    },
  };
}
function reportEncouragement({ yearMonth, total, accuracy, studyDays }) {
  const month = Number(yearMonth.slice(5, 7));
  if (!total) return `${month}월에는 아직 학습 기록이 없어요.`;
  if (accuracy >= 90) return `${month}월 정답률 ${accuracy}%! 매일 쌓은 힘이 그대로 드러났어요.`;
  if (accuracy >= 80) return `${month}월 정답률 ${accuracy}%. 꾸준히 풀어 낸 ${studyDays}일이 큰 힘이 되었어요.`;
  if (accuracy >= 70) return `${month}월에 ${studyDays}일 동안 ${total}문제를 풀었어요. 틀린 문제를 한 번 더 보면 정답률이 쑥 올라요.`;
  return `${month}월에 ${studyDays}일 동안 ${total}문제를 풀었어요. 오답노트부터 하나씩 다시 풀어 봐요.`;
}
function buildMonthlyReport({ student, yearMonth, sessions, daysInMonth }) {
  const stats = aggregateReportSessions(Array.isArray(sessions) ? sessions : []);
  const accuracy = reportPercent(stats.correct, stats.total);
  const currentMonth = currentSeoulMonth();
  const daysElapsed = yearMonth === currentMonth
    ? Number(seoulParts().day)
    : yearMonth > currentMonth ? 0 : daysInMonth;
  return {
    has_data: stats.total > 0,
    year_month: yearMonth,
    month: Number(yearMonth.slice(5, 7)),
    month_label: `${Number(yearMonth.slice(5, 7))}월`,
    period: {
      start: `${yearMonth}-01`,
      end: `${yearMonth}-${String(daysInMonth).padStart(2, "0")}`,
      days: daysInMonth,
    },
    student: { name: String(student.display_name || "우리 아이"), grade: Number(student.grade) || null },
    totals: {
      questions: stats.total,
      correct: stats.correct,
      accuracy,
      study_days: stats.studyDays.length,
      days_elapsed: daysElapsed,
    },
    subjects: stats.subjects,
    units: stats.units,
    types: stats.types,
    weeks: stats.weeks,
    insights: stats.insights,
    encouragement: reportEncouragement({ yearMonth, total: stats.total, accuracy, studyDays: stats.studyDays.length }),
  };
}

async function handlePublicReport(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return json({ error: "GET 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const code = decodeURIComponent(new URL(request.url).pathname.replace(/^\/api\/report\//, "")).replace(/\/+$/, "");
  if (!REPORT_CODE_PATTERN.test(code)) return json({ error: "결과표를 찾을 수 없습니다." }, 404);
  try {
    const rows = await supabase(env,
      `monthly_reports?select=id,student_id,year_month,created_at,expires_at&report_code=eq.${code}&limit=1`);
    const report = rows?.[0];
    if (!report) return json({ error: "결과표를 찾을 수 없습니다. 링크를 다시 확인해 주세요." }, 404);
    if (new Date(report.expires_at).getTime() <= Date.now()) {
      return json({ error: "결과표 링크가 만료되었습니다. 보호자에게 새 링크를 요청해 주세요." }, 410);
    }
    const students = await supabase(env,
      `student_profiles?select=id,display_name,grade&id=eq.${report.student_id}&limit=1`);
    const student = students?.[0];
    if (!student) return json({ error: "결과표를 찾을 수 없습니다." }, 404);
    const { start, end, daysInMonth } = monthBounds(report.year_month);
    const sessions = await supabase(env,
      `student_quiz_sessions?select=id,subject,grade,semester,questions,answers,created_at&student_id=eq.${report.student_id}&created_at=gte.${encodeURIComponent(start)}&created_at=lt.${encodeURIComponent(end)}&order=created_at.asc`);
    const payload = buildMonthlyReport({ student, yearMonth: report.year_month, sessions, daysInMonth });
    return json({ ok: true, report: payload }, 200, { "cache-control": "no-store" });
  } catch (error) {
    console.error("Monthly report lookup failed:", error);
    return json({ error: "결과표를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

async function handleCreateReport(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const user = await authenticate(request, env);
  if (!user?.id) return json({ error: "로그인이 필요합니다." }, 401);
  let body = {};
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
  const student = await getOwnedStudent(body, user, env);
  if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
  const yearMonth = String(body.year_month || "").trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
    return json({ error: "결과표를 만들 월(YYYY-MM)을 확인해 주세요." }, 400);
  }
  const currentMonth = currentSeoulMonth();
  if (yearMonth > currentMonth) return json({ error: "아직 끝나지 않은 달의 결과표는 만들 수 없습니다." }, 400);
  if (yearMonth < "2020-01") return json({ error: "지원하지 않는 기간입니다." }, 400);
  try {
    const existing = await supabase(env,
      `monthly_reports?select=report_code,year_month,created_at,expires_at&user_id=eq.${user.id}&student_id=eq.${student.id}&year_month=eq.${yearMonth}&order=created_at.desc&limit=5`);
    const alive = (existing || []).find((row) => new Date(row.expires_at).getTime() > Date.now());
    const origin = new URL(request.url).origin;
    if (alive) {
      return json({
        ok: true, reused: true, code: alive.report_code, path: `/report/${alive.report_code}`,
        url: `${origin}/report/${alive.report_code}`, year_month: alive.year_month,
        created_at: alive.created_at, expires_at: alive.expires_at,
      });
    }
    const code = createReportCode();
    const expiresAt = new Date(Date.now() + REPORT_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const inserted = await supabase(env, "monthly_reports?select=report_code,year_month,created_at,expires_at", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        report_code: code, user_id: user.id, student_id: student.id, year_month: yearMonth, expires_at: expiresAt,
      }),
    });
    const row = Array.isArray(inserted) ? inserted[0] : null;
    if (!row) return json({ error: "결과표 링크를 만들지 못했습니다." }, 500);
    return json({
      ok: true, reused: false, code: row.report_code, path: `/report/${row.report_code}`,
      url: `${origin}/report/${row.report_code}`, year_month: row.year_month,
      created_at: row.created_at, expires_at: row.expires_at,
    }, 201);
  } catch (error) {
    console.error("Monthly report create failed:", error);
    return json({ error: "결과표 링크를 만들지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 문제 신고 ────────────────────────────────────────────────
// 학생이 문제를 풀다가 이상한 점을 찾으면 풀이 화면의 「신고」 버튼으로 바로 접수합니다.
// 서버가 문제 원문·보기·정답과 학년·과목·단원을 스냅샷으로 함께 저장하므로,
// 나중에 문제가 지워지거나 고쳐져도 접수 당시 내용을 그대로 확인할 수 있습니다.
// 접수만 하고 학습 흐름은 막지 않습니다(검토·격리는 어드민 탭에서).
const QUESTION_REPORT_REASONS = ["정답 오류", "문장·문제 이상", "그림 이상", "기타", "오류 신고"];
const QUESTION_REPORT_STATUSES = ["pending", "resolved", "quarantined"];
// 신고받은 문제를 숨길 때 옮겨 두는 실행입니다(감사 · failed).
// 앱 문제 출제 RPC는 완료(completed) 실행의 문제만 내려주므로 이 실행으로 옮기면 화면에서 사라집니다(삭제 없음).
const QUESTION_REPORT_QUARANTINE_RUN = "bf513d04-f67f-46ef-af0f-491f7e1acb78";
const QUESTION_REPORT_FIELDS = "id,question_id,student_id,user_id,grade,semester,subject,unit_id,unit_name,question_type,question_text,question_options,question_answer,reason,status,reviewed_at,quarantined_from_run_id,created_at";

async function ownedStudentProfile(userId, studentId, env) {
  if (!studentId) return null;
  const rows = await supabase(env, `student_profiles?select=id&id=eq.${encodeURIComponent(studentId)}&guardian_user_id=eq.${encodeURIComponent(userId)}&limit=1`);
  return Array.isArray(rows) && rows.length ? rows[0].id : null;
}

async function handleQuestionReportSubmit(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const user = await authenticate(request, env);
  if (!user?.id) return json({ error: "로그인이 필요합니다." }, 401);
  let body = {};
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
  const questionId = Number(body.question_id);
  if (!Number.isInteger(questionId) || questionId <= 0) return json({ error: "신고할 문제를 찾지 못했습니다." }, 400);
  // 사유 칩 + 직접 적은 메모를 합친 문자열(최대 300자)을 그대로 저장합니다. 고르지 않고 바로 신고해도 기본 사유를 둡니다.
  const requested = String(body.reason || "").trim().slice(0, 300);
  const reason = QUESTION_REPORT_REASONS.includes(requested) ? requested : (requested || "오류 신고");
  try {
    // 같은 문제를 이미 신고해 두었다면 새 행을 만들지 않고 그 신고를 그대로 돌려 줍니다.
    const existing = await supabase(env, `question_reports?user_id=eq.${user.id}&question_id=eq.${questionId}&status=eq.pending&select=id,status,reason,created_at&limit=1`);
    if (Array.isArray(existing) && existing.length) return json({ ok: true, duplicate: true, report: existing[0] });

    const questions = await supabase(env, `questions?select=id,unit_id,question,question_type,options,answer&id=eq.${questionId}&limit=1`);
    if (!Array.isArray(questions) || !questions.length) return json({ error: "신고할 문제를 찾지 못했습니다." }, 404);
    const question = questions[0];
    let unit = null;
    if (question.unit_id != null) {
      const units = await supabase(env, `textbook_units?select=id,grade,semester,subject,unit_name&id=eq.${Number(question.unit_id)}&limit=1`).catch(() => null);
      unit = Array.isArray(units) && units.length ? units[0] : null;
    }
    const studentId = await ownedStudentProfile(user.id, body.student_id, env);
    const rows = await supabase(env, "question_reports?select=id,status,reason,created_at", {
      method: "POST",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({
        question_id: question.id,
        student_id: studentId,
        user_id: user.id,
        grade: unit?.grade ?? null,
        semester: unit?.semester ?? null,
        subject: unit?.subject ?? null,
        unit_id: question.unit_id ?? null,
        unit_name: unit?.unit_name ?? null,
        question_type: question.question_type ?? null,
        question_text: question.question ?? null,
        question_options: Array.isArray(question.options) && question.options.length ? question.options : null,
        question_answer: question.answer == null ? null : String(question.answer),
        reason,
      }),
    });
    return json({ ok: true, duplicate: false, report: Array.isArray(rows) ? rows[0] : null }, 201);
  } catch (error) {
    console.error("Question report insert failed:", error);
    return json({ error: "신고를 접수하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

async function handleAdminQuestionReports(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const afterAdmin = url.pathname.replace(/^\/api\/admin\/question-reports/, "").replace(/^\//, "");
  try {
    // 어드민 검수 중 신고: 학생 신고와 같은 question_reports 테이블에 그대로 접수합니다.
    // 사유를 적지 않고 눌러도 기본 사유('어드민 검수 중 신고')로 바로 접수됩니다.
    if (request.method === "POST" && !afterAdmin) {
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
      const questionId = Number(body.question_id);
      if (!Number.isInteger(questionId) || questionId <= 0) return json({ error: "신고할 문제를 찾지 못했습니다." }, 400);
      const requested = String(body.reason || "").trim().slice(0, 300);
      const reason = requested || "어드민 검수 중 신고";
      const existing = await supabase(env, `question_reports?question_id=eq.${questionId}&status=eq.pending&select=id,status,reason,created_at&limit=1`);
      if (Array.isArray(existing) && existing.length) return json({ ok: true, duplicate: true, report: existing[0] });
      const questions = await supabase(env, `questions?select=id,unit_id,question,question_type,options,answer&id=eq.${questionId}&limit=1`);
      if (!Array.isArray(questions) || !questions.length) return json({ error: "신고할 문제를 찾지 못했습니다." }, 404);
      const question = questions[0];
      let unit = null;
      if (question.unit_id != null) {
        const unitRows = await supabase(env, `textbook_units?select=id,grade,semester,subject,unit_name&id=eq.${Number(question.unit_id)}&limit=1`).catch(() => null);
        unit = Array.isArray(unitRows) && unitRows.length ? unitRows[0] : null;
      }
      const inserted = await supabase(env, `question_reports?select=${QUESTION_REPORT_FIELDS}`, {
        method: "POST",
        headers: { prefer: "return=representation" },
        body: JSON.stringify({
          question_id: question.id,
          student_id: null,
          user_id: auth.user.id,
          grade: unit?.grade ?? null,
          semester: unit?.semester ?? null,
          subject: unit?.subject ?? null,
          unit_id: question.unit_id ?? null,
          unit_name: unit?.unit_name ?? null,
          question_type: question.question_type ?? null,
          question_text: question.question ?? null,
          question_options: Array.isArray(question.options) && question.options.length ? question.options : null,
          question_answer: question.answer == null ? null : String(question.answer),
          reason,
        }),
      });
      return json({ ok: true, duplicate: false, report: Array.isArray(inserted) ? inserted[0] : null }, 201);
    }
    // 목록: 신고 전체와 상태별 건수를 함께 돌려줘 탭 배지(미처리)를 바로 그립니다.
    if (request.method === "GET" && !afterAdmin) {
      const status = String(url.searchParams.get("status") || "all");
      const filter = QUESTION_REPORT_STATUSES.includes(status) ? `&status=eq.${status}` : "";
      const reports = await supabase(env, `question_reports?select=${QUESTION_REPORT_FIELDS}&order=created_at.desc&limit=300${filter}`);
      const all = await supabase(env, `question_reports?select=status&limit=5000`);
      const counts = { pending: 0, resolved: 0, quarantined: 0, total: 0 };
      for (const row of Array.isArray(all) ? all : []) {
        if (row.status in counts) counts[row.status] += 1;
        counts.total += 1;
      }
      const reportRows = Array.isArray(reports) ? reports : [];
      // 신고 목록의 문제 제목(발문)을 누르면 원본 문제 전체(발문·밑줄·그림·보기·정답·해설·
      // 수정 이력)를 팝업으로 바로 보여 줍니다. 목록에 나온 문제를 한 번에 읽어
      // 각 신고 행의 question 필드에 붙여 돌려줍니다(신고 스냅샷만으로는 해설·그림이 없음).
      const questionIds = [...new Set(reportRows
        .map((row) => Number(row.question_id))
        .filter((id) => Number.isInteger(id) && id > 0))];
      const questionMap = new Map();
      if (questionIds.length) {
        const [questionRows, adminOnlyIds] = await Promise.all([
          supabase(env, `questions?select=${INSPECT_QUESTION_FIELDS}&id=in.(${questionIds.join(",")})&limit=${Math.min(questionIds.length, 500)}`).catch(() => []),
          adminOnlyRunIds(env).catch(() => []),
        ]);
        for (const row of Array.isArray(questionRows) ? questionRows : []) {
          const { generation_run_id, ...question } = row || {};
          const shaped = question.question_type === "주관식"
            ? { ...question, question: normalizeShortBlank(question.question, question.answer) }
            : question;
          questionMap.set(Number(row.id), {
            ...shaped,
            // 🙈 학생 출제 제외(어드민 전용 보관)와 신고로 숨긴 문제(격리)를 구분해 표시합니다.
            student_hidden: adminOnlyIds.includes(generation_run_id),
            quarantined: generation_run_id === QUESTION_REPORT_QUARANTINE_RUN,
          });
        }
      }
      return json({
        reports: reportRows.map((row) => ({ ...row, question: questionMap.get(Number(row.question_id)) || null })),
        counts,
      });
    }
    if (request.method === "PATCH" && afterAdmin) {
      const id = decodeURIComponent(afterAdmin);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        return json({ error: "신고 번호가 올바르지 않습니다." }, 400);
      }
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
      const rows = await supabase(env, `question_reports?id=eq.${id}&select=${QUESTION_REPORT_FIELDS}&limit=1`);
      const report = Array.isArray(rows) && rows.length ? rows[0] : null;
      if (!report) return json({ error: "해당 신고를 찾지 못했습니다." }, 404);
      const now = new Date().toISOString();
      const patch = {};

      // 되돌리기: 격리했던 문제를 원래 실행으로 되돌려 다시 출제되게 합니다.
      if (body.action === "restore") {
        if (report.status !== "quarantined") return json({ error: "격리된 신고만 되돌릴 수 있습니다." }, 400);
        if (report.question_id) {
          const current = await supabase(env, `questions?select=id,generation_run_id&id=eq.${report.question_id}&limit=1`);
          const question = Array.isArray(current) && current.length ? current[0] : null;
          if (question && question.generation_run_id === QUESTION_REPORT_QUARANTINE_RUN) {
            if (!report.quarantined_from_run_id) return json({ error: "되돌릴 원래 실행 정보가 없습니다. 문제 검수 탭에서 직접 확인해 주세요." }, 409);
            await supabase(env, `questions?id=eq.${report.question_id}`, {
              method: "PATCH",
              headers: { prefer: "return=minimal" },
              body: JSON.stringify({ generation_run_id: report.quarantined_from_run_id }),
            });
          }
        }
        patch.status = "resolved";
        patch.reviewed_at = now;
      } else if (body.status !== undefined) {
        const status = String(body.status);
        if (!QUESTION_REPORT_STATUSES.includes(status)) return json({ error: "신고 상태가 올바르지 않습니다." }, 400);
        if (status === "quarantined") {
          if (!report.question_id) return json({ error: "문제 원본을 찾지 못해 숨길 수 없습니다." }, 409);
          const current = await supabase(env, `questions?select=id,generation_run_id&id=eq.${report.question_id}&limit=1`);
          const question = Array.isArray(current) && current.length ? current[0] : null;
          if (!question) return json({ error: "문제 원본을 찾지 못해 숨길 수 없습니다." }, 409);
          if (question.generation_run_id !== QUESTION_REPORT_QUARANTINE_RUN) {
            const run = await supabase(env, `generation_runs?select=id,status&id=eq.${QUESTION_REPORT_QUARANTINE_RUN}&limit=1`);
            if (!Array.isArray(run) || !run.length || run[0].status !== "failed") {
              return json({ error: "문제 숨김용 실행(감사)을 확인하지 못해 숨기지 못했습니다." }, 409);
            }
            await supabase(env, `questions?id=eq.${report.question_id}`, {
              method: "PATCH",
              headers: { prefer: "return=minimal" },
              body: JSON.stringify({ generation_run_id: QUESTION_REPORT_QUARANTINE_RUN }),
            });
            patch.quarantined_from_run_id = question.generation_run_id;
          } else if (!report.quarantined_from_run_id) {
            // 이미 숨겨진 문제(다른 신고로 격리된 건)는 상태만 맞춥니다.
            patch.quarantined_from_run_id = null;
          }
          // 같은 문제에 들어온 다른 미처리 신고도 함께 처리해 목록이 쌓이지 않게 합니다.
          await supabase(env, `question_reports?question_id=eq.${report.question_id}&status=eq.pending&id=neq.${id}`, {
            method: "PATCH",
            headers: { prefer: "return=minimal" },
            body: JSON.stringify({ status: "quarantined", reviewed_at: now }),
          }).catch(() => null);
        }
        if (status === "pending" && report.status === "quarantined") {
          return json({ error: "숨긴 문제는 먼저 되돌리기를 한 뒤 다시 처리해 주세요." }, 409);
        }
        patch.status = status;
        patch.reviewed_at = status === "pending" ? null : now;
      }
      if (!Object.keys(patch).length) return json({ error: "변경할 내용이 없습니다." }, 400);

      const updated = await supabase(env, `question_reports?id=eq.${id}&select=${QUESTION_REPORT_FIELDS}`, {
        method: "PATCH",
        headers: { prefer: "return=representation" },
        body: JSON.stringify(patch),
      });
      if (!Array.isArray(updated) || !updated.length) return json({ error: "신고를 처리하지 못했습니다." }, 500);
      return json({ report: updated[0] });
    }
    return json({ error: "지원하지 않는 요청입니다." }, 405);
  } catch (error) {
    console.error("Admin question report request failed:", error);
    return json({ error: "신고를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 회원 접속 현황 ───────────────────────────────────────
// 앱은 로그인 상태에서 1분에 한 번 /api/presence를 조용히 호출합니다.
// DB 함수(touch_member_access)가 60초 안의 중복 알림을 UPDATE 조건으로 걸러 내므로
// 12초 세션 확인마다 찍히는 것과 같은 부담이 되지 않습니다.
const PRESENCE_WINDOW_MINUTES = 5;
function kstMonthRange(month) {
  const [year, mon] = String(month).split("-").map(Number);
  const pad = (value) => String(value).padStart(2, "0");
  const nextYear = mon === 12 ? year + 1 : year;
  const nextMon = mon === 12 ? 1 : mon + 1;
  return { start: `${month}-01`, end: `${nextYear}-${pad(nextMon)}-01` };
}
function accessMemberInfo(userId, { profileMap, userMap }) {
  const profile = profileMap.get(userId);
  const account = userMap.get(userId);
  return {
    user_id: userId,
    name: profile?.display_name || "",
    email: account?.email || null,
    login_id: account?.user_metadata?.login_id || null,
    grade: profile?.grade ?? null,
    is_test: profile?.is_test === true || account?.app_metadata?.kidsquiz_test_account === true,
  };
}
async function handlePresence(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ ok: false, error: error.message }, 500); }
  let user = null;
  try { user = await authenticate(request, env); } catch { user = null; }
  if (!user?.id) return json({ ok: false }, 401);
  try {
    await supabase(env, "rpc/touch_member_access", {
      method: "POST",
      body: JSON.stringify({ p_user_id: user.id }),
    });
  } catch (error) {
    // 접속 기록 실패가 학습을 막지 않도록 200으로 답하고 앱은 결과를 쓰지 않습니다.
    console.error("Presence touch failed:", error);
    return json({ ok: false });
  }
  return json({ ok: true });
}
async function handleAdminAccess(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return json({ error: "GET 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const today = seoulDate();
  const requestedMonth = String(url.searchParams.get("month") || "").trim();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : today.slice(0, 7);
  const { start, end } = kstMonthRange(month);
  const activeSince = new Date(Date.now() - PRESENCE_WINDOW_MINUTES * 60 * 1000).toISOString();
  try {
    const [rows, activeRows, profiles, users] = await Promise.all([
      supabaseAll(env, `member_access_logs?select=user_id,access_date,first_seen_at,last_seen_at,visit_count&access_date=gte.${start}&access_date=lt.${end}&order=access_date.asc`, { maxRows: 40000 }),
      supabase(env, `member_access_logs?select=user_id,first_seen_at,last_seen_at&access_date=eq.${today}&last_seen_at=gte.${encodeURIComponent(activeSince)}&order=last_seen_at.desc&limit=500`),
      supabaseAll(env, "member_profiles?select=user_id,display_name,grade,is_test"),
      listAuthUsers(env),
    ]);
    const profileMap = new Map((Array.isArray(profiles) ? profiles : []).map((row) => [row.user_id, row]));
    const userMap = new Map((Array.isArray(users) ? users : []).map((row) => [row.id, row]));
    const lookup = { profileMap, userMap };

    // 회원별 이번 달 접속: 접속 일수·방문 횟수·날짜별 상세.
    const byUser = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      let entry = byUser.get(row.user_id);
      if (!entry) {
        entry = { user_id: row.user_id, days: 0, visits: 0, first_seen_at: row.first_seen_at, last_seen_at: row.last_seen_at, dates: [] };
        byUser.set(row.user_id, entry);
      }
      const visits = Number(row.visit_count) || 1;
      entry.days += 1;
      entry.visits += visits;
      if (row.first_seen_at < entry.first_seen_at) entry.first_seen_at = row.first_seen_at;
      if (row.last_seen_at > entry.last_seen_at) entry.last_seen_at = row.last_seen_at;
      entry.dates.push({ date: row.access_date, first_seen_at: row.first_seen_at, last_seen_at: row.last_seen_at, visits });
    }
    const members = [...byUser.values()]
      .map((entry) => ({
        ...accessMemberInfo(entry.user_id, lookup),
        days: entry.days,
        visits: entry.visits,
        first_seen_at: entry.first_seen_at,
        last_seen_at: entry.last_seen_at,
        dates: entry.dates.sort((a, b) => (a.date < b.date ? 1 : -1)),
      }))
      .sort((a, b) => (b.days - a.days) || (a.last_seen_at < b.last_seen_at ? 1 : -1));

    // 현재 접속 중: 최근 5분 안에 접속 알림이 온 회원.
    const active = (Array.isArray(activeRows) ? activeRows : []).map((row) => ({
      ...accessMemberInfo(row.user_id, lookup),
      first_seen_at: row.first_seen_at,
      last_seen_at: row.last_seen_at,
      minutes_ago: Math.max(0, Math.round((Date.now() - new Date(row.last_seen_at).getTime()) / 60000)),
    }));

    return json({
      month,
      today,
      server_time: new Date().toISOString(),
      active_window_minutes: PRESENCE_WINDOW_MINUTES,
      active_count: active.length,
      active,
      members,
      summary: {
        access_members: members.length,
        today_members: members.filter((member) => member.dates.some((day) => day.date === today)).length,
        total_days: members.reduce((total, member) => total + member.days, 0),
        total_visits: members.reduce((total, member) => total + member.visits, 0),
      },
    });
  } catch (error) {
    console.error("Admin access request failed:", error);
    return json({ error: "접속 현황을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

// ── 🗺️ 지식 땅따먹기 (주간 5×5 보드 · 깃발 · 주간 결과) ─────────────────────────
// 자녀 1명 × 주(월요일~일요일)마다 5×5 지식 지도 1개를 두고, 나와 랜덤 별명의 AI 상대 2명이
// 깃발을 써서 빈 칸에 도전합니다. 칸 선택 → 짧은 객관식 1문제 → 정답 검증(서버) → 점령.
// 점수 = 기본 2점(★ 2배 칸 4점) + 상하좌우 3칸 이상 연결 보너스(칸 수 - 2) × 2점.
// 깃발 = 그 날 학습 세션을 20문제까지 마치면(1과목 완료) 하루 1개, 그 주(월~일) 안에 사용.
// 주간 결과 = 25칸 완판 또는 일요일 자정 마감 시, 그리고 「🏆 지난주 결과」 버튼으로 확인.
// 모든 접근은 Worker(service_role)가 로그인 사용자·자녀 소유권을 확인한 뒤 처리하고,
// 문제의 정답 위치(answer_index)는 답을 제출하기 전까지 브라우저로 내려보내지 않습니다.
const LG_SUBJECT_DB_NAME = { kor: "국어", math: "수학" };
const landGrabPoolCache = new Map();
const landGrabHanjaCache = { at: 0, rows: [] };

function lgNeedsVisual(text) {
  return /(그림|사진|그래프|도표|아래 표|다음 표|표를 보고|밑줄|색칠|㉠|㉡|㉢|<보기>|을 보고 고르|를 보고 알맞)/.test(String(text || ""));
}

// 국어(1~6학년)·수학(1~2학년): 학습 DB의 활성 객관식 5지선다 문항을 10분 동안 기억해 두고 씁니다.
async function landGrabDbPool(env, grade, subjectName) {
  const key = `${grade}:${subjectName}`;
  const hit = landGrabPoolCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.items;
  const units = await supabase(env,
    `textbook_units?select=id&grade=eq.${Number(grade)}&subject=eq.${encodeURIComponent(subjectName)}&verification_status=eq.verified&limit=300`);
  const ids = [...new Set((units || []).map((unit) => Number(unit.id)).filter((id) => Number.isFinite(id)))];
  let rows = [];
  if (ids.length) {
    try {
      rows = await supabase(env, "rpc/get_latest_student_quiz_questions_by_topic_v2", {
        method: "POST",
        body: JSON.stringify({ p_unit_ids: ids, p_topic_name: null }),
      });
    } catch (error) {
      console.error("Land grab question pool failed:", error);
      rows = [];
    }
  }
  const items = (Array.isArray(rows) ? rows : [])
    .filter((row) => ["객관식", "multiple_choice"].includes(row?.question_type) && validQuestionRow(row))
    .filter((row) => !lgNeedsVisual(row.question))
    .map((row) => ({
      id: row.id,
      question: String(row.question || "").trim(),
      options: (row.options || []).map(String),
      answer: String(row.answer),
      explanation: String(row.explanation || ""),
    }))
    .filter((item) => item.question && item.options.length === 5 && item.options.includes(item.answer));
  if (items.length) landGrabPoolCache.set(key, { at: Date.now(), items });
  return items;
}

async function landGrabHanjaRows(env) {
  if (landGrabHanjaCache.rows.length && Date.now() - landGrabHanjaCache.at < 10 * 60 * 1000) return landGrabHanjaCache.rows;
  const rows = await supabase(env, "hanja_dictionary?select=character,meaning,reading,level,words&limit=200");
  const list = Array.isArray(rows) ? rows : [];
  if (list.length) {
    landGrabHanjaCache.at = Date.now();
    landGrabHanjaCache.rows = list;
  }
  return list;
}

// 칸 과목에 맞는 객관식 1문제를 고릅니다(정답 위치 포함 — 서버에만 보관).
async function pickLandGrabQuestion(env, student, subjectCode, excludeIds, excludeTexts) {
  const grade = Number(student.grade);
  let picked = null;
  if (subjectCode === "kor" || (subjectCode === "math" && grade <= 2)) {
    const pool = await landGrabDbPool(env, grade, LG_SUBJECT_DB_NAME[subjectCode]);
    if (pool.length) {
      const fresh = pool.filter((item) => !excludeIds.has(String(item.id)) && !excludeTexts.has(item.question));
      const freshShort = fresh.filter((item) => item.question.length <= 150);
      const poolShort = pool.filter((item) => item.question.length <= 150);
      const list = freshShort.length ? freshShort : fresh.length ? fresh : poolShort.length ? poolShort : pool;
      const item = list[Math.floor(Math.random() * list.length)];
      const options = shuffle(item.options);
      picked = {
        source: `db_${subjectCode}`,
        question_id: item.id,
        question_key: item.question,
        question_text: item.question,
        options,
        answer_index: options.indexOf(item.answer),
        explanation: item.explanation,
      };
    }
  }
  if (!picked && (subjectCode === "math" || subjectCode === "sang")) {
    picked = pickStaticQuestion(subjectCode, grade, excludeTexts);
  }
  if (!picked && subjectCode === "hanja") {
    try {
      const rows = await landGrabHanjaRows(env);
      picked = pickHanjaQuestion(rows, excludeTexts);
    } catch (error) {
      console.error("Land grab hanja load failed:", error);
    }
  }
  return picked && picked.answer_index >= 0 ? picked : null;
}

const LG_BOARD_FIELDS = "id,student_id,user_id,week_start,grade,status,finish_reason,finished_at,created_at";
const LG_PARTICIPANT_FIELDS = "id,board_id,slot,display_name,is_ai,student_id,accuracy,study_rate,next_move_at";

async function lgLoadBoard(env, board) {
  const [participants, tiles] = await Promise.all([
    supabase(env, `land_grab_participants?select=${LG_PARTICIPANT_FIELDS}&board_id=eq.${board.id}&order=slot.asc`),
    supabase(env, `land_grab_tiles?select=id,board_id,row,col,subject,is_star,owner_participant_id,owner_slot,claimed_at&board_id=eq.${board.id}&order=row.asc,col.asc`),
  ]);
  return { participants: participants || [], tiles: tiles || [] };
}

function lgPublicParticipant(p) {
  return {
    participant_id: p.participant_id,
    slot: p.slot,
    name: p.name,
    display_name: p.display_name,
    is_ai: p.is_ai,
    is_me: p.is_me,
    tiles: p.tiles,
    base: p.base,
    bonus: p.bonus,
    total: p.total,
    rank: p.rank,
    groups: p.groups || [],
  };
}

function lgBoardPayload(board, participants, tiles) {
  const ranked = lgScoreBoard(tiles, participants);
  const sortedTiles = [...tiles].sort((a, b) => (Number(a.row) - Number(b.row)) || (Number(a.col) - Number(b.col)));
  return {
    id: board.id,
    week_start: board.week_start,
    week_end: lgWeekEnd(board.week_start),
    status: board.status,
    finish_reason: board.finish_reason || null,
    finished_at: board.finished_at || null,
    participants: ranked.map(lgPublicParticipant),
    tiles: sortedTiles.map((tile) => ({
      row: Number(tile.row),
      col: Number(tile.col),
      subject: tile.subject,
      is_star: tile.is_star === true,
      owner_slot: tile.owner_slot == null ? null : Number(tile.owner_slot),
    })),
    empty_count: sortedTiles.filter((tile) => tile.owner_slot == null).length,
    total_tiles: LG_SIZE * LG_SIZE,
  };
}

function lgResultPayload(board, participants, tiles) {
  const ranked = lgScoreBoard(tiles, participants);
  const winner = ranked[0] || null;
  const me = ranked.find((p) => p.slot === 0) || null;
  return {
    board_id: board.id,
    week_start: board.week_start,
    week_end: lgWeekEnd(board.week_start),
    reason: board.finish_reason || "week_end",
    finished_at: board.finished_at || null,
    participants: ranked.map(lgPublicParticipant),
    winner: winner ? { slot: winner.slot, name: winner.name, total: winner.total, is_me: winner.is_me } : null,
    me: me ? { slot: me.slot, name: me.name, rank: me.rank, total: me.total, tiles: me.tiles, bonus: me.bonus } : null,
    me_won: Boolean(winner && winner.is_me),
  };
}

async function lgFinishBoard(env, board, reason) {
  if (board.status === "finished") return board;
  const now = new Date().toISOString();
  const rows = await supabase(env, `land_grab_boards?id=eq.${board.id}&status=eq.open`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ status: "finished", finish_reason: reason, finished_at: now, updated_at: now }),
  });
  return (Array.isArray(rows) && rows[0]) || { ...board, status: "finished", finish_reason: reason, finished_at: now };
}

// 시간이 지난 AI 상대의 차례를 처리합니다. 한 번 차례가 오면 빈 칸 하나를 노려 accuracy 확률로 점령하고,
// 다음 차례는 다음 날(주간 안) 무작위 시간으로 잡습니다.
async function lgRunAiMoves(env, board, participants, tiles) {
  if (board.status !== "open") return { board, participants, tiles };
  const nowMs = Date.now();
  let latestBoard = board;
  for (const ai of participants.filter((p) => p.is_ai)) {
    let nextMs = ai.next_move_at ? Date.parse(ai.next_move_at) : NaN;
    let guard = 0;
    while (Number.isFinite(nextMs) && nextMs <= nowMs && guard < 7) {
      guard += 1;
      const target = lgPickAiTile(tiles, Number(ai.slot));
      if (!target) break;
      const moveDate = seoulDay(new Date(nextMs));
      if (Math.random() < Number(ai.accuracy ?? 0.7)) {
        const claimRows = await supabase(env,
          `land_grab_tiles?board_id=eq.${board.id}&row=eq.${target.row}&col=eq.${target.col}&owner_slot=is.null`, {
            method: "PATCH",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({ owner_participant_id: ai.id, owner_slot: Number(ai.slot), claimed_at: new Date(nextMs).toISOString() }),
          });
        if (Array.isArray(claimRows) && claimRows.length) {
          target.owner_slot = Number(ai.slot);
          target.owner_participant_id = ai.id;
        }
      }
      const nextDate = lgAddDays(moveDate, 1);
      let nextIso = null;
      if (nextDate <= lgWeekEnd(board.week_start)) {
        nextIso = lgSeoulIso(nextDate, 8 + Math.floor(Math.random() * 12), Math.floor(Math.random() * 60));
      }
      await supabase(env, `land_grab_participants?id=eq.${ai.id}`, {
        method: "PATCH", body: JSON.stringify({ next_move_at: nextIso }),
      });
      ai.next_move_at = nextIso;
      nextMs = nextIso ? Date.parse(nextIso) : NaN;
    }
  }
  if (tiles.length && tiles.every((tile) => tile.owner_slot != null)) {
    latestBoard = await lgFinishBoard(env, latestBoard, "board_full");
  }
  return { board: latestBoard, participants, tiles };
}

async function lgCreateBoard(env, user, student, weekStart) {
  const grade = Number(student.grade);
  let board = null;
  try {
    const inserted = await supabase(env, `land_grab_boards?select=${LG_BOARD_FIELDS}`, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ student_id: student.id, user_id: user.id, week_start: weekStart, grade }),
    });
    board = Array.isArray(inserted) ? inserted[0] : null;
  } catch (error) {
    const existing = await supabase(env,
      `land_grab_boards?select=${LG_BOARD_FIELDS}&student_id=eq.${student.id}&week_start=eq.${weekStart}&limit=1`);
    if (existing?.[0]) return existing[0];
    throw error;
  }
  if (!board?.id) throw new Error("지식 땅따먹기 보드를 만들지 못했습니다.");

  const personas = lgPickPersonas();
  // PostgREST 일괄 INSERT는 모든 객체의 키가 같아야 하므로 빈 값도 null로 맞춰 넣습니다.
  const participantRows = [
    { board_id: board.id, slot: 0, display_name: "나", is_ai: false, student_id: student.id, accuracy: null, study_rate: null },
    { board_id: board.id, slot: 1, display_name: personas[0].name, is_ai: true, student_id: null, accuracy: personas[0].accuracy, study_rate: personas[0].studyRate },
    { board_id: board.id, slot: 2, display_name: personas[1].name, is_ai: true, student_id: null, accuracy: personas[1].accuracy, study_rate: personas[1].studyRate },
  ];
  const insertedParticipants = await supabase(env, `land_grab_participants?select=${LG_PARTICIPANT_FIELDS}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(participantRows),
  });
  const participants = Array.isArray(insertedParticipants) ? insertedParticipants : [];
  const tiles = lgGenerateTiles();
  const today = seoulDate();
  const weekEnd = lgWeekEnd(weekStart);
  const days = lgDatesBetween(weekStart, today < weekEnd ? today : weekEnd);
  // AI 상대는 월요일부터 오늘까지 공부한 날마다 깃발 1개씩을 써서 미리 땅을 차지해 둡니다.
  // 혼자 들어와도 첫 화면부터 1~3위 경쟁과 연결 전략이 보이도록 하기 위해서입니다.
  for (const ai of participants.filter((p) => p.is_ai)) {
    const studyRate = Number(ai.study_rate ?? 0.8);
    const accuracy = Number(ai.accuracy ?? 0.7);
    for (const day of days) {
      if (Math.random() >= studyRate) continue;
      const target = lgPickAiTile(tiles, Number(ai.slot));
      if (!target) break;
      if (Math.random() < accuracy) {
        target.owner_slot = Number(ai.slot);
        target.owner_participant_id = ai.id;
        target.claimed_at = lgSeoulIso(day, 9 + Math.floor(Math.random() * 10), Math.floor(Math.random() * 60));
      }
    }
  }
  const tomorrow = lgAddDays(today, 1);
  for (const ai of participants.filter((p) => p.is_ai)) {
    const nextIso = tomorrow <= weekEnd
      ? lgSeoulIso(tomorrow, 8 + Math.floor(Math.random() * 12), Math.floor(Math.random() * 60))
      : null;
    await supabase(env, `land_grab_participants?id=eq.${ai.id}`, { method: "PATCH", body: JSON.stringify({ next_move_at: nextIso }) });
    ai.next_move_at = nextIso;
  }
  await supabase(env, "land_grab_tiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(tiles.map((tile) => ({
      board_id: board.id,
      row: tile.row,
      col: tile.col,
      subject: tile.subject,
      is_star: tile.is_star,
      owner_participant_id: tile.owner_participant_id || null,
      owner_slot: tile.owner_slot ?? null,
      claimed_at: tile.claimed_at || null,
    }))),
  });
  if (tiles.every((tile) => tile.owner_slot != null)) board = await lgFinishBoard(env, board, "board_full");
  return board;
}

// 깃발: 이번 주(월~오늘) 학습 세션을 20문제까지 마친 날마다 1개씩 지급합니다.
// 오늘 이미 1과목 이상 끝낸 학생도 페이지에 들어오는 순간 오늘 치 깃발을 받습니다.
// 테스트 계정(test0101~test0602)은 학습과 무관하게 매일 오늘 몫 15개만 새로 채웁니다.
const LG_TEST_DAILY_FLAGS = 15;
async function lgSyncFlags(env, user, student, weekStart, today, isTestAccount = false) {
  const startIso = encodeURIComponent(`${weekStart}T00:00:00+09:00`);
  const endIso = encodeURIComponent(`${lgAddDays(today, 1)}T00:00:00+09:00`);
  let sessions = [];
  try {
    sessions = await supabase(env,
      `student_quiz_sessions?select=created_at&user_id=eq.${user.id}&student_id=eq.${student.id}&current_index=eq.20&created_at=gte.${startIso}&created_at=lt.${endIso}&limit=500`);
  } catch (error) {
    console.error("Land grab flag sessions failed:", error);
  }
  const dates = new Set();
  for (const row of sessions || []) {
    const day = seoulDay(row.created_at);
    if (day >= weekStart && day <= today) dates.add(day);
  }
  const existing = await supabase(env,
    `land_grab_flags?select=flag_date,flag_seq&student_id=eq.${student.id}&flag_date=gte.${weekStart}&flag_date=lte.${today}`);
  if (isTestAccount) {
    // 테스트 계정(test0101~test0602)은 매일 정확히 15개로 새로 시작합니다.
    // 학습 기록으로 다른 날 깃발을 따로 쌓지 않고, 지난 날 남아 있던 깃발은 지워서
    // 언제 들어와도 오늘 몫 15개(사용한 것은 남은 수에서 빠짐)만 셉니다.
    if ((existing || []).some((row) => row.flag_date < today)) {
      await supabase(env, `land_grab_flags?student_id=eq.${student.id}&flag_date=lt.${today}`, {
        method: "DELETE", headers: { Prefer: "return=minimal" },
      });
    }
    const todaySeqs = new Set(
      (existing || []).filter((row) => row.flag_date === today).map((row) => Number(row.flag_seq ?? 1)),
    );
    const toIssue = [];
    for (let seq = 1; seq <= LG_TEST_DAILY_FLAGS; seq += 1) {
      if (!todaySeqs.has(seq)) toIssue.push({ student_id: student.id, flag_date: today, flag_seq: seq, source: "test_daily" });
    }
    if (toIssue.length) {
      await supabase(env, "land_grab_flags?on_conflict=student_id,flag_date,flag_seq", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(toIssue),
      });
    }
  } else {
    // 일반 학생: 이번 주(월~오늘) 학습 세션을 20문제까지 마친 날마다 하루 1개(flag_seq=1).
    const haveDays = new Set((existing || []).map((row) => row.flag_date));
    const missing = [...dates].filter((day) => !haveDays.has(day));
    if (missing.length) {
      await supabase(env, "land_grab_flags?on_conflict=student_id,flag_date,flag_seq", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(missing.map((day) => ({ student_id: student.id, flag_date: day, flag_seq: 1, source: "daily_study" }))),
      });
    }
  }
  const flags = await supabase(env,
    `land_grab_flags?select=id,flag_date,flag_seq,used_at&student_id=eq.${student.id}&flag_date=gte.${weekStart}&order=flag_date.asc`);
  const list = flags || [];
  const unused = list.filter((flag) => !flag.used_at);
  return {
    available: unused.length,
    total_earned: list.length,
    used: list.length - unused.length,
    today_studied: dates.has(today),
    today_flag_earned: list.some((flag) => flag.flag_date === today),
    unused_dates: [...new Set(unused.map((flag) => flag.flag_date))],
  };
}

async function lgLastWeekResult(env, student, weekStart) {
  try {
    const rows = await supabase(env,
      `land_grab_boards?select=${LG_BOARD_FIELDS}&student_id=eq.${student.id}&week_start=eq.${weekStart}&status=eq.finished&limit=1`);
    if (!rows?.[0]) return null;
    const loaded = await lgLoadBoard(env, rows[0]);
    return lgResultPayload(rows[0], loaded.participants, loaded.tiles);
  } catch (error) {
    console.error("Land grab last week lookup failed:", error);
    return null;
  }
}

async function lgBuildState(env, user, student, { forceLastWeekRollover = false } = {}) {
  const today = seoulDate();
  const weekStart = mondayOfSeoulWeek();
  const weekEnd = lgWeekEnd(weekStart);
  const prevWeekStart = lgAddDays(weekStart, -7);

  // 지난 주에 열려 있던 보드는 주간 마감 처리합니다(마감된 지난주 보드가 처음 생기면 결과를 한 번 보여 줍니다).
  let rolledLastWeek = forceLastWeekRollover;
  const stale = await supabase(env,
    `land_grab_boards?select=${LG_BOARD_FIELDS}&student_id=eq.${student.id}&status=eq.open&week_start=lt.${weekStart}&limit=10`);
  for (const row of stale || []) {
    await lgFinishBoard(env, row, "week_end");
    if (row.week_start === prevWeekStart) rolledLastWeek = true;
  }

  let boardRows = await supabase(env,
    `land_grab_boards?select=${LG_BOARD_FIELDS}&student_id=eq.${student.id}&week_start=eq.${weekStart}&limit=1`);
  let board = boardRows?.[0] || null;
  if (!board) board = await lgCreateBoard(env, user, student, weekStart);

  let loaded = await lgLoadBoard(env, board);
  const moved = await lgRunAiMoves(env, board, loaded.participants, loaded.tiles);
  board = moved.board;
  loaded = { participants: moved.participants, tiles: moved.tiles };
  if (board.status === "open" && loaded.tiles.length && loaded.tiles.every((tile) => tile.owner_slot != null)) {
    board = await lgFinishBoard(env, board, "board_full");
  }

  const flags = await lgSyncFlags(env, user, student, weekStart, today, canResetStudentRange(user));
  const lastWeek = await lgLastWeekResult(env, student, prevWeekStart);
  const boardPayload = lgBoardPayload(board, loaded.participants, loaded.tiles);
  const boardResult = board.status === "finished" ? lgResultPayload(board, loaded.participants, loaded.tiles) : null;
  const daysLeft = Math.max(0, Math.round((Date.parse(`${weekEnd}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000));

  return {
    ok: true,
    student_id: student.id,
    grade: Number(student.grade),
    today,
    now: new Date().toISOString(),
    week: { start: weekStart, end: weekEnd, days_left: daysLeft },
    board: boardPayload,
    me: boardPayload.participants.find((p) => p.is_me) || null,
    ranking: boardPayload.participants,
    flags,
    last_week: lastWeek,
    board_result: boardResult,
    just_finished_last_week: rolledLastWeek,
    can_test: canResetStudentRange(user),
    rules: { size: LG_SIZE, base: 2, star: 4, connect_min: 3, bonus_per_extra: 2 },
  };
}

async function lgAsk(env, user, student, body) {
  const row = Number(body.row);
  const col = Number(body.col);
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= LG_SIZE || col < 0 || col >= LG_SIZE) {
    return json({ error: "칸 위치가 올바르지 않습니다." }, 400);
  }
  const state = await lgBuildState(env, user, student);
  if (state.board.status !== "open") {
    return json({ error: "이번 주 보드가 끝났어요. 결과를 확인해 주세요.", board_finished: true }, 409);
  }
  if (state.flags.available < 1) {
    return json({
      error: canResetStudentRange(user)
        ? "오늘의 테스트 깃발 15개를 모두 썼어요. 내일 다시 15개가 채워져요."
        : "깃발이 없어요. 오늘 학습을 완료하면 깃발 1개를 받아요.",
    }, 409);
  }
  const tile = state.board.tiles.find((item) => item.row === row && item.col === col);
  if (!tile) return json({ error: "칸을 찾지 못했습니다." }, 404);
  if (tile.owner_slot != null) return json({ error: "이미 누군가 차지한 칸이에요." }, 409);
  const me = state.board.participants.find((participant) => participant.is_me);
  if (!me?.participant_id) return json({ error: "내 참가 정보를 찾지 못했습니다." }, 500);

  const recent = await supabase(env,
    `land_grab_attempts?select=question_id,question_text&student_id=eq.${student.id}&order=created_at.desc&limit=40`);
  const excludeIds = new Set();
  const excludeTexts = new Set();
  for (const item of recent || []) {
    if (item.question_id != null) excludeIds.add(String(item.question_id));
    if (item.question_text) excludeTexts.add(item.question_text);
  }
  const question = await pickLandGrabQuestion(env, student, tile.subject, excludeIds, excludeTexts);
  if (!question) return json({ error: "이 칸의 문제를 준비하지 못했어요. 잠시 후 다시 시도해 주세요." }, 503);

  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const inserted = await supabase(env, "land_grab_attempts?select=id,expires_at", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      board_id: state.board.id,
      student_id: student.id,
      participant_id: me.participant_id,
      row,
      col,
      subject: tile.subject,
      is_star: tile.is_star === true,
      question_source: question.source,
      question_id: question.question_id,
      question_text: question.question_text,
      options: question.options,
      answer_index: question.answer_index,
      explanation: question.explanation,
      status: "pending",
      expires_at: expiresAt,
    }),
  });
  const attempt = Array.isArray(inserted) ? inserted[0] : null;
  if (!attempt?.id) return json({ error: "문제를 준비하지 못했어요." }, 500);
  return json({
    ok: true,
    attempt_id: attempt.id,
    expires_at: attempt.expires_at,
    tile: { row, col, subject: tile.subject, subject_label: LG_SUBJECT_LABEL[tile.subject], is_star: tile.is_star === true },
    // 정답 위치·해설은 여기서 내려보내지 않습니다. 답을 제출한 뒤에만 알려 줍니다.
    question: { text: question.question_text, options: question.options },
    flags_available: state.flags.available,
  });
}

async function lgAnswer(env, user, student, body) {
  const attemptId = String(body.attempt_id || "");
  const answerIndex = Number(body.answer_index);
  if (!attemptId) return json({ error: "문제 정보가 없습니다." }, 400);
  const rows = await supabase(env,
    `land_grab_attempts?select=id,board_id,student_id,participant_id,row,col,options,answer_index,explanation,status,expires_at&id=eq.${attemptId}&student_id=eq.${student.id}&limit=1`);
  const attempt = rows?.[0];
  if (!attempt) return json({ error: "문제를 찾지 못했습니다. 다시 도전해 주세요." }, 404);
  if (attempt.status !== "pending") return json({ error: "이미 답한 문제예요.", already_answered: true }, 409);
  if (Date.parse(attempt.expires_at) < Date.now()) {
    await supabase(env, `land_grab_attempts?id=eq.${attempt.id}&status=eq.pending`, {
      method: "PATCH", body: JSON.stringify({ status: "expired" }),
    });
    return json({ error: "시간이 지나 문제가 만료되었어요. 다시 도전해 주세요." }, 409);
  }
  const optionCount = Array.isArray(attempt.options) ? attempt.options.length : 0;
  if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= optionCount) {
    return json({ error: "답안을 선택해 주세요." }, 400);
  }

  // 1) 같은 문제가 두 번 채점되지 않도록 pending 상태일 때만 먼저 바꿔 둡니다.
  const isCorrect = Number(attempt.answer_index) === answerIndex;
  const marked = await supabase(env, `land_grab_attempts?id=eq.${attempt.id}&status=eq.pending`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ status: isCorrect ? "correct" : "wrong", is_correct: isCorrect, answered_at: new Date().toISOString() }),
  });
  if (!Array.isArray(marked) || !marked.length) return json({ error: "이미 답한 문제예요.", already_answered: true }, 409);

  // 2) 깃발 1개 소모(정답·오답 모두). 깃발이 없으면 시도를 되돌립니다.
  const weekStart = mondayOfSeoulWeek();
  const unused = await supabase(env,
    `land_grab_flags?select=id&student_id=eq.${student.id}&used_at=is.null&flag_date=gte.${weekStart}&order=flag_date.asc&limit=1`);
  if (!unused?.length) {
    await supabase(env, `land_grab_attempts?id=eq.${attempt.id}`, {
      method: "PATCH", body: JSON.stringify({ status: "pending", is_correct: null, answered_at: null }),
    });
    return json({
      error: canResetStudentRange(user)
        ? "오늘의 테스트 깃발 15개를 모두 썼어요. 내일 다시 15개가 채워져요."
        : "깃발이 없어요. 오늘 학습을 완료하면 깃발 1개를 받아요.",
    }, 409);
  }
  await supabase(env, `land_grab_flags?id=eq.${unused[0].id}`, {
    method: "PATCH",
    body: JSON.stringify({ used_at: new Date().toISOString(), used_board_id: attempt.board_id }),
  });

  // 3) 맞혔으면 빈 칸을 내 땅(slot 0)으로 점령합니다. 그 사이 이미 누가 차지했으면 점령하지 못합니다.
  let claimed = false;
  if (isCorrect) {
    const patch = await supabase(env,
      `land_grab_tiles?board_id=eq.${attempt.board_id}&row=eq.${attempt.row}&col=eq.${attempt.col}&owner_slot=is.null`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ owner_participant_id: attempt.participant_id, owner_slot: 0, claimed_at: new Date().toISOString() }),
      });
    claimed = Array.isArray(patch) && patch.length > 0;
  }

  const state = await lgBuildState(env, user, student);
  return json({
    ok: true,
    correct: isCorrect,
    claimed,
    correct_index: Number(attempt.answer_index),
    explanation: attempt.explanation || "",
    flags_available: state.flags.available,
    board: state.board,
    me: state.me,
    ranking: state.ranking,
    board_finished: state.board.status === "finished",
    result: state.board_result,
    last_week: state.last_week,
  });
}

// ── 테스트 계정(test0101~test0602) 전용: 지식 땅따먹기 데모/리셋 도구 ──────────
async function lgTestReset(env, user, student) {
  const boards = await supabase(env, `land_grab_boards?student_id=eq.${student.id}&select=id`, {
    method: "DELETE", headers: { Prefer: "return=representation" },
  });
  const clearedFlags = await supabase(env, `land_grab_flags?student_id=eq.${student.id}&select=id`, {
    method: "DELETE", headers: { Prefer: "return=representation" },
  });
  // 리셋 직후에도 테스트 계정은 오늘 15개 깃발을 바로 받습니다.
  const flags = await lgSyncFlags(env, user, student, mondayOfSeoulWeek(), seoulDate(), true);
  return {
    ok: true,
    cleared: { boards: Array.isArray(boards) ? boards.length : 0, flags: Array.isArray(clearedFlags) ? clearedFlags.length : 0 },
    flags,
  };
}

async function lgTestDemoResult(env, user, student) {
  const weekStart = mondayOfSeoulWeek();
  const prevWeekStart = lgAddDays(weekStart, -7);
  const prevWeekEnd = lgWeekEnd(prevWeekStart);
  await supabase(env, `land_grab_boards?student_id=eq.${student.id}&week_start=eq.${prevWeekStart}`, {
    method: "DELETE", headers: { Prefer: "return=minimal" },
  });
  const boardRows = await supabase(env, `land_grab_boards?select=${LG_BOARD_FIELDS}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      student_id: student.id, user_id: user.id, week_start: prevWeekStart, grade: Number(student.grade),
      status: "finished", finish_reason: "board_full", finished_at: lgSeoulIso(prevWeekEnd, 23, 59),
    }),
  });
  const board = Array.isArray(boardRows) ? boardRows[0] : null;
  if (!board?.id) throw new Error("샘플 보드를 만들지 못했습니다.");
  const personas = lgPickPersonas();
  // PostgREST 일괄 INSERT는 모든 객체의 키가 같아야 하므로 빈 값도 null로 맞춰 넣습니다.
  const participantRows = [
    { board_id: board.id, slot: 0, display_name: "나", is_ai: false, student_id: student.id, accuracy: null, study_rate: null },
    { board_id: board.id, slot: 1, display_name: personas[0].name, is_ai: true, student_id: null, accuracy: personas[0].accuracy, study_rate: personas[0].studyRate },
    { board_id: board.id, slot: 2, display_name: personas[1].name, is_ai: true, student_id: null, accuracy: personas[1].accuracy, study_rate: personas[1].studyRate },
  ];
  const parts = await supabase(env, `land_grab_participants?select=${LG_PARTICIPANT_FIELDS}`, {
    method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(participantRows),
  });
  const participants = Array.isArray(parts) ? parts : [];
  const bySlot = new Map(participants.map((p) => [Number(p.slot), p]));
  const baseTiles = lgGenerateTiles();
  const stars = lgDemoLayoutStars();
  const tileRows = baseTiles.map((tile) => {
    const ownerSlot = LG_DEMO_OWNER_GRID[tile.row][tile.col];
    const owner = bySlot.get(ownerSlot);
    const day = lgAddDays(prevWeekStart, Math.min(6, tile.row + (tile.col % 3)));
    return {
      board_id: board.id,
      row: tile.row,
      col: tile.col,
      subject: tile.subject,
      is_star: stars.has(`${tile.row},${tile.col}`),
      owner_participant_id: owner?.id || null,
      owner_slot: ownerSlot,
      claimed_at: lgSeoulIso(day, 15 + (tile.col % 5), (tile.row * 7 + tile.col * 11) % 60),
    };
  });
  await supabase(env, "land_grab_tiles", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(tileRows) });
  const loaded = await lgLoadBoard(env, board);
  return { ok: true, result: lgResultPayload(board, loaded.participants, loaded.tiles) };
}

async function lgTestFillBoard(env, user, student) {
  const state = await lgBuildState(env, user, student);
  if (state.board.status !== "open") return state;
  const loaded = await lgLoadBoard(env, state.board);
  const ais = loaded.participants.filter((p) => p.is_ai);
  let index = 0;
  for (const tile of loaded.tiles.filter((item) => item.owner_slot == null)) {
    const owner = ais[index % ais.length];
    index += 1;
    await supabase(env, `land_grab_tiles?id=eq.${tile.id}`, {
      method: "PATCH",
      body: JSON.stringify({ owner_participant_id: owner.id, owner_slot: Number(owner.slot), claimed_at: new Date().toISOString() }),
    });
  }
  await lgFinishBoard(env, { ...state.board, status: "open" }, "board_full");
  return lgBuildState(env, user, student);
}

async function handleLandGrab(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
  try { envCheck(env); } catch (error) { return json({ error: error.message }, 500); }
  const user = await authenticate(request, env);
  if (!user?.id) return json({ error: "로그인이 필요합니다." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }
  try {
    const student = await getOwnedStudent(body, user, env);
    if (!student) return json({ error: "학습할 자녀를 선택해 주세요." }, 403);
    if (![1, 2, 3, 4, 5, 6].includes(Number(student.grade))) return json({ error: "학년 정보를 확인하지 못했습니다." }, 403);
    const action = String(body.action || "state");
    if (action === "state") return json(await lgBuildState(env, user, student));
    if (action === "ask") return await lgAsk(env, user, student, body);
    if (action === "answer") return await lgAnswer(env, user, student, body);
    if (action === "test_reset" || action === "test_demo_result" || action === "test_fill_board") {
      if (!canResetStudentRange(user)) return json({ error: "테스트 계정(test0101~test0602)에서만 사용할 수 있습니다." }, 403);
      if (action === "test_reset") return json(await lgTestReset(env, user, student));
      if (action === "test_demo_result") return json(await lgTestDemoResult(env, user, student));
      return json(await lgTestFillBoard(env, user, student));
    }
    return json({ error: "지원하지 않는 요청입니다." }, 400);
  } catch (error) {
    console.error("Land grab request failed:", error);
    return json({ error: "지식 땅따먹기를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/audio/")) return handleAudio(request, env);
    if (url.pathname === "/api/find-id") return handleRecoveryLookup(request, env);
    if (url.pathname === "/api/student-daily-quiz") return handleApi(request, env, ctx);
    if (url.pathname === "/api/student/wrong-notes") return handleWrongNotes(request, env);
    if (url.pathname === "/api/report/create") return handleCreateReport(request, env);
    if (url.pathname.startsWith("/api/report/")) return handlePublicReport(request, env);
    if (url.pathname === "/api/account/withdraw") return handleWithdraw(request, env);
    if (url.pathname === "/api/trial") return handleTrial(request, env);
    if (url.pathname === "/api/question-reports") return handleQuestionReportSubmit(request, env);
    if (url.pathname === "/api/admin/question-reports" || url.pathname.startsWith("/api/admin/question-reports/")) return handleAdminQuestionReports(request, env);
    if (url.pathname === "/api/presence") return handlePresence(request, env);
    if (url.pathname === "/api/land-grab") return handleLandGrab(request, env);
    if (url.pathname === "/api/admin/access") return handleAdminAccess(request, env);
    if (url.pathname === "/api/admin/sessions/register") return handleAdminSessionRegister(request, env);
    if (url.pathname === "/api/admin/sessions/status") return handleAdminSessionStatus(request, env);
    if (url.pathname === "/api/admin/sessions/release") return handleAdminSessionRelease(request, env);
    if (url.pathname === "/api/inquiries") return handleInquirySubmit(request, env);
    if (url.pathname === "/api/admin/inquiries" || url.pathname.startsWith("/api/admin/inquiries/")) return handleAdminInquiries(request, env);
    if (url.pathname === "/api/notices") return handlePublicNotices(request, env);
    if (url.pathname === "/api/admin/notices" || url.pathname.startsWith("/api/admin/notices/")) return handleAdminNotices(request, env);
    if (url.pathname === "/api/admin/questions") return handleAdminQuestions(request, env);
    if (url.pathname === "/api/admin/question-inspect") return handleAdminQuestionInspect(request, env);
    if (url.pathname === "/api/admin/quote-audio/generate") return handleGenerateQuoteAudio(request, env);
    if (url.pathname === "/api/admin/test-generate-one") {
      if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
      const expected = env.ADMIN_TEST_TOKEN;
      const provided = (request.headers.get("authorization") || "").replace(/^Bearer\\s+/i, "");
      if (!expected || provided !== expected) return json({ error: "관리자 테스트 인증에 실패했습니다." }, 401);
      try { return json(await generateOneTestQuestion(env)); }
      catch (error) {
        console.error("Single question test failed:", error);
        return json({ status: "failed", error: error.message || String(error), api_calls: error.message?.startsWith("OpenAI API 오류") ? 1 : 0 }, 500);
      }
    }
    if (url.pathname === "/api/admin/test-save") {
      if (request.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);
      const expected = env.ADMIN_TEST_TOKEN;
      const provided = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!expected || provided !== expected) return json({ error: "관리자 테스트 인증에 실패했습니다." }, 401);
      try { return json(await testQuestionStorage(env)); }
      catch (error) { return json({ status: "failed", error: error.message || String(error) }, 500); }
    }
    if (url.pathname === "/api/health") return json({ status: "ok", service: "study-worker", build: "2026-12-16-land-grab-v2", question_gate: GATE_VERSION });
    if (url.pathname === "/api/env-check" && request.method === "GET") {
      return json({
        worker: "study",
        hasSupabaseAnonKey: Boolean(env.SUPABASE_ANON_KEY),
        hasSupabaseServiceRoleKey: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
        hasSupabaseUrl: Boolean(env.SUPABASE_URL),
        bindingNames: Object.keys(env).filter((key) => /SUPABASE|ASSETS/.test(key)).sort(),
      });
    }
    if (url.pathname === "/api/generation-status" && request.method === "GET") {
      try {
        envCheck(env);
        const rows = await supabase(env, "generation_runs?select=generation_date,status,requested_count,generated_count,finished_at&order=generation_date.desc&limit=1");
        return json(rows?.[0] || null);
      } catch (error) { return json({ error: error.message || "생성 상태 조회 실패" }, 500); }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(generateDaily(env).catch((error) => console.error("Daily generation failed:", error)));
  },
};

// Trigger a fresh Cloudflare Workers Builds deployment after runtime secret configuration.
