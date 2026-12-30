/* The room response determines whether a link can follow successive recordings. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode');
  const fragment = new URLSearchParams(location.hash.slice(1));
  const handoff = fragment.get('teacher-signin'), authError = fragment.get('teacher-error');
  let token = '';
  const retryKey = '9a-github-retry';
  function guide(name) {
    for (const kind of ['entry', 'live', 'practice', 'teacher']) $(kind + '-guide').hidden = kind !== name;
    $('mode-links').hidden = name === 'entry';
    $('practice-link').hidden = name === 'practice';
  }
  // Keep the lesson and the applet in their template positions. On student
  // landing pages the native disclosure is the only visible teacher control.
  function offerTeacherTools() {
    $('live-teacher-tools').hidden = false;
    $('live-login').prepend($('live-error'));
    if (token) {
      $('live-signin').onclick = null;
      $('live-signin').href = '?mode=teacher#live-teacher-tools';
      text('live-signin', 'Open teacher tools');
      text('live-login-info', 'Return to your classroom to prepare a recording or share the link.');
    } else showGitHubWait();
  }
  try { token = sessionStorage.getItem('7a-teacher-session') || ''; } catch {}
  $('live-signin').onclick = event => {
    try { sessionStorage.setItem('9a-return-search', location.search); }
    catch {
      event.preventDefault();
      text('live-error', signInError('storage'));
    }
  };
  if (mode === 'practice') {
    guide('practice');
    if (params.get('view') !== 'teacher') offerTeacherTools();
    return;
  }
  // Opening the catalog must not add a student to a classroom. Preserve
  // direct classroom, recording and pinned links, and existing teacher sessions.
  const direct = params.has('room') || params.has('recording') || params.has('session');
  if (!handoff && !authError && !direct && mode !== 'live' && mode !== 'teacher' && (!token || mode === 'options')) {
    guide('entry');
    offerTeacherTools();
    $('listening-options').hidden = false;
    return;
  }
  const API = 'https://ling2150-7a-classroom.ling2150-query-rewrite.workers.dev';
  const audio = $('live-audio'), clock = new window.BCSharedClock();
  const clips = window.TRP_CLIPS.map(c => ({ ...c, id: 'trp-9a-' + c.id + '-v1' }));
  const pinned = params.get('session');
  let multiRecording = false;
  let controller, teacher = false, room = '', key = '', readOnly = '';
  let clip = clips[Number(params.get('recording'))] || clips[0], state = null;
  let record = null, joined = false, busy = false, ready = false, controlling = false;
  let stopped = false, polling = false, initialized = false, connectionError = false;
  let lastResponse = -Infinity, lastStateTime = 0, lastAck = -Infinity;
  let countdown, timer, command = Promise.resolve();
  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } }
  };
  function text(id, value) { if ($(id).textContent !== value) $(id).textContent = value; }
  // Keep the teacher entry on refresh, including after a failed redirect. Only
  // restore classroom parameters, never a return URL or the OAuth fragment.
  function returnToTeacher() {
    const target = new URLSearchParams({mode: 'teacher'});
    let previous = params, requested = false;
    try {
      const saved = sessionStorage.getItem('9a-return-search');
      requested = saved !== null;
      if (saved) previous = new URLSearchParams(saved);
      sessionStorage.removeItem('9a-return-search');
    } catch {}
    for (const name of ['room', 'recording', 'session']) {
      if (previous.has(name)) target.set(name, previous.get(name));
    }
    history.replaceState(null, '', location.pathname + '?' + target);
    return requested;
  }
  function signInError(reason) {
    const messages = {
      unauthorized: 'This GitHub account is not authorized as a teacher. Switch to your approved GitHub account and try again.',
      configuration: 'The classroom service needs its GitHub settings checked. Contact the course team before trying again.',
      busy: 'Too many sign-in attempts. Wait 10 minutes before signing in again.',
      denied: 'GitHub authorization was cancelled. Sign in again when you are ready.',
      expired: 'That sign-in has expired or was already used. Start a new sign-in below.',
      cookie: 'This browser could not match the sign-in request. Allow cookies for the classroom service and try again in this tab.',
      exchange: 'We couldn’t finish signing you in with GitHub. Click Sign in with GitHub below to try again.',
      profile: 'The classroom service could not read your GitHub profile. Wait a moment, then sign in again.',
      session: 'Your GitHub account was verified, but the classroom session could not start. Sign in again below.',
      storage: 'Allow session storage for this site, then sign in again in this tab.',
      handoff: 'Your one-time sign-in link expired or was interrupted. Sign in again below.'
    };
    return Object.hasOwn(messages, reason) ? messages[reason] : 'The classroom could not finish signing you in. Try signing in again below.';
  }
  // A rate-limited OAuth code must not be replayed. Keep only timing data
  // in this tab and let the teacher start a fresh request when it is time.
  function showGitHubWait(limited = false, requested = false) {
    let previous;
    try { previous = JSON.parse(sessionStorage.getItem(retryKey)); } catch {}
    const now = Date.now();
    let until = previous?.until;
    if (limited) {
      // An unsolicited URL must not be able to lock a tab for an arbitrary time.
      const hint = requested && fragment.get('retry-after');
      const seconds = /^\d{1,10}$/.test(hint) ? Number(hint) : 0;
      const recent = requested && previous?.until > now - 600000;
      const fallback = recent ? Math.min(900, previous.delay * 2) : 60;
      const delay = seconds || fallback;
      until = Math.max(previous?.until || 0, now + delay * 1000);
      try { sessionStorage.setItem(retryKey, JSON.stringify({ until, delay })); } catch {}
    }
    if (!Number.isSafeInteger(until) || until <= now) return;

    const login = $('live-signin'), waiting = document.createElement('button');
    waiting.type = 'button';
    waiting.className = login.className;
    waiting.disabled = true;
    waiting.textContent = 'Sign in with GitHub · Please wait';
    waiting.setAttribute('aria-describedby', 'live-error');
    login.replaceWith(waiting);
    const time = new Date(Math.ceil(until / 1000) * 1000);
    const when = time.toDateString() === new Date(now).toDateString()
      ? time.toLocaleTimeString() : time.toLocaleString();
    text('live-error', 'GitHub has temporarily limited sign-ins. Keep this tab open. You can try again at ' + when + ' (your local time).');
    // One announcement on recovery, no repeated screen-reader countdown.
    function checkTime() {
      const remaining = until - Date.now();
      if (remaining > 0) return setTimeout(checkTime, Math.min(remaining, 60000));
      waiting.replaceWith(login);
      text('live-error', 'You can try again now. Choose Sign in with GitHub to start a new sign-in.');
    }
    checkTime();
  }
  function showSignIn() {
    guide('teacher');
    $('live-panel').hidden = true;
    $('live-teacher').hidden = true;
    $('live-teacher-tools').hidden = false;
    $('live-teacher-details').open = true;
    $('live-login').hidden = false;
    $('live-login').prepend($('live-error'));
    if (authError || handoff) $('teacher-entry').focus();
  }
  function fail(message) {
    text('live-error', message);
    $('live-retry').hidden = !message || stopped || $('live-panel').hidden;
  }
  const stamp = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const path = (action, session) => '/api/rooms/' + room + '/' + action +
    (session ? '?session=' + encodeURIComponent(session) : '');
  const roomURL = id => location.origin + location.pathname + '?room=' + room +
    (id ? '&session=' + encodeURIComponent(id) : '');
  function studentURL() {
    if (multiRecording) return roomURL();
    return state && state.status !== 'cancelled' ? roomURL(state.id) : '';
  }
  const responding = s => s?.status === 'ended' && s.responseUntil > clock.now(performance.now());
  const closed = s => s?.status === 'ended' && !responding(s);
  const findClip = id => clips.find(c => c.id === id);
  function stopPlayback() {
    clearTimeout(countdown);
    controlling = false;
    audio.pause();
  }
  async function api(route, method = 'GET', data = null, auth = teacher) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth && token) headers.Authorization = 'Bearer ' + token;
    if (key) headers['X-Participant-Key'] = key;
    const timeoutMs = route.startsWith('/api/teacher/') ? 12000 : 5000;
    const abort = new AbortController(), timeout = setTimeout(() => abort.abort(), timeoutMs);
    const before = performance.now();
    try {
      const response = await fetch(API + route, {
        method, headers, body: data ? JSON.stringify(data) : undefined,
        signal: abort.signal, cache: 'no-store', referrerPolicy: 'no-referrer'
      });
      const d = await response.json(), after = performance.now();
      if (!response.ok) {
        if (response.status === 401 && auth) {
          stopPlayback();
          teacher = false;
          token = '';
          try { sessionStorage.removeItem('7a-teacher-session'); } catch {}
          showSignIn();
          $('live-comparison').hidden = true;
          $('live-chart').replaceChildren();
          stopped = true;
          throw Error('Teacher sign-in expired. Sign in again to continue.');
        }
        const error = Error(d.error || 'The request failed.');
        error.status = response.status;
        throw error;
      }
      if (Number.isFinite(d.serverTime)) clock.observe(d.serverTime, before, after);
      return d;
    } finally { clearTimeout(timeout); }
  }

  // Keep commands pinned to the session visible when the teacher issued them.
  function control(data) {
    const sessionId = state?.id, revision = state?.revision;
    const task = command.catch(() => {}).then(async () => {
      if (state?.id !== sessionId || !teacher) throw Error('The recording changed. Check the current classroom.');
      const d = await api(path('live-control', data.action === 'prepare' ? null : sessionId),
        'POST', { ...data, sessionId, revision, controller });
      accept(d);
      lastAck = performance.now();
      return d;
    });
    command = task;
    return task;
  }

  function loadAudio() {
    ready = false;
    $('live-audio-retry').hidden = true;
    text('live-audio-status', 'Loading the recording…');
    audio.preload = 'auto';
    audio.src = clip.file;
    audio.load();
  }
  function setClip(selected) {
    clip = selected;
    text('live-context', clip.title);
    $('live-clip').value = clip.id;
    $('live-progress').max = clip.duration;
    $('live-transcript-details').open = false;
    const line = document.createElement('li');
    line.textContent = clip.words.map(w => w.text).join(' ');
    $('live-transcript').replaceChildren(line);
    if (teacher) loadAudio();
  }
  function accept(d) {
    if (d.serverTime < lastStateTime) return;
    const selected = findClip(d.clipId);
    if (!selected) throw Error('Open your teacher’s 9A classroom link.');
    // Older classrooms bind a single clip to the room. Their prepare action
    // silently ignores clip IDs and response windows, so never send those fields.
    multiRecording = d.multiRecording === true;
    lastStateTime = d.serverTime;
    lastResponse = performance.now();
    if (!initialized || state?.id !== d.session?.id) {
      stopPlayback();
      record = null;
      joined = false;
      $('live-comparison').hidden = true;
      $('live-chart').replaceChildren();
      text('live-save-status', '');
      text('live-copy-status', '');
      setClip(selected);
      // Only the next recording inherits the suggested window for legacy sessions.
      const responseWindow = $('live-window');
      responseWindow.value = d.session?.postRollMs ?? responseWindow.defaultValue;
      initialized = true;
    }
    state = d.session;
    $('live-extra-response').hidden = !(state?.postRollMs > 0);
    if (teacher) {
      $('live-window-field').hidden = !multiRecording;
      $('live-single-help').hidden = multiRecording;
      if (multiRecording) $('live-clip').removeAttribute('aria-describedby');
      else $('live-clip').setAttribute('aria-describedby', 'live-single-help');
      text('teacher-next-guide', multiRecording
        ? 'Prepare the next recording in the same classroom. The student link stays the same.'
        : 'Choose the next recording, prepare it and share its new student link.');
      text('live-link-label', multiRecording ? 'Student link for all recordings' : 'Student link for this recording');
      text('live-retention', 'Download classroom records by ' + new Date(d.expiresAt).toLocaleDateString() + '.');
      const link = studentURL();
      if ($('live-link').value !== link) {
        $('live-link').value = link;
        text('live-copy-status', '');
      }
      $('live-link').placeholder = link ? '' : 'Prepare a recording to get its student link.';
      $('live-copy').disabled = !link;
      if (d.sessions) {
        const history = $('live-history'), signature = JSON.stringify(d.sessions);
        if (history.dataset.signature !== signature) {
          history.dataset.signature = signature;
          history.replaceChildren(new Option('Current classroom', ''));
          for (const s of d.sessions.sort((a, b) => b.createdAt - a.createdAt)) {
            const name = findClip(s.clipId || d.clipId)?.title || 'Recording';
            history.append(new Option(name + ' — ' + new Date(s.createdAt).toLocaleString() + ' (' + s.status + ')', s.id));
          }
          history.value = pinned || '';
        }
      }
    }
    render();
  }

  function choiceTime() {
    if (teacher || readOnly || !joined || !record || record.complete || record.marks.length ||
        document.hidden || stopped || connectionError) return null;
    return window.TRPCore.classroomTime(state, clock, performance.now(), lastResponse, clip.duration);
  }
  function render() {
    if (!initialized || stopped) return;
    const status = state?.status;
    const waiting = responding(state), finished = closed(state) || status === 'cancelled';
    const followsRoom = multiRecording && !pinned;
    const listening = status === 'running' || waiting;
    const mark = $('live-mark'), usable = choiceTime() !== null;
    const focus = usable && mark.disabled && document.activeElement === document.body;
    mark.disabled = !usable;
    if (focus) mark.focus();
    $('live-download').disabled = !record;
    $('live-results').hidden = !state || (teacher ? !closed(state) : !state.released);
    $('live-results').disabled = $('live-results').hidden;
    const round = !state ? (teacher ? 'Choose a recording below' : 'Waiting for the teacher') : listening ? 'Classroom listening' :
      status === 'countdown' ? 'Starting in ' + Math.max(0, Math.ceil((state.startAt - clock.now(performance.now())) / 1000)) + '…' :
      ({ ready: 'Ready to listen', paused: 'Playback paused', ended: 'Recording complete', cancelled: 'Recording cancelled' })[status];
    text('live-round', round);
    let message = !state ? 'You’re in the right place. The button will turn on when your teacher plays a recording.' :
      listening ? 'Ready to speak? Click once, or press Space or Enter on the button.' :
      ({
        ready: 'You’re in. Wait for the audio, then click once when you’d start talking.',
        countdown: 'Almost there. The button will turn on when the audio starts.',
        paused: 'Your teacher paused the recording. Wait for it to start again.',
        ended: followsRoom ? 'Stay here for the next recording.' : 'This recording is finished. Open the next link your teacher shares.',
        cancelled: followsRoom ? 'This recording will not count. Stay here for the next one.' : 'This recording will not count. Open the next link your teacher shares.'
      })[status];
    if (teacher) {
      const canPrepare = !pinned && !busy && (!state || finished);
      $('live-clip').disabled = $('live-prepare').disabled = !canPrepare;
      $('live-window').disabled = !multiRecording || !canPrepare;
      text('live-prepare', multiRecording && finished ? 'Prepare next recording' : 'Prepare recording');
      text('prepare-status', status === 'ready' ? 'Ready to listen. Now copy the student link in step 2.' : '');
      const playing = ['running', 'countdown'].includes(status);
      $('live-start').disabled = busy || !ready || !state || status === 'ended' || finished ||
        (playing && clock.now(performance.now()) - state.heartbeatAt < 5000);
      text('live-start', state?.position > 0 ? 'Resume class listening' : 'Start class listening');
      $('live-pause').disabled = busy || !controlling || !playing;
      $('live-cancel').disabled = busy || !state || finished || waiting;
      $('live-release').disabled = busy || !closed(state) || state.released;
      $('live-teacher-csv').disabled = !closed(state);
      $('live-history').disabled = controlling || busy;
      const t = state ? clock.position(state, performance.now(), clip.duration) : 0;
      text('live-clock', stamp(t) + ' / ' + stamp(clip.duration));
      $('live-progress').value = t;
      text('live-counts', state ? state.joined + ' joined, ' + state.submitted + ' submitted for this recording.' : '');
      if (!state) message = 'Choose a clip in step 1, then select Prepare recording.';
      else if (pinned && finished) message = 'You’re looking at an earlier recording. Choose Current classroom below to lead another round.';
      else if (status === 'cancelled') message = 'You cancelled this round. Choose another recording in step 1 when you’re ready.';
      else if (waiting) message = 'Waiting for final choices… Give everyone a moment to submit.';
      else if (status === 'running') message = 'The class is listening. Keep this tab visible so the audio keeps playing.';
      else if (status === 'countdown') message = 'The recording will start in a moment. Stay on this tab.';
      else if (status === 'paused') message = 'Playback paused. Keep this tab visible and choose ' + $('live-start').textContent + ' to continue.';
      else if (status === 'ready') message = state.joined
        ? 'Students are here. Choose Start class listening when everyone’s ready.'
        : 'Use Copy student link in step 2, then watch the joined count here.';
      else if (closed(state)) message = state.released
        ? 'Your class can see the comparison now. Go back to step 1 for another round.'
        : 'Check the submitted count, then choose Share classroom comparison.';
    } else if (readOnly) message = readOnly;
    else if (connectionError) message = 'We lost the connection. Keep this tab open while we reconnect.';
    else if (closed(state)) {
      const next = state.released ? 'Choose View classroom comparison to see the group’s timing.' : message;
      message = (record && !record.marks.length ? 'Time’s up. No click this round. ' : '') + next;
    } else if (record?.marks.length && status !== 'cancelled') {
      message = 'You clicked at ' + record.marks[0].toFixed(2) + ' seconds. We keep your first click. Stay here until you see “Submitted.”';
    } else if (listening && !usable) message = 'We’re matching your timing to the recording. Wait for the button to turn on.';
    else if (waiting) message = 'The audio just ended. You can still click now.';
    text('live-status', message);
  }

  // Each session has its own local record and save queue. Keep unfinished
  // sessions in a small index so reloading the stable URL can recover a prior
  // round even if the teacher changed recordings while this browser was offline.
  const pending = new Map(), saving = new Set();
  const recordKey = id => '9a-live-record:' + room + ':' + id + ':' + key;
  const indexKey = () => '9a-live-pending:' + room + ':' + key;
  function load(k) {
    try { return JSON.parse(storage.get(k) || 'null'); } catch { return null; }
  }
  function persist(r) {
    if (!r || readOnly) return;
    const saved = storage.set(recordKey(r.sessionId), JSON.stringify(r));
    if (r.complete && r.syncedSequence >= r.sequence) pending.delete(r.sessionId);
    else pending.set(r.sessionId, r);
    if (!storage.set(indexKey(), JSON.stringify([...pending.keys()])) || !saved) {
      text('live-save-status', 'Browser saving is unavailable. Keep this page open until submitted.');
    }
  }
  function discard(id) {
    pending.delete(id);
    storage.set(indexKey(), JSON.stringify([...pending.keys()]));
  }
  function restorePending() {
    const ids = load(indexKey());
    if (!Array.isArray(ids)) return;
    for (const id of ids.slice(-20)) {
      const r = load(recordKey(id));
      if (r?.sessionId === id && findClip(r.clipId) && Array.isArray(r.marks)) pending.set(id, r);
    }
  }
  async function join() {
    if (teacher || readOnly || !state || joined || state.status === 'cancelled') return;
    const id = state.id;
    let d;
    try { d = await api(path('live-join', id), 'POST', {}); }
    catch (e) {
      if (e.status === 409 && state.status === 'ended') {
        // A newcomer can view a shared comparison without adding a participant.
        joined = true;
        return;
      }
      throw e;
    }
    if (state?.id !== id) return;
    const local = pending.get(id) || load(recordKey(id));
    const r = { ...d.record, sessionId: id, clipId: d.clipId, syncedSequence: d.record.sequence };
    if (!r.complete && local && local.sequence > r.sequence && Array.isArray(local.marks)) {
      if (!r.marks.length) r.marks = local.marks;
      r.exposed ||= !!local.exposed;
      r.sequence = local.sequence;
    }
    if (!r.complete && !r.exposed && $('live-transcript-details').open) {
      r.exposed = true;
      r.sequence++;
    }
    joined = true;
    record = r;
    persist(r);
    if (r.complete) text('live-save-status', 'Submitted.');
  }
  function changed(r) {
    r.sequence++;
    persist(r);
    if (r === record) text('live-save-status', 'Saving…');
    render();
  }
  async function save(r) {
    if (!r || teacher || readOnly || saving.has(r.sessionId)) return;
    const id = r.sessionId;
    saving.add(id);
    try {
      if (id !== state?.id && !r.complete) {
        const previous = await api(path('live', id));
        if (!previous.session || previous.session.status === 'cancelled') {
          discard(id);
          return;
        }
        if (!closed(previous.session) || previous.clipId !== r.clipId) return;
        r.complete = true;
        changed(r);
      }
      if (r.syncedSequence >= r.sequence) return;
      const { marks, exposed, sequence, complete } = r;
      const { record: saved } = await api(path('live-save', id), 'POST', { marks, exposed, sequence, complete });
      // Acknowledgements never update the active record for another excerpt.
      if (saved.complete || r.sequence === sequence) {
        Object.assign(r, saved, { syncedSequence: saved.sequence });
        persist(r);
        if (record === r) text('live-save-status', r.complete ? 'Submitted.' : 'Saved.');
        if (!connectionError && $('live-error').dataset.unsaved === id) {
          fail('');
          delete $('live-error').dataset.unsaved;
        }
      }
    } catch (e) {
      $('live-error').dataset.unsaved = id;
      fail('A choice has not synced. Keep this tab open to retry. ' + e.message);
    } finally {
      saving.delete(id);
    }
  }
  function flush() {
    if (teacher || readOnly || !initialized) return;
    if (state?.status === 'cancelled') discard(state.id);
    for (const r of pending.values()) save(r);
  }
  async function poll() {
    if (stopped || polling) return;
    polling = true;
    clearTimeout(timer);
    try {
      const d = await api(path('live', pinned));
      accept(d);
      if (connectionError) { connectionError = false; fail(''); }
      await join();
      if (record && record.sessionId === state?.id && closed(state)) {
        if (!record.complete) { record.complete = true; changed(record); }
        if ($('live-comparison').hidden) showResults([record], false);
      }
      flush();
      render();
    } catch (e) {
      connectionError = true;
      fail(e.message);
      render();
    } finally {
      polling = false;
      if (!stopped) timer = setTimeout(poll, 500);
    }
  }

  function anchor(status) {
    if (!controlling || !state) return Promise.resolve();
    const sampleAt = clock.now(performance.now());
    const position = status === 'ended' ? clip.duration : Math.min(audio.currentTime, clip.duration);
    return control({ action: 'anchor', status, position, sampleAt }).then(() => {
      if (status !== 'running') controlling = false;
    }).catch(e => {
      stopPlayback();
      fail(e.message + ' Playback paused. Reconnect before resuming.');
      render();
      throw e;
    });
  }
  async function start() {
    if (busy) return;
    busy = true;
    fail('');
    try {
      if (clock.rtt >= 800) throw Error('Connection is too slow to synchronize. Reconnect before starting.');
      const d = await control({ action: 'start' });
      if (state?.id !== d.session.id) return;
      controlling = true;
      audio.currentTime = d.session.position;
      if (document.hidden) return await anchor('paused');
      clearTimeout(countdown);
      countdown = setTimeout(async () => {
        try { await audio.play(); }
        catch {
          await anchor('paused').catch(() => {});
          fail('The audio didn’t start. Keep this tab open and try the playback button again.');
        }
      }, Math.max(0, d.session.startAt - clock.now(performance.now())));
    } catch (e) { fail(e.message); }
    finally { busy = false; render(); }
  }
  function showResults(records, shared) {
    $('live-comparison').hidden = false;
    text('live-comparison-title', shared ? 'Classroom comparison' : 'Your timing choice');
    const delta = shared ? null : window.TRPCore.offset(records[0].marks[0] ?? null, clip);
    const note = shared
      ? records.filter(r => r.exposed).length + ' opened the transcript. ' +
        records.filter(r => r.late).length + ' joined after playback began.'
      : delta === null ? 'You didn’t click during this round.'
      : delta === 0 ? 'You clicked just as the speaker finished the last word.'
      : 'You clicked ' + Math.abs(delta).toFixed(3) + ' seconds ' + (delta < 0 ? 'before' : 'after') + ' the speaker finished the last word.';
    text('live-comparison-note', note);
    window.TRPCharts.render($('live-chart'), records.map(r => ({ marks: [r.marks[0] ?? null] })), [clip]);
  }
  function csv(records, id, recording) {
    const rows = [['session', 'recording', 'participant', 'click_seconds', 'offset_seconds', 'complete', 'transcript_opened', 'joined_late', 'submitted_utc']];
    for (const r of records) {
      const t = r.marks[0] ?? '';
      rows.push([id, recording.id, r.participant, t, t === '' ? '' : window.TRPCore.offset(t, recording),
        r.complete ?? true, r.exposed, r.late, r.submittedAt ? new Date(r.submittedAt).toISOString() : '']);
    }
    const lines = rows.map(row => row.map(x => '"' + String(x).replace(/"/g, '""') + '"').join(','));
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url;
    a.download = '9A-' + recording.id + '-' + id + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function results(download = false) {
    const id = state.id;
    try {
      const d = await api(path('live-results', id));
      if (state?.id !== id || d.session.id !== id || d.clipId !== clip.id) return;
      if (download) csv(d.records, id, clip);
      else { showResults(d.records, true); $('live-comparison-title').focus(); }
      fail('');
    } catch (e) { fail(e.message); }
  }

  $('live-mark').onclick = () => {
    const t = choiceTime();
    if (t === null || $('live-mark').disabled) return render();
    record.marks.push(t);
    changed(record);
    save(record);
  };
  $('live-mark').onkeydown = e => {
    if (e.repeat && (e.key === ' ' || e.key === 'Enter')) e.preventDefault();
  };
  $('live-transcript-details').ontoggle = () => {
    if (record && !record.complete && !record.exposed && $('live-transcript-details').open) {
      record.exposed = true;
      changed(record);
    }
  };
  $('live-clip').onchange = () => {
    if (!teacher || multiRecording || $('live-clip').disabled) return;
    const index = clips.findIndex(c => c.id === $('live-clip').value);
    if (index >= 0 && clips[index].id !== clip.id) location.href = location.pathname + '?recording=' + index;
  };
  $('live-prepare').onclick = async () => {
    if (busy || (multiRecording && !$('live-window').reportValidity())) return;
    if (!multiRecording && $('live-clip').value !== clip.id) return;
    busy = true;
    render();
    try {
      await control(multiRecording
        ? { action: 'prepare', clipId: $('live-clip').value, postRollMs: $('live-window').valueAsNumber }
        : { action: 'prepare' });
      history.replaceState(null, '', roomURL());
      fail('');
    } catch (e) { fail(e.message); }
    finally { busy = false; render(); }
  };
  $('live-start').onclick = start;
  $('live-pause').onclick = () => {
    clearTimeout(countdown);
    audio.pause();
    anchor('paused').catch(() => {});
  };
  $('live-cancel').onclick = async () => {
    if (!confirm('Cancel this recording? Its choices will not count in the comparison.')) return;
    stopPlayback();
    try { await control({ action: 'cancel' }); } catch (e) { fail(e.message); }
  };
  $('live-release').onclick = async () => {
    try { await control({ action: 'release' }); fail(''); } catch (e) { fail(e.message); }
  };
  $('live-results').onclick = () => results();
  $('live-teacher-csv').onclick = () => results(true);
  $('live-download').onclick = () => csv([record], record.sessionId, findClip(record.clipId));
  $('live-retry').onclick = () => {
    if (!initialized) return location.reload();
    fail('');
    poll();
  };
  $('live-copy').onclick = async () => {
    const link = studentURL();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      if (link === studentURL()) text('live-copy-status', 'Student link copied. Paste it in your class chat.');
    } catch {
      $('live-link').focus();
      $('live-link').select();
      text('live-copy-status', 'Link selected. Press Command+C on Mac or Ctrl+C on Windows to copy it.');
    }
  };
  $('live-logout').onclick = async () => {
    clearTimeout(countdown);
    audio.pause();
    try {
      if (controlling && state?.status !== 'ended') await anchor('paused');
      await api('/api/teacher/logout', 'POST', {}, true);
      sessionStorage.removeItem('7a-teacher-session');
      location.replace(location.pathname);
    } catch (e) { fail(e.message); }
  };
  $('live-history').onchange = () => {
    const id = $('live-history').value;
    location.href = roomURL(id);
  };
  $('live-audio-retry').onclick = loadAudio;
  audio.addEventListener('canplay', () => {
    ready = true;
    text('live-audio-status', '');
    render();
  });
  audio.addEventListener('playing', () => anchor('running').catch(() => {}));
  audio.addEventListener('waiting', () => {
    if (!controlling || audio.ended) return;
    audio.pause();
    anchor('paused').catch(() => {});
    ready = false;
    text('live-audio-status', 'The audio is catching up. Wait a moment before you resume.');
  });
  audio.addEventListener('ended', () => {
    anchor('ended').catch(() => {});
  });
  audio.addEventListener('error', () => {
    ready = false;
    audio.pause();
    anchor('paused').catch(() => {});
    $('live-audio-retry').hidden = false;
    text('live-audio-status', 'We couldn’t load this clip. Check your connection, then choose Reload audio.');
    render();
  });
  setInterval(() => {
    if (!teacher || !controlling || state?.status !== 'running' || audio.paused) return;
    if (performance.now() - lastAck > 2000) {
      audio.pause();
      anchor('paused').catch(() => {});
      fail('Teacher connection interrupted. Playback paused. Reconnect before resuming.');
    } else anchor('running').catch(() => {});
  }, 500);
  setInterval(render, 100);
  window.addEventListener('online', () => { if (initialized) poll(); });
  window.addEventListener('pagehide', () => {
    if (teacher) audio.pause();
    else if (record && state?.status !== 'cancelled') persist(record);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && teacher && controlling && !audio.ended) {
      clearTimeout(countdown);
      audio.pause();
      anchor('paused').catch(() => {});
    }
    render();
  });

  async function init() {
    if (handoff || authError) {
      const requested = returnToTeacher();
      showSignIn();
      if (authError === 'limited') return showGitHubWait(true, requested);
      if (authError) return fail(signInError(authError));
      $('live-signin').hidden = true;
      const intro = $('live-login-info').textContent;
      text('live-login-info', 'Finishing your sign-in…');
      try {
        const d = await api('/api/teacher/exchange', 'POST', { handoff }, false);
        try {
          sessionStorage.setItem('7a-teacher-session', d.token);
          sessionStorage.removeItem(retryKey);
          // A fragment-only navigation would leave the handoff screen running.
          // Reload the clean teacher URL, then focus the tools after verification.
          history.replaceState(null, '', location.pathname + location.search + '#live-teacher-tools');
          return location.reload();
        } catch { fail(signInError('storage')); }
      } catch (error) {
        fail(signInError(error.status === 401 ? 'handoff' : 'session'));
      }
      $('live-signin').hidden = false;
      text('live-login-info', intro);
      return;
    }
    if (mode === 'teacher' && !token) {
      showSignIn();
      return showGitHubWait();
    }
    for (const c of clips) $('live-clip').append(new Option(c.title, c.id));
    if (token && mode !== 'live') {
      try {
        const d = await api('/api/teacher/session', 'GET', null, true);
        teacher = true;
        controller = crypto.randomUUID();
        text('live-identity', 'Teacher: ' + d.username);
      } catch (e) {
        showSignIn();
        if (token) return fail('We could not check your teacher session. Refresh this tab to reconnect, or sign in again below.');
        throw e;
      }
    }
    const requested = params.get('room');
    guide(teacher ? 'teacher' : 'live');
    $('live-panel').hidden = false;
    $('live-teacher-tools').hidden = !teacher;
    $('live-teacher').hidden = !teacher;
    $('live-student').hidden = $('live-prompt').hidden = $('live-personal').hidden = $('live-login').hidden = teacher;
    if (teacher) {
      $('live-teacher-details').open = true;
      if (location.hash === '#live-teacher-tools') {
        history.replaceState(null, '', location.pathname + location.search);
        $('teacher-entry').focus();
      }
      $('teacher-notices').append($('live-error'), $('live-retry'));
      $('play-notices').append($('live-status'));
    }
    if (requested && !/^[A-Z2-9]{8}$/.test(requested)) throw Error('Use the classroom link provided by your teacher.');
    try {
      room = requested || (await api('/api/current?clipId=' + encodeURIComponent(clip.id), 'GET', null, false)).code;
    } catch (error) {
      if (teacher) throw Error('You’re signed in, but we couldn’t open the classroom. Choose Reconnect and try again to get the student link.');
      throw error;
    }
    if (!teacher) {
      readOnly = await window.TRPCore.responseLock(navigator, room);
      if (readOnly) {
        text('live-status', readOnly);
        $('live-personal').hidden = true;
        $('live-prompt').hidden = true;
      } else {
        key = storage.get('9a-live-key:' + room) || crypto.randomUUID() + crypto.randomUUID();
        storage.set('9a-live-key:' + room, key);
        restorePending();
      }
    }
    poll();
  }
  init().catch(e => fail(e.message));
})();
