// Computes Cloudflare Workers Direct Upload asset manifest for a static site folder.
// Usage: node scripts/cf-asset-manifest.mjs <site-dir> [out-json-path]

import { createHash } from "node:crypto";
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

async function walk(dir, baseDir, manifest) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, baseDir, manifest);
      continue;
    }
    if (entry.name.endsWith(".tpl") || entry.name === "_headers") {
      continue;
    }
    const rel = path.relative(baseDir, full).split(path.sep).join("/");
    const data = await readFile(full);
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 32);
    manifest[`/${rel}`] = { hash, size: data.length };
  }
}

async function main() {
  const siteDirArg = process.argv[2];
  const outPath = process.argv[3] || null;
  if (!siteDirArg) {
    throw new Error("Usage: node scripts/cf-asset-manifest.mjs <site-dir> [out-json-path]");
  }
  const siteDir = path.resolve(siteDirArg);
  const manifest = {};
  await walk(siteDir, siteDir, manifest);
  const fileCount = Object.keys(manifest).length;
  const totalBytes = Object.values(manifest).reduce((sum, item) => sum + item.size, 0);
  const payload = { manifest, fileCount, totalBytes };
  const json = JSON.stringify(payload);
  if (outPath) {
    await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
    await writeFile(path.resolve(outPath), json, "utf8");
    console.log(JSON.stringify({ ok: true, outPath, fileCount, totalBytes }));
  } else {
    process.stdout.write(json);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
