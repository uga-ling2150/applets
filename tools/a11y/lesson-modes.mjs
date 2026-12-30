// Run from the repository root after installing tools/a11y dependencies:
// node tools/a11y/lesson-modes.mjs
// The two lessons are local. No model, classroom or authentication service is contacted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
const docs = new URL('../../docs/', import.meta.url);
const classroom = new URL('week_9/9A_turn_taking_trps.html', docs).href;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:/, route => route.abort());
  await page.addInitScript(() => {
    window.requests = [];
    window.fetch = async url => {
      const path = new URL(url).pathname;
      window.requests.push(path);
      if (path === '/api/teacher/session') return Response.json({username:'test'});
      if (!path.endsWith('/live')) throw Error('Unexpected request ' + path);
      const query = new URLSearchParams(location.search);
      const previous = query.get('previous');
      const single = query.has('single');
      return Response.json({
        serverTime:Date.now(),
        ...(single ? {} : {multiRecording:true}),
        session:previous ? {id:'test', status:single ? 'ready' : 'cancelled', position:0,
          ...(single ? {} : {postRollMs:previous === 'legacy' ? null : Number(previous)})} : null,
        clipId:'trp-9a-' + window.TRP_CLIPS[0].id + '-v1'
      });
    };
  });
  const shown = selector => page.locator(selector).isVisible();
  async function lesson() {
    const area = page.locator('.lesson-container');
    assert.deepEqual(await area.locator('h4:visible').allTextContents(),
      ['Learning Objectives', 'Background', 'Instructions']);
    const objectives = area.locator('ul > li:visible');
    assert.ok(await objectives.count());
    assert.ok(await objectives.evaluateAll(items => items.every(item => item.firstChild.nodeName === 'STRONG')));
    assert.equal(await area.locator('ol:visible').count(), 1);
  }
  await page.goto(new URL('week_3/2B_compare_language_models.html', docs).href);
  await lesson();
  const reflection = await page.locator('.reflection-container ol').innerText();
  assert.match(reflection, /natural/i);
  assert.match(reflection, /context/i);
  assert.equal(await page.locator('.model textarea:visible').count(), 3);
  await page.goto(classroom);
  await lesson();
  assert.ok(await shown('#listening-options'));
  assert.ok(!await shown('#live-teacher-tools'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.click('#teacher-entry');
  assert.ok(await shown('#live-signin'));
  assert.ok(!await shown('#live-teacher'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.click('#live-teacher-tools a[href*="view=teacher"]');
  assert.ok(await shown('#practice-tools'));
  await page.goto(classroom + '?mode=practice');
  await lesson();
  assert.ok(await shown('#practice-guide'));
  assert.ok(await shown('#practice-panel a[href="?mode=teacher"]'));
  assert.match(await page.textContent('#round-status'), /Start listening/);
  assert.ok(await page.isDisabled('#mark'));
  assert.ok(await shown('#start'));
  assert.ok(!await shown('#practice-tools'));
  assert.ok(!await shown('#live-panel'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  for (const suffix of ['', '&session=previous-session']) {
    await page.goto(classroom + '?room=ABCDEFGH' + suffix);
    await page.waitForFunction(() => window.requests.length > 0);
    assert.ok(await shown('#live-guide'));
    assert.ok(await shown('#live-mark'));
    assert.ok(await page.isDisabled('#live-mark'));
    await page.waitForFunction(() => document.querySelector('#live-status').textContent.includes('button will turn on'));
    assert.equal(await page.getAttribute('#live-mark','aria-describedby'), 'live-status');
    assert.ok(!await shown('#practice-guide'));
    assert.ok(!await shown('#live-teacher-tools'));
    assert.ok(!await shown('#teacher-entry'));
    assert.ok(!await shown('#practice-tools'));
  }
  // The next recording defaults to 2 s only when no prior setting was saved.
  await page.addInitScript(() => sessionStorage.setItem('7a-teacher-session','offline-test'));
  // A pre-upgrade room has no capability flag or timing options.
  await page.goto(classroom + '?room=ABCDEFGH&single');
  await page.waitForSelector('#live-prepare:enabled');
  assert.ok(await shown('#live-single-help'));
  assert.deepEqual(await page.locator('#live-teacher .trp-step h2').allTextContents(),
    ['1. Prepare a recording', '2. Share the student link', '3. Play for the class']);
  assert.ok(await shown('#live-teacher #live-status'));
  assert.ok(!await shown('#live-mark'));
  assert.ok(!await shown('#live-window'));
  assert.ok(await page.isDisabled('#live-window'));
  assert.ok(await page.isDisabled('#live-copy'));
  await page.goto(classroom + '?room=ABCDEFGH&single&previous=ready');
  await page.waitForSelector('#live-copy:enabled');
  assert.match(await page.inputValue('#live-link'), /[?]room=ABCDEFGH&session=test$/);
  assert.ok(!await shown('#live-window'));
  assert.ok(await page.isDisabled('#live-clip'));
  for (const [previous, expected] of [['legacy', '2000'], ['0', '0'], ['750', '750']]) {
    await page.goto(classroom + '?room=ABCDEFGH&previous=' + previous);
    await page.waitForSelector('#live-prepare:enabled');
    assert.ok(!await shown('#live-single-help'));
    assert.ok(await shown('#live-window'));
    assert.match(await page.inputValue('#live-link'), /[?]room=ABCDEFGH$/);
    assert.equal(await page.inputValue('#live-window'), expected);
  }
  assert.deepEqual(errors, []);
  console.log('2B lessons and 9A catalog, teacher, practice and classroom views passed.');
} finally {
  await browser.close();
}
