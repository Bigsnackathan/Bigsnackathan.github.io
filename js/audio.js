/* All sound is synthesized with WebAudio: no audio files. Starts on the first tap (browsers require it). */
function makeAudio() {
  let ctx = null, out = null, noise = null, verb = null, muted = false;
  const rnd = (a, b) => a + Math.random() * (b - a);
  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
    out = ctx.createGain(); out.gain.value = .8; out.connect(comp); comp.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // a small concrete room
    verb = ctx.createConvolver();
    const L = ctx.sampleRate * 1.1 | 0, ir = ctx.createBuffer(2, L, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); for (let i = 0; i < L; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, 3.2) * .5; }
    verb.buffer = ir;
    const vg = ctx.createGain(); vg.gain.value = .28; verb.connect(vg); vg.connect(out);
  }
  const ok = () => ctx && !muted && ctx.state === 'running';
  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + dec);
  }
  function hiss(type, f, q, peak, dec, wet = .3, a = .002) {
    const t = ctx.currentTime, s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; s.playbackRate.value = rnd(.85, 1.15);
    b.type = type; b.frequency.value = f; b.Q.value = q;
    s.connect(b); b.connect(g); g.connect(out); if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(verb); }
    env(g, t, a, peak, dec); s.start(t, Math.random() * .5); s.stop(t + a + dec + .05);
  }
  function tone(f0, f1, peak, dec, type = 'sine', wet = .2) {
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dec);
    o.connect(g); g.connect(out); if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(verb); }
    env(g, t, .003, peak, dec); o.start(t); o.stop(t + dec + .05);
  }
  const A = {
    init,
    toggle() { muted = !muted; return muted; },
    get muted() { return muted; },
    shot() { if (!ok()) return; hiss('highpass', 1800, .7, 1.1, .09, .6, .001); hiss('lowpass', 1400, .8, .7, .35, .8); tone(140, 38, 1.1, .28, 'sine', .4); },
    flesh() { if (!ok()) return; hiss('bandpass', rnd(500, 750), 1.4, .7, .11, .1); hiss('bandpass', 2400, 2, .25, .06, 0); },
    punch() { if (!ok()) return; tone(110, 45, 1, .16, 'sine', .15); hiss('lowpass', 500, 1, .8, .09, .15); },
    thud(v, head) { if (!ok()) return; const k = Math.min(1, (v - 1.4) / 4); tone(head ? 150 : 85, head ? 70 : 40, .25 + .6 * k, .15, 'sine', .25); hiss('lowpass', head ? 900 : 380, .8, .2 + .5 * k, .12, .25); },
    step() { if (!ok()) return; hiss('lowpass', 300, .7, .12, .06, .1); },
    drip(v) { if (!ok()) return; tone(rnd(700, 1100), rnd(1500, 2400), .035 + Math.min(.05, v * .01), .04, 'sine', .3); },
    grunt() {
      if (!ok()) return;
      const t = ctx.currentTime, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain(), f0 = rnd(95, 125);
      o.type = 'sawtooth'; o.frequency.setValueAtTime(f0 * 1.3, t); o.frequency.exponentialRampToValueAtTime(f0 * .8, t + .32);
      f.type = 'bandpass'; f.frequency.value = rnd(520, 700); f.Q.value = 3;
      o.connect(f); f.connect(g); g.connect(out); const w = ctx.createGain(); w.gain.value = .3; g.connect(w); w.connect(verb);
      env(g, t, .02, .32, .32); o.start(t); o.stop(t + .4);
    },
    death() { if (!ok()) return; A.grunt(); setTimeout(() => ok() && hiss('lowpass', 600, .5, .12, .8, .4, .2), 250); },
  };
  return A;
}
