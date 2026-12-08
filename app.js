/* soundrave — audio + graph */
(function () {
  'use strict';

  const M = window.SoundMath;
  const SPB = M.STEPS_PER_BEAT;
  const BEATS_PER_BAR = 4;
  const YMIN = -12;
  const YMAX = 12;

  // How much time the loop covers before it wraps. The formula is drawn and
  // played across these beats, so 8 bars means x runs 0 → 32 and then repeats.
  let bars = 4;
  function loopBeats() { return bars * BEATS_PER_BAR; }
  function totalSteps() { return loopBeats() * SPB; }

  const formulaEl = document.getElementById('formula');
  const errorEl = document.getElementById('error');
  const playBtn = document.getElementById('play');
  const bpmEl = document.getElementById('bpm');
  const bpmOut = document.getElementById('bpmValue');
  const swingEl = document.getElementById('swing');
  const swingOut = document.getElementById('swingValue');
  const modeEl = document.getElementById('mode');
  const scaleEl = document.getElementById('scale');
  const toneEl = document.getElementById('tone');
  const drumsEl = document.getElementById('beat');
  const noteOut = document.getElementById('noteOut');
  const freqOut = document.getElementById('freqOut');
  const cvs = document.getElementById('wave');
  const ctx = cvs.getContext('2d');
  const fldEl = document.querySelector('.fld');
  const shareBtn = document.getElementById('share');
  const recBtn = document.getElementById('rec');
  const volEl = document.getElementById('vol');
  const volOut = document.getElementById('volOut');
  const muteBtn = document.getElementById('mute');
  const moreBtn = document.getElementById('more');
  const barsEl = document.getElementById('bars');
  const savePresetBtn = document.getElementById('savePreset');
  const presetsEl = document.getElementById('presets');
  const editPresetsBtn = document.getElementById('editPresets');
  const advEl = document.getElementById('advanced');
  const punkRow = document.getElementById('punkRow');
  const punkWidthEl = document.getElementById('punkWidth');
  const punkWidthOut = document.getElementById('punkWidthOut');
  const punkTuneEl = document.getElementById('punkTune');
  const punkTuneOut = document.getElementById('punkTuneOut');
  const punkDriftEl = document.getElementById('punkDrift');
  const punkDriftOut = document.getElementById('punkDriftOut');
  const scope = document.getElementById('scope');
  const sctx = scope.getContext('2d');
  const scopeNote = document.getElementById('scopeNote');
  const themeBtn = document.getElementById('theme');

  /* ---------------- state ---------------- */

  let evalFn = null;
  let steps = [];
  let curve = [];

  // Atari punk console knobs: the monostable pulse width in ms, a tuning offset
  // in semitones, and how far the second knob drifts while it runs.
  const punk = { widthMs: 1.6, tune: 0, drift: 0.5 };

  let ac = null;
  let master = null;
  let bus = null;
  let noiseBuf = null;
  let playing = false;
  let originBeat = 0;
  let originTime = 0;
  let stepCursor = 0;
  let nextStepTime = 0;
  let schedTimer = null;
  let rafId = 0;
  let lastReadout = 0;
  let inputTimer = 0;
  let tempoTimer = 0;
  let punkVoice = null;
  let workletReady = false;
  let workletTried = false;
  let startingPlay = false;
  let shareTimer = 0;
  let recTimer = 0;

  // Output level and recording. The volume is remembered per browser, since a
  // shared link should not force someone else's speakers to a volume.
  let volume = 0.85;
  let muted = false;
  let recDest = null;
  let recorder = null;
  let recChunks = [];

  /* ---------------- theme ---------------- */

  // Canvas cannot read CSS variables on its own, so the palette is pulled out
  // of the document whenever the theme flips.
  let palette = {};

  function readPalette() {
    const cs = getComputedStyle(document.documentElement);
    const pick = function (name, fallback) {
      const v = (cs.getPropertyValue(name) || '').trim();
      return v || fallback;
    };
    palette = {
      ink: pick('--ink', '#111111'),
      muted: pick('--muted', '#76766f'),
      grid: pick('--grid', '#eeeee9'),
      gridStrong: pick('--grid-strong', '#d7d7d1'),
      faint: pick('--faint', '#d2d2cb'),
      paper: pick('--paper', '#ffffff')
    };
  }

  function isDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function syncThemeButton() {
    const dark = isDark();
    themeBtn.textContent = dark ? 'light' : 'dark';
    themeBtn.setAttribute('aria-label', 'switch to ' + (dark ? 'light' : 'dark') + ' mode');
    themeBtn.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }

  function setTheme(theme, remember) {
    document.documentElement.setAttribute('data-theme', theme);
    if (remember) {
      try { localStorage.setItem('soundrave-theme', theme); } catch (e) { /* private mode */ }
    }
    syncThemeButton();
    readPalette();
    draw(playing ? currentX() : null);
  }

  themeBtn.addEventListener('click', function () {
    setTheme(isDark() ? 'light' : 'dark', true);
  });

  // With no saved choice, keep following the system as it changes.
  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (darkQuery && darkQuery.addEventListener) {
    darkQuery.addEventListener('change', function (e) {
      let saved = null;
      try { saved = localStorage.getItem('soundrave-theme'); } catch (err) { /* private mode */ }
      if (saved) return;
      setTheme(e.matches ? 'dark' : 'light', false);
    });
  }

  /* ---------------- canvas ---------------- */

  let W = 0;
  let H = 0;
  let padL = 44;
  const padR = 14;
  const padT = 14;
  const padB = 26;

  function sizeCanvas() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = cvs.clientWidth;
    H = cvs.clientHeight;
    cvs.width = Math.max(1, Math.round(W * dpr));
    cvs.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    padL = W < 520 ? 34 : 44;
  }

  function px(x) {
    return padL + (x / loopBeats()) * (W - padL - padR);
  }

  function py(v) {
    return padT + (1 - (M.clamp(v, YMIN, YMAX) - YMIN) / (YMAX - YMIN)) * (H - padT - padB);
  }

  function valueAt(x) {
    if (!evalFn) return 0;
    const v = evalFn(x);
    return v == null ? 0 : v;
  }

  // Dot positions on the graph. Punk keeps the raw, continuous pitch.
  function pitchFor(raw) {
    const v = raw == null ? 0 : raw;
    if (modeEl.value === 'punk') return M.clamp(v, -24, 24);
    return M.quantize(v, scaleEl.value);
  }

  // Atari punk tuning: wide, non-musical range. y = 0 sits at ~220 Hz and
  // every 6 semitones of graph height doubles the frequency.
  function punkFreq(raw) {
    const v = M.clamp(raw == null ? 0 : raw, -24, 24) + punk.tune;
    return M.clamp(55 * Math.pow(2, (v + 12) / 6), 30, 4000);
  }

  function nameForHz(hz) {
    const midi = Math.round(69 + 12 * Math.log2(hz / 440));
    const pc = ((midi % 12) + 12) % 12;
    return M.NOTE_NAMES[pc] + (Math.floor(midi / 12) - 1);
  }

  // The monostable pulse width, in seconds. It drifts every couple of beats
  // like someone nudging the second knob on the console.
  function punkWidth(x) {
    const base = punk.widthMs / 1000;
    const wob = M.noise(Math.floor(x / 2));
    return M.clamp(base * (1 + punk.drift * 1.2 * wob), 0.0002, 0.02);
  }

  // What the divider actually puts out: the astable rate divided down by the
  // pulse width, because triggers during a pulse are ignored.
  function punkOutputHz(astable, width) {
    return astable / Math.max(1, Math.ceil(width * astable));
  }

  function draw(playX) {
    if (!cvs.clientWidth) return;
    if (cvs.clientWidth !== W || cvs.clientHeight !== H) sizeCanvas();

    const bottom = H - padB;
    const right = W - padR;
    const played = playX == null ? null : px(playX);

    ctx.clearRect(0, 0, W, H);

    // grid — thin out the beat lines once a long loop makes them crowded
    const beats = loopBeats();
    const beatW = (W - padL - padR) / beats;
    let gridStep = 1;
    if (beatW < 9) gridStep = 4;
    else if (beatW < 15) gridStep = 2;
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.grid;
    for (let b = gridStep; b < beats; b += gridStep) {
      const x = Math.round(px(b)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, bottom);
      ctx.stroke();
    }
    for (let v = YMIN; v <= YMAX; v += 3) {
      const y = Math.round(py(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? palette.gridStrong : palette.grid;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    }

    // axes
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL + 0.5, padT - 2);
    ctx.lineTo(padL + 0.5, bottom + 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(padL, bottom + 0.5);
    ctx.lineTo(right, bottom + 0.5);
    ctx.stroke();

    // labels
    ctx.fillStyle = palette.muted;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    [-12, 0, 12].forEach((v) => {
      ctx.fillText(v > 0 ? '+' + v : String(v), padL - 8, py(v));
    });
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const labelStep = beats / 4;
    for (let b = 0; b <= beats; b += labelStep) {
      ctx.fillText(String(b), px(b), bottom + 7);
    }

    // curve
    const path = () => {
      ctx.beginPath();
      for (let i = 0; i < curve.length; i++) {
        const p = curve[i];
        if (i === 0) ctx.moveTo(px(p.x), py(p.v));
        else ctx.lineTo(px(p.x), py(p.v));
      }
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    };

    if (played != null) {
      ctx.strokeStyle = palette.faint;
      path();
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL - 2, 0, Math.max(0, played - padL + 2), H);
      ctx.clip();
      ctx.strokeStyle = palette.ink;
      path();
      ctx.restore();
    } else {
      ctx.strokeStyle = palette.ink;
      path();
    }

    // the notes each 16th will play
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const active = played != null && px(s.x) <= played + 0.5;
      ctx.beginPath();
      ctx.arc(px(s.x), py(s.semi), 2.2, 0, Math.PI * 2);
      ctx.fillStyle = active ? palette.ink : palette.faint;
      ctx.fill();
    }

    // playhead
    if (playX != null) {
      const x = px(playX);
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(x, py(valueAt(playX)), 5, 0, Math.PI * 2);
      ctx.fillStyle = palette.ink;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = palette.paper;
      ctx.stroke();
    }

    drawScope(playX);
  }

  /* ---------------- scope ---------------- */

  let SW = 0;
  let SH = 0;

  function sizeScope() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    SW = scope.clientWidth;
    SH = scope.clientHeight;
    scope.width = Math.max(1, Math.round(SW * dpr));
    scope.height = Math.max(1, Math.round(SH * dpr));
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // A strip comparing the smooth formula with what each 16th really plays:
  // melodic snaps to the scale, punk gets divided down by the pulse width.
  function drawScope(playX) {
    if (!scope.clientWidth) return;
    if (scope.clientWidth !== SW || scope.clientHeight !== SH) sizeScope();

    sctx.clearRect(0, 0, SW, SH);
    if (!evalFn || !steps.length) {
      scopeNote.textContent = '';
      return;
    }

    const isPunk = modeEl.value === 'punk';
    const padLX = 10;
    const padRX = 10;
    const padY = 9;
    const w = SW - padLX - padRX;
    const h = SH - padY * 2;

    const rawFor = function (x) {
      const v = valueAt(x);
      return isPunk ? Math.log2(punkFreq(v)) : M.clamp(v == null ? 0 : v, YMIN, YMAX);
    };
    const playFor = function (x) {
      const v = valueAt(x);
      if (!isPunk) return M.quantize(v, scaleEl.value);
      return Math.log2(punkOutputHz(punkFreq(v), punkWidth(x)));
    };

    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < steps.length; i++) {
      const pv = playFor(steps[i].x);
      const rv = rawFor(steps[i].x);
      if (pv < lo) lo = pv;
      if (pv > hi) hi = pv;
      if (rv < lo) lo = rv;
      if (rv > hi) hi = rv;
    }
    if (!(hi > lo)) { lo -= 1; hi += 1; }
    const span = hi - lo;
    lo -= span * 0.14;
    hi += span * 0.14;

    const sx = function (x) { return padLX + (x / loopBeats()) * w; };
    const sy = function (v) { return padY + (1 - (v - lo) / (hi - lo)) * h; };

    // the formula, smooth
    const N = 240;
    sctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * loopBeats();
      const y = sy(rawFor(x));
      if (i === 0) sctx.moveTo(sx(x), y);
      else sctx.lineTo(sx(x), y);
    }
    sctx.strokeStyle = palette.faint;
    sctx.lineWidth = 1.4;
    sctx.lineJoin = 'round';
    sctx.stroke();

    // what gets played, held for a 16th each
    const stepW = 1 / SPB;
    sctx.beginPath();
    for (let i = 0; i < steps.length; i++) {
      const y = sy(playFor(i / SPB));
      const x0 = sx(i * stepW);
      const x1 = sx((i + 1) * stepW);
      if (i === 0) sctx.moveTo(x0, y);
      else sctx.lineTo(x0, y);
      sctx.lineTo(x1, y);
    }
    sctx.strokeStyle = palette.ink;
    sctx.lineWidth = 1.8;
    sctx.stroke();

    if (playX != null) {
      const x = sx(playX);
      sctx.save();
      sctx.globalAlpha = 0.28;
      sctx.strokeStyle = palette.ink;
      sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.moveTo(x, 2);
      sctx.lineTo(x, SH - 2);
      sctx.stroke();
      sctx.restore();
    }

    scopeNote.textContent = isPunk ? 'divided pulses' : 'snapped to ' + scaleEl.value;
  }

  /* ---------------- formula ---------------- */

  function setError(msg) {
    if (msg) {
      errorEl.hidden = false;
      errorEl.textContent = msg;
      fldEl.classList.add('bad');
    } else {
      errorEl.hidden = true;
      errorEl.textContent = '';
      fldEl.classList.remove('bad');
    }
  }

  function editDistance(a, b) {
    const row = [];
    for (let j = 0; j <= b.length; j++) row[j] = j;
    for (let i = 1; i <= a.length; i++) {
      let diag = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const prev = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diag + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
        diag = prev;
      }
    }
    return row[b.length];
  }

  // Find the word the formula got wrong and the closest name that exists, so a
  // typo answers itself instead of pointing at a cheat sheet.
  function suggestName(src) {
    const names = M.NAMES || [];
    const words = String(src || '').match(/[A-Za-z_][A-Za-z_0-9]*/g) || [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      if (word === 'x' || names.indexOf(word) >= 0) continue;
      let best = null;
      let bestD = 3;
      for (let j = 0; j < names.length; j++) {
        const d = editDistance(word.toLowerCase(), names[j].toLowerCase());
        if (d < bestD) {
          bestD = d;
          best = names[j];
        }
      }
      if (best) return { word: word, guess: best };
    }
    return null;
  }

  function friendly(err, src) {
    const msg = String((err && err.message) || '');
    if (msg === 'empty') return 'write a formula first — try sin(x * 2) * 6';
    if (msg === 'not allowed') return 'that is not math — stick to numbers, x, and the functions in the cheat sheet';
    if (msg === 'too long') return 'that formula is a bit too long';
    if (msg === 'not a number') return 'that formula has to give a number — try adding something with x, like sin(x) * 6';
    if (msg === 'unknown') {
      const tip = suggestName(src);
      if (tip) return 'nothing is called ' + tip.word + ' here — did you mean ' + tip.guess + '?';
      return 'unknown name — check the cheat sheet, or tap a card below to start from something that works';
    }
    return 'hmm, that did not parse — check your parentheses and operators';
  }

  function refresh() {
    steps = [];
    const total = totalSteps();
    for (let i = 0; i < total; i++) {
      const x = i / SPB;
      steps.push({ x: x, semi: pitchFor(valueAt(x)) });
    }

    curve = [];
    const N = 720;
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * loopBeats();
      curve.push({ x: x, v: valueAt(x) });
    }

    draw(playing ? currentX() : null);
  }

  function applyFormula() {
    try {
      evalFn = M.compile(formulaEl.value);
      setError('');
      refresh();
      writeHash();
    } catch (err) {
      evalFn = null;
      if (playing) stopPlay();
      setError(friendly(err, formulaEl.value));
      refresh();
    }
  }

  /* ---------------- audio ---------------- */

  const TONES = {
    soft: { types: ['triangle'], detune: 0, gain: 1, cutoff: 8, q: 1.4 },
    saw: { types: ['sawtooth', 'sawtooth'], detune: 9, gain: 0.55, cutoff: 6, q: 2.5 },
    square: { types: ['square', 'square'], detune: -8, gain: 0.42, cutoff: 5, q: 2 },
    sine: { types: ['sine'], detune: 0, gain: 1.1, cutoff: 12, q: 0.7 }
  };

  function initAudio() {
    if (ac) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ac = new AC();
    master = ac.createGain();
    master.gain.value = levelNow();

    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;

    master.connect(comp);
    comp.connect(ac.destination);
    bus = comp;

    noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.25), ac.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /* ---------------- volume & mute ---------------- */

  function levelNow() {
    const g = muted ? 0 : volume;
    return g <= 0 ? 0.0001 : g;
  }

  function pushLevel(soft) {
    if (!ac || !master) return;
    const now = ac.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(levelNow(), now, soft ? 0.02 : 0.001);
  }

  function readVolume() {
    volume = M.clamp(Number(volEl.value) / 100, 0, 1);
    volOut.textContent = String(Math.round(volume * 100));
  }

  function syncMute() {
    muteBtn.textContent = muted ? 'unmute' : 'mute';
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    muteBtn.setAttribute('aria-label', muted ? 'unmute audio' : 'mute audio');
    muteBtn.classList.toggle('on', muted);
  }

  function saveAudioPrefs() {
    try {
      localStorage.setItem('soundrave-vol', volEl.value);
      localStorage.setItem('soundrave-mute', muted ? '1' : '0');
    } catch (e) { /* private mode */ }
  }

  function loadAudioPrefs() {
    let v = null;
    let m = null;
    try {
      v = localStorage.getItem('soundrave-vol');
      m = localStorage.getItem('soundrave-mute');
    } catch (e) { /* private mode */ }
    const n = Number(v);
    if (v !== null && Number.isFinite(n)) volEl.value = String(M.clamp(Math.round(n), 0, 100));
    muted = m === '1';
    readVolume();
    syncMute();
  }

  volEl.addEventListener('input', function () {
    readVolume();
    if (muted && volume > 0) { muted = false; syncMute(); }
    pushLevel(true);
    saveAudioPrefs();
  });

  muteBtn.addEventListener('click', function () {
    muted = !muted;
    syncMute();
    pushLevel(true);
    saveAudioPrefs();
  });

  /* ---------------- recording ---------------- */

  function recorderType() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    for (let i = 0; i < types.length; i++) {
      if (MediaRecorder.isTypeSupported(types[i])) return types[i];
    }
    return '';
  }

  function flashRec(text) {
    clearTimeout(recTimer);
    recBtn.textContent = text;
    recBtn.classList.remove('rec');
    recTimer = setTimeout(function () { recBtn.textContent = 'record'; }, 1700);
  }

  function slugFor(text) {
    const s = String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    return s || 'wave';
  }

  function startRecorder() {
    if (!ac || !bus || !window.MediaRecorder) return false;
    if (!recDest) {
      recDest = ac.createMediaStreamDestination();
      bus.connect(recDest);
    }

    const type = recorderType();
    let rec;
    try {
      rec = new MediaRecorder(recDest.stream, type ? { mimeType: type } : undefined);
    } catch (e) {
      return false;
    }

    recChunks = [];
    rec.ondataavailable = function (e) {
      if (e.data && e.data.size) recChunks.push(e.data);
    };
    rec.onstop = finishRecording;
    rec.start(250);

    recorder = rec;
    clearTimeout(recTimer);
    recBtn.textContent = 'stop rec';
    recBtn.classList.add('rec');
    return true;
  }

  // The recorder listens to the same post-compressor signal you hear, so the
  // file comes out at the volume and mix of the moment.
  function finishRecording() {
    const type = (recorder && recorder.mimeType) || 'audio/webm';
    const blob = new Blob(recChunks, { type: type });
    recChunks = [];
    recorder = null;

    if (!blob.size) {
      flashRec('nothing recorded');
      return;
    }

    const ext = /ogg/.test(type) ? 'ogg' : 'webm';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'soundrave-' + slugFor(formulaEl.value) + '.' + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    flashRec('saved');
  }

  async function toggleRecord() {
    if (recorder && recorder.state === 'recording') {
      recorder.stop();
      return;
    }
    if (!playing) {
      await startPlay();
      if (!playing) return;
    }
    if (!startRecorder()) flashRec('cannot record');
  }

  recBtn.addEventListener('click', toggleRecord);

  if (window.MediaRecorder) recBtn.hidden = false;

  /* Atari punk voice: the real two-555 stepped tone generator lives in
     punk-worklet.js. If the worklet cannot load, a plain square stands in. */
  function prepareWorklet() {
    if (workletTried || !ac || !ac.audioWorklet) return Promise.resolve(workletReady);
    workletTried = true;
    return ac.audioWorklet.addModule('punk-worklet.js?v=19')
      .then(function () { workletReady = true; return true; })
      .catch(function () { workletReady = false; return false; });
  }

  function createPunkVoice(when, astable, width) {
    if (!workletReady) {
      createPunkFallback(when, punkOutputHz(astable, width));
      return;
    }

    const node = new AudioWorkletNode(ac, 'apc', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1]
    });

    const hp = ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 80;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 9000;

    node.connect(hp);
    hp.connect(lp);
    lp.connect(master);

    const level = node.parameters.get('level');
    level.setValueAtTime(0, when);
    level.linearRampToValueAtTime(0.14, when + 0.02);
    node.parameters.get('freq').setValueAtTime(astable, when);
    node.parameters.get('width').setValueAtTime(width, when);

    punkVoice = { node: node, level: level };
  }

  function createPunkFallback(when, hz) {
    const osc = ac.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(hz, when);
    const amp = ac.createGain();
    amp.gain.setValueAtTime(0.0001, when);
    amp.gain.linearRampToValueAtTime(0.05, when + 0.02);
    osc.connect(amp);
    amp.connect(master);
    osc.start(when);
    punkVoice = { osc: osc, amp: amp };
  }

  function schedulePunk(astable, when, x) {
    const width = punkWidth(x);
    if (!punkVoice) createPunkVoice(when, astable, width);

    if (punkVoice && punkVoice.node) {
      punkVoice.node.parameters.get('freq').setValueAtTime(astable, when);
      punkVoice.node.parameters.get('width').setValueAtTime(width, when);
    } else if (punkVoice && punkVoice.osc) {
      punkVoice.osc.frequency.setValueAtTime(punkOutputHz(astable, width), when);
    }
  }

  function killPunkVoice() {
    if (!punkVoice) return;
    const voice = punkVoice;
    punkVoice = null;
    if (!ac) return;
    const now = ac.currentTime;

    if (voice.node) {
      try {
        voice.level.cancelScheduledValues(now);
        voice.level.setValueAtTime(Math.max(0, voice.level.value), now);
        voice.level.linearRampToValueAtTime(0, now + 0.02);
      } catch (e) { /* already stopped */ }
      setTimeout(function () {
        try { voice.node.disconnect(); } catch (e) { /* gone */ }
      }, 160);
    }

    if (voice.osc) {
      try {
        voice.amp.gain.cancelScheduledValues(now);
        voice.amp.gain.setValueAtTime(Math.max(0.0001, voice.amp.gain.value), now);
        voice.amp.gain.linearRampToValueAtTime(0.0001, now + 0.02);
        voice.osc.stop(now + 0.06);
      } catch (e) { /* already stopped */ }
    }
  }

  function playVoice(freq, when, dur) {
    const tone = TONES[toneEl.value] || TONES.soft;

    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = tone.q;
    filter.frequency.setValueAtTime(M.clamp(freq * tone.cutoff, 500, 9000), when);

    const amp = ac.createGain();
    const peak = Math.max(0.004, 0.2 * tone.gain);
    amp.gain.setValueAtTime(0.0001, when);
    amp.gain.exponentialRampToValueAtTime(peak, when + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.14, Math.min(1, dur * 2.4)));

    filter.connect(amp);
    amp.connect(master);

    const stopAt = when + Math.max(0.2, dur * 2.6);
    tone.types.forEach((type, i) => {
      const osc = ac.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, when);
      if (i > 0 && tone.detune) osc.detune.setValueAtTime(tone.detune, when);
      osc.connect(filter);
      osc.start(when);
      osc.stop(stopAt);
    });
  }

  function playKick(when, vel) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, when);
    osc.frequency.exponentialRampToValueAtTime(44, when + 0.11);
    g.gain.setValueAtTime(0.45 * vel, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.26);
    osc.connect(g);
    g.connect(master);
    osc.start(when);
    osc.stop(when + 0.3);
  }

  function playHat(when, vel) {
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.05 * vel, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
    src.connect(hp);
    hp.connect(g);
    g.connect(master);
    src.start(when);
    src.stop(when + 0.06);
  }

  function playSnare(when, vel) {
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.8;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.13 * vel, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(when);
    src.stop(when + 0.14);
  }

  function scheduleStep(step, when) {
    const dur = 60 / Number(bpmEl.value) / SPB;
    const loop = loopBeats();
    const x = (((step / SPB) % loop) + loop) % loop;
    const raw = valueAt(x);

    if (modeEl.value === 'punk') {
      schedulePunk(punkFreq(raw), when, x);
      return;
    }

    playVoice(M.noteFor(M.quantize(raw, scaleEl.value)).freq, when, dur);

    if (drumsEl.checked) {
      const total = totalSteps();
      const s = ((step % total) + total) % total;
      if (s % 4 === 0) playKick(when, s % 16 === 0 ? 1 : 0.85);
      if (s % 4 === 2) playHat(when, s % 8 === 2 ? 1 : 0.7);
      if (s % 16 === 4 || s % 16 === 12) playSnare(when, 1);
    }
  }

  // Swing holds back every second 16th. At 100 the pair lands on the 2/3
  // of the beat that a shuffled triplet would use, so it is a full shuffle.
  function swingBeats() {
    return (1 / SPB) * (M.clamp(Number(swingEl.value), 0, 100) / 100) / 3;
  }

  function stepBeats(n) {
    return n / SPB + (Math.abs(n % 2) === 1 ? swingBeats() : 0);
  }

  function scheduleAhead() {
    if (!playing || !ac) return;
    const horizon = ac.currentTime + 0.14;
    const secPerBeat = 60 / Number(bpmEl.value);
    let guard = 0;
    while (nextStepTime < horizon && guard++ < 256) {
      scheduleStep(stepCursor, nextStepTime);
      stepCursor += 1;
      nextStepTime = originTime + stepBeats(stepCursor) * secPerBeat;
    }
  }

  function currentX() {
    if (!playing || !ac) return null;
    if (ac.currentTime < originTime) return 0;
    const beat = originBeat + (ac.currentTime - originTime) * (Number(bpmEl.value) / 60);
    const loop = loopBeats();
    return ((beat % loop) + loop) % loop;
  }

  async function startPlay() {
    if (playing || startingPlay) return;
    if (!evalFn) {
      applyFormula();
      if (!evalFn) return;
    }
    startingPlay = true;
    try {
      initAudio();
      if (ac.state === 'suspended') ac.resume();
      await prepareWorklet();

      const now = ac.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(levelNow(), now);

      playing = true;
      originBeat = 0;
      originTime = now + 0.08;
      stepCursor = 0;
      nextStepTime = originTime;

      playBtn.textContent = '\u25A0 stop';
      playBtn.classList.add('playing');

      clearInterval(schedTimer);
      schedTimer = setInterval(scheduleAhead, 25);
      scheduleAhead();

      cancelAnimationFrame(rafId);
      drawLoop();
    } catch (e) {
      playing = false;
      playBtn.textContent = '\u25B6 play';
      playBtn.classList.remove('playing');
      clearInterval(schedTimer);
      schedTimer = null;
    } finally {
      startingPlay = false;
    }
  }

  function stopPlay() {
    playing = false;
    if (recorder && recorder.state === 'recording') recorder.stop();
    killPunkVoice();
    clearInterval(schedTimer);
    schedTimer = null;
    cancelAnimationFrame(rafId);
    rafId = 0;

    if (ac && master) {
      const now = ac.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0.0001, now + 0.04);
    }

    playBtn.textContent = '\u25B6 play';
    playBtn.classList.remove('playing');
    noteOut.textContent = '\u2014';
    freqOut.textContent = '';
    draw(null);
  }

  function restartTempo() {
    if (!playing || !ac) return;
    const bpm = Number(bpmEl.value);
    const beat = originBeat + (ac.currentTime - originTime) * (bpm / 60);
    const loop = loopBeats();
    const b = ((beat % loop) + loop) % loop;

    clearInterval(schedTimer);
    originBeat = b;
    originTime = ac.currentTime + 0.05;
    stepCursor = Math.ceil(b * SPB);
    nextStepTime = originTime + Math.max(0, stepBeats(stepCursor) - b) * (60 / bpm);
    schedTimer = setInterval(scheduleAhead, 25);
    scheduleAhead();
  }

  function updateReadout(x) {
    if (!evalFn) {
      noteOut.textContent = '\u2014';
      freqOut.textContent = '';
      return;
    }
    const stepIdx = Math.floor((x + 1e-9) * SPB);
    const sx = (stepIdx / SPB) % loopBeats();
    const raw = valueAt(sx);

    if (modeEl.value === 'punk') {
      const astable = punkFreq(raw);
      const hz = punkOutputHz(astable, punkWidth(sx));
      noteOut.textContent = nameForHz(hz);
      freqOut.textContent = Math.round(hz) + ' Hz';
      return;
    }

    const info = M.noteFor(M.quantize(raw, scaleEl.value));
    noteOut.textContent = info.name;
    freqOut.textContent = info.freq.toFixed(1) + ' Hz';
  }

  function drawLoop() {
    if (!playing) return;
    const x = currentX();
    draw(x);
    const now = performance.now();
    if (now - lastReadout > 55) {
      lastReadout = now;
      updateReadout(x);
    }
    rafId = requestAnimationFrame(drawLoop);
  }

  /* ---------------- controls ---------------- */

  Object.keys(M.SCALES).forEach((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    scaleEl.appendChild(opt);
  });
  scaleEl.value = 'minor pentatonic';

  Object.keys(TONES).forEach((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    toneEl.appendChild(opt);
  });
  toneEl.value = 'saw';

  // Options are in the HTML; only add them if a stripped-down page has none.
  if (!modeEl.options.length) {
    [['melodic', 'melodic'], ['punk', 'atari punk']].forEach((pair) => {
      const opt = document.createElement('option');
      opt.value = pair[0];
      opt.textContent = pair[1];
      modeEl.appendChild(opt);
    });
  }
  if (!modeEl.value) modeEl.value = 'melodic';

  function syncMode() {
    const isPunk = modeEl.value === 'punk';
    scaleEl.disabled = isPunk;
    toneEl.disabled = isPunk;
    drumsEl.disabled = isPunk;
    scaleEl.closest('.ctrl').classList.toggle('off', isPunk);
    toneEl.closest('.ctrl').classList.toggle('off', isPunk);
    drumsEl.closest('.check').classList.toggle('off', isPunk);
    punkRow.hidden = !isPunk;
    if (isPunk) prepareWorklet();
    else killPunkVoice();
    if (evalFn) refresh();
  }

  /* ---------------- more options ---------------- */

  // The first row is the whole instrument for a new visitor; everything that
  // changes the sound lives one click away.
  function setAdvanced(open) {
    advEl.hidden = !open;
    moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    moreBtn.textContent = open ? 'fewer options' : 'more options';
  }

  moreBtn.addEventListener('click', function () {
    setAdvanced(advEl.hidden);
  });

  /* ---------------- punk knobs ---------------- */

  function readPunkControls() {
    punk.widthMs = Number(punkWidthEl.value);
    punk.tune = Number(punkTuneEl.value);
    punk.drift = Number(punkDriftEl.value) / 100;
    punkWidthOut.textContent = punk.widthMs.toFixed(1);
    punkTuneOut.textContent = (punk.tune > 0 ? '+' : '') + punk.tune;
    punkDriftOut.textContent = punkDriftEl.value;
  }

  function applyPunkNow() {
    readPunkControls();
    if (evalFn) refresh();
    if (!playing || !punkVoice || !punkVoice.node || !ac) return;
    const x = currentX() == null ? 0 : currentX();
    const now = ac.currentTime;
    punkVoice.node.parameters.get('freq').setValueAtTime(punkFreq(valueAt(x)), now);
    punkVoice.node.parameters.get('width').setValueAtTime(punkWidth(x), now);
    updateReadout(x);
  }

  [punkWidthEl, punkTuneEl, punkDriftEl].forEach(function (el) {
    el.addEventListener('input', function () {
      applyPunkNow();
      writeHash();
    });
  });

  /* ---------------- shareable links ---------------- */

  function writeHash() {
    const p = new URLSearchParams();
    p.set('f', formulaEl.value);
    p.set('mode', modeEl.value);
    p.set('bpm', bpmEl.value);
    p.set('swing', swingEl.value);
    p.set('bars', String(bars));
    p.set('scale', scaleEl.value);
    if (modeEl.value === 'punk') {
      p.set('pw', punk.widthMs.toFixed(1));
      p.set('pt', String(punk.tune));
      p.set('pd', punkDriftEl.value);
    }
    try {
      history.replaceState(null, '', '#' + p.toString());
    } catch (e) { /* file:// or a locked-down browser */ }
  }

  function readHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return;

    let p;
    try {
      p = new URLSearchParams(h);
    } catch (e) {
      return;
    }

    const f = p.get('f');
    if (f) formulaEl.value = f;

    const m = p.get('mode');
    if (m === 'melodic' || m === 'punk') modeEl.value = m;

    const b = Math.round(Number(p.get('bpm')));
    if (b >= 60 && b <= 180) {
      bpmEl.value = String(b);
      bpmOut.textContent = String(b);
    }

    const sc = p.get('scale');
    if (sc && M.SCALES[sc]) scaleEl.value = sc;

    const sw = Math.round(Number(p.get('swing')));
    if (p.get('swing') !== null && Number.isFinite(sw)) {
      swingEl.value = String(M.clamp(sw, 0, 100));
      swingOut.textContent = swingEl.value;
    }

    const pw = Number(p.get('pw'));
    if (p.get('pw') !== null && Number.isFinite(pw)) {
      punkWidthEl.value = String(M.clamp(pw, 0.4, 4).toFixed(1));
    }
    const pt = Number(p.get('pt'));
    if (p.get('pt') !== null && Number.isFinite(pt)) {
      punkTuneEl.value = String(M.clamp(Math.round(pt), -12, 12));
    }
    const pd = Number(p.get('pd'));
    if (p.get('pd') !== null && Number.isFinite(pd)) {
      punkDriftEl.value = String(M.clamp(Math.round(pd), 0, 100));
    }
    const br = Math.round(Number(p.get('bars')));
    if (p.get('bars') !== null && [1, 2, 4, 8].indexOf(br) >= 0) bars = br;

    readPunkControls();

    // A link that carries punk knobs should show them.
    if (modeEl.value === 'punk' && (p.get('pw') !== null || p.get('pt') !== null || p.get('pd') !== null)) {
      setAdvanced(true);
    }
  }

  function copyLink() {
    writeHash();
    const link = location.href;

    const done = function (ok) {
      shareBtn.textContent = ok ? 'link copied' : 'copy failed';
      shareBtn.classList.toggle('copied', ok);
      clearTimeout(shareTimer);
      shareTimer = setTimeout(function () {
        shareBtn.textContent = 'share';
        shareBtn.classList.remove('copied');
      }, 1600);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () { done(true); }, function () { legacyCopy(link, done); });
    } else {
      legacyCopy(link, done);
    }
  }

  function legacyCopy(text, done) {
    let ok = false;
    try {
      const t = document.createElement('textarea');
      t.value = text;
      t.setAttribute('readonly', '');
      t.style.position = 'fixed';
      t.style.top = '-1000px';
      document.body.appendChild(t);
      t.select();
      ok = document.execCommand('copy');
      document.body.removeChild(t);
    } catch (e) {
      ok = false;
    }
    done(ok);
  }

  shareBtn.addEventListener('click', copyLink);

  modeEl.addEventListener('change', function () {
    syncMode();
    writeHash();
  });

  playBtn.addEventListener('click', () => {
    if (playing) stopPlay();
    else startPlay();
  });

  formulaEl.addEventListener('input', () => {
    clearTimeout(inputTimer);
    inputTimer = setTimeout(applyFormula, 260);
  });

  formulaEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(inputTimer);
    applyFormula();
    if (!evalFn) {
      if (playing) stopPlay();
    } else if (!playing) {
      startPlay();
    }
  });

  swingEl.addEventListener('input', () => {
    swingOut.textContent = swingEl.value;
    clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => {
      if (playing) restartTempo();
    }, 140);
    writeHash();
  });

  bpmEl.addEventListener('input', () => {
    bpmOut.textContent = bpmEl.value;
    clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => {
      if (playing) restartTempo();
    }, 140);
    writeHash();
  });

  // Bars set the loop length, so the graph rescales and a running loop restarts
  // at the same point in the new, shorter or longer phrase.
  barsEl.addEventListener('change', function () {
    bars = M.clamp(Math.round(Number(barsEl.value)) || 4, 1, 16);
    barsEl.value = String(bars);
    if (evalFn) refresh();
    if (playing) restartTempo();
    writeHash();
  });

  scaleEl.addEventListener('change', () => {
    if (evalFn) refresh();
    writeHash();
  });

  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' && e.key !== ' ') return;
    const t = e.target;
    if (t && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName)) return;
    e.preventDefault();
    if (playing) stopPlay();
    else startPlay();
  });

  window.addEventListener('resize', () => {
    sizeCanvas();
    sizeScope();
    draw(playing ? currentX() : null);
  });

  /* ---------------- saved presets ---------------- */

  const PRESET_KEY = 'soundrave-presets';
  const PRESET_MAX = 12;
  let presets = [];
  let presetTimer = 0;
  let editing = false;
  let drag = null;
  let draggedAt = 0;
  let renameStop = null;

  function presetLabel(f) {
    const s = String(f || '').replace(/\s+/g, ' ').trim();
    return s.length > 18 ? s.slice(0, 17) + '\u2026' : s;
  }

  function presetName(p) {
    const n = typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim() : '';
    return n || presetLabel(p.f);
  }

  // The name is cosmetic, so it is left out of the comparison.
  function presetKey(p) {
    return JSON.stringify([p.f, p.mode, p.bpm, Number(p.sw) || 0, p.bars, p.scale, p.tone, p.drums, p.pw, p.pt, p.pd]);
  }

  function currentPreset() {
    return {
      name: presetLabel(formulaEl.value),
      f: formulaEl.value,
      mode: modeEl.value,
      bpm: Number(bpmEl.value),
      sw: Number(swingEl.value),
      bars: bars,
      scale: scaleEl.value,
      tone: toneEl.value,
      drums: !!drumsEl.checked,
      pw: punk.widthMs,
      pt: punk.tune,
      pd: Math.round(punk.drift * 100)
    };
  }

  function readPresets() {
    let raw = null;
    try {
      raw = JSON.parse(localStorage.getItem(PRESET_KEY) || '[]');
    } catch (e) { /* private mode, or something else wrote junk */ }
    presets = Array.isArray(raw)
      ? raw.filter(function (p) {
          return p && typeof p.f === 'string' && p.f.length <= 500 && typeof p.mode === 'string';
        }).slice(0, PRESET_MAX)
      : [];
  }

  function writePresets() {
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(presets));
    } catch (e) { /* storage full or private mode */ }
  }

  function flashSave(text) {
    clearTimeout(presetTimer);
    savePresetBtn.textContent = text;
    presetTimer = setTimeout(function () { savePresetBtn.textContent = 'save this setup'; }, 1600);
  }

  // Chips carry their preset, so the array can be rebuilt from whatever
  // order a drag left behind without re-rendering mid-gesture.
  function syncFromDom() {
    const items = [];
    Array.prototype.forEach.call(presetsEl.querySelectorAll('.preset'), function (chip) {
      if (chip.__preset) items.push(chip.__preset);
    });
    if (items.length === presets.length) presets = items;
  }

  function startDrag(chip, p, ev) {
    if (ev.button !== 0) return;
    if (ev.target.closest('.preset-del')) return;
    const fromGrip = !!ev.target.closest('.preset-grip');
    // Touch drags start on the grip only, so a swipe over a chip still scrolls.
    if (ev.pointerType === 'touch' && !fromGrip) return;
    syncFromDom();
    drag = { chip: chip, id: ev.pointerId, x: ev.clientX, y: ev.clientY, active: false };
    if (fromGrip && ev.cancelable) ev.preventDefault();
  }

  function placeDragged(chip, x, y) {
    const others = Array.prototype.filter.call(presetsEl.children, function (c) { return c !== chip; });
    let nearest = null;
    let best = Infinity;
    others.forEach(function (c) {
      const r = c.getBoundingClientRect();
      const dx = x - (r.left + r.width / 2);
      const dy = y - (r.top + r.height / 2);
      const d = dx * dx + dy * dy;
      if (d < best) { best = d; nearest = { chip: c, dx: dx, dy: dy }; }
    });
    if (!nearest) return;
    const after = Math.abs(nearest.dx) > Math.abs(nearest.dy) ? nearest.dx > 0 : nearest.dy > 0;
    const target = nearest.chip;
    if (after) {
      if (chip.previousElementSibling !== target) target.after(chip);
    } else if (chip.nextElementSibling !== target) {
      target.before(chip);
    }
  }

  function endDrag(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    const chip = drag.chip;
    const moved = drag.active;
    drag = null;
    chip.classList.remove('dragging');
    document.body.classList.remove('preset-dragging');
    if (!moved) return;
    draggedAt = Date.now();
    syncFromDom();
    writePresets();
  }

  function movePreset(p, dir) {
    const at = presets.indexOf(p);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= presets.length) return;
    presets.splice(to, 0, presets.splice(at, 1)[0]);
    writePresets();
    renderPresets();
    const chip = presetsEl.children[to];
    const grip = chip && chip.querySelector('.preset-grip');
    if (grip) grip.focus();
  }

  function beginRename(chip, p, nameBtn) {
    // Never leave two name fields open at once.
    if (renameStop) renameStop(true, false);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'preset-input';
    input.value = presetName(p);
    input.maxLength = 28;
    input.setAttribute('aria-label', 'preset name');
    chip.replaceChild(input, nameBtn);
    input.focus();
    input.select();

    let settled = false;
    // Swap the field back for the chip button rather than re-rendering the
    // row, so a click on the neighbouring arrows is not swallowed by the blur.
    function finish(keep, refocus) {
      if (settled) return;
      settled = true;
      if (renameStop === finish) renameStop = null;
      if (keep) {
        const v = input.value.replace(/\s+/g, ' ').trim().slice(0, 28);
        if (v) p.name = v;
        else delete p.name;
        writePresets();
      }
      chip.replaceChild(nameBtn, input);
      nameBtn.textContent = presetName(p);
      nameBtn.title = 'rename ' + presetName(p);
      const del = chip.querySelector('.preset-del');
      if (del) del.setAttribute('aria-label', 'delete preset ' + presetName(p));
      if (refocus) nameBtn.focus();
    }

    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true, true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); finish(false, true); }
    });
    input.addEventListener('blur', function () { finish(true, false); });
    renameStop = finish;
  }

  function renderPresets() {
    presetsEl.textContent = '';
    if (presets.length === 0) editing = false;
    presetsEl.hidden = presets.length === 0;
    editPresetsBtn.hidden = presets.length === 0;
    editPresetsBtn.textContent = editing ? 'done' : 'edit presets';
    presetsEl.classList.toggle('editing', editing);
    editPresetsBtn.setAttribute('aria-pressed', editing ? 'true' : 'false');

    presets.forEach(function (p) {
      const chip = document.createElement('span');
      chip.className = 'preset';

      chip.__preset = p;

      if (editing) {
        const grip = document.createElement('button');
        grip.type = 'button';
        grip.className = 'preset-grip';
        grip.textContent = '\u283F';
        grip.title = 'drag to reorder';
        grip.setAttribute('aria-label', 'drag to reorder ' + presetName(p) + '; arrow keys also move it');
        grip.addEventListener('keydown', function (ev) {
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') { ev.preventDefault(); movePreset(p, -1); }
          else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') { ev.preventDefault(); movePreset(p, 1); }
        });
        chip.appendChild(grip);
        chip.addEventListener('pointerdown', function (ev) { startDrag(chip, p, ev); });
      }

      const load = document.createElement('button');
      load.type = 'button';
      load.className = editing ? 'preset-load preset-name' : 'preset-load';
      load.textContent = presetName(p);
      load.title = editing ? 'rename ' + presetName(p) : p.f;
      load.addEventListener('click', function () {
        if (Date.now() - draggedAt < 250) return;
        if (editing) beginRename(chip, p, load);
        else applyPreset(p);
      });
      chip.appendChild(load);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'preset-del';
      del.textContent = '\u00D7';
      del.setAttribute('aria-label', 'delete preset ' + presetName(p));
      del.addEventListener('click', function () {
        const at = presets.indexOf(p);
        if (at >= 0) presets.splice(at, 1);
        writePresets();
        renderPresets();
      });
      chip.appendChild(del);

      presetsEl.appendChild(chip);
    });
  }

  function applyPreset(p) {
    formulaEl.value = p.f;
    modeEl.value = p.mode === 'punk' ? 'punk' : 'melodic';

    const bpm = Math.round(Number(p.bpm));
    if (bpm >= 60 && bpm <= 180) {
      bpmEl.value = String(bpm);
      bpmOut.textContent = String(bpm);
    }

    const sw = Number(p.sw);
    swingEl.value = String(M.clamp(Math.round(Number.isFinite(sw) ? sw : 0), 0, 100));
    swingOut.textContent = swingEl.value;

    const b = Number(p.bars);
    bars = [1, 2, 4, 8].indexOf(b) >= 0 ? b : 4;
    barsEl.value = String(bars);

    if (M.SCALES[p.scale]) scaleEl.value = p.scale;
    if (TONES[p.tone]) toneEl.value = p.tone;
    drumsEl.checked = p.drums !== false;

    const pw = Number(p.pw);
    const pt = Number(p.pt);
    const pd = Number(p.pd);
    punkWidthEl.value = String(M.clamp(Number.isFinite(pw) ? pw : 1.6, 0.4, 4).toFixed(1));
    punkTuneEl.value = String(M.clamp(Math.round(Number.isFinite(pt) ? pt : 0), -12, 12));
    punkDriftEl.value = String(M.clamp(Math.round(Number.isFinite(pd) ? pd : 50), 0, 100));
    readPunkControls();

    syncMode();
    applyFormula();
    if (evalFn && !playing) startPlay();
  }

  savePresetBtn.addEventListener('click', function () {
    if (!evalFn) {
      flashSave('fix the formula first');
      return;
    }
    const cfg = currentPreset();
    const key = presetKey(cfg);
    if (presets.some(function (p) { return presetKey(p) === key; })) {
      flashSave('already saved');
      return;
    }
    presets.unshift(cfg);
    if (presets.length > PRESET_MAX) presets.length = PRESET_MAX;
    writePresets();
    renderPresets();
    flashSave('saved');
  });

  window.addEventListener('pointermove', function (ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    if (!drag.active) {
      if (Math.abs(ev.clientX - drag.x) + Math.abs(ev.clientY - drag.y) < 7) return;
      drag.active = true;
      drag.chip.classList.add('dragging');
      document.body.classList.add('preset-dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    placeDragged(drag.chip, ev.clientX, ev.clientY);
  }, { passive: false });

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  editPresetsBtn.addEventListener('click', function () {
    editing = !editing;
    renderPresets();
    if (editing) {
      const first = presetsEl.querySelector('.preset-name');
      if (first) first.focus();
    }
  });

  readPresets();
  renderPresets();

  /* ---------------- cheat sheet ---------------- */

  const CHEATS = [
    {
      title: 'waves',
      items: [
        ['sin(x)', 'smooth wave between \u22121 and 1', 'sin(x * 2) * 6'],
        ['cos(x)', 'like sin, but starts at the top', 'cos(x * 1.5) * 8'],
        ['tan(x)', 'sin \u00F7 cos \u2014 spikes toward infinity', 'clamp(tan(x * 0.8) * 2, -10, 10)'],
        ['tanh(x)', 'squishes anything into \u22121\u20261', 'tanh(sin(x * 1.5) * 4) * 10'],
        ['saw(x)', 'ramp from \u22121 up to 1, then resets', 'saw(x / 3) * 10'],
        ['square(x)', 'jumps between +1 and \u22121', 'square(x / 2) * 6'],
        ['tri(x)', 'zigzag between +1 and \u22121', 'tri(x / 2) * 8'],
        ['noise(x)', 'repeatable randomness, \u22121\u20261', 'noise(x * 2) * 10']
      ]
    },
    {
      title: 'shape it',
      items: [
        ['abs(x)', 'distance from zero, never negative', 'abs(sin(x * 2)) * 8 - 4'],
        ['floor(x)', 'rounds down \u2014 makes stairs', 'floor(sin(x * 2) * 5)'],
        ['round(x)', 'nearest whole number', 'round(sin(x * 1.5) * 8)'],
        ['mod(x, n)', 'wraps x back to 0 every n', 'mod(x, 4) * 4 - 6'],
        ['clamp(v, lo, hi)', 'keeps v inside a range', 'clamp(sin(x * 3) * 20, -9, 9)'],
        ['min(a, b) / max(a, b)', 'the smaller / larger of two values', 'max(sin(x * 2) * 6, 0)'],
        ['lerp(a, b, t)', 'slides from a to b as t goes 0 \u2192 1', 'lerp(-9, 9, (sin(x * 0.5) + 1) / 2)'],
        ['sign(x)', '\u22121, 0 or 1 depending on x', 'sign(sin(x * 2)) * 8'],
        ['pow(x, n)', 'x to the power n', 'pow(sin(x * 1.2), 3) * 14'],
        ['sqrt(x)', 'square root (of |x|)', 'sqrt(abs(sin(x * 0.8))) * 12 - 6'],
        ['exp(x)', 'e raised to x', 'exp(sin(x * 1.5)) * 4 - 7'],
        ['log(x)', 'natural log (of |x|)', 'log(abs(sin(x)) + 1) * 10 - 5']
      ]
    },
    {
      title: 'numbers',
      items: [
        ['x', 'time, in beats \u2014 runs 0 \u2192 16', 'sin(x) * 6'],
        ['PI', '3.14159\u2026', 'sin(x * PI / 2) * 8'],
        ['TAU', '2\u03C0 \u2014 one full turn', 'sin(x * TAU / 4) * 8'],
        ['E', '2.71828\u2026', 'sin(x * E) * 8']
      ]
    }
  ];

  const EXAMPLES = [
    ['first melody', 'sin(x * 1.5) * 6 + sin(x * 4) * 2'],
    ['rave lead', 'saw(x * 2) * 9'],
    ['bassline', '-12 + mod(floor(x * 2), 4) * 4'],
    ['lullaby', 'sin(x * 0.5) * 5 + cos(x * 1.5) * 2 - 2'],
    ['glitch', 'floor(noise(x * 3) * 7) + tri(x * 4) * 3'],
    ['staircase', 'mod(floor(x * 4), 5) * 2 - 4'],
    ['squish', 'tanh(sin(x * 2) * 3) * 9'],
    ['climb', 'lerp(-10, 10, mod(x, 8) / 8)']
  ];

  function tryFormula(formula) {
    formulaEl.value = formula;
    applyFormula();
    if (evalFn && !playing) startPlay();
  }

  function cheatButton(code, desc, formula) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cheat';
    const c = document.createElement('code');
    c.textContent = code;
    const s = document.createElement('span');
    s.textContent = desc;
    b.appendChild(c);
    b.appendChild(s);
    b.addEventListener('click', () => tryFormula(formula));
    return b;
  }

  const cheatRoot = document.getElementById('cheat');
  CHEATS.forEach((group) => {
    const h = document.createElement('h3');
    h.textContent = group.title;
    cheatRoot.appendChild(h);
    const grid = document.createElement('div');
    grid.className = 'grid';
    group.items.forEach((item) => grid.appendChild(cheatButton(item[0], item[1], item[2])));
    cheatRoot.appendChild(grid);
  });

  const pillsRoot = document.getElementById('pills');

  // Someone with nothing in mind still gets a sound in one tap.
  const surprisePill = document.createElement('button');
  surprisePill.type = 'button';
  surprisePill.className = 'pill surprise';
  surprisePill.textContent = 'surprise me';
  surprisePill.title = 'pick a random formula';
  surprisePill.addEventListener('click', function () {
    const pick = EXAMPLES[Math.floor(Math.random() * EXAMPLES.length)];
    tryFormula(pick[1]);
  });
  pillsRoot.appendChild(surprisePill);

  EXAMPLES.forEach((ex) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill';
    b.textContent = ex[0];
    b.title = ex[1];
    b.addEventListener('click', () => tryFormula(ex[1]));
    pillsRoot.appendChild(b);
  });

  /* ---------------- go ---------------- */

  readPalette();
  syncThemeButton();
  loadAudioPrefs();
  sizeCanvas();
  readHash();
  barsEl.value = String(bars);
  syncMode();
  applyFormula();
  draw(null);
  writeHash();
})();
