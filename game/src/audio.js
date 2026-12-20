// Emberhaven Post — synthesized sound. No audio files: the engine, wind,
// warning horn, delivery chimes and fanfare are all WebAudio oscillators
// and filtered noise, started on the first user gesture.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.windGain = null;
    this.windFilter = null;
  }

  // Browsers require a gesture before audio; call from key/click handlers.
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a low-pass, pitch follows throttle.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOsc = [];
    for (const detune of [-7, 5]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      osc.detune.value = detune;
      osc.connect(this.engineFilter);
      osc.start();
      this.engineOsc.push(osc);
    }
    // Propeller pulse: a square wave an octave up, quieter.
    this.propOsc = ctx.createOscillator();
    this.propOsc.type = 'square';
    this.propOsc.frequency.value = 110;
    this.propGain = ctx.createGain();
    this.propGain.gain.value = 0.012;
    this.propOsc.connect(this.propGain).connect(this.engineFilter);
    this.propOsc.start();

    // Wind: looping noise buffer through a band-pass.
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28; // soften to a rumble
      data[i] = last * 1.6;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 480;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noise.connect(this.windFilter).connect(this.windGain).connect(this.master);
    noise.start();
  }

  // Continuous flight sound, called every frame with the flight state.
  update(throttle, speed, airborne, running) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = running ? 0.25 + throttle * 0.75 : 0;
    const freq = 48 + rpm * 92;
    for (const osc of this.engineOsc) osc.frequency.setTargetAtTime(freq, t, 0.08);
    this.propOsc.frequency.setTargetAtTime(freq * 2.02, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(320 + rpm * 950, t, 0.1);
    this.engineGain.gain.setTargetAtTime(running ? 0.028 + throttle * 0.05 : 0, t, 0.12);
    const wind = airborne ? Math.min(0.16, Math.max(0, (speed - 18) / 420)) : 0;
    this.windGain.gain.setTargetAtTime(wind, t, 0.25);
    this.windFilter.frequency.setTargetAtTime(360 + speed * 7, t, 0.25);
  }

  tone(freq, start, dur, type = 'sine', gain = 0.12) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(this.master);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  }

  click() {
    if (!this.ctx) return;
    this.tone(880, this.ctx.currentTime, 0.07, 'triangle', 0.06);
  }

  // Delivery chime: a rising major arpeggio, brighter for a centred ring.
  ring(centred) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const notes = centred ? [659.25, 830.61, 987.77, 1318.5] : [587.33, 739.99, 880];
    notes.forEach((f, i) => this.tone(f, t + i * 0.09, 0.5, 'sine', 0.11));
    this.tone(notes[0] / 2, t, 0.6, 'triangle', 0.05);
  }

  stallBeep() {
    if (!this.ctx) return;
    this.tone(1174.66, this.ctx.currentTime, 0.12, 'square', 0.035);
  }

  thud(hard) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(hard ? 52 : 74, t, hard ? 0.7 : 0.3, 'sine', hard ? 0.3 : 0.16);
    this.tone(120, t, 0.16, 'triangle', 0.08);
  }

  splash() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(196, t, 0.5, 'sine', 0.14);
    this.tone(147, t + 0.12, 0.7, 'sine', 0.12);
  }

  fanfare() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const line = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    line.forEach((f, i) => {
      this.tone(f, t + i * 0.16, 0.55, 'triangle', 0.12);
      this.tone(f / 2, t + i * 0.16, 0.55, 'sine', 0.06);
    });
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  }
}
