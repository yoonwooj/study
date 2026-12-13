#!/usr/bin/env node
// Step20 Supabase 자동 백업 스크립트.
//
//   node scripts/backup-db.mjs                 # 전체 백업 → backups/<날짜(KST)>/
//   node scripts/backup-db.mjs --only=users,notices
//   node scripts/backup-db.mjs --dry-run       # 파일을 쓰지 않고 결과만 확인
//
// 필요한 환경변수
//   SUPABASE_URL                 (없으면 기본 프로젝트 URL)
//   SUPABASE_SERVICE_ROLE_KEY    필수. service_role/secret 키
//   BACKUP_ENCRYPTION_KEY        암호화 암호구절(8자 이상). --no-encrypt 일 때만 생략 가능
//   R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   (선택) R2에도 보관
//
// 출력
//   backups/<날짜>/supabase-backup-<날짜>.json.gz.enc   암호화된 덤프
//   backups/<날짜>/manifest.json                        행 수·해시 등 요약(개인정보 없음)
//   backups/<날짜>/summary.md                           Job Summary 용 표

import path from "node:path";
import process from "node:process";
import { writeFile } from "node:fs/promises";

import {
  AUTH_USERS,
  EXCLUDED_TABLES,
  EXTERNAL_NOTES,
  TABLE_GROUPS,
} from "./lib/backup/tables.mjs";
import { createRestClient, discoverTables, dumpAuthUsers, dumpTable } from "./lib/backup/rest.mjs";
import {
  ENCRYPTION_LABEL,
  decryptBuffer,
  encryptBuffer,
  gzipJson,
  humanBytes,
  sha256,
} from "./lib/backup/archive.mjs";
import { createStorages } from "./lib/backup/storage/index.mjs";

const DEFAULT_SUPABASE_URL = "https://bcrpgtvrvlqfadiqryif.supabase.co";
const SCRIPT_VERSION = "1.0.0";

function parseArgs(argv) {
  const options = {
    outDir: "backups",
    date: "",
    pageSize: 1_000,
    only: [],
    discover: true,
    encrypt: true,
    dryRun: false,
    quiet: false,
  };

  // `--out=경로` 와 `--out 경로` 두 가지 표기를 모두 받는다.
  const readValue = (index, inline) => {
    if (inline !== undefined) return { value: inline, next: index };
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) return { value: "", next: index };
    return { value: next, next: index + 1 };
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--no-discover") options.discover = false;
    else if (arg === "--no-encrypt") options.encrypt = false;
    else if (arg === "--quiet") options.quiet = true;
    else if (arg === "--out" || arg.startsWith("--out=")) {
      const { value, next } = readValue(index, arg.startsWith("--out=") ? arg.slice(6) : undefined);
      if (value) options.outDir = value;
      index = next;
    } else if (arg === "--date" || arg.startsWith("--date=")) {
      const { value, next } = readValue(index, arg.startsWith("--date=") ? arg.slice(7) : undefined);
      options.date = value;
      index = next;
    } else if (arg === "--page-size" || arg.startsWith("--page-size=")) {
      const { value, next } = readValue(index, arg.startsWith("--page-size=") ? arg.slice(12) : undefined);
      options.pageSize = Math.max(1, Number(value) || 1_000);
      index = next;
    } else if (arg === "--only" || arg.startsWith("--only=")) {
      const { value, next } = readValue(index, arg.startsWith("--only=") ? arg.slice(7) : undefined);
      options.only = value
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      index = next;
    } else if (arg === "--help" || arg === "-h") {
      console.log("사용법: node scripts/backup-db.mjs [--out=backups] [--date=YYYY-MM-DD] [--only=a,b] [--no-discover] [--no-encrypt] [--dry-run]");
      process.exit(0);
    }
  }
  return options;
}

function kstParts(date = new Date()) {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return { day, time };
}

let VERBOSE = true;
const log = (message) => {
  if (VERBOSE) console.log(`[backup] ${message}`);
};

