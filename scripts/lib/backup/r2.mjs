// Cloudflare R2(S3 호환) 업로드. R2_* 환경변수가 모두 있을 때만 쓰인다.
//   R2_ENDPOINT          https://<ACCOUNT_ID>.r2.cloudflarestorage.com
//   R2_BUCKET            버킷 이름
//   R2_ACCESS_KEY_ID     R2 API 토큰의 Access Key ID
//   R2_SECRET_ACCESS_KEY R2 API 토큰의 Secret Access Key
//   R2_REGION            (선택) 기본값 auto
//
// R2 를 쓰기 시작하면 사용료가 발생할 수 있으므로, 이 값들은 사용자가 직접 넣을 때만 동작한다.
// 무료 한도(Storage 10GB, Class A 100만 회/월) 안에서는 과금이 없다.

import { signRequest, sha256Hex } from "./sigv4.mjs";

export function r2Configured(env = {}) {
  return Boolean(
    env.R2_ENDPOINT && env.R2_BUCKET && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY,
  );
}

export async function uploadToR2({ env, key, body, contentType = "application/octet-stream" }) {
  if (!r2Configured(env)) throw new Error("R2 환경변수가 모두 설정되지 않았습니다.");

  const endpoint = env.R2_ENDPOINT.replace(/\/+$/, "");
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const url = `${endpoint}/${env.R2_BUCKET}/${encodedKey}`;
  const payloadHash = sha256Hex(body);

  const { headers } = signRequest({
    method: "PUT",
    url,
    headers: {
      "content-type": contentType,
      "content-length": String(body.length),
    },
    payloadHash,
    region: env.R2_REGION || "auto",
    service: "s3",
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });

  const response = await fetch(url, { method: "PUT", headers, body });
  if (!response.ok) {
    const text = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`R2 업로드 실패(${response.status}) ${text}`);
  }
  return url;
}
