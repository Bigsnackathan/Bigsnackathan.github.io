/* Blood in the room, ported from Blacktop Knuckles (scripts/blood3d.js): glossy teardrop drops,
   splats with a wet sheen, raised beads that dry dark, splash crowns.
   Added here: blood on the walls, which runs down them in drips, and spreading pools. */
function makeBlood(renderer, scene, ROOM, sfx, groundY, opt) {
  opt = opt || {};
  const FH = opt.floorHalf || ROOM, FPX = opt.floorPx || 200;   // the painted floor: half-size (m) and pixels per metre
  groundY = groundY || (() => 0);
  const V3 = THREE.Vector3, rnd = (a, b) => a + Math.random() * (b - a), clamp = THREE.MathUtils.clamp;
  const WALL_H = 4;

  let ENV = null, envRT = null;
  {
    const c = document.createElement('canvas'); c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#2a2c30'); gr.addColorStop(.38, '#3c3f45'); gr.addColorStop(.5, '#b9bfc6'); gr.addColorStop(.56, '#8d939a'); gr.addColorStop(1, '#5b6066');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#fff';
    for (let i = 0; i < 9; i++) { const x = i * 57 + 10; g.fillRect(x, 18, 30, 7); g.fillRect(x + 12, 46, 22, 5); }
    const tex = new THREE.CanvasTexture(c); tex.mapping = THREE.EquirectangularReflectionMapping; tex.encoding = THREE.sRGBEncoding;
    const pm = new THREE.PMREMGenerator(renderer); envRT = pm.fromEquirectangular(tex); ENV = envRT.texture; pm.dispose(); tex.dispose();
  }
  const wetMat = o => new THREE.MeshStandardMaterial(Object.assign({ roughness: .12, metalness: 0, envMap: ENV, envMapIntensity: .9 }, o));

  /* ---------- painted surfaces: the floor and the four walls ---------- */
  const SURF = [];
  function surface(w, h, px, pos, rotY, rotX) {
    const cv = document.createElement('canvas'); cv.width = Math.round(w * px); cv.height = Math.round(h * px);
    const g = cv.getContext('2d');
    const tex = new THREE.CanvasTexture(cv); tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 4;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      wetMat({ map: tex, transparent: true, depthWrite: false, roughness: .42, envMap: null, polygonOffset: true, polygonOffsetFactor: -2 }));
    mesh.position.copy(pos); mesh.rotation.set(rotX || 0, rotY || 0, 0, 'YXZ'); mesh.receiveShadow = true; mesh.renderOrder = 1;
    scene.add(mesh);
    const s = { cv, g, tex, w, h, px, dirty: false, t: 0, box: null };
    SURF.push(s);
    return s;
  }
  const floor = surface(FH * 2, FH * 2, FPX, new V3(0, .014, 0), 0, -Math.PI / 2);
  floor.uv = p => [(p.x + FH) * floor.px, (p.z + FH) * floor.px];
  const walls = [];
  if (opt.walls !== false) for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2, n = new V3(Math.sin(a), 0, Math.cos(a)), ax = new V3(Math.cos(a), 0, -Math.sin(a));
    const s = surface(ROOM * 2, WALL_H, 100, n.clone().multiplyScalar(-ROOM + .003).setY(WALL_H / 2), a);
    s.n = n; s.ax = ax;
    s.uv = p => [(p.dot(ax) + ROOM) * s.px, (WALL_H - p.y) * s.px];
    walls.push(s);
  }
  const lim = ROOM - .006;
  const wallOf = p => !walls.length ? null : p.z < -lim ? walls[0] : p.x < -lim ? walls[1] : p.z > lim ? walls[2] : p.x > lim ? walls[3] : null;

  function mark(s, u, v, r) {   // grow the region that needs re-uploading
    const b = s.box || (s.box = [1e9, 1e9, -1e9, -1e9]);
    b[0] = Math.min(b[0], u - r); b[1] = Math.min(b[1], v - r); b[2] = Math.max(b[2], u + r); b[3] = Math.max(b[3], v + r);
  }
  function blob(s, u, v, r, ang, e, alpha, dark) {
    mark(s, u, v, r * Math.max(1, e) * 1.3 + 3);
    const g = s.g;
    g.save(); g.translate(u, v); g.rotate(ang); g.scale(e, 1);
    // dark, wet, irregular: random harmonics per splat (no two the same, no petals)
    const c = dark ? `rgba(${48 + Math.random() * 16 | 0},1,4,${alpha})` : `rgba(${74 + Math.random() * 26 | 0},${1 + Math.random() * 4 | 0},${5 + Math.random() * 4 | 0},${alpha})`;
    g.fillStyle = c;
    const h = [[2, rnd(0, 6.3), rnd(.04, .12)], [3, rnd(0, 6.3), rnd(.03, .1)], [5 + (Math.random() * 3 | 0), rnd(0, 6.3), rnd(0, .06)], [11 + (Math.random() * 5 | 0), rnd(0, 6.3), rnd(0, .035)]];
    g.beginPath();
    const steps = r > 6 ? 36 : 18;
    for (let i = 0; i <= steps; i++) {
      const a = i / steps * Math.PI * 2; let k = 1; for (const [f, ph, amp] of h) k += amp * Math.sin(a * f + ph);
      const rr = r * k;
      g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath(); g.fill();
    // thicker, darker middle where blood pools in a splat
    if (r > 3 && alpha > .4) { g.fillStyle = `rgba(30,0,3,${alpha * .35})`; g.beginPath(); g.ellipse(rnd(-.15, .15) * r, rnd(-.15, .15) * r, r * rnd(.35, .6), r * rnd(.3, .5), rnd(0, 3), 0, 6.3); g.fill(); }
    g.restore(); s.dirty = true;
  }
  function paint(s, p, r, dir, e, alpha) {
    const [u, v] = s.uv(p);
    let ang = 0;
    if (dir) { const [u2, v2] = s.uv(p.clone().add(dir)); ang = Math.atan2(v2 - v, u2 - u); }
    blob(s, u, v, Math.max(1, r * s.px), ang, e, alpha);
    // satellite spatter in the direction of travel
    if (e > 1.4 && r > .006) for (let i = 0; i < 3; i++) {
      const d = r * s.px * rnd(1.4, 3.2) * e;
      blob(s, u + Math.cos(ang) * d + rnd(-2, 2), v + Math.sin(ang) * d + rnd(-2, 2), r * s.px * rnd(.12, .3), ang, 1.4, alpha);
    }
  }
  function pool(x, z, r) {
    const s = floor, [u, v] = s.uv(new V3(x, 0, z)), R = r * s.px;
    const g = s.g, gr = g.createRadialGradient(u, v, 0, u, v, R);
    gr.addColorStop(0, 'rgba(40,0,3,.6)'); gr.addColorStop(.7, 'rgba(62,1,5,.45)'); gr.addColorStop(1, 'rgba(70,2,6,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(u, v, R, 0, Math.PI * 2); g.fill(); s.dirty = true; mark(s, u, v, R + 2);
  }

  // a pool fed from one place (a wound lying on the floor): it spreads as volume is added, darker and wetter at the middle
  const POOLS = new Map();
  function poolGrow(key, x, z, vol) {
    let p = POOLS.get(key);
    if (!p || Math.hypot(p.x - x, p.z - z) > p.r + .06) { p = { x, z, v: 0, r: 0, painted: 0, ph: Math.random() * 6 }; POOLS.set(key, p); }
    p.x += (x - p.x) * .05; p.z += (z - p.z) * .05;
    p.v += vol; p.r = Math.min(.42, Math.sqrt(p.v) * .9);
    const s = floor, R = p.r * s.px;
    if (R - p.painted < 1.2) return;
    p.painted = R;
    const [u, v] = s.uv(new V3(p.x, 0, p.z)), g = s.g;
    blob(s, u, v, R, p.ph, 1.15, .32, true);                 // irregular edge, built up in thin layers
    const gr = g.createRadialGradient(u, v, 0, u, v, R * .8);
    gr.addColorStop(0, 'rgba(26,0,2,.22)'); gr.addColorStop(1, 'rgba(40,0,3,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(u, v, R * .8, 0, 7); g.fill(); s.dirty = true; mark(s, u, v, R * 1.3 + 2);
  }

  /* ---------- drips running down the walls ---------- */
  const RUNS = [];
  function run(s, p, vol) {
    if (RUNS.length > 80) return;
    const [u, v] = s.uv(p);
    RUNS.push({ s, u, v, vol, sp: rnd(.05, .11), w: rnd(1.8, 3.4) });
  }
  function updateRuns(dt) {
    for (let i = RUNS.length - 1; i >= 0; i--) {
      const r = RUNS[i], g = r.s.g;
      const sp = r.sp * Math.min(1, r.vol * 2.2 + .15);
      const v0 = r.v; r.v += sp * dt * r.s.px; r.vol -= sp * dt * 1.1;
      r.u += rnd(-.15, .15);
      const w = r.w * (.55 + .45 * Math.min(1, r.vol * 3));
      g.strokeStyle = 'rgba(72,2,6,.92)'; g.lineWidth = w; g.lineCap = 'round';
      g.beginPath(); g.moveTo(r.u, v0); g.lineTo(r.u, r.v); g.stroke();
      if (r.vol <= 0) { blob(r.s, r.u, r.v + w * .3, w * .85, Math.PI / 2, 1.3, .95); }   // the bead at the end of the run
      r.s.dirty = true; mark(r.s, r.u, (v0 + r.v) / 2, Math.abs(r.v - v0) / 2 + w + 2);
      if (r.vol <= 0 || r.v >= r.s.h * r.s.px - 1) { RUNS[i] = RUNS[RUNS.length - 1]; RUNS.pop(); }
    }
  }

  /* ---------- flying drops ---------- */
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const th = i / 12 * Math.PI;
    pts.push(new THREE.Vector2(Math.sin(th) * (.62 + .38 * (1 - Math.cos(th)) / 2), -Math.cos(th)));
  }
  const tear = new THREE.LatheGeometry(pts, 8); tear.computeVertexNormals();
  const MAXP = 1600;
  const INST = new THREE.InstancedMesh(tear, wetMat({ color: 0x4a0208, emissive: 0x0a0000, roughness: .22, envMapIntensity: .1 }), MAXP);
  INST.frustumCulled = false; INST.count = 0; scene.add(INST);
  const PT = [];
  const R = { lite: false };
  function emit(p, v, r, mist) { if (R.lite && Math.random() < .5) return; if (PT.length < MAXP) PT.push({ p: p.clone(), v: v.clone(), r, t: 0, m: !!mist }); }
  // the fine spray out of an exit wound: a cloud of tiny droplets that hangs for a moment and settles as faint speckle
  function mist(p, dir, n, power) {
    const v = new V3();
    for (let i = 0; i < n; i++) {
      v.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(rnd(.2, .9)).addScaledVector(dir, rnd(1.5, 4.5) * (power || 1));
      emit(p.clone().add(new V3(rnd(-.01, .01), rnd(-.01, .01), rnd(-.01, .01))), v, rnd(.0008, .0016), true);
    }
  }

  /* ---------- beads on the floor ---------- */
  const bg = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  {
    const p = bg.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 + .09 * Math.sin(a * 5 + 1) + .06 * Math.sin(a * 9 + 2);
      p.setXYZ(i, x * k, Math.pow(Math.max(y, 0), .7), z * k);
    }
    bg.computeVertexNormals();
  }
  const MAXB = 500;
  const BI = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0x2c0105, roughness: .18, metalness: 0, envMap: ENV, envMapIntensity: .35 }), MAXB);
  BI.frustumCulled = false; BI.count = 0;
  scene.add(BI);
  const BEADS = []; let bi = 0, beadT = 0, beadDirty = false; const NEWB = [];
  const FRESH = new THREE.Color(0x960a14), DRY = new THREE.Color(0x340306), CB = new THREE.Color();
  function bead(x, z, dx, dz, rad, e) {
    const b = { x, z, a: -Math.atan2(dz, dx), rx: rad * clamp(e, 1, 2.6), rz: rad, h: rad * rnd(.16, .26), t: 0 };
    if (BEADS.length < MAXB) { NEWB.push(BEADS.length); BEADS.push(b); } else { NEWB.push(bi); BEADS[bi] = b; bi = (bi + 1) % MAXB; }
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new V3(), P = new V3(), UP = new V3(0, 1, 0), D = new V3();
  let tick = 0;
  function update(dt) {
    let n = 0;
    tick = Math.max(0, tick - dt);
    for (let i = PT.length - 1; i >= 0; i--) {
      const q = PT[i];
      q.v.y -= 9.82 * dt; q.v.multiplyScalar(1 - (q.m ? 4.5 : .3) * dt); q.p.addScaledVector(q.v, dt); q.t += dt;
      let dead = q.t > (q.m ? 1.4 : 6);
      const w = wallOf(q.p);
      if (w && q.p.y > 0) {
        dead = true;
        const vn = Math.max(.05, -q.v.dot(w.n)), sp = q.v.length(), e = clamp(sp / vn, 1, 4);
        q.p.clampScalar(-lim, lim);
        if (q.m) { if (Math.random() < .5) paint(w, q.p, q.r * rnd(2, 3), null, 1, rnd(.25, .5)); }
        else { paint(w, q.p, q.r * rnd(2.2, 3.6), q.v.clone().addScaledVector(w.n, vn), e, rnd(.75, .95)); if (q.r > .0045 && Math.random() < .3) run(w, q.p, q.r * rnd(25, 55)); }
      } else if (q.p.y <= groundY(q.p.x, q.p.z, q.p.y) + .003) {
        dead = true;
        if (groundY(q.p.x, q.p.z, q.p.y) > .02 || Math.abs(q.p.x) > FH || Math.abs(q.p.z) > FH) { PT[i] = PT[PT.length - 1]; PT.pop(); continue; }
        const sp = q.v.length(), vn = Math.max(.04, -q.v.y), e = clamp(sp / vn, 1, 4);
        const hl = Math.hypot(q.v.x, q.v.z), dx = hl > 1e-4 ? q.v.x / hl : 1, dz = hl > 1e-4 ? q.v.z / hl : 0;
        if (q.m) { if (Math.random() < .5) paint(floor, q.p, q.r * rnd(2, 3), null, 1, rnd(.3, .55)); PT[i] = PT[PT.length - 1]; PT.pop(); continue; }
        paint(floor, q.p, q.r * rnd(2.4, 3.8), new V3(dx, 0, dz), e, rnd(.75, .95));
        if (q.r > .0055 && Math.random() < .25) bead(q.p.x, q.p.z, dx, dz, q.r * rnd(1, 1.6), e);
        if (q.r > .0045 && tick <= 0) { sfx.drip(vn); tick = .07; }
        if (q.r > .0065 && vn > 3.4 && PT.length < MAXP - 40) {   // splash crown (only a heavy, fast drop)
          const k = Math.min(4, 1 + Math.round((vn - 3.4)));
          for (let j = 0; j < k; j++) {
            const a = Math.random() * Math.PI * 2, s = vn * rnd(.14, .32);
            PT.push({ p: new V3(q.p.x, .006, q.p.z), v: new V3(Math.cos(a) * s + q.v.x * .25, vn * rnd(.1, .28), Math.sin(a) * s + q.v.z * .25), r: q.r * rnd(.25, .45), t: 0 });
          }
        }
      }
      if (dead) { PT[i] = PT[PT.length - 1]; PT.pop(); }
    }
    for (const q of PT) {
      const sp = q.v.length();
      D.copy(q.v).multiplyScalar(1 / Math.max(sp, 1e-5));
      Q.setFromUnitVectors(UP, D);
      S.set(q.r * .6, q.r * .6 * (1.3 + Math.min(q.m ? 1.5 : 3, sp * .55)), q.r * .6);
      INST.setMatrixAt(n++, M.compose(q.p, Q, S));
    }
    INST.count = n; INST.instanceMatrix.needsUpdate = true;
    updateRuns(dt);

    beadT += dt;
    const setBead = (i, b) => { const dry = clamp(b.t / 90, 0, 1); Q.setFromAxisAngle(UP, b.a); BI.setMatrixAt(i, M.compose(P.set(b.x, .016, b.z), Q, S.set(b.rx * (1 + .25 * dry), b.h * (1 - .75 * dry), b.rz * (1 + .25 * dry)))); };
    if (NEWB.length && !beadDirty && beadT <= 2) {   // only the beads that just landed
      for (const i of NEWB) setBead(i, BEADS[i]);
      NEWB.length = 0; BI.count = BEADS.length; BI.instanceMatrix.needsUpdate = true;
    }
    if (beadDirty || beadT > 2) {   // and every couple of seconds, all of them (they dry and flatten)
      NEWB.length = 0;
      let m = 0;
      for (const b of BEADS) {
        b.t += beadT;
        const dry = clamp(b.t / 90, 0, 1);
        Q.setFromAxisAngle(UP, b.a);
        BI.setMatrixAt(m, M.compose(P.set(b.x, .016, b.z), Q, S.set(b.rx * (1 + .25 * dry), b.h * (1 - .75 * dry), b.rz * (1 + .25 * dry))));
        m++;
      }
      BI.count = m; BI.instanceMatrix.needsUpdate = true;
      beadT = 0; beadDirty = false;
    }
    for (const s of SURF) { s.t += dt; if (s.dirty && s.t > .1) { upload(s); s.dirty = false; s.t = 0; } }
  }

  // a spray: amount drops thrown along dir, speed scaled by power
  function burst(p, dir, amount, power = 1) {
    const v = new V3();
    amount = Math.round(amount * .32);   // real wounds throw far less than a film does
    for (let i = 0; i < amount; i++) {
      v.set(rnd(-1, 1), rnd(-.6, 1.1), rnd(-1, 1)).multiplyScalar(rnd(.3, 1.1)).addScaledVector(dir, rnd(.8, 4) * power);
      emit(p, v, rnd(.0018, .0062) * (power > 1.2 ? 1.1 : 1));
    }
  }
  function clear() {
    PT.length = 0; BEADS.length = 0; bi = 0; INST.count = 0; BI.count = 0; RUNS.length = 0; POOLS.clear();
    for (const s of SURF) { s.g.clearRect(0, 0, s.cv.width, s.cv.height); s.tex.needsUpdate = true; }
  }
  // upload only the changed rectangle (a full 1440x1440 upload every few frames stalls standalone headsets)
  function upload(s) {
    const gl = renderer.getContext(), prop = renderer.properties.get(s.tex), b = s.box; s.box = null;
    if (!prop.__webglTexture || !b) { s.tex.needsUpdate = true; return; }
    const W = s.cv.width, H = s.cv.height;
    const x0 = Math.max(0, Math.floor(b[0])), y0 = Math.max(0, Math.floor(b[1])), x1 = Math.min(W, Math.ceil(b[2])), y1 = Math.min(H, Math.ceil(b[3]));
    if (x1 <= x0 || y1 <= y0) return;
    const img = s.g.getImageData(x0, y0, x1 - x0, y1 - y0);
    renderer.state.bindTexture(gl.TEXTURE_2D, prop.__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, H - y1, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (s.tex.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
  }
  R.dispose = () => { if (envRT) envRT.dispose(); };
  return Object.assign(R, { emit, mist, poolGrow, burst, pool, update, clear, wetMat, PT, BEADS, RUNS, ENV, BI, INST });
}
