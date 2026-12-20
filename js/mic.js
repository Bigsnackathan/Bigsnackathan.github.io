// The player's voice: the headset (or computer) mic, measured for loudness only. Nothing is recorded or sent anywhere.
function makeMic() {
  let an = null, buf = null, floor = -55, on = false, stream = null;
  const M = { level: 0, on: false, error: '' };
  M.start = async () => {
    if (on) return true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') await ctx.resume();
      an = ctx.createAnalyser(); an.fftSize = 1024; buf = new Float32Array(an.fftSize);
      ctx.createMediaStreamSource(stream).connect(an);
      on = M.on = true; M.error = '';
      try { localStorage.setItem('malform.mic', '1'); } catch (e) {}
      return true;
    } catch (e) { M.error = String(e.name || e); return false; }
  };
  M.stop = () => {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; an = null; on = M.on = false; M.level = 0;
    try { localStorage.setItem('malform.mic', '0'); } catch (e) {}
  };
  // 0 = silence/background, ~.4 = talking, 1 = shouting
  M.update = dt => {
    if (!an) return 0;
    an.getFloatTimeDomainData(buf);
    let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    const db = 10 * Math.log10(s / buf.length + 1e-12);
    floor = db < floor ? floor + (db - floor) * Math.min(1, dt * 2) : floor + (db - floor) * Math.min(1, dt * .05);   // background noise follows slowly
    const l = Math.max(0, Math.min(1, (db - Math.max(floor + 8, -50)) / 30));
    M.level = Math.max(l, M.level * Math.exp(-dt * 6));
    return M.level;
  };
  // already allowed earlier and left on: start again without asking
  M.resume = async () => {
    try {
      if (localStorage.getItem('malform.mic') !== '1' || !navigator.permissions) return;
      const p = await navigator.permissions.query({ name: 'microphone' });
      if (p.state === 'granted') M.start();
    } catch (e) {}
  };
  return M;
}
