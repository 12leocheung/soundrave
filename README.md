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
- The **what actually plays** strip under the graph compares the smooth formula with the pitch each 16th really produces — snapped notes in melodic mode, divided pulses in punk mode.
- The **start here** row under the controls holds ready-made formulas: tapping one loads it and starts playing, so you never have to type anything to hear something. **surprise me** picks one at random.
- **bars** sets how long the loop is: 1, 2, 4 or 8 bars. The x-axis runs from `0` to `4 × bars` beats, and the phrase starts again when the playhead reaches the end — so 8 bars plays twice as much of the formula as 4 does, and 1 bar repeats a single bar.
- The first row is deliberately small — **play**, **share**, mode and volume. Tempo, scale, sound, drums, recording and the punk knobs live behind **more options**, which opens with one click and remembers nothing.

## Atari punk knobs

Shown in punk mode, under **more options**:

- **width** — the monostable pulse width in ms. The longer the pulse, the more triggers get swallowed, so the tone drops in coarser steps.
- **tune** — shifts the whole tone up or down in semitones without touching the formula.
- **drift** — how far the pulse width wanders every couple of beats. `0` is a rock-steady tone; high values squelch and warble.

## Saved presets

**save this setup** stores the formula, mode, bpm, bars, scale, sound, drums and punk knobs in the browser only — nothing is uploaded and presets do not travel in share links. Saved setups appear as chips: tap one to restore all of it and start playing, or press the `×` on a chip to forget it. Up to 12 are kept, an identical setup is not saved twice, and a formula with an error is refused.

**edit presets** (shown once you have one) turns the chips into an editing row: drag a chip by the dotted grip on its left to move it earlier or later, or focus the grip and use the arrow keys. On a phone only the grip starts a drag, so swiping across a chip still scrolls the page. Tapping a name turns it into a text field — type a new name and press Enter, or Escape to leave it alone. Names default to the formula; clearing the name puts the formula back. Order and names are saved with the presets, and the edit row closes on **done**.

## Dark mode

The **dark** button in the top right flips the whole page, canvas included, and the choice is remembered. Until you press it, the page follows your system setting and keeps following it if the system changes. Without JavaScript the page stays on the light theme.

## Swing

**swing** (under more options) delays every second 16th note. At 0 the notes are evenly spaced; as you raise it the pairs stretch towards a 2:1 triplet shuffle, which is full swing at 100. The drums keep the straight 8th-note pulse for the 16ths to shuffle against. The amount travels in share links as `swing` and is saved with presets.

## Volume and mute

The **vol** slider sets the master level and **mute** silences everything without losing the setting. Both are remembered in the browser only, so a shared link never changes someone else's volume.

## Recording

**record** starts a take, starting playback if it is paused. It captures the same post-compressor mix you hear, so the file sounds like the page. Press it again to stop: the take downloads as `soundrave-<formula>.webm`, which is handy for sharing a loop or a knob tweak as audio. The button only shows up in browsers that support `MediaRecorder`.

## Sharing

The formula, mode, bpm, bars, scale and punk knobs are mirrored into the URL hash, so any setup can be linked. **share** copies the current link; pasting it reopens the exact same sound.

Everything is plain HTML/CSS/JS with no build step. Open `index.html` or visit the Pages URL.

## Files

- `index.html` — page structure
- `style.css` — black & white styling
- `math.js` — formula compiler, scales, note math (no DOM)
- `app.js` — audio engine, canvas graph, scope strip, UI wiring, URL state
- `punk-worklet.js` — AudioWorklet emulating the two-555 stepped tone generator
