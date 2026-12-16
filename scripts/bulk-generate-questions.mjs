#!/usr/bin/env node
// Step20 문제 대량 생성 스크립트.
//
//   node scripts/bulk-generate-questions.mjs --plan                 # OpenAI 호출 없이 대상·수량·비용만 계산
//   node scripts/bulk-generate-questions.mjs --generate --sets=5    # 대표 단원 × 5세트 × 20문제 생성
//   node scripts/bulk-generate-questions.mjs --images --limit=300   # 삽화가 필요한 문제만 이미지 생성·업로드
//
// 필요한 환경변수
//   SUPABASE_SERVICE_ROLE_KEY   필수 (REST로 단원·문제를 읽고 씁니다)
//   OPENAI_API_KEY              --generate / --images 에서만 필요
//   SUPABASE_URL                없으면 기존 프로젝트 URL 사용
//
// 주요 옵션
//   --sets=5          대표 단원당 세트 수(1세트 = 20문제)
//   --grades=1-3 | 4-6 | all
//   --unit=123        특정 단원 id만(여러 번 쓸 수 있음)
//   --concurrency=3   동시에 호출할 단원 수
//   --model=gpt-5     모델 강제 지정(기본: 1~3학년 gpt-4.1-mini, 4~6학년 gpt-5)
//   --force           이미 세트가 있는 단원도 다시 생성
//   --dry-run         실제 저장 없이 호출 계획만 출력
//   --quality=low     이미지 품질(low/medium/high)
//
// 원리
// - 출판사만 다르고 내용이 같은 단원은 대표 단원 하나에만 문제를 만듭니다(단원명 정규화).
//   앱은 학생이 고른 출판사 단원에서 같은 묶음의 문제를 함께 조회합니다.
// - 모든 문제는 generation_runs의 'bulk' 실행 행(generation_date=2026-01-01)에 묶습니다.
//   앱이 쓰는 RPC가 완료(completed) 상태 실행의 문제만 내려 주기 때문입니다.
// - 도형·그래프·표는 같은 호출에서 SVG로 함께 만들고(svg_markup), 사진이 꼭 필요한 문제만
//   image_alt를 남겨 두었다가 --images 단계에서 gpt-image-1으로 만들어 Storage에 올립니다.

import path from 'node:path'
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import process from 'node:process'

import sharp from 'sharp'

import {
  buildQuestionPrompt,
  IMAGE_MODEL,
  modelForGrade,
  questionJsonSchema,
  SETS_PER_UNIT,
  SHORT_ANSWER_RETRY_NOTE,
  topicTitles,
  unitGroupKey,
  validateQuestionSet,
} from '../worker/question-rules.js'
// 저장 직전 자동 검수 게이트(워커와 같은 규칙·같은 파일).
import { gateQuestion, summarizeRejections } from '../worker/question-gate.js'

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bcrpgtvrvlqfadiqryif.supabase.co'
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const OPENAI_KEY = process.env.OPENAI_API_KEY || ''
const BUCKET = 'question-images'
// 마지막 크레딧으로 도는 경우가 있어 호출마다 사용료를 기록하고 예산을 넘으면 멈춥니다.
const BUDGET_USD = Number(process.env.BUDGET_USD || 0)
const USAGE_PATH = path.join('scripts', 'out', 'usage.jsonl')
const PRICE_TABLE = {
  'gpt-4.1-mini': [0.4, 1.6],
  'gpt-4.1': [2.0, 8.0],
  'gpt-5.1': [1.25, 10.0],
  'gpt-5': [1.25, 10.0],
  'gpt-5-mini': [0.25, 2.0],
}
const IMAGE_PRICE = { low: 0.011, medium: 0.042, high: 0.167 }
// gpt-image-1 단종 뒤 쓰는 모델별 장당 비용(1024x1024 기준, OpenAI 공식 가격).
const IMAGE_PRICE_BY_MODEL = { 'gpt-image-2': { low: 0.006, medium: 0.053, high: 0.211 } }
let spentUsd = null
const BULK_RUN_DATE = '2026-01-01' // generation_runs.generation_date는 유니크라 bulk 전용 행을 고정 날짜로 씁니다.
const OUT_DIR = path.join('scripts', 'out')

const args = parseArgs(process.argv.slice(2))
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')

