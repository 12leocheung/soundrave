/* soundrave — audio + graph */
(function () {
  'use strict';

  const M = window.SoundMath;
  const XMAX = M.XMAX;
  const SPB = M.STEPS_PER_BEAT;
  const TOTAL = XMAX * SPB;
  const YMIN = -12;
  const YMAX = 12;

  const formulaEl = document.getElementById('formula');
  const errorEl = document.getElementById('error');
  const playBtn = document.getElementById('play');
  const bpmEl = document.getElementById('bpm');
  const bpmOut = document.getElementById('bpmValue');
  const modeEl = document.getElementById('mode');
  const scaleEl = document.getElementById('scale');
  const toneEl = document.getElementById('tone');
  const drumsEl = document.getElementById('beat');
  const noteOut = document.getElementById('noteOut');
  const freqOut = document.getElementById('freqOut');
  const cvs = document.getElementById('wave');
  const ctx = cvs.getContext('2d');
  const fldEl = document.querySelector('.fld');

  /* ---------------- state ---------------- */

  let evalFn = null;
  let steps = [];
  let curve = [];

  let ac = null;
  let master = null;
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
    return padL + (x / XMAX) * (W - padL - padR);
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
    const v = M.clamp(raw == null ? 0 : raw, -24, 24);
    return M.clamp(55 * Math.pow(2, (v + 12) / 6), 45, 1800);
  }

  function nameForHz(hz) {
    const midi = Math.round(69 + 12 * Math.log2(hz / 440));
    const pc = ((midi % 12) + 12) % 12;
    return M.NOTE_NAMES[pc] + (Math.floor(midi / 12) - 1);
  }

  // The monostable pulse width, in seconds. It drifts every couple of beats
  // like someone nudging the second knob on the console.
  function punkWidth(x) {
    return 0.0012 + 0.0024 * (0.5 + 0.5 * M.noise(Math.floor(x / 2)));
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

    // grid
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#eeeee9';
    for (let b = 1; b < XMAX; b++) {
      const x = Math.round(px(b)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, bottom);
      ctx.stroke();
    }
    for (let v = YMIN; v <= YMAX; v += 3) {
      const y = Math.round(py(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? '#d7d7d1' : '#eeeee9';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    }

    // axes
    ctx.strokeStyle = '#111111';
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
    ctx.fillStyle = '#9b9b94';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    [-12, 0, 12].forEach((v) => {
      ctx.fillText(v > 0 ? '+' + v : String(v), padL - 8, py(v));
    });
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    [0, 4, 8, 12, 16].forEach((b) => {
      ctx.fillText(String(b), px(b), bottom + 7);
    });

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
      ctx.strokeStyle = '#d2d2cb';
      path();
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL - 2, 0, Math.max(0, played - padL + 2), H);
      ctx.clip();
      ctx.strokeStyle = '#111111';
      path();
      ctx.restore();
    } else {
      ctx.strokeStyle = '#111111';
      path();
    }

    // the notes each 16th will play
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const active = played != null && px(s.x) <= played + 0.5;
      ctx.beginPath();
      ctx.arc(px(s.x), py(s.semi), 2.2, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#111111' : '#dcdcd6';
      ctx.fill();
    }

    // playhead
    if (playX != null) {
      const x = px(playX);
      ctx.strokeStyle = 'rgba(17,17,17,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, bottom);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, py(valueAt(playX)), 5, 0, Math.PI * 2);
      ctx.fillStyle = '#111111';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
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

  function friendly(err) {
    const msg = String((err && err.message) || '');
    if (msg === 'empty') return 'write a formula first — try sin(x * 2) * 6';
    if (msg === 'not allowed') return 'that is not math — stick to numbers, x, and the functions in the cheat sheet';
    if (msg === 'too long') return 'that formula is a bit too long';
    if (msg === 'not a number') return 'that formula has to give a number — make sure it uses x';
    if (msg === 'unknown') return 'unknown name — check the cheat sheet for what you can use';
    return 'hmm, that did not parse — check your parentheses and operators';
  }

  function refresh() {
    steps = [];
    for (let i = 0; i < TOTAL; i++) {
      const x = i / SPB;
      steps.push({ x: x, semi: pitchFor(valueAt(x)) });
    }

    curve = [];
    const N = 720;
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * XMAX;
      curve.push({ x: x, v: valueAt(x) });
    }

    draw(playing ? currentX() : null);
  }

  function applyFormula() {
    try {
      evalFn = M.compile(formulaEl.value);
      setError('');
      refresh();
    } catch (err) {
      evalFn = null;
      if (playing) stopPlay();
      setError(friendly(err));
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
    master.gain.value = 0.85;

    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;

    master.connect(comp);
    comp.connect(ac.destination);

    noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.25), ac.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /* Atari punk voice: the real two-555 stepped tone generator lives in
     punk-worklet.js. If the worklet cannot load, a plain square stands in. */
  function prepareWorklet() {
    if (workletTried || !ac || !ac.audioWorklet) return Promise.resolve(workletReady);
    workletTried = true;
    return ac.audioWorklet.addModule('punk-worklet.js?v=5')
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
    const x = (((step / SPB) % XMAX) + XMAX) % XMAX;
    const raw = valueAt(x);

    if (modeEl.value === 'punk') {
      schedulePunk(punkFreq(raw), when, x);
      return;
    }

    playVoice(M.noteFor(M.quantize(raw, scaleEl.value)).freq, when, dur);

    if (drumsEl.checked) {
      const s = ((step % TOTAL) + TOTAL) % TOTAL;
      if (s % 4 === 0) playKick(when, s % 16 === 0 ? 1 : 0.85);
      if (s % 4 === 2) playHat(when, s % 8 === 2 ? 1 : 0.7);
      if (s % 16 === 4 || s % 16 === 12) playSnare(when, 1);
    }
  }

  function scheduleAhead() {
    if (!playing || !ac) return;
    const horizon = ac.currentTime + 0.14;
    let guard = 0;
    while (nextStepTime < horizon && guard++ < 256) {
      scheduleStep(stepCursor, nextStepTime);
      stepCursor += 1;
      nextStepTime += 60 / Number(bpmEl.value) / SPB;
    }
  }

  function currentX() {
    if (!playing || !ac) return null;
    if (ac.currentTime < originTime) return 0;
    const beat = originBeat + (ac.currentTime - originTime) * (Number(bpmEl.value) / 60);
    return ((beat % XMAX) + XMAX) % XMAX;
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
      master.gain.setValueAtTime(0.85, now);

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
    const b = ((beat % XMAX) + XMAX) % XMAX;

    clearInterval(schedTimer);
    originBeat = b;
    originTime = ac.currentTime + 0.05;
    stepCursor = Math.ceil(b * SPB);
    nextStepTime = originTime + (stepCursor / SPB - b) * (60 / bpm);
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
    const sx = (stepIdx / SPB) % XMAX;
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
    if (isPunk) prepareWorklet();
    if (!isPunk) killPunkVoice();
    if (evalFn) refresh();
  }

  modeEl.addEventListener('change', syncMode);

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

  bpmEl.addEventListener('input', () => {
    bpmOut.textContent = bpmEl.value;
    clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => {
      if (playing) restartTempo();
    }, 140);
  });

  scaleEl.addEventListener('change', () => {
    if (evalFn) refresh();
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
    draw(playing ? currentX() : null);
  });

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

  sizeCanvas();
  syncMode();
  applyFormula();
  draw(null);
})();
