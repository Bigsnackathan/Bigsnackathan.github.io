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
  let get = null, downT = 0, wait = 3, deadT = 0, limpT = 0, stillT = 0, behav = 'writhe', behavT = 0, grab = null;
  const gripT = [.45, .45];

  function reset() {
    G.mode = 'idle'; G.health = 100; G.cons = 1; G.t = 0;
    for (const w of G.wounds) w.mesh.parent && w.mesh.parent.remove(w.mesh);
    G.wounds.length = 0;
    dropRag();
    for (const b of bones) { b.o.position.copy(b.p); b.o.quaternion.copy(b.q); }
    for (const p of ORDER) { p.D.identity(); p.jw.copy(p.j); p.weak = 0; }
    com.set(0, 0, 0); vel.set(0, 0, 0); heading = 0; step = null; balance = 1; crouch = 0;
    feet[0].set(.0903, 0, -.022); feet[1].set(-.0903, 0, -.022);
    armInit[0] = armInit[1] = false;
    for (const k in jerk) jerk[k] = 0;
    get = null; G.grip[0] = G.grip[1] = .45;
    blood.clear(); skinBlood.clear();
    G.update(0);
  }

  const legHurt = i => Math.min(1, G.wounds.reduce((s, w) => s + (w.part.endsWith('LR'[i]) && /^(ul|ll|foot)/.test(w.part) ? .38 : 0), 0));
  const E = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
  const EY = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));

  /* ---------- upright ---------- */
  function upright(dt) {
    const stumbling = G.mode === 'stumble';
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
    vel.addScaledVector(com.clone().sub(cop), 9.82 / H * dt * (stumbling ? .55 : 1));
    vel.multiplyScalar(Math.exp(-(stumbling ? 1.35 : 4) * dt));
    if (stumbling) {
      const wob = (1.15 - balance) * 1.5;
      vel.x += Math.sin(G.t * 2.3 + 1) * wob * dt; vel.z += Math.cos(G.t * 1.7) * wob * dt;
    }
    com.addScaledVector(vel, dt);
    const lim = ROOM - .35;
    for (const ax of ['x', 'z']) if (Math.abs(com[ax]) > lim) { com[ax] = Math.sign(com[ax]) * lim; vel[ax] *= -.35; balance -= .15; }

    if (step) {
      step.t += dt / step.dur;
      const s = Math.min(1, step.t), e = s * s * (3 - 2 * s);
      feet[step.i].lerpVectors(step.from, step.to, e);
      feet[step.i].y = Math.sin(s * Math.PI) * step.lift;
      if (s >= 1) { feet[step.i].y = 0; step = null; if (stumbling) sfx.step(); }
    } else if (dt > 0) {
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
    if (stumbling) {
      balance -= dt * (.012 + Math.max(0, 70 - G.health) * .0022 + (1 - G.cons) * .08);
      calmT = speed < .22 ? calmT + dt : 0;
      if (calmT > 1.6 && balance > .25 && G.health > 45) G.mode = 'idle';
      if (balance <= 0 || cp.distanceTo(mid) > 1.02) return fall();
    } else {
      balance = Math.min(1, balance + dt * .12);
      // weak and bleeding: his legs go out from under him now and then
      if (G.health < 55 && Math.random() < dt * (55 - G.health) * .006) { G.mode = 'stumble'; calmT = 0; vel.x += rnd(-.3, .3); vel.z += rnd(-.3, .3); }
    }

    for (const [p, vv, k, c] of [['x', 'vx', 70, 7], ['z', 'vz', 70, 7], ['hx', 'hvx', 110, 6], ['hz', 'hvz', 110, 6], ['tw', 'vtw', 55, 6]]) {
      jerk[vv] += (-k * jerk[p] - c * jerk[vv]) * dt; jerk[p] += jerk[vv] * dt;
    }
    crouch = Math.max(0, crouch - dt * (stumbling ? .05 : .2));
    const hurtCrouch = Math.max(legHurt(0), legHurt(1)) * .05 + Math.max(0, 60 - G.health) * .0012;
    const cr = Math.min(.22, crouch + hurtCrouch + (stumbling ? (1 - balance) * .11 : 0));

    const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
    const breathe = Math.sin(G.t * (1.7 + (100 - G.health) * .02)) * .012;
    const acc = com.clone().sub(cop);
    const pitch = clamp(acc.dot(fwd) * 2.4 + vel.dot(fwd) * .16, -.75, .85) + (stumbling ? (1 - balance) * .3 : 0) + (100 - G.health) * .0025;
    const roll = clamp(-acc.dot(lat) * 2.2 - vel.dot(lat) * .13, -.55, .55);
    const Qy = new Q4().setFromAxisAngle(UP, heading);
    const sway = step ? Math.sin(Math.min(1, step.t) * Math.PI) * (step.i ? -.13 : .13) : 0;
    P.pelvis.D.copy(Qy).multiply(EY(pitch * .35, sway, roll * .4));
    P.belly.D.copy(Qy).multiply(EY(pitch * .7 + jerk.x * .55, jerk.tw * .5 - sway * .5, roll * .75 + jerk.z * .55));
    P.chest.D.copy(Qy).multiply(EY(pitch + jerk.x + breathe, jerk.tw - sway, roll + jerk.z));
    P.head.D.copy(Qy).multiply(EY(pitch * .45 + jerk.hx + breathe + (1 - G.cons) * .4, jerk.tw * 1.3 + Math.sin(G.t * .6) * .15, roll * .3 + jerk.hz));

    P.pelvis.jw.set(com.x, .862 - cr, com.z);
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
      P['foot' + t].D.copy(Qy).multiply(E(lift * .35, 0, 0));
    }
    arms(dt, fwd, lat, stumbling, speed);
    fk();
    apply();
  }

  function arms(dt, fwd, lat, stumbling, speed) {
    const flail = stumbling ? clamp((1 - balance) * .7 + speed * .75, 0, 1) : 0;
    const w = G.wounds[G.wounds.length - 1];
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, t = 'LR'[i], ua = P['ua' + t], la = P['la' + t];
      const sh = ua.jw, out = lat.clone().multiplyScalar(s);
      const tg = sh.clone().addScaledVector(out, .07).add(v(0, -.385, 0)).addScaledVector(fwd, .05);
      gripT[i] = .45;
      if (flail > 0) {
        const ph = G.t * (6.5 + i) + i * 2.4;
        const f = sh.clone().addScaledVector(out, .3).add(v(0, -.04 + Math.sin(ph) * .2, 0)).addScaledVector(fwd, .06 + Math.cos(ph) * .19);
        tg.lerp(f, flail);
        gripT[i] = .45 - .3 * flail;
      }
      if (w && w.t < 25 && !w.part.endsWith(t) && (w.local.x >= 0 ? 0 : 1) === i && flail < .8) {
        const wp = woundWorld(w).addScaledVector(fwd, .03);
        tg.lerp(wp.addScaledVector(wp.clone().sub(sh).normalize(), -.06), .9 * (1 - flail));
        gripT[i] = .85;
      }
      if (!armInit[i]) { armT[i].copy(tg); armInit[i] = true; }
      armT[i].lerp(tg, 1 - Math.exp(-11 * dt));
      ik(ua, la, armT[i], out.clone().multiplyScalar(.5).addScaledVector(fwd, -1).add(v(0, -.3, 0)), v(0, 0, -1));
      P['hand' + t].D.copy(la.D);
      G.grip[i] += (gripT[i] - G.grip[i]) * Math.min(1, dt * 8);
    }
  }

  /* ---------- ragdoll ---------- */
  let world = null, kin = null;
  // ball joints: limb axis a, cone centre c (both in the rest frame), max swing, max twist
  const BALL = {
    belly: { a: v(0, 1, 0), c: v(0, 1, 0), sw: .5, tw: .4 },
    chest: { a: v(0, 1, 0), c: v(0, 1, 0), sw: .42, tw: .35 },
    head: { a: v(0, 1, 0), c: nrm(0, .96, .25), sw: .8, tw: 1.05 },
  };
  for (const [t, s] of [['L', 1], ['R', -1]]) {
    BALL['ua' + t] = { a: v(s, 0, 0), c: nrm(s * .5, -.7, .4), sw: 1.6, tw: 1.1 };
    BALL['ul' + t] = { a: v(0, -1, 0), c: nrm(s * .15, -.8, .5), sw: 1.4, tw: .5 };
  }
  // hinges, wrists and ankles: [x min, x max, y min, y max, z min, z max] relative to the parent (rest = T-pose)
  const HINGE = {
    laL: [-.6, .6, -2.45, .04, -.15, .15], laR: [-.6, .6, -.04, 2.45, -.15, .15],
    llL: [-.03, 2.4, -.12, .12, -.08, .08], llR: [-.03, 2.4, -.12, .12, -.08, .08],
    handL: [-.3, .3, -.45, .45, -1.1, .8], handR: [-.3, .3, -.45, .45, -.8, 1.1],
    footL: [-.45, .75, -.3, .3, -.3, .3], footR: [-.45, .75, -.3, .3, -.3, .3],
  };

  function shapesOf(p) {   // [shape, offset from body centre, radius] in the rest frame
    const out = [];
    if (p.box) out.push([new CANNON.Box(new CANNON.Vec3(p.box[1].x, p.box[1].y, p.box[1].z)), p.box[0].clone().sub(p.c), p.box[1].length()]);
    if (p.sph) for (const [c, r] of p.sph) out.push([new CANNON.Sphere(r), c.clone().sub(p.c), r]);
    if (p.cap) for (const t of p.cap[1]) out.push([new CANNON.Sphere(p.cap[0]), p.j.clone().lerp(p.e, t).sub(p.c), p.cap[0]]);
    return out;
  }
  function buildRag(prev, pdt) {
    world = new CANNON.World();
    world.gravity.set(0, -9.82, 0);
    world.solver.iterations = 20;
    world.broadphase = new CANNON.NaiveBroadphase();
    world.defaultContactMaterial.friction = .6;
    world.defaultContactMaterial.restitution = 0;
    world.defaultContactMaterial.contactEquationStiffness = 5e6;
    world.defaultContactMaterial.contactEquationRelaxation = 4;
    const GROUND = 1 << 20, ALL = (1 << ORDER.length) - 1;
    const plane = (pos, ax, ang) => {
      const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), collisionFilterGroup: GROUND, collisionFilterMask: ALL });
      b.position.set(...pos); b.quaternion.setFromAxisAngle(new CANNON.Vec3(...ax), ang); world.addBody(b);
    };
    plane([0, 0, 0], [1, 0, 0], -Math.PI / 2);
    plane([0, 0, -ROOM], [1, 0, 0], 0); plane([0, 0, ROOM], [1, 0, 0], Math.PI);
    plane([-ROOM, 0, 0], [0, 1, 0], Math.PI / 2); plane([ROOM, 0, 0], [0, 1, 0], -Math.PI / 2);
    ORDER.forEach((p, i) => {
      const c = partCenter(p);
      const b = p.b = new CANNON.Body({ mass: p.m, collisionFilterGroup: 1 << i, collisionFilterMask: GROUND | ALL, linearDamping: .04, angularDamping: .2 });
      p.shapes = shapesOf(p);
      for (const [s, o] of p.shapes) b.addShape(s, new CANNON.Vec3(o.x, o.y, o.z));
      b.position.set(c.x, c.y, c.z); b.quaternion.set(p.D.x, p.D.y, p.D.z, p.D.w);
      b.allowSleep = false; b.part = p;
      const o = prev && prev[p.n];
      if (o) {
        const lv = c.clone().sub(o.c).divideScalar(pdt).clampLength(0, 6);
        b.velocity.set(lv.x, lv.y, lv.z);
      } else b.velocity.set(vel.x, 0, vel.z);
      b.addEventListener('collide', onCollide);
      world.addBody(b);
      if (p.par) {
        const q = P[p.par], a = p.j.clone().sub(q.c), k = p.j.clone().sub(p.c);
        const con = new CANNON.PointToPointConstraint(q.b, new CANNON.Vec3(a.x, a.y, a.z), b, new CANNON.Vec3(k.x, k.y, k.z), 1e4);
        con.collideConnected = false; world.addConstraint(con);
      }
    });
    // parts already overlapping (a hand clutching the chest, the neck in the shoulders) never collide with each other
    const W = ORDER.map(p => p.shapes.map(([, o, r]) => [o.clone().applyQuaternion(p.D).add(partCenter(p)), r]));
    for (let i = 0; i < ORDER.length; i++) for (let j = i + 1; j < ORDER.length; j++) {
      let hit = false;
      for (const [a, ra] of W[i]) for (const [b, rb] of W[j]) if (a.distanceTo(b) < (ra + rb) * .82) hit = true;
      if (hit) { ORDER[i].b.collisionFilterMask &= ~(1 << j); ORDER[j].b.collisionFilterMask &= ~(1 << i); }
    }
    world.addEventListener('preStep', () => muscles(world.dt));
    behav = 'writhe'; behavT = 0;
  }
  function dropRag() { world = null; kin = null; grab = null; for (const p of ORDER) p.b = null; }

  function onCollide(e) {
    if (e.body.mass !== 0 || e.body.type === CANNON.Body.KINEMATIC) return;
    const vi = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (vi < 1.6) return;
    const p = e.target.part;
    sfx.thud(vi, p.n === 'head');
    if (vi > 2.4) limpT = Math.max(limpT, Math.min(.6, (vi - 2) * .25));
    if (p.n === 'head' && vi > 3) {
      G.cons -= (vi - 3) * .25;
      hurt((vi - 3) * 5);
      if (vi > 4.2) blood.burst(v(e.target.position.x, .01, e.target.position.z), v(0, 1, 0), 10, .5);
    }
  }

  function fall() {
    if (G.mode === 'rag') return;
    const prev = {}, pdt = 1 / 60;
    for (const p of ORDER) {
      const c = partCenter(p);
      prev[p.n] = { c: c.addScaledVector(vel, -pdt * (.35 + clamp(c.y / 1.3, 0, 1.3))) };
    }
    buildRag(prev, pdt);
    G.mode = 'rag'; downT = 0; stillT = 0; wait = rnd(2.8, 4.5);
    if (G.health > 0) sfx.grunt();
  }

  const qa = new Q4(), qb = new Q4(), qe = new Q4(), eu = new THREE.Euler();
  const Qof = b => new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
  const Vof = b => v(b.position.x, b.position.y, b.position.z);
  // pull a joint towards a relative rotation; the correction is shared between child and parent by mass
  function muscle(p, goal, gain, k) {
    if (k <= 0) return;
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
  const relQ = p => Qof(P[p.par].b).invert().multiply(Qof(p.b));
  function limits(dt) {
    const k = Math.min(.7, dt * 70);
    for (const p of ORDER) {
      if (!p.par) continue;
      const B = BALL[p.n], rel = relQ(p);
      if (B) {
        const d = B.a.clone().applyQuaternion(rel), ang = d.angleTo(B.c);
        const t = B.a.x * rel.x + B.a.y * rel.y + B.a.z * rel.z;
        let twa = 2 * Math.atan2(t, rel.w); if (twa > Math.PI) twa -= 2 * Math.PI; if (twa < -Math.PI) twa += 2 * Math.PI;
        const over = Math.max(ang - B.sw, Math.abs(twa) - B.tw);
        if (over <= .03) continue;
        let dc = d;
        if (ang > B.sw) {
          const ax = B.c.clone().cross(d); if (ax.lengthSq() < 1e-9) ax.set(1, 0, 0);
          dc = B.c.clone().applyAxisAngle(ax.normalize(), B.sw);
        }
        const goal = new Q4().setFromUnitVectors(B.a, dc).multiply(new Q4().setFromAxisAngle(B.a, clamp(twa, -B.tw, B.tw)));
        muscle(p, goal, 14 + 10 * Math.min(1, over), k);
        continue;
      }
      const L = HINGE[p.n];
      if (!L) continue;
      eu.setFromQuaternion(rel, 'XYZ');
      const at = [eu.x, eu.y, eu.z], g = [0, 0, 0];
      let worst = 0;
      for (let i = 0; i < 3; i++) { g[i] = clamp(at[i], L[i * 2], L[i * 2 + 1]); worst = Math.max(worst, Math.abs(g[i] - at[i])); }
      if (worst > .03 && worst < 2.6) muscle(p, E(g[0], g[1], g[2]), 14 + 10 * Math.min(1, worst), k);
    }
  }
  function reachArm(t, target, k) {
    const ua = P['ua' + t], la = P['la' + t], ch = P.chest.b, cq = Qof(ch);
    const sh = ua.j.clone().sub(P.chest.c).applyQuaternion(cq).add(Vof(ch));
    const U = { j: ua.j, e: ua.e, jw: sh, D: new Q4() }, L = { j: la.j, e: la.e, jw: new V3(), D: new Q4() };
    const pole = v(t === 'L' ? .5 : -.5, -.2, -1).applyQuaternion(cq);
    ik(U, L, target, pole, v(0, 0, -1));
    muscle(ua, cq.clone().invert().multiply(U.D), 10, k);
    muscle(la, U.D.clone().invert().multiply(L.D), 10, k);
    muscle(P['hand' + t], E(0, 0, 0), 6, k * .6);
  }

  // the euphoria layer: what his muscles try to do, run before every physics step
  function muscles(dt) {
    const alive = G.health > 0, pe = P.pelvis.b, ch = P.chest.b;
    for (const p of ORDER) p.weak *= Math.exp(-dt * 3);
    // joint friction: soft tissue resisting the swing (much more once he's dead and stiffening)
    const fr = Math.min(.5, dt * (alive ? 3 : 4 + Math.min(6, deadT)));
    for (const p of ORDER) {
      if (!p.par) continue;
      const w = p.b.angularVelocity, wp = P[p.par].b.angularVelocity, sc = P[p.par].m / (p.m + P[p.par].m), sp = 1 - sc;
      const x = (w.x - wp.x) * fr, y = (w.y - wp.y) * fr, z = (w.z - wp.z) * fr;
      w.x -= x * sc; w.y -= y * sc; w.z -= z * sc; wp.x += x * sp; wp.y += y * sp; wp.z += z * sp;
    }
    limits(dt);
    for (const p of ORDER) { const w = p.b.angularVelocity, s = w.length(); if (s > 16) w.scale(16 / s, w); }

    let tone = alive ? clamp(G.health / 70, .3, 1) * clamp((G.cons - .15) / .5, 0, 1) : Math.max(0, .5 - deadT * .22);
    if (limpT > 0) tone *= .25;
    if (tone <= .01) return;
    const k = Math.min(.45, dt * 30) * tone, kk = p => k * (1 - p.weak);
    const s = G.t;
    const air = Math.min(pe.position.y, ch.position.y) > .38 && ch.velocity.length() > .8;

    if (!alive) {   // death throes: a few big spasms, then trembling that fades out
      const thr = deadT < 1.4 ? .5 + .5 * Math.sin(deadT * 9) : 0;
      for (const n of ['ulL', 'ulR', 'llL', 'llR', 'laL', 'laR', 'head', 'belly']) {
        const p = P[n], g = n[1] === 'l' ? E(n[0] === 'l' ? .7 * thr : -.6 * thr, 0, 0) : n === 'head' ? E(-.5 * thr, 0, 0) : n === 'belly' ? E(-.3 * thr, 0, 0) : E(0, (n.endsWith('L') ? -1 : 1) * 1.2 * thr, 0);
        muscle(p, g, 8, kk(p) * .7);
      }
      if (Math.random() < dt * 12) { const p = ORDER[(Math.random() * ORDER.length) | 0]; p.b.angularVelocity.x += rnd(-3, 3) * tone; p.b.angularVelocity.z += rnd(-3, 3) * tone; }
      G.grip[0] = G.grip[1] = .6 + .3 * tone;
      return;
    }
    if (grab) {   // being dragged: grab at the hand holding him, kick
      const at = Vof(kin);
      for (const t of 'LR') reachArm(t, at, kk(P['ua' + t]) * .7);
      for (const [t, ph] of [['L', 0], ['R', 2]]) {
        const kick = Math.sin(s * 7 + ph);
        muscle(P['ul' + t], E(-.5 - kick * .5, 0, 0), 7, kk(P['ul' + t]) * .6);
        muscle(P['ll' + t], E(.6 + kick * .7, 0, 0), 7, kk(P['ll' + t]) * .6);
      }
      muscle(P.head, E(.3, Math.sin(s * 3) * .4, 0), 8, kk(P.head));
      G.grip[0] = G.grip[1] = 1;
      return;
    }
    if (air) {   // falling: throw the hands out, tuck the chin, soften the knees
      const d = v(ch.velocity.x, 0, ch.velocity.z);
      if (d.lengthSq() < .01) d.copy(v(0, 0, 1).applyQuaternion(Qof(ch))).setY(0);
      d.normalize();
      const back = v(0, 0, 1).applyQuaternion(Qof(ch)).dot(d) < -.2;
      for (const t of 'LR') {
        const lat = v(t === 'L' ? 1 : -1, 0, 0).applyQuaternion(Qof(ch));
        const tg = Vof(ch).setY(0).addScaledVector(d, back ? -.1 : .45).addScaledVector(lat, back ? .42 : .22);
        tg.y = Math.max(.05, ch.position.y - (back ? .2 : .45));
        reachArm(t, tg, kk(P['ua' + t]));
        muscle(P['hand' + t], E(0, 0, (t === 'L' ? 1 : -1) * .5), 6, kk(P['hand' + t]));
        muscle(P['ul' + t], E(-.45, 0, 0), 9, kk(P['ul' + t]) * .8);
        muscle(P['ll' + t], E(.75, 0, 0), 9, kk(P['ll' + t]) * .8);
      }
      muscle(P.head, E(back ? .7 : -.45, 0, 0), 10, kk(P.head));
      muscle(P.belly, E(back ? .45 : .1, 0, 0), 8, kk(P.belly));
      muscle(P.chest, E(back ? .3 : 0, 0, 0), 8, kk(P.chest));
      G.grip[0] = G.grip[1] = .15;
      return;
    }
    // on the ground
    const pain = clamp((100 - G.health) / 70, .25, 1);
    const w = G.wounds[G.wounds.length - 1];
    const up = v(0, 1, 0).applyQuaternion(Qof(ch)), face = v(0, 0, 1).applyQuaternion(Qof(ch));
    if (behav === 'push' && face.y < -.4) {   // face down: hands under the shoulders, push the chest up
      for (const t of 'LR') {
        const sh = P['ua' + t].j.clone().sub(P.chest.c).applyQuaternion(Qof(ch)).add(Vof(ch));
        reachArm(t, sh.setY(.02).addScaledVector(up, .12), kk(P['ua' + t]) * 1.2);
        muscle(P['la' + t], E(0, 0, 0), 9, kk(P['la' + t]) * (.4 + .6 * clamp(behavT - .5, 0, 1)));
        muscle(P['ul' + t], E(-.9, 0, 0), 7, kk(P['ul' + t]) * .7);
        muscle(P['ll' + t], E(1.5, 0, 0), 7, kk(P['ll' + t]) * .7);
      }
      muscle(P.head, E(-.6, 0, 0), 8, kk(P.head));
      muscle(P.belly, E(-.2, 0, 0), 7, kk(P.belly));
      G.grip[0] = G.grip[1] = .1;
      return;
    }
    if (behav === 'roll') {   // roll onto his front to get up
      const dir = face.y < 0 ? 0 : 1;
      muscle(P.belly, E(.2, .5 * dir, .2), 7, kk(P.belly));
      muscle(P.chest, E(.1, .55 * dir, 0), 7, kk(P.chest));
      const lead = up.x > 0 ? 'R' : 'L', other = lead === 'L' ? 'R' : 'L';
      reachArm(lead, Vof(ch).addScaledVector(v(up.x > 0 ? -1 : 1, 0, 0), .45).setY(.05), kk(P['ua' + lead]));
      muscle(P['ul' + other], E(-1.1, 0, (lead === 'L' ? -1 : 1) * .5), 8, kk(P['ul' + other]) * .8);
      muscle(P['ll' + other], E(1.4, 0, 0), 8, kk(P['ll' + other]) * .8);
    }
    // writhing: curl up, clutch the wound, knees pulling up in turn, head rolling
    muscle(P.belly, E(.4 + Math.sin(s * 2.1) * .25 * pain, Math.sin(s * 1.3) * .3 * pain, Math.sin(s * .9) * .15 * pain), 7, kk(P.belly) * .8);
    muscle(P.chest, E(.3 + Math.sin(s * 1.7) * .15, Math.sin(s * 1.6) * .25 * pain, 0), 7, kk(P.chest) * .8);
    muscle(P.head, E(.35 + Math.sin(s * 2.7) * .3, Math.sin(s * 1.9) * .7 * pain, Math.sin(s * 1.1) * .2), 7, kk(P.head) * .8);
    for (const [t, ph] of [['L', 0], ['R', 2.6]]) {
      if (behav === 'roll' && t !== (up.x > 0 ? 'R' : 'L')) continue;
      const kick = .5 + .5 * Math.sin(s * 2.6 + ph + Math.sin(s * .7) * 2);
      muscle(P['ul' + t], E(-.5 - kick * 1.0 * pain, 0, (t === 'L' ? -1 : 1) * .12 * kick), 7, kk(P['ul' + t]) * .7);
      muscle(P['ll' + t], E(.5 + kick * 1.5 * pain, 0, 0), 7, kk(P['ll' + t]) * .7);
      muscle(P['foot' + t], E(.3 * kick, 0, 0), 5, kk(P['foot' + t]) * .5);
    }
    let clutch = null;
    if (w && w.t < 30) {
      clutch = w.local.x >= 0 ? 'L' : 'R';
      if (/^(ua|la|hand)/.test(w.part)) clutch = w.part.endsWith('L') ? 'R' : 'L';
      if (behav !== 'roll' || clutch !== (up.x > 0 ? 'R' : 'L')) {
        reachArm(clutch, woundWorld(w), kk(P['ua' + clutch]));
        G.grip[clutch === 'L' ? 0 : 1] = 1;
      } else clutch = null;
    }
    for (const t of 'LR') if (t !== clutch && !(behav === 'roll' && t === (up.x > 0 ? 'R' : 'L'))) {
      // the free arm: pawing at the floor
      const ph = s * 1.8 + (t === 'L' ? 0 : 1.7);
      const lat = v(t === 'L' ? 1 : -1, 0, 0).applyQuaternion(Qof(ch));
      reachArm(t, Vof(ch).addScaledVector(lat, .35 + .1 * Math.sin(ph)).addScaledVector(up, .15 + .2 * Math.cos(ph)).setY(.06), kk(P['ua' + t]) * .55);
      G.grip[t === 'L' ? 0 : 1] = .5 + .4 * Math.sin(ph * 2);
    }
  }

  function ragdoll(dt) {
    const alive = G.health > 0;
    limpT = Math.max(0, limpT - dt);
    if (alive) G.cons = Math.min(1, G.cons + dt * .06);
    else deadT += dt;
    // freeze a body that has completely settled (saves the phone's CPU)
    let e = 0; for (const p of ORDER) e += p.b.velocity.lengthSquared() + p.b.angularVelocity.lengthSquared() * .01;
    stillT = !alive && !grab && e < .004 && deadT > 4 ? stillT + dt : 0;
    if (dt > 0 && stillT < 1) world.step(1 / 120, dt, 8);
    for (const p of ORDER) {
      const b = p.b;
      if (!isFinite(b.position.x)) { reset(); return; }
      p.D.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      p.jw.copy(p.j).sub(p.c).applyQuaternion(p.D).add(tv.set(b.position.x, b.position.y, b.position.z));
    }
    apply();
    if (!alive) return;
    // what to try next while down
    behavT += dt;
    const ch = P.chest.b, face = v(0, 0, 1).applyQuaternion(Qof(ch));
    const moving = P.pelvis.b.velocity.length() > .8;
    downT = moving || grab ? Math.max(0, downT - dt) : downT + dt;
    const canRise = G.health > 38 && G.cons > .6;
    if (behav === 'writhe' && canRise && downT > wait * .55) { behav = face.y > -.4 ? 'roll' : 'push'; behavT = 0; }
    else if (behav === 'roll' && (face.y < -.4 || behavT > 2.2)) { behav = 'push'; behavT = 0; }
    else if (behav === 'push' && behavT > 1.3 && canRise && !grab) startGetup();
    else if (behav !== 'writhe' && !canRise) { behav = 'writhe'; behavT = 0; }
  }

  /* ---------- getting back up: ragdoll pose -> crouch -> standing ---------- */
  function startGetup() {
    const from = {}; for (const p of ORDER) from[p.n] = p.D.clone();
    const b = P.pelvis.b, ch = P.chest.b;
    const f = v(0, 0, 1).applyQuaternion(Qof(ch)); f.y = 0;
    if (f.lengthSq() < .05) f.copy(v(0, 1, 0).applyQuaternion(Qof(ch))).setY(0).negate();
    heading = Math.atan2(f.x, f.z);
    get = { t: 0, from, p0: P.pelvis.jw.clone() };
    com.set(clamp(b.position.x, -ROOM + .5, ROOM - .5), 0, clamp(b.position.z, -ROOM + .5, ROOM - .5));
    dropRag();
    G.mode = 'getup';
  }
  function getup(dt) {
    get.t += dt;
    const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    const a = sm(get.t / 1.1), up = sm((get.t - 1.1) / 1.5);
    const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
    feet[0].copy(com).addScaledVector(lat, .12); feet[1].copy(com).addScaledVector(lat, -.12);
    feet[0].y = feet[1].y = 0;
    const Qy = new Q4().setFromAxisAngle(UP, heading);
    const lean = 1.15 * (1 - up);
    const tgt = { pelvis: .35, belly: .8, chest: 1, head: .2 };
    for (const n in tgt) {
      qe.copy(Qy).multiply(new Q4().setFromAxisAngle(v(1, 0, 0), tgt[n] * lean));
      P[n].D.copy(get.from[n]).slerp(qe, a);
    }
    tv.copy(com).addScaledVector(fwd, -.12 * (1 - up)); tv.y = .42 + .44 * up;
    P.pelvis.jw.lerpVectors(get.p0, tv, a);
    fk();
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i], ul = P['ul' + t], ll = P['ll' + t];
      ik(ul, ll, v(feet[i].x, .082, feet[i].z), fwd, v(0, 0, 1));
      qa.copy(ul.D); qb.copy(ll.D);
      ul.D.copy(get.from['ul' + t]).slerp(qa, a); ll.D.copy(get.from['ll' + t]).slerp(qb, a);
      P['foot' + t].D.copy(get.from['foot' + t]).slerp(Qy, a);
      fk();
    }
    for (let i = 0; i < 2; i++) {
      const t = 'LR'[i], s = i ? -1 : 1, ua = P['ua' + t], la = P['la' + t];
      const tg = ua.jw.clone().addScaledVector(lat, s * .1).addScaledVector(fwd, .25 * (1 - up) + .05).add(v(0, -.38, 0));
      tg.y = Math.max(.08, tg.y);
      ik(ua, la, tg, lat.clone().multiplyScalar(s * .5).addScaledVector(fwd, -1), v(0, 0, -1));
      qa.copy(ua.D); qb.copy(la.D);
      ua.D.copy(get.from['ua' + t]).slerp(qa, a); la.D.copy(get.from['la' + t]).slerp(qb, a);
      P['hand' + t].D.copy(get.from['hand' + t]).slerp(la.D, a);
      armT[i].copy(tg);
      G.grip[i] += (.3 - G.grip[i]) * Math.min(1, dt * 5);
    }
    fk();
    apply();
    if (get.t > 2.6) {
      G.mode = 'stumble'; balance = clamp(G.health / 100, .35, .7); vel.set(0, 0, 0);
      step = null; crouch = 0; calmT = 0; get = null;
    }
  }
  function toRagNow() {
    if (G.mode === 'rag') return;
    if (G.mode === 'getup') get = null;
    fall();
  }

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
    const push = dir.clone().setY(0).normalize(), power = kind === 'punch' ? 1.9 : 1;
    if (wasUp && G.health > 0) {
      if (G.mode === 'idle') { G.mode = 'stumble'; balance = Math.min(balance, .95); calmT = 0; }
      const f = ({ head: .7, chest: .62, belly: .55, pelvis: .55 }[p.n] || .36) * power;
      vel.addScaledVector(push, f);
      balance -= ({ head: .48, chest: .14, belly: .11, pelvis: .14 }[p.n] || .05) * power;
      if (/^(ul|ll|foot)/.test(p.n)) { balance -= .14; crouch += .09; }
      const fwd = v(Math.sin(heading), 0, Math.cos(heading)), lat = v(fwd.z, 0, -fwd.x);
      jerk.vx += push.dot(fwd) * 5.5 * power; jerk.vz -= push.dot(lat) * 5 * power;
      const local = point.clone().sub(partCenter(p));
      jerk.vtw += (local.dot(lat) > 0 ? -1 : 1) * Math.sign(push.dot(fwd) || 1) * 4 * power;
      if (p.n === 'head') { jerk.hvx += push.dot(fwd) * 16 * power; jerk.hvz -= push.dot(lat) * 14 * power; }
      if (G.cons < .25) toRagNow();   // knocked out on his feet
    } else {
      if (G.mode === 'getup') toRagNow();
      downT = 0; behav = 'writhe'; behavT = 0;
      const b = p.b;
      if (b) {
        const imp = dir.clone().multiplyScalar(p.m * (kind === 'punch' ? 5 : 2.6));
        b.applyImpulse(new CANNON.Vec3(imp.x, imp.y, imp.z), new CANNON.Vec3(point.x - b.position.x, point.y - b.position.y, point.z - b.position.z));
      }
      limpT = Math.max(limpT, .25);
    }
    return p.n;
  }

  /* ---------- dragging him around ---------- */
  function grabAt(point) {
    toRagNow();
    const p = partAt(point), b = p.b;
    kin = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: 0, collisionFilterMask: 0 });
    kin.position.set(point.x, point.y, point.z);
    world.addBody(kin);
    const local = new CANNON.Vec3(); b.pointToLocalFrame(new CANNON.Vec3(point.x, point.y, point.z), local);
    const con = new CANNON.PointToPointConstraint(b, local, kin, new CANNON.Vec3(0, 0, 0), 900);
    world.addConstraint(con);
    grab = { con, p, target: point.clone() };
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
    if (G.mode === 'idle' || G.mode === 'stumble') { upright(dt); if (G.health <= 0) toRagNow(); }
    else if (G.mode === 'getup') { getup(dt); if (G.health <= 0 || G.cons < .3) toRagNow(); }
    else { steerGrab(dt); ragdoll(dt); }
    bleed(dt);
  };
  G.hit = hit; G.reset = reset; G.grab = grabAt; G.moveGrab = moveGrab; G.release = release;
  G.grabbing = () => !!grab;
  G.label = () => G.mode === 'rag' ? (G.health <= 0 ? 'dead' : grab ? 'grabbed' : G.cons < .3 ? 'knocked out' : behav === 'writhe' ? 'down' : 'trying to get up') :
    ({ idle: G.wounds.length ? 'hurt' : 'waiting', stumble: 'stumbling', getup: 'getting up' })[G.mode];
  reset();
  return G;
}
