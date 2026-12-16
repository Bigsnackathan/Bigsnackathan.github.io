/* The guy.
   On his feet: an inverted-pendulum balance controller with capture-point stepping (the stumble).
   Off his feet: a 16-part active ("euphoria") ragdoll: capsule limbs, hands and feet, self-collision,
   swing-twist joint limits, and muscles that brace, curl, clutch wounds, writhe, and fade when he dies.
   Joint friction, spin cap and local muscle give are adapted from Blacktop Knuckles (ragdoll-overhaul.js). */
function makeGuy(model, scene, blood, skinBlood, sfx, ROOM) {
  const V3 = THREE.Vector3, Q4 = THREE.Quaternion, clamp = THREE.MathUtils.clamp;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const UP = new V3(0, 1, 0);
  const v = (x, y, z) => new V3(x, y, z);
  const nrm = (x, y, z) => new V3(x, y, z).normalize();

  /* ---------- body parts (rest pose, world space; the model faces +Z, his left is +X) ---------- */
  const SH = 1.3748, WR = 1.3689;
  const DEF = [
    { n: 'pelvis', bone: 'Hips', j: v(0, .875, -.012), e: v(0, .955, -.010), m: 11, box: [v(0, .89, -.008), v(.112, .072, .082)] },
    { n: 'belly', bone: 'Spine', par: 'pelvis', j: v(0, .955, -.010), e: v(0, 1.23, -.005), m: 10, box: [v(0, 1.075, -.005), v(.104, .108, .074)] },
    { n: 'chest', bone: 'UpperChest', par: 'belly', j: v(0, 1.23, -.005), e: v(0, 1.39, -.005), m: 14, box: [v(0, 1.30, -.005), v(.117, .098, .079)] },
    { n: 'head', bone: 'Neck', par: 'chest', j: v(0, 1.39, -.005), e: v(0, 1.78, .01), m: 5.5,
      sph: [[v(0, 1.665, .005), .104], [v(0, 1.585, .035), .07], [v(0, 1.47, -.005), .042]] },
  ];
  for (const [t, s] of [['L', 1], ['R', -1]]) DEF.push(
    { n: 'ua' + t, bone: 'UpperArm' + t, par: 'chest', side: s, j: v(s * .125, SH, 0), e: v(s * .327, SH - .0015, -.004), m: 2.3, cap: [.034, [.25, .55, .85]] },
    { n: 'la' + t, bone: 'LowerArm' + t, par: 'ua' + t, side: s, j: v(s * .327, SH - .0015, -.004), e: v(s * .527, WR, 0), m: 1.5, cap: [.026, [.15, .5, .85]] },
    { n: 'hand' + t, bone: 'Hand' + t, par: 'la' + t, side: s, j: v(s * .527, WR, 0), e: v(s * .66, WR - .002, 0), m: .7, box: [v(s * .594, WR - .002, -.004), v(.066, .014, .043)] },
    { n: 'ul' + t, bone: 'UpperLeg' + t, par: 'pelvis', side: s, j: v(s * .0714, .865, -.012), e: v(s * .0816, .443, -.006), m: 8, cap: [.047, [.2, .45, .7, .92]] },
    { n: 'll' + t, bone: 'LowerLeg' + t, par: 'ul' + t, side: s, j: v(s * .0816, .443, -.006), e: v(s * .0903, .082, -.022), m: 3.8, cap: [.035, [.12, .4, .68, .93]] },
    { n: 'foot' + t, bone: 'Foot' + t, par: 'll' + t, side: s, j: v(s * .0903, .082, -.022), e: v(s * .096, .02, .135), m: 1.3, box: [v(s * .093, .036, .038), v(.036, .034, .1)] });

  const P = {}, ORDER = [];
  for (const d of DEF) {
    const p = Object.assign({}, d, { c: d.j.clone().add(d.e).multiplyScalar(.5), D: new Q4(), jw: d.j.clone(), weak: 0 });
    p.bone = model.getObjectByName(d.bone);
    if (!p.bone) throw new Error('missing bone ' + d.bone);
    P[p.n] = p; ORDER.push(p);
  }
  model.updateMatrixWorld(true);

  // relaxed, curled fingers (rotations about each finger joint, in the parent's rest frame)
  const FING = [];
  for (const [t, s] of [['L', 1], ['R', -1]]) for (const f of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) for (let i = 1; i <= 3; i++) {
    const b = model.getObjectByName(f + i + t);
    if (!b) continue;
    const pq = b.parent.getWorldQuaternion(new Q4()).invert();
    const ax = (f === 'Thumb' ? v(1, 0, 0) : v(0, 0, -s)).applyQuaternion(pq);
    FING.push({ b, q0: b.quaternion.clone(), ax, hand: t === 'L' ? 0 : 1, k: f === 'Thumb' ? .45 : (i === 1 ? .8 : 1.1) });
  }
  const bones = [];
  model.traverse(o => { if (o.isBone) bones.push({ o, p: o.position.clone(), q: o.quaternion.clone() }); });
  for (const p of ORDER) p.restQ = p.bone.getWorldQuaternion(new Q4());
  const hipsRest = P.pelvis.bone.getWorldPosition(new V3());

  const tq = new Q4(), tv = new V3();
  function apply() {
    for (const p of ORDER) {
      const b = p.bone;
      b.parent.updateWorldMatrix(true, false);
      b.parent.getWorldQuaternion(tq);
      b.quaternion.copy(tq.invert()).multiply(p.D).multiply(p.restQ);
      if (p.n === 'pelvis') {
        tv.copy(hipsRest).sub(p.j).applyQuaternion(p.D).add(p.jw);
        b.position.copy(b.parent.worldToLocal(tv));
      }
      b.updateMatrix(); b.updateWorldMatrix(false, false);
    }
    for (const f of FING) f.b.quaternion.setFromAxisAngle(f.ax, G.grip[f.hand] * f.k).multiply(f.q0);
    model.updateMatrixWorld(true);
  }
  function fk() {
    for (const p of ORDER) if (p.par) {
      const q = P[p.par];
      p.jw.copy(p.j).sub(q.j).applyQuaternion(q.D).add(q.jw);
    }
  }
  const partCenter = p => p.c.clone().sub(p.j).applyQuaternion(p.D).add(p.jw);

  /* ---------- two-bone IK ---------- */
  const M4 = new THREE.Matrix4();
  const basis = (dir, pole, out) => {
    const y = dir.clone().normalize();
    const z = pole.clone().addScaledVector(y, -pole.dot(y));
    if (z.lengthSq() < 1e-8) z.set(y.y, y.z, y.x).addScaledVector(y, -z.dot(y));
    z.normalize();
    return out.setFromRotationMatrix(M4.makeBasis(y.clone().cross(z), y, z));
  };
  function ik(up, lo, target, pole, restPole) {
    const a = up.j.distanceTo(up.e), b = lo.j.distanceTo(lo.e);
    const to = target.clone().sub(up.jw);
    const d = clamp(to.length(), Math.abs(a - b) + .01, a + b - .002);
    to.normalize();
    const side = pole.clone().addScaledVector(to, -pole.dot(to)).normalize();
    const cs = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const du = to.clone().multiplyScalar(cs).addScaledVector(side, Math.sqrt(1 - cs * cs));
    const mid = up.jw.clone().addScaledVector(du, a);
    const dl = up.jw.clone().addScaledVector(to, d).sub(mid);
    basis(du, pole, up.D).multiply(basis(up.e.clone().sub(up.j), restPole, new Q4()).invert());
    basis(dl, pole, lo.D).multiply(basis(lo.e.clone().sub(lo.j), restPole, new Q4()).invert());
    lo.jw.copy(mid);
  }

  /* ---------- state ---------- */
  const G = { mode: 'idle', health: 100, cons: 1, t: 0, wounds: [], P, grip: [.45, .45], kills: 0 };
  const com = new V3(), vel = new V3(), feet = [new V3(), new V3()];
  let heading = 0, step = null, balance = 1, crouch = 0, calmT = 0, lastFoot = 1;
  const jerk = { x: 0, z: 0, vx: 0, vz: 0, hx: 0, hz: 0, hvx: 0, hvz: 0, tw: 0, vtw: 0 };
  const armT = [new V3(), new V3()], armInit = [false, false];
  let downT = 0, wait = 3, deadT = 0, stillT = 0, grab = null;
  const gripT = [.45, .45];

  function reset() {
    G.mode = 'idle'; G.health = 100; G.cons = 1; G.t = 0; G.mu = 1;
    for (const w of G.wounds) w.mesh.parent && w.mesh.parent.remove(w.mesh);
    G.wounds.length = 0;
    dropRag();
    for (const b of bones) { b.o.position.copy(b.p); b.o.quaternion.copy(b.q); }
    for (const p of ORDER) { p.D.identity(); p.jw.copy(p.j); p.weak = 0; }
    for (const t of 'LR') { P['ua' + t].D.copy(R0['ua' + t]); P['la' + t].D.copy(R0['la' + t]); }
    P.pelvis.jw.y -= .006; fk();
    com.set(0, 0, 0); vel.set(0, 0, 0); heading = 0; step = null; balance = 1; crouch = 0; rise = null; deadT = 0;
    feet[0].set(.0903, 0, -.022); feet[1].set(-.0903, 0, -.022);
    G.grip[0] = G.grip[1] = .45;
    buildRag(null, 1 / 60);
    for (const n of RAGN) TG[n] = { q: new Q4(), c: new V3() };
    blood.clear(); skinBlood.clear();
    G.update(0);
  }

  const legHurt = i => Math.min(1, G.wounds.reduce((s, w) => s + (w.part.endsWith('LR'[i]) && /^(ul|ll|foot)/.test(w.part) ? .38 : 0), 0));
  const E = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
  const EY = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));

  /* ---------- standing: procedural goals, physical body ----------
     There is no animation. The body is always the physics ragdoll. Every frame this planner reads the real centre of mass
     and its velocity, works out where the capture point is, places steps, leans, flails, reaches for wounds, and writes a
     target pose. Muscles (Blacktop's drive: orientation pull + pin with gravity support) pull the real parts towards it.
     The inverted-pendulum pull is applied as forces on the real body, so a shot or punch is a real impulse he has to
     step out of, and if he can't, he goes over. */
  const UPPER = ['pelvis', 'belly', 'chest', 'head', 'uaL', 'laL', 'uaR', 'laR'];
  const accL = new V3(), footD = { L: new Q4(), R: new Q4() };
  let rise = null, tiltT = 0;
  let devT = 0;
  function measure(dt) {
    let m = 0; const cm = new V3(), cv = new V3();
    for (const n of UPPER) { const b = P[n].b; m += b.mass; cm.x += b.position.x * b.mass; cm.z += b.position.z * b.mass; cv.x += b.velocity.x * b.mass; cv.z += b.velocity.z * b.mass; }
    cm.divideScalar(m); cv.divideScalar(m); cm.y = 0; cv.y = 0;
    const off = P.pelvis.b.position, T = TG.pelvis.c;
    com.lerp(cm, 1 - Math.exp(-dt * 1.5)); vel.lerp(cv, 1 - Math.exp(-dt * 2));
    // knocked too far off what the muscles are trying to do: balance is gone
    devT = Math.hypot(off.x - T.x, off.y - T.y, off.z - T.z) > .3 ? devT + dt : 0;
  }
  function plan(dt) {
    const stumbling = G.mode === 'stumble', rising = G.mode === 'getup';
    const H = .95, w0 = Math.sqrt(9.82 / H);
    const mid = feet[0].clone().add(feet[1]).multiplyScalar(.5);
    const cp = com.clone().addScaledVector(vel, 1 / w0);
    const A = step ? feet[1 - step.i] : feet[0], B = step ? feet[1 - step.i] : feet[1];
    const ab = B.clone().sub(A), L2 = ab.lengthSq();
    const want = stumbling ? cp.clone().addScaledVector(vel, .12) : cp.clone().add(com.clone().sub(mid).multiplyScalar(.5));
    const u = L2 > 1e-8 ? clamp(want.clone().sub(A).dot(ab) / L2, 0, 1) : 0;
    const cop = A.clone().addScaledVector(ab, u);
    const off = want.clone().sub(cop), ol = off.length();
    cop.addScaledVector(off, ol > 1e-6 ? Math.min(ol, .075) / ol : 0);
    if (!rising && dt > 0) {
      // the balance model: an inverted pendulum over what the feet can push against
      accL.copy(com).sub(cop).multiplyScalar(9.82 / H * (stumbling ? .55 : 1));
      vel.addScaledVector(accL, dt);
      vel.multiplyScalar(Math.exp(-(stumbling ? 1.35 : 4) * dt));
      if (stumbling) { const wob = (1.15 - balance) * 1.5; vel.x += Math.sin(G.t * 2.3 + 1) * wob * dt; vel.z += Math.cos(G.t * 1.7) * wob * dt; }
      com.addScaledVector(vel, dt);
      const lim = ROOM - .35;
      for (const ax of ['x', 'z']) if (Math.abs(com[ax]) > lim) { com[ax] = Math.sign(com[ax]) * lim; vel[ax] *= -.35; balance -= .15; }
    }
    if (step) {
      step.t += dt / step.dur;
      const s = Math.min(1, step.t), e = s * s * (3 - 2 * s);
      feet[step.i].lerpVectors(step.from, step.to, e);
      feet[step.i].y = Math.sin(s * Math.PI) * step.lift;
      if (s >= 1) { feet[step.i].y = 0; step = null; if (stumbling) sfx.step(); }
    } else if (dt > 0 && !rising) {
      const err = cp.clone().sub(mid);
      if (err.length() > (stumbling ? .085 : .06)) {
        const lat = v(Math.cos(heading), 0, -Math.sin(heading));
        const i = err.dot(lat) > .06 ? 0 : err.dot(lat) < -.06 ? 1 : 1 - lastFoot;
        const hurt = legHurt(i), reach = .58 * (1 - .5 * hurt);
        const to = cp.clone().addScaledVector(vel, .11).addScaledVector(lat, (i ? -1 : 1) * .075);
        const r = to.clone().sub(feet[1 - i]);
        if (r.length() > reach) to.copy(feet[1 - i]).addScaledVector(r.normalize(), reach);
        const sd = to.clone().sub(feet[1 - i]).dot(lat) * (i ? -1 : 1);
        if (sd < .07) to.addScaledVector(lat, (i ? -1 : 1) * (.07 - sd));
        for (const ax of ['x', 'z']) to[ax] = clamp(to[ax], -ROOM + .15, ROOM - .15);
        to.y = 0;
        step = { i, from: feet[i].clone(), to, t: 0, dur: (stumbling ? rnd(.17, .25) : .32) * (1 + hurt), lift: stumbling ? rnd(.07, .16) : .06 };
        lastFoot = i;
        if (stumbling) { balance -= .014 + .045 * hurt + Math.max(0, 55 - G.health) * .001; crouch += .012; }
      }
    }
    const speed = vel.length();
    if (!rising) {
      if (stumbling) {
        balance -= dt * (.012 + Math.max(0, 70 - G.health) * .0022 + (1 - G.cons) * .08);
        calmT = speed < .22 ? calmT + dt : 0;
        if (calmT > 1.6 && balance > .25 && G.health > 45) G.mode = 'idle';
      } else {
        balance = Math.min(1, balance + dt * .12);
        if (G.health < 55 && Math.random() < dt * (55 - G.health) * .006) { G.mode = 'stumble'; calmT = 0; }
      }
      // has he lost it? capture point out of reach, chest tipped over, knees gone, or just out of balance
      const tilt = v(0, 1, 0).applyQuaternion(Qof(P.chest.b)).angleTo(UP); tiltT = tilt > 1.15 ? tiltT + dt : 0;
      if (balance <= 0 || cp.distanceTo(mid) > 1.02 || devT > .25 || tiltT > .35 || tilt > 2.1 || P.pelvis.b.position.y < .45) { G.why = [balance.toFixed(2), cp.distanceTo(mid).toFixed(2), tilt.toFixed(2), P.pelvis.b.position.y.toFixed(2)].join(' '); fall(); return false; }
    }
    crouch = Math.max(0, crouch - dt * (stumbling ? .05 : .2));
    const hurtCrouch = Math.max(legHurt(0), legHurt(1)) * .05 + Math.max(0, 60 - G.health) * .0012;
    let cr = Math.min(.22, crouch + hurtCrouch + (stumbling ? (1 - balance) * .11 : 0)), lean = 0, upK = 1;
    if (rising) {   // getting up: crouch over the feet with the hands on the floor, then stand
      const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
      upK = sm((rise.t - 1) / 1.6); cr = .42 * (1 - upK) + cr * upK; lean = 1.0 * (1 - upK);
    }
    const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
    const breathe = Math.sin(G.t * (1.7 + (100 - G.health) * .02)) * .012;
    const pitch = clamp(accL.dot(fwd) * .25 + vel.dot(fwd) * .16, -.75, .85) + (stumbling ? (1 - balance) * .3 : 0) + (100 - G.health) * .0025 + lean;
    const roll = clamp(-accL.dot(lat) * .22 - vel.dot(lat) * .13, -.55, .55);
    const Qy = new Q4().setFromAxisAngle(UP, heading);
    const sway = step ? Math.sin(Math.min(1, step.t) * Math.PI) * (step.i ? -.13 : .13) : 0;
    P.pelvis.D.copy(Qy).multiply(EY(pitch * .35, sway, roll * .4));
    P.belly.D.copy(Qy).multiply(EY(pitch * .7, -sway * .5, roll * .75));
    P.chest.D.copy(Qy).multiply(EY(pitch + breathe, -sway, roll));
    P.head.D.copy(Qy).multiply(EY(pitch * .45 + breathe + (1 - G.cons) * .4 - lean * .6, Math.sin(G.t * .6) * .15, roll * .3));
    const pb = P.pelvis.b.position;
    P.pelvis.jw.set(rising ? mid.x * .5 + pb.x * .5 : com.x, .862 - cr, rising ? mid.z * .5 + pb.z * .5 : com.z);
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const leg = P['ul' + 'LR'[i]], hip = leg.j.clone().sub(P.pelvis.j).applyQuaternion(P.pelvis.D).add(P.pelvis.jw);
      const hd = Math.hypot(hip.x - feet[i].x, hip.z - feet[i].z), R = .781;
      drop = Math.max(drop, hip.y - (.082 + feet[i].y + Math.sqrt(Math.max(.04, R * R - hd * hd))));
    }
    P.pelvis.jw.y -= drop;
    fk();
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i];
      ik(P['ul' + t], P['ll' + t], v(feet[i].x, feet[i].y + .082, feet[i].z), fwd, v(0, 0, 1));
      const lift = step && step.i === i ? Math.sin(Math.min(1, step.t) * Math.PI) : 0;
      footD[t].copy(Qy).multiply(E(lift * .35, 0, 0));
    }
    fk();
    arms(dt, fwd, lat, stumbling, speed, rising ? 1 - upK : 0);
    fk();
    return true;
  }

  function arms(dt, fwd, lat, stumbling, speed, floor) {
    const flail = stumbling ? clamp((1 - balance) * .7 + speed * .75, 0, 1) : 0;
    const w = G.wounds[G.wounds.length - 1];
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, t = 'LR'[i], ua = P['ua' + t], la = P['la' + t];
      const sh = ua.jw, out = lat.clone().multiplyScalar(s);
      const tg = sh.clone().addScaledVector(out, .07).add(v(0, -.385, 0)).addScaledVector(fwd, .05);
      gripT[i] = .45;
      if (flail > 0) {   // windmilling for balance
        const ph = G.t * (6.5 + i) + i * 2.4;
        const f = sh.clone().addScaledVector(out, .3).add(v(0, -.04 + Math.sin(ph) * .2, 0)).addScaledVector(fwd, .06 + Math.cos(ph) * .19);
        tg.lerp(f, flail); gripT[i] = .45 - .3 * flail;
      }
      if (w && w.t < 25 && !w.part.endsWith(t) && (w.local.x >= 0 ? 0 : 1) === i && flail < .8) {   // hand to the wound
        const wp = woundWorld(w).addScaledVector(fwd, .03);
        tg.lerp(wp.addScaledVector(wp.clone().sub(sh).normalize(), -.06), .9 * (1 - flail));
        gripT[i] = .85;
      }
      if (floor > 0) { const f = sh.clone().addScaledVector(fwd, .28).addScaledVector(out, .1); f.y = .06; tg.lerp(f, floor); gripT[i] = .1; }
      ik(ua, la, tg, out.clone().multiplyScalar(.5).addScaledVector(fwd, -1).add(v(0, -.3, 0)), v(0, 0, -1));
      P['hand' + t].D.copy(la.D);
      G.grip[i] += (gripT[i] - G.grip[i]) * Math.min(1, dt * 8);
    }
  }

  // Blacktop's drive: each part is pulled towards its target orientation (ORI) and position (PIN, with gravity support),
  // scaled by muscle strength and by how hurt that part is
  const ORI = { pelvis: 1, belly: 1, chest: 1, head: .8, uaL: .65, laL: .55, uaR: .65, laR: .55, ulL: 1, llL: .9, ulR: 1, llR: .9 };
  const PIN = { pelvis: 1, belly: .3, chest: .5, head: .15, uaL: .08, laL: .1, uaR: .08, laR: .1, ulL: .25, llL: .4, ulR: .25, llR: .4 };
  const TG = {};
  const QE2 = new Q4(), QC2 = new Q4();
  function drive(dt) {
    const kb = Math.min(1, dt * 18);
    for (const n of RAGN) {
      const p = P[n], b = p.b;
      let w = G.mu * (1 - p.weak);
      if (n[1] === 'l') w *= 1 - .55 * legHurt(n.endsWith('L') ? 0 : 1);
      if (w <= 0) continue;
      const T = TG[n], bq = b.quaternion;
      QC2.set(bq.x, bq.y, bq.z, bq.w).invert(); QE2.copy(T.q).multiply(QC2);
      if (QE2.w < 0) { QE2.x = -QE2.x; QE2.y = -QE2.y; QE2.z = -QE2.z; QE2.w = -QE2.w; }
      const sn = Math.sqrt(QE2.x * QE2.x + QE2.y * QE2.y + QE2.z * QE2.z), ang = 2 * Math.atan2(sn, QE2.w);
      let wx = 0, wy = 0, wz = 0;
      if (sn > 1e-6) { const k = Math.min(ang * 16, 20) / sn; wx = QE2.x * k; wy = QE2.y * k; wz = QE2.z * k; }
      const av = b.angularVelocity, ka = kb * w * ORI[n];
      av.x += (wx - av.x) * ka; av.y += (wy - av.y) * ka; av.z += (wz - av.z) * ka;
      const pin = PIN[n] * w;
      if (pin > 0) {
        const kl = Math.min(1, kb * pin * 2.2), vv = b.velocity, root = n[1] === 'l' ? (n[0] === 'u' ? .5 : 0) : 1;
        vv.x += ((T.c.x - b.position.x) * 10 + vel.x * root - vv.x) * kl;
        vv.y += ((T.c.y - b.position.y) * 10 - vv.y) * kl + 9.82 * dt * Math.min(1, pin * 1.3);
        vv.z += ((T.c.z - b.position.z) * 10 + vel.z * root - vv.z) * kl;
      }
    }
  }
  // Blacktop's hit reaction (ragdoll-overhaul react): muscles give way locally, the blow carries through the chain
  const GROUP = { pelvis: 'core', belly: 'core', chest: 'core', head: 'head', uaL: 'armL', laL: 'armL', uaR: 'armR', laR: 'armR', ulL: 'legL', llL: 'legL', ulR: 'legR', llR: 'legR' };
  const CHAIN = {
    head: [['head', 1.5], ['chest', .45]], chest: [['chest', .9], ['belly', .5], ['head', .45]], belly: [['belly', .9], ['chest', .5], ['pelvis', .35]], pelvis: [['pelvis', .8], ['belly', .4]],
    uaL: [['uaL', 1.2], ['chest', .3]], laL: [['laL', 1.5], ['uaL', .5]], uaR: [['uaR', 1.2], ['chest', .3]], laR: [['laR', 1.5], ['uaR', .5]],
    ulL: [['ulL', .9], ['pelvis', .25]], llL: [['llL', 1], ['ulL', .4]], ulR: [['ulR', .9], ['pelvis', .25]], llR: [['llR', 1], ['ulR', .4]]
  };
  function weaken(g, a) { for (const n of RAGN) if (GROUP[n] === g) P[n].weak = Math.max(P[n].weak, a); }
  function react(k, dir, force) {
    const len = Math.hypot(dir.x, dir.z) || 1, dx = dir.x / len, dz = dir.z / len, g = GROUP[k] || 'core';
    weaken(g, .85 * force);
    if (g === 'head') weaken('core', .3 * force);
    if (g === 'core') { weaken('armL', .3 * force); weaken('armR', .3 * force); weaken('legL', .2 * force); weaken('legR', .2 * force); }
    for (const [part, share] of CHAIN[k] || []) {
      const b = P[part].b, s = share * force;
      b.velocity.x += dx * 1.5 * s; b.velocity.z += dz * 1.5 * s;
      b.angularVelocity.x += dz * 6 * s; b.angularVelocity.z -= dx * 6 * s;
    }
  }
  const ragName = n => /^hand/.test(n) ? 'la' + n.slice(-1) : /^foot/.test(n) ? 'll' + n.slice(-1) : n;

  /* ---------- ragdoll: Blacktop Knuckles' ragdoll physics ----------
     Ported from Blacktop Knuckles: the 12-part round-limbed body, ConeTwist joints with its cone/twist angles,
     hinge elbows and knees (hinge4), the SELFC self-collision table with overlap-ignore until parts separate,
     jointFix, postRag ground friction and speed cap, jpd/jpdP muscles with lying tone (TONE_P/S/L), fallReflex,
     writhe and flail, and the ragdoll-overhaul layer (anatomical LIMIT, joint friction, tipping over, spin cap). */
  let world = null, kin = null, ign = new Set(), rpo = null, frx = null, spasm = 1, flailT = 0;
  const RAGN = ['pelvis', 'belly', 'chest', 'head', 'uaL', 'laL', 'uaR', 'laR', 'ulL', 'llL', 'ulR', 'llR'];
  const RI = {}; RAGN.forEach((n, i) => RI[n] = i);
  const R0 = {}, RD = {}, C = {};
  {
    const arm = s => v(s * .17, -.985, 0).normalize();
    const seg = (j, e, r, extra) => {
      const c = j.clone().add(e).multiplyScalar(.5), d = e.clone().sub(j), L = d.length(); d.normalize();
      const o = Math.max(0, L / 2 - r), sh = [[...d.clone().multiplyScalar(o).toArray(), r], [...d.clone().multiplyScalar(-o).toArray(), r]];
      if (extra) sh.push([...extra[0].clone().sub(c).toArray(), extra[1]]);
      return { j: j.clone(), c, sh };
    };
    for (const n of RAGN) R0[n] = new Q4();
    RD.pelvis = { j: v(0, .875, -.012), c: v(0, .89, -.008), sh: [[-.042, 0, 0, .075], [.042, 0, 0, .075]], m: 9 };
    RD.belly = { j: v(0, .955, -.010), c: v(0, 1.07, -.006), sh: [[-.035, 0, 0, .074], [.035, 0, 0, .074]], m: 6, cone: .45, cr: .15, tw: .4, ax: 1 };
    RD.chest = { j: v(0, 1.23, -.005), c: v(0, 1.30, -.005), sh: [[-.05, .025, 0, .075], [.05, .025, 0, .075], [0, -.045, 0, .075]], m: 10, cone: .45, cr: .15, tw: .4, ax: 1 };
    RD.head = { j: v(0, 1.39, -.005), c: v(0, 1.64, .01), sh: [[0, .02, 0, .104], [0, -.15, -.01, .042]], m: 4.5, cone: .65, cr: .05, tw: .7, ax: 1 };
    for (const [t, s] of [['L', 1], ['R', -1]]) {
      const q = new Q4().setFromUnitVectors(v(s, 0, 0), arm(s)); R0['ua' + t] = q; R0['la' + t] = q.clone();
      const sh = v(s * .125, SH, 0), el = sh.clone().addScaledVector(arm(s), .202), tip = el.clone().addScaledVector(arm(s), .33);
      RD['ua' + t] = Object.assign(seg(sh, el, .032), { m: 2, cone: 1.95, cr: -1.1, tw: .8, ax: -1, side: s, p: 'chest' });
      RD['la' + t] = Object.assign(seg(el, tip, .028), { m: 1.5, cone: 1.2, cr: -1.15, tw: .5, ax: -1, side: s, p: 'ua' + t });
      RD['ul' + t] = Object.assign(seg(v(s * .0714, .865, -.012), v(s * .0816, .443, -.006), .046), { m: 6, cone: 1.35, cr: -.6, tw: .45, ax: -1, side: s, p: 'pelvis' });
      RD['ll' + t] = Object.assign(seg(v(s * .0816, .443, -.006), v(s * .0903, .07, -.022), .035, [v(s * .093, .035, .05), .036]), { m: 3.5, cone: 1.15, cr: 1.1, tw: .3, ax: -1, side: s, p: 'ul' + t });
    }
    RD.belly.p = 'pelvis'; RD.chest.p = 'belly'; RD.head.p = 'chest';
    for (const n of RAGN) RD[n].m *= 1.25;
  }
  // which parts of one body collide with each other (Blacktop's SELFC)
  const SELFC = new Uint8Array(256);
  {
    const al = (x, y) => { const i = RI[x], j = RI[y]; SELFC[i * 16 + j] = SELFC[j * 16 + i] = 1; }, o = x => x === 'L' ? 'R' : 'L';
    for (const sd of 'LR') {
      const q = o(sd);
      for (const t of ['chest', 'belly', 'pelvis', 'head']) al('la' + sd, t); al('la' + sd, 'la' + q); al('la' + sd, 'ua' + q); for (const z of 'LR') { al('la' + sd, 'ul' + z); al('la' + sd, 'll' + z); }
      for (const t of ['belly', 'pelvis', 'head']) al('ua' + sd, t); al('ua' + sd, 'ua' + q); for (const z of 'LR') { al('ua' + sd, 'ul' + z); al('ua' + sd, 'll' + z); }
      for (const t of ['chest', 'belly', 'head']) al('ul' + sd, t); al('ul' + sd, 'ul' + q); al('ul' + sd, 'll' + q);
      for (const t of ['pelvis', 'belly', 'chest', 'head']) al('ll' + sd, t); al('ll' + sd, 'll' + q);
    }
  }
  const SOA = new CANNON.Vec3(), SOB = new CANNON.Vec3();
  function selfOverlap(a, b, m) {
    for (let i = 0; i < a.shapes.length; i++) {
      a.quaternion.vmult(a.shapeOffsets[i], SOA); SOA.vadd(a.position, SOA);
      for (let j = 0; j < b.shapes.length; j++) {
        b.quaternion.vmult(b.shapeOffsets[j], SOB); SOB.vadd(b.position, SOB);
        const r = a.shapes[i].radius + b.shapes[j].radius + m;
        if ((SOA.x - SOB.x) ** 2 + (SOA.y - SOB.y) ** 2 + (SOA.z - SOB.z) ** 2 < r * r) return true;
      }
    }
    return false;
  }
  function shapesOf(p) {   // [shape, offset from part centre, radius] in the T-pose rest frame (used to find the part that was hit)
    const out = [];
    if (p.box) out.push([null, p.box[0].clone().sub(p.c), p.box[1].length()]);
    if (p.sph) for (const [c, r] of p.sph) out.push([null, c.clone().sub(p.c), r]);
    if (p.cap) for (const t of p.cap[1]) out.push([null, p.j.clone().lerp(p.e, t).sub(p.c), p.cap[0]]);
    return out;
  }
  const bodyOf = p => p.b || (P[p.par] && P[p.par].b);
  const HNG_A = new CANNON.Vec3(1, 0, 0);
  function hinge4(n) {
    const bA = P[RD[n].p].b, bB = P[n].b, c = new CANNON.Constraint(bA, bB);
    const r1 = new CANNON.RotationalEquation(bA, bB, { maxForce: 1e6 }), r2 = new CANNON.RotationalEquation(bA, bB, { maxForce: 1e6 }), wa = new CANNON.Vec3(), wb = new CANNON.Vec3();
    c.collideConnected = false; c.equations.push(r1, r2);
    c.update = function () { bA.quaternion.vmult(HNG_A, wa); bB.quaternion.vmult(HNG_A, wb); wa.tangents(r1.axisA, r2.axisA); r1.axisB.copy(wb); r2.axisB.copy(wb); };
    world.addConstraint(c);
  }
  function ragPose(n) {   // body transform for part n from the current bone pose
    const p = P[n], q = p.D.clone().multiply(R0[n].clone().invert());
    return { q, c: RD[n].c.clone().sub(RD[n].j).applyQuaternion(q).add(p.jw) };
  }
  function buildRag(prev, pdt) {
    world = new CANNON.World();
    world.gravity.set(0, -9.82, 0);
    world.broadphase = new CANNON.NaiveBroadphase();
    world.solver.iterations = 12;
    world.defaultContactMaterial.friction = .8;
    world.defaultContactMaterial.restitution = .02;
    const plane = (pos, ax, ang) => { const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() }); b.position.set(...pos); b.quaternion.setFromAxisAngle(new CANNON.Vec3(...ax), ang); world.addBody(b); };
    plane([0, 0, 0], [1, 0, 0], -Math.PI / 2);
    plane([0, 0, -ROOM], [1, 0, 0], 0); plane([0, 0, ROOM], [1, 0, 0], Math.PI);
    plane([-ROOM, 0, 0], [0, 1, 0], Math.PI / 2); plane([ROOM, 0, 0], [0, 1, 0], -Math.PI / 2);
    for (const n of RAGN) {
      const R = RD[n], { q, c } = ragPose(n);
      const b = new CANNON.Body({ mass: R.m });
      for (const s of R.sh) b.addShape(new CANNON.Sphere(s[3]), new CANNON.Vec3(s[0], s[1], s[2]));
      b.linearDamping = .05; b.angularDamping = .3; b.allowSleep = false;
      b.position.set(c.x, c.y, c.z); b.quaternion.set(q.x, q.y, q.z, q.w);
      const o = prev && prev[n];
      if (o) { const lv = c.clone().sub(o).divideScalar(pdt).clampLength(0, 6); b.velocity.set(lv.x, lv.y, lv.z); }
      else b.velocity.set(vel.x, 0, vel.z);
      b.pi = RI[n]; b.part = P[n];
      b.addEventListener('collide', onCollide);
      world.addBody(b); P[n].b = b;
    }
    for (const n of RAGN) {
      const R = RD[n]; if (!R.p) continue;
      const Q = RD[R.p], a = R.ax, pa = R.j.clone().sub(Q.c), pb = R.j.clone().sub(R.c);
      const c = new CANNON.ConeTwistConstraint(P[R.p].b, P[n].b, {
        pivotA: new CANNON.Vec3(pa.x, pa.y, pa.z), pivotB: new CANNON.Vec3(pb.x, pb.y, pb.z),
        axisA: new CANNON.Vec3(0, a * Math.cos(R.cr), a * Math.sin(R.cr)), axisB: new CANNON.Vec3(0, a, 0), angle: R.cone, twistAngle: R.tw, maxForce: 1e6
      });
      c.collideConnected = false; world.addConstraint(c); C[n] = c;
    }
    for (const n of ['laL', 'laR', 'llL', 'llR']) hinge4(n);
    // self-collision: only SELFC pairs, and pairs already touching when he went limp stay off until they part
    const nb = world.broadphase.needBroadphaseCollision;
    world.broadphase.needBroadphaseCollision = function (a, b) {
      if (a.pi === undefined || b.pi === undefined) return nb.call(this, a, b);
      if (G.mode !== 'rag' || !SELFC[a.pi * 16 + b.pi]) return false;
      const key = a.pi < b.pi ? a.pi * 16 + b.pi : b.pi * 16 + a.pi;
      if (ign.has(key)) { if (selfOverlap(a, b, .012)) return false; ign.delete(key); }
      return nb.call(this, a, b);
    };
    rpo = null; spasm = 1;
  }
  function selfIgnInit() {
    ign.clear();
    for (let i = 0; i < RAGN.length; i++) for (let j = i + 1; j < RAGN.length; j++)
      if (SELFC[i * 16 + j] && selfOverlap(P[RAGN[i]].b, P[RAGN[j]].b, .004)) ign.add(i * 16 + j);
  }
  function dropRag() { world = null; kin = null; grab = null; frx = null; for (const p of ORDER) p.b = null; }

  function onCollide(e) {
    if (e.body.mass !== 0 || e.body.type === CANNON.Body.KINEMATIC) return;
    const vi = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (vi < 1.6) return;
    const p = e.target.part;
    sfx.thud(vi, p.n === 'head');
    if (p.n === 'head' && vi > 3) {
      G.cons -= (vi - 3) * .25;
      hurt((vi - 3) * 5);
      if (vi > 4.2) blood.burst(v(e.target.position.x, .01, e.target.position.z), v(0, 1, 0), 10, .5);
    }
  }

  const TOPP = { chest: 1.7, head: 1.9, belly: 1.2, uaL: 1.5, uaR: 1.5, laL: 1.4, laR: 1.4, pelvis: .3, llL: -.55, llR: -.55 };
  function fall(pw) {
    if (G.mode === 'rag') return;
    G.mode = 'rag'; rise = null; step = null;
    selfIgnInit();
    // Blacktop's toRag: the top of the body is carried the way he was going
    const h = Math.hypot(vel.x, vel.z), dx = h > .01 ? vel.x / h : 0, dz = h > .01 ? vel.z / h : 0, k = pw === undefined ? .35 : pw;
    for (const n of RAGN) { const b = P[n].b, tp = (TOPP[n] || 0) * k; b.velocity.x += dx * tp; b.velocity.z += dz * tp; }
    frx = G.health > 0 && G.cons > .4 ? { t: 0, dur: rnd(.7, 1.05) } : null;
    downT = 0; stillT = 0; wait = rnd(2.8, 4.5);
    if (G.health > 0) sfx.grunt();
  }

  const qa = new Q4(), qb = new Q4(), qe = new Q4(), eu = new THREE.Euler();
  const Qof = b => new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
  const Vof = b => v(b.position.x, b.position.y, b.position.z);
  const FZC = new CANNON.Vec3(0, 0, 1), UPC = new CANNON.Vec3(0, 1, 0), XC = new CANNON.Vec3(1, 0, 0);

  // ---- Blacktop's joint PD (jpd) and the pivot-correct version (jpdP)
  const RQP = new Q4(), RQC = new Q4(), RQE = new Q4(), RV = new V3(), REU = new THREE.Euler();
  function jpd(n, t, Kp, Kd, dt) {
    const R = RD[n], bc = P[n].b, bp = P[R.p].b;
    RQP.set(bp.quaternion.x, bp.quaternion.y, bp.quaternion.z, bp.quaternion.w);
    RQC.set(bc.quaternion.x, bc.quaternion.y, bc.quaternion.z, bc.quaternion.w);
    RQC.premultiply(RQE.copy(RQP).invert());
    // hip ligaments: legs don't splay sideways or swing far back, even on a dead body
    if (n[0] === 'u' && n[1] === 'l') { RV.set(0, -1, 0).applyQuaternion(RQC); const ab = Math.atan2(R.side * RV.x, -RV.y), ex = Math.atan2(-RV.z, Math.max(.05, -RV.y)); if (ab > .5 || ab < -.35 || ex > .45) { Kp = Math.max(Kp, 9); Kd = Math.max(Kd, 6); } }
    RQE.setFromEuler(REU.set(t[0], t[1], t[2])).multiply(RQC.invert());
    if (RQE.w < 0) { RQE.x = -RQE.x; RQE.y = -RQE.y; RQE.z = -RQE.z; RQE.w = -RQE.w; }
    const sn = Math.sqrt(RQE.x * RQE.x + RQE.y * RQE.y + RQE.z * RQE.z);
    if (sn > 1e-6) { const a = 2 * Math.atan2(sn, RQE.w), k = Math.min(a * Kp, 14) / sn; RV.set(RQE.x * k, RQE.y * k, RQE.z * k).applyQuaternion(RQP); } else RV.set(0, 0, 0);
    const wc = bc.angularVelocity, wp = bp.angularVelocity, f = Math.min(1, Kd * dt);
    const ex = (RV.x - (wc.x - wp.x)) * f, ey = (RV.y - (wc.y - wp.y)) * f, ez = (RV.z - (wc.z - wp.z)) * f;
    const mc = bc.mass, mp = bp.mass, sc = mp / (mp + mc), sp = mc / (mp + mc);
    wc.x += ex * sc; wc.y += ey * sc; wc.z += ez * sc; wp.x -= ex * sp; wp.y -= ey * sp; wp.z -= ez * sp;
  }
  const JPW = new CANNON.Vec3(), JPA = new CANNON.Vec3();
  function jpdP(n, t, Kp, Kd, dt) {
    const bc = P[n].b, w = bc.angularVelocity, c = C[n];
    JPA.set(w.x, w.y, w.z); jpd(n, t, Kp, Kd, dt);
    bc.pointToWorldFrame(c.pivotB, JPW);
    const dx = w.x - JPA.x, dy = w.y - JPA.y, dz = w.z - JPA.z, rx = bc.position.x - JPW.x, ry = bc.position.y - JPW.y, rz = bc.position.z - JPW.z;
    bc.velocity.x += dy * rz - dz * ry; bc.velocity.y += dz * rx - dx * rz; bc.velocity.z += dx * ry - dy * rx;
  }
  // a pose in plain terms (Blacktop's RP): lean, head nod/turn, shoulders, elbows, hips, knees; L is his left (+x)
  function RP(o) {
    const g = (k, d) => o[k] === undefined ? d : o[k], r = {
      belly: [g('lean', .08) * .5, g('tw', 0) * .4, 0], chest: [g('lean', .08) * .5, g('tw', 0) * .6, 0], head: [g('head', .1), g('hy', 0), 0]
    };
    for (const [t, s] of [['L', 1], ['R', -1]]) {
      r['ua' + t] = [-g('sh' + t, .2), 0, s * g('ab' + t, .12)]; r['la' + t] = [-g('el' + t, .5), 0, 0];
      r['ul' + t] = [-g('hip' + t, .25), 0, s * g('ad' + t, 0)]; r['ll' + t] = [g('kn' + t, .35), 0, 0];
    }
    return r;
  }
  const LIMP = RP({});
  const TONE_P = { hipL: .06, hipR: .06, knL: .18, knR: .18, adL: .08, adR: .08, shL: .35, shR: .35, abL: .75, abR: .75, elL: 1.25, elR: 1.25, head: -.3 },
    TONE_S = { hipL: .35, hipR: .35, knL: .55, knR: .55, shL: .25, shR: .25, elL: .7, elR: .7, head: .15 },
    TONE_L = { hipL: .45, hipR: .6, knL: .7, knR: .8, shL: .5, shR: .5, elL: 1.1, elR: 1.1, head: .2 };
  function toneFor() { const fy = P.chest.b.quaternion.vmult(FZC).y; return fy < -.45 ? TONE_P : fy > .45 ? TONE_S : TONE_L; }
  const setRP = o => { rpo = Object.assign(rpo || {}, o); };

  // Blacktop's fall reflex: hands go where the body is falling and catch the floor; falling back, chin to chest
  function fallReflex(dt) {
    const R = frx, ch = P.chest.b, pe = P.pelvis.b; R.t += dt;
    if (grab || G.cons < .35) { frx = null; return; }
    const low = ch.position.y < .32; if (low) R.land = (R.land || 0) + dt;
    if (R.t > R.dur + .6 || R.land > .55) { frx = null; return; }
    const f = ch.quaternion.vmult(FZC), u = ch.quaternion.vmult(UPC), r = ch.quaternion.vmult(XC);
    if (R.fx === undefined || !low) { const fx = u.x * 2 + ch.velocity.x * .5, fz = u.z * 2 + ch.velocity.z * .5, fl = Math.hypot(fx, fz) || 1; R.fx = fx / fl; R.fz = fz / fl; }
    const fx = R.fx, fz = R.fz, fwd = fx * f.x + fz * f.z, side = fx * r.x + fz * r.z, on = R.t < .06 ? R.t / .06 : 1;
    if (fwd > .3) setRP({ shL: 1.45, shR: 1.45, abL: .3, abR: .3, elL: low ? .55 : .2, elR: low ? .55 : .2, head: -.35, lean: -.1, hipL: .15, hipR: .15, knL: .3, knR: .3, str: 1.4 * on, arm: 1.6 });
    else if (fwd < -.3) setRP({ shL: -.75, shR: -.75, abL: .55, abR: .55, elL: .25, elR: .25, head: .6, lean: .35, hipL: .7, hipR: .7, knL: .9, knR: .9, str: 1.4 * on, arm: 1.6 });
    else {
      const near = side > 0 ? 'L' : 'R', far = near === 'L' ? 'R' : 'L', o = { head: .2, hy: -side * .4, hipL: .35, hipR: .35, knL: .6, knR: .6, str: 1.3 * on, arm: 1.6 };
      o['sh' + near] = .5; o['ab' + near] = 1.35; o['el' + near] = .2; o['sh' + far] = .9; o['ab' + far] = .2; o['el' + far] = 1;
      setRP(o);
    }
    const k = Math.min(1, dt * 10) * clamp(G.cons / .6, .3, 1) * on * .6;
    for (const [t, s] of [['L', 1], ['R', -1]]) {
      const b = P['la' + t].b; let tx, tz;
      if (fwd > .3) { tx = ch.position.x + fx * .5 + r.x * s * .2; tz = ch.position.z + fz * .5 + r.z * s * .2; }
      else if (fwd < -.3) { tx = pe.position.x + fx * .3 + r.x * s * .27; tz = pe.position.z + fz * .3 + r.z * s * .27; }
      else if (side * s > 0) { tx = ch.position.x + fx * .55; tz = ch.position.z + fz * .55; } else continue;
      const vv = b.velocity;
      vv.x += (clamp((tx - b.position.x) * 8, -4, 4) - vv.x) * k; vv.y += (clamp((.07 - b.position.y) * 8, -4, 4) - vv.y) * k; vv.z += (clamp((tz - b.position.z) * 8, -4, 4) - vv.z) * k;
    }
    G.grip[0] = G.grip[1] = .15;
  }

  // Blacktop's ragMuscles
  function ragMuscles(dt) {
    const o = rpo; rpo = null;
    let Kp, Kd, pose = LIMP;
    if (G.health <= 0) { Kp = 1.6 * Math.max(.35, 1 - deadT / 40); Kd = 3.2; }
    else if (G.cons < .25) { Kp = 2; Kd = 3.6; }
    else { Kp = (6 + 4 * clamp((G.cons * 100 - 30) / 60, 0, 1)) * clamp(G.health / 100 * 1.44, .35, 1); Kd = 7; pose = RP(Object.assign({}, toneFor(), o || {})); }
    const str = (o && o.str) || 1;
    for (const n of RAGN) {
      if (!RD[n].p) continue;
      let kp = Kp * str;
      if (n[1] === 'a' && o && o.arm) kp *= o.arm;
      jpd(n, pose[n], kp, Kd, dt);
    }
  }
  // the ragdoll-overhaul layer: anatomical limits, soft-tissue friction, dead weight, tipping over
  const LIMIT = {
    belly: [-.22, .45, -.3, .3, -.22, .22], chest: [-.22, .42, -.32, .32, -.24, .24], head: [-.65, .7, -.95, .95, -.42, .42],
    laL: [-2.45, .03, -.55, .55, -.12, .12], laR: [-2.45, .03, -.55, .55, -.12, .12],
    llL: [-.03, 2.4, -.1, .1, -.08, .08], llR: [-.03, 2.4, -.1, .1, -.08, .08],
    ulL: [-1.9, .42, -.45, .45, -.75, .3], ulR: [-1.9, .42, -.45, .45, -.3, .75]
  };
  let tipT = 0;
  function realism(dt) {
    const alive = G.health > 0, still = !alive || G.cons < .3, active = !!frx || !!grab;
    const friction = Math.min(.5, dt * (!alive ? 5 : still ? 4 : 2));
    for (const n of RAGN) {
      const R = RD[n]; if (!R.p) continue;
      const c = P[n].b, par = P[R.p].b;
      if (!active) {
        const sc = par.mass / (c.mass + par.mass), sp = 1 - sc, w = c.angularVelocity, wp = par.angularVelocity;
        const x = (w.x - wp.x) * friction, y = (w.y - wp.y) * friction, z = (w.z - wp.z) * friction;
        w.x -= x * sc; w.y -= y * sc; w.z -= z * sc; wp.x += x * sp; wp.y += y * sp; wp.z += z * sp;
      }
      const L = LIMIT[n]; if (!L) continue;
      qa.set(par.quaternion.x, par.quaternion.y, par.quaternion.z, par.quaternion.w).invert();
      qb.set(c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w).premultiply(qa);
      eu.setFromQuaternion(qb, 'XYZ');
      const at = [eu.x, eu.y, eu.z], goal = [0, 0, 0]; let worst = 0;
      for (let i = 0; i < 3; i++) { goal[i] = clamp(at[i], L[i * 2], L[i * 2 + 1]); worst = Math.max(worst, Math.abs(goal[i] - at[i])); }
      if (worst > .08 && worst < 2.2) jpdP(n, goal, 5 + 9 * Math.min(1, worst), 14, dt);
    }
    if (!still || active) return;
    // nobody who has gone limp stays balanced on their knees: tip them the way they already lean
    const ch = P.chest.b, pe = P.pelvis.b;
    if (ch.position.y > .5 && Math.abs(ch.velocity.y) < .7) {
      tipT += dt;
      let x = ch.position.x - pe.position.x, z = ch.position.z - pe.position.z;
      if (Math.hypot(x, z) < .05) { x = Math.sin(heading); z = Math.cos(heading); }
      const l = Math.hypot(x, z), a = Math.min(1, tipT) * 3.5 * dt;
      if (tipT > .25) { ch.velocity.x += x / l * a; ch.velocity.z += z / l * a; }
    } else tipT = 0;
    // flesh does not bounce, and a body that has nearly stopped settles instead of creeping
    const pv = pe.velocity, calm = Math.hypot(pv.x, pv.y, pv.z) < .45;
    for (const n of RAGN) {
      const b = P[n].b, vv = b.velocity;
      if (vv.y > .5 && b.position.y < .28) vv.y *= .35;
      if (calm && vv.lengthSquared() < .25) { const k2 = 1 - Math.min(.3, dt * 4); vv.x *= k2; vv.z *= k2; b.angularVelocity.scale(k2, b.angularVelocity); }
    }
  }
  // jointFix: pull apart joints back together after the solver
  const JF1 = new CANNON.Vec3(), JF2 = new CANNON.Vec3();
  function jointFix() {
    for (let pass = 0; pass < 2; pass++) {
      const L = pass ? RAGN.slice().reverse() : RAGN;
      for (const n of L) {
        const R = RD[n]; if (!R.p) continue;
        const c = C[n], bA = P[R.p].b, bB = P[n].b;
        bA.pointToWorldFrame(c.pivotA, JF1); bB.pointToWorldFrame(c.pivotB, JF2);
        const ex = JF1.x - JF2.x, ey = JF1.y - JF2.y, ez = JF1.z - JF2.z, e2 = ex * ex + ey * ey + ez * ez;
        if (e2 < 6.4e-5) continue;
        const e = Math.sqrt(e2), k = (e - .006) / e;
        let w = bA.mass / (bA.mass + bB.mass);
        if (grab) { if (grab.p.n === n) w = .1; else if (grab.p.n === R.p) w = .9; }
        bB.position.x += ex * k * w; bB.position.y += ey * k * w; bB.position.z += ez * k * w;
        bA.position.x -= ex * k * (1 - w); bA.position.y -= ey * k * (1 - w); bA.position.z -= ez * k * (1 - w);
      }
    }
  }
  // postRag: speed cap, never under the floor, ground friction, no helicoptering limbs
  function postRag(dt) {
    for (const n of RAGN) {
      const b = P[n].b, vv = b.velocity, sp = vv.length();
      if (sp > 14) vv.scale(14 / sp, vv);
      if (b.position.y < .035) { b.position.y = .035; if (vv.y < 0) vv.y = 0; }
      const w = b.angularVelocity, s = w.length(); if (s > 16) w.scale(16 / s, w);
      if (grab) continue;
      if (b.position.y < .2) {
        const hs = Math.hypot(vv.x, vv.z), f = Math.max(0, 1 - (hs < .5 ? 12 : 4.5) * dt);
        vv.x *= f; vv.z *= f; b.angularVelocity.scale(Math.max(0, 1 - 4 * dt), b.angularVelocity);
      }
    }
  }
  // Blacktop's writhe and flail: random jolts to the limbs
  const RU = new V3();
  const runit = () => RU.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
  function writhe(dt) {
    spasm -= dt; if (spasm > 0) return; spasm = rnd(.7, 1.8);
    const b = P[['laL', 'laR', 'llL', 'llR', 'head'][(Math.random() * 5) | 0]].b; runit();
    b.velocity.x += RU.x * 1.1; b.velocity.y += Math.abs(RU.y) * 1.3; b.velocity.z += RU.z * 1.1;
  }
  function flail(dt) {
    flailT -= dt; if (flailT > 0) return; flailT = .22;
    for (const k of ['laL', 'laR', 'llL', 'llR']) { const b = P[k].b; runit(); b.velocity.x += RU.x * 1.6; b.velocity.y += RU.y * 1.6; b.velocity.z += RU.z * 1.6; }
  }

  function physics(dt) {
    const alive = G.health > 0, up = G.mode !== 'rag';
    for (const p of ORDER) p.weak *= Math.exp(-dt * (p.n === 'head' ? 6.5 : 5));
    if (alive) G.cons = Math.min(1, G.cons + dt * .06); else deadT += dt;
    if (up) {
      if (G.mode === 'getup') rise.t += dt;
      measure(dt);
      if (!plan(dt)) return physics2(dt);
      for (const n of RAGN) { const r = ragPose(n); TG[n].q.copy(r.q); TG[n].c.copy(r.c); }
      const want = G.mode === 'getup' ? Math.min(1, .3 + rise.t * .55) : clamp(G.health / 70, .45, 1) * clamp(G.cons * 1.4, .3, 1);
      G.mu += (want - G.mu) * Math.min(1, dt * 3);
      if (G.mode === 'getup') {
        if (rise.t > 2.7 && P.pelvis.b.position.y > .7) { G.mode = 'stumble'; balance = clamp(G.health / 100, .35, .7); calmT = 0; rise = null; const pb = P.pelvis.b.position; com.set(pb.x, 0, pb.z); vel.set(0, 0, 0); devT = 0; }
        else if (rise.t > 4.5) fall(0);
      }
    }
    return physics2(dt);
  }
  function physics2(dt) {
    const alive = G.health > 0, up = G.mode !== 'rag';
    let e = 0; for (const n of RAGN) e += P[n].b.velocity.lengthSquared() + P[n].b.angularVelocity.lengthSquared() * .01;
    stillT = !up && !alive && !grab && e < .004 && deadT > 4 ? stillT + dt : 0;
    if (dt > 0 && stillT < 1) {
      if (up) drive(dt);
      else {
        if (alive) {
          if (frx) fallReflex(dt);
          if (grab) { if (G.cons > .25) flail(dt); }
          else if (G.cons > .3 && !frx) {
            writhe(dt);
            const w = G.wounds[G.wounds.length - 1];   // hold the wound
            if (w && w.t < 30 && /^(chest|belly|pelvis|head)$/.test(w.part)) { const t = w.local.x >= 0 ? 'L' : 'R', o = {}; o['sh' + t] = .95; o['el' + t] = 2.1; o['ab' + t] = -.15; setRP(o); G.grip[t === 'L' ? 0 : 1] = 1; }
          }
        }
        ragMuscles(dt);
      }
      world.solver.iterations = 12 + (grab ? 4 : 0);
      world.step(1 / 80, dt, 3);
      jointFix();
      if (!up) { realism(dt); postRag(dt); }
      else for (const n of RAGN) { const b = P[n].b, vv = b.velocity, sp = vv.length(); if (sp > 14) vv.scale(14 / sp, vv); if (b.position.y < .035) b.position.y = .035; }
    }
    for (const n of RAGN) {
      const p = P[n], b = p.b;
      if (!isFinite(b.position.x)) { reset(); return; }
      const q = Qof(b);
      p.D.copy(q).multiply(R0[n]);
      p.jw.copy(RD[n].j).sub(RD[n].c).applyQuaternion(q).add(tv.set(b.position.x, b.position.y, b.position.z));
    }
    for (const t of 'LR') {
      const la = P['la' + t], h = P['hand' + t], ll = P['ll' + t], f = P['foot' + t];
      h.D.copy(la.D); h.jw.copy(h.j).sub(la.j).applyQuaternion(la.D).add(la.jw);
      f.D.copy(up ? footD[t] : ll.D); f.jw.copy(f.j).sub(ll.j).applyQuaternion(ll.D).add(ll.jw);
    }
    apply();
    if (up || !alive) return;
    const moving = P.pelvis.b.velocity.length() > .8;
    downT = moving || grab ? Math.max(0, downT - dt) : downT + dt;
    if (downT > wait && G.health > 38 && G.cons > .6 && !grab) startGetup();
  }

  /* ---------- getting back up: muscles and support forces, no animation ---------- */
  function startGetup() {
    const ch = P.chest.b, pb = P.pelvis.b;
    const f = v(0, 0, 1).applyQuaternion(Qof(ch)); f.y = 0;
    if (f.lengthSq() < .05) f.copy(v(0, 1, 0).applyQuaternion(Qof(ch))).setY(0).negate();
    heading = Math.atan2(f.x, f.z);
    const fw = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fw.z, 0, -fw.x), c = v(pb.position.x, 0, pb.position.z).addScaledVector(fw, .08);
    feet[0].copy(c).addScaledVector(lat, .12); feet[1].copy(c).addScaledVector(lat, -.12);
    com.copy(c).setY(0); vel.set(0, 0, 0);
    step = null; rise = { t: 0 }; G.mode = 'getup'; G.mu = .3; frx = null;
    for (const p of ORDER) p.weak = 0;
  }
  function toRagNow() { fall(); }

  /* ---------- wounds ---------- */
  const holeMat = new THREE.MeshStandardMaterial({ color: 0x1a0002, roughness: .35, emissive: 0x0a0000 });
  const holeGeo = new THREE.SphereGeometry(1, 12, 8);
  function woundWorld(w) { return w.mesh.getWorldPosition(new V3()); }
  function partAt(pt) {
    let best = null, bd = 1e9;
    for (const p of ORDER) {
      for (const [, o, r] of shapesOf(p)) {
        const d = o.clone().applyQuaternion(p.D).add(partCenter(p)).distanceTo(pt) - r;
        if (d < bd) { bd = d; best = p; }
      }
    }
    return best;
  }
  function hurt(dmg) {
    if (G.health <= 0) return;
    G.health = Math.max(0, G.health - dmg);
    if (G.health <= 0) { G.kills++; sfx.death(); deadT = 0; if (G.mode !== 'rag') toRagNow(); }
  }
  function addWound(point, normal, p, vert, big) {
    const mesh = new THREE.Mesh(holeGeo, holeMat);
    mesh.position.copy(point);
    mesh.quaternion.setFromUnitVectors(v(0, 0, 1), normal);
    const r = big ? .011 : .0075;
    mesh.scale.set(r, r, r * .45);
    scene.add(mesh); mesh.updateMatrixWorld();
    p.bone.attach(mesh);
    const local = point.clone().sub(partCenter(p)).applyQuaternion(p.D.clone().invert());
    if (vert == null) vert = skinBlood.nearest(point);
    skinBlood.splash(vert, big ? .05 : .035, 1.4);
    const w = { part: p.n, mesh, t: 0, local, drip: 0, riv: .7, vert, big };
    G.wounds.push(w);
    if (G.wounds.length > 40) { const o = G.wounds.shift(); o.mesh.parent && o.mesh.parent.remove(o.mesh); }
    return w;
  }
  const DMG = { head: 60, chest: 26, belly: 22, pelvis: 18 };
  // kind: 'shot' (entry + exit wound) or 'punch' (no wound)
  function hit(point, normal, dir, o = {}) {
    const kind = o.kind || 'shot';
    const p = partAt(point);
    const wasUp = G.mode === 'idle' || G.mode === 'stumble';
    p.weak = .9; if (p.par) P[p.par].weak = Math.max(P[p.par].weak, .4);
    if (kind === 'shot') {
      hurt(DMG[p.n] || 11);
      addWound(point, normal, p, o.vert, p.n === 'head');
      blood.burst(point, normal, p.n === 'head' ? 45 : 26, .55);
      if (o.exit) {   // the exit wound throws the most blood, out of the back
        addWound(o.exit, dir.clone(), partAt(o.exit), o.exitVert, true);
        blood.burst(o.exit, dir, p.n === 'head' ? 140 : 75, 1.6);
      } else blood.burst(point, dir, 40, 1);
      if (p.n === 'head') G.cons -= .7;
      sfx.flesh();
    } else {
      hurt(p.n === 'head' ? 9 : 4);
      if (p.n === 'head') {
        G.cons -= .32;
        if (Math.random() < .5) { const w = addWound(point, normal, p, o.vert, false); w.nose = true; w.mesh.visible = false; blood.burst(point, normal, 10, .4); }
      }
      sfx.punch();
    }
    const push = dir.clone().setY(0).normalize(), power = kind === 'punch' ? 1.9 : 1, rn = ragName(p.n), b = P[rn].b;
    const imp = dir.clone().multiplyScalar(P[rn].m * (kind === 'punch' ? 1.6 : .8) * (G.mode === 'rag' ? 2.4 : 1));
    b.applyImpulse(new CANNON.Vec3(imp.x, imp.y, imp.z), new CANNON.Vec3(point.x - b.position.x, point.y - b.position.y, point.z - b.position.z));
    react(rn, push, clamp(power * (p.n === 'head' ? .7 : .38), .2, 1));
    if (G.mode === 'idle' || G.mode === 'stumble') {
      if (G.mode === 'idle') { G.mode = 'stumble'; balance = Math.min(balance, .95); calmT = 0; }
      vel.addScaledVector(push, ({ head: .7, chest: .62, belly: .55, pelvis: .55 }[p.n] || .36) * power);
      balance -= ({ head: .48, chest: .14, belly: .11, pelvis: .14 }[p.n] || .05) * power;
      if (/^(ul|ll|foot)/.test(p.n)) { balance -= .14; crouch += .09; }
      if (G.cons < .25) fall();   // knocked out on his feet
    } else if (G.mode === 'getup') { fall(0); }
    else downT = 0;
    return p.n;
  }

  /* ---------- dragging him around ---------- */
  function grabAt(point) {
    toRagNow();
    const p = partAt(point), b = bodyOf(p);
    kin = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: 0, collisionFilterMask: 0 });
    kin.position.set(point.x, point.y, point.z);
    world.addBody(kin);
    const local = new CANNON.Vec3(); b.pointToLocalFrame(new CANNON.Vec3(point.x, point.y, point.z), local);
    const con = new CANNON.PointToPointConstraint(b, local, kin, new CANNON.Vec3(0, 0, 0), 900);
    con.collideConnected = false;
    world.addConstraint(con);
    grab = { con, p: b.part, target: point.clone() };
    downT = 0;
    sfx.grunt();
    return p.n;
  }
  function moveGrab(target) {
    if (!grab) return;
    target.y = Math.max(.04, target.y);
    target.x = clamp(target.x, -ROOM + .2, ROOM - .2); target.z = clamp(target.z, -ROOM + .2, ROOM - .2); target.y = Math.min(target.y, 2.6);
    grab.target.copy(target);
  }
  function release() {
    if (!grab) return;
    world.removeConstraint(grab.con); world.removeBody(kin);
    grab = null; kin = null; downT = 0;
  }
  function steerGrab(dt) {
    if (!grab || dt <= 0) return;
    const d = grab.target.clone().sub(Vof(kin));
    const vv = d.multiplyScalar(Math.min(1, dt * 25) / dt).clampLength(0, 14);
    kin.velocity.set(vv.x, vv.y, vv.z);
  }

  /* ---------- bleeding ---------- */
  function bleed(dt) {
    let loss = 0;
    for (const w of G.wounds) {
      w.t += dt;
      const big = w.part === 'head' || w.part === 'chest' || w.part === 'belly' || w.big;
      const flow = Math.exp(-w.t / (w.nose ? 6 : big ? 16 : 9)) * (w.nose ? .4 : 1);
      if (flow < .03) continue;
      loss += (big ? .7 : .3) * flow * (w.nose ? 0 : 1);
      const pump = G.health > 0 ? 1 : Math.max(0, 1 - deadT / 6);
      // runs down the skin
      w.riv += dt * flow * (big ? 2.4 : 1.4) * (.3 + .7 * pump);
      while (w.riv >= 1) { w.riv--; skinBlood.feed(w.vert, rnd(.3, .65) * (.6 + flow)); }
      if (w.nose) continue;
      // spurts with the heartbeat
      const wp = woundWorld(w), n = v(0, 0, 1).applyQuaternion(w.mesh.getWorldQuaternion(qa));
      const rate = G.health > 0 ? 1.2 + (100 - G.health) * .012 : 1;
      const beat = Math.pow(Math.max(0, Math.sin(w.t * Math.PI * rate)), 8) * pump;
      w.drip += dt * (3 + 150 * beat) * flow;
      while (w.drip >= 1) {
        w.drip--;
        blood.emit(wp, n.clone().multiplyScalar(rnd(.1, .35) + beat * rnd(.8, 2.2) * flow).add(v(rnd(-.12, .12), rnd(-.2, .12), rnd(-.12, .12))), rnd(.0025, .0062));
      }
      if (wp.y < .3 && G.mode === 'rag') {   // pooling under him
        w.pool = Math.min(.45, (w.pool || .03) + dt * .03 * flow);
        if (Math.random() < dt * 10) { const a = Math.random() * 6.28, r = Math.random() * w.pool * .6; blood.pool(wp.x + Math.cos(a) * r, wp.z + Math.sin(a) * r, w.pool * rnd(.35, .6)); }
      }
    }
    if (G.health > 0 && loss > 0) hurt(Math.min(loss, 2.2) * dt);
  }

  G.update = dt => {
    G.t += dt;
    if (G.mode !== 'rag' && (G.health <= 0 || G.cons < .25)) fall(G.health <= 0 ? .25 : .1);
    steerGrab(dt);
    physics(dt);
    bleed(dt);
  };
  G.hit = hit; G.reset = reset; G.grab = grabAt; G.moveGrab = moveGrab; G.release = release;
  G.grabbing = () => !!grab;
  G.label = () => G.mode === 'rag' ? (G.health <= 0 ? 'dead' : grab ? 'grabbed' : G.cons < .3 ? 'knocked out' : frx ? 'falling' : 'down') :
    ({ idle: G.wounds.length ? 'hurt' : 'waiting', stumble: 'stumbling', getup: 'getting up' })[G.mode];
  reset();
  return G;
}
