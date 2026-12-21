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
  /* ---------- fingers: procedural, physical joints ----------
     Every joint is a real joint with its own range, driven by a spring toward where your grip wants it, with momentum:
       knuckle (MCP): bends 0..95deg, bends back up to 30deg, and swings side to side (2 axes)
       middle (PIP): 0..110deg, barely bends back; end (DIP): 0..80deg, bends back ~15deg
       thumb: a saddle joint at the base (2 axes), then two hinges
     Nothing is animated: fingers lag and flop when the hand moves fast, and wherever a finger meets something it is pushed
     out along whatever way is free (back, sideways, curled), through every joint above that point at once, within each
     joint's range. So they wrap round an arm, splay on a table, bend back when you press on a wall. solid(p, r) is the world. */
  // per finger: DOFs [bone index, axis, sign, lo, hi, grip target scale]; flex is stored positive = curl
  const FDOF = [[0, 'x', 1.2, -.52, 1.66], [0, 'y', 0, -.38, .38], [1, 'x', 1.35, -.09, 1.92], [2, 'x', .95, -.26, 1.4]];
  const TDOF = [[0, 'x', .2, -.45, .95], [0, 'y', 0, -.5, .55], [1, 'x', .4, -.3, 1.05], [2, 'x', .5, -.4, 1.25]];
  function fingerState(h) {
    if (h.fj) return h.fj;
    h.fj = [0, 1, 2, 3, 4].map(i => (i < 4 ? FDOF : TDOF).map(d => ({ b: d[0], ax: d[1], g: d[2], lo: d[3], hi: d[4], a: 0, w: 0 })));
    h.fc = [0, 0, 0, 0, 0]; h.touch = [0, 0, 0, 0, 0]; h.pv = null; h.vv = new V3(); h.acc = new V3();
    return h.fj;
  }
  const chainOf = (h, i) => i < 4 ? h.fingers[i].map(x => x.j) : h.thumb;
  function applyFinger(h, i) {
    const J = h.fj[i], c = chainOf(h, i);
    if (i < 4) {
      c[0].rotation.set(-J[0].a, h.side * FING[i].spread + J[1].a, 0);
      c[1].rotation.x = -J[2].a; c[2].rotation.x = -J[3].a;
    } else {
      c[0].rotation.set(-J[0].a, J[1].a * h.side, 0);
      c[1].rotation.x = -.1 - J[2].a; c[2].rotation.x = -.1 - J[3].a;
    }
  }
  // points on a finger that can touch things: middle joint, end joint, tip
  function contactPts(h, i) { const c = chainOf(h, i); return [[c[1], .9], [c[2], 1], [h.tips[i], .85]]; }
  const DIRS = []; for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) DIRS.push(new V3(x, y, z).normalize());
  const pw = new V3(), pv2 = new V3(), nrm = new V3();
  function pushOut(h, i, solid) {
    const J = h.fj[i], c = chainOf(h, i), R0 = i < 4 ? FING[i].r : .0095;
    let hit = false;
    for (let it = 0; it < 4; it++) {
      c[0].updateMatrixWorld(true);
      let any = false;
      for (const [o, k] of contactPts(h, i)) {
        const r = R0 * k; o.getWorldPosition(pw);
        if (!solid(pw, r)) continue;
        any = hit = true;
        // which way is out? the average of the free directions around it
        nrm.set(0, 0, 0);
        let st = r * 1.6;
        for (let g = 0; g < 3 && nrm.lengthSq() < 1e-6; g++, st *= 2.2) for (const d of DIRS) if (!solid(pv2.copy(pw).addScaledVector(d, st), r)) nrm.add(d);   // look further if it's deep in
        if (nrm.lengthSq() < 1e-6) nrm.set(0, 1, 0).applyQuaternion(h.g.children[0].getWorldQuaternion(new Q4()));   // buried: out the back of the hand
        nrm.normalize().multiplyScalar(Math.min(st * .5, .012));
        // move it out through every joint above it (Jacobian transpose, measured by nudging each joint)
        const base = pw.clone();
        for (const d of J) {
          const a0 = d.a; d.a = a0 + .02; applyFinger(h, i); c[0].updateMatrixWorld(true);
          const col = o.getWorldPosition(pv2).sub(base).divideScalar(.02); d.a = a0;
          const l2 = col.lengthSq(); if (l2 < 1e-8) continue;
          const da = THREE.MathUtils.clamp(col.dot(nrm) / (l2 + 1e-5), -.25, .25);
          d.a = THREE.MathUtils.clamp(a0 + da, d.lo, d.hi);
          if (Math.sign(d.w) !== Math.sign(da)) d.w *= .2;   // it was moving into it: stopped
        }
        applyFinger(h, i);
        break;
      }
      if (!any) break;
    }
    return hit;
  }
  function pose(h, curl, point, trig, solid, dt) {
    const F = fingerState(h);
    h.curl += (curl - h.curl) * .4;
    // the hand's acceleration in its own frame: fingers are flung by it
    const p = h.g.position;
    if (h.pv && dt > 1e-4) { const v = p.clone().sub(h.pv).divideScalar(dt); h.acc.lerp(v.clone().sub(h.vv).divideScalar(dt), .5); h.vv.copy(v); }
    h.pv = (h.pv || new V3()).copy(p);
    const aL = h.acc.clone().clampLength(0, 80).applyQuaternion(h.g.children[0].getWorldQuaternion(new Q4()).invert());
    if (solid) h.g.updateMatrixWorld(true);
    const n = 2, sdt = Math.min(dt, .05) / n;
    for (let i = 0; i < 5; i++) {
      const J = F[i], want = i === 0 && point ? .3 + .45 * (trig || 0) : h.curl;
      const tight = .45 + 1.6 * Math.max(0, want);   // a closing hand is a stiff hand
      const k = 300 * tight, d = 2 * Math.sqrt(k) * .75;
      for (let s = 0; s < n; s++) for (let j = 0; j < J.length; j++) {
        const q = J[j];
        let t = q.g * want;
        if (q.ax === 'y') t = i < 4 ? -h.side * FING[i].spread * .8 * Math.max(0, want) : -.35 * Math.max(0, want);   // fingers close together, thumb comes across
        let acc = k * (t - q.a) - d * q.w;
        const lever = [1, .8, .7, .5][j] / tight;
        acc += q.ax === 'x' ? aL.y * 2 * lever : aL.x * 1.3 * lever;   // inertia
        q.w += acc * sdt; q.a += q.w * sdt;
        if (q.a < q.lo) { q.a = q.lo; q.w = Math.max(0, q.w); } else if (q.a > q.hi) { q.a = q.hi; q.w = Math.min(0, q.w); }
      }
      applyFinger(h, i);
      const t = solid ? pushOut(h, i, solid) : false;
      h.touch[i] = t ? 1 : Math.max(0, h.touch[i] - dt * 4);
      h.fc[i] = i < 4 ? (J[0].a + J[2].a + J[3].a) / 3.5 : (J[0].a + J[2].a + J[3].a) / 1.1;
    }
  }

  /* ---------- weapons ---------- */
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, metalness: .6, roughness: .35 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xd8dadf, metalness: .95, roughness: .16 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: .8 });
  /* Real-size models from extruded side profiles (mm in, metres out). Local frame for both: forward -Z, up +Y.
     ext(): a side profile [[z, y], ...] (z forward-negative) extruded across X, centred, with rounded edges. */
  function ext(pts, depth, bevel, mat, holes, x0) {
    const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z / 1000, y / 1000)));
    for (const h of holes || []) sh.holes.push(new THREE.Path(h.map(([z, y]) => new THREE.Vector2(-z / 1000, y / 1000))));
    const b = bevel / 1000, g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(1e-4, depth / 1000 - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 6 });
    g.rotateY(Math.PI / 2); g.translate(-(depth / 1000 - 2 * b) / 2 + (x0 || 0) / 1000, 0, 0);
    const m = new THREE.Mesh(g, mat); m.castShadow = true; return m;
  }
  const mm = v => v / 1000;
  function canvasTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t; }
  // Glock 17 (Gen5): 204 mm long, 138 mm tall, slide 25.5 mm wide; the grip's centre is the origin (where the hand closes)
  function makeGun() {
    const g = new THREE.Group(), O = [3, 15];   // profile offset: puts the grip centre at the origin
    const P = pts => pts.map(([z, y]) => [z - O[0], y - O[1]]);
    const polymer = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: .62, metalness: .05 });
    const stip = canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#808080'; c.fillRect(0, 0, w, h); for (let i = 0; i < 9000; i++) { c.fillStyle = Math.random() < .5 ? '#5a5a5a' : '#a8a8a8'; c.fillRect(Math.random() * w, Math.random() * h, 2, 2); } });
    stip.wrapS = stip.wrapT = THREE.RepeatWrapping; stip.repeat.set(40, 40);
    const gripM = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: .85, bumpMap: stip, bumpScale: .0008 });
    const slideM = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: .42, metalness: .55 });
    const darkM = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: .6 });
    const barrelM = new THREE.MeshStandardMaterial({ color: 0x3b3d41, roughness: .3, metalness: .8 });
    const whiteM = new THREE.MeshBasicMaterial({ color: 0xe8e8e8 });
    // the slide: flat top with bevelled top edges, a slightly relieved nose
    const slide = ext(P([[25, 47], [25, 73], [-150, 73], [-157, 69], [-158, 50], [-155, 47]]), 25.5, 2.2, slideM); g.add(slide);
    // the frame: dust cover with rail, squared trigger guard, raked grip, beavertail, magazine well
    const frame = ext(P([[24, 47], [-148, 47], [-150, 44], [-150, 34], [-97, 34], [-99, 28], [-100, 9], [-96, 4], [-60, 4], [-45, 7.5],
      [-37, 12], [-8, -48], [-7, -54], [44, -54], [42, -46], [21, 30], [30, 41], [30, 47]]), 28, 2.5, gripM,
      [[[-93, 31], [-94, 11], [-90, 8.5], [-60, 8.5], [-44, 12], [-36, 22], [-35, 31]]]);
    g.add(frame);
    // magazine floorplate, a little proud of the grip, with the front lip
    g.add(ext(P([[-9, -54], [-10, -61], [45, -61], [44, -54]]), 30, 1.5, polymer));
    // rail grooves on the dust cover
    for (const s of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(.0012, .002, mm(45)), darkM); r.position.set(s * mm(14), mm(39 - O[1]), mm(-125 - O[0])); g.add(r); }
    // slide serrations, front and rear (Gen5)
    for (const s of [-1, 1]) for (const [z0, n] of [[15, 9], [-118, 7]]) for (let i = 0; i < n; i++) {
      const sr = new THREE.Mesh(new THREE.BoxGeometry(.0008, mm(19), mm(1.4)), darkM);
      sr.position.set(s * mm(12.9), mm(60 - O[1]), mm(z0 - i * 3.2 - O[0])); sr.rotation.x = .12; g.add(sr);
    }
    // ejection port (right side) with the barrel hood showing in it
    const port = new THREE.Mesh(new THREE.BoxGeometry(mm(2), mm(14), mm(46)), darkM); port.position.set(mm(12.4), mm(64 - O[1]), mm(-48 - O[0])); g.add(port);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(mm(2), mm(10), mm(40)), barrelM); hood.position.set(mm(12.9), mm(64 - O[1]), mm(-47 - O[0])); g.add(hood);
    // muzzle: the barrel's crown inside the slide's nose
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(mm(6.2), mm(6.2), mm(3), 16), barrelM); crown.rotation.x = Math.PI / 2; crown.position.set(0, mm(60 - O[1]), mm(-157.2 - O[0])); g.add(crown);
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(mm(4.5), mm(4.5), mm(3.2), 14), darkM); bore.rotation.x = Math.PI / 2; bore.position.set(0, mm(60 - O[1]), mm(-157.4 - O[0])); g.add(bore);
    // sights: front post with a white dot, rear notch with a white U
    const fs = new THREE.Mesh(new THREE.BoxGeometry(mm(3.4), mm(5), mm(5)), polymer); fs.position.set(0, mm(75.5 - O[1]), mm(-147 - O[0])); g.add(fs);
    const fd = new THREE.Mesh(new THREE.CircleGeometry(mm(1.1), 10), whiteM); fd.position.set(0, mm(76.5 - O[1]), mm(-144.4 - O[0])); fd.rotation.y = Math.PI; g.add(fd);
    for (const s of [-1, 1]) { const rs = new THREE.Mesh(new THREE.BoxGeometry(mm(6), mm(6), mm(7)), polymer); rs.position.set(s * mm(6), mm(76 - O[1]), mm(17 - O[0])); g.add(rs);
      const ru = new THREE.Mesh(new THREE.PlaneGeometry(mm(1), mm(4)), whiteM); ru.position.set(s * mm(3.5), mm(76 - O[1]), mm(20.6 - O[0])); g.add(ru); }
    // controls: slide stop lever, takedown lever, magazine release, trigger with its safety blade
    const ss = new THREE.Mesh(new THREE.BoxGeometry(mm(1.6), mm(4), mm(18)), polymer); ss.position.set(-mm(14.6), mm(44 - O[1]), mm(-38 - O[0])); g.add(ss);
    for (const s of [-1, 1]) { const td = new THREE.Mesh(new THREE.BoxGeometry(mm(1.4), mm(4.5), mm(7)), polymer); td.position.set(s * mm(14.4), mm(42 - O[1]), mm(-62 - O[0])); g.add(td); }
    const mr = new THREE.Mesh(new THREE.BoxGeometry(mm(2.4), mm(7), mm(6)), polymer); mr.position.set(-mm(14.6), mm(11 - O[1]), mm(-30 - O[0])); g.add(mr);
    const trig = ext(P([[-58, 32], [-63, 27], [-66, 20], [-66, 14], [-63, 12.5], [-61.5, 15], [-61, 21], [-58, 27], [-55, 32]]), 6.5, 1.2, polymer); g.add(trig);
    const blade = ext(P([[-62.5, 25], [-64.6, 19], [-64.6, 15], [-63.4, 15], [-63, 19], [-61.5, 25]]), 7.2, .2, darkM); g.add(blade);
    // roll marks on the left of the slide
    const marks = canvasTex(512, 64, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = 'rgba(190,190,190,.85)'; c.font = 'bold 30px Arial'; c.fillText('17  Gen5     AUSTRIA     9x19', 10, 42); });
    const mk = new THREE.Mesh(new THREE.PlaneGeometry(mm(78), mm(9.75)), new THREE.MeshBasicMaterial({ map: marks, transparent: true, depthWrite: false }));
    mk.position.set(-mm(12.8) - .0003, mm(59 - O[1]), mm(-70 - O[0])); mk.rotation.y = -Math.PI / 2; g.add(mk);
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, mm(60 - O[1]), mm(-160 - O[0])); g.add(muzzle);
    const flash = new THREE.Mesh(new THREE.SphereGeometry(.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false }));
    flash.position.copy(muzzle.position).add(new V3(0, 0, -.02)); flash.scale.set(1, 1, 2.2); g.add(flash);
    const light = new THREE.PointLight(0xffb45a, 0, 3); light.position.copy(muzzle.position); g.add(light);
    g.traverse(m => { if (m.isMesh && m !== flash && m !== mk) m.castShadow = true; });
    scene.add(g);
    return { kind: 'gun', g, slide, muzzle, flash, light, held: null, v: new V3(), w: new V3(), kick: 0, cool: 0, home: new V3(-.25, 1.02, 1.55) };
  }
  // an 8-inch forged chef's knife: ground blade (thick spine, thin edge), bolster, full-tang handle with three rivets.
  // Local frame: blade forward along -Z, spine toward -X, edge toward +X, flat sides facing ±Y. The handle's centre is the origin.
  function makeKnife() {
    const g = new THREE.Group();
    const handleM = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: .38, metalness: .1 });
    const rivetM = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: .95, roughness: .2 });
    // blade outline (distances in mm): z from the heel (0) to the tip (203); spine height and edge height above/below the line
    const L = 203, NU = 34, NV = 7;
    const spineX = u => -12 + 3.5 * Math.pow(u, 3);                       // the spine runs straight, dropping a little to the tip
    const edgeX = u => { const h = 46 * Math.pow(1 - Math.pow(u, 2.2), .8) * (u > .97 ? (1 - u) / .03 : 1) * (u < .015 ? .82 + 12 * u : 1); return spineX(u) + Math.max(.6, h); };   // the belly curves up to the tip
    const pos = [], idx = [];
    const thick = (u, v) => { const sp = 2.4 * (1 - .75 * u); return Math.max(.18, sp * Math.pow(1 - v, 1.4)); };   // v: 0 spine, 1 edge
    for (const side of [1, -1]) {
      const base = pos.length / 3;
      for (let i = 0; i <= NU; i++) { const u = i / NU; for (let j = 0; j <= NV; j++) { const v = j / NV, x = spineX(u) + (edgeX(u) - spineX(u)) * v;
        pos.push(mm(x), side * mm(thick(u, v) / 2), mm(-(66 + u * L))); } }
      for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) { const a = base + i * (NV + 1) + j, b = a + 1, c = a + NV + 1, d = c + 1;
        if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
    }
    // spine strip joining the two faces, and the heel
    const off = (NU + 1) * (NV + 1);
    for (let i = 0; i < NU; i++) { const a = i * (NV + 1), c = (i + 1) * (NV + 1); idx.push(a, off + a, c, c, off + a, off + c); }
    for (let j = 0; j < NV; j++) { const a = j, b = j + 1; idx.push(a, b, off + a, b, off + b, off + a); }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bg.setIndex(idx); bg.computeVertexNormals();
    const bladeMat = steel.clone(); bladeMat.side = THREE.DoubleSide;
    const blade = new THREE.Mesh(bg, bladeMat); blade.castShadow = true; g.add(blade);
    // etched marks near the heel, like the reference
    const et = canvasTex(256, 64, (c, w, h) => { c.fillStyle = 'rgba(90,92,96,.75)'; c.font = '20px Arial'; c.fillText('FORGED HIGH-CARBON STEEL', 4, 24); c.fillText('8"  /  20cm   CHEF\'S KNIFE', 4, 52); });
    const etm = new THREE.Mesh(new THREE.PlaneGeometry(mm(38), mm(9.5)), new THREE.MeshBasicMaterial({ map: et, transparent: true, depthWrite: false }));
    etm.position.set(mm(-4), mm(1.25), mm(-92)); etm.rotation.set(-Math.PI / 2, 0, -Math.PI / 2); g.add(etm);
    // bolster: steel, flowing from the blade's heel into the handle with a small finger guard below
    g.add(ext([[-57, 12], [-66, 12.2], [-66, -32], [-61.5, -20], [-57, -11]], 9, 1.5, steel.clone()));
    g.children[g.children.length - 1].rotation.z = Math.PI / 2;
    // handle: two black scales on a steel full tang, swelling slightly, the butt hooking down
    const HP = [[-57, 12], [-30, 12.5], [10, 12.5], [45, 12], [60, 10], [66, 5], [66, -3], [62, -11], [55, -14], [40, -11], [10, -10.5], [-30, -10.5], [-57, -11]];
    const scales = ext(HP, 21, 4, handleM); scales.rotation.z = Math.PI / 2; g.add(scales);
    const tang = ext(HP.map(([z, y]) => [z, y * 1.04]), 4, .4, steel.clone()); tang.rotation.z = Math.PI / 2; g.add(tang);
    for (const z of [-34, 0, 34]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(mm(3.4), mm(3.4), mm(21.6), 14), rivetM); r.position.set(0, 0, mm(z)); g.add(r); }
    const base = new THREE.Object3D(); base.position.set(mm(6), 0, mm(-75)); g.add(base);
    const tip = new THREE.Object3D(); tip.position.set(mm(-8), 0, mm(-268)); g.add(tip);
    g.traverse(m => { if (m.isMesh && m !== etm) m.castShadow = true; });
    scene.add(g);
    return { kind: 'knife', g, blade, bladeMat, base, tip, held: null, v: new V3(), w: new V3(), cool: 0, lastTip: new V3(), home: new V3(.25, 1.02, 1.55), bloody: 0 };
  }
  /* ---------- sandbox tools: the stake launcher and the spawn gun (both held like the pistol: grip at the origin, muzzle -Z) ---------- */
  function toolGrip(g, mat) {
    const grip = new THREE.Mesh(new THREE.BoxGeometry(.028, .11, .042), mat); grip.position.set(0, -.012, .012); grip.rotation.x = .33; g.add(grip);
    const guard = new THREE.Mesh(new THREE.TorusGeometry(.022, .004, 6, 14, Math.PI), mat); guard.rotation.set(0, Math.PI / 2, 0); guard.position.set(0, .035, -.035); g.add(guard);
    const trig = new THREE.Mesh(new THREE.BoxGeometry(.006, .02, .006), mat); trig.position.set(0, .032, -.03); g.add(trig);
  }
  function makeStakeLauncher() {
    const g = new THREE.Group();
    const olive = new THREE.MeshStandardMaterial({ color: 0x3f4632, roughness: .7 }), dark = new THREE.MeshStandardMaterial({ color: 0x1d1e20, roughness: .55 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: .3, metalness: .9 });
    toolGrip(g, dark);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(.026, .026, .52, 16), olive); tube.rotation.x = Math.PI / 2; tube.position.set(0, .07, -.19); g.add(tube);
    for (const z of [-.43, .06]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(.031, .031, .03, 16), steel); r.rotation.x = Math.PI / 2; r.position.set(0, .07, z); g.add(r); }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(.022, .022, .24, 14), steel); tank.rotation.x = Math.PI / 2; tank.position.set(0, .02, -.24); g.add(tank);   // the air
    const cap = new THREE.Mesh(new THREE.SphereGeometry(.022, 12, 8), steel); cap.position.set(0, .02, -.36); g.add(cap);
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .008, 14), new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: .5 })); gauge.rotation.z = Math.PI / 2; gauge.position.set(.024, .02, -.16); g.add(gauge);
    const sight = new THREE.Mesh(new THREE.BoxGeometry(.004, .016, .02), dark); sight.position.set(0, .102, -.42); g.add(sight);
    // the loaded stake: its point sticks out of the muzzle
    const loaded = new THREE.Group();
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(.009, .009, .5, 8), steel); sh.rotation.x = Math.PI / 2; sh.position.set(0, .07, -.23); loaded.add(sh);
    const tp = new THREE.Mesh(new THREE.ConeGeometry(.009, .05, 8), steel); tp.rotation.x = -Math.PI / 2; tp.position.set(0, .07, -.505); loaded.add(tp);
    g.add(loaded);
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, .07, -.46); g.add(muzzle);
    scene.add(g);
    return { kind: 'stake', g, muzzle, loaded, held: null, v: new V3(), w: new V3(), cool: 0, kick: 0, home: new V3(0, 1.02, 1.66), homeY: Math.PI / 2 };
  }
  const SPAWN_COL = { dummy: '#e0b48a', crate: '#c9955a', barrel: '#c0452c', plank: '#b98c56', block: '#9a9890' };
  function makeSpawner() {
    const g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: .5 }), dark = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: .5 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xe8642a, roughness: .45, emissive: 0x3a1000 });
    toolGrip(g, dark);
    const box = new THREE.Mesh(new THREE.BoxGeometry(.05, .06, .19), body); box.position.set(0, .075, -.06); g.add(box);
    const band = new THREE.Mesh(new THREE.BoxGeometry(.052, .012, .19), orange); band.position.set(0, .05, -.06); g.add(band);
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(.04, .028, .03, 20), dark); dish.rotation.x = Math.PI / 2; dish.position.set(0, .075, -.17); g.add(dish);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(.03, 20), new THREE.MeshBasicMaterial({ color: 0x66e0ff })); lens.position.set(0, .075, -.186); lens.rotation.y = Math.PI; g.add(lens);
    // a screen on top that names what it will make
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 48; const tex = new THREE.CanvasTexture(cv);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(.044, .0165), new THREE.MeshBasicMaterial({ map: tex })); scr.rotation.x = -Math.PI / 2 + .35; scr.rotation.z = Math.PI; scr.position.set(0, .107, -.02); g.add(scr);
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, .075, -.19); g.add(muzzle);
    // where it will land: a ring on the floor
    const ring = new THREE.Mesh(new THREE.RingGeometry(.18, .22, 32), new THREE.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: .7, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.visible = false; scene.add(ring);
    scene.add(g);
    const sp = { kind: 'spawner', g, muzzle, ring, held: null, v: new V3(), w: new V3(), cool: 0, home: new V3(0, 1.02, 1.44), homeY: Math.PI / 2 };
    sp.label = name => { const x = cv.getContext('2d'); x.fillStyle = '#0d1418'; x.fillRect(0, 0, 128, 48); x.fillStyle = SPAWN_COL[name] || '#66e0ff'; x.font = 'bold 26px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(name.toUpperCase(), 64, 25); tex.needsUpdate = true; ring.material.color.set(SPAWN_COL[name] || '#66e0ff'); };
    sp.label('dummy');
    return sp;
  }
  const gun = makeGun(), knife = makeKnife(), stakeL = makeStakeLauncher(), spawner = makeSpawner(), WEAP = [gun, knife, stakeL, spawner];
  R.stakeL = stakeL; R.spawner = spawner;
  // a small studio environment for the steel to reflect (metal with nothing to reflect renders black)
  {
    const face = (kind) => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
      if (kind === 'top') { x.fillStyle = '#e8eaee'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#ffffff'; x.fillRect(16, 16, 32, 32); }
      else if (kind === 'bottom') { x.fillStyle = '#1c1c1e'; x.fillRect(0, 0, 64, 64); }
      else { const gr = x.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, '#d9dbe0'); gr.addColorStop(.45, '#8c8f96'); gr.addColorStop(.55, '#3a3b3f'); gr.addColorStop(1, '#151517'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
        if (kind === 'box') { x.fillStyle = '#ffffff'; x.fillRect(12, 6, 40, 22); } }
      return c; };
    const envT = new THREE.CubeTexture([face('box'), face('side'), face('top'), face('bottom'), face('side'), face('box')]);
    envT.encoding = THREE.sRGBEncoding; envT.needsUpdate = true;
    for (const w of WEAP) w.g.traverse(m => { if (m.isMesh && m.material.isMeshStandardMaterial && m.material.metalness > .3) { m.material.envMap = envT; m.material.envMapIntensity = 1; m.material.needsUpdate = true; } });
    R.envT = envT;
  }
  // a table to pick them up from
  const table = new THREE.Mesh(new THREE.BoxGeometry(.9, .05, .45), new THREE.MeshStandardMaterial({ color: 0x3a3733, roughness: .8 }));
  table.position.set(0, .975, 1.55); table.receiveShadow = table.castShadow = true;
  const tableG = new THREE.Group(); tableG.add(table); tableG.visible = false; scene.add(tableG);
  for (const x of [-.4, .4]) for (const z of [-.18, .18]) { const l = new THREE.Mesh(new THREE.BoxGeometry(.04, .95, .04), table.material); l.position.set(x, .475, 1.55 + z); tableG.add(l); }
  function home(w) { w.held = null; w.holstered = false; w.g.position.copy(w.home); w.g.quaternion.setFromEuler(new THREE.Euler(0, w.homeY !== undefined ? w.homeY : w.kind === 'gun' ? .4 : -.3, Math.PI / 2)); w.v.set(0, 0, 0); w.w.set(0, 0, 0); w.free = false; }
  for (const w of WEAP) home(w);
  for (const w of WEAP) w.g.visible = false;

  /* ---------- input ---------- */
  function newState() { return { pos: new V3(), quat: new Q4(), squeeze: 0, trigger: 0, a: false, b: false, menu: false, stick: [0, 0], ok: false }; }
  const ctrls = [0, 1].map(i => {
    const grip = renderer.xr.getControllerGrip(i), c = { grip, side: null, gp: null, state: newState(), prev: {} };
    rig.add(grip);
    c.on = e => { c.side = e.data.handedness; c.gp = e.data.gamepad; };
    c.off = () => { c.side = null; c.gp = null; };
    grip.addEventListener('connected', c.on);
    grip.addEventListener('disconnected', c.off);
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
        // the menu button: whatever extra button the browser reports (some expose the left menu button), or a click of the left stick
        s.menu = c.side === 'left' && bt.some((x, k) => x && x.pressed && (k === 3 || k > 5));
        s.stick = [gp.axes[2] || 0, gp.axes[3] || 0];
      }
      h.gp = gp;
    }
  }
  const haptic = (h, k, ms) => { const a = h.gp && h.gp.hapticActuators && h.gp.hapticActuators[0]; if (a && a.pulse) a.pulse(k, ms); };

  /* ---------- session ---------- */
  let saved = null;
  if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then(ok => { if (ok) btn.hidden = false; }).catch(() => {});
  // the installed Quest app (a Trusted Web Activity): VR only. It goes straight into VR on launch and closes when VR ends
  const APP = /[?&]app=quest\b/.test(location.search) || document.referrer.startsWith('android-app://') || window.getDigitalGoodsService !== undefined;
  R.app = APP;
  let session = null, entering = false;
  const onEnd = () => { session = null; stop(); if (APP) { try { window.close(); } catch (e) {} } };
  async function enter() {
    if (R.presenting || entering || !navigator.xr) return;
    entering = true;
    try {
      const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local-floor');
      renderer.xr.setFramebufferScaleFactor(.85);   // standalone headsets: a little under native resolution
      await renderer.xr.setSession(s);
      session = s; start(); s.addEventListener('end', onEnd);
    } catch (e) { btn.textContent = APP ? 'TAP TO ENTER VR' : 'VR FAILED: ' + e.message; btn.hidden = false; btn.classList.add('pulse'); }
    entering = false;
  }
  btn.onclick = () => { if (R.presenting) { session && session.end(); return; } enter(); };
  // a map switch inside VR: the new map takes over the running session instead of starting one
  const live = renderer.xr.isPresenting && renderer.xr.getSession();
  if (live) {
    session = live;
    [...live.inputSources].forEach((src, i) => { if (ctrls[i]) { ctrls[i].side = src.handedness; ctrls[i].gp = src.gamepad; } });
    start(); live.addEventListener('end', onEnd);
  } else if (APP && !window.__malformLaunched) {
    window.__malformLaunched = true;
    // the app icon tap is the user activation; the Quest Browser also grants the session itself (sessiongranted)
    const granted = () => enter();
    if (navigator.xr && navigator.xr.addEventListener) navigator.xr.addEventListener('sessiongranted', granted, { once: true });
    if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then(ok => { if (ok) enter(); }).catch(() => {});
  }
  // this map is being torn down (another one is taking over): let go of the controllers and the session, put the
  // shared settings back the way they were before VR so the next map can take them over cleanly
  R.dispose = () => {
    for (const c of ctrls) { c.grip.removeEventListener('connected', c.on); c.grip.removeEventListener('disconnected', c.off); rig.remove(c.grip); }
    if (session) session.removeEventListener('end', onEnd);
    if (R.presenting && saved && saved.cfg) Object.assign(CFG, saved.cfg);
    renderer.shadowMap.autoUpdate = true;
    if (R.menu && R.menu.panel) R.menu.panel.visible = false;
  };
  function start() {
    sfx.init();
    saved = { pos: camera.position.clone(), quat: camera.quaternion.clone(), shadow: o.sun.shadow.mapSize.x };
    camera.position.set(0, 0, 0); camera.quaternion.identity(); rig.add(camera);
    rig.position.set(0, 0, 2.2); rig.rotation.set(0, 0, 0);
    perf(true);
    R.presenting = true; btn.textContent = 'EXIT VR';
    for (const h of R.hands) h.g.visible = true; for (const w of WEAP) w.g.visible = true; tableG.visible = true;
    gun.holstered = knife.holstered = true;   // you start with the pistol on your hip and the knife on your chest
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
    dropHandBodies();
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
    gun: { p: new V3(0, -.014, .02), q: new Q4().setFromEuler(new THREE.Euler(-Math.PI / 2 + .6, 0, 0)) },   // grip rod is raked ~40deg, so pitch the barrel up to level; handle sits in the closed fingers
    knife: { p: new V3(0, -.004, .028), q: new Q4().setFromEuler(new THREE.Euler(-.3, 0, Math.PI / 2)) },
  };
  HOLD.stake = HOLD.gun; HOLD.spawner = HOLD.gun;
  R.HOLD = HOLD; R.fingerPose = (h, curl, solid, dt) => pose(h, curl, false, 0, solid, dt);
  /* ---------- physical hands (Beyond Sandbox style) ----------
     Each hand is a physics body that chases the controller by velocity: walls, floors, tables and bodies stop it and
     get pushed by it. What you see (and what it holds) is that body, not the raw controller. If it gets left too far
     behind (a teleport, a snap turn) it jumps back. Shapes: the palm, and a sphere for the fingers that folds in as
     the hand closes. A hand dragging a dummy, or with a knife in someone, passes through what it holds. */
  const HAND_G = 1;   // the world's statics only collide with group 1
  function handBody(h) {
    if (h.body) return h.body;
    const b = new CANNON.Body({ mass: 3.5, linearDamping: 0, angularDamping: 0, collisionFilterGroup: HAND_G, collisionFilterMask: 1 | 4 });   // and the guts
    b.allowSleep = false;
    b.material = PH.M.flesh;
    const fq = h.g.children[0].quaternion, fp = h.g.children[0].position;
    const toGrip = (x, y, z) => { const v = new V3(x, y, z).applyQuaternion(fq).add(fp); return new CANNON.Vec3(v.x, v.y, v.z); };
    const cq = new CANNON.Quaternion(fq.x, fq.y, fq.z, fq.w);
    b.addShape(new CANNON.Box(new CANNON.Vec3(.042, .014, .05)), toGrip(0, 0, .008), cq);
    b.addShape(new CANNON.Sphere(.024), toGrip(0, 0, -.085));
    h.fingerOpen = toGrip(0, 0, -.085); h.fingerFist = toGrip(0, -.022, -.045);
    b.position.copy(h.st.pos); b.quaternion.set(h.st.quat.x, h.st.quat.y, h.st.quat.z, h.st.quat.w);
    PH.world.addBody(b); h.body = b; b.handOf = h;
    return b;
  }
  let tableBody = null;
  function dropHandBodies() { for (const h of R.hands) if (h.body) { PH.world.removeBody(h.body); h.body = null; } if (tableBody) { PH.world.removeBody(tableBody); tableBody = null; } }
  function addTable() {   // the weapon table is solid while you're in VR
    if (tableBody) return;
    tableBody = new CANNON.Body({ mass: 0 }); tableBody.addShape(new CANNON.Box(new CANNON.Vec3(.45, .025, .225)));
    tableBody.position.set(table.position.x, table.position.y, table.position.z); tableBody.material = PH.M.wood; PH.world.addBody(tableBody);
  }
  const QE = new Q4(), QB = new Q4();
  function driveHand(h, dt, sdt) {
    addTable();
    const b = handBody(h), s = h.st;
    // the physics advances in fixed steps; in slow motion most frames have none. Velocities are set for one fixed step,
    // and on frames without a step the hand you see keeps up with the controller (it's your hand: it isn't slowed)
    const k = 1 / CFG.hz, stepped = PH.world.stepnumber !== h.lastStep; h.lastStep = PH.world.stepnumber;
    const dx = s.pos.x - b.position.x, dy = s.pos.y - b.position.y, dz = s.pos.z - b.position.z, d = Math.hypot(dx, dy, dz);
    if (d > .35 || R.jumpHands) {   // left behind: back to the controller
      b.position.set(s.pos.x, s.pos.y, s.pos.z); b.quaternion.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w); b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
      h.ghostT = .25;   // it may have landed inside something: not solid until it's clear
    } else {
      // a fast hand stopped dead by something solid: the wrist takes it
      if (h.cmdV && R.player && !h.holding && b.collisionResponse) {
        const cs = h.cmdV.length(), as = Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z - 0);
        if (cs > 5.5 && as < cs * .35 && !nearestGuy(h.g.position, .15)) R.player.impact(h, cs);
      }
      const vmax = 16, f = Math.min(1, vmax / Math.max(1e-6, d / k));
      b.velocity.set(dx / k * f, dy / k * f + 9.82 * k, dz / k * f);   // (+g: it isn't meant to fall)
      (h.cmdV = h.cmdV || new V3()).set(dx / k * f, dy / k * f, dz / k * f);
      QB.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w); QE.copy(s.quat).multiply(QB.invert());
      if (QE.w < 0) { QE.x = -QE.x; QE.y = -QE.y; QE.z = -QE.z; QE.w = -QE.w; }
      const sn = Math.hypot(QE.x, QE.y, QE.z), ang = 2 * Math.atan2(sn, QE.w), w = Math.min(40, ang / k) / Math.max(1e-6, sn);
      b.angularVelocity.set(QE.x * w, QE.y * w, QE.z * w);
    }
    // the fingers' sphere folds in as the hand closes
    const c = THREE.MathUtils.clamp(h.curl, 0, 1); b.shapeOffsets[1].set(h.fingerOpen.x + (h.fingerFist.x - h.fingerOpen.x) * c, h.fingerOpen.y + (h.fingerFist.y - h.fingerOpen.y) * c, h.fingerOpen.z + (h.fingerFist.z - h.fingerOpen.z) * c);
    b.aabbNeedsUpdate = true;
    // passes through what it is holding on to
    h.ghostT = Math.max(0, (h.ghostT || 0) - dt);
    if (h.ghostT > 0 && h.ghostT < .05 && makeSolid(h)(h.g.position, .05)) h.ghostT = .05;   // still inside: wait
    b.collisionResponse = !h.grabbed && !(h.holding && h.holding.stuck) && h.ghostT <= 0;
    // the hand you see is the physical one
    h.g.position.set(b.position.x, b.position.y, b.position.z); h.g.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    if (!stepped && sdt < dt * .9 && !makeSolid(h)(s.pos, .03)) { h.g.position.copy(s.pos); h.g.quaternion.copy(s.quat); b.position.set(s.pos.x, s.pos.y, s.pos.z); b.quaternion.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w); }
    h.lag = d;
    // the hand bats gibs and brass about as it moves through them
    if (h.vel.lengthSq() > .16 && !h.holding) o.gore.poke(h.g.position, h.vel, .07);
    // shoving: a hand pressing into a standing dummy unbalances him (a firm push staggers him, a hard one puts him down)
    if (b.collisionResponse && !h.holding) {
      h.shoveT = Math.max(0, (h.shoveT || 0) - dt);
      for (const c of PH.world.contacts) {
        const other = c.bi === b ? c.bj : c.bj === b ? c.bi : null;
        if (!other || !other.owner) continue;
        const n = c.bi === b ? c.ni : c.ni.negate(new CANNON.Vec3());   // from the hand into him
        const into = h.vel.x * n.x + h.vel.y * n.y + h.vel.z * n.z;
        if (into > .5 && h.shoveT <= 0) {
          other.owner.bump(new V3(n.x, 0, n.z).normalize(), Math.min(2.2, into * .9), other.part);
          h.shoveT = .25; haptic(h, Math.min(1, into / 3), 40);
        }
        break;
      }
    }
  }
  // is there something solid at p (radius r)? the dummies' bodies, the floor and anything standing on it, the walls, the table
  function makeSolid(h) {
    const near = o.guys().filter(g => { const n = g.near(h.g.position); return n && n.d < .3; });
    const T = table.position, tb = tableG.visible;
    return (p, r) => {
      if (p.y - r < PH.groundY(p.x, p.z, p.y + r)) return true;
      if (Math.abs(p.x) > ROOM - r || Math.abs(p.z) > ROOM - r) return true;
      if (tb && Math.abs(p.x - T.x) < .45 + r && Math.abs(p.z - T.z) < .225 + r && Math.abs(p.y - T.y) < .025 + r) return true;
      for (const B of PH.BOXES) if (p.x > B.x0 - r && p.x < B.x1 + r && p.z > B.z0 - r && p.z < B.z1 + r && p.y > (B.y0 || 0) - r && p.y < B.top + r) return true;
      for (const C of PH.CYLS) if ((p.x - C.x) ** 2 + (p.z - C.z) ** 2 < (C.r + r) ** 2 && p.y > C.y0 - r && p.y < C.top + r) return true;
      for (const g of near) { const n = g.near(p); if (n && n.d < r) return true; }
      return false;
    };
  }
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
      // throwing speed: the fastest of the last few frames (a throw peaks at the release), with a little help
      h.throwV = h.throwV || new V3(); h.throwV.copy(h.vel);
      for (let k = h.hist.length - 5; k < h.hist.length - 1; k++) if (k >= 0) { const q = h.hist[k + 1][0].clone().sub(h.hist[k][0]).divideScalar(Math.max(1e-3, h.hist[k + 1][2])); if (q.lengthSq() > h.throwV.lengthSq()) h.throwV.copy(q); }
      h.throwV.multiplyScalar(1.25);
      driveHand(h, dt, sdt);
      h.punchT -= dt;
      // grip: weapons stick to the hand (squeeze again to drop or throw); body parts are held while you squeeze
      const sq = s.squeeze > .55, down = sq && !h.sq, up = !sq && h.sq; h.sq = sq;
      if (down) {
        if (h.holding) { if (!(R.player && R.player.stow(h))) R.drop(h); }
        else if (R.player && R.player.take(h)) { /* off your kit */ }
        else {
          const w = WEAP.find(w => !w.held && !w.holstered && w.g.position.distanceTo(s.pos) < .17);
          if (w) { h.holding = w; w.held = h; w.free = false; if (!w.stuck) (w === gun ? sfx.rack() : sfx.draw()); haptic(h, .4, 40); }
          else { const n = nearestGuy(s.pos, .1); if (n) { n.g.grab(n.n.point); h.grabbed = n.g; haptic(h, .6, 50); } }
        }
      }
      if (up && h.grabbed) { h.grabbed.fling(h.throwV || h.vel); h.grabbed.release(); h.grabbed = null; }
      if (h.grabbed) h.grabbed.moveGrab(s.pos.clone());
      pose(h, Math.max(s.squeeze, h.holding ? 1 : 0, s.trigger * .6) * (R.player ? R.player.curlLimit(h) : 1), h.holding && /^(gun|stake|spawner)$/.test(h.holding.kind), s.trigger, h.holding ? null : makeSolid(h), dt);
      h.g.visible = true;
      // punch: an empty hand moving fast into him
      if (!h.holding && !h.grabbed && h.punchT <= 0) {
        const sp = h.vel.length();
        if (sp > 1.5) {
          const knuck = tv.set(h.side * -.02, -.055, -.01).applyQuaternion(h.g.quaternion).add(h.g.position);
          const n = nearestGuy(knuck, .05);
          if (n) {
            const dir = h.vel.clone().normalize();
            n.g.hit(n.n.point, n.n.n, dir, { kind: 'punch', power: THREE.MathUtils.clamp(sp / 3.2, .5, 2.2) });
            h.punchT = .28; haptic(h, Math.min(1, sp / 4), 70);
          }
        }
      }
      // buttons
      if (pressed(h, 'a')) {
        if (h.holding === spawner && R.sandbox) { spawner.label(R.sandbox.next()); haptic(h, .3, 25); sfx.clink(.2); }   // next thing to make
        else if (h.holding === gun && R.player) R.player.magRelease(h);   // holding the gun: A drops the magazine
        else summon(h.i === 1 ? gun : knife, h);
      }
      const menuOpen = R.menu && R.menu.open && h.i === 1;
      // the stake launcher: one stake, then the air recharges
      if (h.holding === stakeL && pressed(h, 'trigger') && stakeL.cool <= 0 && !menuOpen && R.stakes) {
        const at = stakeL.muzzle.getWorldPosition(new V3()), dir = new V3(0, 0, -1).applyQuaternion(stakeL.g.getWorldQuaternion(new Q4()));
        R.stakes.fire(at, dir); stakeL.cool = 1.1; stakeL.kick = 1; stakeL.loaded.visible = false;
        sfx.thud(1); sfx.rack(); haptic(h, 1, 120);
      }
      // the spawn gun: whatever it's set to, where it's pointing
      if (h.holding === spawner && R.sandbox) {
        const at = spawner.muzzle.getWorldPosition(new V3()), dir = new V3(0, 0, -1).applyQuaternion(spawner.g.getWorldQuaternion(new Q4()));
        const p = R.sandbox.aim(at, dir);
        spawner.ring.visible = !!p && !menuOpen; if (p) spawner.ring.position.copy(p).add(new V3(0, .01, 0));
        if (p && pressed(h, 'trigger') && spawner.cool <= 0 && !menuOpen) { R.sandbox.spawnAt(p, h.g.position); spawner.cool = .3; haptic(h, .6, 50); }
      }
      if (h.i === 1 && pressed(h, 'b')) o.slow();
      if (h.i === 0 && pressed(h, 'menu') && R.menu) R.menu.toggle();
      if (h.i === 0 && pressed(h, 'b')) { o.reset(); for (const w of WEAP) if (!w.held) home(w); R.player && R.player.reset(); }
    }
    // weapons
    if (!spawner.held) spawner.ring.visible = false;
    if (stakeL.cool <= 0 && !stakeL.loaded.visible) { stakeL.loaded.visible = true; sfx.clink(.4); }
    for (const w of WEAP) {
      w.cool -= dt;
      if (w.holstered && !w.held) continue;   // on your belt: the body moves it
      if (w.stuckIn && !w.held) {
        const b = w.stuckIn.b, m = new THREE.Matrix4().compose(new V3(b.position.x, b.position.y, b.position.z), new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w), new V3(1, 1, 1)).multiply(w.stuckIn.rel);
        m.decompose(w.g.position, w.g.quaternion, new V3());
      } else if (w.held) {
        const hg = w.held.g, H = HOLD[w.kind];   // it sits in the physical hand
        w.g.quaternion.copy(hg.quaternion).multiply(H.q);
        w.g.position.copy(H.p).applyQuaternion(hg.quaternion).add(hg.position);
        if (R.player) { w.g.updateMatrixWorld(true); R.player.wobble(w, w.held); }
      } else if (w.free) {   // dropped or thrown: falls, bounces, comes to rest
        w.v.y -= 9.8 * dt; w.g.position.addScaledVector(w.v, dt);
        const gy = Math.max(PH.groundY(w.g.position.x, w.g.position.z), Math.abs(w.g.position.x - table.position.x) < .45 && Math.abs(w.g.position.z - table.position.z) < .22 ? 1.0 : 0) + .02;
        if (w.g.position.y < gy) { w.g.position.y = gy; if (w.v.y < -1) sfx.clink(Math.abs(w.v.y)); w.v.y *= -.25; w.v.x *= .6; w.v.z *= .6; if (w.v.lengthSq() < .01) w.free = false; }
        for (const ax of ['x', 'z']) if (Math.abs(w.g.position[ax]) > ROOM - .05) { w.g.position[ax] = Math.sign(w.g.position[ax]) * (ROOM - .05); w.v[ax] *= -.3; }
      }
      w.g.updateMatrixWorld(true);
    }
    // gun: trigger fires along the barrel
    if (gun.held) {
      const h = gun.held;
      if (pressed(h, 'trigger') && gun.cool <= 0 && !(R.menu && R.menu.open && h.i === 1)) {
        const at = gun.muzzle.getWorldPosition(new V3()), dir = new V3(0, 0, -1).applyQuaternion(gun.g.getWorldQuaternion(tq));
        if (R.player && !R.player.fire()) { gun.cool = .15; haptic(h, .15, 20); }   // click: empty
        else {
        sfx.shot(); gun.cool = .12; gun.kick = 1; haptic(h, 1, 80);
        if (!(R.player && R.player.selfShot(at, dir, h) !== null)) o.shootRay(at, dir);
        // the spent case flies out of the ejection port, up and to the right
        { const gq = gun.g.getWorldQuaternion(new Q4()), port = new V3(.014, .049, -.05).applyQuaternion(gq).add(gun.g.getWorldPosition(new V3()));
          const ev = new V3(rnd(1.6, 2.4), rnd(1.2, 2), rnd(.2, .8)).applyQuaternion(gq).add(h.vel); o.gore.casing(port, ev); }
        gun.flash.material.opacity = 1; gun.light.intensity = 4; gun.flash.rotation.z = rnd(0, 6);
        }
      }
    }
    gun.kick *= Math.exp(-dt * 18); gun.flash.material.opacity *= Math.exp(-dt * 40); gun.light.intensity *= Math.exp(-dt * 40);
    if (gun.held && gun.kick > .01) { gun.g.rotateX(gun.kick * .35); gun.g.translateZ(gun.kick * .03); }
    // knife: the blade slices when swung, stabs when thrust point first (and stays in), and sticks if thrown tip-first
    if (knife.held || knife.free || knife.stuck) {
      const b0 = knife.base.getWorldPosition(new V3()), t1 = knife.tip.getWorldPosition(new V3());
      if (R.turnedNow) { knife.lastTip.copy(t1); R.turnedNow = false; }
      const tipV = t1.clone().sub(knife.lastTip).divideScalar(Math.max(dt, 1e-3)); knife.lastTip.copy(t1);
      const bladeDir = t1.clone().sub(b0), bl = bladeDir.length(); bladeDir.normalize();
      const sp = tipV.length(), edge = new V3(1, 0, 0).applyQuaternion(knife.g.getWorldQuaternion(tq));
      if (knife.stuck) {
        const st = knife.stuck, g = st.g, E = g.pinWorld(st.pin);
        if (!g.PINS.includes(st.pin)) { knife.stuck = null; knife.stuckIn = null; }   // he was reset or the part went away
        else if (knife.held) {
          // the stab point slides along the blade; pulled sideways or up, the blade drags him by it
          const s0 = E.clone().sub(b0).dot(bladeDir), on = b0.clone().addScaledVector(bladeDir, THREE.MathUtils.clamp(s0, 0, bl)), lat = E.clone().sub(on);
          if (s0 > bl - .004) {   // drawn back out along its own line
            g.unstab(st.pin, null); knife.stuck = null; knife.stuckIn = null; knife.cool = .35; haptic(knife.held, .5, 40);
          } else if (lat.length() > .085) {   // wrenched sideways: it tears out
            g.unstab(st.pin, { dir: lat.clone().normalize().negate(), n: bladeDir.clone().negate() }); knife.stuck = null; knife.stuckIn = null; knife.cool = .35; knife.bloody = 1; haptic(knife.held, 1, 120);
          } else {
            g.movePin(st.pin, on, dt);
            if (knife.held.gp) haptic(knife.held, Math.min(1, lat.length() * 14), 16);
            st.t += dt; if (st.t > .25 && Math.random() < dt * 3) o.blood.emit && o.blood.emit(E, bladeDir.clone().negate().multiplyScalar(.4), .004);
          }
        }
      } else if (knife.cool <= 0 && sp > 1.1 && sp < 14) {   // faster than any real swing = a teleport or a snap turn, not a stroke
        const skins = o.guys().map(g => g.skin);
        const ray = new THREE.Raycaster(b0, bladeDir, 0, bl);
        let h = ray.intersectObjects(skins, false)[0];
        if (!h) { const back = t1.clone().addScaledVector(tipV, -dt); const d = t1.clone().sub(back), L2 = d.length(); if (L2 > 1e-4) h = new THREE.Raycaster(back, d.normalize(), 0, L2).intersectObjects(skins, false)[0]; }
        if (h) {
          const g = h.object.userData.guy, along = tipV.dot(bladeDir) / sp;
          if (along > .7) {
            // point first: a stab. It goes in as far as the thrust carried it and stays in
            const power = THREE.MathUtils.clamp(sp / 3, .6, 1.6);
            const pin = g.stab(h.point, bladeDir.clone(), { vert: h.face.a, edge, power, force: knife.held ? 650 : 0 });
            knife.stuck = { g, pin, t: 0 }; knife.cool = .2; knife.bloody = 1;
            if (!knife.held) {   // thrown: it sticks in him and rides along with that part
              const b = pin.b, bm = new THREE.Matrix4().compose(new V3(b.position.x, b.position.y, b.position.z), new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w), new V3(1, 1, 1));
              knife.g.position.addScaledVector(bladeDir, Math.min(.06, sp * .01)); knife.g.updateMatrixWorld(true);
              knife.stuckIn = { b, rel: bm.invert().multiply(knife.g.matrixWorld) };
              knife.free = false; knife.v.set(0, 0, 0);
              const ib = new CANNON.Vec3(bladeDir.x * sp * .25, bladeDir.y * sp * .25, bladeDir.z * sp * .25); b.applyImpulse(ib, new CANNON.Vec3(0, 0, 0));
            }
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
        } else if (knife.held && sp > 3.2 && (knife.swishT || 0) <= 0) { sfx.swish(sp); knife.swishT = .3; }   // through the air
      }
      knife.swishT = (knife.swishT || 0) - dt;
      // a stuck knife that is let go stays in him
      if (knife.stuck && !knife.held && !knife.stuckIn) {
        const b = knife.stuck.pin.b, bm = new THREE.Matrix4().compose(new V3(b.position.x, b.position.y, b.position.z), new Q4(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w), new V3(1, 1, 1));
        knife.g.updateMatrixWorld(true); knife.stuckIn = { b, rel: bm.invert().multiply(knife.g.matrixWorld) }; knife.free = false; knife.v.set(0, 0, 0);
        knife.stuck.pin.kin.position.copy(knife.stuck.pin.kin.position); knife.stuck.g.movePin(knife.stuck.pin, knife.stuck.g.pinWorld(knife.stuck.pin), 0);
        knife.stuck.pin.con.equations.forEach(e => { e.maxForce = 0; e.minForce = 0; });   // no hand on it: no pull
      }
      if (knife.stuck && knife.held && knife.stuckIn) { knife.stuckIn = null; knife.stuck.pin.con.equations.forEach(e => { e.maxForce = 650; e.minForce = -650; }); }
    }
    if (knife.bloody > 0) { knife.bloody -= dt * .02; knife.blade.material = knife.bloody > .05 ? bloodySteel : knife.bladeMat; }
    R.player && R.player.update(dt, sdt);
    R.menu && R.menu.update(dt);
  };
  // pistol and knife back in their places on you (out of your hands, out of anyone)
  R.restock = () => {
    for (const w of WEAP) {
      for (const h of R.hands) if (h.holding === w) h.holding = null;
      if (w.stuck) { w.stuck.g.unstab(w.stuck.pin, null, true); w.stuck = null; } w.stuckIn = null;
      w.held = null; w.free = false; w.holstered = true;
    }
  };
  const bloodySteel = new THREE.MeshStandardMaterial({ color: 0x5a0a0e, metalness: .7, roughness: .25, side: THREE.DoubleSide, envMap: R.envT });
  function summon(w, h) { giveHand(h, w); w === gun ? sfx.rack() : sfx.draw(); }
  function giveHand(h, w) {
    for (const x of R.hands) if (x.holding === w) x.holding = null;
    if (h.holding && h.holding !== w) R.drop(h);
    h.holding = w; w.held = h; w.free = false; w.holstered = false; haptic(h, .5, 40);
  }
  // let go of whatever is in the hand (thrown at the hand's speed)
  R.drop = h => {
    const w = h.holding; if (!w) return;
    if (w.item) return R.player.drop(h);
    h.holding = null; w.held = null; w.free = true; w.v.copy(h.throwV || h.vel);
  };
  R.giveHand = giveHand; R.haptic = haptic;
  R.toHand = kind => { const w = WEAP.find(x => x.kind === kind); if (w) summon(w, R.hands[1]); };
  R.gun = gun; R.knife = knife;
  return R;
}
