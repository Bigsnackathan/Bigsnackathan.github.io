/* One shared physics world for every character, the room and the props.
   Fixed timestep with configurable substeps, surface materials with their own friction, per-character collision
   filtering, and a few numbers for the debug overlay. */
const CFG = {
  strength: 1,      // overall muscle strength
  stiffness: 1,     // PD gain (how hard muscles pull to the pose)
  damping: 1,       // PD damping
  torque: 1,        // muscle torque limits
  balance: 1,       // how hard he fights to stay up (lower = falls sooner)
  recovery: 1,      // how fast he tries to get back up
  fatigue: 1,       // how fast muscles tire
  hz: 80,           // physics rate
  substeps: 3,      // max substeps per frame
  iterations: 16,   // solver iterations
  friction: .8,     // flesh on concrete
  angDamp: .3,      // angular damping of body parts
  linDamp: .05,
  count: 3,         // characters
  quality: 1,       // 1 full, 0 lowest (fewer iterations, far characters update muscles less often)
};

function makePhysics(scene, ROOM, map) {
  const FARM = map !== 'room';   // outdoor maps have no room props
  const world = new CANNON.World();
  world.gravity.set(0, -9.82, 0);
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  world.solver.iterations = CFG.iterations;
  const M = {};
  for (const n of ['flesh', 'concrete', 'ice', 'rubber', 'wood']) M[n] = new CANNON.Material(n);
  const CM = {};
  const cm = (a, b, f, r) => { const c = new CANNON.ContactMaterial(M[a], M[b], { friction: f, restitution: r }); world.addContactMaterial(c); return c; };
  CM.concrete = cm('flesh', 'concrete', CFG.friction, .02);
  CM.ice = cm('flesh', 'ice', .04, .02);
  CM.rubber = cm('flesh', 'rubber', 1.3, .05);
  CM.wood = cm('flesh', 'wood', .55, .03);
  CM.flesh = cm('flesh', 'flesh', .5, 0);
  world.defaultContactMaterial.friction = CFG.friction;

  // characters' own parts only collide where that character allows (its self-collision table)
  const nb = world.broadphase.needBroadphaseCollision;
  world.broadphase.needBroadphaseCollision = function (a, b) {
    if (a.owner && a.owner === b.owner) return a.owner.selfPair(a, b) && nb.call(this, a, b);
    return nb.call(this, a, b);
  };

  const statics = [];
  function add(shape, pos, mat, q) {
    const b = new CANNON.Body({ mass: 0, material: M[mat] });
    b.addShape(shape); b.position.set(pos.x, pos.y, pos.z); if (q) b.quaternion.copy(q);
    world.addBody(b); statics.push(b); return b;
  }
  const plane = (pos, ax, ang) => { const q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(...ax), ang); add(new CANNON.Plane(), new CANNON.Vec3(...pos), 'concrete', q); };
  plane([0, 0, 0], [1, 0, 0], -Math.PI / 2);
  plane([0, 0, -ROOM], [1, 0, 0], 0); plane([0, 0, ROOM], [1, 0, 0], Math.PI);
  plane([-ROOM, 0, 0], [0, 1, 0], Math.PI / 2); plane([ROOM, 0, 0], [0, 1, 0], -Math.PI / 2);

  // props and surfaces: [x0, x1, z0, z1, top, material], plus a ramp
  const BOXES = [];
  // a static box anywhere (y0 = its underside). Axis-aligned ones also count for groundY / bracing.
  function solid(x, y0, z, w, h, d, mat, rotY) {
    let q = null;
    if (rotY) { q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), rotY); }
    const b = add(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)), new CANNON.Vec3(x, y0 + h / 2, z), mat || 'concrete', q);
    if (!rotY) BOXES.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, y0, top: y0 + h, mat: mat || 'concrete' });
    return b;
  }
  // a static box with any orientation (ramps, rails), from a three.js matrix
  function solidM(w, h, d, m4, mat) {
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m4.decompose(p, q, s);
    return add(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)), new CANNON.Vec3(p.x, p.y, p.z), mat || 'concrete', new CANNON.Quaternion(q.x, q.y, q.z, q.w));
  }
  const CYLS = [];
  function cylinder(x, y0, z, r, h, mat) {   // upright (cannon's cylinders run along Z, so stand it up)
    const q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    CYLS.push({ x, z, r, y0, top: y0 + h });
    return add(new CANNON.Cylinder(r, r, h, 20), new CANNON.Vec3(x, y0 + h / 2, z), mat || 'concrete', q);
  }
  function box(x, z, w, d, h, mat, color, rough) {
    add(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)), new CANNON.Vec3(x, h / 2, z), mat);
    BOXES.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, y0: 0, top: h, mat });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: rough }));
    m.position.set(x, h / 2, z); m.castShadow = h > .05; m.receiveShadow = true; scene.add(m);
    return m;
  }
  const RAMP = FARM ? { x: 0, z: 0, w: 0, len: 1, h: 0 } : { x: -.2, z: -2.6, w: 1.4, len: 1.6, h: .32 };
  if (!FARM) {
  box(-1.75, 1.6, 1.5, 1.5, .006, 'ice', 0x9fc4d6, .05).material.metalness = .1;           // wet / icy tiles
  box(1.7, 1.5, 1.3, 1.1, .012, 'rubber', 0x26282b, .95);                                 // gym mat
  box(2.4, -2.4, .7, .7, .45, 'wood', 0x7a5a3a, .8);                                      // crate
  box(-2.6, -2.3, 1.4, .45, .42, 'wood', 0x6b5038, .8);                                   // bench against the wall
  
    const ang = Math.atan2(RAMP.h, RAMP.len), L = Math.hypot(RAMP.h, RAMP.len), t = .06;
    const q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), ang);
    add(new CANNON.Box(new CANNON.Vec3(RAMP.w / 2, t / 2, L / 2)), new CANNON.Vec3(RAMP.x, RAMP.h / 2 - t / 2 * Math.cos(ang), RAMP.z), 'wood', q);
    const m = new THREE.Mesh(new THREE.BoxGeometry(RAMP.w, t, L), new THREE.MeshStandardMaterial({ color: 0x5d636a, roughness: .7 }));
    m.position.set(RAMP.x, RAMP.h / 2 - t / 2 * Math.cos(ang), RAMP.z); m.quaternion.set(q.x, q.y, q.z, q.w); m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  // height of whatever is under (x, z), analytic so feet and blood can use it cheaply. Without y: the ground-level
  // surfaces only (what he stands on); with y: the highest surface at or below y (roofs, catwalks, for falling things)
  function groundY(x, z, y) {
    let g = 0;
    for (const b of BOXES) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && b.top > g && (y === undefined ? b.y0 < .3 : b.top <= y + .05)) g = b.top;
    if (y !== undefined) for (const c of CYLS) if ((x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r && c.top <= y + .05 && c.top > g) g = c.top;
    if (Math.abs(x - RAMP.x) < RAMP.w / 2) { const u = (RAMP.z + RAMP.len / 2 - z) / RAMP.len; if (u > 0 && u < 1) g = Math.max(g, RAMP.h * (1 - u)); }
    return g;
  }
  function surfaceAt(x, z) {
    let s = 'concrete', g = -1;
    for (const b of BOXES) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && b.top > g && b.y0 < .3) { g = b.top; s = b.mat; }
    return s;
  }
  // nearest solid face for bracing: walls, crate, bench. Returns {p, n, d} or null
  function nearestWall(p, dir, maxD) {
    let best = null;
    const tryHit = (d, pt, n) => { if (d > 0 && d < maxD && (!best || d < best.d)) best = { d, p: pt, n }; };
    for (const [ax, s] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
      const dv = dir[ax] * s; if (dv < .25) continue;
      const d = (ROOM - p[ax] * s) / dv, pt = p.clone().addScaledVector(dir, d);
      if (Math.abs(pt.x) <= ROOM + .01 && Math.abs(pt.z) <= ROOM + .01) tryHit(d, pt, new THREE.Vector3(ax === 'x' ? -s : 0, 0, ax === 'z' ? -s : 0));
    }
    for (const b of BOXES) {
      if (b.top - b.y0 < .3 || p.y > b.top + .3 || p.y < b.y0 - .3) continue;
      for (const [ax, val, s] of [['x', b.x0, -1], ['x', b.x1, 1], ['z', b.z0, -1], ['z', b.z1, 1]]) {
        const dv = -dir[ax] * s; if (dv < .25) continue;
        const d = (p[ax] - val) * s / dv, pt = p.clone().addScaledVector(dir, d), o = ax === 'x' ? 'z' : 'x';
        if (pt[o] > b[o + '0'] && pt[o] < b[o + '1']) { pt.y = Math.min(pt.y, b.top - .05); tryHit(d, pt, new THREE.Vector3(ax === 'x' ? s : 0, 0, ax === 'z' ? s : 0)); }
      }
    }
    return best;
  }

  const stats = { ms: 0, steps: 0, contacts: 0 };
  let acc = 0;
  function step(dt) {
    if (dt <= 0) return;
    const t0 = performance.now();
    world.solver.iterations = Math.max(6, Math.round(CFG.iterations * (.6 + .4 * CFG.quality)));
    CM.concrete.friction = CFG.friction; world.defaultContactMaterial.friction = CFG.friction;
    world.step(1 / CFG.hz, dt, CFG.substeps);
    stats.ms = stats.ms * .9 + (performance.now() - t0) * .1;
    stats.contacts = world.contacts.length;
  }
  return { ROOM, world, M, step, groundY, surfaceAt, nearestWall, stats, BOXES, RAMP, add, solid, solidM, cylinder, CYLS };
}