function parseArgs(argv) {
  const out = { sets: SETS_PER_UNIT, grades: 'all', units: [], concurrency: 3, quality: 'low', limitImages: 300 }
  for (const raw of argv) {
    if (raw === '--plan') out.plan = true
    else if (raw === '--generate') out.generate = true
    else if (raw === '--images') out.images = true
    else if (raw === '--dry-run') out.dryRun = true
    else if (raw === '--force') out.force = true
    else if (raw.startsWith('--sets=')) out.sets = Number(raw.slice(7)) || SETS_PER_UNIT
    else if (raw.startsWith('--grades=')) out.grades = raw.slice(9)
    else if (raw.startsWith('--unit=')) out.units.push(Number(raw.slice(7)))
    else if (raw.startsWith('--concurrency=')) out.concurrency = Math.max(1, Number(raw.slice(14)) || 3)
    else if (raw.startsWith('--model=')) out.model = raw.slice(8)
    else if (raw.startsWith('--quality=')) out.quality = raw.slice(10)
    else if (raw.startsWith('--limit=')) out.limitImages = Number(raw.slice(8)) || 300
    else if (raw.startsWith('--jobs-file=')) out.jobsFile = raw.slice(12)
    else if (raw.startsWith('--image-model=')) out.imageModel = raw.slice(14)
    else if (raw === '--help' || raw === '-h') out.help = true
    else console.warn(`알 수 없는 옵션: ${raw}`)
  }
  return out
}

function usage() {
  console.log(`Step20 문제 대량 생성

  node scripts/bulk-generate-questions.mjs --plan
  node scripts/bulk-generate-questions.mjs --generate --sets=5 [--grades=1-3|4-6|all] [--unit=ID] [--concurrency=3] [--force] [--dry-run]
  node scripts/bulk-generate-questions.mjs --images [--limit=300] [--quality=low]

환경변수: SUPABASE_SERVICE_ROLE_KEY (필수), OPENAI_API_KEY (--generate/--images)`)
}

