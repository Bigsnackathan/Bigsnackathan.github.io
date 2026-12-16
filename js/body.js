/* The guy: a procedural balance controller while he's on his feet, and a 12-part active ("euphoria")
   ragdoll once he loses it. Part layout, joint limits, joint friction, spin cap and local muscle give
   are adapted from Blacktop Knuckles (scripts/ragdoll-overhaul.js). */
function makeGuy(model, scene, blood, ROOM) {
  const V3 = THREE.Vector3, Q4 = THREE.Quaternion, clamp = THREE.MathUtils.clamp;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const UP = new V3(0, 1, 0);
  const v = (x, y, z) => new V3(x, y, z);

  // name, bone, parent, joint (rest, world), end (rest, world), half-thickness x/z, mass
  const DEF = [
    ['pelvis', 'Hips', null, v(0, .875, -.012), v(0, .955, -.010), .115, .085, 11],
    ['belly', 'Spine', 'pelvis', v(0, .955, -.010), v(0, 1.23, -.005), .11, .075, 12],
    ['chest', 'UpperChest', 'belly', v(0, 1.23, -.005), v(0, 1.39, -.005), .118, .078, 14],
    ['head', 'Neck', 'chest', v(0, 1.39, -.005), v(0, 1.78, .01), .09, .10, 6],
  ];
  for (const [t, s] of [['L', 1], ['R', -1]]) DEF.push(
    ['ua' + t, 'UpperArm' + t, 'chest', v(s * .125, 1.375, 0), v(s * .327, 1.373, -.004), .03, .03, 2.6],
    ['la' + t, 'LowerArm' + t, 'ua' + t, v(s * .327, 1.373, -.004), v(s * .655, 1.369, 0), .023, .023, 2],
    ['ul' + t, 'UpperLeg' + t, 'pelvis', v(s * .071, .865, -.012), v(s * .082, .443, -.006), .043, .043, 7.5],
    ['ll' + t, 'LowerLeg' + t, 'ul' + t, v(s * .082, .443, -.006), v(s * .09, .012, -.022), .03, .04, 4.2]);
  const P = {}, ORDER = [];
  for (const [n, bone, par, j, e, hx, hz, m] of DEF) {
    const d = e.clone().sub(j), horiz = Math.abs(d.x) > Math.abs(d.y);
    const half = horiz ? v(Math.abs(d.x) / 2, hx, hz) : v(hx, Math.abs(d.y) / 2, hz);
    P[n] = { n, par, j, e, m, half, c: j.clone().add(e).multiplyScalar(.5), D: new Q4(), jw: new V3(), weak: 0 };
    P[n].bone = model.getObjectByName(bone);
    if (!P[n].bone) throw new Error('missing bone ' + bone);
    ORDER.push(P[n]);
  }
  model.updateMatrixWorld(true);
  const bones = [];
  model.traverse(o => { if (o.isBone) bones.push({ o, p: o.position.clone(), q: o.quaternion.clone() }); });
  for (const p of ORDER) p.restQ = p.bone.getWorldQuaternion(new Q4());
  const hipsRest = P.pelvis.bone.getWorldPosition(new V3());

  // ---- write part rotations (world-space deltas from rest) + pelvis position onto the skeleton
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
    model.updateMatrixWorld(true);
  }
  function fk() {   // joint positions from rotations
    for (const p of ORDER) if (p.par) {
      const q = P[p.par];
      p.jw.copy(p.j).sub(q.j).applyQuaternion(q.D).add(q.jw);
    }
  }

  // ---- two-bone IK: rotations for upper/lower so the end reaches target, bending towards pole
  const basis = (dir, pole, out) => {
    const y = dir.clone().normalize();
    const z = pole.clone().addScaledVector(y, -pole.dot(y));
    if (z.lengthSq() < 1e-8) z.set(y.y, y.z, y.x).addScaledVector(y, -z.dot(y));
    z.normalize();
    return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z));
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

  // ---- state
  const G = { mode: 'idle', health: 100, t: 0, wounds: [], P };
  const com = new V3(), vel = new V3(), feet = [new V3(), new V3()];
  let heading = 0, step = null, balance = 1, crouch = 0, stumbleT = 0, calmT = 0, lastFoot = 1;
  const jerk = { x: 0, z: 0, vx: 0, vz: 0, hx: 0, hz: 0, hvx: 0, hvz: 0, tw: 0, vtw: 0 };
  const armT = [new V3(), new V3()], armInit = [false, false];
  let get = null, downT = 0, wait = 3, deadT = 0;
  const FOOT_X = .09;

  function reset() {
    G.mode = 'idle'; G.health = 100; G.t = 0;
    for (const w of G.wounds) w.mesh.parent && w.mesh.parent.remove(w.mesh);
    G.wounds.length = 0;
    dropRag();
    for (const b of bones) { b.o.position.copy(b.p); b.o.quaternion.copy(b.q); }
    for (const p of ORDER) { p.D.identity(); p.jw.copy(p.j); p.weak = 0; }
    com.set(0, 0, 0); vel.set(0, 0, 0); heading = 0; step = null; balance = 1; crouch = 0; stumbleT = 0;
    feet[0].set(FOOT_X, 0, -.02); feet[1].set(-FOOT_X, 0, -.02);
    armInit[0] = armInit[1] = false;
    for (const k in jerk) jerk[k] = 0;
    get = null;
    blood.clear();
  }

  const legHurt = i => Math.min(1, G.wounds.reduce((s, w) => s + (w.part === 'ul' + 'LR'[i] || w.part === 'll' + 'LR'[i] ? .38 : 0), 0));

  // ---- upright: inverted pendulum + capture-point stepping
  function upright(dt) {
    const stumbling = G.mode === 'stumble';
    const H = .95, w0 = Math.sqrt(9.82 / H);
    const mid = feet[0].clone().add(feet[1]).multiplyScalar(.5);
    const cp = com.clone().addScaledVector(vel, 1 / w0);
    // centre of pressure can only move inside the feet
    const A = step ? feet[1 - step.i] : feet[0], B = step ? feet[1 - step.i] : feet[1];
    const ab = B.clone().sub(A), L2 = ab.lengthSq();
    const want = stumbling ? cp.clone().addScaledVector(vel, .12) : cp.clone().add(com.clone().sub(mid).multiplyScalar(.5));
    const u = L2 > 1e-8 ? clamp(want.clone().sub(A).dot(ab) / L2, 0, 1) : 0;
    const cop = A.clone().addScaledVector(ab, u);
    const off = want.clone().sub(cop); const ol = off.length();
    cop.addScaledVector(off, ol > 1e-6 ? Math.min(ol, .075) / ol : 0);
    vel.addScaledVector(com.clone().sub(cop), 9.82 / H * dt * (stumbling ? .55 : 1));
    vel.multiplyScalar(Math.exp(-(stumbling ? 1.35 : 4) * dt));
    if (stumbling) {   // he can't quite find his feet
      const wob = (1.15 - balance) * 1.5;
      vel.x += Math.sin(G.t * 2.3 + 1) * wob * dt; vel.z += Math.cos(G.t * 1.7) * wob * dt;
    }
    com.addScaledVector(vel, dt);
    const lim = ROOM - .35;
    for (const ax of ['x', 'z']) if (Math.abs(com[ax]) > lim) { com[ax] = Math.sign(com[ax]) * lim; vel[ax] *= -.35; }

    if (step) {
      step.t += dt / step.dur;
      const s = Math.min(1, step.t), e = s * s * (3 - 2 * s);
      feet[step.i].lerpVectors(step.from, step.to, e);
      feet[step.i].y = Math.sin(s * Math.PI) * step.lift;
      if (s >= 1) { feet[step.i].y = 0; step = null; }
    } else {
      const err = cp.clone().sub(mid);
      if (err.length() > (stumbling ? .085 : .06)) {
        const lat = v(Math.cos(heading), 0, -Math.sin(heading));
        let i = err.dot(lat) > .06 ? 0 : err.dot(lat) < -.06 ? 1 : 1 - lastFoot;
        const hurt = legHurt(i), reach = .58 * (1 - .5 * hurt);
        const to = cp.clone().addScaledVector(vel, .11).addScaledVector(lat, (i ? -1 : 1) * .075);
        const r = to.clone().sub(feet[1 - i]);
        if (r.length() > reach) to.copy(feet[1 - i]).addScaledVector(r.normalize(), reach);
        // don't cross the legs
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
    if (stumbling) {
      stumbleT += dt;
      balance -= dt * (.012 + Math.max(0, 70 - G.health) * .0022);
      calmT = speed < .22 ? calmT + dt : 0;
      if (calmT > 1.6 && balance > .25 && G.health > 45) G.mode = 'idle';
      if (balance <= 0 || cp.distanceTo(mid) > 1.02) return fall();
    } else balance = Math.min(1, balance + dt * .12);

    // spring-driven hit jerks in the spine and neck
    for (const [p, vv, k, c] of [['x', 'vx', 70, 7], ['z', 'vz', 70, 7], ['hx', 'hvx', 110, 6], ['hz', 'hvz', 110, 6], ['tw', 'vtw', 55, 6]]) {
      jerk[vv] += (-k * jerk[p] - c * jerk[vv]) * dt; jerk[p] += jerk[vv] * dt;
    }
    crouch = Math.max(0, crouch - dt * (stumbling ? .05 : .2));
    const cr = Math.min(.2, crouch + (stumbling ? (1 - balance) * .11 : 0));

    const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
    const breathe = Math.sin(G.t * 1.7) * .012;
    const acc = com.clone().sub(cop);
    const pitch = clamp(acc.dot(fwd) * 2.4 + vel.dot(fwd) * .16, -.75, .85) + (stumbling ? (1 - balance) * .3 : 0);
    const roll = clamp(-acc.dot(lat) * 2.2 - vel.dot(lat) * .13, -.55, .55);
    const Qy = new Q4().setFromAxisAngle(UP, heading);
    const E = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
    const sway = step ? Math.sin(Math.min(1, step.t) * Math.PI) * (step.i ? -.13 : .13) : 0;
    P.pelvis.D.copy(Qy).multiply(E(pitch * .35, sway, roll * .4));
    P.belly.D.copy(Qy).multiply(E(pitch * .7 + jerk.x * .55, jerk.tw * .5 - sway * .5, roll * .75 + jerk.z * .55));
    P.chest.D.copy(Qy).multiply(E(pitch + jerk.x + breathe, jerk.tw - sway, roll + jerk.z));
    P.head.D.copy(Qy).multiply(E(pitch * .45 + jerk.hx + breathe, jerk.tw * 1.3, roll * .3 + jerk.hz));

    // hips as high as both legs allow
    const py = .862 - cr;
    P.pelvis.jw.set(com.x, py, com.z);
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const leg = P['ul' + 'LR'[i]], hip = leg.j.clone().sub(P.pelvis.j).applyQuaternion(P.pelvis.D).add(P.pelvis.jw);
      const hd = Math.hypot(hip.x - feet[i].x, hip.z - feet[i].z), R = .781;
      drop = Math.max(drop, hip.y - (.075 + feet[i].y + Math.sqrt(Math.max(.04, R * R - hd * hd))));
    }
    P.pelvis.jw.y -= drop;
    fk();
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i];
      ik(P['ul' + t], P['ll' + t], v(feet[i].x, feet[i].y + .012, feet[i].z - .0), fwd, v(0, 0, 1));
    }
    arms(dt, fwd, lat, stumbling, speed);
    apply();
  }

  function arms(dt, fwd, lat, stumbling, speed) {
    const flail = stumbling ? clamp((1 - balance) * .7 + speed * .75, 0, 1) : 0;
    const w = G.wounds[G.wounds.length - 1];
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, t = 'LR'[i], ua = P['ua' + t], la = P['la' + t];
      const sh = ua.jw, out = lat.clone().multiplyScalar(s);
      const tg = sh.clone().addScaledVector(out, .075).add(v(0, -.515, 0)).addScaledVector(fwd, .06);
      if (flail > 0) {   // windmilling for balance
        const ph = G.t * (6.5 + i) + i * 2.4;
        const f = sh.clone().addScaledVector(out, .38).add(v(0, -.02 + Math.sin(ph) * .26, 0)).addScaledVector(fwd, .08 + Math.cos(ph) * .24);
        tg.lerp(f, flail);
      }
      // the hand on the far side from the wound goes to it
      if (w && stumbling && !/a[LR]$/.test(w.part) && (w.local.x >= 0 ? 1 : 0) === i && flail < .8) {
        const wp = woundWorld(w);
        tg.lerp(wp.addScaledVector(fwd, .05), .9 * (1 - flail));
      }
      if (!armInit[i]) { armT[i].copy(tg); armInit[i] = true; }
      armT[i].lerp(tg, 1 - Math.exp(-11 * dt));
      ik(ua, la, armT[i], out.clone().multiplyScalar(.5).addScaledVector(fwd, -1).add(v(0, -.3, 0)), v(0, 0, -1));
    }
  }

  // ---- ragdoll
  let world = null;
  // [x min, x max, y min, y max, z min, z max] relative to the parent, rest = T-pose. Elbows and knees are hinges.
  const LIMIT = {
    belly: [-.25, .65, -.35, .35, -.28, .28], chest: [-.25, .5, -.35, .35, -.28, .28], head: [-.65, .75, -.95, .95, -.45, .45],
    laL: [-.5, .5, -2.45, .04, -.15, .15], laR: [-.5, .5, -.04, 2.45, -.15, .15],
    llL: [-.03, 2.4, -.12, .12, -.08, .08], llR: [-.03, 2.4, -.12, .12, -.08, .08],
    ulL: [-1.9, .5, -.45, .45, -.3, .75], ulR: [-1.9, .5, -.45, .45, -.75, .3]
  };
  function buildRag(prev, pdt) {
    world = new CANNON.World();
    world.gravity.set(0, -9.82, 0);
    world.solver.iterations = 16;
    world.broadphase = new CANNON.NaiveBroadphase();
    world.defaultContactMaterial.friction = .55;
    world.defaultContactMaterial.restitution = 0;
    const plane = (pos, ax, ang) => {
      const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), collisionFilterGroup: 1, collisionFilterMask: 2 });
      b.position.set(...pos); b.quaternion.setFromAxisAngle(new CANNON.Vec3(...ax), ang); world.addBody(b);
    };
    plane([0, 0, 0], [1, 0, 0], -Math.PI / 2);
    plane([0, 0, -ROOM], [1, 0, 0], 0); plane([0, 0, ROOM], [1, 0, 0], Math.PI);
    plane([-ROOM, 0, 0], [0, 1, 0], Math.PI / 2); plane([ROOM, 0, 0], [0, 1, 0], -Math.PI / 2);
    for (const p of ORDER) {
      const c = p.c.clone().sub(p.j).applyQuaternion(p.D).add(p.jw);
      const b = p.b = new CANNON.Body({ mass: p.m, collisionFilterGroup: 2, collisionFilterMask: 1, linearDamping: .03, angularDamping: .12 });
      b.addShape(new CANNON.Box(new CANNON.Vec3(p.half.x, p.half.y, p.half.z)));
      b.position.set(c.x, c.y, c.z); b.quaternion.set(p.D.x, p.D.y, p.D.z, p.D.w);
      b.allowSleep = false;
      const o = prev && prev[p.n];
      if (o) {
        const lv = c.clone().sub(o.c).divideScalar(pdt).clampLength(0, 6);
        b.velocity.set(lv.x, lv.y, lv.z);
      } else b.velocity.set(vel.x, 0, vel.z);
      world.addBody(b);
      if (p.par) {
        const q = P[p.par], a = p.j.clone().sub(q.c), k = p.j.clone().sub(p.c);
        const con = new CANNON.PointToPointConstraint(q.b, new CANNON.Vec3(a.x, a.y, a.z), b, new CANNON.Vec3(k.x, k.y, k.z));
        con.collideConnected = false; world.addConstraint(con);
      }
    }
  }
  function dropRag() { world = null; for (const p of ORDER) p.b = null; }

  function fall() {
    const prev = {}, pdt = 1 / 60;
    for (const p of ORDER) {
      const c = p.c.clone().sub(p.j).applyQuaternion(p.D).add(p.jw);
      const h = clamp(c.y / 1.3, 0, 1.3);
      prev[p.n] = { c: c.addScaledVector(vel, -pdt * (.35 + h)) };
    }
    buildRag(prev, pdt);
    G.mode = 'rag'; downT = 0; deadT = 0; wait = rnd(2.8, 4.5);
  }

  const qa = new Q4(), qb = new Q4(), qe = new Q4(), eu = new THREE.Euler();
  const Qof = b => new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
  // pull a joint towards a relative rotation, sharing the correction between child and parent by mass
  function muscle(p, goal, gain, k) {
    const c = p.b, par = P[p.par].b;
    qa.set(par.quaternion.x, par.quaternion.y, par.quaternion.z, par.quaternion.w);
    qb.copy(qa).multiply(goal);
    qe.set(c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w).invert().premultiply(qb);
    if (qe.w < 0) { qe.x = -qe.x; qe.y = -qe.y; qe.z = -qe.z; qe.w = -qe.w; }
    const sn = Math.hypot(qe.x, qe.y, qe.z);
    if (sn < 1e-6) return;
    const sp = Math.min(2 * Math.atan2(sn, qe.w) * gain, 14) / sn;
    const w = c.angularVelocity, wp = par.angularVelocity;
    const x = (qe.x * sp - (w.x - wp.x)) * k, y = (qe.y * sp - (w.y - wp.y)) * k, z = (qe.z * sp - (w.z - wp.z)) * k;
    const sc = P[p.par].m / (p.m + P[p.par].m), spn = 1 - sc;
    w.x += x * sc; w.y += y * sc; w.z += z * sc;
    wp.x -= x * spn; wp.y -= y * spn; wp.z -= z * spn;
  }
  const E = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
  function reachArm(t, target, k) {
    const ua = P['ua' + t], la = P['la' + t], ch = P.chest.b, cq = Qof(ch);
    const sh = ua.j.clone().sub(P.chest.c).applyQuaternion(cq).add(v(ch.position.x, ch.position.y, ch.position.z));
    const tmpU = { j: ua.j, e: ua.e, jw: sh, D: new Q4() }, tmpL = { j: la.j, e: la.e, jw: new V3(), D: new Q4() };
    const pole = v(t === 'L' ? .5 : -.5, -.2, -1).applyQuaternion(cq);
    ik(tmpU, tmpL, target, pole, v(0, 0, -1));
    muscle(ua, cq.clone().invert().multiply(tmpU.D), 9, k);
    muscle(la, tmpU.D.clone().invert().multiply(tmpL.D), 9, k);
  }

  function euphoria(dt) {
    const alive = G.health > 0;
    const pe = P.pelvis.b, ch = P.chest.b, hd = P.head.b;
    const air = Math.max(pe.position.y, ch.position.y) > .5 && ch.velocity.length() > .7;
    let tone = alive ? clamp(G.health / 70, .25, 1) : Math.max(0, .28 - deadT * .14);
    const k = Math.min(.5, dt * 14) * tone;
    const kk = p => k * (1 - p.weak);
    if (alive && air) {
      // falling: throw the arms out to catch himself, tuck the chin, soften the knees
      const d = v(ch.velocity.x, 0, ch.velocity.z);
      if (d.lengthSq() < .01) d.set(0, 0, 1).applyQuaternion(Qof(ch)).setY(0);
      d.normalize();
      for (const t of 'LR') {
        const lat = v(t === 'L' ? 1 : -1, 0, 0).applyQuaternion(Qof(ch));
        const tg = v(ch.position.x, 0, ch.position.z).addScaledVector(d, .42).addScaledVector(lat, .2);
        tg.y = Math.max(.05, ch.position.y - .38);
        reachArm(t, tg, kk(P['ua' + t]));
        muscle(P['ul' + t], E(-.55, 0, 0), 6, kk(P['ul' + t]) * .6);
        muscle(P['ll' + t], E(.95, 0, 0), 6, kk(P['ll' + t]) * .6);
      }
      const back = v(0, 0, 1).applyQuaternion(Qof(ch)).dot(d) < 0;
      muscle(P.head, E(back ? .65 : -.5, 0, 0), 9, kk(P.head));
      muscle(P.belly, E(back ? .5 : 0, 0, 0), 6, kk(P.belly) * .6);
    } else if (alive) {
      // on the ground: curl up, clutch the wound, kick and writhe
      const pain = clamp((100 - G.health) / 70, .2, 1), s = G.t;
      muscle(P.belly, E(.32 + Math.sin(s * 2.1) * .2 * pain, Math.sin(s * 1.3) * .2 * pain, 0), 5, kk(P.belly) * .7);
      muscle(P.chest, E(.25, Math.sin(s * 1.6) * .18 * pain, 0), 5, kk(P.chest) * .7);
      muscle(P.head, E(.25 + Math.sin(s * 2.7) * .25, Math.sin(s * 1.9) * .5 * pain, 0), 5, kk(P.head) * .6);
      for (const [t, ph] of [['L', 0], ['R', 2.6]]) {
        const kick = .5 + .5 * Math.sin(s * 3.1 + ph);
        muscle(P['ul' + t], E(-.45 - kick * .75 * pain, 0, 0), 5, kk(P['ul' + t]) * .55);
        muscle(P['ll' + t], E(.5 + kick * 1.15 * pain, 0, 0), 5, kk(P['ll' + t]) * .55);
      }
      const w = G.wounds[G.wounds.length - 1];
      if (w) {
        let t = w.local.x >= 0 ? 'L' : 'R';
        if (w.part === 'uaL' || w.part === 'laL') t = 'R';
        if (w.part === 'uaR' || w.part === 'laR') t = 'L';
        reachArm(t, woundWorld(w), kk(P['ua' + t]) * .8);
        const o = t === 'L' ? 'R' : 'L';
        muscle(P['la' + o], E(0, o === 'L' ? -1.2 : 1.2, 0), 4, kk(P['la' + o]) * .4);
      }
    } else if (tone > 0 && Math.random() < dt * 5) {
      // death twitches
      const p = ORDER[1 + (Math.random() * (ORDER.length - 1) | 0)];
      p.b.angularVelocity.x += rnd(-4, 4) * tone * 3; p.b.angularVelocity.z += rnd(-4, 4) * tone * 3;
    }
    // anatomical limits + soft-tissue friction
    const fr = Math.min(.5, dt * (alive ? 2 : 5));
    for (const p of ORDER) {
      p.weak *= Math.exp(-dt * 3);
      if (!p.par) continue;
      const c = p.b, par = P[p.par].b, w = c.angularVelocity, wp = par.angularVelocity;
      const sc = P[p.par].m / (p.m + P[p.par].m), sp = 1 - sc;
      const x = (w.x - wp.x) * fr, y = (w.y - wp.y) * fr, z = (w.z - wp.z) * fr;
      w.x -= x * sc; w.y -= y * sc; w.z -= z * sc; wp.x += x * sp; wp.y += y * sp; wp.z += z * sp;
      const L = LIMIT[p.n];
      if (!L) continue;
      qa.set(par.quaternion.x, par.quaternion.y, par.quaternion.z, par.quaternion.w).invert();
      qb.set(c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w).premultiply(qa);
      eu.setFromQuaternion(qb, 'XYZ');
      const at = [eu.x, eu.y, eu.z], goal = [0, 0, 0];
      let worst = 0;
      for (let i = 0; i < 3; i++) { goal[i] = clamp(at[i], L[i * 2], L[i * 2 + 1]); worst = Math.max(worst, Math.abs(goal[i] - at[i])); }
      if (worst > .08 && worst < 2.2) muscle(p, E(goal[0], goal[1], goal[2]), 12 + 10 * Math.min(1, worst), Math.min(.6, dt * 26));
    }
    // no helicoptering limbs
    for (const p of ORDER) {
      const w = p.b.angularVelocity, s = w.length();
      if (s > 16) w.scale(16 / s, w);
    }
    if (!alive) deadT += dt;
    else {
      downT = pe.velocity.length() < .8 ? downT + dt : Math.max(0, downT - dt);
      if (downT > wait && G.health > 38) startGetup();
    }
  }

  function ragdoll(dt) {
    euphoria(dt);
    if (G.mode !== 'rag') return;
    world.step(1 / 120, dt, 6);
    for (const p of ORDER) {
      const b = p.b;
      p.D.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      p.jw.copy(p.j).sub(p.c).applyQuaternion(p.D).add(tv.set(b.position.x, b.position.y, b.position.z));
    }
    fk();
    apply();
  }

  // ---- getting back up: ragdoll pose -> deep crouch -> standing
  function startGetup() {
    const from = {}; for (const p of ORDER) from[p.n] = p.D.clone();
    const b = P.pelvis.b, f = v(0, 0, 1).applyQuaternion(Qof(b));
    if (Math.hypot(f.x, f.z) < .35) f.set(0, 1, 0).applyQuaternion(Qof(P.chest.b)).multiplyScalar(f.y < 0 ? 1 : -1);
    heading = Math.atan2(f.x, f.z);
    get = { t: 0, from, p0: P.pelvis.jw.clone() };
    com.set(clamp(b.position.x, -ROOM + .5, ROOM - .5), 0, clamp(b.position.z, -ROOM + .5, ROOM - .5));
    dropRag();
    G.mode = 'getup';
  }
  function getup(dt) {
    get.t += dt;
    const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    const a = sm(get.t / 1.3), up = sm((get.t - 1.3) / 1.4);
    const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
    feet[0].copy(com).addScaledVector(lat, .12); feet[1].copy(com).addScaledVector(lat, -.12);
    feet[0].y = feet[1].y = 0;
    const Qy = new Q4().setFromAxisAngle(UP, heading);
    const lean = 1.15 * (1 - up);
    const tgt = { pelvis: .35, belly: .8, chest: 1, head: .35 };
    for (const n in tgt) {
      qe.copy(Qy).multiply(new Q4().setFromAxisAngle(v(1, 0, 0), tgt[n] * lean));
      P[n].D.copy(get.from[n]).slerp(qe, a);
    }
    tv.copy(com).addScaledVector(fwd, -.12 * (1 - up)); tv.y = .42 + .44 * up;
    P.pelvis.jw.lerpVectors(get.p0, tv, a);
    fk();
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i], ul = P['ul' + t], ll = P['ll' + t];
      ik(ul, ll, v(feet[i].x, .012, feet[i].z), fwd, v(0, 0, 1));
      qa.copy(ul.D); qb.copy(ll.D);
      ul.D.copy(get.from['ul' + t]).slerp(qa, a); ll.D.copy(get.from['ll' + t]).slerp(qb, a);
      ll.jw.copy(ll.j).sub(ul.j).applyQuaternion(ul.D).add(ul.jw);
    }
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i], s = i ? -1 : 1, ua = P['ua' + t], la = P['la' + t];
      const tg = ua.jw.clone().addScaledVector(lat, s * .1).addScaledVector(fwd, .25 * (1 - up) + .05).add(v(0, -.5, 0));
      tg.y = Math.max(.06, tg.y);
      ik(ua, la, tg, lat.clone().multiplyScalar(s * .5).addScaledVector(fwd, -1), v(0, 0, -1));
      qa.copy(ua.D); qb.copy(la.D);
      ua.D.copy(get.from['ua' + t]).slerp(qa, a); la.D.copy(get.from['la' + t]).slerp(qb, a);
      armT[i].copy(tg);
    }
    apply();
    if (get.t > 2.75) {
      G.mode = 'stumble'; balance = clamp(G.health / 100, .35, .7); vel.set(0, 0, 0);
      step = null; crouch = 0; stumbleT = 0; calmT = 0; get = null;
    }
  }

  // ---- wounds
  const woundMat = blood.wetMat({ color: 0x4a0205, roughness: .25, emissive: 0x120000 });
  const smearMat = blood.wetMat({ color: 0x8d0a10, roughness: .2 });
  function woundWorld(w) { return w.mesh.getWorldPosition(new V3()); }
  function partAt(pt) {
    let best = null, bd = 1e9;
    for (const p of ORDER) {
      const c = p.c.clone().sub(p.j).applyQuaternion(p.D).add(p.jw);
      const l = pt.clone().sub(c).applyQuaternion(p.D.clone().invert());
      const dx = Math.max(0, Math.abs(l.x) - p.half.x), dy = Math.max(0, Math.abs(l.y) - p.half.y), dz = Math.max(0, Math.abs(l.z) - p.half.z);
      const d = dx * dx + dy * dy + dz * dz + l.lengthSq() * 1e-3;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  const DMG = { head: 55, chest: 27, belly: 22, pelvis: 20 };
  function hit(point, normal, dir) {
    const p = partAt(point);
    const wasUp = G.mode === 'idle' || G.mode === 'stumble';
    G.health = Math.max(0, G.health - (DMG[p.n] || 12));
    p.weak = .9; if (p.par) P[p.par].weak = Math.max(P[p.par].weak, .4);

    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), woundMat);
    const smear = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), smearMat);
    smear.scale.set(1.9, 1.9 * rnd(1, 1.5), .5); smear.position.z = -.25; mesh.add(smear);
    mesh.position.copy(point);
    mesh.quaternion.setFromUnitVectors(v(0, 0, 1), normal);
    mesh.scale.set(.0125, .0125, .006);
    scene.add(mesh); mesh.updateMatrixWorld();
    p.bone.attach(mesh);
    const local = point.clone().sub(p.c.clone().sub(p.j).applyQuaternion(p.D).add(p.jw)).applyQuaternion(p.D.clone().invert());
    G.wounds.push({ part: p.n, mesh, t: 0, local, drip: 0 });
    if (G.wounds.length > 40) { const o = G.wounds.shift(); o.mesh.parent.remove(o.mesh); }
    blood.burst(point, normal, 38);
    blood.burst(point, dir, p.n === 'head' ? 90 : 40);

    const push = dir.clone().setY(0).normalize();
    if (wasUp) {
      if (G.mode === 'idle') { G.mode = 'stumble'; balance = Math.min(balance, .95); stumbleT = 0; calmT = 0; }
      const f = { head: .7, chest: .62, belly: .55, pelvis: .55 }[p.n] || .36;
      vel.addScaledVector(push, f);
      balance -= { head: .48, chest: .14, belly: .11, pelvis: .14 }[p.n] || .05;
      if (/l[LR]$/.test(p.n)) { balance -= .14; crouch += .09; }
      const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
      jerk.vx += push.dot(fwd) * 5.5; jerk.vz -= push.dot(lat) * 5;
      jerk.vtw += (local.x > 0 ? -1 : 1) * Math.sign(push.dot(fwd) || 1) * 4;
      if (p.n === 'head') { jerk.hvx += push.dot(fwd) * 16; jerk.hvz -= push.dot(lat) * 14; }
      if (G.health <= 0) fall();
    } else {
      if (G.mode === 'getup') { get = null; buildRag(null, 1 / 60); G.mode = 'rag'; }
      downT = 0;
      const imp = dir.clone().multiplyScalar(p.m * 2.4), b = p.b;
      b.applyImpulse(new CANNON.Vec3(imp.x, imp.y, imp.z), new CANNON.Vec3(point.x - b.position.x, point.y - b.position.y, point.z - b.position.z));
    }
    return p.n;
  }

  function bleed(dt) {
    let loss = 0;
    for (const w of G.wounds) {
      w.t += dt;
      const big = w.part === 'head' || w.part === 'chest' || w.part === 'belly';
      const flow = Math.exp(-w.t / (big ? 14 : 8));
      if (flow < .04) continue;
      loss += (big ? .7 : .3) * flow;
      const wp = woundWorld(w), n = v(0, 0, 1).applyQuaternion(w.mesh.getWorldQuaternion(qa));
      const beat = Math.pow(Math.max(0, Math.sin(w.t * 7.5)), 6) * (G.health > 0 ? 1 : .12);
      w.drip += dt * (10 + 210 * beat) * flow;
      while (w.drip >= 1) {
        w.drip--;
        blood.emit(wp, n.clone().multiplyScalar(rnd(.15, .5) + beat * rnd(1, 2.5) * flow).add(v(rnd(-.15, .15), rnd(-.2, .15), rnd(-.15, .15))), rnd(.0026, .0068));
      }
      if (wp.y < .32 && G.mode === 'rag') {   // pooling under him
        w.pool = Math.min(.42, (w.pool || .03) + dt * .035 * flow);
        if (Math.random() < dt * 14) { const a = Math.random() * 6.28, r = Math.random() * w.pool; blood.paint(wp.x + Math.cos(a) * r, wp.z + Math.sin(a) * r, w.pool * rnd(.3, .6), 1, 0, 1, .5); }
      }
    }
    if (G.health > 0 && loss > 0) G.health = Math.max(0, G.health - Math.min(loss, 2.2) * dt);
  }

  G.update = dt => {
    G.t += dt;
    if (G.mode === 'idle' || G.mode === 'stumble') { upright(dt); if (G.health <= 0 && G.mode !== 'rag') fall(); }
    else if (G.mode === 'getup') { getup(dt); if (G.health <= 0 && G.mode === 'getup') { get = null; buildRag(null, 1 / 60); G.mode = 'rag'; } }
    else ragdoll(dt);
    bleed(dt);
  };
  G.hit = hit; G.reset = reset;
  G.label = () => G.mode === 'rag' ? (G.health <= 0 ? 'dead' : 'down') : { idle: G.wounds.length ? 'hurt' : 'click him', stumble: 'stumbling', getup: 'getting up' }[G.mode];
  reset();
  return G;
}
