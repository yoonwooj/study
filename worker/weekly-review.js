// ── 주간 출제 보조: 화~목 전날 오답 복습 · 금요일 주간 핵심 복습 ──────────────
// 평일 일반 일일 학습(daily)에만 사용합니다. 단원평가(unit_review)·방학 총복습
// (vacation_review) 기간에는 기존 출제 로직(startReviewQuiz)을 그대로 씁니다.
//
// · 화~목: 어제 완료한 일반 학습 세션에서 "복습 배지가 아닌 신규 문항" 중 틀린 문제를
//   최대 3개 골라 오늘 20문제에 포함합니다(무한 반복 방지).
// · 금요일: 이번 주 월~목에 출제·풀이한 문항 중 틀린 문제·난이도 '어려움' 문제를 하루당
//   최대 5개씩 우선 선발하고, 부족하면 같은 단원/장의 어려움 → 중간(보통) → 남은 활성 문제
//   순으로 채워 항상 정확히 20문제를 만듭니다.

export const YESTERDAY_REVIEW_LIMIT = 3;
export const FRIDAY_REVIEW_TOTAL = 20;
export const FRIDAY_DAILY_CAP = 5;
export const REVIEW_FLAG_YESTERDAY = "is_yesterday_review";
export const REVIEW_FLAG_FRIDAY = "is_friday_review";

// 난이도 '최상'은 '어려움'보다 어려운 등급이라 함께 어려움 묶음으로 봅니다.
// '중간'은 실제 DB 값 '보통'에 대응합니다.
const HARD_DIFFICULTIES = new Set(["최상", "어려움"]);
const MID_DIFFICULTIES = new Set(["보통", "중간"]);

export function validQuestionRow(row) {
  if (typeof row.question !== "string" || !row.question.trim()) return false;
  if (["객관식", "multiple_choice"].includes(row.question_type)) {
    return Array.isArray(row.options) && row.options.length === 5 && row.options.includes(row.answer);
  }
  if (row.question_type === "OX") {
    return Array.isArray(row.options) && row.options.length === 2 && ["O", "X"].includes(row.answer);
  }
  if (row.question_type === "주관식") return typeof row.answer === "string" && row.answer.trim().length > 0;
  return false;
}

export function questionTypeKey(row) {
  return ["객관식", "multiple_choice"].includes(row.question_type) ? "choice" :
    row.question_type === "OX" ? "ox" : "short";
}

export function parseSeoulDate(dateText) {
  const [year, month, day] = String(dateText).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function addDaysToDate(dateText, delta) {
  const date = parseSeoulDate(dateText);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

// 0 = 일요일, 1 = 월요일, … 5 = 금요일, 6 = 토요일
export function seoulWeekdayOf(dateText) {
  return parseSeoulDate(dateText).getUTCDay();
}

export function mondayOfDate(dateText) {
  const date = parseSeoulDate(dateText);
  const weekday = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7));
  return date.toISOString().slice(0, 10);
}