async function main() {
  const options = parseArgs(process.argv.slice(2));
  VERBOSE = !options.quiet;
  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const passphrase = process.env.BACKUP_ENCRYPTION_KEY || "";

  if (!serviceKey) {
    console.error(
      "[backup] SUPABASE_SERVICE_ROLE_KEY 가 없습니다. GitHub 저장소 Secrets 또는 셸 환경변수에 값을 넣어 주세요.",
    );
    process.exit(2);
  }
  if (options.encrypt && !passphrase) {
    console.error(
      "[backup] BACKUP_ENCRYPTION_KEY 가 없습니다. 백업 파일에는 회원·자녀 개인정보가 들어 있어 암호화가 필요합니다.\n" +
        "         정말 평문으로 받으려면 --no-encrypt 를 붙이세요(테스트 전용).",
    );
    process.exit(2);
  }

  const startedAt = new Date();
  const stamp = kstParts(startedAt);
  const backupDate = options.date || stamp.day;
  const outDir = path.resolve(options.outDir, backupDate);
  const host = new URL(supabaseUrl).host;
  const projectRef = host.split(".")[0];

  const client = createRestClient({ url: supabaseUrl, serviceKey });

  // 1) 백업할 테이블 목록 만들기 -------------------------------------------------
  const groups = TABLE_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    tables: group.tables.map((table) => ({ ...table })),
  }));

  const excludedNames = new Set(EXCLUDED_TABLES.map((table) => table.name));

  if (options.discover) {
    try {
      const discovered = await discoverTables(client);
      const known = new Set(groups.flatMap((group) => group.tables.map((table) => table.name)));
      const extra = discovered
        .filter((name) => !known.has(name) && !excludedNames.has(name))
        .map((name) => ({ name, label: "자동 발견", order: "" }));
      if (extra.length > 0) {
        groups.push({ key: "discovered", label: "기타(자동 발견)", tables: extra });
        log(`새 테이블 ${extra.length}개를 자동으로 찾았습니다: ${extra.map((table) => table.name).join(", ")}`);
      }
    } catch (error) {
      log(`테이블 자동 발견을 건너뜁니다: ${error.message}`);
    }
  }

  if (options.only.length > 0) {
    const wanted = new Set(options.only);
    for (const group of groups) group.tables = group.tables.filter((table) => wanted.has(table.name));
  }
  const selectedTables = groups.flatMap((group) => group.tables);
  if (selectedTables.length === 0) {
    console.error("[backup] 백업할 테이블이 없습니다. --only 값을 확인하세요.");
    process.exit(2);
  }

  // 2) 덤프 ----------------------------------------------------------------------
  const failures = [];
  const payloadGroups = [];
  let totalRows = 0;

  for (const group of groups) {
    if (group.tables.length === 0) continue;
    const payloadTables = [];

    for (const table of group.tables) {
      const tableStart = Date.now();
      try {
        const { rows, total } = await dumpTable(client, {
          name: table.name,
          order: table.order,
          pageSize: options.pageSize,
        });
        payloadTables.push({ name: table.name, label: table.label, order: table.order, row_count: total, rows });
        totalRows += rows.length;
        log(`${group.label} / ${table.name}: ${total}행 (${Date.now() - tableStart}ms)`);
        if (total !== rows.length) {
          failures.push({
            table: table.name,
            reason: `행 수 불일치(보고 ${total}, 수신 ${rows.length})`,
          });
        }
      } catch (error) {
        const reason = error.body ? `${error.message} — ${error.body}` : error.message;
        failures.push({ table: table.name, reason });
        log(`${group.label} / ${table.name}: 실패 — ${reason}`);
      }
    }

    payloadGroups.push({ key: group.key, label: group.label, tables: payloadTables });
  }

  // 3) Supabase Auth 계정 ---------------------------------------------------------
  let authUsers = { rows: [], row_count: 0, status: "skipped" };
  if (options.only.length === 0 || options.only.includes("auth_users")) {
    try {
      const users = await dumpAuthUsers(client);
      authUsers = { rows: users, row_count: users.length, status: "ok" };
      log(`${AUTH_USERS.label}: ${users.length}명`);
      if (users.length === 0) {
        failures.push({ table: "auth_users", reason: "Auth 계정이 0명으로 조회되었습니다(키 권한 또는 프로젝트 상태 확인 필요)" });
      }
    } catch (error) {
      const reason = error.body ? `${error.message} — ${error.body}` : error.message;
      authUsers = { rows: [], row_count: 0, status: "failed", error: reason };
      failures.push({ table: "auth_users", reason });
      log(`${AUTH_USERS.label}: 실패 — ${reason}`);
    }
  }

  const payload = {
    format: "step20-supabase-backup",
    format_version: 1,
    script_version: SCRIPT_VERSION,
    generated_at: startedAt.toISOString(),
    generated_at_kst: `${stamp.day} ${stamp.time} KST`,
    backup_date: backupDate,
    source: { supabase_host: host, project_ref: projectRef },
    groups: payloadGroups,
    auth_users: authUsers,
    excluded_tables: EXCLUDED_TABLES,
    notes: EXTERNAL_NOTES,
    failures,
  };

  // 4) 압축 → 암호화 -------------------------------------------------------------
  const jsonBuffer = Buffer.from(JSON.stringify(payload));
  const gzipBuffer = gzipJson(payload);
  const extension = options.encrypt ? ".json.gz.enc" : ".json.gz";
  const fileName = `supabase-backup-${backupDate}${extension}`;
  const archiveBuffer = options.encrypt ? encryptBuffer(gzipBuffer, passphrase) : gzipBuffer;

  let verified = true;
  if (options.encrypt) {
    // 같은 키로 다시 풀어 원본과 같은지 확인한다(암호구절 오타·인코딩 사고를 여기서 잡는다).
    try {
      verified = decryptBuffer(archiveBuffer, passphrase).equals(gzipBuffer);
    } catch {
      verified = false;
    }
    if (!verified) failures.push({ table: "(archive)", reason: "암호화 검증 실패: 같은 키로 복호화한 결과가 원본과 다릅니다" });
  }

  const manifest = {
    format: "step20-supabase-backup-manifest",
    format_version: 1,
    generated_at: payload.generated_at,
    generated_at_kst: payload.generated_at_kst,
    backup_date: backupDate,
    source: payload.source,
    file: fileName,
    encrypted: options.encrypt,
    encryption: options.encrypt ? ENCRYPTION_LABEL : "none(평문)",
    archive_bytes: archiveBuffer.length,
    compressed_bytes: gzipBuffer.length,
    json_bytes: jsonBuffer.length,
    sha256: sha256(archiveBuffer),
    table_count: selectedTables.length,
    total_rows: totalRows,
    auth_user_count: authUsers.row_count,
    tables: payloadGroups.flatMap((group) =>
      group.tables.map((table) => ({
        group: group.key,
        name: table.name,
        row_count: table.row_count,
      })),
    ),
    excluded_tables: EXCLUDED_TABLES,
    failures,
  };

  const summary = renderSummary({ manifest, groups: payloadGroups, authUsers, failures, verified, options });

  if (!options.quiet) console.log(summary);

  // 5) 저장 ----------------------------------------------------------------------
  if (options.dryRun) {
    log("--dry-run 이므로 파일을 쓰지 않았습니다.");
  } else {
    const storages = createStorages({ env: process.env, outDir, prefix: `supabase-backup/${backupDate}` });
    for (const storage of storages) {
      const savedPath = await storage.save({ fileName, body: archiveBuffer, contentType: "application/octet-stream" });
      await storage.save({
        fileName: "manifest.json",
        body: Buffer.from(JSON.stringify(manifest, null, 2)),
        contentType: "application/json",
      });
      log(`${storage.label} → ${savedPath}`);
    }
    await writeFile(path.join(outDir, "summary.md"), `${summary}\n`, "utf8");
  }

  // Job Summary 는 워크플로가 summary.md 를 읽어 남긴다(.github/workflows/daily-backup.yml).

  if (failures.length > 0) {
    console.error(`[backup] 실패 ${failures.length}건. 위 요약을 확인하세요.`);
    process.exit(1);
  }
  log(`완료: ${fileName} (${humanBytes(archiveBuffer.length)}, ${totalRows}행)`);
}

