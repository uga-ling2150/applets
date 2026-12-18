(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TRPCore = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const VERSION = 'ami-manual-1.6.2-9a-v1';
  const BINS = [
    { label: 'More than 0.5 s before the annotated end', test: n => n < -0.5 },
    { label: 'Within 0.5 s before the annotated end', test: n => n >= -0.5 && n < 0 },
    { label: 'Within 0.5 s after the annotated end', test: n => n >= 0 && n <= 0.5 },
    { label: 'More than 0.5 s after the annotated end', test: n => n > 0.5 }
  ];
  function offset(mark, clip) {
    return mark === null ? null : Math.round((mark - clip.turnEnd) * 1000) / 1000;
  }
  // Resolve to a read-only explanation, or an empty string while this tab
  // holds the response lock. Closing the tab releases its browser lock.
  async function responseLock(browser, room) {
    try {
      const locks = browser.locks;
      if (typeof locks?.request !== 'function') {
        return 'View only. Web Locks are unavailable. To respond, open this link over HTTPS in a browser that supports Web Locks.';
      }
      return await new Promise((resolve, reject) => {
        locks.request('9a-live:' + room, { ifAvailable: true }, lock => {
          if (!lock) return resolve('Use your other tab to respond, or close it and reload this page.');
          resolve('');
          return new Promise(() => {});
        }).catch(reject);
      });
    } catch {
      return 'View only. This browser blocked the Web Locks request. To respond, try opening this link in another browser.';
    }
  }
  // Keep 7A's shared clock unchanged. In 9A only, a response can follow
  // the audio. Extrapolate during the last poll interval as well as after
  // the teacher's ended event, so the two paths don't clamp to duration.
  function classroomTime(session, clock, now, lastResponse, duration) {
    if (!session || clock.rtt >= 800 || now - lastResponse >= 2000) return null;
    const serverNow = clock.now(now);
    if (session.status === 'ended') {
      if (!session.responseUntil || serverNow >= session.responseUntil) return null;
    } else if (!clock.usable(session, now, lastResponse)) return null;
    const elapsed = Math.max(0, serverNow - session.sampleAt);
    const milliseconds = session.position * 1000 + elapsed;
    const limit = Math.round(duration * 1000) + (session.postRollMs || 0);
    return milliseconds < limit ? Math.round(milliseconds) / 1000 : null;
  }
  function classify(value) {
    if (value === null) return 'No mark';
    return BINS.find(bin => bin.test(value)).label;
  }
  function validateSubmission(value, clips) {
    if (!value || value.version !== VERSION || typeof value.id !== 'string' ||
        !/^[a-zA-Z0-9-]{8,80}$/.test(value.id) || !Array.isArray(value.marks) ||
        value.marks.length !== clips.length) return false;
    return clips.every((clip, i) => value.marks[i] === null ||
      (typeof value.marks[i] === 'number' && Number.isFinite(value.marks[i]) &&
       value.marks[i] >= 0 && value.marks[i] <= clip.duration + 0.1));
  }
  function summarize(submissions, clips) {
    const counts = BINS.map(() => 0);
    let missing = 0;
    for (const submission of submissions) {
      if (!validateSubmission(submission, clips)) continue;
      submission.marks.forEach((mark, i) => {
        const value = offset(mark, clips[i]);
        if (value === null) missing++;
        else counts[BINS.findIndex(bin => bin.test(value))]++;
      });
    }
    return { counts, missing };
  }
  return { VERSION, BINS, offset, classify, validateSubmission, summarize, classroomTime, responseLock };
});
