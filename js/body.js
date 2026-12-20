/* The guy.
   On his feet: an inverted-pendulum balance controller with capture-point stepping (the stumble).
   Off his feet: a 16-part active ("euphoria") ragdoll: capsule limbs, hands and feet, self-collision,
   swing-twist joint limits, and muscles that brace, curl, clutch wounds, writhe, and fade when he dies.
   Joint friction, spin cap and local muscle give are adapted from Blacktop Knuckles (ragdoll-overhaul.js). */
function makeGuy(model, scene, blood, skinBlood, sfx, ROOM, PH, spawn, ext) {
  ext = ext || {}; const slicer = ext.slicer, gore = ext.gore, skin = ext.skin, subs = ext.subs || [];
  spawn = spawn || { x: 0, z: 0, h: 0 };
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
    // the jaw: its own part, hinged under the skull; it can be broken, cut, and ripped off
    { n: 'jaw', bone: 'Jaw', par: 'head', j: v(0, 1.589, .02), e: v(0, 1.535, .12), m: .45, sph: [[v(0, 1.548, .085), .034], [v(0, 1.56, .04), .03]] },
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
  for (const p of ORDER) p.restPos = p.bone.getWorldPosition(new V3());

  const tq = new Q4(), tv = new V3();
  function apply() {
    for (const p of ORDER) {
      const b = p.bone;
      b.parent.updateWorldMatrix(true, false);
      b.parent.getWorldQuaternion(tq);
      b.quaternion.copy(tq.invert()).multiply(p.D).multiply(p.restQ);
      tv.copy(p.restPos).sub(p.j).applyQuaternion(p.D).add(p.jw);
      b.position.copy(b.parent.worldToLocal(tv));
      b.updateMatrix(); b.updateWorldMatrix(false, false);
    }
    for (const f of FING) f.b.quaternion.setFromAxisAngle(f.ax, G.grip[f.hand] * f.k).multiply(f.q0);
    for (const pc of PIECES) { pc.spare.Tnow.compose(V3c(pc.b.position), Q4c(pc.b.quaternion), ONE); slicer.driveSpare(pc.spare); }
    model.updateMatrixWorld(true);
  }
  function fk() {
    for (const p of ORDER) if (p.par) {
      const q = P[p.par];
      p.jw.copy(p.j).sub(q.j).applyQuaternion(q.D).add(q.jw);
    }
  }
  const PIECES = [], ONE = new V3(1, 1, 1);
  const V3c = q => new V3(q.x, q.y, q.z), Q4c = q => new Q4(q.x, q.y, q.z, q.w);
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
  const G = { mode: 'idle', health: 100, cons: 1, t: 0, wounds: [], P, grip: [.45, .45], kills: 0, mu: 1, fat: 0, limp: {}, effort: 0, model };
  const com = new V3(), vel = new V3(), feet = [new V3(), new V3()];
  let heading = 0, step = null, balance = 1, crouch = 0, calmT = 0, lastFoot = 1, turn = null;
  // fear: what seeing someone butchered does to him. flee, beg, or give up and lie there
  let fearMode = null, voiceT = 0;
  G.fear = 0; G.gaveUp = false; G.threat = null;
  // anger: hurt but not broken, he comes at you and swings (only when there's someone in the world to hit: VR)
  let swingCool = 0;
  G.anger = 0; G.swing = null; G.canFight = false;
  const PINS = [];   // knives stuck in him
  const jerk = { x: 0, z: 0, vx: 0, vz: 0, hx: 0, hz: 0, hvx: 0, hvz: 0, tw: 0, vtw: 0 };
  const armT = [new V3(), new V3()], armInit = [false, false];
  let downT = 0, wait = 3, deadT = 0, stillT = 0, grab = null;
  const gripT = [.45, .45];

  function reset() {
    G.mode = 'idle'; G.health = 100; G.cons = 1; G.t = 0; G.mu = 1; G.fear = 0; G.gaveUp = false; fearMode = null; G.fearMode = null; G.anger = 0; G.swing = null;
    // nothing from before carries over: every balance timer, reflex and leftover state starts clean
    devT = 0; tiltT = 0; tipT = 0; pullT = 0; bumpT = 0; downT = 0; stillT = 0; calmT = 0;
    roll = null; brace = null; rise = null; step = null; sleeping = false; G.why = ''; G.lying = null; wobPh = rnd(0, 6.3); turn = null;
    while (PINS.length) unstab(PINS[0], false, true);
    G.settle = 1.2;   // a moment to settle on his feet after spawning: only a real hit can put him down in it
    for (const w of G.wounds) w.mesh.parent && w.mesh.parent.remove(w.mesh);
    G.wounds.length = 0;
    dropRag();
    PIECES.length = 0; STUMPS.length = 0; SEVIGN.clear(); G.noLegs = false; G.jawBroken = false; G.jawGone = false; jawPull = 0; G.cuts = G.cuts || 0;
    for (const p of ORDER) p.cut = false;
    for (const n of RAGN) H[n] = null;
    if (gore) gore.clear(G);
    if (slicer) { slicer.reset(); for (const sub of subs) sub.reset(); skinBlood.rebuild(); }
    if (G.insides) { G.insides = false; ext.reveal && ext.reveal(); }
    for (const b of bones) { b.o.position.copy(b.p); b.o.quaternion.copy(b.q); }
    for (const p of ORDER) { p.D.identity(); p.jw.copy(p.j); p.weak = 0; }
    for (const t of 'LR') { P['ua' + t].D.copy(R0['ua' + t]); P['la' + t].D.copy(R0['la' + t]); }
    const Q0 = new Q4().setFromAxisAngle(UP, spawn.h);
    for (const p of ORDER) p.D.premultiply(Q0);
    P.pelvis.jw.applyQuaternion(Q0).add(v(spawn.x, -.006, spawn.z)); fk();
    com.set(spawn.x, 0, spawn.z); vel.set(0, 0, 0); heading = spawn.h; G.limp = {}; G.fat = 0; step = null; balance = 1; crouch = 0; rise = null; deadT = 0;
    feet[0].set(.0903, 0, -.022).applyQuaternion(Q0).add(v(spawn.x, 0, spawn.z)); feet[1].set(-.0903, 0, -.022).applyQuaternion(Q0).add(v(spawn.x, 0, spawn.z));
    for (const f of feet) f.y = PH.groundY(f.x, f.z);
    G.grip[0] = G.grip[1] = .45;
    buildRag(null, 1 / 60);
    for (const n of RAGN) TG[n] = { q: new Q4(), c: new V3(), v: new V3(), ok: false };
    skinBlood.clear();
    G.pre(0); G.post(0);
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
  const UPPER = ['pelvis', 'belly', 'chest', 'head', 'uaL', 'laL', 'uaR', 'laR', 'handL', 'handR'];
  const accL = new V3(), footD = { L: new Q4(), R: new Q4() };
  let rise = null, tiltT = 0, wobPh = 1;
  let devT = 0;
  const CORE = ['pelvis', 'belly', 'chest'];
  function measure(dt) {
    let m = 0; const cm = new V3(), cv = new V3();
    for (const n of CORE) { const b = P[n].b; m += b.mass; cm.x += b.position.x * b.mass; cm.z += b.position.z * b.mass; cv.x += b.velocity.x * b.mass; cv.z += b.velocity.z * b.mass; }
    cm.divideScalar(m); cv.divideScalar(m); cm.y = 0; cv.y = 0;
    const off = P.pelvis.b.position, T = TG.pelvis.c;
    com.lerp(cm, 1 - Math.exp(-dt * .8)); vel.lerp(cv, 1 - Math.exp(-dt * .8));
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
    const want = stumbling ? cp.clone().addScaledVector(vel, .2) : cp.clone().add(com.clone().sub(mid).multiplyScalar(.5));
    const u = L2 > 1e-8 ? clamp(want.clone().sub(A).dot(ab) / L2, 0, 1) : 0;
    const cop = A.clone().addScaledVector(ab, u);
    const off = want.clone().sub(cop), ol = off.length();
    cop.addScaledVector(off, ol > 1e-6 ? Math.min(ol, .075) / ol : 0);
    if (!rising && dt > 0) {
      // the balance model: an inverted pendulum over what the feet can push against
      accL.copy(com).sub(cop).multiplyScalar(9.82 / H * (stumbling ? .55 : 1));
      vel.addScaledVector(accL, dt);
      vel.multiplyScalar(Math.exp(-(stumbling ? 1.7 * CFG.balance : 4) * dt));
      if (stumbling) { const wob = (1.15 - balance) * 2.4; vel.x += Math.sin(G.t * 2.3 + wobPh) * wob * dt; vel.z += Math.cos(G.t * 1.7 + wobPh * 1.3) * wob * dt; }
      // shot: the hit twists him round; he staggers round and round, his feet chasing his turning body
      if (turn && stumbling) {
        heading += turn.w * dt; turn.t -= dt;
        const lt = v(Math.cos(heading), 0, -Math.sin(heading));
        vel.addScaledVector(lt, turn.w * .2 * dt);   // the turn carries him round in a circle
        balance -= Math.abs(turn.w) * .018 * dt; balance = Math.max(balance, turn.t > .3 ? .12 : -1);   // he keeps his feet while he turns, then goes
        turn.w *= Math.exp(-dt * turn.k);
      }
      if (fearMode === 'flee' && G.threat) {   // running away from whoever is doing this, as fast as his legs allow
        const away = com.clone().sub(G.threat).setY(0); if (away.lengthSq() < 1e-4) away.set(Math.sin(heading), 0, Math.cos(heading)); away.normalize();
        for (const ax of ['x', 'z']) if (Math.abs(com[ax]) > ROOM - 2.5) away[ax] -= Math.sign(com[ax]) * (Math.abs(com[ax]) - ROOM + 2.5) * .8;   // cornered: run along the wall
        const wl = PH.nearestWall(Vof(P.chest.b), away, 1.3); if (wl) away.addScaledVector(wl.n, 1.2);
        away.setY(0).normalize();
        const run = (1.25 + .7 * Math.min(1, G.fear)) * clamp(G.health / 100, .45, 1) * (1 - .4 * Math.max(legHurt(0), legHurt(1)));
        vel.lerp(away.multiplyScalar(run), Math.min(1, dt * 2.2));
        let dh = Math.atan2(away.x, away.z) - heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); heading += dh * Math.min(1, dt * 5);
        balance = Math.max(balance, .3); calmT = 0;
      } else if (!fearMode && G.anger > .3 && G.canFight && G.threat && G.health > 30 && com.distanceTo(G.threat.clone().setY(0)) < 8) {   // going for you
        const to = G.threat.clone().sub(com).setY(0), dist = to.length(); to.normalize();
        let dh = Math.atan2(to.x, to.z) - heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); heading += dh * Math.min(1, dt * 4);
        // close the distance to arm's length, and keep it (back off a step if he's too close)
        vel.lerp(to.multiplyScalar(clamp((dist - .5) * 2.2, -.7, 1.3)), Math.min(1, dt * (G.swing ? 1.2 : 2.2)));
        if (dist > .65 && G.mode === 'idle') { G.mode = 'stumble'; calmT = 0; }
        if (G.mode === 'stumble') { balance = Math.max(balance, .35); calmT = 0; }
        swingCool -= dt;
        if (dist < .68 && swingCool <= 0 && !G.swing && !grab) { G.swing = { side: Math.random() < .5 ? 'L' : 'R', t: 0, dur: .55, done: false, live: false }; swingCool = rnd(.9, 1.6); }
      } else if (fearMode === 'beg' && G.threat) {   // facing his killer, cowering
        const to = G.threat.clone().sub(com); let dh = Math.atan2(to.x, to.z) - heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); heading += dh * Math.min(1, dt * 3);
        crouch = Math.max(crouch, .17); vel.multiplyScalar(Math.exp(-dt * 3));
      }
      if (G.swing) { G.swing.t += dt; const u = G.swing.t / G.swing.dur; G.swing.live = u > .35 && u < .8; if (u >= 1) G.swing = null; }
      com.addScaledVector(vel, dt);
      const lim = ROOM - .35;
      for (const ax of ['x', 'z']) if (Math.abs(com[ax]) > lim) { com[ax] = Math.sign(com[ax]) * lim; vel[ax] *= -.35; balance -= .15; }
    }
    if (step) {
      step.t += dt / step.dur;
      const s = Math.min(1, step.t), e = s * s * (3 - 2 * s);
      feet[step.i].lerpVectors(step.from, step.to, e);
      feet[step.i].y = step.from.y + (step.to.y - step.from.y) * e + Math.sin(s * Math.PI) * step.lift;
      if (s >= 1) { feet[step.i].y = step.to.y; step = null; if (stumbling) sfx.step(); }
    } else if (dt > 0 && !rising) {
      const err = cp.clone().sub(mid);
      if (err.length() > (stumbling ? .085 : .06)) {
        const lat = v(Math.cos(heading), 0, -Math.sin(heading));
        let i = err.dot(lat) > .06 ? 0 : err.dot(lat) < -.06 ? 1 : 1 - lastFoot;
        // feet already spread wide: bring the trailing foot in (a shuffle), the way people catch a sideways stumble
        if (feet[0].distanceTo(feet[1]) > .32) i = feet[0].distanceTo(cp) > feet[1].distanceTo(cp) ? 0 : 1;
        else if (i === lastFoot && feet[i].distanceTo(cp) < feet[1 - i].distanceTo(cp)) i = 1 - i;
        const hurt = legHurt(i), reach = .58 * (1 - .5 * hurt) * (.55 + .45 * balance) * (1 - .35 * G.fat);
        const to = cp.clone().addScaledVector(vel, .11).addScaledVector(lat, (i ? -1 : 1) * .075);
        const r = to.clone().sub(feet[1 - i]);
        if (r.length() > reach) to.copy(feet[1 - i]).addScaledVector(r.normalize(), reach);
        const sd = to.clone().sub(feet[1 - i]).dot(lat) * (i ? -1 : 1);
        if (sd < .07) to.addScaledVector(lat, (i ? -1 : 1) * (.07 - sd));
        for (const ax of ['x', 'z']) to[ax] = clamp(to[ax], -ROOM + .15, ROOM - .15);
        to.y = PH.groundY(to.x, to.z);
        step = { i, from: feet[i].clone(), to, t: 0, dur: (stumbling ? rnd(.17, .25) : .32) * (1 + hurt), lift: stumbling ? rnd(.07, .16) : .06 };
        lastFoot = i;
        if (stumbling) { balance -= .02 + .06 * hurt + Math.max(0, 55 - G.health) * .001; crouch += .012; }
      }
    }
    const speed = vel.length();
    if (!rising) {
      if (stumbling) {
        balance -= dt * (.012 + Math.max(0, 70 - G.health) * .0022 + (1 - G.cons) * .08);
        calmT = speed < .22 ? calmT + dt : 0;
        if (calmT > 1.6 && balance > .25 && G.health > 45 && !turn) G.mode = 'idle';
        if (turn && turn.t <= 0) { const f = turn.fall; turn = null; if (f && G.settle <= 0) { G.why = 'spun out'; fall(.6); return false; } }
      } else {
        balance = Math.min(1, balance + dt * .12);
        if (G.health < 55 && Math.random() < dt * (55 - G.health) * .006) { G.mode = 'stumble'; calmT = 0; }
      }
      // has he lost it? capture point out of reach, chest tipped over, knees gone, or just out of balance
      const tilt = v(0, 1, 0).applyQuaternion(Qof(P.chest.b)).angleTo(UP); tiltT = tilt > 1.15 ? tiltT + dt : 0;
      if (G.settle > 0) { balance = Math.max(balance, .6); devT = 0; tiltT = 0; }
      else if (balance <= 0 || cp.distanceTo(mid) > 1.02 || devT > .25 || tiltT > .35 || tilt > 2.1 || P.pelvis.b.position.y - Math.min(feet[0].y, feet[1].y) < .3) { G.why = [balance.toFixed(2), cp.distanceTo(mid).toFixed(2), tilt.toFixed(2), P.pelvis.b.position.y.toFixed(2)].join(' '); fall(); return false; }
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
    const gnd = Math.min(feet[0].y, feet[1].y);
    const rk = rising ? sm(rise.t / 1.4) * .7 + .3 : 0;
    P.pelvis.jw.set(rising ? rise.c0.x + (mid.x - rise.c0.x) * rk : com.x, .862 - cr + gnd, rising ? rise.c0.z + (mid.z - rise.c0.z) * rk : com.z);
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const leg = P['ul' + 'LR'[i]], hip = leg.j.clone().sub(P.pelvis.j).applyQuaternion(P.pelvis.D).add(P.pelvis.jw);
      const hd = Math.hypot(hip.x - feet[i].x, hip.z - feet[i].z), R = .781;
      drop = Math.max(drop, hip.y - (.082 + feet[i].y + Math.sqrt(Math.max(.04, R * R - hd * hd))));
      if (i === 1) P.pelvis.jw.y += 0;
    }
    P.pelvis.jw.y -= drop;
    fk();
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i];
      ik(P['ul' + t], P['ll' + t], v(feet[i].x, feet[i].y + .082, feet[i].z), fwd, v(0, 0, 1));
      const lift = step && step.i === i ? Math.sin(Math.min(1, step.t) * Math.PI) : 0;
      footD[t].copy(Qy).multiply(E(lift * .35, 0, 0)); P['foot' + t].D.copy(footD[t]);
    }
    fk();
    // bracing: stumbling towards a wall or a crate, he puts a hand out against it
    brace = null;
    if (stumbling && speed > .3) {
      const chp = Vof(P.chest.b), d = vel.clone().normalize(), w = PH.nearestWall(chp, d, .95);
      if (w) {
        brace = w;
        const hb = [P.handL.b, P.handR.b].map(b => Vof(b).distanceTo(w.p));
        if (Math.min(...hb) < .1) {   // hand on the surface: it takes his weight, so he stops falling into it
          const into = -vel.dot(w.n); if (into > 0) vel.addScaledVector(w.n, into * Math.min(1, dt * 8));
          balance = Math.min(1, balance + dt * .08);
        }
      }
    }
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
      let pole = null; armLift[t] = 0;
      if (G.swing && G.swing.side === t && G.threat) {   // a punch: fist back by the shoulder, then thrown at your face
        const u = G.swing.t / G.swing.dur, aim = G.threat.clone().add(v(0, -.14, 0)).addScaledVector(fwd, .12);
        const back = sh.clone().addScaledVector(fwd, -.05).addScaledVector(out, .08).add(v(0, -.12, 0));
        const k = u < .35 ? u / .35 : u < .6 ? 1 : 1 - (u - .6) / .4;
        if (u < .35) tg.lerp(back, k); else tg.copy(back).lerp(aim, u < .6 ? (u - .35) / .25 : 1).lerp(sh.clone().add(v(0, -.38, 0)), u < .6 ? 0 : 1 - k);
        gripT[i] = 1; armLift[t] = 1;
      }
      if (fearMode === 'beg' && flail < .5) {   // hands up in front of him, palms out, elbows tucked, shaking
        const f = sh.clone().addScaledVector(out, -.02).add(v(0, .07 + Math.sin(G.t * 23 + i) * .012, 0)).addScaledVector(fwd, .28);
        tg.lerp(f, .95); gripT[i] = .05; pole = null; armLift[t] = 1;
      } else if (fearMode === 'flee' && flail < .6) {   // arms pumping
        const ph = G.t * 9 + i * Math.PI;
        tg.addScaledVector(fwd, Math.sin(ph) * .18).add(v(0, .1 + Math.cos(ph) * .04, 0)); gripT[i] = .9;
      }
      if (floor > 0) { const f = sh.clone().addScaledVector(fwd, .28).addScaledVector(out, .1); f.y = Math.min(feet[0].y, feet[1].y) + .06; tg.lerp(f, floor); gripT[i] = .1; }
      if (brace) {
        const side = brace.p.clone().sub(sh).dot(out), other = i === 0 ? -1 : 1;
        if (side > 0 || brace.p.clone().sub(P['ua' + 'LR'[1 - i]].jw).dot(lat.clone().multiplyScalar(other)) <= 0) {
          const bp = brace.p.clone().addScaledVector(brace.n, .045); bp.y = clamp(sh.y - .1, .3, sh.y + .15);
          tg.copy(bp); gripT[i] = .1;
        }
      }
      ik(ua, la, tg, pole || out.clone().multiplyScalar(.5).addScaledVector(fwd, -1).add(v(0, -.3, 0)), v(0, 0, -1));
      P['hand' + t].D.copy(la.D);
      G.grip[i] += (gripT[i] - G.grip[i]) * Math.min(1, dt * 8);
    }
  }

  // Blacktop's drive: each part is pulled towards its target orientation (ORI) and position (PIN, with gravity support),
  // scaled by muscle strength and by how hurt that part is
  const ORI = { pelvis: 1, belly: 1, chest: 1, head: .8, jaw: .3, uaL: .65, laL: .55, uaR: .65, laR: .55, ulL: 1, llL: .9, ulR: 1, llR: .9, handL: .4, handR: .4, footL: 1, footR: 1 };
  const PIN = { pelvis: 1, belly: .3, chest: .5, head: .15, jaw: 0, uaL: .08, laL: .1, uaR: .08, laR: .1, ulL: .25, llL: .4, ulR: .25, llR: .4, handL: .04, handR: .04, footL: .8, footR: .8 };
  // maximum muscle torque at each joint (N·m): what limits how fast he can correct
  const TMAX = { pelvis: 420, belly: 320, chest: 320, head: 70, jaw: 9, uaL: 95, uaR: 95, laL: 55, laR: 55, handL: 14, handR: 14, ulL: 330, ulR: 330, llL: 220, llR: 220, footL: 120, footR: 120 };
  const LIMB = n => /^(ua|la|hand)/.test(n) ? 'arm' + n.slice(-1) : /^(ul|ll|foot)/.test(n) ? 'leg' + n.slice(-1) : n === 'head' || n === 'jaw' ? 'head' : 'core';
  // strength of one part right now: global strength, fatigue, injury, local hit weakness and limp limbs
  function strength(n) {
    const p = P[n];
    if (p.cut) return 0;
    if (n === 'jaw' && G.jawBroken) return 0;
    let w = G.mu * CFG.strength * (1 - .55 * G.fat) * (1 - p.weak);
    const l = G.limp[LIMB(n)]; if (l > 0) w *= Math.max(0, 1 - l);
    if (n[1] === 'l' || n[0] === 'f') w *= 1 - .55 * legHurt(n.endsWith('L') ? 0 : 1);
    return w;
  }
  // apply an angular-velocity change limited by what the muscle can do this step
  function torqueClamp(n, dwx, dwy, dwz, dt) {
    const p = P[n], lim = TMAX[n] * CFG.torque * dt / p.I, m = Math.hypot(dwx, dwy, dwz);
    const k = m > lim ? lim / m : 1;
    G.effort += m * k * p.I / Math.max(dt, 1e-4) / TMAX[n];
    return k;
  }
  const TG = {};
  const QE2 = new Q4(), QC2 = new Q4();
  const ARMS = { uaL: 1, laL: 1, uaR: 1, laR: 1, handL: 1, handR: 1 }, armLift = { L: 0, R: 0 };
  function drive(dt) {
    const kb = Math.min(1, dt * 18);
    for (const n of RAGN) {
      const p = P[n], b = p.b, w = strength(n);
      if (w <= .01) continue;
      const T = TG[n], bq = b.quaternion;
      QC2.set(bq.x, bq.y, bq.z, bq.w).invert(); QE2.copy(T.q).multiply(QC2);
      if (QE2.w < 0) { QE2.x = -QE2.x; QE2.y = -QE2.y; QE2.z = -QE2.z; QE2.w = -QE2.w; }
      const sn = Math.sqrt(QE2.x * QE2.x + QE2.y * QE2.y + QE2.z * QE2.z), ang = 2 * Math.atan2(sn, QE2.w);
      let wx = 0, wy = 0, wz = 0;
      if (sn > 1e-6) { const k = Math.min(ang * 16 * CFG.stiffness, 20) / sn; wx = QE2.x * k; wy = QE2.y * k; wz = QE2.z * k; }
      const av = b.angularVelocity, ka = kb * w * ORI[n];
      const dx = (wx - av.x) * ka, dy = (wy - av.y) * ka, dz = (wz - av.z) * ka, tk = torqueClamp(n, dx, dy, dz, dt);
      av.x += dx * tk; av.y += dy * tk; av.z += dz * tk;
      const pin = PIN[n] * w;
      if (ARMS[n] && armLift[n.slice(-1)]) b.velocity.y += 9.82 * dt * .8 * w * armLift[n.slice(-1)];   // the shoulder and elbow hold the arm's own weight, so it can go where it's aimed
      if (pin > 0) {
        // pin towards the target with the target's own velocity fed forward, so a stepping foot keeps up with its step
        const kl = Math.min(1, kb * pin * 2.2 * CFG.balance), vv = b.velocity;
        vv.x += ((T.c.x - b.position.x) * 10 + T.v.x - vv.x) * kl;
        vv.y += ((T.c.y - b.position.y) * 10 + T.v.y - vv.y) * kl + 9.82 * dt * Math.min(1, pin * 1.3);
        vv.z += ((T.c.z - b.position.z) * 10 + T.v.z - vv.z) * kl;
      }
    }
  }
  // Blacktop's hit reaction (ragdoll-overhaul react): muscles give way locally, the blow carries through the chain
  const GROUP = { pelvis: 'core', belly: 'core', chest: 'core', head: 'head', jaw: 'head', uaL: 'armL', laL: 'armL', uaR: 'armR', laR: 'armR', ulL: 'legL', llL: 'legL', ulR: 'legR', llR: 'legR', handL: 'armL', handR: 'armR', footL: 'legL', footR: 'legR' };
  const CHAIN = {
    head: [['head', 1.5], ['chest', .45]], jaw: [['jaw', 1.2], ['head', 1.3], ['chest', .35]], chest: [['chest', .9], ['belly', .5], ['head', .45]], belly: [['belly', .9], ['chest', .5], ['pelvis', .35]], pelvis: [['pelvis', .8], ['belly', .4]],
    uaL: [['uaL', 1.2], ['chest', .3]], laL: [['laL', 1.5], ['uaL', .5]], uaR: [['uaR', 1.2], ['chest', .3]], laR: [['laR', 1.5], ['uaR', .5]],
    ulL: [['ulL', .9], ['pelvis', .25]], llL: [['llL', 1], ['ulL', .4]], ulR: [['ulR', .9], ['pelvis', .25]], llR: [['llR', 1], ['ulR', .4]],
    handL: [['handL', 1.6], ['laL', .6]], handR: [['handR', 1.6], ['laR', .6]], footL: [['footL', 1.2], ['llL', .5]], footR: [['footR', 1.2], ['llR', .5]]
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
  const ragName = n => n;

  /* ---------- ragdoll: Blacktop Knuckles' ragdoll physics ----------
     Ported from Blacktop Knuckles: the 12-part round-limbed body, ConeTwist joints with its cone/twist angles,
     hinge elbows and knees (hinge4), the SELFC self-collision table with overlap-ignore until parts separate,
     jointFix, postRag ground friction and speed cap, jpd/jpdP muscles with lying tone (TONE_P/S/L), fallReflex,
     writhe and flail, and the ragdoll-overhaul layer (anatomical LIMIT, joint friction, tipping over, spin cap). */
  let kin = null, ign = new Set(), rpo = null, frx = null, spasm = 1, flailT = 0;
  const RAGN = ['pelvis', 'belly', 'chest', 'head', 'uaL', 'laL', 'uaR', 'laR', 'ulL', 'llL', 'ulR', 'llR', 'handL', 'handR', 'footL', 'footR', 'jaw'];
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
      const q = new Q4().setFromUnitVectors(v(s, 0, 0), arm(s)); R0['ua' + t] = q; R0['la' + t] = q.clone(); R0['hand' + t] = q.clone();
      const sh = v(s * .125, SH, 0), el = sh.clone().addScaledVector(arm(s), .202), wr = el.clone().addScaledVector(arm(s), .2), tip = wr.clone().addScaledVector(arm(s), .13);
      RD['ua' + t] = Object.assign(seg(sh, el, .032), { m: 2, cone: 1.95, cr: -1.1, tw: .8, ax: -1, side: s, p: 'chest' });
      RD['la' + t] = Object.assign(seg(el, wr, .027), { m: 1.2, cone: 1.2, cr: -1.15, tw: .5, ax: -1, side: s, p: 'ua' + t });
      RD['hand' + t] = Object.assign(seg(wr, tip, .03), { m: .5, cone: .9, cr: 0, tw: .4, ax: -1, side: s, p: 'la' + t });
      const ank = v(s * .0903, .082, -.022);
      RD['foot' + t] = { j: ank, c: v(s * .093, .034, .045), sh: [[0, 0, -.065, .033], [0, -.001, 0, .033], [0, -.004, .07, .03]], m: 1.1, cone: .6, cr: 0, tw: .3, ax: -1, side: s, p: 'll' + t };
      RD['ul' + t] = Object.assign(seg(v(s * .0714, .865, -.012), v(s * .0816, .443, -.006), .046), { m: 6, cone: 1.35, cr: -.6, tw: .45, ax: -1, side: s, p: 'pelvis' });
      RD['ll' + t] = Object.assign(seg(v(s * .0816, .443, -.006), v(s * .0903, .082, -.022), .035), { m: 3.2, cone: 1.15, cr: 1.1, tw: .3, ax: -1, side: s, p: 'ul' + t });
    }
    RD.jaw = { j: v(0, 1.589, .02), c: v(0, 1.552, .06), sh: [[0, -.004, .025, .032], [0, .006, -.02, .03]], m: .35, cone: .32, cr: 0, tw: .15, ax: -1, p: 'head' };
    RD.belly.p = 'pelvis'; RD.chest.p = 'belly'; RD.head.p = 'chest';
    for (const n of RAGN) RD[n].m *= 1.25;
  }
  // which parts of one body collide with each other (Blacktop's SELFC)
  const SELFC = new Uint8Array(32 * 32);
  {
    const al = (x, y) => { const i = RI[x], j = RI[y]; SELFC[i * 32 + j] = SELFC[j * 32 + i] = 1; }, o = x => x === 'L' ? 'R' : 'L';
    for (const sd of 'LR') {
      const q = o(sd);
      for (const t of ['chest', 'belly', 'pelvis', 'head']) al('la' + sd, t); al('la' + sd, 'la' + q); al('la' + sd, 'ua' + q); for (const z of 'LR') { al('la' + sd, 'ul' + z); al('la' + sd, 'll' + z); }
      for (const t of ['belly', 'pelvis', 'head']) al('ua' + sd, t); al('ua' + sd, 'ua' + q); for (const z of 'LR') { al('ua' + sd, 'ul' + z); al('ua' + sd, 'll' + z); }
      for (const t of ['chest', 'belly', 'head']) al('ul' + sd, t); al('ul' + sd, 'ul' + q); al('ul' + sd, 'll' + q);
      for (const t of ['pelvis', 'belly', 'chest', 'head']) al('ll' + sd, t); al('ll' + sd, 'll' + q);
      for (const t of ['pelvis', 'belly', 'chest', 'head', 'jaw', 'ua' + q, 'la' + q, 'hand' + q, 'ulL', 'ulR', 'llL', 'llR', 'footL', 'footR']) al('hand' + sd, t);
      for (const t of ['pelvis', 'belly', 'chest', 'head', 'ul' + q, 'll' + q, 'foot' + q, 'uaL', 'uaR', 'laL', 'laR']) al('foot' + sd, t);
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
  const H = {};
  // an intact jaw is locked to the skull exactly where it belongs; breaking it removes the lock
  let jawLock = null;
  function lockJaw(head) {
    if (jawLock) { world.removeConstraint(jawLock); const i = OWN.cons.indexOf(jawLock); if (i >= 0) OWN.cons.splice(i, 1); jawLock = null; }
    if (!head || G.jawBroken || !P.jaw.b) return;
    jawLock = new CANNON.LockConstraint(head, P.jaw.b, { maxForce: 1e6 }); jawLock.collideConnected = false;
    world.addConstraint(jawLock); OWN.cons.push(jawLock);
  }
  function hinge4(n, parentBody) {
    const bA = parentBody || P[RD[n].p].b, bB = P[n].b, c = new CANNON.Constraint(bA, bB);
    const r1 = new CANNON.RotationalEquation(bA, bB, { maxForce: 1e6 }), r2 = new CANNON.RotationalEquation(bA, bB, { maxForce: 1e6 }), wa = new CANNON.Vec3(), wb = new CANNON.Vec3();
    c.collideConnected = false; c.equations.push(r1, r2);
    c.update = function () { bA.quaternion.vmult(HNG_A, wa); bB.quaternion.vmult(HNG_A, wb); wa.tangents(r1.axisA, r2.axisA); r1.axisB.copy(wb); r2.axisB.copy(wb); };
    hingeAdd(c); H[n] = c;
  }
  function ragPose(n) {   // body transform for part n from the current bone pose
    const p = P[n], q = p.D.clone().multiply(R0[n].clone().invert());
    return { q, c: RD[n].c.clone().sub(RD[n].j).applyQuaternion(q).add(p.jw) };
  }
  const OWN = { bodies: [], cons: [] };
  let world = PH.world;
  function hingeAdd(c) { world.addConstraint(c); OWN.cons.push(c); }
  function buildRag(prev, pdt) {
    for (const n of RAGN) {
      const R = RD[n], { q, c } = ragPose(n);
      const b = new CANNON.Body({ mass: R.m, material: PH.M.flesh });
      for (const s of R.sh) b.addShape(new CANNON.Sphere(s[3]), new CANNON.Vec3(s[0], s[1], s[2]));
      b.linearDamping = CFG.linDamp; b.angularDamping = CFG.angDamp; b.allowSleep = false; b.sleepSpeedLimit = .05; b.sleepTimeLimit = .5;
      b.position.set(c.x, c.y, c.z); b.quaternion.set(q.x, q.y, q.z, q.w);
      const o = prev && prev[n];
      if (o) { const lv = c.clone().sub(o).divideScalar(pdt).clampLength(0, 6); b.velocity.set(lv.x, lv.y, lv.z); }
      else b.velocity.set(vel.x, 0, vel.z);
      b.pi = RI[n]; b.part = P[n]; b.owner = G;
      b.addEventListener('collide', onCollide);
      world.addBody(b); P[n].b = b; OWN.bodies.push(b);
      // rough moment of inertia, for torque limits
      let r2 = 0; for (const s of R.sh) r2 += s[0] * s[0] + s[1] * s[1] + s[2] * s[2] + .4 * s[3] * s[3];
      P[n].I = R.m * Math.max(.0015, r2 / R.sh.length);
    }
    for (const n of RAGN) {
      const R = RD[n]; if (!R.p) continue;
      const Q = RD[R.p], a = R.ax, pa = R.j.clone().sub(Q.c), pb = R.j.clone().sub(R.c);
      const c = new CANNON.ConeTwistConstraint(P[R.p].b, P[n].b, {
        pivotA: new CANNON.Vec3(pa.x, pa.y, pa.z), pivotB: new CANNON.Vec3(pb.x, pb.y, pb.z),
        axisA: new CANNON.Vec3(0, a * Math.cos(R.cr), a * Math.sin(R.cr)), axisB: new CANNON.Vec3(0, a, 0), angle: R.cone, twistAngle: R.tw, maxForce: 1e6
      });
      c.collideConnected = false; hingeAdd(c); C[n] = c;
    }
    for (const n of ['laL', 'laR', 'llL', 'llR']) hinge4(n);
    lockJaw(P.head.b);
    rpo = null; spasm = 1;
  }
  // self-collision (Blacktop's SELFC): only while he's limp, and pairs already touching stay off until they part
  G.selfPair = (a, b) => {
    if (SEVIGN.size && SEVIGN.has(pairKey(a, b)) && !sevPair(a, b)) return false;
    if ((a.sev || 0) !== (b.sev || 0) || a.piece || b.piece) return true;
    if (G.mode !== 'rag' || !SELFC[a.pi * 32 + b.pi]) return false;
    const key = a.pi < b.pi ? a.pi * 32 + b.pi : b.pi * 32 + a.pi;
    if (ign.has(key)) { if (selfOverlap(a, b, .012)) return false; ign.delete(key); }
    return true;
  };
  function selfIgnInit() {
    ign.clear();
    for (let i = 0; i < RAGN.length; i++) for (let j = i + 1; j < RAGN.length; j++)
      if (SELFC[i * 32 + j] && selfOverlap(P[RAGN[i]].b, P[RAGN[j]].b, .004)) ign.add(i * 32 + j);
  }
  function dropRag() {
    if (grab) release();
    for (const c of OWN.cons) world.removeConstraint(c);
    for (const b of OWN.bodies) world.removeBody(b);
    OWN.cons.length = OWN.bodies.length = 0; kin = null; grab = null; frx = null; jawLock = null;
    for (const p of ORDER) p.b = null;
  }

  function onCollide(e) {
    // struck by another body (another character, someone thrown into him): a real push he has to deal with
    if (e.body.owner && e.body.owner !== G) {
      const vi = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (vi > .45) {
        const ov = e.body.velocity, d = v(ov.x, 0, ov.z), sp = d.length();
        if (sp > .3) bump(d.normalize(), Math.min(1.5, (vi + sp * .3) * e.body.mass / 20), e.target.part.n);
      }
      return;
    }
    if (e.body.mass !== 0 || e.body.type === CANNON.Body.KINEMATIC) return;
    const vi = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (vi < 1.6) return;
    const p = e.target.part;
    // a hard knock against the floor or a wall bruises where it landed
    if (vi > 2.4 && G.t - (p.bruiseT || -9) > .4 && G.health > 0) {
      p.bruiseT = G.t;
      const c = e.contact, r = c.bi === e.target ? c.ri : c.rj, at = v(e.target.position.x + r.x, e.target.position.y + r.y, e.target.position.z + r.z);
      skinBlood.bruise(skinBlood.nearest(at), clamp(.02 + vi * .006, .02, .05), clamp((vi - 2.2) * .22, .1, .7));
    }
    sfx.thud(vi, p.n === 'head');
    // slammed into a wall or the floor hard (thrown, dropped from a height): it hurts, bruises, and breaks bones
    if (vi > 4.5 && (p.n !== 'head' || vi > 3)) {
      const at = v(e.target.position.x, e.target.position.y, e.target.position.z), vv = skinBlood.nearest(at);
      skinBlood.dent(vv, Math.min(.03, .004 * vi), .08); skinBlood.bruise(vv, clamp(.03 + .006 * vi, .03, .08), clamp(.12 * vi, .5, 1.3));
      if (G.mode === 'rag' || vi > 6) hurt((vi - 4.5) * (/^(chest|belly|pelvis)$/.test(p.n) ? 6 : 3));
      if (vi > 7.5) { sfx.bone(); G.cons -= .3; if (/^(ua|la|ul|ll)/.test(p.n)) p.weak = 1; }
      if (vi > 6 && G.mode !== 'rag') fall(.5);
    }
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
    if (turn) { const w = turn.w * .8; for (const n of RAGN) { const b = P[n].b, rx = b.position.x - com.x, rz = b.position.z - com.z; b.velocity.x += -w * rz; b.velocity.z += w * rx; } turn = null; }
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
  function jpd(n, t, Kp, Kd, dt, noLimit) {
    Kp *= CFG.stiffness;
    const R = RD[n], bc = P[n].b, bp = C[n] ? C[n].bodyA : P[R.p].b;
    RQP.set(bp.quaternion.x, bp.quaternion.y, bp.quaternion.z, bp.quaternion.w);
    RQC.set(bc.quaternion.x, bc.quaternion.y, bc.quaternion.z, bc.quaternion.w);
    RQC.premultiply(RQE.copy(RQP).invert());
    // hip ligaments: legs don't splay sideways or swing far back, even on a dead body
    if (n[0] === 'u' && n[1] === 'l') { RV.set(0, -1, 0).applyQuaternion(RQC); const ab = Math.atan2(R.side * RV.x, -RV.y), ex = Math.atan2(-RV.z, Math.max(.05, -RV.y)); if (ab > .5 || ab < -.35 || ex > .45) { Kp = Math.max(Kp, 9); Kd = Math.max(Kd, 6); } }
    RQE.setFromEuler(REU.set(t[0], t[1], t[2])).multiply(RQC.invert());
    if (RQE.w < 0) { RQE.x = -RQE.x; RQE.y = -RQE.y; RQE.z = -RQE.z; RQE.w = -RQE.w; }
    const sn = Math.sqrt(RQE.x * RQE.x + RQE.y * RQE.y + RQE.z * RQE.z);
    if (sn > 1e-6) { const a = 2 * Math.atan2(sn, RQE.w), k = Math.min(a * Kp, 14) / sn; RV.set(RQE.x * k, RQE.y * k, RQE.z * k).applyQuaternion(RQP); } else RV.set(0, 0, 0);
    const wc = bc.angularVelocity, wp = bp.angularVelocity, rel = Math.hypot(wc.x - wp.x, wc.y - wp.y, wc.z - wp.z);
    Kd *= CFG.damping * (1 + Math.min(1, rel / 10));   // adaptive damping: more when the joint is whipping round
    const f = Math.min(1, Kd * dt);
    let ex = (RV.x - (wc.x - wp.x)) * f, ey = (RV.y - (wc.y - wp.y)) * f, ez = (RV.z - (wc.z - wp.z)) * f;
    if (!noLimit) { const tk = torqueClamp(n, ex, ey, ez, dt); ex *= tk; ey *= tk; ez *= tk; }
    const mc = bc.mass, mp = bp.mass, sc = mp / (mp + mc), sp = mc / (mp + mc);
    wc.x += ex * sc; wc.y += ey * sc; wc.z += ez * sc; wp.x -= ex * sp; wp.y -= ey * sp; wp.z -= ez * sp;
  }
  const JPW = new CANNON.Vec3(), JPA = new CANNON.Vec3();
  function jpdP(n, t, Kp, Kd, dt) {
    const bc = P[n].b, w = bc.angularVelocity, c = C[n];
    JPA.set(w.x, w.y, w.z); jpd(n, t, Kp, Kd, dt, true);
    bc.pointToWorldFrame(c.pivotB, JPW);
    const dx = w.x - JPA.x, dy = w.y - JPA.y, dz = w.z - JPA.z, rx = bc.position.x - JPW.x, ry = bc.position.y - JPW.y, rz = bc.position.z - JPW.z;
    bc.velocity.x += dy * rz - dz * ry; bc.velocity.y += dz * rx - dx * rz; bc.velocity.z += dx * ry - dy * rx;
  }
  // a pose in plain terms (Blacktop's RP): lean, head nod/turn, shoulders, elbows, hips, knees; L is his left (+x)
  function RP(o) {
    const g = (k, d) => o[k] === undefined ? d : o[k], r = {
      belly: [g('lean', .08) * .5, g('tw', 0) * .4, 0], chest: [g('lean', .08) * .5, g('tw', 0) * .6, 0], head: [g('head', .1), g('hy', 0), 0], jaw: [g('jaw', 0), 0, 0]
    };
    for (const [t, s] of [['L', 1], ['R', -1]]) {
      r['ua' + t] = [-g('sh' + t, .2), 0, s * g('ab' + t, .12)]; r['la' + t] = [-g('el' + t, .5), 0, 0];
      r['ul' + t] = [-g('hip' + t, .25), 0, s * g('ad' + t, 0)]; r['ll' + t] = [g('kn' + t, .35), 0, 0];
      r['hand' + t] = [0, 0, s * g('wr' + t, .25)]; r['foot' + t] = [g('an' + t, .15), 0, 0];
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
      const b = P['hand' + t].b; let tx, tz;
      if (fwd > .3) { tx = ch.position.x + fx * .5 + r.x * s * .2; tz = ch.position.z + fz * .5 + r.z * s * .2; }
      else if (fwd < -.3) { tx = pe.position.x + fx * .3 + r.x * s * .27; tz = pe.position.z + fz * .3 + r.z * s * .27; }
      else if (side * s > 0) { tx = ch.position.x + fx * .55; tz = ch.position.z + fz * .55; } else continue;
      let ty = PH.groundY(tx, tz) + .07;
      if (R.wall === undefined) R.wall = PH.nearestWall(Vof(ch), v(fx, 0, fz), 1.05);
      if (R.wall) { const wp = R.wall.p.clone().addScaledVector(R.wall.n, .04).addScaledVector(r, s * .18); tx = wp.x; tz = wp.z; ty = Math.max(.25, ch.position.y - .05); }
      const vv = b.velocity;
      vv.x += (clamp((tx - b.position.x) * 8, -4, 4) - vv.x) * k; vv.y += (clamp((ty - b.position.y) * 8, -4, 4) - vv.y) * k; vv.z += (clamp((tz - b.position.z) * 8, -4, 4) - vv.z) * k;
    }
    G.grip[0] = G.grip[1] = .15;
  }

  // Blacktop's ragMuscles
  function ragMuscles(dt) {
    const o = rpo; rpo = null;
    let Kp, Kd, pose = LIMP;
    if (G.health <= 0) { Kp = .6 * Math.max(.2, 1 - deadT / 4); Kd = 2.2; }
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
    jaw: [-.05, .5, -.12, .12, -.1, .1], belly: [-.22, .45, -.3, .3, -.22, .22], chest: [-.22, .42, -.32, .32, -.24, .24], head: [-.65, .7, -.95, .95, -.42, .42],
    laL: [-2.45, .03, -.55, .55, -.12, .12], laR: [-2.45, .03, -.55, .55, -.12, .12],
    llL: [-.03, 2.4, -.1, .1, -.08, .08], llR: [-.03, 2.4, -.1, .1, -.08, .08],
    handL: [-.9, .9, -.4, .4, -.35, .35], handR: [-.9, .9, -.4, .4, -.35, .35], footL: [-.55, .65, -.25, .25, -.25, .25], footR: [-.55, .65, -.25, .25, -.25, .25],
    ulL: [-1.9, .42, -.45, .45, -.75, .3], ulR: [-1.9, .42, -.45, .45, -.3, .75]
  };
  let tipT = 0;
  function realism(dt) {
    const alive = G.health > 0, still = !alive || G.cons < .3, active = !!frx || !!grab || !!roll;
    const friction = Math.min(.5, dt * (!alive ? 5 : still ? 4 : 2));
    for (const n of RAGN) {
      const R = RD[n]; if (!R.p) continue;
      if (!C[n]) continue;
      const c = P[n].b, par = C[n].bodyA;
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
  const RAGR = RAGN.slice().reverse();
  function jointFix() {
    for (let pass = 0; pass < 14; pass++) {
      const L = pass & 1 ? RAGR : RAGN;
      let worst = 0;
      for (const n of L) {
        const R = RD[n]; if (!R.p) continue;
        const c = C[n]; if (!c) continue;
        const bA = c.bodyA, bB = P[n].b;
        bA.pointToWorldFrame(c.pivotA, JF1); bB.pointToWorldFrame(c.pivotB, JF2);
        const ex = JF1.x - JF2.x, ey = JF1.y - JF2.y, ez = JF1.z - JF2.z, e2 = ex * ex + ey * ey + ez * ez;
        if (e2 > worst) worst = e2;
        if (e2 < 1.6e-5) continue;
        const e = Math.sqrt(e2), k = (e - .003) / e;
        let w = bA.mass / (bA.mass + bB.mass);
        if (grab) { if (grab.p.n === n) w = .1; else if (grab.p.n === R.p) w = .9; }
        bB.position.x += ex * k * w; bB.position.y += ey * k * w; bB.position.z += ez * k * w;
        bA.position.x -= ex * k * (1 - w); bA.position.y -= ey * k * (1 - w); bA.position.z -= ez * k * (1 - w);
        // and stop them flying further apart: cancel the separating part of their relative velocity
        const nx = ex / e, ny = ey / e, nz = ez / e, va = bA.velocity, vb = bB.velocity;
        const sep = (va.x - vb.x) * nx + (va.y - vb.y) * ny + (va.z - vb.z) * nz;
        if (pass === 0 && sep < 0) {
          vb.x += nx * sep * w; vb.y += ny * sep * w; vb.z += nz * sep * w;
          va.x -= nx * sep * (1 - w); va.y -= ny * sep * (1 - w); va.z -= nz * sep * (1 - w);
        }
      }
      if (worst < 3.6e-5 && pass > 0) break;   // every joint within 6 mm
    }
  }
  // nothing ends up inside the floor or a prop: lift any shape that has sunk below the surface under it
  const GC = new CANNON.Vec3();
  function groundClamp() {
    let any = false;
    for (const b of OWN.bodies) {
      let need = 0;
      for (let i = 0; i < b.shapes.length; i++) {
        b.quaternion.vmult(b.shapeOffsets[i], GC); GC.vadd(b.position, GC);
        const d = PH.groundY(GC.x, GC.z) + b.shapes[i].radius * .7 - GC.y;
        if (d > need) need = d;
      }
      if (need > .004) { b.position.y += need; if (b.velocity.y < 0) b.velocity.y *= -.1; any = true; }
    }
    return any;
  }
  // postRag: speed cap, never under the floor, ground friction, no helicoptering limbs
  function postRag(dt) {
    for (const pc of PIECES) { const vv = pc.b.velocity, sp = vv.length(); if (sp > 14) vv.scale(14 / sp, vv); const w = pc.b.angularVelocity, s2 = w.length(); if (s2 > 20) w.scale(20 / s2, w); }
    for (const n of RAGN) {
      const b = P[n].b, vv = b.velocity, sp = vv.length();
      if (sp > 14) vv.scale(14 / sp, vv);
      if (b.position.y < .035) { b.position.y = .035; if (vv.y < 0) vv.y = 0; }
      const w = b.angularVelocity, s = w.length(); if (s > 16) w.scale(16 / s, w);
      if (grab || roll) continue;   // deliberate movement on the floor isn't damped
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

  /* ---------- the frame: everything before the shared physics step, then everything after ---------- */
  let brace = null, roll = null, sleeping = false;
  const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  function wake() { if (!sleeping) return; sleeping = false; for (const b of OWN.bodies) { b.allowSleep = false; b.wakeUp(); } }
  G.pre = dt => {
    G.t += dt; if (G.settle > 0) G.settle -= dt;
    const alive = G.health > 0;
    if (G.mode !== 'rag' && (G.health <= 0 || G.cons < .25)) fall(G.health <= 0 ? .25 : .1);
    for (const p of ORDER) p.weak *= Math.exp(-dt * (p.n === 'head' ? 6.5 : 5));
    for (const k in G.limp) { G.limp[k] -= dt * .25; if (G.limp[k] <= 0) delete G.limp[k]; }
    // fatigue: muscle effort tires him, rest recovers; blood loss makes it worse
    G.fat = clamp(G.fat + (G.effort * .0035 * CFG.fatigue - .05 + Math.max(0, 60 - G.health) * .0006) * dt, 0, .85);
    G.effort = 0;
    if (alive) G.cons = Math.min(1, G.cons + dt * .06); else deadT += dt;
    steerGrab(dt);
    if (dt > 0) { fearTick(dt, alive); G.anger = Math.max(0, G.anger - dt * .02); if (!alive || G.mode === 'rag') G.swing = null; }
    if (dt <= 0) return;
    if (G.mode !== 'rag') {
      if (G.mode === 'getup') rise.t += dt * CFG.recovery;
      measure(dt);
      if (plan(dt)) {
        P.jaw.D.copy(P.head.D); P.jaw.jw.copy(P.jaw.j).sub(P.head.j).applyQuaternion(P.head.D).add(P.head.jw);
        for (const n of RAGN) { const r = ragPose(n), T = TG[n]; T.v.copy(r.c).sub(T.c).divideScalar(dt); if (!T.ok || T.v.length() > 8) T.v.set(0, 0, 0); T.ok = true; T.q.copy(r.q); T.c.copy(r.c); }
        const want = G.mode === 'getup' ? Math.min(1, .3 + rise.t * .55) : clamp(G.health / 70, .45, 1) * clamp(G.cons * 1.4, .3, 1);
        G.mu += (want - G.mu) * Math.min(1, dt * 3);
        if (G.mode === 'getup') {
          if (rise.t > 2.7 && P.pelvis.b.position.y - Math.min(feet[0].y, feet[1].y) > .7) { G.mode = 'stumble'; balance = clamp(G.health / 100, .35, .7); calmT = 0; rise = null; const pb = P.pelvis.b.position; com.set(pb.x, 0, pb.z); vel.set(0, 0, 0); devT = 0; }
          else if (rise.t > 4.5) { G.why = 'getup failed'; fall(0); }
        }
        if (G.mode !== 'rag') { drive(dt); return; }
      }
    }
    // down
    if (alive && !sleeping) {
      if (frx) fallReflex(dt);
      if (grab) { if (G.cons > .25) flail(dt); }
      else if (roll) rollOver(dt);
      else if (G.cons > .3 && !frx) {
        writhe(dt);
        const w = G.wounds[G.wounds.length - 1];   // hold the wound
        if (w && w.t < 30 && /^(chest|belly|pelvis|head)$/.test(w.part)) { const t = w.local.x >= 0 ? 'L' : 'R', o = {}; o['sh' + t] = .95; o['el' + t] = 2.1; o['ab' + t] = -.15; setRP(o); G.grip[t === 'L' ? 0 : 1] = 1; }
      }
    }
    if (!sleeping) ragMuscles(dt);
  };
  G.post = dt => {
    const alive = G.health > 0, up = G.mode !== 'rag';
    if (dt > 0) {
      if (!up) { realism(dt); postRag(dt); }
      else for (const n of RAGN) { const b = P[n].b, vv = b.velocity, sp = vv.length(); if (sp > 14) vv.scale(14 / sp, vv); }
      jointFix();
      if (groundClamp()) jointFix();
      // a dead body that has stopped goes to sleep (no jitter, no cost) until something touches it
      if (!up && !alive && !grab && !sleeping && deadT > 3) {
        let e = 0; for (const n of RAGN) e += P[n].b.velocity.lengthSquared() + P[n].b.angularVelocity.lengthSquared() * .01;
        stillT = e < .004 ? stillT + dt : 0;
        if (stillT > 1) { sleeping = true; for (const b of OWN.bodies) { b.allowSleep = true; b.sleep(); } }
      }
    }
    for (const n of RAGN) {
      const p = P[n], b = p.b;
      if (!isFinite(b.position.x)) { reset(); return; }
      const q = Qof(b);
      p.D.copy(q).multiply(R0[n]);
      p.jw.copy(RD[n].j).sub(RD[n].c).applyQuaternion(q).add(tv.set(b.position.x, b.position.y, b.position.z));
    }
    apply();
    if (dt > 0) { bleed(dt); bleedStumps(dt); }
    G.update && (G.state = G.label());
    if (up || !alive || dt <= 0) return;
    const moving = P.pelvis.b.velocity.length() > .8;
    downT = moving || grab ? Math.max(0, downT - dt) : downT + dt * CFG.recovery;
    if (downT > wait && G.health > 38 && G.cons > .6 && !grab && !roll && !G.gaveUp) chooseRecovery();
  };
  G.update = dt => { G.pre(dt); if (dt > 0) PH.step(dt); G.post(dt); };

  /* ---------- recovery: how he gets up depends on how he is lying ---------- */
  function chooseRecovery() {
    if (G.noLegs) { downT = 0; return; }
    const ch = P.chest.b, f = v(0, 0, 1).applyQuaternion(Qof(ch)), u = v(0, 1, 0).applyQuaternion(Qof(ch));
    G.lying = u.y > .55 ? 'seated' : f.y < -.45 ? 'face down' : f.y > .45 ? 'face up' : 'on side';
    if (G.lying === 'seated') startGetup('seated');
    else if (G.lying === 'face down') startGetup('prone');
    else {
      // roll onto the front: the side he is already turned towards, or away from a wall
      const r = v(1, 0, 0).applyQuaternion(Qof(ch));
      roll = { t: 0, dir: G.lying === 'on side' ? (f.y * (r.y >= 0 ? 1 : -1) < 0 ? 1 : -1) : (r.y >= 0 ? 1 : -1), tries: (roll && roll.tries) || 0, sit: G.lying === 'face up' && (window.__forceSit === undefined ? Math.random() < .4 : window.__forceSit) };
    }
  }
  function rollOver(dt) {
    roll.t += dt;
    const ch = P.chest.b, f = v(0, 0, 1).applyQuaternion(Qof(ch)), u = v(0, 1, 0).applyQuaternion(Qof(ch)), k = clamp(G.mu, .35, 1) * strength('chest');
    if (roll.sit) {
      // sit up: crunch, knees up, reach forward; if he ends up seated he stands from there
      setRP({ lean: 1.5, head: .6, hipL: 1.5, hipR: 1.5, knL: 1.8, knR: 1.8, shL: 1.2, shR: 1.2, elL: .3, elR: .3, str: 1.6 });
      // abdominals curl the trunk up off the floor about the hips, arms reaching forward to help
      if (u.y < .6) {
        const side = v(1, 0, 0).applyQuaternion(Qof(P.pelvis.b)), hip = P.ulL.jw.clone().add(P.ulR.jw).multiplyScalar(.5);
        spin(['belly', 'chest', 'head', 'uaL', 'laL', 'handL', 'uaR', 'laR', 'handR'], hip, side, 2.2 * k, dt * 20);
      }
      if (u.y > .6) { roll = null; startGetup('seated'); return; }
      if (roll.t > 2.2) { roll.sit = false; roll.t = 0; }
      return;
    }
    // roll: twist through the spine, throw the far leg and arm across, push off with the near arm
    const d = roll.dir, far = d > 0 ? 'R' : 'L', near = far === 'L' ? 'R' : 'L', o = { tw: d * 1.1, head: .1, hy: d * .7, str: 1.4 };
    o['hip' + far] = 1.3; o['ad' + far] = -.7; o['kn' + far] = 1.2; o['sh' + far] = 1.6; o['ab' + far] = -.7; o['el' + far] = .4;
    o['sh' + near] = .2; o['ab' + near] = .9; o['el' + near] = .2;
    setRP(o);
    // the push off the floor turns the whole body about its long axis
    // the push off the floor (near arm and far leg) turns him about his long axis; it needs strength, and an injured
    // or exhausted body may not manage it
    const ax = v(0, 1, 0).applyQuaternion(Qof(P.belly.b));
    const at = comOf(RAGN); at.y = PH.groundY(at.x, at.z);   // roll over the floor, not about a point in the air
    spin(RAGN, at, ax, 2.4 * k * d, dt * 20);
    if (f.y < -.45) { roll = null; startGetup('prone'); return; }
    if (roll.t > 2.6) { roll.tries++; roll.dir = -d; roll.t = 0; if (roll.tries > 3) { roll = null; downT = 0; } }
  }
  function fearTick(dt, alive) {
    if (!alive || G.cons < .35) { if (!alive) { fearMode = null; G.fearMode = null; } return; }
    if (!G.fear && !fearMode) return;
    const td = G.threat ? Vof(P.head.b).distanceTo(G.threat) : 9;
    G.fear = Math.max(0, G.fear - dt * (td > 9 ? .09 : .025));
    if (fearMode) G.anger = 0;
    if (fearMode && fearMode !== 'give' && G.fear < .12) { fearMode = null; G.fearMode = null; }
    // a beggar whose killer walks right up to him may break and run; a runner who is caught begs
    if (fearMode === 'beg' && td < .9 && Math.random() < dt * .25) fearMode = 'flee';
    else if (fearMode === 'flee' && td < .8 && G.mode !== 'rag' && Math.random() < dt * .4) fearMode = 'beg';
    if (fearMode === 'give' && G.mode !== 'rag') { G.why = 'gave up'; fall(0); }
    G.fearMode = fearMode;
    voiceT -= dt;
    if (voiceT <= 0 && fearMode) {
      const g = clamp(2.5 / (td + .5), .2, 1) * (G.cons > .6 ? 1 : .6);
      if (grab || fearMode === 'beg') { sfx.beg(g); voiceT = rnd(2.2, 3.8); }
      else if (fearMode === 'flee') { (Math.random() < .3 ? sfx.scream : sfx.panic)(g); voiceT = rnd(1.8, 3.2); }
      else { sfx.beg(g * .45); voiceT = rnd(4, 8); }   // he has given up: a weak plea now and then
    }
  }
  // hurt by you: does it make him angry or afraid?
  function provoke(kind) {
    if (G.health <= 0 || !G.canFight) return;
    if (fearMode || G.health < 40) { if (!fearMode) G.witness(Vof(P.head.b), .5); return; }
    if (kind === 'punch' || Math.random() < .35) G.anger = Math.min(1, G.anger + .5);
    else G.witness(Vof(P.head.b), .6);
  }
  // he saw something terrible happen at p (k: how terrible, 1 = a man butchered in front of him)
  G.witness = (p, k) => {
    if (G.health <= 0 || G.cons < .35) return;
    const d = Vof(P.head.b).distanceTo(p);
    k *= clamp(4.5 / (d + 1.2), .12, 1);
    if (k < .04) return;
    const fresh = !fearMode;
    G.fear = Math.min(1.6, G.fear + k);
    if (G.fear < .25) { if (G.mode === 'idle') { G.mode = 'stumble'; calmT = 0; } return; }   // a flinch
    if (fresh || (fearMode !== 'give' && G.fear > 1.2 && Math.random() < .35)) {
      const td = G.threat ? Vof(P.head.b).distanceTo(G.threat) : 9, r = Math.random();
      fearMode = G.fear > 1.1 && r < .22 ? 'give' : (td < 2.4 && r < .6) || grab || G.mode === 'rag' && G.health < 50 ? 'beg' : 'flee';
      if (G.mode === 'idle' && fearMode !== 'give') { G.mode = 'stumble'; calmT = 0; }
      if (fearMode === 'give') G.gaveUp = true;
      G.fearMode = fearMode;
      sfx.scream(clamp(3 / (d + .5), .3, 1)); voiceT = rnd(1.4, 2.6);
    }
  };
  G.scare = mode => { G.fear = 1; fearMode = G.fearMode = mode; if (mode === 'give') G.gaveUp = true; if (G.mode === 'idle') { G.mode = 'stumble'; calmT = 0; } };   // tests
  // the player's voice through the mic (0..1 loudness): shouting at them makes it worse
  G.hear = loud => {
    if (G.health <= 0 || !G.threat) return;
    const d = Vof(P.head.b).distanceTo(G.threat);
    if (d > 10) return;
    if (fearMode || loud > .55) G.witness(G.threat, loud * (fearMode ? .25 : .45));
    if (fearMode === 'beg' && voiceT > .6) voiceT = .3 + Math.random() * .4;   // they answer you, begging louder
  };
  // turn a set of parts together about an axis through a point (a push against the floor does this)
  function comOf(list) { const c = new V3(); let m = 0; for (const n of list) { const b = P[n].b; c.x += b.position.x * b.mass; c.y += b.position.y * b.mass; c.z += b.position.z * b.mass; m += b.mass; } return c.divideScalar(m); }
  function spin(list, at, ax, want, k) {
    k = Math.min(1, k);
    for (const n of list) {
      const b = P[n].b, w = b.angularVelocity, along = w.x * ax.x + w.y * ax.y + w.z * ax.z, dw = (want - along) * k;
      w.x += ax.x * dw; w.y += ax.y * dw; w.z += ax.z * dw;
      const rx = b.position.x - at.x, ry = b.position.y - at.y, rz = b.position.z - at.z;
      b.velocity.x += dw * (ax.y * rz - ax.z * ry); b.velocity.y += dw * (ax.z * rx - ax.x * rz); b.velocity.z += dw * (ax.x * ry - ax.y * rx);
    }
  }
  function startGetup(kind) {
    const ch = P.chest.b, pb = P.pelvis.b;
    const f = v(0, 0, 1).applyQuaternion(Qof(ch)); f.y = 0;
    if (kind === 'prone' || f.lengthSq() < .05) f.copy(v(0, 1, 0).applyQuaternion(Qof(ch))).setY(0);   // face down: towards his head
    heading = Math.atan2(f.x, f.z);
    const fw = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fw.z, 0, -fw.x);
    const c = v(pb.position.x, 0, pb.position.z).addScaledVector(fw, kind === 'seated' ? .38 : .08);
    feet[0].copy(c).addScaledVector(lat, .12); feet[1].copy(c).addScaledVector(lat, -.12);
    for (const ft of feet) ft.y = PH.groundY(ft.x, ft.z);
    com.copy(c).setY(0); vel.set(0, 0, 0);
    for (const n of RAGN) TG[n].ok = false;
    step = null; rise = { t: 0, kind, c0: v(pb.position.x, 0, pb.position.z) }; G.mode = 'getup'; G.mu = .3; frx = null; roll = null;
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
  let bumpT = 0;
  function bump(dir, k, part) {
    if (Math.abs(G.t - bumpT) < .15) return; bumpT = G.t;
    wake();
    if (G.mode === 'idle' || G.mode === 'stumble') {
      if (G.mode === 'idle') { G.mode = 'stumble'; calmT = 0; }
      vel.addScaledVector(dir, .55 * k); balance -= .12 * k; wobPh = rnd(0, 6.3);
      react(ragName(part), dir, clamp(.3 * k, .1, .6));
      sfx.thud(1.6 + k * 2, false);
    } else if (G.mode === 'getup') fall(0);
  }
  function hurt(dmg) {
    if (G.health <= 0) return;
    G.health = Math.max(0, G.health - dmg);
    if (G.health <= 0) { G.kills++; sfx.death(); deadT = 0; if (G.mode !== 'rag') toRagNow(); }
  }
  function addWound(point, normal, p, vert, big, slash) {
    const mesh = new THREE.Mesh(holeGeo, holeMat);
    mesh.position.copy(point);
    mesh.quaternion.setFromUnitVectors(v(0, 0, 1), normal);
    const r = big ? .011 : .0075;
    mesh.scale.set(r, r, r * .45);
    if (slash) {   // a slash: long and thin, lying along the blade's path
      const t = slash.dir.clone().addScaledVector(normal, -slash.dir.dot(normal)).normalize();
      if (t.lengthSq() > .5) { const y = normal.clone().cross(t); mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, y, normal)); }
      mesh.scale.set(slash.len / 2, .0045, .006);
    }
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
  const DMG = { jaw: 16, head: 60, chest: 26, belly: 22, pelvis: 18 };
  // kind: 'shot' (entry + exit wound) or 'punch' (no wound)
  function hit(point, normal, dir, o = {}) {
    const kind = o.kind || 'shot';
    provoke(kind);
    G.settle = 0;
    const nh0 = G.near(point), p = nh0 && nh0.d < .05 ? P[nh0.body.part.n] : partAt(point);
    const wasUp = G.mode === 'idle' || G.mode === 'stumble';
    p.weak = .9; if (p.par) P[p.par].weak = Math.max(P[p.par].weak, .4);
    { const dv = o.vert != null ? o.vert : skinBlood.nearest(point), pw = o.power || 1;   // the flesh gives first
      if (kind === 'shot') skinBlood.dent(dv, .014, .045); else skinBlood.dent(dv, .016 * Math.min(1.8, pw), .07); }
    if (kind === 'shot') {
      if (p.n === 'head' && !p.cut) { G.cons = 0; hurt(1e3); }   // through the brain: lights out, no reflexes
      else if (!p.cut) hurt(DMG[p.n] || 11);
      addWound(point, normal, p, o.vert, p.n === 'head');
      blood.burst(point, normal, p.n === 'head' ? 45 : 26, .55);
      if (o.exit) {   // the exit wound throws the most blood, out of the back
        addWound(o.exit, dir.clone(), partAt(o.exit), o.exitVert, true);
        blood.burst(o.exit, dir, p.n === 'head' ? 90 : 50, 1.5);
        blood.mist(o.exit, dir, p.n === 'head' ? 70 : 40, 1);   // the fine red mist out of the back
      } else blood.burst(point, dir, 40, 1);
      if (p.n === 'head') { G.cons -= .7; sfx.bone(); }
      sfx.flesh();
    } else {
      // a punch bruises: harder hits, bigger and darker bruises
      const pw = o.power || 1;
      skinBlood.bruise(o.vert != null ? o.vert : skinBlood.nearest(point), clamp(.032 + .016 * pw, .032, .07), clamp(.85 * pw, .55, 1.25));
      hurt(p.n === 'head' ? 9 : 4);
      if (p.n === 'head') {
        G.cons -= .32;
        if (Math.random() < .5) { const w = addWound(point, normal, p, o.vert, false); w.nose = true; w.mesh.visible = false; blood.burst(point, normal, 10, .4); }
      }
      sfx.punch();
    }
    if (p.n === 'jaw' && !p.cut) {
      if (kind === 'shot' || (o.power || 1) * rnd(.6, 1.4) > 1.25) breakJaw();
      else if (kind === 'punch') G.cons -= .25;   // a clean shot to the chin
    }
    wake();
    // partial ragdoll: a shot limb goes limp for a while, a punched head lolls
    const lb = LIMB(p.n);
    if (kind === 'shot' && /^arm/.test(lb)) G.limp[lb] = Math.max(G.limp[lb] || 0, 1.2);
    if (kind === 'shot' && /^leg/.test(lb)) G.limp[lb] = Math.max(G.limp[lb] || 0, .55);
    if (p.n === 'head') G.limp.head = Math.max(G.limp.head || 0, kind === 'punch' ? .7 : 1);
    roll = null;
    const push = dir.clone().setY(0).normalize(), power = (kind === 'punch' ? 1.35 : 1.2) * (o.power || 1), rn = ragName(p.n), nh = G.near(point), b = nh && nh.d < .06 ? nh.body : P[rn].b;
    const imp = dir.clone().multiplyScalar(P[rn].m * (kind === 'punch' ? 1.6 : .8) * (G.mode === 'rag' ? 2.4 : 1) * (o.power || 1));
    b.applyImpulse(new CANNON.Vec3(imp.x, imp.y, imp.z), new CANNON.Vec3(point.x - b.position.x, point.y - b.position.y, point.z - b.position.z));
    react(rn, push, clamp(power * (p.n === 'head' ? .7 : .38), .2, 1));
    if (kind === 'shot' && wasUp && G.health > 0) {
      // the bullet's push off his centre turns him: which way depends on which side it hit
      const r = point.clone().sub(com).setY(0), tq = r.x * dir.z - r.z * dir.x;
      const sgn = Math.abs(tq) > .004 ? Math.sign(tq) : (Math.random() < .5 ? -1 : 1);
      const mag = ({ head: 1, chest: 1, belly: .9, pelvis: .8 }[p.n] || (/^(ul|ll|foot)/.test(p.n) ? .75 : .65)) * rnd(8, 10);
      turn = { w: (turn ? turn.w * .5 : 0) - sgn * mag, k: rnd(.3, .45), t: rnd(1.5, 2.2), fall: Math.random() < .9 };
      balance = Math.min(balance, .75);
    }
    if (G.mode === 'idle' || G.mode === 'stumble') {
      if (G.mode === 'idle') { G.mode = 'stumble'; balance = Math.min(balance, .95); calmT = 0; }
      const luck = rnd(.7, 1.45);   // no two hits land quite the same
      vel.addScaledVector(push, ({ head: .75, chest: .95, belly: .85, pelvis: .8 }[p.n] || (/^(ul|ll|foot)/.test(p.n) ? .45 : .22)) * power * luck);
      wobPh = rnd(0, 6.3);
      balance -= ({ head: .48, chest: .2, belly: .17, pelvis: .2 }[p.n] || .05) * power * luck;
      if (/^(ul|ll|foot)/.test(p.n)) { balance -= .14; crouch += .09; }
      if (G.cons < .25) fall();   // knocked out on his feet
    } else if (G.mode === 'getup') { fall(0); }
    else downT = 0;
    return p.n;
  }


  /* ---------- stabbing ----------
     The blade goes in and stays in: a slit across the blade, damage by what it reached, and a pin that ties the body
     to the blade wherever the knife is pulled (sideways or up drags him by it; along its own line it slides out). */
  const STAB_DMG = { head: 1e3, jaw: 20, chest: 34, belly: 30, pelvis: 22 };
  function stab(point, dir, o = {}) {
    provoke('stab');
    G.settle = 0; wake();
    const nn = G.near(point), p = nn && nn.d < .06 ? P[nn.body.part.n] : partAt(point), b = nn && nn.d < .06 ? nn.body : P[ragName(p.n)].b;
    const wasUp = G.mode === 'idle' || G.mode === 'stumble';
    if (!p.cut) { if (p.n === 'head') { G.cons = 0; hurt(1e3); } else hurt((STAB_DMG[p.n] || 12) * (o.power || 1)); }
    const nrm = dir.clone().negate();
    skinBlood.dent(o.vert != null ? o.vert : skinBlood.nearest(point), .018, .05);
    const w = addWound(point, nrm, p, o.vert, false, { dir: o.edge || v(0, 1, 0), len: .03 });
    blood.burst(point, nrm, 26, .55);
    skinBlood.soak && w.vert != null && skinBlood.splash(w.vert, .05, 1.6);
    sfx.stab(o.power || 1); if (G.health > 0) sfx.grunt();
    p.weak = .9;
    const lb = LIMB(p.n); if (/^arm/.test(lb)) G.limp[lb] = Math.max(G.limp[lb] || 0, 1.4);
    if (/^(chest|belly|pelvis)$/.test(p.n)) { G.cons -= .12; balance -= .3; }
    const rn = ragName(p.n), push = dir.clone().setY(0).normalize();
    react(rn, push, .55);
    if (wasUp) { if (G.mode === 'idle') { G.mode = 'stumble'; calmT = 0; } vel.addScaledVector(push, .25); }
    // the pin
    const kin = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: 0, collisionFilterMask: 0 });
    kin.position.set(point.x, point.y, point.z); world.addBody(kin);
    const local = new CANNON.Vec3(); b.pointToLocalFrame(new CANNON.Vec3(point.x, point.y, point.z), local);
    const con = new CANNON.PointToPointConstraint(b, local, kin, new CANNON.Vec3(0, 0, 0), o.force || 650);
    con.collideConnected = false; world.addConstraint(con);
    const pin = { con, kin, b, local, part: p.n, wound: w, t: 0 };
    PINS.push(pin);
    return pin;
  }
  // where the stab point is now, in the world
  function pinWorld(pin) { const w = new CANNON.Vec3(); pin.b.pointToWorldFrame(pin.local, w); return v(w.x, w.y, w.z); }
  function movePin(pin, target, dt) {
    if (dt > 0) pin.kin.velocity.set((target.x - pin.kin.position.x) / dt, (target.y - pin.kin.position.y) / dt, (target.z - pin.kin.position.z) / dt);
    pin.kin.position.set(target.x, target.y, target.z); pin.t += dt;
    // a pull on a standing man through the knife unbalances him like a grab
    if (G.mode !== 'rag') { const e = pinWorld(pin).distanceTo(target); balance -= e * dt * 2.5; if (e > .2) { G.why = 'dragged by the knife'; fall(.3); } }
  }
  // out it comes: cleanly along the blade, or ripped out sideways (the slit tears open into a gash)
  function unstab(pin, rip, quiet) {
    const i = PINS.indexOf(pin); if (i < 0) return;
    PINS.splice(i, 1);
    world.removeConstraint(pin.con); world.removeBody(pin.kin);
    if (quiet) return;
    const at = pinWorld(pin), p = P[pin.part];
    if (rip) { addWound(at, rip.n || v(0, 1, 0), p, null, true, { dir: rip.dir, len: .06 }); blood.burst(at, rip.dir, 45, 1); hurt(8); sfx.splat(.8); }
    else { blood.burst(at, rip && rip.n || v(0, 1, 0), 18, .5); sfx.flesh(.6); }
    sfx.slice(.6);
  }
  G.bump = bump;
  G.stab = stab; G.unstab = unstab; G.movePin = movePin; G.pinWorld = pinWorld; G.PINS = PINS;

  /* ---------- slicing: cut anywhere ----------
     The blade is a plane. Every body it actually passes through (near where it hit) is split in two along it, whatever
     the part, wherever on the part, at any angle, as many times as you like:
     - the skin is cut along the plane (slicer.js), each half capped with skin, fat, muscle, bone and marrow
     - the physics body is split into two bodies; the half with the joint towards his centre keeps the bone, the other
       half becomes a new body whose half of the skin follows a spare bone; every joint goes with the half it sits in
     - whatever is no longer connected to his pelvis is severed: no muscle, its own ragdoll piece
     Open ends get bone ends, pumping arterial spray while connected to a beating heart, meat chunks, and guts. */
  const STUMPS = [], SEVIGN = new Set();
  const pairKey = (a, b) => a.id < b.id ? a.id + ':' + b.id : b.id + ':' + a.id;
  const torsoN = n => n === 'chest' || n === 'belly' || n === 'pelvis';
  // which bone each body drives: a part's own bone plus its non-part children (fingers, toes, jaw, eyes), or a spare
  const partBones = {};
  { const isPart = new Set(ORDER.map(p => p.bone));
    for (const p of ORDER) { const out = []; const walk = o => { if (!o.isBone) return; if (o !== p.bone && isPart.has(o)) return; if (/^CutPiece/.test(o.name)) return; out.push(o); o.children.forEach(walk); }; walk(p.bone); partBones[p.n] = out; } }
  function bodyBones(b) {
    const pc = PIECES.find(x => x.b === b);
    if (pc) return { main: pc.spare.idx, bones: new Set([pc.spare.idx]), bone: pc.spare.bone };
    const n = b.part.n;
    return { main: slicer.boneIndex(P[n].bone), bones: new Set(partBones[n].map(o => slicer.boneIndex(o))), bone: P[n].bone };
  }
  const parentJoint = b => { for (const n of RAGN) if (C[n] && P[n].b === b) return n; return null; };
  function sevPair(a, b) {
    const key = pairKey(a, b);
    if (SEVIGN.has(key)) { if (selfOverlap(a, b, .01)) return false; SEVIGN.delete(key); }
    return true;
  }
  function removeJoint(k) {
    if (k === 'jaw') lockJaw(null);
    for (const c of [C[k], H[k]]) if (c) { world.removeConstraint(c); const i = OWN.cons.indexOf(c); if (i >= 0) OWN.cons.splice(i, 1); }
    C[k] = null; H[k] = null;
  }
  function moveJoint(k, newA) {   // re-make k's joint on a new parent body (same frame, so same pivots)
    const old = C[k], hinge = !!H[k], pa = old.pivotA.clone(), pb = old.pivotB.clone(), R = RD[k], a = R.ax;
    removeJoint(k);
    const c = new CANNON.ConeTwistConstraint(newA, P[k].b, { pivotA: pa, pivotB: pb,
      axisA: new CANNON.Vec3(0, a * Math.cos(R.cr), a * Math.sin(R.cr)), axisB: new CANNON.Vec3(0, a, 0), angle: R.cone, twistAngle: R.tw, maxForce: 1e6 });
    c.collideConnected = false; hingeAdd(c); C[k] = c;
    if (hinge) hinge4(k, newA);
    if (k === 'jaw' && jawLock) lockJaw(newA);
  }
  // connected groups of bodies; the one with the pelvis is him, everything else is severed
  function regroup() {
    const adj = new Map(); for (const b of OWN.bodies) adj.set(b, []);
    for (const n of RAGN) if (C[n]) { adj.get(C[n].bodyA).push(C[n].bodyB); adj.get(C[n].bodyB).push(C[n].bodyA); }
    let id = 0; const seen = new Set();
    const order = [P.pelvis.b, ...OWN.bodies];
    for (const s0 of order) {
      if (seen.has(s0)) continue;
      const q = [s0]; seen.add(s0);
      while (q.length) { const b = q.pop(); b.sev = id; for (const c of adj.get(b) || []) if (!seen.has(c)) { seen.add(c); q.push(c); } }
      id++;
    }
    for (const n of RAGN) { const was = P[n].cut; P[n].cut = P[n].b.sev !== 0; if (P[n].cut && !was && n !== 'jaw') G.limp[LIMB(n)] = 99; }
  }
  const bodyT = b => new THREE.Matrix4().compose(V3c(b.position), Q4c(b.quaternion), ONE);
  function stump(body, atW, nW, r, part) {
    const lp = new CANNON.Vec3(); body.pointToLocalFrame(new CANNON.Vec3(atW.x, atW.y, atW.z), lp);
    const ln = new CANNON.Vec3(); body.vectorToLocalFrame(new CANNON.Vec3(nW.x, nW.y, nW.z), ln);
    const s = { body, lp, ln, r, t: 0, drip: 0, riv: 0, vert: skinBlood.nearest(atW), part, jet: 0,
      artery: /^(head|jaw|chest|belly|pelvis|ua|ul|ll)/.test(part) && r > .02 };   // carotid, subclavian/brachial, femoral, aorta
    STUMPS.push(s); if (STUMPS.length > 40) STUMPS.shift(); return s;
  }
  const RAD = { jaw: .03, pelvis: .09, belly: .08, chest: .085, head: .045, uaL: .036, uaR: .036, laL: .028, laR: .028, handL: .024, handR: .024, ulL: .055, ulR: .055, llL: .04, llR: .04, footL: .03, footR: .03 };
  const SW = new CANNON.Vec3();
  // points: where the blade met him (one or more); normal: the blade plane; o.dir: which way the blade was moving
  function cut(points, normal, o = {}) {
    if (!slicer) return null;
    if (!Array.isArray(points)) points = [points];
    const N = normal.clone().normalize(), P0 = points[0].clone(), reach = o.reach || .06;
    // bodies the plane passes through, near the blade
    const cands = [];
    for (const b of OWN.bodies) {
      let lo = 1e9, hi = -1e9;
      for (let i = 0; i < b.shapes.length; i++) {
        b.quaternion.vmult(b.shapeOffsets[i], SW); SW.vadd(b.position, SW);
        const d = (SW.x - P0.x) * N.x + (SW.y - P0.y) * N.y + (SW.z - P0.z) * N.z, r = b.shapes[i].radius;
        lo = Math.min(lo, d - r); hi = Math.max(hi, d + r);
      }
      if (lo > 0 || hi < 0) continue;
      // only what the blade actually touched: the body it hit, and anything else right there (both sides of a joint)
      const close = points.some(p => { const nn = G.near(p); return nn && (nn.body === b || bodyDist(b, p) < Math.min(reach, Math.max(.02, nn.d + .025))); });
      if (!close) continue;
      if (o.only && !o.only.has(b)) continue;
      cands.push(Object.assign({ b }, bodyBones(b)));
    }
    // a blade through the torso carries on into the next torso segment if the plane runs through it there too
    for (const c of cands.slice()) {
      if (!torsoN(c.b.part.n)) continue;
      for (const n of RAGN) {
        if (!C[n] || !torsoN(n) && n !== 'pelvis') continue;
        const other = C[n].bodyA === c.b ? C[n].bodyB : C[n].bodyB === c.b ? C[n].bodyA : null;
        if (!other || !torsoN(other.part.n) || cands.some(x => x.b === other)) continue;
        let lo = 1e9, hi = -1e9;
        for (let i = 0; i < other.shapes.length; i++) { other.quaternion.vmult(other.shapeOffsets[i], SW); SW.vadd(other.position, SW); const d = (SW.x - P0.x) * N.x + (SW.y - P0.y) * N.y + (SW.z - P0.z) * N.z, r = other.shapes[i].radius; lo = Math.min(lo, d - r); hi = Math.max(hi, d + r); }
        if (lo < 0 && hi > 0 && (!o.only || o.only.has(other)) && points.some(p => bodyDist(other, p) < .2)) cands.push(Object.assign({ b: other }, bodyBones(other)));
      }
    }
    if (!cands.length) return null;
    const st = slicer.classify(P0, N, cands.map(c => ({ bones: c.bones })));
    const entries = [];
    cands.forEach((c, k) => {
      const S = st[k];
      if (S.pos < 12 || S.neg < 12) return;   // the plane only grazes it
      const sp = slicer.spare(); if (!sp) return;
      // the half holding the joint towards his centre keeps the body
      const pj = parentJoint(c.b);
      let keep;
      if (pj) { const w = new CANNON.Vec3(); c.b.pointToWorldFrame(C[pj].pivotB, w); keep = (w.x - P0.x) * N.x + (w.y - P0.y) * N.y + (w.z - P0.z) * N.z > 0 ? 1 : -1; }
      else keep = S.pos >= S.neg ? 1 : -1;
      entries.push(Object.assign(c, { S, keep, sp, spare: sp.idx }));
    });
    if (!entries.length) return null;
    wake(); if (G.mode !== 'rag') fall(.2);
    model.updateMatrixWorld(true);
    // spares start exactly on the bone they replace
    for (const e of entries) {
      const sp = e.sp; sp.B0 = e.bone.matrixWorld.clone();
      sp.bone.matrix.copy(new THREE.Matrix4().copy(model.matrixWorld).invert().multiply(sp.B0)); sp.bone.matrixWorld.copy(sp.B0);
      skin.skeleton.boneInverses[sp.idx].copy(skin.skeleton.boneInverses[e.main]);
    }
    // bones of bodies that weren't cut: which side they are on
    const sideOf = new Map();
    for (const b of OWN.bodies) {
      if (entries.some(e => e.b === b)) continue;
      const d = (b.position.x - P0.x) * N.x + (b.position.y - P0.y) * N.y + (b.position.z - P0.z) * N.z, sd = d > 0 ? 1 : -1;
      for (const i of bodyBones(b).bones) sideOf.set(i, sd);
    }
    slicerFrame.n++;
    const ents = entries.map(e => ({ bones: e.bones, keep: e.keep, spare: e.spare, main: e.main }));
    const res = slicer.cut(ents, sideOf);
    for (const sub of subs) {   // bone, muscle, organs, vessels: the same cut (skipped where the blade didn't reach them)
      const st = sub.classify(P0, N, ents.map(e => ({ bones: e.bones })));
      // cut (and re-attach) any layer with something in the bodies being cut, even if it lies wholly on one side,
      // so an eyeball on the cut-off half of the head goes with that half
      if (st.some(x => x.pos > 0 || x.neg > 0)) sub.cut(ents, sideOf);
    }
    reveal();
    G.lastCut = res; G.stumps = STUMPS;
    // split the physics bodies
    const fresh = [];
    for (const e of entries) {
      const b = e.b, other = -e.keep, mass = b.mass;
      const keepShapes = [], newShapes = [];
      for (let i = 0; i < b.shapes.length; i++) {
        b.quaternion.vmult(b.shapeOffsets[i], SW); SW.vadd(b.position, SW);
        const d = (SW.x - P0.x) * N.x + (SW.y - P0.y) * N.y + (SW.z - P0.z) * N.z, r = b.shapes[i].radius;
        // a sphere the blade went through shrinks to what's left on its side
        const rr = Math.min(r, Math.max(.012, Math.abs(d) + r * .25));
        ((d > 0 ? 1 : -1) === e.keep ? keepShapes : newShapes).push([b.shapeOffsets[i].clone(), rr]);
      }
      const local = (wp) => { const l = new CANNON.Vec3(); b.pointToLocalFrame(new CANNON.Vec3(wp.x, wp.y, wp.z), l); return l; };
      const cK = e.keep > 0 ? e.S.cp : e.S.cn, cN = e.keep > 0 ? e.S.cn : e.S.cp, eK = e.keep > 0 ? e.S.ep : e.S.en, eN = e.keep > 0 ? e.S.en : e.S.ep;
      if (!keepShapes.length) keepShapes.push([local(cK), clamp(eK * .6, .015, .07)]);
      if (!newShapes.length) newShapes.push([local(cN), clamp(eN * .6, .015, .07)]);
      const fK = e.keep > 0 ? e.S.pos : e.S.neg, fN = e.keep > 0 ? e.S.neg : e.S.pos, mN = Math.max(.08, mass * fN / (fK + fN));
      const Bn = new CANNON.Body({ mass: mN, material: PH.M.flesh });
      for (const [off, r] of newShapes) Bn.addShape(new CANNON.Sphere(r), off);
      Bn.position.copy(b.position); Bn.quaternion.copy(b.quaternion); Bn.velocity.copy(b.velocity); Bn.angularVelocity.copy(b.angularVelocity);
      Bn.linearDamping = b.linearDamping; Bn.angularDamping = b.angularDamping; Bn.allowSleep = false;
      Bn.pi = b.pi; Bn.part = b.part; Bn.owner = G; Bn.piece = true;
      world.addBody(Bn); OWN.bodies.push(Bn);
      b.shapes.length = b.shapeOffsets.length = b.shapeOrientations.length = 0;
      for (const [off, r] of keepShapes) b.addShape(new CANNON.Sphere(r), off);
      b.mass = Math.max(.08, mass - mN); b.updateMassProperties(); b.aabbNeedsUpdate = true; b.updateBoundingRadius && b.updateBoundingRadius();
      Bn.updateMassProperties();
      // joints go with the half they are in
      for (const n of RAGN) if (C[n] && C[n].bodyA === b) {
        const w = new CANNON.Vec3(); b.pointToWorldFrame(C[n].pivotA, w);
        const d = (w.x - P0.x) * N.x + (w.y - P0.y) * N.y + (w.z - P0.z) * N.z;
        if ((d > 0 ? 1 : -1) === other) moveJoint(n, Bn);
      }
      e.sp.T0inv = bodyT(Bn).invert(); e.sp.Tnow = new THREE.Matrix4();
      PIECES.push({ b: Bn, spare: e.sp, part: b.part.n });
      e.Bn = Bn; fresh.push(Bn);
    }
    regroup();
    cleanSkin();
    // nothing that was touching at the moment of the cut gets shoved apart by the solver
    for (const a of fresh) for (const b of OWN.bodies) if (a !== b && selfOverlap(a, b, .01)) SEVIGN.add(pairKey(a, b));
    for (const e of entries) for (const b of OWN.bodies) if (b !== e.b && b.sev !== e.b.sev && selfOverlap(e.b, b, .01)) SEVIGN.add(pairKey(e.b, b));
    // what came off follows the blade
    const push = (o.dir || N).clone().multiplyScalar(o.force == null ? 1 : o.force);
    for (const b of OWN.bodies) if (b.sev !== 0 && fresh.some(f => f.sev === b.sev) || fresh.includes(b) && b.sev !== 0) { b.velocity.x += push.x; b.velocity.y += push.y + .4; b.velocity.z += push.z; }
    // gore at each cut body
    let torso = false, head = false;
    for (const e of entries) {
      const n = e.b.part.n, r = RAD[n] || .04;
      const bp = V3c(e.b.position), at = bp.clone().addScaledVector(N, -bp.clone().sub(P0).dot(N));
      const nK = N.clone().multiplyScalar(-e.keep);   // out of the kept half
      stump(e.b, at, nK, r, n); stump(e.Bn, at, nK.clone().negate(), r, n);
      blood.burst(at, nK, torsoN(n) || n === 'head' ? 110 : 45, 1.3); blood.burst(at, nK.clone().negate(), 35, 1);
      if (gore) {
        gore.gibs(at, nK, torsoN(n) ? 14 : 5, torsoN(n) ? 1.4 : 1);
        if (!torsoN(n) && n !== 'head' || n === 'pelvis') {
          const s1 = gore.boneStub(e.bone, at, nK, r); s1.userData.owner = G;
          model.updateMatrixWorld(true);
          const s2 = gore.boneStub(e.sp.bone, at, nK.clone().negate(), r); s2.userData.owner = G;
        }
        if (n === 'belly' || n === 'pelvis' || (n === 'chest' && at.y < P.chest.b.position.y)) gore.guts(e.b.sev === 0 ? e.b : e.Bn, at, e.b.sev === 0 ? nK : nK.clone().negate(), G);
      }
      skinBlood.splash(skinBlood.nearest(at), .07, 2);
      if (torsoN(n)) torso = true; if (n === 'head') head = true;
    }
    skinBlood.rebuild();
    if (res.edge) skinBlood.soak(res.edge, 1.4, 3);   // the skin around a cut is soaked
    sfx.splat(1.2); sfx.slice(1.1); if (Math.random() < .8) sfx.bone();
    // what it does to him
    if (head || P.head.cut || P.chest.cut) { hurt(1e3); G.cons = 0; }
    else if (torso) { hurt(45); G.cons -= .5; }
    else { hurt(14); G.cons -= .25; if (G.health > 0) sfx.grunt(); }
    for (const t of 'LR') if (P['ul' + t].cut || P['ll' + t].cut || P['foot' + t].cut || entries.some(e => /^(ul|ll)/.test(e.b.part.n) && e.b.part.n.endsWith(t))) G.noLegs = true;
    G.cuts = (G.cuts || 0) + entries.length;
    return entries.map(e => e.b.part.n).join(',');
  }
  // skin may only span bodies that are the same or directly jointed
  function cleanSkin() {
    const grp = new Map(), id = new Map(); OWN.bodies.forEach((b, k) => { id.set(b, k); for (const i of bodyBones(b).bones) grp.set(i, k); });
    const adj = new Set(); for (const n of RAGN) if (C[n]) { const x = id.get(C[n].bodyA), y = id.get(C[n].bodyB); adj.add(x < y ? x * 4096 + y : y * 4096 + x); }
    slicer.unstretch(grp, adj);
    for (const sub of subs) sub.unstretch(grp, adj);
  }

  /* ---------- the jaw: broken by a hard punch, a shot, or wrenching it; then it can be ripped off ---------- */
  let jawPull = 0;
  const jawFront = () => { const b = P.jaw.b, w = new CANNON.Vec3(); b.pointToWorldFrame(new CANNON.Vec3(0, -.01, .06), w); return V3c(w); };
  function breakJaw() {
    if (G.jawBroken || !C.jaw) return;
    G.jawBroken = true; lockJaw(null);
    const c = C.jaw; c.coneEquation.angle = 1.1; c.twistEquation.maxAngle = .75;   // it hangs loose now
    sfx.punch(); sfx.thud(5, true); if (G.health > 0) sfx.grunt();
    const at = jawFront(), fwd = v(0, 0, 1).applyQuaternion(Qof(P.head.b));
    stump(P.jaw.b, at, fwd.clone().add(v(0, -.6, 0)).normalize(), .012, 'jaw');   // the mouth bleeds
    blood.burst(at, fwd, 30, .7);
    skinBlood.splash(skinBlood.nearest(at), .05, 1.6);
    hurt(10); G.cons -= .3;
    wake();
  }
  function ripJaw() {
    if (!C.jaw) return;
    const pv = new CANNON.Vec3(); P.head.b.pointToWorldFrame(C.jaw.pivotA, pv);
    const at = V3c(pv), down = v(0, -1, .5).applyQuaternion(Qof(P.head.b)).normalize();
    const edge = slicer.mixed(bodyBones(P.jaw.b).bones);   // skin that was joined to the rest of the face
    removeJoint('jaw'); regroup(); cleanSkin();
    skinBlood.rebuild(); skinBlood.soak(edge, 2, 4);
    stump(P.head.b, at, down, .03, 'head'); stump(P.jaw.b, at, down.clone().negate(), .025, 'jaw');
    blood.burst(at, down, 120, 1.4); if (gore) gore.gibs(at, down, 8, 1);
    sfx.flesh(); sfx.flesh(); if (G.health > 0) sfx.grunt();
    G.jawGone = true; hurt(30); G.cons -= .5;
  }
  G.breakJaw = breakJaw; G.ripJaw = ripJaw;

  // a blade that didn't go all the way through: a bleeding slash in the skin, no severing
  function gash(points, dir, o) {
    if (!points.length) return null;
    wake(); o = o || {};
    const d = dir.clone().normalize(); let made = 0, last = null;
    // the slit itself: the skin really opens along the blade's path, lined with flesh; the muscle shows underneath
    let slit = null;
    if (o.poly && slicer) {
      slit = slicer.hole(o.poly, o.cam, o.W, o.H, { shallow: true, center: o.center, mid: o.mid }); slicerFrame.n++;
      if (slit && slit.removed) { skinBlood.rebuild(); skinBlood.soak(slit.edge, 1, 2); reveal(); } else slit = null;
    }
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (last && p.distanceTo(last) < .03) continue;
      const nx = points[Math.min(points.length - 1, i + 1)], len = clamp(nx && nx !== p ? nx.distanceTo(p) * 1.3 : .035, .025, .06);
      const nb = G.near(p), part = nb && nb.d < .08 ? nb.body.part : partAt(p), n = nb ? nb.n.clone() : d.clone().negate();
      const w = addWound(p, n, P[part.n] || part, null, false, { dir: d, len });
      w.gash = true; if (slit) w.mesh.visible = false;   // the open slit is the wound; the mark is only for painted-on fallbacks
      skinBlood.splash(w.vert, .03, 1.2); skinBlood.bruise(w.vert, .02, .15);
      blood.burst(p, n.clone().add(d.clone().multiplyScalar(.6)).normalize(), 8, .6);
      last = p; made++;
    }
    const mid = points[points.length >> 1], nb = G.near(mid);
    hurt(3 + made * 3); G.cons -= .03 * made;
    if (nb) { const rn = nb.body.part.n; react(rn, d, clamp(.25 + made * .06, .2, .7)); if (G.mode === 'idle' || G.mode === 'stumble') { G.mode = 'stumble'; vel.addScaledVector(d.clone().setY(0).normalize(), .25); balance -= .08 * made; } }
    sfx.flesh(); if (G.health > 0 && made > 2) sfx.grunt();
    return made;
  }
  G.gash = gash;

  /* ---------- a hole punched clean through him (a closed loop drawn on him) ---------- */
  // a chunk the hole removed entirely: it stops existing (no joints, no collisions; its skin is already gone)
  function ghost(b) {
    for (const n of RAGN) if (C[n] && (C[n].bodyA === b || C[n].bodyB === b)) removeJoint(n);
    b.collisionFilterGroup = 0; b.collisionFilterMask = 0; b.ghost = true;
    b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0); b.type = CANNON.Body.KINEMATIC; b.mass = 0; b.updateMassProperties();
    regroup(); cleanSkin();
  }
  G.ghost = ghost;
  function reveal() { if (!G.insides) { G.insides = true; ext.reveal && ext.reveal(); } }
  function hole(poly, cam, Wd, Hd) {
    if (!slicer) return null;
    wake(); if (G.mode !== 'rag') fall(.15);
    const res = slicer.hole(poly, cam, Wd, Hd); slicerFrame.n++;
    for (const sub of subs) sub.hole(poly, cam, Wd, Hd);
    reveal();
    if (!res.removed) return null;
    cleanSkin(); skinBlood.rebuild(); skinBlood.soak(res.edge, 1.3, 2);
    const avg = l => l.reduce((a, p) => a.add(p), new V3()).divideScalar(Math.max(1, l.length));
    const F = avg(res.front), B = res.back.length ? avg(res.back) : F.clone();
    const through = B.clone().sub(F); const depth = through.length(); const dir = depth > 1e-4 ? through.divideScalar(depth) : v(0, 0, -1).applyQuaternion(cam.quaternion);
    const nb = G.near(F.clone().lerp(B, .5)), body = nb ? nb.body : P.chest.b, part = body.part.n;
    const R = res.front.reduce((m, p) => Math.max(m, p.distanceTo(F)), 0);
    // both open ends bleed; what was punched out sprays out of the back
    stump(body, F, dir.clone().negate(), Math.max(.015, R * .6), part);
    stump(body, B, dir, Math.max(.015, R * .6), part);
    blood.burst(F, dir.clone().negate(), 40 + R * 600, .8); blood.burst(B, dir, 90 + R * 1200, 2.2);
    if (gore) { gore.gibs(B, dir, Math.round(6 + R * 120), 1.2); if ((part === 'belly' || part === 'pelvis') && R > .03) gore.guts(body, F, dir.clone().negate().add(v(0, -.5, 0)).normalize(), G); }
    sfx.splat(1.2); sfx.flesh(1.2); sfx.bone();
    if (part === 'head' || part === 'jaw' && R > .04 || part === 'chest' && R > .03) { hurt(1e3); G.cons = 0; }
    else if (torsoN(part)) { hurt(35 + R * 600); G.cons -= .5; }
    else { hurt(15); G.cons -= .2; }
    if (G.health > 0) sfx.grunt();
    G.holes = (G.holes || 0) + 1;
    return { part, radius: R, wall: res.wall, removed: res.removed };
  }
  G.hole = hole;

  function bodyDist(b, p) {   // distance from a point to one body's surface
    let best = 1e9;
    for (let i = 0; i < b.shapes.length; i++) { b.quaternion.vmult(b.shapeOffsets[i], SW); SW.vadd(b.position, SW); best = Math.min(best, Math.hypot(p.x - SW.x, p.y - SW.y, p.z - SW.z) - b.shapes[i].radius); }
    return best;
  }

  // spurting from the open ends; arteries pump while the heart does, the cut-off piece drains in a few seconds
  function bleedStumps(dt) {
    let loss = 0;
    const W = new CANNON.Vec3(), NW = new CANNON.Vec3();
    for (const s of STUMPS) {
      s.t += dt;
      const attached = s.body.sev === 0, pump = attached && G.health > 0 ? 1 : Math.max(0, 1 - (attached ? deadT / 8 : s.t / 5));
      const flow = Math.max(attached ? .08 : 0, Math.exp(-s.t / (attached ? 26 : 4)));
      if (pump * flow < .02) continue;
      s.body.pointToWorldFrame(s.lp, W); s.body.vectorToWorldFrame(s.ln, NW);
      const at = V3c(W), nn = V3c(NW).normalize();
      const rate = G.health > 0 ? 1.3 + (100 - G.health) * .015 : 1;
      const beat = attached ? Math.pow(Math.max(0, Math.sin(s.t * Math.PI * rate)), 6) * pump : .3 * pump;
      s.drip += dt * (3 + 85 * beat) * flow * Math.min(1.6, s.r / .035);
      while (s.drip >= 1) {
        s.drip--;
        const off = v(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(s.r * .4);
        const sp = rnd(.2, .6) + beat * rnd(1.8, 3.8) * flow;
        blood.emit(at.clone().add(off), nn.clone().multiplyScalar(sp).add(v(rnd(-.25, .25), rnd(-.15, .25), rnd(-.25, .25))), rnd(.003, .0075));
      }
      s.riv += dt * flow * 3 * (.3 + pump); while (s.riv >= 1) { s.riv--; skinBlood.feed(s.vert, rnd(.4, .8)); }
      if (at.y < .35) blood.poolGrow(s, at.x, at.z, dt * .009 * flow * (.3 + pump) * Math.min(2, s.r / .03));
      if (attached) loss += 3.2 * flow * pump * Math.min(2, s.r / .035);
      // a cut artery: a pulsing jet with every heartbeat, strong at first and weakening as the pressure drops
      if (s.artery && attached) {
        const press = Math.exp(-s.t / 11) * (G.health > 0 ? 1 : Math.max(0, 1 - deadT / 3));
        if (press > .03) {
          const ph = s.t * rate, sharp = Math.pow(Math.max(0, Math.sin(ph * Math.PI)), 10);   // the beat: a hard squirt, then a dribble
          s.jet += dt * 260 * sharp * press;
          while (s.jet >= 1) {
            s.jet--;
            const spd = (1.4 + 4.2 * press) * (.75 + .25 * sharp);
            blood.emit(at.clone(), nn.clone().multiplyScalar(spd).add(v(rnd(-.12, .12), rnd(-.05, .15), rnd(-.12, .12)).multiplyScalar(spd * .4)), rnd(.0035, .006));
          }
          const beatN = Math.floor(ph); if (beatN !== s.beatN) { s.beatN = beatN; if (press > .25) sfx.squirt && sfx.squirt(press); }
          loss += 5 * press;
        }
      }
    }
    if (G.health > 0 && loss > 0) hurt(loss * dt);
  }

  /* ---------- dragging him around ---------- */
  const GRAB_UP = 320, GRAB_DOWN = 520;   // newtons: a hand on a standing man vs dragging a body
  function setGrabForce(f) { if (grab) for (const eq of grab.con.equations) { eq.maxForce = f; eq.minForce = -f; } }
  function grabAt(point) {
    wake(); G.settle = 0;
    if (G.mode === 'idle') { G.mode = 'stumble'; calmT = 0; }
    const nn = G.near(point), p = nn && nn.d < .08 ? nn.body.part : partAt(point), b = nn && nn.d < .08 ? nn.body : bodyOf(p);
    kin = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: 0, collisionFilterMask: 0 });
    kin.position.set(point.x, point.y, point.z);
    world.addBody(kin);
    const local = new CANNON.Vec3(); b.pointToLocalFrame(new CANNON.Vec3(point.x, point.y, point.z), local);
    const con = new CANNON.PointToPointConstraint(b, local, kin, new CANNON.Vec3(0, 0, 0), 520);
    con.collideConnected = false;
    world.addConstraint(con);
    grab = { con, p: b.part, target: point.clone() };
    // the throat: the neck between the jaw and the top of the chest
    { const hp = P.head.b.position, cp = P.chest.b.position; const n = b.part.n;
      grab.throat = (n === 'head' && point.y < hp.y - .04) || n === 'jaw' || (n === 'chest' && point.y > cp.y + .11); }
    setGrabForce(G.mode === 'rag' ? GRAB_DOWN : GRAB_UP);
    downT = 0;
    if (G.mode === 'rag') sfx.grunt();
    return p.n;
  }
  function moveGrab(target) {
    if (!grab) return;
    target.y = Math.max(.04, target.y);
    target.x = clamp(target.x, -ROOM + .2, ROOM - .2); target.z = clamp(target.z, -ROOM + .2, ROOM - .2); target.y = Math.min(target.y, 2.6);
    grab.target.copy(target);
  }
  // let go with a throw: he flies with the hand (the part you held most, the rest of him following)
  function fling(vel) {
    const sp = vel.length(); if (sp < 1.4) return;
    if (G.mode !== 'rag') fall(.4);
    const held = grab && grab.con.bodyA;
    for (const b of OWN.bodies) { const k = b === held ? 1 : .7; b.velocity.x = b.velocity.x * (1 - k) + vel.x * k; b.velocity.y = b.velocity.y * (1 - k) + vel.y * k; b.velocity.z = b.velocity.z * (1 - k) + vel.z * k; }
    if (sp > 3) sfx.grunt();
  }
  G.fling = fling;
  function release() {
    if (!grab) return;
    world.removeConstraint(grab.con); world.removeBody(kin);
    grab = null; kin = null; downT = 0;
  }
  let pullT = 0;
  function steerGrab(dt) {
    if (!grab || dt <= 0) return;
    // held by the throat: he chokes, claws at the hand, and passes out in a few seconds
    if (grab.throat) {
      grab.chokeT = (grab.chokeT || 0) + dt;
      if (G.health > 0) { G.cons -= dt * .32; if (G.cons < .2 && G.mode !== 'rag') { G.why = 'choked out'; fall(.2); } if (Math.random() < dt * 1.2) sfx.grunt(); if (Math.random() < dt * 3) { react('laL', v(0, 1, 0), .6); react('laR', v(0, 1, 0), .6); } }
    }
    setGrabForce(G.mode === 'rag' ? GRAB_DOWN : GRAB_UP);
    if (G.mode !== 'rag') {
      // a pull on a standing man goes into his balance: he leans and steps toward it, and if he can't keep up, over he goes
      const w = new CANNON.Vec3(); grab.con.bodyA.pointToWorldFrame(grab.con.pivotA, w);
      const ex = grab.target.x - w.x, ey = grab.target.y - w.y, ez = grab.target.z - w.z, e = Math.hypot(ex, ez);
      const F = Math.min(GRAB_UP, Math.hypot(ex, ey, ez) * 2400);   // newtons on him, as the hand pulls
      if (e > .01) { vel.x += ex / e * F / 70 * dt * (e / Math.hypot(ex, ey, ez)); vel.z += ez / e * F / 70 * dt * (e / Math.hypot(ex, ey, ez)); balance -= F / GRAB_UP * dt * .35; }
      // being towed faster than he can step trips him
      const tow = Math.hypot(vel.x, vel.z); if (tow > .8) balance -= (tow - .8) * dt * 3.2;
      pullT = e > .3 ? pullT + dt : Math.max(0, pullT - dt);
      if (pullT > .35) { G.why = 'pulled over'; fall(.6); pullT = 0; }
    }
    if (grab.p.n === 'jaw' && C.jaw && grab.con.bodyA === P.jaw.b) {
      const w = new CANNON.Vec3(); grab.con.bodyA.pointToWorldFrame(grab.con.pivotA, w);
      const err = Math.hypot(grab.target.x - w.x, grab.target.y - w.y, grab.target.z - w.z);
      jawPull = err > .09 ? jawPull + dt * Math.min(3, err / .09) : Math.max(0, jawPull - dt);
      if (!G.jawBroken && jawPull > .3) { breakJaw(); jawPull = 0; }
      else if (G.jawBroken && jawPull > .45) { ripJaw(); jawPull = 0; }
    }
    const d = grab.target.clone().sub(Vof(kin));
    const vv = d.multiplyScalar(Math.min(1, dt * 25) / dt).clampLength(0, 8);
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
      w.drip += dt * (1.2 + 38 * beat) * flow;
      while (w.drip >= 1) {
        w.drip--;
        blood.emit(wp, n.clone().multiplyScalar(rnd(.1, .35) + beat * rnd(.8, 2.2) * flow).add(v(rnd(-.12, .12), rnd(-.2, .12), rnd(-.12, .12))), rnd(.0025, .0062));
      }
      if (wp.y < .3 && G.mode === 'rag') blood.poolGrow(w, wp.x, wp.z, dt * .0035 * flow * (big ? 1.6 : 1) * (.4 + .6 * pump));   // pooling under him
    }
    if (G.health > 0 && loss > 0) hurt(Math.min(loss, 2.2) * dt);
  }


  G.spawnAt = s => { spawn = s; reset(); };
  G.hit = hit; G.cut = cut; G.reset = reset; G.grab = grabAt; G.moveGrab = moveGrab; G.release = release;
  G.grabbing = () => !!grab;
  G.bodies = () => OWN.bodies;
  // nearest physical surface of his body to a point: { d (m, negative = inside), body, point on surface }
  const NB = new CANNON.Vec3();
  // (limb bodies are capsules: two spheres and the segment between them)
  const NA = new CANNON.Vec3();
  G.near = pt => {
    let best = null;
    const test = (b, x, y, z, r) => {
      const dx = pt.x - x, dy = pt.y - y, dz = pt.z - z, L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, d = L - r;
      if (!best || d < best.d) best = { d, body: b, point: v(x + dx / L * r, y + dy / L * r, z + dz / L * r), n: v(dx / L, dy / L, dz / L) };
    };
    for (const b of OWN.bodies) {
      const ns = b.shapes.length;
      for (let i = 0; i < ns; i++) {
        b.quaternion.vmult(b.shapeOffsets[i], NB); NB.vadd(b.position, NB);
        test(b, NB.x, NB.y, NB.z, b.shapes[i].radius);
        if (i === 1 && Math.abs(b.shapes[0].radius - b.shapes[1].radius) < .01) {
          b.quaternion.vmult(b.shapeOffsets[0], NA); NA.vadd(b.position, NA);
          const ex = NB.x - NA.x, ey = NB.y - NA.y, ez = NB.z - NA.z, l2 = ex * ex + ey * ey + ez * ez;
          const t = l2 > 0 ? clamp(((pt.x - NA.x) * ex + (pt.y - NA.y) * ey + (pt.z - NA.z) * ez) / l2, 0, 1) : 0;
          test(b, NA.x + ex * t, NA.y + ey * t, NA.z + ez * t, b.shapes[1].radius);
        }
      }
    }
    return best;
  };
  G.dispose = () => { dropRag(); for (const w of G.wounds) w.mesh.parent && w.mesh.parent.remove(w.mesh); };
  G.debug = () => ({ jointFix, realism, postRag, ragMuscles, C, mode: G.mode, balance, com: com.clone(), vel: vel.clone(), feet, step, TG, RAGN, strength, devT, brace, lying: G.lying, rise, roll, sleeping, OWN });
  G.label = () => G.mode === 'rag' ? (G.health <= 0 ? 'dead' : grab ? 'grabbed' : G.cons < .3 ? 'knocked out' : frx ? 'falling' : roll ? (roll.sit ? 'sitting up' : 'rolling over') : 'down') :
    ({ idle: G.wounds.length ? 'hurt' : 'waiting', stumble: brace ? 'bracing' : 'stumbling', getup: 'getting up (' + (rise && rise.kind) + ')' })[G.mode];
  reset();
  return G;
}
