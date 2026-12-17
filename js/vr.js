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
  const skinM = new THREE.MeshStandardMaterial({ color: 0xc8966b, roughness: .55 });   // the player's hands: tan, like him
  const nailM = new THREE.MeshStandardMaterial({ color: 0xe0b8a0, roughness: .35 });
  const segGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), knuckleGeo = new THREE.SphereGeometry(1, 12, 8);
  function bone(parent, L, r0, r1, nail) {   // a finger segment along -Z from its joint, rounded at the joint
    const j = new THREE.Group(); parent.add(j);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, L, 10, 1, true), skinM); c.rotation.x = Math.PI / 2; c.position.z = -L / 2; j.add(c);
    const k = new THREE.Mesh(knuckleGeo, skinM); k.scale.setScalar(r0); j.add(k);
    if (nail) {
      const tip = new THREE.Mesh(knuckleGeo, skinM); tip.scale.setScalar(r1); tip.position.z = -L; j.add(tip);
      const n = new THREE.Mesh(knuckleGeo, nailM); n.scale.set(r1 * .75, r1 * .3, r1 * .9); n.position.set(0, r1 * .8, -L + r1 * .2); j.add(n);
    }
    return j;
  }
  function makeHand(side) {   // side 1 = left, -1 = right
    const g = new THREE.Group(), frame = new THREE.Group(), fingers = [];
    // hand frame -> grip space: fingers (-Z) -> -Y, palm normal (-Y) -> -X (right) / +X (left), thumb -> -Z
    const m = side < 0 ? new THREE.Matrix4().makeBasis(new V3(0, 0, 1), new V3(1, 0, 0), new V3(0, 1, 0))
                       : new THREE.Matrix4().makeBasis(new V3(0, 0, -1), new V3(-1, 0, 0), new V3(0, 1, 0));
    frame.quaternion.setFromRotationMatrix(m);
    frame.position.set(-side * .034, 0, .012);   // the palm sits against the handle, on the hand's side of it
    g.add(frame);
    // palm and the back of the hand: a rounded block, wider at the knuckles
    const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), skinM); palm.scale.set(.043, .017, .05); palm.position.set(0, 0, .012); frame.add(palm);
    const heel = new THREE.Mesh(knuckleGeo, skinM); heel.scale.set(.036, .019, .03); heel.position.set(side * .006, -.002, .045); frame.add(heel);
    const wrist = new THREE.Mesh(new THREE.CylinderGeometry(.024, .022, .035, 14), skinM); wrist.rotation.x = Math.PI / 2; wrist.scale.set(1, 1, .7); wrist.position.set(0, .002, .072); frame.add(wrist);
    const wend = new THREE.Mesh(knuckleGeo, skinM); wend.scale.set(.023, .016, .012); wend.position.set(0, .002, .089); frame.add(wend);
    const len = [[.044, .026, .02], [.047, .029, .021], [.044, .027, .02], [.035, .021, .017]], rad = [.0098, .0102, .0096, .0084];
    for (let i = 0; i < 4; i++) {
      const root = new THREE.Group(); root.position.set(side * (i - 1.5) * -.0205, .001, -.034 + Math.abs(i - 1.3) * .004); frame.add(root);
      let parent = root; const segs = [];
      for (let k = 0; k < 3; k++) {
        const r0 = rad[i] * [1, .9, .8][k], r1 = rad[i] * [.9, .8, .72][k];
        const j = bone(parent, len[i][k], r0, r1, k === 2);
        if (k) j.position.z = -len[i][k - 1];
        segs.push({ j }); parent = j;
      }
      fingers.push(segs);
    }
    // thumb: from the heel of the hand, angled across the palm
    const th = new THREE.Group(); th.position.set(side * .034, -.008, .028); th.rotation.set(-.35, side * .18, 0); frame.add(th);
    const t1 = bone(th, .035, .012, .011, false), t2 = bone(t1, .028, .0105, .0095, true); t2.position.z = -.035;
    g.traverse(o => { if (o.isMesh) o.castShadow = true; });
    g.visible = false; scene.add(g);
    return { g, fingers, th, t2, side, curl: 0 };
  }
  // fingers curl around the handle; a pointing index finger rests on a trigger instead
  function pose(h, curl, point, trig) {
    h.curl += (curl - h.curl) * .4;
    h.fingers.forEach((f, i) => {
      const c = i === 0 && point ? .35 + .5 * (trig || 0) : h.curl;
      f.forEach((s, k) => s.j.rotation.x = -c * [1.15, 1.3, .9][k]);   // closes round a handle ~4 cm thick
    });
    h.th.rotation.x = -.35 - h.curl * .45; h.t2.rotation.x = -h.curl * .45;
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
