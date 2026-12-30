/* The room response determines whether a link can follow successive recordings. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode');
  const fragment = new URLSearchParams(location.hash.slice(1));
  const handoff = fragment.get('teacher-signin'), authError = fragment.get('teacher-error');
  let token = '';
  function guide(name) {
    for (const kind of ['entry', 'live', 'practice', 'teacher']) $(kind + '-guide').hidden = kind !== name;
    $('mode-links').hidden = name === 'entry';
    $('practice-link').hidden = name === 'practice';
  }
  if (mode === 'practice') {
    guide('practice');
    return;
  }
  try { token = sessionStorage.getItem('7a-teacher-session') || ''; } catch {}
  // Opening the catalog must not add a student to a classroom. Preserve
  // direct classroom, recording and pinned links, and existing teacher sessions.
  const direct = params.has('room') || params.has('recording') || params.has('session');
  if (!handoff && !authError && !direct && mode !== 'live' && mode !== 'teacher' && (!token || mode === 'options')) {
    guide('entry');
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
    let previous = params;
    try {
      const saved = sessionStorage.getItem('9a-return-search');
      if (saved) previous = new URLSearchParams(saved);
      sessionStorage.removeItem('9a-return-search');
    } catch {}
    for (const name of ['room', 'recording', 'session']) {
      if (previous.has(name)) target.set(name, previous.get(name));
    }
    history.replaceState(null, '', location.pathname + '?' + target);
  }
  function signInError(reason) {
    const messages = {
      unauthorized: 'This GitHub account is not authorized as a teacher. Switch to your approved GitHub account and try again.',
      configuration: 'The classroom service needs its GitHub settings checked. Contact the course team before trying again.',
      busy: 'Too many sign-in attempts. Wait 10 minutes before signing in again.',
      limited: 'GitHub has temporarily limited sign-ins. Please wait before trying again.',
      denied: 'GitHub authorization was cancelled. Sign in again when you are ready.',
      expired: 'That sign-in has expired or was already used. Start a new sign-in below.',
      cookie: 'This browser could not match the sign-in request. Allow cookies for the classroom service and try again in this tab.',
      exchange: 'The classroom service could not complete the exchange with GitHub. Start a new sign-in below.',
      profile: 'The classroom service could not read your GitHub profile. Wait a moment, then sign in again.',
      session: 'Your GitHub account was verified, but the classroom session could not start. Sign in again below.',
      storage: 'Allow session storage for this site, then sign in again in this tab.',
      handoff: 'Your one-time sign-in link expired or was interrupted. Sign in again below.'
    };
    return Object.hasOwn(messages, reason) ? messages[reason] : 'The classroom could not finish signing you in. Try signing in again below.';
  }
  function showSignIn() {
    guide('teacher');
    $('live-panel').hidden = true;
    $('live-teacher').hidden = true;
    $('live-teacher-tools').hidden = false;
    $('live-teacher-details').open = true;
    $('live-login').hidden = false;
    $('live-login').prepend($('live-error'));
    $('live-lesson').before($('live-teacher-tools'));
  }
  function fail(message) {
    text('live-error', message);
    $('live-retry').hidden = !message || stopped;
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

  function setClip(selected) {
    clip = selected;
    text('live-context', clip.title);
    $('live-clip').value = clip.id;
    $('live-progress').max = clip.duration;
    $('live-transcript-details').open = false;
    const line = document.createElement('li');
    line.textContent = clip.words.map(w => w.text).join(' ');
    $('live-transcript').replaceChildren(line);
    if (teacher) {
      ready = false;
      text('live-audio-status', 'Loading teacher audio…');
      audio.src = clip.file;
      audio.load();
    }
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
    const round = !state ? 'Waiting for the teacher' : listening ? 'Classroom listening' :
      status === 'countdown' ? 'Starting in ' + Math.max(0, Math.ceil((state.startAt - clock.now(performance.now())) / 1000)) + '…' :
      ({ ready: 'Ready to listen', paused: 'Playback paused', ended: 'Recording complete', cancelled: 'Recording cancelled' })[status];
    text('live-round', round);
    let message = !state ? 'Keep this page open for the first recording.' :
      listening ? 'Choose when you would start speaking.' :
      ({
        ready: 'Your teacher will start the recording.',
        countdown: 'Listen to the classroom speakers.',
        paused: 'Wait for the recording to resume.',
        ended: followsRoom ? 'Stay here for the next recording.' : 'This recording is finished. Open the next link your teacher shares.',
        cancelled: followsRoom ? 'This recording will not count. Stay here for the next one.' : 'This recording will not count. Open the next link your teacher shares.'
      })[status];
    if (teacher) {
      const canPrepare = !pinned && !busy && (!state || finished);
      $('live-clip').disabled = $('live-prepare').disabled = !canPrepare;
      $('live-window').disabled = !multiRecording || !canPrepare;
      text('live-prepare', multiRecording && state ? 'Prepare next recording' : 'Prepare recording');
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
      text('live-counts', state ? state.joined + ' joined, ' + state.submitted + ' submitted for this recording.' : 'No recording prepared yet.');
      if (!state) message = 'Prepare a recording, share the link, then start when students join.';
      else if (status === 'cancelled') message = 'Recording cancelled. Its choices will not count.';
      else if (waiting) message = 'Waiting for final choices…';
      else if (status === 'running') message = 'Playing through this computer’s speakers.';
      else if (status === 'ready') message = multiRecording
        ? 'Start when students have joined. The same link works for every recording.'
        : 'Share this recording’s link and start when students have joined.';
      else if (closed(state)) message = state.released ? 'Class comparison shared.' : 'Share the comparison when submissions arrive.';
    } else if (readOnly) message = readOnly;
    else if (listening) {
      if (record?.marks.length) message = 'Choice recorded. Keep listening.';
      else if (!usable) message = 'Synchronizing with the teacher…';
    }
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
    return control({ action: 'anchor', status, position, sampleAt }).catch(e => {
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
      clearTimeout(countdown);
      countdown = setTimeout(async () => {
        try { await audio.play(); }
        catch {
          await anchor('paused').catch(() => {});
          fail('Audio did not start. Press Start class listening to try again.');
        }
      }, Math.max(0, d.session.startAt - clock.now(performance.now())));
    } catch (e) { fail(e.message); }
    finally { busy = false; render(); }
  }
  function showResults(records, shared) {
    $('live-comparison').hidden = false;
    text('live-comparison-title', shared ? 'Classroom comparison' : 'Your timing choice');
    const note = shared
      ? records.filter(r => r.exposed).length + ' opened the transcript. ' +
        records.filter(r => r.late).length + ' joined after playback began.'
      : records[0].marks.length
        ? 'Your offset from the annotated turn end was ' + window.TRPCore.offset(records[0].marks[0], clip).toFixed(3) + ' seconds.'
        : 'No choice recorded for this excerpt.';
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
    if (t === null || $('live-mark').disabled) return;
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
  $('live-signin').onclick = event => {
    try { sessionStorage.setItem('9a-return-search', location.search); }
    catch {
      event.preventDefault();
      fail(signInError('storage'));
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
  audio.addEventListener('canplaythrough', () => {
    ready = true;
    text('live-audio-status', 'Teacher audio loaded.');
    render();
  });
  audio.addEventListener('playing', () => anchor('running').catch(() => {}));
  audio.addEventListener('waiting', () => {
    if (!controlling || audio.ended) return;
    audio.pause();
    anchor('paused').catch(() => {});
    text('live-audio-status', 'Audio buffered. Resume when ready.');
  });
  audio.addEventListener('ended', () => {
    anchor('ended').then(() => { controlling = false; }).catch(() => {});
  });
  audio.addEventListener('error', () => {
    ready = false;
    audio.pause();
    anchor('paused').catch(() => {});
    text('live-audio-status', 'Audio could not load. Reload the page to retry.');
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
      returnToTeacher();
      showSignIn();
      if (authError) return fail(signInError(authError));
      $('live-signin').hidden = true;
      text('live-login-info', 'Finishing your sign-in…');
      try {
        const d = await api('/api/teacher/exchange', 'POST', { handoff }, false);
        try {
          sessionStorage.setItem('7a-teacher-session', d.token);
          return location.replace(location.pathname + location.search);
        } catch { fail(signInError('storage')); }
      } catch (error) {
        fail(signInError(error.status === 401 ? 'handoff' : 'session'));
      }
      $('live-signin').hidden = false;
      text('live-login-info', 'Use your authorized GitHub teacher account to lead a classroom session.');
      return;
    }
    if (mode === 'teacher' && !token) return showSignIn();
    for (const c of clips) $('live-clip').append(new Option(c.title, c.id));
    if (token) {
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
    // Keep the listening action first. The full lesson stays visible below it.
    $('live-panel').hidden = false;
    $('live-panel').after($('live-lesson'));
    $('live-teacher-tools').hidden = !teacher;
    $('live-teacher').hidden = !teacher;
    $('live-student').hidden = $('live-prompt').hidden = $('live-personal').hidden = $('live-login').hidden = teacher;
    if (teacher) {
      $('live-teacher-details').open = true;
      $('live-panel').before($('live-teacher-tools'));
    }
    if (requested && !/^[A-Z2-9]{8}$/.test(requested)) throw Error('Use the classroom link provided by your teacher.');
    try {
      room = requested || (await api('/api/current?clipId=' + encodeURIComponent(clip.id), 'GET', null, false)).code;
    } catch (error) {
      if (teacher) throw Error('You are signed in. The room did not load. Choose Reconnect below to load the student link.');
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
