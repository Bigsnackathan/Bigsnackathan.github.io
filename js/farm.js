/* FARMLAND, after BRUTALISTICK VR's Farmland level, in real metres (1 unit = 1 m).
   Built from the game's official screenshots: a dirt yard in an orange desert basin at sunset, ringed by dunes;
   a tall two-tone grain silo with a ring catwalk (radial grating, railing with small lamps on the posts) reached by
   a steel stair, a catwalk bridge climbing from that ring to the ring of a second, taller silo; a long flat-roofed
   concrete barn with window openings along the alley it shares with the silos, ladders up its wall, and a few
   wooden steps at its door. Everything solid is solid for the ragdolls too.
   Static geometry is merged by material, so the whole map is a few dozen draw calls (it has to run on a Quest). */
function buildFarm(scene, PH, renderer) {
  const V3 = THREE.Vector3, M4 = THREE.Matrix4, rnd = (a, b) => a + Math.random() * (b - a);
  const out = { lamps: [] };

  /* ---------- textures ---------- */
  function canvasTex(size, draw, rep) {
    const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
    if (rep) t.repeat.set(rep[0], rep[1]);
    return t;
  }
  const noise = (g, n, a, s0, s1) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${Math.random() * a})`; const s = rnd(s0, s1); g.fillRect(Math.random() * g.canvas.width, Math.random() * g.canvas.height, s, s); } };
  const sandT = canvasTex(512, (g, S) => { g.fillStyle = '#b8794a'; g.fillRect(0, 0, S, S); noise(g, 14000, .08, 1, 3);
    for (let i = 0; i < 40; i++) { const x = rnd(0, S), y = rnd(0, S), r = rnd(20, 80), gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(70,30,10,.08)'); gr.addColorStop(1, 'rgba(70,30,10,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); } }, [60, 60]);
  const concT = canvasTex(512, (g, S) => { g.fillStyle = '#857567'; g.fillRect(0, 0, S, S); noise(g, 12000, .06, 1, 3);
    for (let i = 0; i < 26; i++) { const x = rnd(0, S), y = rnd(0, S), r = rnd(30, 110), gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(40,25,15,.07)'); gr.addColorStop(1, 'rgba(40,25,15,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
    g.fillStyle = 'rgba(40,25,15,.25)'; g.fillRect(0, S - 3, S, 3); }, [1, 1]);   // weathered concrete, a faint pour line
  const plankT = canvasTex(256, (g, S) => { g.fillStyle = '#86603d'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 32) { g.fillStyle = `rgba(0,0,0,${rnd(.05, .18)})`; g.fillRect(0, y, S, 32); g.fillStyle = 'rgba(30,15,5,.6)'; g.fillRect(0, y, S, 2); }
    noise(g, 3000, .08, 1, 2); }, [1, 1]);
  // grating: dark steel slats with gaps you can see through
  const grateT = canvasTex(128, (g, S) => { g.clearRect(0, 0, S, S); g.fillStyle = '#3b3631';
    for (let x = 0; x < S; x += 16) g.fillRect(x, 0, 10, S); g.fillRect(0, 0, S, 6); g.fillRect(0, S - 6, S, 6); }, [1, 1]);
  const hayT = canvasTex(128, (g, S) => { g.fillStyle = '#c9a24e'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 500; i++) { g.strokeStyle = `rgba(${Math.random() < .5 ? '90,60,10' : '255,230,150'},${rnd(.15, .4)})`; g.beginPath(); const x = rnd(0, S), y = rnd(0, S); g.moveTo(x, y); g.lineTo(x + rnd(-14, 14), y + rnd(-4, 4)); g.stroke(); } }, [1, 1]);

  const MAT = {
    sand: new THREE.MeshStandardMaterial({ map: sandT, roughness: 1 }),
    siloTop: new THREE.MeshStandardMaterial({ color: 0xb09880, roughness: .8 }),
    siloLow: new THREE.MeshStandardMaterial({ color: 0x6c645b, roughness: .85 }),
    tin: new THREE.MeshStandardMaterial({ color: 0x9a9c9c, roughness: .45, metalness: .6 }),
    water: new THREE.MeshStandardMaterial({ color: 0x3c4a44, roughness: .08, metalness: .1 }),
    siloRoof: new THREE.MeshStandardMaterial({ color: 0x9a8876, roughness: .7, metalness: .2 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x3e3833, roughness: .55, metalness: .45 }),
    grate: new THREE.MeshStandardMaterial({ map: grateT, alphaTest: .5, side: THREE.DoubleSide, roughness: .6, metalness: .4 }),
    conc: new THREE.MeshStandardMaterial({ map: concT, roughness: .95 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x35302c, roughness: .9 }),
    floor: new THREE.MeshStandardMaterial({ color: 0x8a5a36, roughness: .95 }),
    wood: new THREE.MeshStandardMaterial({ map: plankT, roughness: .85 }),
    hay: new THREE.MeshStandardMaterial({ map: hayT, roughness: 1 }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xfff0c8 }),
  };

  /* ---------- static geometry, merged by material ---------- */
  const bins = new Map();
  const tq = new THREE.Quaternion(), te = new THREE.Euler();
  function mtx(x, y, z, rx, ry, rz, sx, sy, sz) {
    te.set(rx || 0, ry || 0, rz || 0, 'YXZ'); tq.setFromEuler(te);
    return new M4().compose(new V3(x, y, z), tq, new V3(sx || 1, sy || 1, sz || 1));
  }
  function put(geo, mat, m4, opt) {
    const key = mat.uuid + (opt && opt.noShadow ? 'n' : '');
    if (!bins.has(key)) bins.set(key, { mat, list: [], noShadow: opt && opt.noShadow });
    bins.get(key).list.push({ geo: geo.index ? geo.toNonIndexed() : geo, m4 });
  }
  function flush() {
    for (const { mat, list, noShadow } of bins.values()) {
      let n = 0; for (const { geo } of list) n += geo.attributes.position.count;
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
      let o = 0; const v = new V3(), nm = new THREE.Matrix3();
      for (const { geo, m4 } of list) {
        nm.getNormalMatrix(m4);
        const p = geo.attributes.position, q = geo.attributes.normal, u = geo.attributes.uv;
        for (let i = 0; i < p.count; i++, o++) {
          v.fromBufferAttribute(p, i).applyMatrix4(m4); P[o * 3] = v.x; P[o * 3 + 1] = v.y; P[o * 3 + 2] = v.z;
          v.fromBufferAttribute(q, i).applyMatrix3(nm).normalize(); N[o * 3] = v.x; N[o * 3 + 1] = v.y; N[o * 3 + 2] = v.z;
          if (u) { U[o * 2] = u.getX(i); U[o * 2 + 1] = u.getY(i); }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
      const m = new THREE.Mesh(g, mat); m.castShadow = !noShadow; m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m);
    }
    bins.clear();
  }
  // a box with world-scaled UVs (texture tiles at `tile` metres instead of stretching)
  function boxGeo(w, h, d, tile) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (tile) {
      const uv = g.attributes.uv, nrm = g.attributes.normal, pos = g.attributes.position;
      for (let i = 0; i < uv.count; i++) {
        const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i)), x = pos.getX(i) + w / 2, y = pos.getY(i) + h / 2, z = pos.getZ(i) + d / 2;
        if (ny > .5) uv.setXY(i, x / tile, z / tile); else if (nx > .5) uv.setXY(i, z / tile, y / tile); else uv.setXY(i, x / tile, y / tile);
      }
    }
    return g;
  }
  // a solid axis-aligned block: visual + physics. (x, z) centre, y0 underside
  function block(x, y0, z, w, h, d, mat, tile, pmat) { put(boxGeo(w, h, d, tile), mat, mtx(x, y0 + h / 2, z)); PH.solid(x, y0, z, w, h, d, pmat); }
  // a beam between two points (visual, optionally solid)
  function beam(a, b, w, h, mat, solid, tile) {
    const d = b.clone().sub(a), L = d.length(), mid = a.clone().add(b).multiplyScalar(.5);
    // keep the beam's width horizontal (no roll), whatever its slope
    const dir = d.normalize(), yaw = Math.atan2(dir.x, dir.z), pitch = -Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    const m4 = new M4().compose(mid, q, new V3(1, 1, 1));
    put(boxGeo(w, h, L, tile), mat, m4);
    if (solid) PH.solidM(w, h, L, m4, solid);
    return m4;
  }

  /* ---------- sky, sun haze and the dunes ---------- */
  const SUN = new V3(-.62, .2, .76).normalize();   // low, warm, behind the player's right shoulder at the start
  out.sunDir = SUN;
  {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { sun: { value: SUN } },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize((modelMatrix * vec4(position, 0.)).xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position.z = gl_Position.w; }',
      fragmentShader: `uniform vec3 sun; varying vec3 vD;
        void main(){ vec3 d = normalize(vD); float h = d.y;
          vec3 hor = vec3(.95, .64, .45), mid = vec3(.93, .74, .6), zen = vec3(.78, .7, .7);
          vec3 c = mix(hor, mid, smoothstep(0., .18, h)); c = mix(c, zen, smoothstep(.18, .8, h));
          float s = max(dot(d, sun), 0.);
          c += vec3(1., .8, .55) * pow(s, 400.) * 2. + vec3(1., .66, .4) * pow(s, 12.) * .35 + vec3(1., .6, .35) * pow(s, 3.) * .12;
          c = mix(c, vec3(.86, .52, .33), smoothstep(.0, -.08, h));
          gl_FragColor = vec4(c, 1.); }`,
    }));
    sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);
    out.sky = sky;
  }
  // ground: one big sand plane out to the dunes
  { const g = new THREE.PlaneGeometry(240, 240); g.rotateX(-Math.PI / 2); put(g, MAT.sand, new M4(), { noShadow: true }); }
  // the dunes: a ring of smooth sand hills from 40 m out, rising to ~30 m
  {
    const A = 96, Rn = 26, R0 = 38, R1 = 420, pos = [], col = [], idx = [];
    const hgt = (r, a) => {
      const u = THREE.MathUtils.smoothstep(r, R0, R0 + 45);
      const n = Math.sin(a * 3 + 1.3) * .5 + Math.sin(a * 7 + r * .02) * .3 + Math.sin(a * 13 - r * .035) * .18 + Math.sin(r * .05 + a * 2) * .35;
      return u * (10 + 14 * (n + 1)) * (1 - THREE.MathUtils.smoothstep(r, 250, R1) * .3);
    };
    for (let j = 0; j <= Rn; j++) {
      const r = R0 + (R1 - R0) * Math.pow(j / Rn, 1.8);
      for (let i = 0; i < A; i++) {
        const a = i / A * Math.PI * 2, y = hgt(r, a) - .05;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        const k = THREE.MathUtils.clamp(y / 34, 0, 1);
        col.push(.82 + .1 * k, .45 + .14 * k, .22 + .08 * k);
      }
    }
    for (let j = 0; j < Rn; j++) for (let i = 0; i < A; i++) { const a = j * A + i, b = j * A + (i + 1) % A, c = a + A, d = b + A; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })); m.receiveShadow = false; scene.add(m);
  }

  /* ---------- silos with a ring catwalk ---------- */
  // openings: [angle (rad, 0 = +x, counter-clockwise seen from above toward -z... i.e. atan2(-dz, dx)), half-width (rad)]
  function silo(cx, cz, r, h, band, ringY, ringW, openings) {
    put(new THREE.CylinderGeometry(r, r, band, 40, 1, true), MAT.siloLow, mtx(cx, band / 2, cz));
    put(new THREE.CylinderGeometry(r, r, h - band, 40, 1, true), MAT.siloTop, mtx(cx, band + (h - band) / 2, cz));
    put(new THREE.ConeGeometry(r * 1.03, r * .45, 40), MAT.siloRoof, mtx(cx, h + r * .225, cz));
    // seam bands
    for (const y of [band, band + (h - band) * .5, h - .1]) put(new THREE.TorusGeometry(r + .01, .03, 4, 40), MAT.steel, mtx(cx, y, cz, Math.PI / 2, 0, 0));
    PH.cylinder(cx, 0, cz, r, h + r * .2);
    // the ring: radial grating on an outer steel rim, braced under the deck
    const R2 = r + ringW, seg = 48;
    {
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * Math.PI * 2;
        for (const [rr, v] of [[r, 0], [R2, 1]]) { pos.push(Math.cos(a) * rr, 0, -Math.sin(a) * rr); uv.push(i * 1.2, v); }
      }
      for (let i = 0; i < seg; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      grateT.repeat.set(1, 1); put(g, MAT.grate, mtx(cx, ringY, cz));
    }
    put(new THREE.CylinderGeometry(R2, R2, .14, 48, 1, true), MAT.steel, mtx(cx, ringY - .05, cz));   // outer rim
    const N = 24;
    for (let i = 0; i < N; i++) {   // deck physics (tangent slabs) and radial joists + diagonal braces under it
      const a = (i + .5) / N * Math.PI * 2, ca = Math.cos(a), sa = -Math.sin(a), rm = (r + R2) / 2;
      const L = 2 * R2 * Math.sin(Math.PI / N) + .06;
      PH.solidM(L, .08, ringW + .02, mtx(cx + ca * rm, ringY - .04, cz + sa * rm, 0, Math.atan2(ca, sa), 0), 'concrete');
      if (i % 2 === 0) {
        const a2 = i / N * Math.PI * 2, c2 = Math.cos(a2), s2 = -Math.sin(a2);
        beam(new V3(cx + c2 * r, ringY - .1, cz + s2 * r), new V3(cx + c2 * R2, ringY - .1, cz + s2 * R2), .06, .12, MAT.steel);
        beam(new V3(cx + c2 * r, ringY - 1.3, cz + s2 * r), new V3(cx + c2 * (R2 - .1), ringY - .14, cz + s2 * (R2 - .1)), .05, .05, MAT.steel);
      }
    }
    // railing: posts with small lamps, a top rail and a mid rail, open where stairs and bridges arrive
    const open = a => openings.some(([o, w]) => Math.abs(Math.atan2(Math.sin(a - o), Math.cos(a - o))) < w);
    const P = 40;
    for (let i = 0; i < P; i++) {
      const a = i / P * Math.PI * 2, a1 = (i + 1) / P * Math.PI * 2;
      const p0 = new V3(cx + Math.cos(a) * (R2 - .04), 0, cz - Math.sin(a) * (R2 - .04)), p1 = new V3(cx + Math.cos(a1) * (R2 - .04), 0, cz - Math.sin(a1) * (R2 - .04));
      if (!open(a)) {
        put(new THREE.BoxGeometry(.045, 1.05, .045), MAT.steel, mtx(p0.x, ringY + .525, p0.z));
        if (i % 2 === 0) { const l = new THREE.SphereGeometry(.028, 6, 4); put(l, MAT.lamp, mtx(p0.x, ringY + 1.1, p0.z), { noShadow: true }); out.lamps.push(new V3(p0.x, ringY + 1.1, p0.z)); }
      }
      if (!open(a) && !open(a1)) {
        for (const y of [1.05, .55]) beam(p0.clone().setY(ringY + y), p1.clone().setY(ringY + y), .045, .045, MAT.steel);
        PH.solidM(p0.distanceTo(p1) + .02, 1.05, .05, mtx((p0.x + p1.x) / 2, ringY + .55, (p0.z + p1.z) / 2, 0, Math.atan2(p1.x - p0.x, p1.z - p0.z) + Math.PI / 2, 0), 'concrete');
      }
    }
  }
  // stairs: bottom (x0, z0) at the ground to top (x1, z1) at height H; steps, stringers, handrails
  function stairs(a, b, width, mat, rails) {
    const d = b.clone().sub(a), run = Math.hypot(d.x, d.z), H = d.y, n = Math.max(2, Math.round(H / .19)), yaw = Math.atan2(d.x, d.z);
    const side = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, p = a.clone().lerp(b, t);
      put(boxGeo(width, .05, run / n + .04, 0), mat, mtx(p.x, a.y + H * (i + 1) / n - .025, p.z, 0, yaw, 0));
    }
    for (const s of [-1, 1]) {
      const o = side.clone().multiplyScalar(s * (width / 2 + .03));
      beam(a.clone().add(o).setY(a.y - .05), b.clone().add(o).setY(b.y - .05), .05, .22, MAT.steel);
      if (rails) {
        beam(a.clone().add(o).setY(a.y + 1), b.clone().add(o).setY(b.y + 1), .045, .045, MAT.steel, 'concrete');
        for (let i = 0; i <= 4; i++) { const p = a.clone().lerp(b, i / 4).add(o); put(new THREE.BoxGeometry(.04, 1, .04), MAT.steel, mtx(p.x, p.y + .5, p.z)); }
      }
    }
    // walking surface for the ragdolls: one smooth ramp under the step noses
    const m4 = beam(a.clone().setY(a.y - .03), b.clone().setY(b.y - .03), width, .06, MAT.steel, 'concrete');
    return m4;
  }
  /* a spiral stair that winds once round the outside of a silo, just clear of its catwalk, from the yard up to a
     short level landing beside the catwalk. Treads are wedges on a steel stringer, rails on both sides,
     posts down to the ground; for the ragdolls it is a chain of short sloped planks. */
  function spiralStairs(cx, cz, r0, r1, H, a0, a1) {
    const land = .3, aTop = a1 - land, rm = (r0 + r1) / 2, steps = Math.round(H / .19);
    const at = (a, r, y) => new V3(cx + Math.cos(a) * r, y, cz - Math.sin(a) * r);
    const yAt = a => a >= aTop ? H : H * (a - a0) / (aTop - a0);
    for (let i = 0; i < steps; i++) {   // treads (wedges as tapered boxes)
      const a = a0 + (aTop - a0) * (i + .5) / steps, da = (aTop - a0) / steps, y = H * (i + 1) / steps;
      const w = rm * da + .05, g = new THREE.BoxGeometry(r1 - r0, .05, w);
      put(g, MAT.grate, mtx(cx + Math.cos(a) * rm, y - .025, cz - Math.sin(a) * rm, 0, a, 0));
    }
    { const g = new THREE.BoxGeometry(r1 - r0, .05, rm * land); const a = (aTop + a1) / 2; put(g, MAT.grate, mtx(cx + Math.cos(a) * rm, H - .025, cz - Math.sin(a) * rm, 0, a, 0)); }
    const N = 40;
    for (let i = 0; i < N; i++) {
      const aa = a0 + (a1 - a0) * i / N, ab = a0 + (a1 - a0) * (i + 1) / N, ya = yAt(aa), yb = yAt(ab);
      // walking surface
      const p = at(aa, rm, ya - .04), q = at(ab, rm, yb - .04), d = q.clone().sub(p);
      const yaw = Math.atan2(d.x, d.z), pitch = -Math.asin(d.y / d.length());
      PH.solidM(r1 - r0, .06, d.length() + .06, new M4().compose(p.clone().add(q).multiplyScalar(.5), new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')), new V3(1, 1, 1)), 'concrete');
      // stringers, rails (the inner one stops at the landing, where it opens onto the catwalk)
      for (const [r, inner] of [[r0 + .02, 1], [r1 - .02, 0]]) {
        beam(at(aa, r, ya - .12), at(ab, r, yb - .12), .05, .18, MAT.steel);
        if (inner && aa >= aTop - .02) continue;
        for (const y of [1.0, .5]) beam(at(aa, r, ya + y), at(ab, r, yb + y), .04, .04, MAT.steel, y === 1 ? 'concrete' : false);
        if (i % 2 === 0) put(new THREE.BoxGeometry(.04, 1, .04), MAT.steel, mtx(...at(aa, r, ya + .5).toArray()));
        if (i % 4 === 0 && !inner) { put(new THREE.SphereGeometry(.028, 6, 4), MAT.lamp, mtx(...at(aa, r, ya + 1.05).toArray()), { noShadow: true }); }
      }
      if (i % 4 === 2 && ya > .4) { const b = at(aa, r1 - .1, 0); put(new THREE.BoxGeometry(.07, ya - .1, .07), MAT.steel, mtx(b.x, (ya - .1) / 2, b.z)); }   // support posts
    }
  }
  function bridge(a, b, width) {
    const d = b.clone().sub(a), L = d.length(), yaw = Math.atan2(d.x, d.z), side = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
    beam(a, b, width, .06, MAT.grate, 'concrete', .3);
    for (const s of [-1, 1]) {
      const o = side.clone().multiplyScalar(s * width / 2);
      beam(a.clone().add(o).setY(a.y - .12), b.clone().add(o).setY(b.y - .12), .06, .2, MAT.steel);   // stringer
      beam(a.clone().add(o).setY(a.y + 1.05), b.clone().add(o).setY(b.y + 1.05), .045, .045, MAT.steel, 'concrete');
      beam(a.clone().add(o).setY(a.y + .55), b.clone().add(o).setY(b.y + .55), .04, .04, MAT.steel);
      const n = Math.ceil(L / 1.1);
      for (let i = 0; i <= n; i++) {
        const p = a.clone().lerp(b, i / n).add(o);
        put(new THREE.BoxGeometry(.045, 1.05, .045), MAT.steel, mtx(p.x, p.y + .525, p.z));
        if (i % 2 === 0) { put(new THREE.SphereGeometry(.028, 6, 4), MAT.lamp, mtx(p.x, p.y + 1.1, p.z), { noShadow: true }); }
        // truss under the deck
        if (i < n) { const q = a.clone().lerp(b, (i + 1) / n).add(o); beam(p.clone().setY(p.y - .2), q.clone().setY(q.y - .75), .04, .04, MAT.steel); }
      }
    }
  }

  // Silo A: 2.6 m radius, 9.5 m tall, catwalk at 5 m; Silo B: 3 m radius, 13 m tall, catwalk at 8 m
  // the two silos stand in a row right beside the barn
  const A = { x: -6.75, z: -7.6, r: 2.6 }, B = { x: -6.75, z: -20.6, r: 3.0 };
  silo(A.x, A.z, A.r, 9.5, 4.2, 5, 1.3, [[-Math.PI / 2 - .13, .2], [Math.PI / 2, .16]]);
  silo(B.x, B.z, B.r, 13, 5.6, 7.5, 1.3, [[-Math.PI / 2, .15]]);
  // stair up to silo A's ring, along its west side
  spiralStairs(A.x, A.z, A.r + 1.35, A.r + 2.35, 5, -Math.PI / 2 - Math.PI * 2, -Math.PI / 2);
  // bridge from ring A (north edge) up to ring B (south edge)
  bridge(new V3(A.x, 5, A.z - A.r - 1.25), new V3(B.x, 7.5, B.z + B.r + 1.25), 1.15);

  /* ---------- the barn: concrete, flat roof, windows onto the alley ---------- */
  {
    const X0 = -1.4, X1 = 5.6, Z0 = -27, Z1 = -4, H = 3.4, T = .25;
    put(new THREE.PlaneGeometry(X1 - X0, Z1 - Z0).rotateX(-Math.PI / 2), MAT.floor, mtx((X0 + X1) / 2, .006, (Z0 + Z1) / 2), { noShadow: true });
    // a long wall along z with window openings: piers, sills and lintels
    function longWall(x, wins) {
      let z = Z0;
      const sill = 1.0, top = 2.15, ww = 1.6;
      for (const wz of wins.concat([Z1 + ww / 2])) {
        const a = wz - ww / 2;
        if (a > z + .01) block(x, 0, (z + a) / 2, T, H, a - z, MAT.conc, 2.5);
        if (wz < Z1) { block(x, 0, wz, T, sill, ww, MAT.conc, 2.5); block(x, top, wz, T, H - top, ww, MAT.conc, 2.5); }
        z = wz + ww / 2;
      }
    }
    const wins = []; for (let z = Z0 + 2.6; z < Z1 - 1.5; z += 3.1) wins.push(z);
    longWall(X0 + T / 2, wins);
    longWall(X1 - T / 2, wins.filter((_, i) => i % 2 === 1));
    block((X0 + X1) / 2, 0, Z0 + T / 2, X1 - X0, H, T, MAT.conc, 2.5);   // north end
    // south end: a wide door
    const D0 = .5, D1 = 3.7, DH = 2.8;
    block((X0 + D0) / 2, 0, Z1 - T / 2, D0 - X0, H, T, MAT.conc, 2.5);
    block((D1 + X1) / 2, 0, Z1 - T / 2, X1 - D1, H, T, MAT.conc, 2.5);
    block((D0 + D1) / 2, DH, Z1 - T / 2, D1 - D0, H - DH, T, MAT.conc, 2.5);
    // roof slab with an overhang, and its fascia
    block((X0 + X1) / 2, H, (Z0 + Z1) / 2, X1 - X0 + 1, .22, Z1 - Z0 + 1, MAT.roof, 0);
    // ladders up the alley wall to the roof
    for (const lz of [-9.7, -19]) {
      for (const s of [-1, 1]) put(new THREE.BoxGeometry(.05, H + .9, .05), MAT.steel, mtx(X0 - .12, (H + .9) / 2, lz + s * .22));
      for (let y = .3; y < H + .7; y += .3) put(new THREE.BoxGeometry(.03, .03, .44), MAT.steel, mtx(X0 - .12, y, lz));
    }
    // one inside, up to a hatch
    for (const s of [-1, 1]) put(new THREE.BoxGeometry(.05, H, .05), MAT.steel, mtx(X1 - .4, H / 2, -15 + s * .22));
    for (let y = .3; y < H; y += .3) put(new THREE.BoxGeometry(.44, .03, .03).rotateY(Math.PI / 2), MAT.steel, mtx(X1 - .4, y, -15));
    // wooden landing and steps at the door
    block((D0 + D1) / 2, 0, Z1 + .55, D1 - D0 + .6, .42, 1.1, MAT.wood, 1, 'wood');
    for (let i = 0; i < 2; i++) block((D0 + D1) / 2, 0, Z1 + 1.25 + i * .3, D1 - D0 - .2, .28 - i * .14, .3, MAT.wood, 1, 'wood');
    // inside: hay and crates
    for (const [x, z, n] of [[3.6, -24.6, 3], [4.4, -21.5, 2], [.4, -25.4, 2]]) for (let k = 0; k < n; k++) block(x, k * .45, z, 1.1, .45, .55, MAT.hay, 0, 'wood');
    for (const [x, z] of [[4.6, -12.2], [4.0, -7.6]]) block(x, 0, z, .8, .8, .8, MAT.wood, .8, 'wood');
  }

  /* ---------- the yard ---------- */
  // round bales lying on their sides, a stack of square bales, a water trough and crates; the middle stays open
  function roundBale(x, z, yaw) {
    put(new THREE.CylinderGeometry(.75, .75, 1.2, 20), MAT.hay, mtx(x, .75, z, 0, yaw, Math.PI / 2));
    PH.solidM(1.2, 1.3, 1.3, mtx(x, .65, z, 0, yaw, 0), 'wood');
  }
  roundBale(5.2, 2.6, .3); roundBale(6.1, 4.3, 1.1); roundBale(-4.2, 4.8, -.5);
  for (let k = 0; k < 3; k++) block(7.4, k * .45, -2.2, 1.1, .45, .55, MAT.hay, 0, 'wood');
  block(7.4, 0, -1.4, 1.1, .45, .55, MAT.hay, 0, 'wood');
  // galvanised water trough: four sides and a waterline
  { const x = -3.4, z = 2.6, w = .7, L = 2.2, h = .55, t = .04;
    for (const s of [-1, 1]) { block(x + s * (w / 2 - t / 2), 0, z, t, h, L, MAT.tin, 0, 'concrete'); block(x, 0, z + s * (L / 2 - t / 2), w, h, t, MAT.tin, 0, 'concrete'); }
    put(new THREE.PlaneGeometry(w - 2 * t, L - 2 * t).rotateX(-Math.PI / 2), MAT.water, mtx(x, h - .08, z), { noShadow: true }); }
  block(3.6, 0, -2.3, .75, .75, .75, MAT.wood, .75, 'wood'); block(4.3, 0, -2.6, .7, .7, .7, MAT.wood, .7, 'wood'); block(3.9, .75, -2.4, .6, .6, .6, MAT.wood, .6, 'wood');
  // a wooden fence round the yard at the edge of the play area
  {
    const E = 21.5;
    for (const [ax, s] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
      for (let t = -E; t <= E + .01; t += 2.5) {
        const x = ax === 'x' ? s * E : t, z = ax === 'x' ? t : s * E;
        put(new THREE.BoxGeometry(.12, 1.3, .12), MAT.wood, mtx(x, .65, z));
      }
      for (const y of [.5, 1.05]) put(boxGeo(ax === 'x' ? .06 : 2 * E, .12, ax === 'x' ? 2 * E : .06, 0), MAT.wood, mtx(ax === 'x' ? s * E : 0, y, ax === 'x' ? 0 : s * E));
    }
  }
  flush();

  out.spawn = [{ x: 0, z: .4, h: 0 }, { x: -1.5, z: .6, h: .5 }, { x: 1.5, z: .2, h: -.5 }, { x: 1.0, z: -1.2, h: 2.6 }, { x: -1.4, z: -1.4, h: 2.0 }];
  return out;
}