// timestamptz(UTC ISO 문자열 등)를 Asia/Seoul 달력 날짜(YYYY-MM-DD)로 바꿉니다.
export function seoulDateOfInstant(value) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shuffleRows(values) {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function difficultyRank(row) {
  const value = String(row?.difficulty || "").trim();
  if (HARD_DIFFICULTIES.has(value)) return 0;
  if (MID_DIFFICULTIES.has(value)) return 1;
  return 2;
}

// 문제 ID로 현재 활성 문제(완료된 생성 실행에 속하고 형식이 유효한 문제)만 읽어 옵니다.
// 신고로 격리된 문제는 실패(failed) 실행으로 옮겨지므로 여기서 걸러집니다.
export async function loadActiveQuestionsById(db, ids) {
  const numericIds = [...new Set((ids || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
  if (!numericIds.length) return new Map();
  const [rows, runs] = await Promise.all([
    db(`questions?select=id,unit_id,question,question_type,options,answer,explanation,difficulty,topic_name,generation_run_id&id=in.(${numericIds.join(",")})`),
    db("generation_runs?select=id&status=eq.completed&limit=1000").catch(() => null),
  ]);
  const activeRunIds = Array.isArray(runs) ? new Set(runs.map((run) => String(run.id))) : null;
  const active = new Map();
  for (const row of rows || []) {
    if (!validQuestionRow(row)) continue;
    if (activeRunIds && row.generation_run_id != null && !activeRunIds.has(String(row.generation_run_id))) continue;
    active.set(String(row.id), row);
  }
  return active;
}

// 화~목: 어제(Asia/Seoul) 완료한 일반 학습 세션의 오답 중 복습 배지가 붙지 않은 신규 문항만
// 최대 limit개 골라 돌려줍니다. 돌려주는 값은 questions 테이블의 활성 문제 행 목록입니다.
export async function collectYesterdayWrongReview({
  db, userId, studentId, grade, semester, subject, today, limit = YESTERDAY_REVIEW_LIMIT,
}) {
  const yesterday = addDaysToDate(today, -1);
  const filters = [
    `user_id=eq.${userId}`,
    `student_id=eq.${studentId}`,
    `grade=eq.${grade}`,
    `subject=eq.${encodeURIComponent(subject)}`,
    "kind=eq.daily",
    `created_at=gte.${encodeURIComponent(`${yesterday}T00:00:00+09:00`)}`,
    `created_at=lt.${encodeURIComponent(`${today}T00:00:00+09:00`)}`,
    "current_index=eq.20",
  ];
  if (semester != null) filters.push(`semester=eq.${semester}`);
  const sessions = await db(
    `student_quiz_sessions?select=id,questions,answers,created_at&${filters.join("&")}&order=created_at.asc`);

  const candidateIds = [];
  const seen = new Set();
  for (const session of sessions || []) {
    const answers = session.answers && typeof session.answers === "object" ? session.answers : {};
    const questions = Array.isArray(session.questions) ? session.questions : [];
    questions.forEach((question, index) => {
      const answer = answers[String(index)];
      // 어제 실제로 풀어서 틀린 문제만 대상으로 합니다(풀지 않은 문제 제외).
      if (!answer || answer.is_correct !== false) return;
      if (!question?.id) return;
      // 어제 이미 복습 문제(어제 오답 복습·금요일 주간 복습)였던 문항은 다시 뽑지 않습니다.
      if (question[REVIEW_FLAG_YESTERDAY] === true || question[REVIEW_FLAG_FRIDAY] === true) return;
      const id = String(question.id);
      if (seen.has(id)) return;
      seen.add(id);
      candidateIds.push(id);
    });
  }
  if (!candidateIds.length) return [];

  const active = await loadActiveQuestionsById(db, candidateIds);
  const pickedRows = [];
  for (const id of candidateIds) {
    const row = active.get(id);
    if (!row) continue;
    pickedRows.push(row);
    if (pickedRows.length >= limit) break;
  }
  return pickedRows;
}

// 금요일: 이번 주 월~목에 출제·풀이한(답안이 있는) 문항 중 같은 과목·단원 범위의 문항을 모아
// ① 틀린 문제·난이도 '어려움' 문제를 하루당 최대 dailyCap개씩 우선 선발하고
// ② 부족분은 같은 단원/장의 활성 문제에서 '어려움' → '중간'(보통) → 남은 활성 문제 순으로 채웁니다.
// 항상 count(20)개를 맞추지 못하면 null을 돌려줍니다.
export async function pickFridayWeeklyReview({
  db, userId, studentId, grade, semester, subject,
  selectedUnits = [], unitIds = [], groupIdSet = null, topicName = "",
  today, count = FRIDAY_REVIEW_TOTAL, dailyCap = FRIDAY_DAILY_CAP,
  seenQuestionIds = new Set(),
}) {
  const monday = mondayOfDate(today);
  const weekDays = [0, 1, 2, 3].map((offset) => addDaysToDate(monday, offset)); // 월·화·수·목
  const weekDaySet = new Set(weekDays);

  const filters = [
    `user_id=eq.${userId}`,
    `student_id=eq.${studentId}`,
    `grade=eq.${grade}`,
    `subject=eq.${encodeURIComponent(subject)}`,
    "kind=eq.daily",
    `created_at=gte.${encodeURIComponent(`${monday}T00:00:00+09:00`)}`,
    `created_at=lt.${encodeURIComponent(`${today}T00:00:00+09:00`)}`,
  ];
  if (semester != null) filters.push(`semester=eq.${semester}`);
  const sessions = await db(
    `student_quiz_sessions?select=id,questions,answers,created_at,unit_key&${filters.join("&")}&order=created_at.asc`);

  const allowedUnitKeys = new Set((selectedUnits || [])
    .filter((unit) => unit.unit_number != null && String(unit.unit_number) !== "")
    .map((unit) => String(unit.unit_number)));
  const groupSet = groupIdSet instanceof Set
    ? groupIdSet
    : new Set((groupIdSet || unitIds || []).map(Number).filter(Number.isFinite));

  const perDay = new Map(weekDays.map((day) => [day, new Map()]));
  let order = 0;
  for (const session of sessions || []) {
    const day = seoulDateOfInstant(session.created_at);
    if (!weekDaySet.has(day)) continue;
    const questions = Array.isArray(session.questions) ? session.questions : [];
    // 같은 과목·단원 범위만 봅니다. 예전 세션(unit_key 없음)은 문제의 _unit_id로 판단합니다.
    if (allowedUnitKeys.size) {
      if (session.unit_key != null && String(session.unit_key) !== "") {
        if (!allowedUnitKeys.has(String(session.unit_key))) continue;
      } else if (groupSet.size) {
        const inGroup = questions.some((question) => groupSet.has(Number(question?._unit_id)));
        if (!inGroup) continue;
      }
    }
    const answers = session.answers && typeof session.answers === "object" ? session.answers : {};
    const dayMap = perDay.get(day);
    questions.forEach((question, index) => {
      const answer = answers[String(index)];
      if (!answer || !question?.id) return; // 출제된 채 풀지 않은 문제는 제외
      order += 1;
      const id = String(question.id);
      const entry = dayMap.get(id);
      if (entry) {
        if (answer.is_correct === false) entry.wrong = true;
        return;
      }
      dayMap.set(id, { id, wrong: answer.is_correct === false, order });
    });
  }

  const attemptedIds = [...new Set([...perDay.values()].flatMap((dayMap) => [...dayMap.keys()]))];
  const activeById = attemptedIds.length ? await loadActiveQuestionsById(db, attemptedIds) : new Map();

  const pickedRows = [];
  const pickedIds = new Set();
  for (const day of weekDays) {
    const entries = [...(perDay.get(day)?.values() || [])]
      .filter((entry) => activeById.has(entry.id))
      .map((entry) => ({ ...entry, row: activeById.get(entry.id) }))
      .filter((entry) => entry.wrong || HARD_DIFFICULTIES.has(String(entry.row.difficulty || "").trim()));
    // 틀린 문제를 먼저, 그다음 난이도가 높은 순, 그다음 출제 순서대로 고릅니다.
    entries.sort((a, b) =>
      (Number(b.wrong) - Number(a.wrong)) ||
      (difficultyRank(a.row) - difficultyRank(b.row)) ||
      (a.order - b.order));
    let takenOfDay = 0;
    for (const entry of entries) {
      if (takenOfDay >= dailyCap || pickedRows.length >= count) break;
      if (pickedIds.has(entry.id)) continue;
      pickedRows.push(entry.row);
      pickedIds.add(entry.id);
      takenOfDay += 1;
    }
    if (pickedRows.length >= count) break;
  }

  if (pickedRows.length < count) {
    // 부족분 보충: 같은 단원/장의 활성 문제에서 어려움 → 중간(보통) → 남은 활성 문제 순.
    const poolRows = await db("rpc/get_latest_student_quiz_questions_by_topic_v2", {
      method: "POST",
      body: JSON.stringify({ p_unit_ids: unitIds, p_topic_name: null }),
    });
    const poolSeen = new Set();
    const fallback = shuffleRows((poolRows || []).filter(validQuestionRow).filter((row) => {
      const id = String(row.id);
      if (pickedIds.has(id) || poolSeen.has(id)) return false;
      poolSeen.add(id);
      return true;
    }));
    const topicWanted = String(topicName || "").trim();
    fallback.sort((a, b) =>
      (difficultyRank(a) - difficultyRank(b)) ||
      (Number(Boolean(topicWanted) && a.topic_name !== topicWanted) - Number(Boolean(topicWanted) && b.topic_name !== topicWanted)) ||
      (Number(seenQuestionIds.has(String(a.id))) - Number(seenQuestionIds.has(String(b.id)))));
    for (const row of fallback) {
      if (pickedRows.length >= count) break;
      const id = String(row.id);
      if (pickedIds.has(id)) continue;
      pickedRows.push(row);
      pickedIds.add(id);
    }
  }
  if (pickedRows.length < count) return null;
  return shuffleRows(pickedRows);
}
