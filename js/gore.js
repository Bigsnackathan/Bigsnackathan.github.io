/* Gore that lives in the world rather than on the skin: meat chunks, spilling intestines and bone ends. */
function makeGore(scene, PH, blood, sfx) {
  const V3 = THREE.Vector3, rnd = (a, b) => a + Math.random() * (b - a);
  const wet = (c, r) => new THREE.MeshStandardMaterial({ color: c, roughness: r + .15, metalness: 0 });

  /* ---------- meat chunks ---------- */
  const MAXG = 220;
  const gg = new THREE.IcosahedronGeometry(1, 1);
  { const p = gg.attributes.position; for (let i = 0; i < p.count; i++) { const k = rnd(.7, 1.25); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * .8, p.getZ(i) * k); } gg.computeVertexNormals(); }
  const GI = new THREE.InstancedMesh(gg, wet(0x7a0c12, .35), MAXG);
  GI.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXG * 3), 3);
  GI.frustumCulled = false; GI.count = 0; GI.castShadow = true; scene.add(GI);
  const GIBS = []; let gi = 0;
  const COLS = [new THREE.Color(0x5e070c), new THREE.Color(0x4a0509), new THREE.Color(0x7a1a1e), new THREE.Color(0x8c6a52), new THREE.Color(0x3c0408)];
  function gibs(p, dir, n, scale = 1) {
    for (let i = 0; i < n; i++) {
      const v = new V3(rnd(-1, 1), rnd(-.2, 1.2), rnd(-1, 1)).multiplyScalar(rnd(.4, 1.6)).addScaledVector(dir, rnd(1, 3.5));
      const g = { p: p.clone(), v, q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6))), w: new V3(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)), s: rnd(.006, .019) * scale, c: COLS[(Math.random() * COLS.length) | 0], rest: false, landed: false };
      if (GIBS.length < MAXG) GIBS.push(g); else { GIBS[gi] = g; gi = (gi + 1) % MAXG; }
    }
  }
  const M = new THREE.Matrix4(), S = new V3(), dq = new THREE.Quaternion();
  function updateGibs(dt) {
    let n = 0;
    for (const g of GIBS) {
      if (!g.rest) {
        g.v.y -= 9.82 * dt; g.p.addScaledVector(g.v, dt);
        dq.setFromEuler(new THREE.Euler(g.w.x * dt, g.w.y * dt, g.w.z * dt)); g.q.premultiply(dq);
        const gy = PH.groundY(g.p.x, g.p.z, g.p.y) + g.s * .6;
        if (g.p.y < gy) {
          g.p.y = gy;
          if (!g.landed) { g.landed = true; blood.pool(g.p.x, g.p.z, g.s * rnd(2, 4)); if (g.v.length() > 2 && Math.random() < .3) sfx.drip(3); }
          g.v.y *= -.18; g.v.x *= .55; g.v.z *= .55; g.w.multiplyScalar(.5);
          if (g.v.lengthSq() < .01) g.rest = true;
        }
        const L = PH.ROOM - .02; for (const ax of ['x', 'z']) if (Math.abs(g.p[ax]) > L) { g.p[ax] = Math.sign(g.p[ax]) * L; g.v[ax] *= -.3; }
      }
      GI.setMatrixAt(n, M.compose(g.p, g.q, S.set(g.s, g.s, g.s)));
      GI.setColorAt(n, g.c); n++;
    }
    GI.count = n; GI.instanceMatrix.needsUpdate = true; if (GI.instanceColor) GI.instanceColor.needsUpdate = true;
  }

  // anything that moves through the gore (a hand, a foot, a bullet's wake) knocks it about: v is the mover's velocity
  function poke(p, v, r) {
    let n = 0;
    for (const g of GIBS.concat(CAS)) {
      const d = g.p.distanceTo(p); if (d > r + g.s) continue;
      g.rest = false; g.landed = g.landed && v.length() < 2;
      g.v.copy(v).multiplyScalar(rnd(.8, 1.3)).add(new V3(rnd(-.3, .3), rnd(.2, .8), rnd(-.3, .3)).multiplyScalar(Math.min(2, v.length())));
      g.w.set(rnd(-15, 15), rnd(-15, 15), rnd(-15, 15)); n++;
    }
    return n;
  }
  // a bullet hits the nearest chunk along its path (before maxD): it is blown away with a little spray
  function shoot(o, dir, maxD) {
    let best = null, bd = maxD;
    const t = new V3();
    for (const g of GIBS) {
      t.copy(g.p).sub(o); const along = t.dot(dir); if (along < 0 || along > bd) continue;
      if (t.addScaledVector(dir, -along).length() < Math.max(.02, g.s * 1.8)) { bd = along; best = g; }
    }
    if (!best) return null;
    poke(best.p, dir.clone().multiplyScalar(7), best.s * 2.5);
    blood.burst(best.p, dir, 6, .25); sfx.flesh(.5);
    return bd;
  }

  /* ---------- spent brass: every shot throws a 9 mm casing out of the port; they stay where they land ---------- */
  const MAXC = 160, CAS = []; let ci = 0;
  const casG = new THREE.CylinderGeometry(.0049, .0049, .0192, 10); casG.rotateX(Math.PI / 2);
  const CI = new THREE.InstancedMesh(casG, new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: .85, roughness: .3 }), MAXC);
  CI.frustumCulled = false; CI.count = 0; CI.castShadow = true; scene.add(CI);
  function casing(p, v) {
    const c = { p: p.clone(), v: v.clone(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6))), w: new V3(rnd(-30, 30), rnd(-30, 30), rnd(-30, 30)), s: .006, rest: false, landed: false, brass: true };
    if (CAS.length < MAXC) CAS.push(c); else { CAS[ci] = c; ci = (ci + 1) % MAXC; }
  }
  function updateCas(dt) {
    let n = 0;
    for (const c of CAS) {
      if (!c.rest) {
        c.v.y -= 9.82 * dt; c.p.addScaledVector(c.v, dt);
        dq.setFromEuler(new THREE.Euler(c.w.x * dt, c.w.y * dt, c.w.z * dt)); c.q.premultiply(dq);
        const gy = PH.groundY(c.p.x, c.p.z, c.p.y) + .005;
        if (c.p.y < gy) {
          c.p.y = gy;
          if (Math.abs(c.v.y) > .7) sfx.tink && sfx.tink(Math.abs(c.v.y));
          c.v.y *= -.35; c.v.x *= .6; c.v.z *= .6; c.w.multiplyScalar(.6);
          if (c.v.lengthSq() < .004) { c.rest = true; c.q.setFromEuler(new THREE.Euler(0, rnd(0, 6), Math.PI / 2)); }   // lying on its side
        }
        const L = PH.ROOM - .02; for (const ax of ['x', 'z']) if (Math.abs(c.p[ax]) > L) { c.p[ax] = Math.sign(c.p[ax]) * L; c.v[ax] *= -.4; }
      }
      CI.setMatrixAt(n++, M.compose(c.p, c.q, S.set(1, 1, 1)));
    }
    CI.count = n; CI.instanceMatrix.needsUpdate = true;
  }

  /* ---------- intestines: a physical rope that spills out of a torso cut ---------- */
  const ROPES = [];
  const gutMat = wet(0x8c3a3c, .12);
  function guts(body, at, dir, owner) {
    if (ROPES.length >= (blood.lite ? 2 : 3)) killRope(ROPES.shift());
    const N = blood.lite ? 8 : 11, nodes = [], cons = [], seg = .05;
    const local = new CANNON.Vec3(); body.pointToLocalFrame(new CANNON.Vec3(at.x, at.y, at.z), local);
    let prev = null;
    for (let i = 0; i < N; i++) {
      const p = at.clone().addScaledVector(dir, i * seg * .6).add(new V3(rnd(-.01, .01), -i * .006, rnd(-.01, .01)));
      const b = new CANNON.Body({ mass: .07, material: PH.M.flesh, linearDamping: .25, angularDamping: .6 });
      b.addShape(new CANNON.Sphere(.019)); b.position.set(p.x, p.y, p.z);
      b.collisionFilterGroup = 4; b.collisionFilterMask = 1 | 2;   // guts don't collide with each other
      b.allowSleep = true; b.sleepSpeedLimit = .08; b.sleepTimeLimit = .6;
      b.velocity.set(dir.x * rnd(.3, 1.2), rnd(-.2, .4), dir.z * rnd(.3, 1.2));
      b.gut = true; PH.world.addBody(b); nodes.push(b);
      const c = prev ? new CANNON.DistanceConstraint(prev, b, seg, 400) : new CANNON.PointToPointConstraint(body, local, b, new CANNON.Vec3(0, 0, 0), 300);
      PH.world.addConstraint(c); cons.push(c); prev = b;
    }
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), gutMat); mesh.castShadow = true; mesh.frustumCulled = false; scene.add(mesh);
    const r = { nodes, cons, mesh, owner, t: 0, drip: 0 };
    ROPES.push(r); sfx.flesh();
    return r;
  }
  function killRope(r) { for (const c of r.cons) PH.world.removeConstraint(c); for (const b of r.nodes) PH.world.removeBody(b); scene.remove(r.mesh); r.mesh.geometry.dispose(); }
  function updateRopes(dt) {
    for (const r of ROPES) {
      r.t += dt;
      for (const b of r.nodes) if (b.position.y < .02) b.position.y = .02;
      r.frame = (r.frame || 0) + 1;
      if (r.frame % 2 === 0 || r.t < .1) {   // rebuilding the tube every other frame is plenty
        const pts = r.nodes.map(b => new V3(b.position.x, b.position.y, b.position.z));
        r.mesh.geometry.dispose();
        r.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, .017, 6, false);
      }
      r.drip += dt * Math.max(0, 6 - r.t * .2);
      while (r.drip > 1) { r.drip--; const b = r.nodes[(Math.random() * r.nodes.length) | 0]; blood.emit(new V3(b.position.x, b.position.y - .02, b.position.z), new V3(rnd(-.1, .1), -.2, rnd(-.1, .1)), rnd(.0025, .005)); }
    }
  }

  /* ---------- bone ends sticking out of a stump ---------- */
  const boneMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc6, roughness: .55 });
  const marrowMat = new THREE.MeshStandardMaterial({ color: 0x8a1c1c, roughness: .4 });
  const STUBS = [];
  function boneStub(bone, at, axis, r) {
    const g = new THREE.Group();
    const len = rnd(.012, .03), rad = Math.max(.006, r * .26);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(rad * .9, rad, len, 9), boneMat);
    shaft.position.y = len / 2; g.add(shaft);
    const mar = new THREE.Mesh(new THREE.CircleGeometry(rad * .5, 9), marrowMat); mar.rotation.x = -Math.PI / 2; mar.position.y = len + .0005; g.add(mar);
    g.position.copy(at); g.quaternion.setFromUnitVectors(new V3(0, 1, 0), axis.clone().normalize());
    g.rotateY(rnd(0, 6));
    scene.add(g); g.updateMatrixWorld(); bone.attach(g); STUBS.push(g);
    return g;
  }

  function update(dt) { if (dt <= 0) return; updateGibs(dt); updateCas(dt); updateRopes(dt); }
  function clear(owner) {
    for (let i = ROPES.length - 1; i >= 0; i--) if (!owner || ROPES[i].owner === owner) { killRope(ROPES[i]); ROPES.splice(i, 1); }
    for (let i = STUBS.length - 1; i >= 0; i--) if (!owner || STUBS[i].userData.owner === owner) { STUBS[i].parent && STUBS[i].parent.remove(STUBS[i]); STUBS.splice(i, 1); }
    if (!owner) { GIBS.length = 0; gi = 0; GI.count = 0; CAS.length = 0; ci = 0; CI.count = 0; }
  }
  // compile every gore shader up front, so the first cut doesn't stall while they compile (worst on a headset)
  function warm(renderer, camera) {
    const tmp = new THREE.Group();
    tmp.add(new THREE.Mesh(new THREE.CylinderGeometry(.01, .01, .01, 6), boneMat), new THREE.Mesh(new THREE.CircleGeometry(.01, 6), marrowMat),
      new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(), new V3(0, .1, 0), new V3(0, .2, 0)]), 4, .01, 4), gutMat));
    tmp.traverse(m => { if (m.isMesh) m.castShadow = true; });
    scene.add(tmp); renderer.compile(scene, camera); scene.remove(tmp);
  }
  return { gibs, guts, boneStub, update, clear, warm, poke, shoot, casing, GIBS, ROPES, CAS };
}
