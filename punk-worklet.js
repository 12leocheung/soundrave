/* soundrave — Atari Punk Console worklet.
   The astable 555 fires at `freq`; the monostable one-shot holds high for
   `width` seconds and ignores triggers while it is high. That masking is what
   divides the tone down in steps, exactly like the real circuit. */
class APCProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'freq', defaultValue: 220, minValue: 10, maxValue: 8000, automationRate: 'k-rate' },
      { name: 'width', defaultValue: 0.002, minValue: 0.00005, maxValue: 0.05, automationRate: 'k-rate' },
      { name: 'level', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.phase = 0;
    this.shot = 0;
  }

  process(inputs, outputs, params) {
    const out = outputs[0][0];
    const freq = params.freq[0];
    const width = params.width[0];
    const level = params.level[0];
    const inc = freq / sampleRate;
    const shotLen = Math.max(1, Math.round(width * sampleRate));

    for (let i = 0; i < out.length; i++) {
      this.phase += inc;
      if (this.phase >= 1) {
        this.phase -= Math.floor(this.phase);
        if (this.shot <= 0) this.shot = shotLen;
      }
      if (this.shot > 0) {
        this.shot -= 1;
        out[i] = level;
      } else {
        out[i] = 0;
      }
    }
    return true;
  }
}

registerProcessor('apc', APCProcessor);
