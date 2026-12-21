// Uploads missing Cloudflare Workers static asset buckets directly from disk using
// the short-lived upload JWT from assets-upload-session.
// Env: CF_UPLOAD_JWT (required), CF_ACCOUNT_ID (default: account ID for KittenLabs)
// Usage: node scripts/cf-upload-buckets.mjs <site-dir> <buckets-json-path> [out-jwt-path]

import { createHash } from "node:crypto";
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

async function indexByHash(dir, map = new Map()) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await indexByHash(full, map);
      continue;
    }
    if (entry.name.endsWith(".tpl") || entry.name === "_headers") {
      continue;
    }
    const data = await readFile(full);
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 32);
    const ext = path.extname(full).toLowerCase();
    map.set(hash, {
      filePath: full,
      data,
      mimeType: MIME[ext] || "application/octet-stream",
    });
  }
  return map;
}

async function main() {
  const siteDirArg = process.argv[2];
  const bucketsPath = process.argv[3];
  const outJwtPath = process.argv[4] || null;
  const jwt = process.env.CF_UPLOAD_JWT;
  const accountId = process.env.CF_ACCOUNT_ID || "7bb5691656fcf88495f182f23d06b86d";

  if (!siteDirArg || !bucketsPath || !jwt) {
    throw new Error("Usage: CF_UPLOAD_JWT=... node scripts/cf-upload-buckets.mjs <site-dir> <buckets-json-path> [out-jwt-path]");
  }

  const byHash = await indexByHash(path.resolve(siteDirArg));
  const buckets = JSON.parse(await readFile(path.resolve(bucketsPath), "utf8"));

  let completionJwt = jwt;
  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i];
    const form = new FormData();
    for (const hash of bucket) {
      const entry = byHash.get(hash);
      if (!entry) {
        throw new Error(`Hash ${hash} not found in ${siteDirArg}`);
      }
      form.append(hash, new File([entry.data.toString("base64")], hash, { type: entry.mimeType }));
    }
    const resp = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/assets/upload?base64=true`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}` },
      body: form,
    });
    const json = await resp.json();
    if (!resp.ok || !json.success) {
      throw new Error(`Bucket ${i + 1}/${buckets.length} upload failed (HTTP ${resp.status}): ${JSON.stringify(json.errors || json)}`);
    }
    if (json.result?.jwt) {
      completionJwt = json.result.jwt;
    }
  }

  if (outJwtPath) {
    await mkdir(path.dirname(path.resolve(outJwtPath)), { recursive: true });
    await writeFile(path.resolve(outJwtPath), completionJwt, "utf8");
    console.log(JSON.stringify({ ok: true, bucketsUploaded: buckets.length, outJwtPath }));
  } else {
    console.log(JSON.stringify({ ok: true, bucketsUploaded: buckets.length, completionJwt }));
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