// ── Supabase REST ────────────────────────────────────────────────
async function rest(pathname, { method = 'GET', body, prefer } = {}) {
  if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY 환경변수가 없습니다.')
  const headers = {
    apikey: SERVICE_KEY,
    authorization: `Bearer ${SERVICE_KEY}`,
    'content-type': 'application/json',
  }
  if (prefer) headers.prefer = prefer
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!response.ok) {
    throw new Error(`Supabase ${method} ${pathname} 실패(${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

// 오래 걸리는 대량 작업이 서버·프록시에 끊기지 않도록 재시도합니다.
async function withRetry(label, fn, attempts = 4) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      const retriable = /\(429\)|\(5\d\d\)|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(String(error?.message || error))
      if (!retriable || attempt === attempts) break
      const wait = 2000 * attempt * attempt
      console.warn(`  · ${label} 실패(${error.message.slice(0, 120)}) → ${Math.round(wait / 1000)}초 뒤 재시도`)
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  throw lastError
}

// ── 단원 묶음 계산 ────────────────────────────────────────────────
const TEST_PUBLISHERS = new Set(['TEST-SEED', '테스트용(임시)'])
const VERIFIED_STATUSES = new Set(['verified', 'official_curriculum_verified', 'user_provided_photo_verified_toc'])

// Supabase REST는 한 번에 최대 1000행을 돌려주므로 페이지를 넘겨가며 모두 읽습니다.
async function restAll(pathname, { pageSize = 1000, maxRows = 200000 } = {}) {
  const out = []
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const separator = pathname.includes('?') ? '&' : '?'
    const page = await rest(`${pathname}${separator}limit=${pageSize}&offset=${offset}`)
    if (!Array.isArray(page) || !page.length) break
    out.push(...page)
    if (page.length < pageSize) break
  }
  return out
}

async function loadUnits() {
  const rows = await restAll('textbook_units?select=id,grade,semester,subject,publisher,unit_number,unit_name,learning_goal,verification_status,source_note,detailed_topics&order=grade,semester,subject,unit_number')
  return (rows || []).filter((unit) => VERIFIED_STATUSES.has(unit.verification_status) && !TEST_PUBLISHERS.has(unit.publisher))
}

async function loadQuestionSetState() {
  const rows = await restAll('questions?select=unit_id,set_no&set_no=not.is.null')
  const byUnit = new Map()
  for (const row of rows || []) {
    const key = Number(row.unit_id)
    if (!byUnit.has(key)) byUnit.set(key, new Set())
    byUnit.get(key).add(Number(row.set_no))
  }
  return byUnit
}

function gradesInRange(range) {
  if (range === 'all') return [1, 2, 3, 4, 5, 6]
  const match = /^(\d)\s*[-~]\s*(\d)$/.exec(String(range))
  if (match) {
    const [, from, to] = match.map(Number)
    return [1, 2, 3, 4, 5, 6].filter((g) => g >= from && g <= to)
  }
  return String(range).split(',').map(Number).filter((g) => g >= 1 && g <= 6)
}

function buildPlan(units, existingSets) {
  const groups = new Map()
  for (const unit of units) {
    const key = unitGroupKey(unit)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(unit)
  }
  const reps = []
  for (const [key, members] of groups) {
    // 세부 주제가 가장 많은 단원을 대표로: 문제 품질이 가장 좋은 목차를 가진 판본을 씁니다.
    const sorted = [...members].sort((a, b) =>
      topicTitles(b).length - topicTitles(a).length ||
      String(a.publisher).localeCompare(String(b.publisher), 'ko') ||
      Number(a.id) - Number(b.id))
    reps.push({ key, representative: sorted[0], members })
  }
  reps.sort((a, b) =>
    Number(a.representative.grade) - Number(b.representative.grade) ||
    Number(a.representative.semester) - Number(b.representative.semester) ||
    String(a.representative.subject).localeCompare(String(b.representative.subject), 'ko') ||
    Number(a.representative.unit_number) - Number(b.representative.unit_number))
  return { groups, reps, existingSets }
}

function selectReps(plan, { grades, units }) {
  const wanted = new Set(units.filter(Number.isFinite))
  const gradeSet = new Set(grades)
  return plan.reps.filter((rep) => {
    const unit = rep.representative
    if (!gradeSet.has(Number(unit.grade))) return false
    if (wanted.size && !rep.members.some((member) => wanted.has(Number(member.id)))) return false
    return true
  })
}

function jobsFor(reps, sets, existingSets, force) {
  const jobs = []
  for (const rep of reps) {
    const unit = rep.representative
    const have = existingSets.get(Number(unit.id)) || new Set()
    for (let setNo = 1; setNo <= sets; setNo++) {
      if (!force && have.has(setNo)) continue
      jobs.push({ rep, unit, setNo, totalSets: sets })
    }
  }
  return jobs
}

function summarize(reps, jobs) {
  const byGrade = new Map()
  for (const rep of reps) {
    const grade = Number(rep.representative.grade)
    const current = byGrade.get(grade) || { reps: 0, units: 0 }
    current.reps += 1
    current.units += rep.members.length
    byGrade.set(grade, current)
  }
  const rows = [...byGrade.entries()].sort((a, b) => a[0] - b[0])
  return { byGrade: rows, totalReps: reps.length, totalUnits: reps.reduce((sum, rep) => sum + rep.members.length, 0), jobs: jobs.length }
}

function printPlan(summary, jobs) {
  console.log('\n=== 대표 단원 계획 ===')
  let total = 0
  for (const [grade, info] of summary.byGrade) {
    total += info.reps
    console.log(`  ${grade}학년: 대표 단원 ${info.reps}개 (출판사 단원 ${info.units}개 묶음)`)
  }
  console.log(`  합계: 대표 단원 ${summary.totalReps}개 / 실제 단원 ${summary.totalUnits}개`)
  console.log(`  남은 생성 작업: ${jobs.length}세트 = ${jobs.length * 20}문제`)
  const byModel = new Map()
  for (const job of jobs) {
    const model = args.model || modelForGrade(job.unit.grade)
    byModel.set(model, (byModel.get(model) || 0) + 1)
  }
  for (const [model, count] of byModel) console.log(`   · ${model}: ${count}세트 (${count * 20}문제)`)
  // 대략 비용: 세트(20문제)당 입력 ~1.6k tok / 출력 ~2.6k tok 가정
  const price = { 'gpt-4.1-mini': [0.4, 1.6], 'gpt-4.1': [2.0, 8.0], 'gpt-5': [1.25, 10.0], 'gpt-5-mini': [0.25, 2.0] }
  let usd = 0
  for (const [model, count] of byModel) {
    const [inputPrice, outputPrice] = price[model] || price['gpt-4.1-mini']
    usd += count * ((1.6 * inputPrice + 2.6 * outputPrice) / 1000)
  }
  console.log(`  예상 텍스트 비용: 약 $${usd.toFixed(2)} (약 ${Math.round(usd * 1400).toLocaleString('ko-KR')}원, 재시도·검증 실패분 제외)`)
  console.log(`  삽화 이미지: 최대 ${args.limitImages}장 × gpt-image-1 ${args.quality} ≈ $${(args.limitImages * (args.quality === 'low' ? 0.011 : args.quality === 'medium' ? 0.042 : 0.167)).toFixed(2)}`)
}

// ── OpenAI 호출 ─────────────────────────────────────────────────
async function openai(pathname, payload, { label = 'OpenAI' } = {}) {
  if (!OPENAI_KEY) throw new Error('OPENAI_API_KEY 환경변수가 없습니다. --plan 은 키 없이도 실행됩니다.')
  return withRetry(label, async () => {
    const response = await fetch(`https://api.openai.com/v1/${pathname}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${OPENAI_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const text = await response.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { data = text }
    if (!response.ok) throw new Error(`${label} 오류(${response.status}): ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300)}`)
    await recordUsage(pathname, payload, data)
    return data
  })
}

