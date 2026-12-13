// 백업 파일을 두는 곳(스토리지) 어댑터.
// 지금은 ① GitHub Actions Artifacts(로컬 폴더에 쓰고 워크플로가 업로드)만 쓰고,
// R2 환경변수를 넣으면 ② Cloudflare R2 에도 같은 파일을 올린다.
// 나중에 Google Drive 등 다른 곳을 붙이려면 save()만 있는 어댑터를 하나 더 만들면 된다.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { r2Configured, uploadToR2 } from "../r2.mjs";

export function localDirStorage(dir) {
  return {
    name: "local",
    label: `로컬 폴더 (${dir})`,
    async save({ fileName, body }) {
      await mkdir(dir, { recursive: true });
      const fullPath = path.join(dir, fileName);
      await writeFile(fullPath, body);
      return fullPath;
    },
  };
}

export function r2Storage(env, prefix) {
  if (!r2Configured(env)) return null;
  return {
    name: "r2",
    label: `Cloudflare R2 (${env.R2_BUCKET}/${prefix})`,
    async save({ fileName, body, contentType }) {
      const key = `${prefix}/${fileName}`;
      await uploadToR2({ env, key, body, contentType });
      return `${env.R2_BUCKET}/${key}`;
    },
  };
}

/** 로컬은 항상, R2 는 설정이 있을 때만. */
export function createStorages({ env, outDir, prefix }) {
  const storages = [localDirStorage(outDir)];
  const r2 = r2Storage(env, prefix);
  if (r2) storages.push(r2);
  return storages;
}
