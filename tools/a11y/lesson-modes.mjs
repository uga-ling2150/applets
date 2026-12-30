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
      if (path === '/api/teacher/exchange') return Response.json({token:'offline-test'});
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
  async function checkOrder(...sections) {
    const actual = await page.locator('main > :visible').evaluateAll(elements =>
      elements.map(element => element.id || element.className));
    assert.deepEqual(actual, ['live-lesson', ...sections, 'reflection-container']);
    for (const panel of await page.locator('main > .app-wrapper:visible').all()) {
      assert.ok(await panel.locator('.hero .hero-text h2').isVisible());
    }
    assert.equal(await page.locator('#live-lesson > :first-child').getAttribute('id'), 'activity-title');
  }
  await page.goto(classroom);
  await lesson();
  assert.ok(await shown('#listening-options'));
  await checkOrder('listening-options', 'live-teacher-tools');
  assert.ok(await shown('#teacher-entry'));
  assert.ok(!await shown('#live-signin'));
  assert.ok(!await shown('#live-teacher-tools a[href*="view=teacher"]'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.locator('#teacher-entry').press('Enter');
  await checkOrder('listening-options', 'live-teacher-tools');
  assert.ok(await shown('#live-signin'));
  assert.ok(!await shown('#live-teacher'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.click('#live-teacher-tools a[href*="view=teacher"]');
  assert.ok(await shown('#practice-tools'));
  await checkOrder('practice-panel', 'practice-tools', 'mode-links');
  await page.goto(classroom + '?mode=teacher');
  await checkOrder('live-teacher-tools', 'mode-links');
  assert.ok(await shown('#live-signin'));
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.goto(classroom + '?mode=practice');
  await lesson();
  assert.ok(await shown('#practice-guide'));
  await checkOrder('practice-panel', 'live-teacher-tools', 'mode-links');
  assert.ok(await shown('#teacher-entry'));
  assert.ok(!await shown('#live-signin'));
  await page.locator('#teacher-entry').press('Space');
  assert.ok(await shown('#live-signin'));
  await page.locator('#teacher-entry').press('Space');
  assert.ok(!await shown('#live-signin'));
  assert.match(await page.textContent('#round-status'), /Start listening/);
  assert.ok(await page.isDisabled('#mark'));
  assert.ok(await shown('#start'));
  assert.ok(!await shown('#practice-tools'));
  assert.ok(!await shown('#live-panel'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  for (const suffix of ['', '&session=previous-session']) {
    await page.goto(classroom + '?room=ABCDEFGH' + suffix);
    await page.waitForFunction(() => window.requests.length > 0);
    await checkOrder('live-panel', 'mode-links');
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
  // A rate-limited exchange cannot be replayed. Keep waiting through refresh,
  // then offer a fresh sign-in without making any automatic OAuth request.
  await page.clock.install();
  await page.evaluate(() => sessionStorage.setItem('9a-return-search', '?mode=teacher&recording=4'));
  await page.goto(classroom + '#teacher-error=limited&retry-after=90');
  assert.equal(page.url(), classroom + '?mode=teacher&recording=4');
  await checkOrder('live-teacher-tools', 'mode-links');
  assert.match(await page.textContent('#live-error'), /limited sign-ins.*local time/);
  assert.ok(await page.isDisabled('#live-login button'));
  assert.ok(!await shown('#live-signin'));
  await page.clock.fastForward(65000);
  await page.reload();
  assert.ok(await page.isDisabled('#live-login button'));
  await page.clock.fastForward(26000);
  assert.ok(await shown('#live-signin'));
  assert.match(await page.textContent('#live-error'), /try again now/);
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.evaluate(() => sessionStorage.removeItem('9a-github-retry'));
  await page.goto(classroom + '#teacher-error=limited&retry-after=999999999');
  await page.clock.fastForward(59000);
  assert.ok(await page.isDisabled('#live-login button'));
  await page.clock.fastForward(2000);
  assert.ok(await shown('#live-signin'));
  await page.evaluate(() => sessionStorage.setItem('9a-return-search', '?mode=teacher'));
  await page.goto(classroom + '#teacher-error=limited');
  await page.clock.fastForward(65000);
  assert.ok(await page.isDisabled('#live-login button'));
  await page.clock.fastForward(56000);
  assert.ok(await shown('#live-signin'));
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  // The handoff must load a verified teacher session, not just change the hash.
  await page.evaluate(() => sessionStorage.setItem('9a-return-search', '?room=ABCDEFGH'));
  await page.goto(classroom + '#teacher-signin=offline');
  await page.waitForSelector('#live-prepare:enabled');
  assert.equal(await page.textContent('#live-identity'), 'Teacher: test');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('9a-github-retry')), null);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'teacher-entry');
  assert.equal(new URL(page.url()).hash, '');
  await checkOrder('live-panel', 'live-teacher-tools', 'mode-links');
  // A pre-upgrade room has no capability flag or timing options.
  await page.goto(classroom + '?room=ABCDEFGH&single');
  await page.waitForSelector('#live-prepare:enabled');
  await checkOrder('live-panel', 'live-teacher-tools', 'mode-links');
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
  await page.goto(classroom + '?mode=options');
  await checkOrder('listening-options', 'live-teacher-tools');
  await page.click('#teacher-entry');
  assert.equal(await page.textContent('#live-signin'), 'Open teacher tools');
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  assert.deepEqual(errors, []);
  console.log('2B lessons and 9A catalog, teacher, practice and classroom views passed.');
} finally {
  await browser.close();
}