async function currentSpend() {
  if (spentUsd !== null) return spentUsd
  try {
    const text = await readFile(USAGE_PATH, 'utf8')
    spentUsd = text.split('\n').filter(Boolean).reduce((sum, line) => {
      try { return sum + (JSON.parse(line).cost_usd || 0) } catch { return sum }
    }, 0)
  } catch { spentUsd = 0 }
  return spentUsd
}

async function recordUsage(pathname, payload, data) {
  let cost = 0
  const usage = data?.usage
  if (pathname === 'images/generations') {
    const model = payload?.model || IMAGE_MODEL
    // 사용 토큰이 오면 토큰 단가(이미지 출력 $30/1M, 입력 $8/1M)로 정확히 계산합니다.
    const imageUsage = data?.usage
    cost = imageUsage?.output_tokens
      ? (imageUsage.output_tokens * 30 + (imageUsage.input_tokens || 0) * 8) / 1_000_000
      : IMAGE_PRICE_BY_MODEL[model]?.[args.quality] ?? IMAGE_PRICE[args.quality] ?? 0.011
  } else if (usage) {
    const [inPrice, outPrice] = PRICE_TABLE[payload?.model] || PRICE_TABLE['gpt-4.1']
    cost = ((usage.input_tokens || 0) * inPrice + (usage.output_tokens || 0) * outPrice) / 1_000_000
  }
  await mkdir(OUT_DIR, { recursive: true })
  await appendFile(USAGE_PATH, JSON.stringify({ at: new Date().toISOString(), path: pathname, model: payload?.model, input_tokens: usage?.input_tokens || 0, output_tokens: usage?.output_tokens || 0, cost_usd: cost }) + '\n', 'utf8')
  spentUsd = (await currentSpend()) + cost
  if (BUDGET_USD > 0 && spentUsd > BUDGET_USD) {
    throw new Error(`budget 초과: 누적 $${spentUsd.toFixed(2)} > 한도 $${BUDGET_USD.toFixed(2)}`)
  }
}

function outputText(payload) {
  if (typeof payload?.output_text === 'string') return payload.output_text
  for (const item of payload?.output || []) {
    for (const part of item.content || []) {
      if (part?.type === 'output_text' && typeof part.text === 'string') return part.text
    }
  }
  throw new Error('OpenAI 응답에서 문제 JSON을 찾지 못했습니다.')
}

async function createSet(unit, setNo, totalSets, previousQuestions, { allowImages }) {
  const topics = topicTitles(unit)
  const schema = questionJsonSchema({ topics, allowImages })
  const model = args.model || modelForGrade(unit.grade)
  const basePrompt = buildQuestionPrompt({ unit, setNo, totalSets, allowImages, previousQuestions })
  let lastError = null
  let retryNote = ''
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = attempt === 1 ? basePrompt : `${basePrompt}\n\n${SHORT_ANSWER_RETRY_NOTE}${retryNote}`
    const payload = await openai('responses', {
      model,
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
      max_output_tokens: 16000,
      text: { format: { type: 'json_schema', name: `questions_g${unit.grade}_set${setNo}`, strict: true, schema } },
    }, { label: `${unit.grade}학년 ${unit.subject} ${unit.unit_number}단원 ${setNo}세트` })
    const parsed = JSON.parse(outputText(payload))
    const checked = validateQuestionSet(parsed.questions, { allowImages })
    if (checked.ok) return { questions: checked.questions, model }
    const first = checked.rejected[0]
    lastError = new Error(`검증 실패: ${checked.questions.length}/20, 객관식 ${checked.counts.choice}/7, OX ${checked.counts.ox}/7, 주관식 ${checked.counts.short}/6${first ? ` (예: ${first.reason})` : ''}`)
    // 두 번째 호출에는 실제로 어긋난 유형 개수를 알려 준다.
    retryNote = `\n직전 답변은 객관식 ${checked.counts.choice}개, OX ${checked.counts.ox}개, 주관식 ${checked.counts.short}개였다. 이번에는 객관식 7개, OX 7개, 주관식 6개로 정확히 맞춰라.${first ? ` (${first.reason})` : ''}`
  }
  throw lastError
}

