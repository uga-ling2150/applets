const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const core = require('../docs/week_9/9a/core.js');

const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../docs/week_9/9a/data.js'), 'utf8'), context);
const clips = context.window.TRP_CLIPS;

test('a single tab holds the response lock for its room', async () => {
  const tab = lock => ({
    locks: {
      async request(name, options, callback) {
        assert.equal(name, '9a-live:ABCDEFGH');
        assert.deepEqual(options, { ifAvailable: true });
        return callback(lock);
      }
    }
  });
  assert.equal(await core.responseLock(tab({}), 'ABCDEFGH'), '');
  assert.match(await core.responseLock(tab(null), 'ABCDEFGH'), /other tab/);
});

test('an unavailable or rejected Web Locks request never blames a second tab', async () => {
  const unsupported = await core.responseLock({}, 'ABCDEFGH');
  assert.match(unsupported, /Web Locks are unavailable/);
  assert.doesNotMatch(unsupported, /other tab/);
  for (const browser of [
    { get locks() { throw Error('storage denied'); } },
    { locks: { request: async () => { throw Error('storage denied'); } } }
  ]) {
    const blocked = await core.responseLock(browser, 'ABCDEFGH');
    assert.match(blocked, /blocked the Web Locks request/);
    assert.doesNotMatch(blocked, /other tab/);
  }
});

test('five clips have ordered, in-bounds word timings and an excluded next speaker', () => {
  assert.equal(clips.length, 5);
  for (const clip of clips) {
    assert.ok(clip.words.length > 10);
    assert.equal(clip.wave.length, 96);
    assert.ok(clip.wave.every(value => value >= 0 && value <= 1));
    assert.ok(clip.turnEnd > 0 && clip.turnEnd < clip.duration);
    assert.ok(clip.nextOnset > clip.duration);
    let last = 0;
    for (const word of clip.words) {
      assert.ok(word.start >= last);
      assert.ok(word.end >= word.start && word.end <= clip.duration);
      last = word.start;
    }
  }
});

test('click positions are classified relative to the annotated end', () => {
  const clip = clips[0];
  assert.equal(core.offset(null, clip), null);
  assert.equal(core.classify(core.offset(clip.turnEnd - 0.6, clip)), core.BINS[0].label);
  assert.equal(core.classify(core.offset(clip.turnEnd, clip)), core.BINS[2].label);
  assert.equal(core.classify(core.offset(clip.turnEnd + 0.51, clip)), core.BINS[3].label);
});

test('group import rejects wrong versions, missing clips and out-of-range marks', () => {
  const valid = { version: core.VERSION, id: 'participant-1', marks: clips.map(() => null) };
  assert.ok(core.validateSubmission(valid, clips));
  assert.equal(core.validateSubmission({ ...valid, version: 'old' }, clips), false);
  assert.equal(core.validateSubmission({ ...valid, marks: [null] }, clips), false);
  assert.equal(core.validateSubmission({ ...valid, marks: [1000, ...valid.marks.slice(1)] }, clips), false);
  assert.equal(core.summarize([valid], clips).missing, 5);
});

const SharedClock = require('../docs/week_7/7a/live-clock.js');
test('classroom choices keep milliseconds across the end event until the configured cutoff', () => {
  const clock = new SharedClock();
  clock.observe(1000, 1000, 1000);
  const playing = {status:'running', sampleAt:1000, heartbeatAt:1000, position:6.5, postRollMs:2000};
  const ended = {...playing, status:'ended', sampleAt:1270, position:6.77, responseUntil:3270};
  const time = (s, now, response = now) => core.classroomTime(s, clock, now, response, clips[0].duration);
  assert.equal(time(playing, 2013), 7.513);
  assert.equal(time(ended, 2013), 7.513);
  assert.equal(core.offset(time(ended, 2013), clips[0]), 0.793);
  assert.equal(time(ended, 3269), 8.769);
  assert.equal(time(ended, 3270), null);
  assert.equal(time(playing, 3271), null);
  assert.equal(time({...playing, status:'paused'}, 1300), null);
  assert.equal(time(ended, 3110, 1000), null);
  assert.equal(time(playing, 3100, 1000), null);
  clock.rtt = 900;
  assert.equal(time(ended, 1600), null);
});
