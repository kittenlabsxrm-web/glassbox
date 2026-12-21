// Computes SHA-256 attestation hashes and generates copyable SVG Trust Badges.

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    // Fallback deterministic non-crypto hex for restricted non-secure test contexts.
    let h = 2166136261;
    for (const b of bytes) {
      h ^= b;
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, "0").repeat(8);
  }
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function createAttestationReceipt(inspection, audit, auditorNote = "") {
  const payload = JSON.stringify({
    targetUrl: audit.targetUrl,
    score: audit.score,
    grade: audit.grade,
    stage1Verdict: audit.stage1Summary.verdict,
    stage1Pass: `${audit.stage1Summary.pass}/${audit.stage1Summary.total}`,
    criticalThreats: audit.trustSummary.criticalThreats,
    manifestBytes: inspection?.manifest?.bytes || 0,
    networkBytes: inspection?.networks?.[0]?.fetch?.bytes || 0,
    auditorNote: String(auditorNote || "").slice(0, 240),
  });
  const sha256 = await sha256Hex(payload);
  return {
    attestationId: `gb-${sha256.slice(0, 10)}`,
    targetUrl: audit.targetUrl,
    score: audit.score,
    grade: audit.grade,
    stage1Pass: `${audit.stage1Summary.pass}/${audit.stage1Summary.total}`,
    verdict: audit.stage1Summary.verdict,
    criticalThreats: audit.trustSummary.criticalThreats,
    auditorNote: String(auditorNote || "").trim() || "Verified via Glassbox Studio",
    sha256,
    createdAt: new Date().toISOString(),
  };
}

export function buildTrustBadgeSvg(receipt) {
  const color = receipt.score >= 90 ? "#10b981" : receipt.score >= 70 ? "#f59e0b" : "#f43f5e";
  const label = `Glassbox ${receipt.score}/100 (${receipt.grade}) | S1 ${receipt.stage1Pass} | #${receipt.sha256.slice(0, 8)}`;
  const width = Math.max(290, label.length * 7.1 + 36);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="28" role="img" aria-label="${label}">`,
    `  <rect width="${Math.round(width)}" height="28" rx="6" fill="#0f172a"/>`,
    `  <rect x="0" y="0" width="84" height="28" rx="6" fill="#0284c7"/>`,
    `  <rect x="78" y="0" width="6" height="28" fill="#0284c7"/>`,
    `  <circle cx="14" cy="14" r="5" fill="${color}"/>`,
    `  <text x="25" y="18" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="11.5" font-weight="700">Glassbox</text>`,
    `  <text x="94" y="18" fill="#e2e8f0" font-family="ui-monospace,monospace" font-size="11" font-weight="600">${receipt.score}/100 (${receipt.grade}) · S1 ${receipt.stage1Pass} · ${receipt.sha256.slice(0, 8)}</text>`,
    `</svg>`,
  ].join("\n");
}
