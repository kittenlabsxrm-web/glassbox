// Zero-key Guided Audit Walkthrough using real browser fetches and real audit engines.

export async function runGuidedDemo(appPage, envConfig, onStep) {
  const harborUrl = `${envConfig.harborOrigin}/`;
  const vulnUrl = `${envConfig.vulnOrigin}/`;

  onStep?.(1, "Inspecting HarborHub (clean federated partner)...");
  const harbor = await appPage.inspectSite(harborUrl);
  await new Promise((r) => setTimeout(r, 700));

  onStep?.(2, "Inspecting VulnLab (red-team target) and running Section 5 Trust Shield...");
  const vuln = await appPage.inspectSite(vulnUrl);
  await new Promise((r) => setTimeout(r, 700));

  onStep?.(3, "Comparing HarborHub vs VulnLab side-by-side...");
  appPage.compareSites(harborUrl, vulnUrl);
  appPage.switchTab?.("compare");
  await new Promise((r) => setTimeout(r, 600));

  onStep?.(4, "Walkthrough complete: Trust Score gap, remediation patches, and badge ready.");
  return { harbor, vuln };
}
