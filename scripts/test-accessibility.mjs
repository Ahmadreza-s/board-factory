/* global axe -- Injected into the browser page by axe-core. */
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const require = createRequire(import.meta.url),
  server = spawn(process.execPath, ['scripts/serve.mjs'], {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
let browser;
try {
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Build the app before running accessibility checks.');
    }),
  ]);
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_BIN
      ? { executablePath: process.env.CHROME_BIN }
      : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({
    viewport: { width: 1360, height: 900 },
    reducedMotion: 'reduce',
  });
  const findings = [];
  for (const path of [
    '/',
    '/circuit-lab/',
    '/simulation/',
    '/fabrication/',
    '/mechanics/',
    '/build-guide/',
    '/design-intelligence/',
  ]) {
    console.log('Checking ' + path);
    await page.goto(origin + path, { waitUntil: 'networkidle' });
    await page.locator('#content h1').first().waitFor();
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const result = await page.evaluate(async () => {
      const r = await axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return r.violations.map((v) => ({
        rule: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
      }));
    });
    for (const v of result) findings.push({ path, ...v });
  }
  console.log(JSON.stringify(findings, null, 2));
  if (findings.some((v) => v.impact === 'serious' || v.impact === 'critical')) process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
