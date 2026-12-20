// Loose physical props for the sandbox: spawned by the spawn gun, knocked over, thrown, used to crush or pin.
function makeProps(scene, PH, sfx) {
  const V3 = THREE.Vector3;
  const mats = {
    wood: new THREE.MeshStandardMaterial({ color: 0x9a7448, roughness: .85 }),
    woodDark: new THREE.MeshStandardMaterial({ color: 0x6e4f2e, roughness: .9 }),
    rust: new THREE.MeshStandardMaterial({ color: 0x8c2f1e, roughness: .6, metalness: .45 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: .45, metalness: .8 }),
    block: new THREE.MeshStandardMaterial({ color: 0x8e8c86, roughness: .95 }),
  };
  const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; return b; };
  // each kind: how it looks, how it collides, what it weighs
  const KINDS = {
    crate: {
      mass: 14, shapes: () => [[new CANNON.Box(new CANNON.Vec3(.25, .25, .25))]],
      mesh() {
        const g = new THREE.Group(); g.add(box(.5, .5, .5, mats.wood));
        for (const s of [-1, 1]) for (const ax of ['x', 'z']) {   // the frame boards on each side
          const f = ax === 'x' ? box(.012, .5, .08, mats.woodDark, s * .252, 0, 0) : box(.08, .5, .012, mats.woodDark, 0, 0, s * .252);
          g.add(f); const d = ax === 'x' ? box(.012, .64, .07, mats.woodDark, s * .252, 0, 0) : box(.07, .64, .012, mats.woodDark, 0, 0, s * .252); d.rotation[ax === 'x' ? 'x' : 'z'] = Math.PI / 4.6; g.add(d);
        }
        return g;
      }, half: .25,
    },
    barrel: {
      mass: 22, shapes: () => { const c = new CANNON.Cylinder(.29, .29, .88, 14); const q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2); return [[c, new CANNON.Vec3(), q]]; },
      mesh() {
        const g = new THREE.Group(); const c = new THREE.Mesh(new THREE.CylinderGeometry(.29, .29, .88, 24), mats.rust); c.castShadow = c.receiveShadow = true; g.add(c);
        for (const y of [-.43, -.15, .15, .43]) { const r = new THREE.Mesh(new THREE.TorusGeometry(.292, .012, 6, 24), mats.steel); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
        return g;
      }, half: .44,
    },
    plank: {
      mass: 7, shapes: () => [[new CANNON.Box(new CANNON.Vec3(1, .02, .12))]],
      mesh() { const g = new THREE.Group(); g.add(box(2, .04, .24, mats.wood)); return g; }, half: .02,
    },
    block: {
      mass: 13, shapes: () => [[new CANNON.Box(new CANNON.Vec3(.2, .1, .1))]],
      mesh() { const g = new THREE.Group(); g.add(box(.4, .2, .2, mats.block)); return g; }, half: .1,
    },
  };
  const LIST = [];
  // drop one at p (on the floor), turned to yaw
  function spawn(kind, p, yaw = 0) {
    const K = KINDS[kind]; if (!K) return null;
    const b = new CANNON.Body({ mass: K.mass, linearDamping: .05, angularDamping: .1 });
    for (const [s, o, q] of K.shapes()) b.addShape(s, o, q);
    b.position.set(p.x, p.y + K.half + .02, p.z); b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    b.prop = true; b.sleepSpeedLimit = .15;
    b.addEventListener('collide', e => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (v > 1.8 && performance.now() - (b.lastThud || 0) > 120) { b.lastThud = performance.now(); sfx.thud(Math.min(1, v / 7)); }
    });
    PH.world.addBody(b);
    const m = K.mesh(); scene.add(m);
    const it = { kind, b, m }; LIST.push(it); sync(it);
    return it;
  }
  function sync(it) { it.m.position.copy(it.b.position); it.m.quaternion.copy(it.b.quaternion); }
  function remove(it) { const i = LIST.indexOf(it); if (i < 0) return; LIST.splice(i, 1); PH.world.removeBody(it.b); scene.remove(it.m); }
  function update() { for (const it of LIST) { sync(it); if (it.b.position.y < -20) it.b.position.set(0, 2, 0); } }
  function clear() { for (const it of LIST.slice()) remove(it); }
  return { spawn, remove, update, clear, LIST, KINDS };
}
