#!/usr/bin/env node
// 암호화된 백업 파일을 풀어 JSON 으로 저장한다.
//
//   BACKUP_ENCRYPTION_KEY='...' node scripts/decrypt-backup.mjs backups/2026-12-13/supabase-backup-2026-12-13.json.gz.enc
//   → 같은 폴더에 supabase-backup-2026-12-13.json 생성
//
// 복원은 이 JSON 을 열어 테이블별 rows 를 확인한 뒤 Supabase SQL Editor 또는
// REST(service_role)로 넣는다. 자세한 절차는 docs/production-setup-guide.md 참고.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { gunzipSync } from "node:zlib";

import { decryptBuffer } from "./lib/backup/archive.mjs";

function parseArgs(argv) {
  const options = { input: "", out: "" };
  for (const arg of argv) {
    if (arg.startsWith("--out=")) options.out = arg.slice(6);
    else if (!arg.startsWith("-")) options.input = arg;
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.input) {
    console.error("사용법: BACKUP_ENCRYPTION_KEY='...' node scripts/decrypt-backup.mjs <백업파일.json.gz.enc> [--out=파일]");
    process.exit(2);
  }

  const passphrase = process.env.BACKUP_ENCRYPTION_KEY || "";
  if (!passphrase) {
    console.error("BACKUP_ENCRYPTION_KEY 환경변수가 필요합니다.");
    process.exit(2);
  }

  const packed = await readFile(options.input);
  const gzip = decryptBuffer(packed, passphrase);
  const json = gunzipSync(gzip);

  const outPath = options.out || options.input.replace(/\.enc$/, "");
  await writeFile(outPath, json);

  const data = JSON.parse(json.toString("utf8"));
  const tables = (data.groups || []).flatMap((group) => group.tables || []);
  const totalRows = tables.reduce((sum, table) => sum + (table.row_count || 0), 0);

  console.log(`복호화 완료: ${outPath}`);
  console.log(`  백업 날짜: ${data.backup_date} (${data.generated_at_kst})`);
  console.log(`  대상: ${data.source?.supabase_host}`);
  console.log(`  테이블 ${tables.length}개 / ${totalRows}행, Auth 계정 ${data.auth_users?.row_count ?? 0}명`);
  if ((data.failures || []).length > 0) {
    console.log(`  ⚠️ 백업 당시 실패 ${data.failures.length}건: ${data.failures.map((failure) => failure.table).join(", ")}`);
  }
}

main().catch((error) => {
  console.error(`복호화 실패: ${error.message}`);
  process.exit(1);
});
