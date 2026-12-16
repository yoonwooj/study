// ── AI 기반 2차 교차 검수 ─────────────────────────────────────────────
// 코드 게이트(worker/question-gate.js)는 "형식"을 봅니다. 이 모듈은 그 뒤에 한 번 더
// 다른 모델에게 물어 "내용"을 봅니다 — 답이 하나로 확정되는지, 사실 오류는 없는지,
// 학년 수준을 넘는지, 시각자료와 발문이 어긋나는지.
//
// ⚠ OpenAI 호출이라 크레딧이 듭니다. 그래서 저장 경로(워커·cron·대량 생성)에서는 자동으로 돌지 않고,
//    scripts/validate-questions.mjs --ai 처럼 사람이 시킬 때만 실행합니다.
//
// 사용 예)
//   import { crossCheckQuestions } from "./lib/question-ai-check.mjs";
//   const report = await crossCheckQuestions(questions, { apiKey: process.env.OPENAI_API_KEY });

export const AI_CHECK_DEFAULT_MODEL = "gpt-4o-mini";
export const AI_CHECK_BATCH_SIZE = 8;

export const AI_ISSUE_KINDS = [
  "AMBIGUOUS_ANSWER", // 정답이 하나로 확정되지 않음
  "MULTIPLE_ANSWERS", // 보기 중 정답이 2개 이상
  "ANSWER_NOT_IN_OPTIONS", // 객관식 정답이 보기에 없음
  "FACTUAL_ERROR", // 교과 내용 오류
  "GRADE_LEVEL", // 학년 수준을 넘거나 너무 쉬움
  "VISUAL_MISMATCH", // 시각자료와 발문 불일치
  "BLANK_MISMATCH", // 빈칸/정답 어긋남
  "OTHER",
];

const REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    reviews: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          index: { type: "integer" },
          verdict: { type: "string", enum: ["ok", "issue"] },
          severity: { type: "string", enum: ["low", "high"] },
          kinds: { type: "array", items: { type: "string", enum: AI_ISSUE_KINDS } },
          note: { type: "string" },
        },
        required: ["index", "verdict", "severity", "kinds", "note"],
      },
    },
  },
  required: ["reviews"],
};

const SYSTEM_PROMPT = `너는 대한민국 초등학교 평가 문항을 최종 검수하는 교사다.
주어진 문항 목록을 하나씩 읽고, 학생이 실제로 풀 때 문제가 되는 결함만 표시한다.
판정 기준
1. 답이 하나로 확정되는가 — 같은 뜻으로도 맞다고 볼 수 있는 보기/답이 있으면 AMBIGUOUS_ANSWER, 객관식 정답이 2개 이상이면 MULTIPLE_ANSWERS.
2. 교과 사실이 틀렸는가 — 교육과정 밖 지식, 잘못된 개념, 존재하지 않는 사실을 만들었으면 FACTUAL_ERROR.
3. 학년 수준인가 — 해당 학년이 배우지 않은 개념·어휘로 풀 수 없으면 GRADE_LEVEL(너무 쉬워 변별력이 없어도 GRADE_LEVEL).
4. 발문과 시각자료가 맞는가 — 그림·표·그래프 설명과 발문의 수치·이름이 어긋나거나, 그림이 없는데 그림을 가리키면 VISUAL_MISMATCH.
5. 빈칸과 정답이 맞는가 — 빈칸 개수·위치가 정답과 어긋나면 BLANK_MISMATCH.
확신이 서지 않으면 verdict="ok"로 둔다(불확실한 지적은 사람 검수를 방해한다).
note는 한국어 한 문장으로, 무엇이 왜 문제인지 구체적으로 쓴다. 문제가 없으면 note는 빈 문자열.`;

function reviewInput(questions, offset) {
  const items = questions.map((question, index) => {
    const svg = String(question.svg_markup ?? "").trim();
    return {
      index: offset + index,
      학년: question.grade ?? question.grade_hint ?? "미상",
      유형: question.question_type,
      발문: question.question,
      보기: Array.isArray(question.options) ? question.options : [],
      정답: question.answer,
      해설: question.explanation ?? "",
      시각자료: svg
        ? `SVG(앞부분): ${svg.slice(0, 800)}`
        : question.image_url
          ? `사진: ${String(question.image_url).slice(0, 200)}`
          : question.image_alt
            ? `사진 설명: ${question.image_alt}`
            : "없음",
    };
  });
  return `아래 ${items.length}개 문항을 검수해 reviews 배열로만 답한다. index는 준 번호를 그대로 쓴다.\n${JSON.stringify(items, null, 1)}`;
}

/**
 * 문항 배열을 배치로 나눠 AI 교차 검수를 돌립니다.
 * @returns {{checked:number, flagged:object[], invalidNote:string[], errors:string[], model:string}}
 */
export async function crossCheckQuestions(questions, options = {}) {
  const {
    apiKey = process.env.OPENAI_API_KEY,
    model = process.env.AI_CHECK_MODEL || AI_CHECK_DEFAULT_MODEL,
    batchSize = AI_CHECK_BATCH_SIZE,
    onProgress = null,
  } = options;
  if (!apiKey) throw new Error("OPENAI_API_KEY가 없어 AI 교차 검수를 돌릴 수 없습니다.");
  const list = Array.isArray(questions) ? questions : [];
  const flagged = [];
  const errors = [];
  let checked = 0;

  for (let offset = 0; offset < list.length; offset += batchSize) {
    const batch = list.slice(offset, offset + batchSize);
    if (onProgress) onProgress({ offset, total: list.length });
    try {
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model,
          input: [
            { role: "system", content: [{ type: "input_text", text: SYSTEM_PROMPT }] },
            { role: "user", content: [{ type: "input_text", text: reviewInput(batch, offset) }] },
          ],
          max_output_tokens: 4000,
          text: { format: { type: "json_schema", name: "question_review", strict: true, schema: REVIEW_SCHEMA } },
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(`OpenAI API 오류(${response.status}): ${JSON.stringify(payload).slice(0, 300)}`);
      const parsed = JSON.parse(outputText(payload));
      for (const review of parsed.reviews || []) {
        const question = list[review.index];
        if (!question) continue;
        checked += 1;
        if (review.verdict !== "issue") continue;
        flagged.push({
          index: review.index,
          severity: review.severity,
          kinds: review.kinds,
          note: review.note,
          question_id: question.id ?? null,
          question: String(question.question ?? "").slice(0, 80),
          unit_id: question.unit_id ?? null,
          grade: question.grade ?? null,
          question_type: question.question_type,
        });
      }
    } catch (error) {
      errors.push(error.message || String(error));
    }
  }
  return { checked, flagged, errors, model };
}

function outputText(payload) {
  if (typeof payload.output_text === "string") return payload.output_text;
  for (const item of payload.output || []) {
    for (const part of item.content || []) {
      if (part.type === "output_text" && typeof part.text === "string") return part.text;
    }
  }
  throw new Error("OpenAI 응답에서 검수 결과 JSON을 찾지 못했습니다.");
}
