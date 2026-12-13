// 백업 파일 포장: gzip 압축 + AES-256-GCM 암호화.
//
// 파일 형식(S2BK1, 바이너리)
//   [0..4]   매직 "S2BK1"
//   [5..20]  scrypt salt (16바이트)
//   [21..32] GCM iv (12바이트)
//   [33..48] GCM 인증 태그 (16바이트)
//   [49..]   암호문 = gzip(JSON 덤프)
//
// 키는 BACKUP_ENCRYPTION_KEY(암호구절)에서 scrypt 로 만든다. 같은 파일을 풀려면
// 같은 암호구절이 필요하므로, 이 값은 GitHub Secrets 와 사용자 vault 양쪽에 보관한다.

import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";

const MAGIC = Buffer.from("S2BK1");
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;
const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

export const ENCRYPTION_LABEL = "aes-256-gcm + scrypt(N=32768)";

function deriveKey(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.length < 8) {
    throw new Error("BACKUP_ENCRYPTION_KEY(암호구절)가 없거나 8자보다 짧습니다.");
  }
  return scryptSync(passphrase, salt, KEY_LEN, SCRYPT_PARAMS);
}

export function encryptBuffer(plain, passphrase) {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = deriveKey(passphrase, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.concat([MAGIC, salt, iv]));
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptBuffer(packed, passphrase) {
  if (packed.length < MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN) {
    throw new Error("백업 파일이 너무 짧습니다.");
  }
  if (!packed.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("S2BK1 형식의 백업 파일이 아닙니다.");
  }
  const saltStart = MAGIC.length;
  const ivStart = saltStart + SALT_LEN;
  const tagStart = ivStart + IV_LEN;
  const dataStart = tagStart + TAG_LEN;

  const salt = packed.subarray(saltStart, ivStart);
  const iv = packed.subarray(ivStart, tagStart);
  const tag = packed.subarray(tagStart, dataStart);
  const ciphertext = packed.subarray(dataStart);

  const key = deriveKey(passphrase, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.concat([MAGIC, salt, iv]));
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("복호화에 실패했습니다. BACKUP_ENCRYPTION_KEY가 백업할 때와 같은지 확인하세요.");
  }
}

export function gzipJson(value) {
  return gzipSync(Buffer.from(JSON.stringify(value)), { level: 9 });
}

export function gunzipToJson(buffer) {
  return JSON.parse(gunzipSync(buffer).toString("utf8"));
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function humanBytes(bytes) {
  if (!Number.isFinite(bytes)) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