// ── bulk 실행 행 ─────────────────────────────────────────────────
const bulkRunCache = { id: null }
async function ensureBulkRun() {
  if (bulkRunCache.id) return bulkRunCache.id
  const rows = await rest(`generation_runs?select=id&generation_date=eq.${BULK_RUN_DATE}&source_type=eq.bulk&limit=1`)
  if (rows?.length) {
    bulkRunCache.id = rows[0].id
    return bulkRunCache.id
  }
  const created = await rest('generation_runs?select=id', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      generation_date: BULK_RUN_DATE,
      status: 'completed', // 앱 RPC는 완료된 실행의 문제만 내려 줍니다.
      requested_count: 1,
      generated_count: 0,
      source_type: 'bulk',
      error_message: '대량 생성 스크립트(scripts/bulk-generate-questions.mjs) 전용 실행 기록입니다.',
    },
  })
  bulkRunCache.id = created?.[0]?.id
  if (!bulkRunCache.id) throw new Error('bulk 실행 기록을 만들지 못했습니다.')
  return bulkRunCache.id
}

async function bumpBulkRun(delta) {
  try {
    const id = await ensureBulkRun()
    const rows = await rest(`generation_runs?select=requested_count,generated_count&id=eq.${id}&limit=1`)
    const current = rows?.[0] || { requested_count: 1, generated_count: 0 }
    await rest(`generation_runs?id=eq.${id}`, {
      method: 'PATCH',
      body: {
        requested_count: Math.max(1, Number(current.requested_count || 0) + Number(delta.requested || 0)),
        generated_count: Math.max(0, Number(current.generated_count || 0) + Number(delta.generated || 0)),
      },
    })
  } catch (error) {
    console.warn('  · 실행 기록 갱신 실패(문제 저장은 유지됩니다):', error.message)
  }
}

