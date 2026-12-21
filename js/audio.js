/* Sound: real recordings (CC0, see snd/CREDITS.md), cut and mastered for the game, played through WebAudio.
   Every sound has several takes; each play picks a different take than last time and varies pitch and level a
   little, so nothing repeats like a machine gun. A per-sound voice cap keeps a big gore moment from turning
   into mush. The room adds a short reverb; outdoors (the farm) it is mostly dry.
   Starts on the first tap (browsers require it). While the files are still loading, a synthesized stand-in plays. */
function makeAudio(opt) {
  opt = opt || {};
  let ctx = null, out = null, noise = null, verb = null, wetG = null, muted = false, bank = null;
  const BUF = {}, last = {}, voices = {};
  const rnd = (a, b) => a + Math.random() * (b - a);
  let surface = opt.outdoor ? 'Sand' : 'Stone';
  // a new map: outdoors the floor is sand and there's hardly any reverb, indoors stone and a short room
  function setOutdoor(o) {
    o = !!o; if (o === !!opt.outdoor && verb) return;
    opt.outdoor = o; surface = o ? 'Sand' : 'Stone';
    if (!ctx) return;
    const L = ctx.sampleRate * (o ? .6 : 1.1) | 0, ir = ctx.createBuffer(2, L, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); for (let i = 0; i < L; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, o ? 5 : 3.2) * .5; }
    verb.buffer = ir; wetG.gain.value = o ? .1 : .26;
  }
  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4; comp.attack.value = .002; comp.release.value = .15;
    out = ctx.createGain(); out.gain.value = .9; out.connect(comp); comp.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    verb = ctx.createConvolver();
    const L = ctx.sampleRate * (opt.outdoor ? .6 : 1.1) | 0, ir = ctx.createBuffer(2, L, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); for (let i = 0; i < L; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, opt.outdoor ? 5 : 3.2) * .5; }
    verb.buffer = ir;
    wetG = ctx.createGain(); wetG.gain.value = opt.outdoor ? .1 : .26; verb.connect(wetG); wetG.connect(out);
    load();
  }
  // fetch and decode every take in the background; each sound becomes available as soon as its takes arrive
  function load() {
    const base = (opt.base || 'snd/');
    fetch(base + 'bank.json?v=' + (opt.v || '')).then(r => r.json()).then(b => {
      bank = b;
      for (const [cat, names] of Object.entries(b)) for (const n of names)
        fetch(base + n + '.mp3?v=' + (opt.v || '')).then(r => r.arrayBuffer())
          .then(a => new Promise((res, rej) => ctx.decodeAudioData(a, res, rej)))
          .then(buf => { (BUF[cat] = BUF[cat] || []).push(buf); }).catch(() => {});
    }).catch(() => {});
  }
  const ok = () => ctx && !muted && ctx.state === 'running';
  const has = cat => BUF[cat] && BUF[cat].length;
  // play one take of a sound. gain in linear units, rate = pitch variation range, wet = reverb send
  function play(cat, o = {}) {
    if (!ok() || !has(cat)) return false;
    const list = BUF[cat], cap = o.cap || 4;
    voices[cat] = (voices[cat] || []).filter(v => v.end > ctx.currentTime);
    if (voices[cat].length >= cap) return true;
    let i = Math.random() * list.length | 0;
    if (list.length > 1 && i === last[cat]) i = (i + 1) % list.length;
    last[cat] = i;
    const t = ctx.currentTime + (o.delay || 0), s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = list[i]; s.playbackRate.value = (o.pitch || 1) * rnd(1 - (o.rate ?? .06), 1 + (o.rate ?? .06));
    g.gain.value = (o.gain ?? 1) * rnd(.85, 1);
    let node = s;
    if (o.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; s.connect(f); node = f; }
    node.connect(g); g.connect(out);
    const wet = o.wet ?? .35; if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(verb); }
    s.start(t); voices[cat].push({ end: t + s.buffer.duration / s.playbackRate.value });
    return true;
  }
  /* ---------- synthesized stand-ins (only until the recordings have loaded) ---------- */
  function env(g, t, a, peak, dec) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + dec); }
  function hiss(type, f, q, peak, dec, wet = .3, a = .002) {
    const t = ctx.currentTime, s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; s.playbackRate.value = rnd(.85, 1.15); b.type = type; b.frequency.value = f; b.Q.value = q;
    s.connect(b); b.connect(g); g.connect(out); if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(verb); }
    env(g, t, a, peak, dec); s.start(t, Math.random() * .5); s.stop(t + a + dec + .05);
  }
  function tone(f0, f1, peak, dec, type = 'sine', wet = .2) {
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dec);
    o.connect(g); g.connect(out); if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(verb); }
    env(g, t, .003, peak, dec); o.start(t); o.stop(t + dec + .05);
  }
  let lastVoice = 0;
  const voiceFree = () => { const t = ctx.currentTime; if (t - lastVoice < .45) return false; lastVoice = t; return true; };
  const A = {
    init, setOutdoor,
    toggle() { muted = !muted; return muted; },
    get muted() { return muted; },
    get loaded() { return Object.keys(BUF).length; },
    // a 9 mm pistol: the recorded shot carries its own crack and tail
    shot() { if (!ok()) return; if (!play('shot', { gain: 1, rate: .04, wet: .25, cap: 3 })) { hiss('highpass', 1800, .7, 1.1, .09, .6, .001); tone(140, 38, 1.1, .28, 'sine', .4); } },
    // a bullet or blade going into him
    flesh(k = 1) { if (!ok()) return; if (!play('flesh', { gain: Math.min(1.4, 1.05 * k), wet: .15, pitch: .92 })) hiss('bandpass', rnd(500, 750), 1.4, .7, .11, .1); },
    bone() { if (!ok()) return; play(Math.random() < .5 ? 'bone' : 'wetbone', { gain: 1.1, wet: .15, cap: 2 }); },
    splat(k = 1) { if (!ok()) return; if (!play('splat', { gain: Math.min(1.5, 1.1 * k), wet: .2, cap: 2, pitch: .9 })) A.flesh(); play('flesh', { gain: .5 * k, wet: .1, delay: .03, pitch: .8 }); },
    // an artery squirting with a heartbeat: a short wet spurt, quieter as the pressure drops
    squirt(p = 1) { if (!ok()) return; play('stab', { gain: .18 + .3 * p, wet: .1, cap: 2, pitch: 1.5 + .3 * p, rate: .1 }); },
    stab(k = 1) { if (!ok()) return; play('stab', { gain: 1.1 * k, wet: .12, cap: 2 }); play('flesh', { gain: .7 * k, wet: .1, delay: .01 }); },
    slice(k = 1) { if (!ok()) return; play('slice', { gain: .55 * k, wet: .12, cap: 2 }); },
    swish(speed) { if (!ok()) return; const k = Math.min(1, (speed - 2) / 5); if (k > 0) play('swish', { gain: .2 + .45 * k, pitch: .85 + .3 * k, wet: .1, cap: 1 }); },
    draw() { if (!ok()) return; play('draw', { gain: .5, wet: .1, cap: 1 }); },
    tink(v = 1) { if (!ok()) return; play('clink', { gain: Math.min(.22, .05 + .04 * v), wet: .2, cap: 3, pitch: 2.4, rate: .15 }); },   // brass on the floor
    dry() { if (!ok()) return; play('clink', { gain: .12, pitch: 1.7, cap: 2, lp: 3000 }); },   // the trigger on an empty chamber
    rack() { if (!ok()) return; play('rack', { gain: .55, wet: .1, cap: 1 }); },
    clink(v = 2) { if (!ok()) return; play('clink', { gain: Math.min(.6, .12 * v), wet: .25, cap: 2, pitch: 1.15 }); },
    punch() { if (!ok()) return; if (!play('punch', { gain: .9, wet: .15 })) { tone(110, 45, 1, .16, 'sine', .15); hiss('lowpass', 500, 1, .8, .09, .15); } },
    // his body hitting the floor / walls; v = impact speed
    thud(v = 2, head) {
      if (!ok()) return; const k = Math.min(1, Math.max(0, (v - 1.2) / 4));
      if (!play('thud', { gain: .2 + .7 * k, pitch: head ? 1.25 : .9, lp: 900 + 5000 * k, wet: .25, cap: 3 })) tone(head ? 150 : 85, head ? 70 : 40, .25 + .6 * k, .15, 'sine', .25);
    },
    step() { if (!ok()) return; if (!play('step' + surface, { gain: .3, wet: .1, cap: 2, rate: .08 })) hiss('lowpass', 300, .7, .12, .06, .1); },
    drip(v) { if (!ok()) return; if (!play('drip', { gain: Math.min(.35, .05 + v * .03), wet: .45, cap: 3, rate: .15 })) tone(rnd(700, 1100), rnd(1500, 2400), .035, .04, 'sine', .3); },
    grunt() { if (!ok() || !voiceFree()) return; play('grunt', { gain: .6, wet: .2, cap: 1 }); },
    // terrified witnesses: each guy keeps his own timing, the caller scales by distance
    scream(g = 1) { if (!ok()) return; play('scream', { gain: .55 * g, wet: .3, cap: 2, rate: .06 }); },
    beg(g = 1) { if (!ok()) return; play('beg', { gain: .6 * g, wet: .25, cap: 2, rate: .05 }); },
    panic(g = 1) { if (!ok()) return; play('panic', { gain: .5 * g, wet: .3, cap: 2, rate: .08 }); },
    death() { if (!ok()) return; lastVoice = ctx.currentTime + .6; play('death', { gain: .7, wet: .25, cap: 1 }); },
  };
  return A;
}
