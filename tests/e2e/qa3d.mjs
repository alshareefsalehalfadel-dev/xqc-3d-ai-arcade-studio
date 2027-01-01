import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8789';
const OUT_DIR = process.env.QA_OUT_DIR || path.resolve('playwright-report');
fs.mkdirSync(OUT_DIR, { recursive: true });

function findBrowser() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('No local Chrome or Edge binary found');
}

async function waitForServer(ms = 20000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server ${BASE_URL} failed to start`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`QA3D FAILED: ${msg}`);
}

/** Capture screenshot bytes of canvas and verify non-blank variance using an offscreen 2D canvas drawImage sample inside browser */
async function checkWebGLNonBlank(page, label) {
  const pngBuf = await page.locator('canvas.webgl-canvas').screenshot({ type: 'png' });
  const base64 = pngBuf.toString('base64');
  const info = await page.evaluate(async (b64) => {
    const canvas = document.querySelector('canvas.webgl-canvas');
    if (!canvas) return { ok: false, reason: 'canvas.webgl-canvas missing' };
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 160 || rect.height < 120) {
      return { ok: false, reason: `collapsed canvas ${rect.width}x${rect.height}` };
    }
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
    const probe = document.createElement('canvas');
    probe.width = 64;
    probe.height = 36;
    const ctx = probe.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no probe 2d ctx' };
    ctx.drawImage(img, 0, 0, 64, 36);
    const data = ctx.getImageData(0, 0, 64, 36).data;
    let sum = 0;
    let sumSq = 0;
    const count = 64 * 36;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += lum;
      sumSq += lum * lum;
    }
    const mean = sum / count;
    const variance = sumSq / count - mean * mean;
    return {
      ok: true,
      w: Math.round(rect.width),
      h: Math.round(rect.height),
      mean: Number(mean.toFixed(2)),
      stdDev: Number(Math.sqrt(Math.max(0, variance)).toFixed(2)),
      glVersion: gl ? gl.getParameter(gl.VERSION) : 'none',
      contextLost: gl ? gl.isContextLost() : true,
    };
  }, base64);
  assert(info.ok, `${label}: ${info.reason}`);
  assert(!info.contextLost, `${label}: WebGL context is lost`);
  assert(info.stdDev > 8, `${label}: WebGL canvas looks blank/solid (mean=${info.mean}, stdDev=${info.stdDev})`);
  return info;
}

async function run() {
  await waitForServer();
  const browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

  const report = {
    desktop: { consoleErrors: [], pageErrors: [], failedRequests: [], scenes: {}, screenshots: [] },
    mobile: { consoleErrors: [], pageErrors: [], failedRequests: [], scenes: {}, screenshots: [] },
    d1Persistence: {},
  };

  try {
    // --- DESKTOP 1440x900 ---
    const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const dPage = await dCtx.newPage();
    dPage.on('console', (m) => {
      if (m.type() === 'error') report.desktop.consoleErrors.push(m.text());
    });
    dPage.on('pageerror', (e) => report.desktop.pageErrors.push(e.message));
    dPage.on('requestfailed', (r) =>
      report.desktop.failedRequests.push(`${r.method()} ${r.url()} (${r.failure()?.errorText})`),
    );

    await dPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await dPage.waitForSelector('canvas.webgl-canvas');
    await dPage.waitForTimeout(1000);
    report.desktop.scenes['hub'] = await checkWebGLNonBlank(dPage, '3D Hub');
    const hubShot = path.join(OUT_DIR, 'qa3d-desktop-hub.png');
    await dPage.screenshot({ path: hubShot, fullPage: true });
    report.desktop.screenshots.push(hubShot);

    const desktopOverflow = await dPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert(!desktopOverflow, 'Desktop Hub horizontal overflow');

    const games = [
      { key: 'western', nav: /Western Rob Run/i, shot: 'qa3d-desktop-western.png' },
      { key: 'pong', nav: /Pong Master/i, shot: 'qa3d-desktop-pong.png' },
      { key: 'hank', nav: /Hank CCTV/i, shot: 'qa3d-desktop-hank.png' },
      { key: 'asmon', nav: /Asmon Canyon TD|Asmon/i, shot: 'qa3d-desktop-asmon.png' },
      { key: 'ridge', nav: /Ridge Rush/i, shot: 'qa3d-desktop-ridge.png' },
    ];

    for (const g of games) {
      await dPage.locator('.shell-rail button', { hasText: g.nav }).first().click();
      await dPage.waitForSelector('canvas.webgl-canvas');
      await dPage.waitForTimeout(700);
      // Click start overlay button if present
      const overlayBtn = dPage.locator('.game-overlay button').first();
      if ((await overlayBtn.count()) > 0 && (await overlayBtn.isVisible())) {
        await overlayBtn.click();
        await dPage.waitForTimeout(500);
      }

      if (g.key === 'hank') {
        await dPage.keyboard.press('4');
        await dPage.waitForTimeout(350);
      } else if (g.key === 'pong') {
        assert((await dPage.getByRole('button', { name: /Motion Cam|Webcam/i }).count()) > 0, 'Pong webcam button missing');
        await dPage.keyboard.down('ArrowRight');
        await dPage.waitForTimeout(220);
        await dPage.keyboard.up('ArrowRight');
      } else if (g.key === 'ridge') {
        await dPage.keyboard.down('KeyW');
        await dPage.waitForTimeout(300);
        await dPage.keyboard.up('KeyW');
      } else {
        await dPage.keyboard.down('KeyD');
        await dPage.waitForTimeout(200);
        await dPage.keyboard.up('KeyD');
      }
      await dPage.waitForTimeout(300);

      report.desktop.scenes[g.key] = await checkWebGLNonBlank(dPage, g.key);
      const shot = path.join(OUT_DIR, g.shot);
      await dPage.screenshot({ path: shot, fullPage: false });
      report.desktop.screenshots.push(shot);
    }

    // Switch back to 3D Hub (6th WebGL context create/dispose cycle)
    await dPage.locator('.shell-rail button', { hasText: /3D Hub Gallery/i }).click();
    await dPage.waitForSelector('canvas.webgl-canvas');
    await dPage.waitForTimeout(700);
    report.desktop.scenes['hub_return'] = await checkWebGLNonBlank(dPage, '3D Hub Return');

    // Swarm Board D1 round-trip
    await dPage.locator('.shell-rail button', { hasText: /Swarm Board/i }).click();
    await dPage.waitForSelector('text=Agent Swarm Orchestrator');
    const swarmTitle = `3D Swarm ${Date.now()}`;
    await dPage.locator('input[type="text"]').first().fill(swarmTitle);
    await dPage.locator('textarea').first().fill('3D canyon racer with InstancedMesh sparks, PBR curbs, and WebGLRenderTarget minimap.');
    await dPage.getByRole('button', { name: /megacook/i }).click();
    await dPage.getByRole('button', { name: /Dispatch/i }).click();
    await dPage.waitForSelector(`text=${swarmTitle}`);
    assert((await dPage.locator('.lane-card').count()) === 4, 'Expected 4 3D swarm lanes');
    const swarmShot = path.join(OUT_DIR, 'qa3d-desktop-swarm.png');
    await dPage.screenshot({ path: swarmShot, fullPage: true });
    report.desktop.screenshots.push(swarmShot);

    // 3D Prompt Translator D1 round-trip
    await dPage.locator('.shell-rail button', { hasText: /3D Translator/i }).click();
    await dPage.waitForSelector('text=Casual-to-Technical 3D Prompt Translator');
    const promptText = `QA3D ${Date.now()}: make lighting look real with shiny metal surfaces, tons of trees fast 3D, live security cam CRT, coyote jump and hitstop`;
    await dPage.locator('textarea').first().fill(promptText);
    await dPage.getByRole('button', { name: /Translate/i }).last().click();
    await dPage.waitForSelector('text=InstancedMesh');
    await dPage.waitForSelector('text=WebGLRenderTarget');
    const transShot = path.join(OUT_DIR, 'qa3d-desktop-translator.png');
    await dPage.screenshot({ path: transShot, fullPage: true });
    report.desktop.screenshots.push(transShot);

    // Reload persistence proof
    await dPage.reload({ waitUntil: 'networkidle' });
    await dPage.locator('.shell-rail button', { hasText: /Swarm Board/i }).click();
    await dPage.waitForSelector(`text=${swarmTitle}`);
    report.d1Persistence.swarmPersisted = true;
    await dPage.locator('.shell-rail button', { hasText: /3D Translator/i }).click();
    await dPage.waitForSelector(`text=${promptText.slice(0, 22)}`);
    report.d1Persistence.translationPersisted = true;

    await dCtx.close();

    // --- MOBILE 390x844 ---
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    mPage.on('console', (m) => {
      if (m.type() === 'error') report.mobile.consoleErrors.push(m.text());
    });
    mPage.on('pageerror', (e) => report.mobile.pageErrors.push(e.message));
    mPage.on('requestfailed', (r) =>
      report.mobile.failedRequests.push(`${r.method()} ${r.url()} (${r.failure()?.errorText})`),
    );

    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('canvas.webgl-canvas');
    await mPage.waitForTimeout(900);
    report.mobile.scenes['hub'] = await checkWebGLNonBlank(mPage, 'Mobile 3D Hub');
    const mHubOverflow = await mPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert(!mHubOverflow, 'Mobile 3D Hub horizontal overflow');
    const mHubShot = path.join(OUT_DIR, 'qa3d-mobile-hub.png');
    await mPage.screenshot({ path: mHubShot, fullPage: true });
    report.mobile.screenshots.push(mHubShot);

    await mPage.locator('.mobile-nav-btn', { hasText: 'Play 3D' }).click();
    await mPage.waitForSelector('canvas.webgl-canvas');
    await mPage.waitForTimeout(800);
    report.mobile.scenes['western'] = await checkWebGLNonBlank(mPage, 'Mobile Western 3D');
    const mGameOverflow = await mPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert(!mGameOverflow, 'Mobile 3D Game horizontal overflow');
    const mGameShot = path.join(OUT_DIR, 'qa3d-mobile-game.png');
    await mPage.screenshot({ path: mGameShot, fullPage: true });
    report.mobile.screenshots.push(mGameShot);

    await mCtx.close();

    console.log(JSON.stringify({ status: 'PASS', report }, null, 2));
    assert(report.desktop.consoleErrors.length === 0, `Desktop console errors: ${report.desktop.consoleErrors.join('; ')}`);
    assert(report.desktop.pageErrors.length === 0, `Desktop page errors: ${report.desktop.pageErrors.join('; ')}`);
    assert(report.mobile.consoleErrors.length === 0, `Mobile console errors: ${report.mobile.consoleErrors.join('; ')}`);
    assert(report.mobile.pageErrors.length === 0, `Mobile page errors: ${report.mobile.pageErrors.join('; ')}`);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
