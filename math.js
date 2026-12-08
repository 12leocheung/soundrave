/* soundrave — formula engine (no DOM, testable in node) */
(function (root) {
  'use strict';

  var XMAX = 16;            // beats per loop
  var STEPS_PER_BEAT = 4;   // 16th notes

  var SCALES = {
    'minor pentatonic': [0, 3, 5, 7, 10],
    'major pentatonic': [0, 2, 4, 7, 9],
    'major': [0, 2, 4, 5, 7, 9, 11],
    'minor': [0, 2, 3, 5, 7, 8, 10],
    'dorian': [0, 2, 3, 5, 7, 9, 10],
    'chromatic': [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  };

  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function clamp(v, a, b) {
    return Math.min(b, Math.max(a, v));
  }

  function fract(v) {
    return v - Math.floor(v);
  }

  function hash(n) {
    var s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  }

  // Deterministic pseudo-random: same x always gives the same value.
  function noise(v) {
    return hash(Math.floor(v * 8) + 0.123) * 2 - 1;
  }

  var HELPERS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    abs: Math.abs, sign: Math.sign,
    sqrt: function (v) { return Math.sqrt(Math.abs(v)); },
    cbrt: Math.cbrt,
    exp: Math.exp,
    log: function (v) { return Math.log(Math.abs(v)); },
    log2: function (v) { return Math.log2(Math.abs(v)); },
    log10: function (v) { return Math.log10(Math.abs(v)); },
    pow: Math.pow, min: Math.min, max: Math.max,
    floor: Math.floor, ceil: Math.ceil, round: Math.round,
    mod: function (a, b) { return ((a % b) + b) % b; },
    clamp: clamp,
    lerp: function (a, b, t) { return a + (b - a) * t; },
    mix: function (a, b, t) { return a + (b - a) * t; },
    smoothstep: function (a, b, v) {
      var t = clamp((v - a) / (b - a || 1e-9), 0, 1);
      return t * t * (3 - 2 * t);
    },
    saw: function (v) { return 2 * fract(v + 0.5) - 1; },
    square: function (v) { return fract(v) < 0.5 ? 1 : -1; },
    tri: function (v) { return 2 * Math.abs(fract(v + 0.25) * 2 - 1) - 1; },
    noise: noise,
    PI: Math.PI, TAU: Math.PI * 2, E: Math.E
  };

  var BANNED = /[;{}\[\]`'"\\]|=>|\b(function|return|while|for|if|else|var|let|const|new|this|class|import|export|require|eval|Function|window|document|globalThis|self|top|parent|fetch|XMLHttpRequest|process|constructor|prototype|__proto__|await|async|yield|do|switch|try|catch|throw|delete|typeof|instanceof|in|of)\b/i;

  /* Compile a formula string into (x) => number | null. Throws on bad input. */
  function compile(src) {
    var clean = String(src == null ? '' : src).trim();
    if (!clean) throw new Error('empty');
    if (clean.length > 500) throw new Error('too long');
    if (BANNED.test(clean)) throw new Error('not allowed');

    var names = Object.keys(HELPERS);
    var vals = names.map(function (k) { return HELPERS[k]; });
    var fn = new Function('x', names.join(','), '"use strict"; return (' + clean + ');');

    var probeError = null;
    var probes = [0.5, 1.25, 2.75, 0.05, 7.5];
    var ok = probes.some(function (p) {
      try {
        var v = fn.apply(null, [p].concat(vals));
        return typeof v === 'number' && isFinite(v);
      } catch (e) {
        probeError = e;
        return false;
      }
    });
    if (!ok) throw new Error(probeError ? 'unknown' : 'not a number');

    return function (x) {
      try {
        var v = fn.apply(null, [x].concat(vals));
        return typeof v === 'number' && isFinite(v) ? v : null;
      } catch (e) {
        return null;
      }
    };
  }

  /* Snap a semitone value to the nearest note of a scale. */
  function quantize(value, scaleName) {
    var sc = SCALES[scaleName] || SCALES['minor pentatonic'];
    var target = clamp(Number.isFinite(value) ? value : 0, -30, 30);
    var best = 0;
    var bestD = Infinity;
    for (var oct = -3; oct <= 2; oct++) {
      for (var i = 0; i < sc.length; i++) {
        var cand = oct * 12 + sc[i];
        var d = Math.abs(cand - target);
        if (d < bestD - 1e-9 || (Math.abs(d - bestD) < 1e-9 && cand < best)) {
          bestD = d;
          best = cand;
        }
      }
    }
    return clamp(best, -24, 24);
  }

  function noteFor(semi) {
    var midi = 60 + semi;
    var pc = ((midi % 12) + 12) % 12;
    var oct = Math.floor(midi / 12) - 1;
    return {
      name: NOTE_NAMES[pc] + oct,
      freq: 440 * Math.pow(2, (midi - 69) / 12)
    };
  }

  var api = {
    XMAX: XMAX,
    STEPS_PER_BEAT: STEPS_PER_BEAT,
    SCALES: SCALES,
    NOTE_NAMES: NOTE_NAMES,
    NAMES: Object.keys(HELPERS),
    compile: compile,
    quantize: quantize,
    noteFor: noteFor,
    clamp: clamp,
    noise: noise
  };

  root.SoundMath = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
