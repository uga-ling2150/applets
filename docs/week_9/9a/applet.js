(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  if (params.get('mode') !== 'practice') return;
  // Group files are local to this browser. Only open them from the teacher
  // tools entry, never on an ordinary independent listening attempt.
  const groupTools = params.get('view') === 'teacher';
  document.getElementById('practice-tools').hidden = !groupTools;
  document.getElementById('practice-panel').hidden = false;
  const clips = window.TRP_CLIPS;
  const core = window.TRPCore;
  const STORAGE = 'ling2150-9a-attempt-v1';
  const GROUP = 'ling2150-9a-group-v1';
  const $ = id => document.getElementById(id);
  const audio = $('clip-audio');
  let state = load(STORAGE);
  let imported = groupTools ? load(GROUP) : [];
  let phase = 'ready';
  let storageAvailable = true;
  let visibleCount = -1;
  let playhead, marker;
  const svgNS = 'http://www.w3.org/2000/svg';

  function load(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
  function saveAttempt() {
    storageAvailable = save(STORAGE, state);
    $('practice-storage').hidden = storageAvailable;
  }
  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  }
  function fresh() { return { version: core.VERSION, id: newId(), index: 0, marks: clips.map(() => null) }; }
  if (!core.validateSubmission(state, clips) || !Number.isInteger(state.index) ||
      state.index < 0 || state.index > clips.length) state = fresh();
  if (!Array.isArray(imported)) imported = [];
  imported = imported.filter(item => core.validateSubmission(item, clips)).slice(0, 60);

  function duration(t) { return `0:${Math.floor(t).toString().padStart(2, '0')}`; }
  function transcriptText(clip) { return clip.words.map(word => word.text).join(' '); }
  function wordCount(clip, t) { return clip.words.filter(word => word.start <= t).length; }
  function renderWords(time) {
    const clip = clips[state.index];
    if (!clip) return;
    const count = wordCount(clip, time);
    if (count === visibleCount) return;
    visibleCount = count;
    const target = $('running-transcript');
    target.replaceChildren();
    if (!count) { target.textContent = 'Listen for the speaker...'; return; }
    clip.words.slice(0, count).forEach((word, i) => {
      const span = document.createElement('span');
      span.className = 'trp-word' + (i === count - 1 ? ' current' : '');
      span.textContent = word.text;
      if (i) target.append(' ');
      target.append(span);
    });
    target.scrollTop = target.scrollHeight;
  }
  // Finish each jump immediately so a quick second key cannot get lost in
  // the browser's scroll animation or move the surrounding page instead.
  $('running-transcript').addEventListener('keydown', event => {
    if (event.key !== 'Home' && event.key !== 'End') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const box = event.currentTarget;
    if (box.scrollHeight <= box.clientHeight) return;
    event.preventDefault();
    box.scrollTo({ top: event.key === 'Home' ? 0 : box.scrollHeight, behavior: 'instant' });
  });
  function renderWave(clip) {
    const svg = $('wave'); svg.replaceChildren();
    clip.wave.forEach((amplitude, i) => {
      const rect = document.createElementNS(svgNS, 'rect');
      const height = Math.max(3, amplitude * 68);
      rect.setAttribute('x', String(i * 10 + 1));
      rect.setAttribute('y', String((80 - height) / 2));
      rect.setAttribute('width', '8'); rect.setAttribute('height', String(height));
      rect.setAttribute('fill', '#48616a'); svg.append(rect);
    });
    marker = document.createElementNS(svgNS, 'line');
    marker.setAttribute('y1', '0'); marker.setAttribute('y2', '80');
    marker.setAttribute('stroke', '#ba0c2f'); marker.setAttribute('stroke-width', '4');
    svg.append(marker);
    playhead = document.createElementNS(svgNS, 'line');
    playhead.setAttribute('y1', '0'); playhead.setAttribute('y2', '80');
    playhead.setAttribute('stroke', '#111'); playhead.setAttribute('stroke-width', '3');
    svg.append(playhead);
    updateWave(clip, 0);
  }
  function updateWave(clip, time) {
    const x = Math.min(960, Math.max(0, time / clip.duration * 960));
    playhead.setAttribute('x1', String(x)); playhead.setAttribute('x2', String(x));
    const chosen = state.marks[state.index];
    marker.style.display = chosen === null ? 'none' : '';
    if (chosen !== null) {
      const m = chosen / clip.duration * 960;
      marker.setAttribute('x1', String(m)); marker.setAttribute('x2', String(m));
    }
  }
  function renderRound() {
    if (state.index >= clips.length) return renderResults();
    const clip = clips[state.index];
    phase = 'ready';
    audio.pause();
    audio.src = clip.file;
    audio.load();
    $('listening-support').open = false;
    visibleCount = -1;
    $('round-title').textContent = `Recording ${state.index + 1} of ${clips.length}`;
    $('round-context').textContent = clip.title;
    $('visual-support').hidden = true;
    $('round-status').textContent = hasChoice() ? 'Want to hear it again?' :
      'Choose Start listening first. When the clip plays, click once when you’d start talking.';
    $('mark-status').textContent = hasChoice() ? choiceFeedback() : '';
    $('audio-error').textContent = '';
    $('full-transcript').textContent = transcriptText(clip);
    $('start').textContent = hasChoice() ? 'Replay recording' : 'Start listening';
    $('start').disabled = false;
    $('mark').disabled = true;
    $('next').hidden = true;
    $('next').textContent = state.index === clips.length - 1 ? 'See my results' : 'Next recording';
    $('play-progress').value = 0;
    $('play-progress').max = clip.duration;
    $('play-clock').textContent = `0:00 / ${duration(clip.duration)}`;
    renderWave(clip);
    renderWords(0);
    if (state.reviewed === state.index) showReview(false);
  }
  function hasChoice() { return state.marks[state.index] !== null; }
  function choiceFeedback() {
    const where = storageAvailable ? '' : ' Keep this tab open so you don’t lose your choice.';
    return 'You clicked at ' + state.marks[state.index].toFixed(2) + ' seconds. Replaying won’t change your first click.' + where;
  }
  function updatePlayback() {
    if (state.index >= clips.length) return;
    const clip = clips[state.index];
    const time = phase === 'review' ? clip.duration : audio.currentTime;
    $('play-progress').value = Math.min(time, clip.duration);
    $('play-clock').textContent = `${duration(time)} / ${duration(clip.duration)}`;
    updateWave(clip, time);
    renderWords(time);
  }

  // A fresh load of an already-finished clip must let the listener continue
  // without playing it again. Keep the review state out of exported responses.
  function showReview(focus) {
    phase = 'review';
    $('mark').disabled = true;
    $('start').disabled = false;
    $('start').textContent = 'Replay recording';
    $('next').hidden = false;
    $('visual-support').hidden = false;
    updatePlayback();
    $('round-status').textContent = hasChoice() ? 'What made you decide to jump in there?' : 'Missed your chance to click?';
    $('mark-status').textContent = hasChoice() ? choiceFeedback() :
      'Choose Replay recording and click while the clip plays. You can also move on without a click.';
    if (focus) $(hasChoice() ? 'next' : 'start').focus();
  }
  function playbackError() {
    if (state.index >= clips.length) return;
    const retrying = phase === 'loading' || phase === 'playing';
    if (state.reviewed === state.index) showReview(false);
    else {
      phase = 'error';
      $('mark').disabled = true;
      $('start').disabled = false;
      $('start').textContent = 'Retry recording';
      $('round-status').textContent = 'Playback unavailable.';
    }
    $('audio-error').textContent = 'The recording could not play. Check your connection and try again.';
    if (retrying) $('start').focus();
  }
  $('start').addEventListener('click', async () => {
    if (state.index >= clips.length) return;
    const resume = phase === 'paused' && !audio.error;
    const retry = phase === 'error' || audio.error;
    const index = state.index;
    phase = 'loading';
    $('visual-support').hidden = true;
    $('audio-error').textContent = '';
    $('start').disabled = true;
    $('next').hidden = true;
    $('round-status').textContent = 'Loading recording…';
    $('mark-status').textContent = hasChoice() ? choiceFeedback() : '';
    try {
      // Retrying a failed media resource requires a new request, not just play().
      if (retry) audio.load();
      if (!resume) audio.currentTime = 0;
      await audio.play();
    } catch {
      if (state.index === index && phase === 'loading') playbackError();
    }
  });
  audio.addEventListener('playing', () => {
    if (audio.paused || audio.ended || state.index >= clips.length) return;
    phase = 'playing';
    $('start').disabled = true;
    $('mark').disabled = hasChoice();
    $('round-status').textContent = hasChoice() ?
      'Listen again and see if you’d pick the same moment.' : 'Ready to reply? Click once, or press Space or Enter on the button.';
    if (!hasChoice()) $('mark').focus();
  });
  audio.addEventListener('waiting', () => {
    if (phase !== 'playing' || audio.ended || audio.paused) return;
    phase = 'loading';
    $('mark').disabled = true;
    $('round-status').textContent = 'The audio is catching up. You can click once it starts playing again.';
  });
  // System audio interruptions on phones otherwise leave both actions unusable.
  audio.addEventListener('pause', () => {
    if (!audio.paused || audio.ended || audio.error ||
        (phase !== 'playing' && phase !== 'loading')) return;
    phase = 'paused';
    $('mark').disabled = true;
    $('start').disabled = false;
    $('start').textContent = 'Resume listening';
    $('round-status').textContent = 'The clip paused. Choose Resume listening when you’re ready.';
    $('start').focus();
  });
  $('mark').addEventListener('keydown', event => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  });
  $('mark').addEventListener('click', () => {
    if (phase !== 'playing' || audio.paused || audio.ended || hasChoice()) return;
    state.marks[state.index] = Math.round(audio.currentTime * 100) / 100;
    updateWave(clips[state.index], audio.currentTime);
    saveAttempt();
    $('mark').disabled = true;
    $('round-status').textContent = 'Keep listening. Does the speaker keep going?';
    $('mark-status').textContent = choiceFeedback();
  });
  audio.addEventListener('timeupdate', updatePlayback);
  audio.addEventListener('ended', () => {
    if (!audio.ended || state.index >= clips.length) return;
    state.reviewed = state.index;
    saveAttempt();
    showReview(true);
  });
  audio.addEventListener('error', playbackError);
  $('next').addEventListener('click', () => {
    if (phase !== 'review') return;
    state.index++;
    delete state.reviewed;
    saveAttempt();
    if (state.index === clips.length) renderResults();
    else {
      renderRound();
      $('round-title').focus();
    }
  });

  function offsetText(value) {
    if (value === null) return 'No mark';
    if (value === 0) return 'Right at the end of the last word';
    return `${Math.abs(value).toFixed(2)} s ${value < 0 ? 'before' : 'after'} the end of the last word`;
  }
  function chart(target, submissions) {
    window.TRPCharts.render(target, submissions, clips);
  }

  function renderResults() {
    audio.pause();
    $('play-panel').hidden = true;
    $('results').hidden = false;
    const rows = $('result-rows'); rows.replaceChildren();
    clips.forEach((clip, i) => {
      const tr = document.createElement('tr');
      [ `${i + 1}. ${clip.title}`, offsetText(core.offset(state.marks[i], clip)),
        `${(clip.nextOnset - clip.turnEnd).toFixed(2)} s after the last word` ].forEach(value => {
        const td = document.createElement('td'); td.textContent = value; tr.append(td);
      });
      rows.append(tr);
    });
    chart($('individual-chart'), [state]);
    $('results-title').focus();
    renderGroup();
  }
  function download(name, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('download').addEventListener('click', () => download('ling2150-9a-choices.json', {
    version: core.VERSION, id: state.id, marks: state.marks
  }));
  $('restart').addEventListener('click', () => {
    state = fresh(); saveAttempt();
    $('results').hidden = true; $('play-panel').hidden = false; renderRound();
    $('round-title').focus();
  });
  function renderGroup() {
    if (!groupTools) return;
    // A teacher's previous practice attempt is not a class participant.
    chart($('group-chart'), imported);
  }
  if (state.index === clips.length) renderResults(); else renderRound();
  if (!groupTools) return;
  $('import').addEventListener('change', async event => {
    let accepted = 0, rejected = 0;
    for (const file of event.target.files) {
      if (file.size > 1000000 || imported.length >= 60) { rejected++; continue; }
      try {
        const item = JSON.parse(await file.text());
        if (!core.validateSubmission(item, clips) || imported.some(old => old.id === item.id)) { rejected++; continue; }
        imported.push(item); accepted++;
      } catch { rejected++; }
    }
    const stored = save(GROUP, imported); renderGroup();
    $('import-status').textContent = `${accepted} file${accepted === 1 ? '' : 's'} imported, ${rejected} rejected or already present.` +
      (stored ? '' : ' Storage unavailable. Imported files are available in this tab only.');
    event.target.value = '';
  });
  $('clear-group').addEventListener('click', () => {
    imported = [];
    const stored = save(GROUP, imported); renderGroup();
    $('import-status').textContent = stored ? 'Imported group files cleared.' :
      'Files cleared in this tab. Browser storage could not be updated.';
  });
  renderGroup();
})();
