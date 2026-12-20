// The stake launcher's stakes: a 90 cm steel spike that flies fast, goes through a man and, if there's a wall behind him
// within reach, nails him to it. A stake that hits nothing alive sticks in whatever it hits and stays there.
function makeStakes(o) {
  const { scene, PH, sfx, blood } = o;
  const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
  const LEN = .9;
  const steel = new THREE.MeshStandardMaterial({ color: 0x3d4044, roughness: .35, metalness: .9 });
  const geo = (() => {   // along +z, tip at the origin, tail at -LEN
    const shaft = new THREE.CylinderGeometry(.011, .011, LEN - .07, 10); shaft.rotateX(Math.PI / 2); shaft.translate(0, 0, -(LEN - .07) / 2 - .07);
    const tip = new THREE.ConeGeometry(.011, .07, 10); tip.rotateX(Math.PI / 2); tip.translate(0, 0, -.035);
    const butt = new THREE.CylinderGeometry(.017, .017, .02, 12); butt.rotateX(Math.PI / 2); butt.translate(0, 0, -LEN + .01);
    return [shaft, tip, butt];
  })();
  function makeMesh() { const g = new THREE.Group(); for (const x of geo) { const m = new THREE.Mesh(x, steel); m.castShadow = true; g.add(m); } scene.add(g); return g; }
  const FLY = [], STUCK = [], PINS = [];
  const rc = new THREE.Raycaster();
  const isStatic = b => b.mass === 0 && b.type !== CANNON.Body.KINEMATIC && !b.ghost && b.collisionFilterGroup !== 0;
  // first solid thing between a and b: { point, body } (static world or a prop)
  function solidHit(a, b) {
    let best = null; const A = new CANNON.Vec3(a.x, a.y, a.z), B = new CANNON.Vec3(b.x, b.y, b.z);
    PH.world.raycastAll(A, B, { skipBackfaces: true }, r => {
      if (!(isStatic(r.body) || r.body.prop)) return;
      if (!best || r.distance < best.d) best = { d: r.distance, point: new V3(r.hitPointWorld.x, r.hitPointWorld.y, r.hitPointWorld.z), body: r.body };
    });
    return best;
  }
  function fire(origin, dir, speed = 58) {
    const s = { p: origin.clone(), v: dir.clone().normalize().multiplyScalar(speed), m: makeMesh(), life: 1.2, through: new Set() };
    orient(s.m, s.p, s.v); FLY.push(s);
    return s;
  }
  function orient(m, tip, dir) { m.position.copy(tip); m.quaternion.setFromUnitVectors(new V3(0, 0, 1), dir.clone().normalize()); }
  // stuck in a body that moves: keep the stake's pose relative to it
  function attach(s, body, tip, dir) {
    const bq = new Q4(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w), bp = new V3(body.position.x, body.position.y, body.position.z), inv = bq.clone().invert();
    s.body = body; s.lp = tip.clone().sub(bp).applyQuaternion(inv); s.lq = inv.multiply(new Q4().setFromUnitVectors(new V3(0, 0, 1), dir.clone().normalize()));
    STUCK.push(s);
  }
  function update(dt) {
    for (const s of FLY.slice()) {
      s.life -= dt;
      const dir = s.v.clone().normalize(), step = s.v.length() * dt, next = s.p.clone().addScaledVector(s.v, dt);
      s.v.y -= 9.8 * .35 * dt;
      // a man in the way?
      rc.set(s.p, dir); rc.far = step;
      const skins = o.guys().map(g => g.skin).filter(k => !s.through.has(k));
      const hits = rc.intersectObjects(skins, false);
      const wall = solidHit(s.p, next);
      const h = hits[0];
      if (h && (!wall || h.distance < s.p.distanceTo(wall.point))) {
        const g = h.object.userData.guy; s.through.add(h.object);
        // where it comes out the other side
        rc.far = 1; rc.set(h.point.clone().addScaledVector(dir, .01), dir);
        const ex = rc.intersectObject(h.object, false).find(k => k.distance > .02);
        const exit = ex ? ex.point : h.point.clone().addScaledVector(dir, .22);
        const pn = g.hit(h.point, dir.clone().negate(), dir, { kind: 'shot', vert: h.face.a, exit, exitVert: ex ? ex.face.a : undefined, power: 3 }), part = pn && g.P[pn];
        g.hit(h.point.clone().lerp(exit, .5), dir.clone().negate(), dir, { kind: 'shot', vert: h.face.a, power: 2 });   // a stake does far more than a bullet
        sfx.splat(1.2); sfx.bone();
        blood.burst && blood.burst(exit, dir, 26, .7);
        // something to nail him to?
        const mid = h.point.clone().lerp(exit, .5), half = h.point.distanceTo(exit) / 2;
        const back = part && part.b ? solidHit(exit, exit.clone().addScaledVector(dir, 2.4)) : null;
        if (back && part && part.b) {
          const W = back.point, body = part.b;
          g.fling && g.fling(dir.clone().multiplyScalar(9));
          body.velocity.set(dir.x * 16, dir.y * 16, dir.z * 16);
          // the pin: the point the stake passes through him is held where the stake will be, just off the wall
          const anchor = new CANNON.Body({ mass: 0, collisionFilterGroup: 0, collisionFilterMask: 0 }); anchor.ghost = true;
          PH.world.addBody(anchor);
          const bq = new Q4(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w).invert();
          const lp = mid.clone().sub(new V3(body.position.x, body.position.y, body.position.z)).applyQuaternion(bq);
          const at = W.clone().addScaledVector(dir, -(half + .03));
          const c = new CANNON.PointToPointConstraint(body, new CANNON.Vec3(lp.x, lp.y, lp.z), anchor, new CANNON.Vec3(at.x, at.y, at.z), 2600);
          PH.world.addConstraint(c);
          PINS.push({ c, anchor, g, body });
          if (back.body.prop) attach(s, back.body, W.clone().addScaledVector(dir, .07), dir);
          else orient(s.m, W.clone().addScaledVector(dir, .07), dir);
          FLY.splice(FLY.indexOf(s), 1);
          if (!back.body.prop) STUCK.push(s);
          sfx.clink(1); sfx.thud(.9);
          blood.wallHit && blood.wallHit(W.clone().addScaledVector(dir, -.05), dir);
          continue;
        }
        // nothing behind: it stays in him
        if (part && part.b) {
          part.b.velocity.x += dir.x * 7; part.b.velocity.y += dir.y * 7; part.b.velocity.z += dir.z * 7;
          attach(s, part.b, exit.clone().addScaledVector(dir, .25), dir);
          FLY.splice(FLY.indexOf(s), 1);
          continue;
        }
      }
      if (wall) {   // into the world
        const W = wall.point;
        if (wall.body.prop) { const b = wall.body; b.velocity.x += dir.x * 3; b.velocity.y += dir.y * 3; b.velocity.z += dir.z * 3; attach(s, b, W.clone().addScaledVector(dir, .1), dir); }
        else { orient(s.m, W.clone().addScaledVector(dir, .1), dir); STUCK.push(s); }
        FLY.splice(FLY.indexOf(s), 1);
        sfx.clink(1); sfx.thud(.7);
        continue;
      }
      s.p.copy(next); orient(s.m, s.p, s.v);
      if (s.life <= 0 || s.p.y < -5) { scene.remove(s.m); FLY.splice(FLY.indexOf(s), 1); }
    }
    for (const s of STUCK) if (s.body) {
      const b = s.body, bq = new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      s.m.position.copy(s.lp).applyQuaternion(bq).add(new V3(b.position.x, b.position.y, b.position.z));
      s.m.quaternion.copy(bq).multiply(s.lq);
    }
  }
  function clear() {
    for (const s of FLY.concat(STUCK)) scene.remove(s.m);
    FLY.length = STUCK.length = 0;
    for (const p of PINS) { PH.world.removeConstraint(p.c); PH.world.removeBody(p.anchor); }
    PINS.length = 0;
  }
  // a man taken off the world (undo, clear): his pins go with him
  function release(g) {
    for (const p of PINS.slice()) if (p.g === g) { PH.world.removeConstraint(p.c); PH.world.removeBody(p.anchor); PINS.splice(PINS.indexOf(p), 1); }
    for (const s of STUCK.slice()) if (s.body && g.P && Object.values(g.P).some(x => x.b === s.body)) { scene.remove(s.m); STUCK.splice(STUCK.indexOf(s), 1); }
  }
  return { fire, update, clear, release, FLY, STUCK, PINS };
}
