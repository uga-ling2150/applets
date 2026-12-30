// Run from the repository root with tools/a11y dependencies installed.
// A reserved origin and a local route handler keep the test out of real rooms.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const docs = new URL('../../docs/', import.meta.url);
const origin = 'https://practice.invalid';
const home = origin + '/week_9/9A_turn_taking_trps.html';
const browser = await chromium.launch({args:['--mute-audio']});

try {
  const page = await browser.newPage({viewport:{width:320, height:700}});
  const errors = [];
  let offline = true;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin || req.method() !== 'GET') return route.abort();
    const local = new URL(url.pathname.slice(1), docs);
    if (!local.href.startsWith(docs.href)) return route.abort();
    if (!url.pathname.endsWith('.wav')) return route.fulfill({path:fileURLToPath(local)});
    if (offline) return route.abort('internetdisconnected');
    const wav = await readFile(local);
    const start = Number(req.headers().range?.match(/^bytes=(\d+)/)?.[1] || 0);
    return route.fulfill({status:206, contentType:'audio/wav', body:wav.subarray(start),
      headers:{'accept-ranges':'bytes', 'content-range':`bytes ${start}-${wav.length-1}/${wav.length}`}});
  });

  const audio = page.locator('#clip-audio');
  const mark = page.locator('#mark'), next = page.locator('#next');
  const start = page.locator('#start');
  const whenPlaying = () => page.waitForFunction(() => !document.querySelector('#mark').disabled);
  const active = () => page.evaluate(() => document.activeElement.id);
  const marks = () => page.evaluate(() => JSON.parse(localStorage.getItem('ling2150-9a-attempt-v1')).marks);
  const speedUp = () => audio.evaluate(el => { el.playbackRate = 4; });
  await page.goto(home + '?mode=practice');
  await page.waitForFunction(() => document.querySelector('#clip-audio').error !== null);
  await page.getByRole('button',{name:'Retry recording'}).waitFor();
  offline = false;
  await start.press('Enter');
  await whenPlaying();
  await page.waitForFunction(() => document.querySelector('#clip-audio').currentTime > 0.25);
  const pausedAt = await audio.evaluate(el => { el.pause(); return el.currentTime; });
  await page.getByRole('button',{name:'Resume listening'}).waitFor();
  assert.ok(await mark.isDisabled());
  await start.press('Enter');
  await whenPlaying();
  assert.equal(await active(), 'mark');
  assert.ok(await audio.evaluate(el => el.currentTime) >= pausedAt);
  await page.keyboard.press('Space');
  const first = (await marks())[0];
  assert.ok(first > 0);
  await page.reload();
  const feedback = await page.locator('#mark-status').textContent();
  assert.ok(feedback.includes(first.toFixed(2) + ' seconds'));
  assert.match(feedback, /first click/);
  await speedUp();
  await start.press('Enter');
  await page.waitForFunction(() => document.querySelector('#clip-audio').currentTime > 0.25);
  assert.ok(await mark.isDisabled());
  await next.waitFor();
  assert.equal(await active(), 'next');
  assert.ok(await next.evaluate(el => {
    const style = getComputedStyle(el);
    return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 3;
  }));
  await page.reload();
  assert.ok(await next.isVisible());
  assert.equal((await marks())[0], first);
  await page.locator('#listening-support summary').press('Enter');
  await next.press('Enter');
  assert.equal(await active(), 'round-title');
  assert.equal(await page.locator('#listening-support').evaluate(el => el.open), false);
  for (let i = 1; i < 5; i++) {
    await page.waitForFunction(() => document.querySelector('#clip-audio').readyState >= 2);
    await speedUp();
    await start.press('Enter');
    await whenPlaying();
    if (i !== 4) await page.keyboard.press('Enter');
    await next.waitFor();
    if (i === 4) {
      assert.equal(await active(), 'start');
      assert.match(await page.locator('#mark-status').textContent(), /Replay recording/);
      assert.ok(await mark.isDisabled());
    }
    await next.press('Enter');
  }
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const result = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(result.marks[4], null);
  assert.equal(result.marks.filter(Number.isFinite).length, 4);
  assert.deepEqual(result.marks, await marks());
  await page.goto(home + '?mode=practice&view=teacher#practice-tools');
  const participants = page.locator('#group-chart section').first().locator('p').first();
  assert.match(await participants.textContent(), /^0 participants/);
  const file = {name:'student.json', mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({...result,id:'group-student'}))};
  await page.locator('#import').setInputFiles([file,file]);
  await page.waitForFunction(() => document.querySelector('#import-status').textContent.length > 0);
  assert.match(await participants.textContent(), /^1 participant,/);
  await page.click('#clear-group');
  assert.match(await participants.textContent(), /^0 participants/);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage unavailable', 'QuotaExceededError'); };
  });
  await page.goto(home + '?mode=practice');
  await page.click('#restart');
  await page.waitForSelector('#practice-storage');
  await start.press('Enter');
  await whenPlaying();
  await page.keyboard.press('Space');
  assert.match(await page.locator('#mark-status').textContent(), /this tab/);
  assert.deepEqual(errors, []);
  console.log('9A practice retry, interruption, reload, five recordings, export and group counts passed.');
} finally {
  await browser.close();
}
