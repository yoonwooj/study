#!/usr/bin/env node
// ── 문제 검수 CLI ───────────────────────────────────────────────────────
// 저장 전 게이트(worker/question-gate.js)를 손으로 돌려 보는 도구입니다.
//   ① 코드 게이트: 형식 결함(보기 5개·중복 정답·빈칸 불일치·시각자료 누락·SVG 결함) 판정 — 무료·즉시
//   ② --ai 옵션:   AI 2차 교차 검수(내용: 모호한 정답·팩트 오류·학년 수준) — OpenAI 크레딧 소모
//
// 쓰는 법
//   node scripts/validate-questions.mjs --file=questions.json
//   node scripts/validate-questions.mjs --db --grade=3 --subject=수학 --limit=100
//   node scripts/validate-questions.mjs --db --unit=176 --ai --json=scripts/out/gate-report.json
//
// 옵션
//   --file=<path>     JSON 파일(문제 배열 또는 { questions:[...] })을 검사
//   --db              Supabase questions 테이블에서 읽어 검사(읽기 전용, 수정하지 않음)
//   --grade=1~6 --semester=1|2 --subject=국어 --unit=<단원 id> --limit=100
//   --types=객관식,OX,주관식   유형 필터
//   --ai              AI 2차 교차 검수 실행(OPENAI_API_KEY 필요)
//   --all             통과 문항도 한 줄씩 출력
//   --json=<path>     결과를 JSON 파일로 저장
// 종료 코드: 결함이 하나라도 있으면 1, 모두 통과하면 0 (CI·cron에서 쓸 수 있게)
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

import { gateQuestion, GATE_VERSION } from '../worker/question-gate.js'
import { crossCheckQuestions } from './lib/question-ai-check.mjs'

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://bcrpgtvrvlqfadiqryif.supabase.co'
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''

function parseArgs(argv) {
  const out = { flags: new Set() }
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue
    const [key, ...rest] = arg.replace(/^--/, '').split('=')
    const value = rest.join('=')
    if (value === '') out.flags.add(key)
    else out[key] = value
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const wantAi = args.flags.has('ai')
const showAll = args.flags.has('all')
const typeFilter = args.types ? String(args.types).split(',').map((value) => value.trim()).filter(Boolean) : null

if (!args.file && !args.flags.has('db')) {
  console.log(`문제 검수 CLI (게이트 ${GATE_VERSION})

  node scripts/validate-questions.mjs --file=questions.json
  node scripts/validate-questions.mjs --db --grade=3 --subject=수학 --limit=100
  node scripts/validate-questions.mjs --db --unit=176 --ai

저장 전 게이트와 같은 규칙으로 검사합니다(--ai 를 주면 AI 2차 교차 검수까지).`)
  process.exit(0)
}

async function rest(query) {
  if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY가 없어 DB에서 문제를 읽을 수 없습니다.')
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${query}`, {
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` },
  })
  if (!response.ok) throw new Error(`Supabase 조회 실패(${response.status}): ${(await response.text()).slice(0, 300)}`)
  return response.json()
}

async function loadFromDb() {
  const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 1000)
  // 학년·과목 필터는 단원 표를 먼저 읽어 unit_id 목록으로 바꿉니다(REST 중첩 필터 회피).
  let unitIds = null
  if (args.grade || args.semester || args.subject) {
    const unitParams = []
    if (args.grade) unitParams.push(`grade=eq.${Number(args.grade)}`)
    if (args.semester) unitParams.push(`semester=eq.${Number(args.semester)}`)
    if (args.subject) unitParams.push(`subject=eq.${encodeURIComponent(args.subject)}`)
    const units = await rest(`textbook_units?select=id,grade,semester,subject,unit_number,unit_name&${unitParams.join('&')}&limit=500`)
    unitIds = (units || []).map((unit) => unit.id)
    if (!unitIds.length) return { questions: [], unitsById: new Map() }
  }
  const select = 'id,unit_id,question,question_type,options,answer,explanation,svg_markup,image_url,image_alt,set_no,generation_run_id'
  let query = `questions?select=${select}&order=id.desc&limit=${limit}`
  if (unitIds) query += `&unit_id=in.(${unitIds.join(',')})`
  if (args.unit) query += `&unit_id=eq.${Number(args.unit)}`
  const questions = await rest(query)
  const ids = [...new Set((questions || []).map((row) => row.unit_id).filter(Boolean))]
  const units = ids.length
    ? await rest(`textbook_units?select=id,grade,semester,subject,unit_number,unit_name&id=in.(${ids.join(',')})&limit=500`)
    : []
  return { questions: questions || [], unitsById: new Map((units || []).map((unit) => [unit.id, unit])) }
}