function renderSummary({ manifest, groups, authUsers, failures, verified, options }) {
  const rows = groups.flatMap((group) =>
    group.tables.map((table) => `| ${group.label} | \`${table.name}\` | ${table.label} | ${table.row_count} | ✅ |`),
  );
  if (authUsers && (authUsers.row_count > 0 || authUsers.status === "ok")) {
    rows.push(`| ${AUTH_USERS.label} | \`auth.users\` | 이메일·가입일 등 계정 원본 | ${authUsers.row_count} | ✅ |`);
  } else if (authUsers && authUsers.status === "failed") {
    rows.push(`| ${AUTH_USERS.label} | \`auth.users\` | 이메일·가입일 등 계정 원본 | - | ❌ |`);
  }

  const failedRows = failures.length
    ? failures.map((failure) => `- \`${failure.table}\` — ${failure.reason}`).join("\n")
    : "- 없음";

  const excluded = EXCLUDED_TABLES.map((table) => `- \`${table.name}\` — ${table.reason}`).join("\n");
  const notes = EXTERNAL_NOTES.map((note) => `- ${note}`).join("\n");

  return [
    `## 🗄️ Supabase 자동 백업 — ${manifest.backup_date} (KST)`,
    "",
    "| 항목 | 값 |",
    "| --- | --- |",
    `| 실행 시각 | ${manifest.generated_at_kst} |`,
    `| 대상 | \`${manifest.source.supabase_host}\` |`,
    `| 백업 파일 | \`${manifest.file}\` |`,
    `| 파일 크기 | ${humanBytes(manifest.archive_bytes)} (압축 ${humanBytes(manifest.compressed_bytes)}, 원본 JSON ${humanBytes(manifest.json_bytes)}) |`,
    `| 암호화 | ${manifest.encryption}${verified ? "" : " ⚠️ 검증 실패"} |`,
    `| 테이블 | ${manifest.table_count}개 / 총 ${manifest.total_rows}행 |`,
    `| Auth 계정 | ${manifest.auth_user_count}명 |`,
    `| SHA-256 | \`${manifest.sha256.slice(0, 16)}…\` |`,
    "",
    "### 테이블별 행 수",
    "",
    "| 그룹 | 테이블 | 설명 | 행 | 상태 |",
    "| --- | --- | --- | ---: | :---: |",
    ...rows,
    "",
    "### 실패",
    "",
    failedRows,
    "",
    "### 백업에서 제외한 것",
    "",
    excluded,
    "",
    notes,
    "",
    options.encrypt
      ? `복호화: \`BACKUP_ENCRYPTION_KEY=… node scripts/decrypt-backup.mjs ${manifest.file}\``
      : "⚠️ 평문 백업입니다. 개인정보가 그대로 들어 있으니 외부에 공유하지 마세요.",
    "",
  ].join("\n");
}

main().catch((error) => {
  console.error(`[backup] 예상치 못한 오류: ${error.stack || error.message}`);
  process.exit(1);
});
