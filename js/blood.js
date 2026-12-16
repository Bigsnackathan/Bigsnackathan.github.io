/* Blood, ported from Blacktop Knuckles (scripts/blood3d.js):
   glossy teardrop drops, painted splats and pools, raised beads that dry dark, splash crowns. */
function makeBlood(renderer, scene, ROOM) {
  const V3 = THREE.Vector3, rnd = (a, b) => a + Math.random() * (b - a), clamp = THREE.MathUtils.clamp;

  // reflections: a small painted room, so wet blood catches light
  let ENV = null;
  {
    const c = document.createElement('canvas'); c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#2a2c30'); gr.addColorStop(.38, '#3c3f45'); gr.addColorStop(.5, '#b9bfc6'); gr.addColorStop(.56, '#8d939a'); gr.addColorStop(1, '#5b6066');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#fff';
    for (let i = 0; i < 9; i++) { const x = i * 57 + 10; g.fillRect(x, 18, 30, 7); g.fillRect(x + 12, 46, 22, 5); }
    const tex = new THREE.CanvasTexture(c); tex.mapping = THREE.EquirectangularReflectionMapping; tex.encoding = THREE.sRGBEncoding;
    const pm = new THREE.PMREMGenerator(renderer); ENV = pm.fromEquirectangular(tex).texture; pm.dispose(); tex.dispose();
  }
  const wetMat = o => new THREE.MeshStandardMaterial(Object.assign({ roughness: .12, metalness: 0, envMap: ENV, envMapIntensity: .9 }, o));

  // ---- painted floor blood
  const RES = 2048, SIZE = ROOM * 2;
  const cv = document.createElement('canvas'); cv.width = cv.height = RES;
  const g = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv); tex.encoding = THREE.sRGBEncoding;
  const film = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE),
    wetMat({ map: tex, transparent: true, depthWrite: false, roughness: .2, envMapIntensity: .55, polygonOffset: true, polygonOffsetFactor: -2 }));
  film.rotation.x = -Math.PI / 2; film.position.y = .002; film.receiveShadow = true; scene.add(film);
  let paintDirty = false, paintT = 0;
  function paint(x, z, r, dx, dz, e, alpha) {
    const k = RES / SIZE, px = (x + ROOM) * k, py = (z + ROOM) * k, pr = Math.max(1.2, r * k);
    g.save(); g.translate(px, py); g.rotate(Math.atan2(dz, dx)); g.scale(e, 1);
    g.fillStyle = `rgba(${105 + Math.random() * 35 | 0},${4 + Math.random() * 8 | 0},8,${alpha})`;
    g.beginPath();
    for (let i = 0; i <= 18; i++) {
      const a = i / 18 * Math.PI * 2, rr = pr * (1 + .13 * Math.sin(a * 5 + px) + .09 * Math.sin(a * 9 + py));
      g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.fill(); g.restore(); paintDirty = true;
  }

  // ---- flying drops: teardrop, head forward
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const th = i / 12 * Math.PI;
    pts.push(new THREE.Vector2(Math.sin(th) * (.62 + .38 * (1 - Math.cos(th)) / 2), -Math.cos(th)));
  }
  const tear = new THREE.LatheGeometry(pts, 8); tear.computeVertexNormals();
  const MAXP = 1400;
  const INST = new THREE.InstancedMesh(tear, wetMat({ color: 0x8d0710, emissive: 0x160000 }), MAXP);
  INST.frustumCulled = false; INST.count = 0; scene.add(INST);
  const PT = [];
  function emit(p, v, r) {
    if (PT.length < MAXP) PT.push({ p: p.clone(), v: v.clone(), r, t: 0 });
  }

  // ---- beads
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
  const BI = new THREE.InstancedMesh(bg, wetMat({ color: 0xffffff, roughness: .1 }), MAXB);
  BI.frustumCulled = false; BI.count = 0;
  BI.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXB * 3), 3);
  scene.add(BI);
  const BEADS = []; let bi = 0, beadT = 0, beadDirty = false;
  const FRESH = new THREE.Color(0x960a14), DRY = new THREE.Color(0x340306), CB = new THREE.Color();
  function bead(x, z, dx, dz, rad, e) {
    const b = { x, z, a: -Math.atan2(dz, dx), rx: rad * clamp(e, 1, 2.6), rz: rad, h: rad * rnd(.16, .26), t: 0 };
    if (BEADS.length < MAXB) BEADS.push(b); else { BEADS[bi] = b; bi = (bi + 1) % MAXB; }
    beadDirty = true;
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new V3(), P = new V3(), UP = new V3(0, 1, 0), D = new V3();
  function update(dt) {
    let n = 0;
    for (let i = PT.length - 1; i >= 0; i--) {
      const q = PT[i];
      q.v.y -= 9.82 * dt; q.v.multiplyScalar(1 - .35 * dt); q.p.addScaledVector(q.v, dt); q.t += dt;
      let dead = q.t > 6;
      for (const ax of ['x', 'z']) if (Math.abs(q.p[ax]) > ROOM - .02) { q.p[ax] = Math.sign(q.p[ax]) * (ROOM - .02); q.v[ax] *= -.05; }
      if (q.p.y <= .003) {
        dead = true;
        const sp = q.v.length(), vn = Math.max(.04, -q.v.y), e = clamp(sp / vn, 1, 4);
        const hl = Math.hypot(q.v.x, q.v.z), dx = hl > 1e-4 ? q.v.x / hl : 1, dz = hl > 1e-4 ? q.v.z / hl : 0;
        paint(q.p.x, q.p.z, q.r * rnd(3.2, 5.5), dx, dz, e, rnd(.7, .95));
        if (q.r > .0042 && Math.random() < .6) bead(q.p.x, q.p.z, dx, dz, q.r * rnd(1.2, 2), e);
        if (q.r > .006 && vn > 2.6 && PT.length < MAXP - 40) {   // splash crown
          const k = Math.min(6, 2 + Math.round((vn - 2.6) * 1.2));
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
      S.set(q.r, q.r * (1.2 + Math.min(2.5, sp * .45)), q.r);
      INST.setMatrixAt(n++, M.compose(q.p, Q, S));
    }
    INST.count = n; INST.instanceMatrix.needsUpdate = true;

    beadT += dt;
    if (beadDirty || beadT > .5) {
      let m = 0;
      for (const b of BEADS) {
        b.t += beadT;
        const dry = clamp(b.t / 90, 0, 1);
        Q.setFromAxisAngle(UP, b.a);
        BI.setMatrixAt(m, M.compose(P.set(b.x, .003, b.z), Q, S.set(b.rx, b.h * (1 - .7 * dry), b.rz)));
        BI.setColorAt(m, CB.copy(FRESH).lerp(DRY, dry));
        m++;
      }
      BI.count = m; BI.instanceMatrix.needsUpdate = true; BI.instanceColor.needsUpdate = true;
      beadT = 0; beadDirty = false;
    }
    paintT += dt;
    if (paintDirty && paintT > .07) { tex.needsUpdate = true; paintDirty = false; paintT = 0; }
  }

  function burst(p, dir, amount) {
    const v = new V3();
    for (let i = 0; i < amount; i++) {
      v.set(rnd(-1, 1), rnd(-.6, 1.2), rnd(-1, 1)).multiplyScalar(rnd(.3, 1.3)).addScaledVector(dir, rnd(.8, 4.2));
      emit(p, v, rnd(.0028, .009));
    }
  }
  function clear() {
    PT.length = 0; BEADS.length = 0; bi = 0; INST.count = 0; BI.count = 0;
    g.clearRect(0, 0, RES, RES); tex.needsUpdate = true;
  }
  return { emit, burst, paint, update, clear, wetMat, PT, BEADS };
}
