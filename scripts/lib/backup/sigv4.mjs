// AWS Signature Version 4 서명 (S3 호환 API용). Cloudflare R2 를 붙일 때 쓴다.
// 외부 패키지 없이 node:crypto 만 사용한다.

import { createHash, createHmac } from "node:crypto";

const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function canonicalUri(pathname) {
  // '/' 는 경로 구분자로 남기고 세그먼트만 인코딩한다(S3 규칙).
  const encoded = pathname.split("/").map(encodeRfc3986).join("/");
  return encoded || "/";
}

export function amzDate(now = new Date()) {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

/**
 * @param {object} options
 * @param {string} options.method  HTTP 메서드
 * @param {string} options.url     전체 URL
 * @param {Record<string,string>} [options.headers] 서명에 포함할 헤더(host, x-amz-* 는 자동 추가)
 * @param {string} [options.payloadHash] 본문 sha256(hex). 주면 x-amz-content-sha256 로 함께 서명
 */
export function signRequest({
  method,
  url,
  headers = {},
  payloadHash,
  region = "auto",
  service = "s3",
  accessKeyId,
  secretAccessKey,
  now = new Date(),
}) {
  if (!accessKeyId || !secretAccessKey) throw new Error("R2 접근 키가 없습니다.");

  const target = new URL(url);
  const timestamp = amzDate(now);
  const dateStamp = timestamp.slice(0, 8);

  const merged = {};
  for (const [key, value] of Object.entries(headers)) merged[key.toLowerCase()] = String(value).trim();
  merged.host = target.host;
  merged["x-amz-date"] = timestamp;
  if (payloadHash) merged["x-amz-content-sha256"] = payloadHash;

  const signedHeaderNames = Object.keys(merged).sort();
  const canonicalHeaders = signedHeaderNames.map((name) => `${name}:${merged[name]}\n`).join("");
  const signedHeaders = signedHeaderNames.join(";");

  const canonicalQuery = [...target.searchParams.entries()]
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");

  const bodyHash = payloadHash || sha256Hex("");
  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri(target.pathname),
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    bodyHash,
  ].join("\n");

  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", timestamp, scope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  return {
    headers: {
      ...merged,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    canonicalRequest,
    stringToSign,
    signature,
  };
}

export { sha256Hex };
