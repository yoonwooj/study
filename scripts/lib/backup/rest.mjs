// Supabase REST(PostgREST)에서 테이블을 나눠 받아 오는 최소 클라이언트.
// 의존성 없이 Node 20+ 의 내장 fetch 만 쓴다.

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export class HttpError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createRestClient({ url, serviceKey, timeoutMs = 30_000, userAgent = "step20-backup/1" }) {
  if (!url) throw new Error("SUPABASE_URL이 없습니다.");
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY가 없습니다.");

  const base = url.replace(/\/+$/, "");

  async function request(path, { method = "GET", headers = {}, body, retries = 3 } = {}) {
    const target = path.startsWith("http") ? path : `${base}${path}`;
    let lastError;

    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        const response = await fetch(target, {
          method,
          headers: {
            apikey: serviceKey,
            authorization: `Bearer ${serviceKey}`,
            "user-agent": userAgent,
            ...headers,
          },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();

        if (response.ok) return { status: response.status, headers: response.headers, text };

        const error = new HttpError(`Supabase 응답 ${response.status}`, {
          status: response.status,
          // 응답 본문에는 테이블 데이터가 아니라 오류 설명만 담긴다. 길이만 잘라 남긴다.
          body: (text || "").slice(0, 300),
        });
        if (!RETRYABLE_STATUS.has(response.status) || attempt === retries) throw error;
        lastError = error;
      } catch (error) {
        lastError = error;
        if (error instanceof HttpError && !RETRYABLE_STATUS.has(error.status)) throw error;
        if (attempt === retries) throw error;
      }
      await sleep(500 * 2 ** (attempt - 1));
    }

    throw lastError;
  }

  return { base, request };
}

function parseContentRange(value) {
  if (!value) return { total: null };
  const match = /\/(\d+|\*)$/.exec(value.trim());
  if (!match || match[1] === "*") return { total: null };
  return { total: Number(match[1]) };
}

/**
 * 테이블 한 개를 Range 헤더로 나눠 전부 받는다.
 * @returns {Promise<{rows: object[], total: number|null}>}
 */
export async function dumpTable(client, { name, order = "", pageSize = 1_000, maxRows = 500_000 }) {
  const rows = [];
  let offset = 0;
  let total = null;
  let sortKey = order;

  const buildPath = () => {
    const params = new URLSearchParams({ select: "*" });
    if (sortKey) params.set("order", sortKey);
    return `/rest/v1/${encodeURIComponent(name)}?${params.toString()}`;
  };

  while (rows.length < maxRows) {
    const range = `${offset}-${offset + pageSize - 1}`;
    let result;
    try {
      result = await client.request(buildPath(), {
        headers: { Range: range, "Range-Unit": "items", Prefer: "count=exact" },
      });
    } catch (error) {
      // 정렬 키 컬럼이 실제로 없으면(새 테이블 등) 정렬 없이 처음부터 다시 받는다.
      if (sortKey && error instanceof HttpError && error.status === 400) {
        sortKey = "";
        offset = 0;
        total = null;
        rows.length = 0;
        continue;
      }
      throw error;
    }

    if (total === null) total = parseContentRange(result.headers.get("content-range")).total;

    const page = result.text ? JSON.parse(result.text) : [];
    if (!Array.isArray(page)) throw new Error(`${name}: 예상과 다른 응답 형식`);

    rows.push(...page);
    offset += page.length;

    if (page.length === 0) break;
    if (total !== null && offset >= total) break;
    if (page.length < pageSize) break;
  }

  if (total === null) total = rows.length;
  return { rows, total };
}

/** auth.users 는 Admin API 로 페이지를 넘긴다. */
export async function dumpAuthUsers(client, { perPage = 1_000 } = {}) {
  const users = [];
  for (let page = 1; page <= 100; page += 1) {
    const result = await client.request(`/auth/v1/admin/users?page=${page}&per_page=${perPage}`);
    const body = result.text ? JSON.parse(result.text) : {};
    const list = Array.isArray(body) ? body : body.users || [];
    users.push(...list);
    if (list.length < perPage) break;
  }
  return users;
}

/** PostgREST OpenAPI 문서에서 현재 노출된 테이블 이름을 읽는다(새 테이블 자동 발견용). */
export async function discoverTables(client) {
  const result = await client.request("/rest/v1/", { headers: { Accept: "application/openapi+json" } });
  const spec = result.text ? JSON.parse(result.text) : {};
  const definitions = spec.definitions || spec.components?.schemas || {};
  return Object.keys(definitions).sort();
}
