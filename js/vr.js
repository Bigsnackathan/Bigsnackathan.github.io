/* VR, first version (WebXR, tested so far only with simulated controllers).
   Hands: grip to grab weapons or a body part (he's dragged by your hand), swing an empty hand into him to punch,
   the faster the swing the harder the hit. Gun: trigger fires a real ray from the muzzle. Knife: swing the blade
   through him and it slices along the plane of the swing; thrust it point-first and it stabs.
   Left stick moves, right stick snap-turns. A: gun to right hand, X: knife to left hand, B: slow-mo, Y: reset. */
function makeVR(o) {
  const { renderer, scene, camera, ROOM, PH, sfx, blood } = o;
  const V3 = THREE.Vector3, Q4 = THREE.Quaternion, rnd = (a, b) => a + Math.random() * (b - a);
  const btn = document.getElementById('vrbtn');
  const rig = new THREE.Group(); rig.position.set(0, 0, 2.2); scene.add(rig);
  const R = { presenting: false, rig, hands: [], sim: null };

  /* ---------- hands: palm, four fingers and a thumb that curl around the controller's handle ----------
     WebXR grip space: the controller handle runs along Z with -Z toward the thumb, X is perpendicular to the palm
     (+X out of the back of the right hand, -X out of the back of the left), so -Y points where the fingers and a
     held pistol point. The hand is modelled in its own frame (fingers -Z, palm facing -Y, thumb to the side) and
     turned into grip space, palm against the handle, fingers wrapping it, thumb on top. */
  const skinM = new THREE.MeshStandardMaterial({ color: 0xd9a58a, roughness: .52, skinning: true });   // natural skin, a little pink
  const nailM = new THREE.MeshStandardMaterial({ color: 0xefc9bb, roughness: .25 });
  const nailGeo = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);   // a shallow dome
  const ss = (a, b, x) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // a superellipse cross-section: e=2 is an ellipse, higher is boxier
  const sup = (t, e) => Math.sign(t) * Math.pow(Math.abs(t), 2 / e);

  /* One skinned mesh per hand, lofted from cross-sections like a hand-modelled low-poly mesh: a palm that is
     boxy-round and thicker at the heel, four tapered fingers with three phalanges each (knuckle bumps on the back,
     pads underneath, a round tip and a nail), and a thumb whose thick metacarpal is the ball of the thumb.
     Built straight (open hand) and posed with bones. Frame: fingers -Z, palm faces -Y, back of the hand +Y. */
  const FING = [   // [proximal, middle, distal] lengths, half-width at the knuckle, MCP x (thumb side +), z, rest spread
    { L: [.041, .025, .021], r: .0094, x: .0305, z: -.037, spread: .07 },
    { L: [.045, .028, .022], r: .0098, x: .0102, z: -.040, spread: .015 },
    { L: [.042, .027, .021], r: .0092, x: -.0102, z: -.038, spread: -.05 },
    { L: [.033, .02, .018], r: .0081, x: -.0295, z: -.032, spread: -.13 },
  ];
  function makeHandMesh(side) {
    const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), skinM);
    const bones = [], B = (parent, x, y, z) => { const b = new THREE.Bone(); b.position.set(x, y, z); (parent || mesh).add(b); bones.push(b); return b; };
    const root = B(null, 0, 0, 0);
    const fingers = FING.map(f => {
      const b0 = B(root, side * f.x, .003, f.z); b0.rotation.y = side * f.spread;
      const b1 = B(b0, 0, 0, -f.L[0]), b2 = B(b1, 0, 0, -f.L[1]);
      return [b0, b1, b2];
    });
    const thBase = B(root, side * .024, -.006, .026); thBase.rotation.set(-.38, -side * .6, -side * .9, 'YXZ');   // out to the side and a little in front of the palm, nail turned outwards
    const c0 = B(thBase, 0, 0, 0), c1 = B(c0, 0, 0, -.044), c2 = B(c1, 0, 0, -.031);
    mesh.updateMatrixWorld(true);
    const bi = b => bones.indexOf(b);

    const P = [], N = [], SI = [], SW = [], IDX = [];
    const tv = new V3();
    // rings: [{ m: Matrix4 (ring frame, ring lies in its XY plane), w, h, e, bulge(theta)->scale, wt: [[bone, weight], [bone, weight]] }]
    function loft(rings, M, closeEnd, closeStart) {
      const base = P.length / 3;
      for (const r of rings) for (let k = 0; k < M; k++) {
        const th = k / M * Math.PI * 2, cx = Math.cos(th), cy = Math.sin(th), bz = r.bulge ? r.bulge(th) : 1;
        tv.set(sup(cx, r.e) * r.w * bz, sup(cy, r.e) * r.h * bz + (r.dy || 0), 0).applyMatrix4(r.m);
        P.push(tv.x, tv.y, tv.z);
        SI.push(bi(r.wt[0][0]), r.wt[1] ? bi(r.wt[1][0]) : 0, 0, 0); SW.push(r.wt[0][1], r.wt[1] ? r.wt[1][1] : 0, 0, 0);
      }
      for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < M; k++) {
        const a = base + i * M + k, b = base + i * M + (k + 1) % M, c = a + M, d = b + M;
        IDX.push(a, c, b, b, c, d);
      }
      if (closeEnd) {   // a fan to the last ring's centre
        const last = rings[rings.length - 1]; tv.set(0, last.dy || 0, 0).applyMatrix4(last.m);
        const ci = P.length / 3; P.push(tv.x, tv.y, tv.z); SI.push(bi(last.wt[0][0]), 0, 0, 0); SW.push(1, 0, 0, 0);
        const s0 = base + (rings.length - 1) * M;
        for (let k = 0; k < M; k++) IDX.push(s0 + k, ci, s0 + (k + 1) % M);
      }
      if (closeStart) {
        const r0 = rings[0]; tv.set(0, r0.dy || 0, 0).applyMatrix4(r0.m);
        const ci = P.length / 3; P.push(tv.x, tv.y, tv.z); SI.push(bi(r0.wt[0][0]), 0, 0, 0); SW.push(1, 0, 0, 0);
        for (let k = 0; k < M; k++) IDX.push(base + k, base + (k + 1) % M, ci);
      }
    }
    const blendW = (s, joints, bs, bw) => {   // two-bone weights along a chain
      for (let j = 0; j < joints.length; j++) if (s < joints[j] + bw) {
        const t = ss(joints[j] - bw, joints[j] + bw, s);
        return [[bs[j], 1 - t], [bs[j + 1], t]];
      }
      return [[bs[bs.length - 1], 1]];
    };

    // palm, from the forearm stub to the knuckles. [z, width, thickness, centre x (towards the thumb), centre y]
    const PALM = [[.1, .025, .021, 0, .001], [.08, .026, .021, 0, .001], [.06, .029, .018, .001, .001], [.042, .035, .019, .004, -.001],
      [.022, .04, .018, .004, -.001], [0, .042, .0155, .002, 0], [-.022, .043, .0135, .001, .001], [-.036, .042, .0115, 0, .002], [-.043, .037, .0065, 0, .002]];
    loft(PALM.map(([z, w, h, cx, cy]) => ({
      m: new THREE.Matrix4().makeTranslation(side * cx, cy, z), w, h, e: 2.7,
      // the back of the hand is flatter than the palm; the heel bulges on both sides
      bulge: th => 1 + (Math.sin(th) < 0 ? .08 * -Math.sin(th) : -.06 * Math.sin(th)),
      wt: [[root, 1]] })), 24, true, true);

    // fingers
    const tipRings = 5;
    fingers.forEach((bs, i) => {
      const f = FING[i], L = f.L[0] + f.L[1] + f.L[2], j1 = f.L[0], j2 = f.L[0] + f.L[1];
      const S = [-.014, -.007, 0, .007, .016, .026, j1 - .006, j1, j1 + .006, j1 + .014, j2 - .005, j2, j2 + .005, j2 + .011, L - .009];
      const mw = bs[0].matrixWorld, rings = [];
      const mk = (s, w, h, wt, bulge) => rings.push({ m: mw.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -s)), w, h, e: 2.15, wt, bulge });
      for (const s of S) {
        const u = THREE.MathUtils.clamp(s / L, 0, 1), w = f.r * (1.04 - .28 * u);
        const nearJ = Math.max(1 - Math.abs(s - j1) / .008, 1 - Math.abs(s - j2) / .007, s < .006 ? 1 - Math.abs(s) / .01 : 0, 0);
        // knuckles stand out on the back at each joint, pads swell underneath between them
        const bulge = th => { const sy = Math.sin(th); return 1 + (sy > 0 ? .1 * nearJ * sy : .07 * (1 - nearJ) * -sy); };
        const wt = s < .004 ? [[root, ss(.006, -.008, s)], [bs[0], 1 - ss(.006, -.008, s)]] : blendW(s, [j1, j2], bs, .0045);
        mk(s, w * (s < 0 ? 1.1 : 1), w * .9, wt, bulge);
      }
      // the round fingertip
      for (let k = 1; k <= tipRings; k++) { const a = k / tipRings * Math.PI / 2, w = f.r * .76 * Math.cos(a) + 1e-4;
        mk(L - .009 + .009 * Math.sin(a), w, w * .82, [[bs[2], 1]]); }
      loft(rings, 12, true);
      const nail = new THREE.Mesh(nailGeo, nailM); nail.scale.set(f.r * .6, f.r * .16, f.r * .95);
      nail.position.set(0, f.r * .55, -(f.L[2] - f.r * 1.55)); nail.rotation.x = .08; bs[2].add(nail);
    });

    // thumb: metacarpal (the ball of the thumb), proximal and distal phalanges
    {
      const bs = [c0, c1, c2], L = [.044, .031, .026], j1 = L[0], j2 = L[0] + L[1], T = j2 + L[2];
      const mw = c0.matrixWorld, rings = [];
      const mk = (s, w, h, wt, bulge) => rings.push({ m: mw.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -s)), w, h, e: 2.2, wt, bulge });
      const S = [-.006, .004, .014, .024, .034, j1 - .004, j1 + .002, j1 + .008, j1 + .018, j2 - .004, j2, j2 + .005, j2 + .012, T - .009];
      for (const s of S) {
        const w = s < j1 ? .0175 - .006 * Math.min(1, s / j1) : .0118 - .0022 * (s - j1) / (T - j1);
        const h = s < j1 ? w * .92 : w * .86;
        const wt = s < .01 ? [[root, ss(.012, -.004, s)], [c0, 1 - ss(.012, -.004, s)]] : blendW(s, [j1, j2], bs, .005);
        mk(s, w, h, wt, th => 1 + .05 * Math.max(0, Math.sin(th)));
      }
      for (let k = 1; k <= tipRings; k++) { const a = k / tipRings * Math.PI / 2, w = .0096 * .78 * Math.cos(a) + 1e-4;
        mk(T - .009 + .009 * Math.sin(a), w, w * .84, [[c2, 1]]); }
      loft(rings, 12, true);
      const nail = new THREE.Mesh(nailGeo, nailM); nail.scale.set(.0062, .0016, .009);
      nail.position.set(0, .0068, -(L[2] - .0135)); nail.rotation.x = .08; c2.add(nail);
    }

    const geo = mesh.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
    geo.setIndex(IDX); geo.computeVertexNormals();
    mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
    mesh.frustumCulled = false; mesh.castShadow = true;
    const tips = fingers.map((bs, i) => { const t = new THREE.Object3D(); t.position.z = -FING[i].L[2]; bs[2].add(t); return t; });
    const tt = new THREE.Object3D(); tt.position.z = -.026; c2.add(tt); tips.push(tt);
    return { mesh, fingers, thumb: [c0, c1, c2], tips };
  }
  function makeHand(side) {   // side 1 = left, -1 = right
    const g = new THREE.Group(), frame = new THREE.Group();
    // hand frame -> grip space: fingers (-Z) -> -Y, palm normal (-Y) -> -X (right) / +X (left), thumb -> -Z
    const m = side < 0 ? new THREE.Matrix4().makeBasis(new V3(0, 0, 1), new V3(1, 0, 0), new V3(0, 1, 0))
                       : new THREE.Matrix4().makeBasis(new V3(0, 0, -1), new V3(-1, 0, 0), new V3(0, 1, 0));
    frame.quaternion.setFromRotationMatrix(m);
    frame.position.set(-side * .03, 0, .012);   // the palm sits against the handle, on the hand's side of it
    g.add(frame);
    const H = makeHandMesh(side); frame.add(H.mesh);
    g.visible = false; scene.add(g);
    return { g, fingers: H.fingers.map(f => f.map(j => ({ j }))), thumb: H.thumb, tips: H.tips, mesh: H.mesh, side, curl: 0 };
  }
  // fingers curl around the handle; a pointing index finger rests on a trigger instead
  function pose(h, curl, point, trig) {
    h.curl += (curl - h.curl) * .4;
    h.fingers.forEach((f, i) => {
      const c = i === 0 && point ? .3 + .45 * (trig || 0) : h.curl;
      f[0].j.rotation.y = h.side * FING[i].spread * (1 - .8 * c);   // fingers come together in a fist
      f.forEach((s, k) => s.j.rotation.x = -c * [1.2, 1.35, .95][k]);   // closes round a handle ~4 cm thick
    });
    const c = h.curl, [t0, t1, t2] = h.thumb;
    t0.rotation.set(-c * .2, 0, 0); t1.rotation.x = -.1 - c * .4; t2.rotation.x = -.1 - c * .5;   // thumb closes over the fingers
  }

  /* ---------- weapons ---------- */
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, metalness: .6, roughness: .35 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xd8dadf, metalness: .95, roughness: .16 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: .8 });
  function makeGun() {
    const g = new THREE.Group();
    const slide = new THREE.Mesh(new THREE.BoxGeometry(.032, .036, .19), metal); slide.position.set(0, .045, -.06); g.add(slide);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(.03, .1, .045), grip); handle.position.set(0, -.005, .005); handle.rotation.x = .25; g.add(handle);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(.008, .008, .05), metal); guard.position.set(0, .012, -.035); g.add(guard);
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, .05, -.16); g.add(muzzle);
    const flash = new THREE.Mesh(new THREE.SphereGeometry(.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false }));
    flash.position.copy(muzzle.position); flash.scale.set(1, 1, 2.2); g.add(flash);
    const light = new THREE.PointLight(0xffb45a, 0, 3); light.position.copy(muzzle.position); g.add(light);
    g.traverse(m => { if (m.isMesh) m.castShadow = true; });
    scene.add(g);
    return { kind: 'gun', g, muzzle, flash, light, held: null, v: new V3(), w: new V3(), kick: 0, cool: 0, home: new V3(-.25, 1.02, 1.55) };
  }
  function makeKnife() {
    const g = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(.014, .016, .11, 10), grip); handle.rotation.x = Math.PI / 2; g.add(handle);
    const guardM = new THREE.Mesh(new THREE.BoxGeometry(.05, .01, .012), metal); guardM.position.z = -.058; g.add(guardM);
    const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.lineTo(.026, 0); shape.lineTo(.02, .14); shape.quadraticCurveTo(.012, .19, 0, .205); shape.lineTo(0, 0);
    const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: .0035, bevelEnabled: true, bevelThickness: .0012, bevelSize: .0012, bevelSegments: 1 }), steel);
    blade.rotation.x = -Math.PI / 2; blade.position.set(-.012, -.002, -.062); g.add(blade);
    const base = new THREE.Object3D(); base.position.set(0, 0, -.07); g.add(base);
    const tip = new THREE.Object3D(); tip.position.set(0, 0, -.265); g.add(tip);
    g.traverse(m => { if (m.isMesh) m.castShadow = true; });
    scene.add(g);
    return { kind: 'knife', g, blade, base, tip, held: null, v: new V3(), w: new V3(), cool: 0, lastTip: new V3(), home: new V3(.25, 1.02, 1.55), bloody: 0 };
  }
  const gun = makeGun(), knife = makeKnife(), WEAP = [gun, knife];
  // a table to pick them up from
  const table = new THREE.Mesh(new THREE.BoxGeometry(.9, .05, .45), new THREE.MeshStandardMaterial({ color: 0x3a3733, roughness: .8 }));
  table.position.set(0, .975, 1.55); table.receiveShadow = table.castShadow = true;
  const tableG = new THREE.Group(); tableG.add(table); tableG.visible = false; scene.add(tableG);
  for (const x of [-.4, .4]) for (const z of [-.18, .18]) { const l = new THREE.Mesh(new THREE.BoxGeometry(.04, .95, .04), table.material); l.position.set(x, .475, 1.55 + z); tableG.add(l); }
  function home(w) { w.held = null; w.g.position.copy(w.home); w.g.quaternion.setFromEuler(new THREE.Euler(0, w.kind === 'gun' ? .4 : -.3, Math.PI / 2)); w.v.set(0, 0, 0); w.w.set(0, 0, 0); w.free = false; }
  home(gun); home(knife);
  for (const w of WEAP) w.g.visible = false;

  /* ---------- input ---------- */
  function newState() { return { pos: new V3(), quat: new Q4(), squeeze: 0, trigger: 0, a: false, b: false, stick: [0, 0], ok: false }; }
  const ctrls = [0, 1].map(i => {
    const grip = renderer.xr.getControllerGrip(i), c = { grip, side: null, gp: null, state: newState(), prev: {} };
    rig.add(grip);
    grip.addEventListener('connected', e => { c.side = e.data.handedness; c.gp = e.data.gamepad; });
    grip.addEventListener('disconnected', () => { c.side = null; c.gp = null; });
    return c;
  });
  // hand 0 = left, 1 = right
  for (let i = 0; i < 2; i++) R.hands.push(Object.assign(makeHand(i === 0 ? 1 : -1), { i, st: newState(), hist: [], vel: new V3(), holding: null, grabbed: null, punchT: 0, prevBtn: {} }));
  function readInput() {
    if (R.sim) { for (let i = 0; i < 2; i++) Object.assign(R.hands[i].st, R.sim[i]); return; }
    for (const c of ctrls) {
      if (!c.side || c.side === 'none') continue;
      const h = R.hands[c.side === 'left' ? 0 : 1], s = h.st, gp = c.gp;
      c.grip.updateMatrixWorld(); c.grip.getWorldPosition(s.pos); c.grip.getWorldQuaternion(s.quat); s.ok = true;
      if (gp) {
        const bt = gp.buttons;
        s.trigger = bt[0] ? bt[0].value : 0; s.squeeze = bt[1] ? bt[1].value : 0;
        s.a = !!(bt[4] && bt[4].pressed); s.b = !!(bt[5] && bt[5].pressed);
        s.stick = [gp.axes[2] || 0, gp.axes[3] || 0];
      }
      h.gp = gp;
    }
  }
  const haptic = (h, k, ms) => { const a = h.gp && h.gp.hapticActuators && h.gp.hapticActuators[0]; if (a && a.pulse) a.pulse(k, ms); };

  /* ---------- session ---------- */
  let saved = null;
  if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then(ok => { if (ok) btn.hidden = false; }).catch(() => {});
  btn.onclick = async () => {
    if (R.presenting) { renderer.xr.getSession() && renderer.xr.getSession().end(); return; }
    try {
      const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local-floor');
      renderer.xr.setFramebufferScaleFactor(.85);   // standalone headsets: a little under native resolution
      await renderer.xr.setSession(s);
      start(); s.addEventListener('end', stop);
    } catch (e) { btn.textContent = 'VR FAILED: ' + e.message; }
  };
  function start() {
    sfx.init();
    saved = { pos: camera.position.clone(), quat: camera.quaternion.clone(), shadow: o.sun.shadow.mapSize.x };
    camera.position.set(0, 0, 0); camera.quaternion.identity(); rig.add(camera);
    rig.position.set(0, 0, 2.2); rig.rotation.set(0, 0, 0);
    perf(true);
    R.presenting = true; btn.textContent = 'EXIT VR';
    for (const h of R.hands) h.g.visible = true; for (const w of WEAP) w.g.visible = true; tableG.visible = true;
    const t = document.getElementById('title'); if (t) t.remove();
  }
  // VR performance mode: small shadow map redrawn every third frame, lighter physics, fewer blood particles
  function perf(on) {
    if (on) {
      o.sun.shadow.mapSize.set(512, 512); if (o.sun.shadow.map) { o.sun.shadow.map.dispose(); o.sun.shadow.map = null; }
      renderer.shadowMap.autoUpdate = false; R.shadowN = 0;
      saved.cfg = { hz: CFG.hz, iterations: CFG.iterations, substeps: CFG.substeps };
      Object.assign(CFG, { hz: 60, iterations: 10, substeps: 2 });
      blood.lite = true;
    }
  }
  R.perf = perf;
  function stop() {
    R.presenting = false; btn.textContent = 'ENTER VR';
    scene.add(camera); camera.position.copy(saved.pos); camera.quaternion.copy(saved.quat);
    o.sun.shadow.mapSize.set(saved.shadow, saved.shadow); if (o.sun.shadow.map) { o.sun.shadow.map.dispose(); o.sun.shadow.map = null; }
    renderer.shadowMap.autoUpdate = true; blood.lite = false;
    if (saved.cfg) Object.assign(CFG, saved.cfg);
    for (const h of R.hands) { if (h.grabbed) h.grabbed.release(); h.grabbed = null; h.g.visible = false; }
    for (const w of WEAP) { home(w); w.g.visible = false; } tableG.visible = false;
  }
  // testing without a headset: same update, input from R.sim
  R.simulate = on => { if (on) { R.sim = [newState(), newState()]; R.sim.forEach(s => s.ok = true); saved = saved || { pos: camera.position.clone(), quat: camera.quaternion.clone(), shadow: o.sun.shadow.mapSize.x }; perf(true); R.presenting = true; for (const h of R.hands) h.g.visible = true; for (const w of WEAP) w.g.visible = true; tableG.visible = true; } else { R.sim = null; stop(); } return R.sim; };

  /* ---------- per frame ---------- */
  const tv = new V3(), tq = new Q4(), head = new V3(), fwd = new V3();
  // where a held object sits in the hand (grip space)
  // barrel and blade point along the controller's forward (-Z of the grip pose)
  // pistol: handle along the controller's handle, barrel forward (-Y) and tilted ~35 degrees up towards the thumb, like a real
  // pistol grip; knife: held in the fist, blade out of the top (thumb side), edge facing forward, a little forward of the handle
  const HOLD = {
    gun: { p: new V3(0, -.014, .006), q: new Q4().setFromEuler(new THREE.Euler(-Math.PI / 2 + .6, 0, 0)) },   // grip rod is raked ~40deg, so pitch the barrel up to level; handle sits in the closed fingers
    knife: { p: new V3(0, -.004, .028), q: new Q4().setFromEuler(new THREE.Euler(-.3, 0, Math.PI / 2)) },
  };
  R.HOLD = HOLD;
  function nearestGuy(p, maxD) {
    let best = null;
    for (const g of o.guys()) { const n = g.near(p); if (n && n.d < maxD && (!best || n.d < best.n.d)) best = { g, n }; }
    return best;
  }
  function pressed(h, k) { const now = h.st[k] > .5 || h.st[k] === true, was = h.prevBtn[k]; h.prevBtn[k] = now; return now && !was; }

  R.update = (dt, sdt) => {
    if (!renderer.shadowMap.autoUpdate && ++R.shadowN % 3 === 0) renderer.shadowMap.needsUpdate = true;
    readInput();
    // locomotion
    camera.getWorldPosition(head); camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const L = R.hands[0].st, Rh = R.hands[1].st;
    const mx = L.stick[0], mz = L.stick[1];
    if (Math.abs(mx) + Math.abs(mz) > .15) {
      const right = new V3(-fwd.z, 0, fwd.x);
      rig.position.addScaledVector(fwd, -mz * 1.8 * dt).addScaledVector(right, mx * 1.8 * dt);
      rig.position.x = THREE.MathUtils.clamp(rig.position.x, -ROOM + .3, ROOM - .3); rig.position.z = THREE.MathUtils.clamp(rig.position.z, -ROOM + .3, ROOM - .3);
    }
    if (Math.abs(Rh.stick[0]) > .7) { if (!R.turned) { R.turned = true; const a = -Math.sign(Rh.stick[0]) * Math.PI / 6; rig.position.sub(head).applyAxisAngle(new V3(0, 1, 0), a).add(head); rig.rotation.y += a; R.turnedNow = true; } }
    else R.turned = false;
    rig.updateMatrixWorld(true);
    if (!R.sim) readInput();   // hands again, now that the rig has moved

    for (const h of R.hands) {
      const s = h.st; if (!s.ok) continue;
      // velocity from recent positions
      h.hist.push([s.pos.clone(), performance.now() / 1000, dt]); if (h.hist.length > 6) h.hist.shift();
      if (h.hist.length > 2) { const a = h.hist[0], b = h.hist[h.hist.length - 1], T = h.hist.slice(1).reduce((t, x) => t + x[2], 0); h.vel.copy(b[0]).sub(a[0]).divideScalar(Math.max(1e-3, T)); }
      h.g.position.copy(s.pos); h.g.quaternion.copy(s.quat);
      h.punchT -= dt;
      // grip: weapons stick to the hand (squeeze again to drop or throw); body parts are held while you squeeze
      const sq = s.squeeze > .55, down = sq && !h.sq, up = !sq && h.sq; h.sq = sq;
      if (down) {
        if (h.holding) { const w = h.holding; h.holding = null; w.held = null; w.free = true; w.v.copy(h.vel); }
        else {
          const w = WEAP.find(w => !w.held && w.g.position.distanceTo(s.pos) < .17);
          if (w) { h.holding = w; w.held = h; w.free = false; sfx.thud(1.2); haptic(h, .4, 40); }
          else { const n = nearestGuy(s.pos, .1); if (n) { n.g.grab(n.n.point); h.grabbed = n.g; haptic(h, .6, 50); } }
        }
      }
      if (up && h.grabbed) { h.grabbed.release(); h.grabbed = null; }
      if (h.grabbed) h.grabbed.moveGrab(s.pos.clone());
      pose(h, Math.max(s.squeeze, h.holding ? 1 : 0, s.trigger * .6), h.holding && h.holding.kind === 'gun', s.trigger);
      h.g.visible = true;
      // punch: an empty hand moving fast into him
      if (!h.holding && !h.grabbed && h.punchT <= 0) {
        const sp = h.vel.length();
        if (sp > 1.5) {
          const knuck = tv.set(h.side * -.02, -.055, -.01).applyQuaternion(s.quat).add(s.pos);
          const n = nearestGuy(knuck, .03);
          if (n) {
            const dir = h.vel.clone().normalize();
            n.g.hit(n.n.point, n.n.n, dir, { kind: 'punch', power: THREE.MathUtils.clamp(sp / 3.2, .5, 2.2) });
            h.punchT = .28; haptic(h, Math.min(1, sp / 4), 70);
          }
        }
      }
      // buttons
      if (h.i === 1 && pressed(h, 'a')) summon(gun, h);
      if (h.i === 0 && pressed(h, 'a')) summon(knife, h);
      if (h.i === 1 && pressed(h, 'b')) o.slow();
      if (h.i === 0 && pressed(h, 'b')) { o.reset(); for (const w of WEAP) if (!w.held) home(w); }
    }
    // weapons
    for (const w of WEAP) {
      w.cool -= dt;
      if (w.held) {
        const s = w.held.st, H = HOLD[w.kind];
        w.g.quaternion.copy(s.quat).multiply(H.q);
        w.g.position.copy(H.p).applyQuaternion(s.quat).add(s.pos);
      } else if (w.free) {   // dropped or thrown: falls, bounces, comes to rest
        w.v.y -= 9.8 * dt; w.g.position.addScaledVector(w.v, dt);
        const gy = Math.max(PH.groundY(w.g.position.x, w.g.position.z), Math.abs(w.g.position.x - table.position.x) < .45 && Math.abs(w.g.position.z - table.position.z) < .22 ? 1.0 : 0) + .02;
        if (w.g.position.y < gy) { w.g.position.y = gy; if (w.v.y < -1) sfx.thud(Math.abs(w.v.y)); w.v.y *= -.25; w.v.x *= .6; w.v.z *= .6; if (w.v.lengthSq() < .01) w.free = false; }
        for (const ax of ['x', 'z']) if (Math.abs(w.g.position[ax]) > ROOM - .05) { w.g.position[ax] = Math.sign(w.g.position[ax]) * (ROOM - .05); w.v[ax] *= -.3; }
      }
      w.g.updateMatrixWorld(true);
    }
    // gun: trigger fires along the barrel
    if (gun.held) {
      const h = gun.held;
      if (pressed(h, 'trigger') && gun.cool <= 0) {
        const at = gun.muzzle.getWorldPosition(new V3()), dir = new V3(0, 0, -1).applyQuaternion(gun.g.getWorldQuaternion(tq));
        sfx.shot(); gun.cool = .12; gun.kick = 1; haptic(h, 1, 80);
        o.shootRay(at, dir);
        gun.flash.material.opacity = 1; gun.light.intensity = 4; gun.flash.rotation.z = rnd(0, 6);
      }
    }
    gun.kick *= Math.exp(-dt * 18); gun.flash.material.opacity *= Math.exp(-dt * 40); gun.light.intensity *= Math.exp(-dt * 40);
    if (gun.held && gun.kick > .01) { gun.g.rotateX(gun.kick * .35); gun.g.translateZ(gun.kick * .03); }
    // knife: the blade slices when swung, stabs when thrust point first
    if (knife.held || knife.free) {
      const b0 = knife.base.getWorldPosition(new V3()), t1 = knife.tip.getWorldPosition(new V3());
      if (R.turnedNow) { knife.lastTip.copy(t1); R.turnedNow = false; }
      const tipV = t1.clone().sub(knife.lastTip).divideScalar(Math.max(dt, 1e-3)); knife.lastTip.copy(t1);
      const bladeDir = t1.clone().sub(b0), bl = bladeDir.length(); bladeDir.normalize();
      const sp = tipV.length();
      if (knife.cool <= 0 && sp > 1.1 && sp < 14) {   // faster than any real swing = a teleport or a snap turn, not a stroke
        const skins = o.guys().map(g => g.skin);
        const ray = new THREE.Raycaster(b0, bladeDir, 0, bl);
        let h = ray.intersectObjects(skins, false)[0];
        if (!h) { const back = t1.clone().addScaledVector(tipV, -dt); const d = t1.clone().sub(back), L2 = d.length(); if (L2 > 1e-4) h = new THREE.Raycaster(back, d.normalize(), 0, L2).intersectObjects(skins, false)[0]; }
        if (h) {
          const g = h.object.userData.guy, along = tipV.dot(bladeDir) / sp;
          if (along > .75) {   // thrust: a stab wound
            g.hit(h.point, bladeDir.clone().negate(), bladeDir.clone(), { kind: 'shot', vert: h.face.a, power: .6 });
            knife.cool = .35;
          } else {
            // a fast, committed swing goes through; a lighter one opens a gash along the blade's path
            R.lastSp = +sp.toFixed(2);
            if (sp >= 2.2) {
              const N = bladeDir.clone().cross(tipV).normalize();
              const r = g.cut(h.point, N, { dir: tipV.clone().normalize(), force: Math.min(2.5, sp * .35) });
              knife.cool = r ? .3 : .12;
              if (r) knife.bloody = 1;
            } else {
              const along = tipV.clone().normalize(), A = h.point.clone().addScaledVector(along, -.035), B = h.point.clone().addScaledVector(along, .035);
              o.gashWorld(g, A, B, along); knife.cool = .25; knife.bloody = Math.max(knife.bloody, .6);
            }
          }
          if (knife.held) haptic(knife.held, 1, 90);
        }
      }
    }
    if (knife.bloody > 0) { knife.bloody -= dt * .02; knife.blade.material = knife.bloody > .05 ? bloodySteel : steel; }
  };
  const bloodySteel = new THREE.MeshStandardMaterial({ color: 0x5a0a0e, metalness: .7, roughness: .25 });
  function summon(w, h) {
    for (const x of R.hands) if (x.holding === w) x.holding = null;
    if (h.holding && h.holding !== w) { h.holding.held = null; h.holding.free = true; h.holding.v.set(0, 0, 0); }
    h.holding = w; w.held = h; w.free = false; haptic(h, .5, 40); sfx.thud(1);
  }
  R.gun = gun; R.knife = knife;
  return R;
}