// ── 생성 실행 ───────────────────────────────────────────────────
async function runGenerate(jobs) {
  if (!args.dryRun && !OPENAI_KEY) throw new Error('OPENAI_API_KEY가 없어 생성을 시작할 수 없습니다. 키를 넣은 뒤 다시 실행하세요.')
  if (args.dryRun) {
    console.log(`\n[dry-run] 실제 호출·저장 없이 ${jobs.length}세트(${jobs.length * 20}문제) 계획만 확인했습니다.`)
    for (const job of jobs.slice(0, 10)) {
      console.log(`  · ${job.unit.grade}학년 ${job.unit.semester}학기 ${job.unit.subject} ${job.unit.unit_number}.${job.unit.unit_name} ${job.setNo}/${job.totalSets}세트 (${args.model || modelForGrade(job.unit.grade)})`)
    }
    if (jobs.length > 10) console.log(`  · …외 ${jobs.length - 10}세트`)
    return { done: 0, generated: 0, failures: [] }
  }
  await mkdir(OUT_DIR, { recursive: true })
  const runId = await ensureBulkRun()
  const imageJobsPath = path.join(OUT_DIR, `image-jobs-${stamp}.jsonl`)
  const logPath = path.join(OUT_DIR, `bulk-run-${stamp}.jsonl`)
  let done = 0
  let generated = 0
  const failures = []
  const previousByUnit = new Map()

  const queue = [...jobs]
  await Promise.all(Array.from({ length: Math.min(args.concurrency, queue.length) }, async () => {
    while (queue.length) {
      const job = queue.shift()
      const label = `${job.unit.grade}학년 ${job.unit.semester}학기 ${job.unit.subject} ${job.unit.unit_number}.${job.unit.unit_name} [${job.setNo}/${job.totalSets}세트]`
      try {
        const previous = previousByUnit.get(job.unit.id) || []
        const { questions, model } = await createSet(job.unit, job.setNo, job.totalSets, previous, { allowImages: true })
        previousByUnit.set(job.unit.id, [...previous, ...questions.map((q) => q.question)])
        const rows = questions.map((q) => ({
          unit_id: job.unit.id,
          question: q.question,
          question_type: q.question_type,
          topic_name: q.topic_name,
          options: q.options,
          answer: q.answer,
          explanation: q.explanation,
          difficulty: q.difficulty,
          acceptable_answers: q.acceptable_answers || [],
          svg_markup: q.visual?.kind === 'svg' ? q.visual.svg : null,
          image_alt: q.visual?.kind === 'image' ? (q.visual?.image_alt || null) : null,
          set_no: job.setNo,
          generation_run_id: runId,
        }))
        // 저장 전 자동 검수 게이트: 통과한 문제만 INSERT합니다(버리는 문제 0건 목표).
        const keptRows = []
        const keptQuestions = []
        const gateRejects = []
        rows.forEach((row, index) => {
          const gated = gateQuestion(row)
          if (gated.ok) {
            keptRows.push(gated.row)
            keptQuestions.push(questions[index])
            return
          }
          gateRejects.push({ question: row.question, codes: gated.codes, reasons: gated.reasons })
        })
        if (gateRejects.length) {
          console.warn(`  · 검수 게이트 ${gateRejects.length}건 차단: ${summarizeRejections(gateRejects, 2)}`)
          await appendFile(logPath, gateRejects.map((item) => JSON.stringify({
            at: new Date().toISOString(), type: 'gate_reject', unit_id: job.unit.id, set_no: job.setNo, ...item,
          })).join('\n') + '\n', 'utf8')
        }
        if (!keptRows.length) throw new Error(`검수 게이트가 전부 차단했습니다: ${summarizeRejections(gateRejects, 3)}`)
        const inserted = await withRetry('문제 저장', () => rest('questions?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: keptRows,
        }))
        // 사진이 필요한 문제는 나중에 --images 로 만들 수 있도록 작업 목록을 남깁니다.
        const imageLines = (inserted || []).map((row, index) => {
          const q = keptQuestions[index]
          if (q?.visual?.kind !== 'image') return null
          return JSON.stringify({
            question_id: row.id,
            unit_id: job.unit.id,
            grade: job.unit.grade,
            semester: job.unit.semester,
            subject: job.unit.subject,
            unit_name: job.unit.unit_name,
            question: q.question,
            image_prompt: q.visual.image_prompt || buildImagePrompt(job.unit, q),
            image_alt: q.visual.image_alt || '',
          })
        }).filter(Boolean)
        if (imageLines.length) await appendFile(imageJobsPath, imageLines.join('\n') + '\n', 'utf8')
        generated += keptRows.length
        await appendFile(logPath, JSON.stringify({ at: new Date().toISOString(), unit_id: job.unit.id, set_no: job.setNo, count: keptRows.length, gate_rejected: gateRejects.length, model }) + '\n', 'utf8')
        await bumpBulkRun({ requested: 20, generated: keptRows.length })
        console.log(`✓ ${label} → ${keptRows.length}문제 저장${gateRejects.length ? ` (게이트 차단 ${gateRejects.length})` : ''} (${model}, 누적 ${generated})`)
        done += 1
      } catch (error) {
        failures.push({ job: label, error: error.message || String(error) })
        console.error(`✗ ${label} → ${error.message || error}\n`)
        if (/insufficient_quota|credit_balance_exhausted|budget 초과|OPENAI_API_KEY가 없어|\(401\)/.test(String(error.message))) {
          console.error('OpenAI 크레딧·키 문제로 전체 작업을 멈춥니다. 남은 작업은 나중에 같은 명령으로 이어서 실행할 수 있습니다.')
          queue.length = 0
        }
      }
    }
  }))
  console.log(`\n완료: ${done}/${jobs.length}세트, 저장 ${generated}문제, 실패 ${failures.length}건`)
  if (failures.length) {
    console.log('실패 목록(같은 명령으로 다시 실행하면 이어서 생성합니다):')
    for (const failure of failures.slice(0, 20)) console.log(`  - ${failure.job}: ${failure.error.slice(0, 160)}`)
  }
  if (!args.dryRun) console.log(`작업 기록: ${logPath}${generated ? `\n이미지 작업 목록: ${imageJobsPath}` : ''}`)
  return { done, generated, failures }
}

// ── 이미지 생성 ─────────────────────────────────────────────────
function buildImagePrompt(unit, question) {
  return [
    `초등학교 ${unit.grade}학년 ${unit.subject} 교과서 삽화.`,
    `주제: ${unit.unit_name}.`,
    `그림 내용: ${question.image_alt || question.question}`,
    '실사에 가까운 밝고 따뜻한 톤, 흰 배경, 글자 없음, 한 장면만, 정면에서 본 구도.',
    '어린이가 이해하기 쉬운 단순한 구성, 불필요한 장식 없음.',
  ].join(' ')
}

