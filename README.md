# soundrave

Type a math formula, press play, and hear it become a beat. The y-axis is pitch; a playhead sweeps across the graph as the audio runs.

**Live:** https://12leocheung.github.io/soundrave/

## How it works

- `x` is time in beats, from `0` to `16` (the loop length).
- `f(x)` is pitch in semitones above middle C: `0` = C4, `12` = C5.
- The formula is sampled on every 16th note. In **melodic** mode it snaps to the selected scale, so it always stays in key.
- **atari punk** mode drops the scale, tone and drums and runs the real stepped-tone circuit in an AudioWorklet: an astable 555 fires at the frequency the graph asks for, a monostable one-shot holds for a drifting pulse width and ignores triggers while high, so the output drops into divided pitch steps like the hardware.
- Audio is synthesized live with the Web Audio API (no samples): a plucked voice (or square-wave punk voice) per step plus optional kick, snare and hats.
- The graph is drawn on a canvas; the black portion is what has played, the grey part is what is coming.

Everything is plain HTML/CSS/JS with no build step. Open `index.html` or visit the Pages URL.

## Files

- `index.html` — page structure
- `style.css` — black & white styling
- `math.js` — formula compiler, scales, note math (no DOM)
- `app.js` — audio engine, canvas graph, UI wiring
- `punk-worklet.js` — AudioWorklet emulating the two-555 stepped tone generator