async function loadFromFile(file) {
  const parsed = JSON.parse(await readFile(file, 'utf8'))
  const questions = Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : null
  if (!questions) throw new Error('JSON은 문제 배열이거나 { "questions": [...] } 형식이어야 합니다.')
  return { questions, unitsById: new Map() }
}

const unitLabel = (unitsById, row) => {
  const unit = unitsById.get(row.unit_id)
  if (!unit) return `단원 ${row.unit_id ?? '-'}`
  return `${unit.grade}학년 ${unit.semester}학기 ${unit.subject} ${unit.unit_number ?? ''}.${unit.unit_name}`
}

async function main() {
  const source = args.file ? await loadFromFile(args.file) : await loadFromDb()
  const questions = typeFilter
    ? source.questions.filter((row) => typeFilter.includes(row.question_type))
    : source.questions

  if (!questions.length) {
    console.log('검사할 문제가 없습니다.')
    return 0
  }

  const results = []
  const codeCounts = new Map()
  let passed = 0
  let fixed = 0

  for (const row of questions) {
    const gated = gateQuestion(row)
    const label = unitLabel(source.unitsById, row)
    const head = `[${row.id ?? '-'}] ${label} | ${row.question_type}`
    if (gated.ok) {
      passed += 1
      if (gated.fixes.length) fixed += 1
      if (showAll) console.log(`ok   ${head}${gated.fixes.length ? `  (자동 보정: ${gated.fixes.join(', ')})` : ''}`)
      results.push({ id: row.id ?? null, unit_id: row.unit_id ?? null, question_type: row.question_type, ok: true, fixes: gated.fixes })
      continue
    }
    for (const code of gated.codes) codeCounts.set(code, (codeCounts.get(code) || 0) + 1)
    console.log(`FAIL ${head}`)
    console.log(`     ${String(row.question ?? '').replace(/\s+/g, ' ').slice(0, 90)}`)
    console.log(`     → ${gated.codes.join(' / ')}: ${gated.reasons.join(' · ')}`)
    results.push({
      id: row.id ?? null, unit_id: row.unit_id ?? null, question_type: row.question_type,
      ok: false, codes: gated.codes, reasons: gated.reasons,
    })
  }

  const failed = questions.length - passed
  console.log(`\n── 코드 게이트 결과: ${questions.length}건 중 통과 ${passed} / 결함 ${failed} (자동 보정 ${fixed}) · ${GATE_VERSION}`)
  if (codeCounts.size) {
    console.log('결함 코드별: ' + [...codeCounts.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => `${code} ${count}`).join(', '))
  }

  let ai = null
  if (wantAi) {
    if (!process.env.OPENAI_API_KEY) {
      console.log('\n[AI 교차 검수] OPENAI_API_KEY가 없어 건너뜁니다.')
    } else {
      console.log('\n── AI 2차 교차 검수(내용 검수) 실행 중…')
      try {
        ai = await crossCheckQuestions(
          questions.map((row) => ({ ...row, grade: source.unitsById.get(row.unit_id)?.grade ?? null })),
          { onProgress: ({ offset, total }) => process.stdout.write(`  · ${offset + 1}~${Math.min(offset + 8, total)} / ${total}\n`) },
        )
        if (ai.errors.length) console.log(`  · 호출 실패 ${ai.errors.length}건: ${ai.errors[0]}`)
        console.log(`  · 검수 ${ai.checked}건 / 지적 ${ai.flagged.length}건 (${ai.model})`)
        for (const item of ai.flagged) {
          console.log(`  ${item.severity === 'high' ? '위험' : '주의'} [${item.question_id ?? '-'}] ${item.kinds.join('/')}: ${item.question}`)
          console.log(`       ${item.note}`)
        }
      } catch (error) {
        console.log(`  · AI 교차 검수를 실행하지 못했습니다: ${error.message}`)
      }
    }
  }

  if (args.json) {
    const outPath = path.resolve(args.json)
    await mkdir(path.dirname(outPath), { recursive: true })
    await writeFile(outPath, JSON.stringify({
      gate_version: GATE_VERSION,
      checked_at: new Date().toISOString(),
      source: args.file ? { file: args.file } : { db: true, filter: { ...args, flags: [...args.flags] } },
      total: questions.length, passed, failed, fixed, code_counts: Object.fromEntries(codeCounts), results,
      ai,
    }, null, 2), 'utf8')
    console.log(`\n결과 JSON: ${outPath}`)
  }

  return failed ? 1 : 0
}

main()
  .then((code) => { process.exitCode = code })
  .catch((error) => {
    console.error(`검수 실행 실패: ${error.message || error}`)
    process.exitCode = 2
  })