async function uploadImage(questionId, base64) {
  // Storage 버킷의 파일 크기 한도가 1MB라 PNG를 그대로 올리면 413이 납니다.
  // 학습 앱에서 휴대폰으로도 빨리 뜨도록 WebP로 변환해 올립니다.
  const png = Buffer.from(base64, 'base64')
  let body = png
  let contentType = 'image/png'
  let ext = 'png'
  for (const quality of [82, 70, 60]) {
    const webp = await sharp(png).webp({ quality }).toBuffer()
    if (webp.length < 1000 * 1024) {
      body = webp
      contentType = 'image/webp'
      ext = 'webp'
      break
    }
  }
  if (body === png && body.length >= 1000 * 1024) throw new Error(`이미지 용량 ${(body.length / 1024).toFixed(0)}KB — 1MB 한도를 넘어 업로드할 수 없습니다.`)
  const objectPath = `questions/${questionId}.${ext}`
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
      'content-type': contentType,
      'x-upsert': 'true',
    },
    body,
  })
  if (!response.ok) throw new Error(`이미지 업로드 실패(${response.status}): ${(await response.text()).slice(0, 200)}`)
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${objectPath}`
}

async function loadImageJobs(limit) {
  // 0) --jobs-file 로 지정한 목록이 있으면 그 순서를 그대로 씁니다(과목별 배분 등 직접 고른 경우).
  if (args.jobsFile) {
    const text = await readFile(args.jobsFile, 'utf8')
    const jobs = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
    const unique = new Map()
    for (const job of jobs) if (!unique.has(job.question_id)) unique.set(job.question_id, job)
    console.log(`이미지 작업 목록(지정): ${args.jobsFile} (${unique.size}건)`)
    return [...unique.values()].slice(0, limit)
  }
  // 1) 이 스크립트가 남긴 작업 목록이 있으면 그대로 씁니다.
  try {
    const names = (await readdir(OUT_DIR)).filter((name) => name.startsWith('image-jobs-')).sort().reverse()
    if (names.length) {
      const text = await readFile(path.join(OUT_DIR, names[0]), 'utf8')
      const jobs = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
      console.log(`이미지 작업 목록: ${names[0]} (${jobs.length}건)`)
      // 목록 파일은 모든 차례의 작업을 담고 있으므로 중복 문제를 제거합니다.
      const unique = new Map()
      for (const job of jobs) if (!unique.has(job.question_id)) unique.set(job.question_id, job)
      return [...unique.values()].slice(0, limit)
    }
  } catch { /* 목록이 없으면 DB에서 만듭니다. */ }
  // 2) 목록이 없으면 DB에서 사진이 필요한 문제를 고릅니다.
  const rows = await restAll(`questions?select=id,unit_id,question,image_alt,image_url,set_no&image_alt=not.is.null&image_url=is.null&svg_markup=is.null&order=id.asc`, { maxRows: Math.max(limit * 2, 1000) })
  const unitIds = [...new Set((rows || []).map((row) => Number(row.unit_id)))]
  const units = unitIds.length
    ? await rest(`textbook_units?select=id,grade,semester,subject,unit_name&id=in.(${unitIds.join(',')})&limit=500`)
    : []
  const unitById = new Map((units || []).map((unit) => [Number(unit.id), unit]))
  console.log(`DB에서 사진이 필요한 문제 ${(rows || []).length}건을 찾았습니다.`)
  return (rows || []).map((row) => {
    const unit = unitById.get(Number(row.unit_id)) || { grade: '', subject: '', unit_name: '' }
    return {
      question_id: row.id,
      unit_id: row.unit_id,
      grade: unit.grade,
      semester: unit.semester,
      subject: unit.subject,
      unit_name: unit.unit_name,
      question: row.question,
      image_prompt: buildImagePrompt(unit, row),
      image_alt: row.image_alt || '',
    }
  })
}

// 과목·난이도 기준으로 삽화가 더 필요한 문제부터 고릅니다.
function prioritizeImageJobs(jobs) {
  const subjectWeight = { 과학: 0, 사회: 1, 국어: 2 }
  return [...jobs].sort((a, b) =>
    (subjectWeight[a.subject] ?? 9) - (subjectWeight[b.subject] ?? 9) ||
    Number(a.grade) - Number(b.grade) ||
    Number(a.unit_id) - Number(b.unit_id) ||
    Number(a.question_id) - Number(b.question_id))
}

async function runImages() {
  if (!OPENAI_KEY) throw new Error('OPENAI_API_KEY가 없어 이미지를 만들 수 없습니다.')
  const loaded = await loadImageJobs(args.limitImages * 2)
  const all = args.jobsFile ? loaded : prioritizeImageJobs(loaded)
  const pending = []
  for (const job of all) {
    if (pending.length >= args.limitImages) break
    const rows = await rest(`questions?select=id,image_url&id=eq.${job.question_id}&limit=1`)
    if (!rows?.length || rows[0].image_url) continue // 이미 그림이 붙은 문제는 건너뜁니다.
    pending.push(job)
  }
  console.log(`이미지 생성 대상 ${pending.length}건 (품질 ${args.quality})`)
  let done = 0
  const failures = []
  for (const job of pending) {
    const label = `${job.subject} ${job.question_id}번`
    try {
      const payload = await openai('images/generations', {
        model: args.imageModel || IMAGE_MODEL,
        prompt: job.image_prompt,
        size: '1024x1024',
        quality: args.quality,
        n: 1,
      }, { label })
      const base64 = payload?.data?.[0]?.b64_json
      if (!base64) throw new Error('이미지 응답에 데이터가 없습니다.')
      const url = await withRetry('이미지 업로드', () => uploadImage(job.question_id, base64))
      await rest(`questions?id=eq.${job.question_id}`, {
        method: 'PATCH',
        body: { image_url: url, image_alt: job.image_alt || job.question.slice(0, 80) },
      })
      done += 1
      console.log(`✓ ${label} → ${url}`)
    } catch (error) {
      failures.push({ label, error: error.message || String(error) })
      console.error(`✗ ${label} → ${error.message || error}`)
      if (/insufficient_quota|credit_balance_exhausted|budget 초과|\(401\)/.test(String(error.message))) {
        console.error('OpenAI 크레딧·키 문제로 중단합니다.')
        break
      }
    }
  }
  console.log(`\n이미지 완료 ${done}/${pending.length}건, 실패 ${failures.length}건`)
  return { done, failures }
}

// ── main ────────────────────────────────────────────────────────
async function main() {
  if (args.help) return usage()
  const units = await loadUnits()
  const existingSets = args.generate || args.plan ? await loadQuestionSetState() : new Map()
  const plan = buildPlan(units, existingSets)
  const reps = selectReps(plan, { grades: gradesInRange(args.grades), units: args.units })
  const jobs = jobsFor(reps, args.sets, existingSets, args.force)
  const summary = summarize(reps, jobs)

  if (args.images) {
    const result = await runImages()
    process.exitCode = result.failures.length ? 1 : 0
    return
  }

  printPlan(summary, jobs)
  if (args.plan && !args.generate) {
    await mkdir(OUT_DIR, { recursive: true })
    const planPath = path.join(OUT_DIR, `bulk-plan-${stamp}.json`)
    await writeFile(planPath, JSON.stringify({
      created_at: new Date().toISOString(),
      sets_per_unit: args.sets,
      grades: args.grades,
      summary: { total_reps: summary.totalReps, total_units: summary.totalUnits, sets: summary.jobs, questions: summary.jobs * 20 },
      by_grade: summary.byGrade.map(([grade, info]) => ({ grade, reps: info.reps, units: info.units })),
      representatives: reps.map((rep) => ({
        unit_id: rep.representative.id,
        grade: rep.representative.grade,
        semester: rep.representative.semester,
        subject: rep.representative.subject,
        unit_number: rep.representative.unit_number,
        unit_name: rep.representative.unit_name,
        publisher: rep.representative.publisher,
        topics: topicTitles(rep.representative).length,
        members: rep.members.map((member) => ({ id: member.id, publisher: member.publisher, unit_number: member.unit_number })),
      })),
    }, null, 2), 'utf8')
    console.log(`계획 파일: ${planPath}`)
    return
  }
  if (args.generate) {
    if (!jobs.length) {
      console.log('\n생성할 작업이 없습니다(이미 모두 만들어졌습니다). 다시 만들려면 --force 를 붙이세요.')
      return
    }
    const result = await runGenerate(jobs)
    process.exitCode = result.failures.length ? 1 : 0
    return
  }
  console.log('\n실행할 동작을 지정하세요: --plan / --generate / --images')
}

main().catch((error) => {
  console.error('\n중단:', error.message || error)
  process.exitCode = 1
})
