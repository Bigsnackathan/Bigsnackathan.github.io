/* THE YARD, a walled medieval fighting yard in real metres (1 unit = 1 m), our own build in the spirit of
   Half Sword's castle arena, made from studying its official screenshots (no assets, heraldry or text copied):
   a sunlit courtyard of packed dirt and gravel inside tall limewashed rubble walls; all round, a covered timber
   gallery on brackets, with a railing, dark board walls and a shingle roof, and heraldic banners with dagged
   ends hung under the eaves; a square keep tower with a steep spire in one corner and a slim turret in another;
   iron-studded doors under little pent roofs; and in the middle the fighting pit, fenced with square posts,
   a thick top rail, a low rail and knee braces, shored from outside. Weeds along every wall and post.
   Static geometry is merged by material so it stays a few dozen draw calls (it has to run on a Quest). */
function buildArena(scene, PH, renderer) {
  const V3 = THREE.Vector3, M4 = THREE.Matrix4;
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;   // same yard every load
  const rnd = (a, b) => a + rand() * (b - a);
  const out = { lamps: [] };

  /* ---------- textures ---------- */
  function canvasTex(w, h, draw, opt) {
    const c = document.createElement('canvas'); c.width = w; c.height = h || w; draw(c.getContext('2d'), w, h || w);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
    if (opt && opt.clamp) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  }
  const noise = (g, n, a, s0, s1, W, H) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${rand() < .5 ? '0,0,0' : '255,255,255'},${rand() * a})`; const s = rnd(s0, s1); g.fillRect(rand() * W, rand() * H, s, s); } };
  const blot = (g, x, y, r, col, a) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };
  // wrap-around drawing so tiles meet without seams
  const wrap = (W, H, x, y, f) => { for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) f(x + dx, y + dy); };

  // packed dirt: grey-tan dust, scuffs, small stones with their own shadows (4 m a tile)
  const dirtT = canvasTex(1024, 1024, (g, S) => {
    g.fillStyle = '#76684f'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 70; i++) { const x = rand() * S, y = rand() * S, r = rnd(40, 180); wrap(S, S, x, y, (a, b) => blot(g, a, b, r, rand() < .5 ? '60,48,34' : '170,158,135', rnd(.06, .16))); }
    noise(g, 60000, .1, 1, 2.5, S, S);
    for (let i = 0; i < 3200; i++) {           // pebbles
      const x = rand() * S, y = rand() * S, rx = rnd(1.2, 4.5), ry = rx * rnd(.5, 1), a = rand() * Math.PI, v = rnd(.75, 1.25);
      const col = rand() < .35 ? [92 * v, 86 * v, 76 * v] : [140 * v, 131 * v, 114 * v];
      wrap(S, S, x, y, (px, py) => {
        g.fillStyle = 'rgba(40,30,20,.35)'; g.beginPath(); g.ellipse(px + 1.2, py + 1.5, rx, ry, a, 0, 7); g.fill();
        g.fillStyle = `rgb(${col.map(Math.round)})`; g.beginPath(); g.ellipse(px, py, rx, ry, a, 0, 7); g.fill();
        g.fillStyle = 'rgba(255,250,235,.25)'; g.beginPath(); g.ellipse(px - rx * .3, py - ry * .3, rx * .45, ry * .4, a, 0, 7); g.fill();
      });
    }
    g.strokeStyle = 'rgba(60,45,30,.18)'; g.lineWidth = 1.2;   // hairline cracks
    for (let i = 0; i < 40; i++) { let x = rand() * S, y = rand() * S; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += rnd(-22, 22); y += rnd(-22, 22); g.lineTo(x, y); } g.stroke(); }
  });
  dirtT.repeat.set(75, 75);

  // limewashed rubble wall: coursed stones under a worn lime render, grime and green-brown damp at the foot (5 m a tile)
  const wallT = canvasTex(1024, 1024, (g, S) => {
    g.fillStyle = '#8f846f'; g.fillRect(0, 0, S, S);
    // rubble: irregular rounded stones in rough courses, sizes and heights wandering
    let y = 0;
    while (y < S) {
      const h = rnd(30, 70); let x = -rnd(0, 80);
      while (x < S) {
        const w = rnd(40, 150), v = rnd(.86, 1.08), hh = h * rnd(.7, 1.05), cy = y + h / 2 + rnd(-6, 6);
        const c = [168 * v, 158 * v, 138 * v].map(Math.round);
        wrap(S, S, x + w / 2, cy, (px, py) => {
          g.fillStyle = 'rgba(60,48,34,.45)'; g.beginPath();
          for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2, r = .5 + rnd(-.07, .07); g.lineTo(px + Math.cos(a) * w * r + 2, py + Math.sin(a) * hh * r + 3); }
          g.fill();
          g.fillStyle = `rgb(${c})`; g.beginPath();
          for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2, r = .47 + rnd(-.07, .07); g.lineTo(px + Math.cos(a) * w * r, py + Math.sin(a) * hh * r); }
          g.fill();
          blot(g, px - w * .15, py - hh * .2, Math.min(w, hh) * .5, '235,228,210', .18);
        });
        x += w + rnd(2, 10);
      }
      y += h;
    }
    // lime render over most of it, leaving the stones showing where it has fallen off
    for (let i = 0; i < 140; i++) { const x = rand() * S, yy = rand() * S, r = rnd(60, 220); wrap(S, S, x, yy, (a, b) => blot(g, a, b, r, '186,178,160', rnd(.35, .75))); }
    noise(g, 50000, .07, 1, 3, S, S);
    for (let i = 0; i < 30; i++) {              // rain streaks
      const x = rand() * S, y0 = rand() * S * .6, L = rnd(80, 300), gr = g.createLinearGradient(0, y0, 0, y0 + L);
      gr.addColorStop(0, 'rgba(90,80,65,0)'); gr.addColorStop(.3, 'rgba(90,80,65,.09)'); gr.addColorStop(1, 'rgba(90,80,65,0)');
      g.fillStyle = gr; g.fillRect(x, y0, rnd(4, 18), L);
    }
    const gr = g.createLinearGradient(0, S, 0, S * .78);   // damp and dirt splashed up the foot
    gr.addColorStop(0, 'rgba(95,85,55,.55)'); gr.addColorStop(.35, 'rgba(110,100,70,.25)'); gr.addColorStop(1, 'rgba(110,100,70,0)');
    g.fillStyle = gr; g.fillRect(0, S * .78, S, S * .22);
  });
  // big dressed stones for the tower and the bench
  const ashlarT = canvasTex(512, 512, (g, S) => {
    g.fillStyle = '#4f483f'; g.fillRect(0, 0, S, S);
    for (let r = 0, y = 0; y < S; r++, y += 64) for (let x = (r % 2) * -60; x < S; x += 120) {
      const v = rnd(.8, 1.1); g.fillStyle = `rgb(${[150 * v, 141 * v, 124 * v].map(Math.round)})`; g.fillRect(x + 3, y + 3, 114, 58);
      blot(g, x + rnd(20, 100), y + rnd(15, 50), rnd(15, 40), '90,80,60', .2);
    }
    noise(g, 16000, .08, 1, 2, S, S);
  });
  // dark weathered boards of the gallery walls (vertical) — 2 m a tile
  const boardT = canvasTex(512, 512, (g, S) => {
    g.fillStyle = '#3f3226'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 32) {
      const v = rnd(.8, 1.2); g.fillStyle = `rgb(${[78 * v, 62 * v, 46 * v].map(Math.round)})`; g.fillRect(x + 2, 0, 28, S);
      for (let k = 0; k < 9; k++) { g.fillStyle = `rgba(${rand() < .5 ? '20,12,6' : '140,120,95'},${rnd(.08, .2)})`; g.fillRect(x + 3 + rand() * 24, 0, 1, S); }
      g.fillStyle = 'rgba(15,10,5,.7)'; g.fillRect(x, 0, 2, S);
    }
    noise(g, 12000, .08, 1, 2, S, S);
  });
  // weathered timber, grain along the beam (H) or up the post (V) — 1 m a tile
  function grain(vertical) {
    return canvasTex(256, 256, (g, S) => {
      g.fillStyle = '#6c5d4c'; g.fillRect(0, 0, S, S);
      for (let i = 0; i < 160; i++) {
        const p = rand() * S, a = rnd(.05, .22), w = rnd(.6, 2.2);
        g.fillStyle = `rgba(${rand() < .55 ? '40,28,16' : '200,185,160'},${a})`;
        if (vertical) g.fillRect(p, 0, w, S); else g.fillRect(0, p, S, w);
      }
      for (let i = 0; i < 6; i++) { const x = rand() * S, y = rand() * S; blot(g, x, y, rnd(5, 10), '45,30,18', .45); }
      noise(g, 6000, .07, 1, 2, S, S);
    });
  }
  const woodHT = grain(false), woodVT = grain(true);
  // shingles: overlapping rows, each one a little different, dark gaps (1.2 m a tile)
  const shingleT = canvasTex(512, 512, (g, S) => {
    g.fillStyle = '#25221f'; g.fillRect(0, 0, S, S);
    for (let r = 0, y = 0; y < S; r++, y += 32) for (let x = (r % 2) * -20; x < S; x += 40) {
      const v = rnd(.75, 1.2), w = rnd(34, 39); g.fillStyle = `rgb(${[86 * v, 80 * v, 74 * v].map(Math.round)})`; g.fillRect(x + 2, y, w, 30);
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + 2, y + 25, w, 5);
      g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(x + 3, y + 1, w - 2, 2);
    }
    noise(g, 10000, .08, 1, 2, S, S);
    for (let i = 0; i < 18; i++) blot(g, rand() * S, rand() * S, rnd(20, 60), '90,95,60', .12);   // a little moss
  });
  // planked, iron-studded door with two straps
  const doorT = canvasTex(256, 512, (g, W, H) => {
    g.fillStyle = '#3b2a1c'; g.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 42) { const v = rnd(.85, 1.15); g.fillStyle = `rgb(${[112 * v, 78 * v, 50 * v].map(Math.round)})`; g.fillRect(x + 2, 0, 39, H); }
    noise(g, 6000, .1, 1, 2, W, H);
    for (const y of [H * .22, H * .72]) { g.fillStyle = '#2a2724'; g.fillRect(0, y, W, 16); }
    g.fillStyle = '#1f1d1b';
    for (let y = 40; y < H; y += 52) for (let x = 21; x < W; x += 42) { g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill(); }
  }, { clamp: true });
  // grass and weed tufts (alpha cut-out)
  const grassT = canvasTex(256, 256, (g, S) => {
    g.clearRect(0, 0, S, S);
    for (let i = 0; i < 70; i++) {
      const x = rnd(20, S - 20), h = rnd(60, 230), bend = rnd(-40, 40), w = rnd(3, 7), v = rnd(.7, 1.2);
      g.fillStyle = rand() < .4 ? `rgb(${[150 * v, 140 * v, 80 * v].map(Math.round)})` : `rgb(${[78 * v, 104 * v, 44 * v].map(Math.round)})`;
      g.beginPath(); g.moveTo(x - w, S); g.quadraticCurveTo(x + bend * .3, S - h * .6, x + bend, S - h); g.quadraticCurveTo(x + bend * .3 + w * .5, S - h * .6, x + w, S); g.fill();
    }
  }, { clamp: true });
  // banners: our own simple heraldry, with dagged (tongued) lower ends cut out of the alpha
  function banner(draw) {
    return canvasTex(128, 256, (g, W, H) => {
      g.save(); g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, H * .8);
      const n = 4; for (let i = n; i >= 0; i--) { const x = W * i / n; g.lineTo(x, i % 2 ? H * .8 : H); }
      g.closePath(); g.clip();
      draw(g, W, H * .82);
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 0, W, 8);   // the fold over the hanging rod
      noise(g, 2500, .08, 1, 2, W, H);
      for (let x = 0; x < W; x += 6) { g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(x, 0, 1, H); }   // weave
      g.restore();
    }, { clamp: true });
  }
  const RED = '#a31d1d', YEL = '#d8a827', WHT = '#e8e2d2', BLK = '#1f1d1c', GRN = '#3e6b35', BLU = '#264a7a';
  const BANNERS = [
    banner((g, W, H) => { g.fillStyle = WHT; g.fillRect(0, 0, W, H * 1.3); g.fillStyle = RED; g.fillRect(W * .4, 0, W * .2, H * 1.3); g.fillRect(0, H * .3, W, W * .2); }),
    banner((g, W, H) => { g.fillStyle = YEL; g.fillRect(0, 0, W, H * 1.3); g.fillStyle = BLK; g.beginPath(); g.moveTo(0, H * .7); g.lineTo(W / 2, H * .35); g.lineTo(W, H * .7); g.lineTo(W, H * .86); g.lineTo(W / 2, H * .51); g.lineTo(0, H * .86); g.fill();
      for (const [x, y] of [[.28, .18], [.72, .18], [.5, 1.02]]) { g.beginPath(); g.arc(W * x, H * y, W * .1, 0, 7); g.fill(); } }),
    banner((g, W, H) => { g.fillStyle = GRN; g.fillRect(0, 0, W / 2, H * 1.3); g.fillStyle = YEL; g.fillRect(W / 2, 0, W / 2, H * 1.3);
      g.strokeStyle = RED; g.lineWidth = W * .16; g.beginPath(); g.moveTo(0, H * .1); g.lineTo(W, H * .8); g.moveTo(W, H * .1); g.lineTo(0, H * .8); g.stroke(); }),
    banner((g, W, H) => { g.fillStyle = RED; g.fillRect(0, 0, W, H * 1.3); g.strokeStyle = YEL; g.lineWidth = W * .22; g.beginPath(); g.moveTo(-10, -10); g.lineTo(W + 10, H * .95); g.stroke(); }),
    banner((g, W, H) => { for (let i = 0; i < 10; i++) { g.fillStyle = i % 2 ? BLK : YEL; g.fillRect(0, i * H * .13, W, H * .13); } g.fillStyle = WHT; g.fillRect(W * .25, H * .2, W * .5, H * .55); g.fillStyle = RED; g.fillRect(W * .44, H * .2, W * .12, H * .55); g.fillRect(W * .25, H * .4, W * .5, W * .12); }),
    banner((g, W, H) => { g.fillStyle = BLU; g.fillRect(0, 0, W, H * 1.3); g.fillStyle = YEL;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 3; x++) { const cx = W * (.2 + x * .3) + (y % 2) * W * .15, cy = H * (.15 + y * .23); g.beginPath(); g.moveTo(cx, cy - 12); g.lineTo(cx + 9, cy); g.lineTo(cx, cy + 12); g.lineTo(cx - 9, cy); g.fill(); } }),
  ];
  const shieldT = canvasTex(128, 128, (g, S) => {   // red-and-white chequy shield over the doors
    g.clearRect(0, 0, S, S); g.save(); g.beginPath(); g.moveTo(8, 6); g.lineTo(S - 8, 6); g.lineTo(S - 8, S * .5); g.quadraticCurveTo(S - 10, S * .85, S / 2, S - 4); g.quadraticCurveTo(10, S * .85, 8, S * .5); g.closePath(); g.clip();
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) { g.fillStyle = (x + y) % 2 ? RED : WHT; g.fillRect(x * S / 6, y * S / 6, S / 6, S / 6); }
    noise(g, 1500, .1, 1, 2, S, S); g.restore();
  }, { clamp: true });

  const std = (o) => new THREE.MeshStandardMaterial(Object.assign({ roughness: .95, metalness: 0 }, o));
  const MAT = {
    dirt: std({ map: dirtT, roughness: 1 }),
    wall: std({ map: wallT }),
    ashlar: std({ map: ashlarT }),
    board: std({ map: boardT, roughness: .9 }),
    woodH: std({ map: woodHT, roughness: .88 }),
    woodV: std({ map: woodVT, roughness: .88 }),
    shingle: std({ map: shingleT, roughness: .85 }),
    door: std({ map: doorT, roughness: .8 }),
    iron: std({ color: 0x2b2a28, roughness: .5, metalness: .6 }),
    dark: std({ color: 0x0d0b0a, roughness: 1 }),
    grass: std({ map: grassT, alphaTest: .45, side: THREE.DoubleSide, roughness: 1 }),
    stone: std({ color: 0x4f483f, roughness: .95, flatShading: true }),
    hill: std({ color: 0x6f7d4c, roughness: 1, vertexColors: true }),
    shield: std({ map: shieldT, alphaTest: .5, roughness: .7 }),
    banners: BANNERS.map(t => std({ map: t, alphaTest: .5, side: THREE.DoubleSide, roughness: .9 })),
  };
  // the ground breaks up its tiling with slow world-space light and dark patches
  MAT.dirt.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWp;
      float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      float nn = vn(vWp.xz * .19) * .6 + vn(vWp.xz * .55 + 3.) * .4;
      diffuseColor.rgb *= mix(.82, 1.12, nn);`);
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
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), C = mat.vertexColors ? new Float32Array(n * 3) : null;
      let o = 0; const v = new V3(), nm = new THREE.Matrix3();
      for (const { geo, m4 } of list) {
        nm.getNormalMatrix(m4);
        const p = geo.attributes.position, q = geo.attributes.normal, u = geo.attributes.uv, col = geo.attributes.color;
        for (let i = 0; i < p.count; i++, o++) {
          v.fromBufferAttribute(p, i).applyMatrix4(m4); P[o * 3] = v.x; P[o * 3 + 1] = v.y; P[o * 3 + 2] = v.z;
          v.fromBufferAttribute(q, i).applyMatrix3(nm).normalize(); N[o * 3] = v.x; N[o * 3 + 1] = v.y; N[o * 3 + 2] = v.z;
          if (u) { U[o * 2] = u.getX(i); U[o * 2 + 1] = u.getY(i); }
          if (C) { if (col) { C[o * 3] = col.getX(i); C[o * 3 + 1] = col.getY(i); C[o * 3 + 2] = col.getZ(i); } else C[o * 3] = C[o * 3 + 1] = C[o * 3 + 2] = 1; }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
      if (C) g.setAttribute('color', new THREE.BufferAttribute(C, 3));
      const m = new THREE.Mesh(g, mat); m.castShadow = !noShadow; m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m);
    }
  }
  // box with world-scale UVs (tile metres per texture repeat; 0 = stretch once)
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
  function block(x, y0, z, w, h, d, mat, tile, pmat) { put(boxGeo(w, h, d, tile), mat, mtx(x, y0 + h / 2, z)); if (pmat) PH.solid(x, y0, z, w, h, d, pmat); }
  // a beam between two points; its width stays horizontal whatever its slope
  function beam(a, b, w, h, mat, solid, tile) {
    const d = b.clone().sub(a), L = d.length(), mid = a.clone().add(b).multiplyScalar(.5);
    const dir = d.normalize(), yaw = Math.atan2(dir.x, dir.z), pitch = -Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const m4 = new M4().compose(mid, new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')), new V3(1, 1, 1));
    put(boxGeo(w, h, L, tile === undefined ? 1 : tile), mat, m4);
    if (solid) PH.solidM(w, h, L, m4, solid);
  }

  /* ---------- sky, sun and the hills beyond the walls ---------- */
  const SUN = new V3(.42, .8, .44).normalize();   // high midday sun: hard, short shadows like the reference shots
  out.sunDir = SUN;
  {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { sun: { value: SUN } },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize((modelMatrix * vec4(position, 0.)).xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position.z = gl_Position.w; }',
      fragmentShader: `uniform vec3 sun; varying vec3 vD;
        float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y); }
        void main(){ vec3 d = normalize(vD); float h = d.y;
          vec3 hor = vec3(.78, .84, .9), zen = vec3(.28, .48, .78);
          vec3 c = mix(hor, zen, pow(smoothstep(0., .75, h), .7));
          float s = max(dot(d, sun), 0.);
          c += vec3(1., .95, .85) * pow(s, 900.) * 6. + vec3(1., .9, .75) * pow(s, 40.) * .25;
          vec2 q = d.xz / max(h, .08) * 1.6;      // a few fair-weather clouds low on the sky
          float cl = vn(q) * .55 + vn(q * 2.3 + 7.) * .3 + vn(q * 5.1) * .15;
          cl = smoothstep(.58, .78, cl) * smoothstep(.02, .2, h) * (1. - smoothstep(.45, .8, h));
          c = mix(c, vec3(.97, .97, .95), cl * .85);
          c = mix(c, vec3(.6, .62, .58), smoothstep(.0, -.06, h));
          gl_FragColor = vec4(c, 1.); }`,
    }));
    sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky); out.sky = sky;
  }
  { const g = new THREE.PlaneGeometry(300, 300); g.rotateX(-Math.PI / 2); put(g, MAT.dirt, new M4(), { noShadow: true }); }
  {   // rolling green hills 60 m out and beyond, darker where they rise
    const A = 96, Rn = 22, R0 = 60, R1 = 480, pos = [], col = [], idx = [];
    for (let j = 0; j <= Rn; j++) {
      const r = R0 + (R1 - R0) * Math.pow(j / Rn, 1.7);
      for (let i = 0; i < A; i++) {
        const a = i / A * Math.PI * 2, u = THREE.MathUtils.smoothstep(r, R0, R0 + 60);
        const n = Math.sin(a * 2 + .4) * .5 + Math.sin(a * 5 + r * .015) * .3 + Math.sin(a * 11 - r * .03) * .2;
        const y = u * (14 + 12 * n) * (1 + r / 400) - .1;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        const k = rnd(.85, 1.1) * (1 - THREE.MathUtils.clamp(y / 60, 0, .35));
        col.push(.95 * k, 1 * k, .82 * k);
      }
    }
    for (let j = 0; j < Rn; j++) for (let i = 0; i < A; i++) { const a = j * A + i, b = j * A + (i + 1) % A, c = a + A, d = b + A; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, MAT.hill); scene.add(m);
  }

  /* ---------- the courtyard walls and the covered gallery ---------- */
  const X = 14, Z = 11, T = 1.4, WH = 5.0;            // inner half-size, wall thickness, wall height to the gallery floor
  const GD = 1.35, EAVE = 7.35, RIDGE = 9.1, BAY = 1.8; // gallery depth, eave and ridge heights, bracket spacing
  // the stone walls (solid)
  block(0, 0, -Z - T / 2, 2 * X + 2 * T, WH, T, MAT.wall, 5, 'concrete');
  block(-X - T / 2, 0, 0, T, WH, 2 * Z, MAT.wall, 5, 'concrete');
  block(X + T / 2, 0, 0, T, WH, 2 * Z, MAT.wall, 5, 'concrete');
  // the north wall has the main gate: a round-headed doorway, the studded door set back in its reveal
  const GW = 1.7, GH = 2.75, AR = GW / 2, SPRING = GH - AR;
  block(-(X + T + GW / 2) / 2, 0, Z + T / 2, X + T - GW / 2, WH, T, MAT.wall, 5, 'concrete');
  block((X + T + GW / 2) / 2, 0, Z + T / 2, X + T - GW / 2, WH, T, MAT.wall, 5, 'concrete');
  block(0, GH, Z + T / 2, GW, WH - GH, T, MAT.wall, 5, 'concrete');
  {
    const sh = new THREE.Shape(); sh.moveTo(-AR, 0); sh.lineTo(-AR, AR); sh.lineTo(AR, AR); sh.lineTo(AR, 0); sh.absarc(0, 0, AR, 0, Math.PI, false);
    const ag = new THREE.ExtrudeGeometry(sh, { depth: T, bevelEnabled: false, curveSegments: 14 });
    { const uv = ag.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 5, uv.getY(i) / 5); }
    put(ag, MAT.wall, mtx(0, SPRING, Z));
    PH.solid(0, 0, Z + .55, GW, GH, .1, 'wood');
  }
  // a doorway dressed for the yard side: frame with local +z pointing into the yard, wall face at z = 0
  function doorway(f, recess) {
    const P = (geo, mat, m) => put(geo, mat, f.clone().multiply(m));
    P(new THREE.PlaneGeometry(GW, GH), MAT.door, mtx(0, GH / 2, -recess));
    P(new THREE.TorusGeometry(.07, .012, 6, 14), MAT.iron, mtx(.55, 1.12, -recess + .03));
    P(boxGeo(.05, .05, .06, 1), MAT.iron, mtx(.55, 1.2, -recess + .03));
    const roofW = GW + 1.0, roofD = 1.05, ry = GH + .62;
    P(boxGeo(roofW, .08, roofD + .1, 1.2), MAT.shingle, mtx(0, ry - Math.sin(.42) * roofD / 2, roofD / 2, .42, 0, 0));
    P(boxGeo(roofW, .14, .08, 1), MAT.woodH, mtx(0, ry - Math.sin(.42) * roofD - .12, roofD - .08));
    for (const s of [-1, 1]) {
      P(boxGeo(.11, .11, roofD, 1), MAT.woodH, mtx(s * (roofW / 2 - .15), ry - Math.sin(.42) * roofD / 2 - .1, roofD / 2, .42, 0, 0));
      P(boxGeo(.1, .1, .95, 1), MAT.woodH, mtx(s * (roofW / 2 - .15), ry - .62, .33, -.75, 0, 0));
    }
    P(new THREE.PlaneGeometry(.62, .62), MAT.shield, mtx(0, ry + .55, .03));
  }
  doorway(mtx(0, 0, Z, 0, Math.PI, 0), .55);
  { // a second, smaller door on the east wall, framed in dressed stone
    const f = mtx(X, 0, 4.5, 0, -Math.PI / 2, 0);
    put(boxGeo(GW + .36, GH + .18, .2, 1), MAT.ashlar, f.clone().multiply(mtx(0, (GH + .18) / 2, .1)));
    put(boxGeo(GW, GH, .2, 1), MAT.dark, f.clone().multiply(mtx(0, GH / 2, .11)));
    doorway(f, -.215);
  }

  // per side: a frame whose local x runs along the wall and local z points into the yard from the wall face
  const SIDES = [
    { f: mtx(0, 0, -Z, 0, 0, 0), L: 2 * X },
    { f: mtx(0, 0, Z, 0, Math.PI, 0), L: 2 * X, gate: true },
    { f: mtx(-X, 0, 0, 0, Math.PI / 2, 0), L: 2 * Z },
    { f: mtx(X, 0, 0, 0, -Math.PI / 2, 0), L: 2 * Z },
  ];
  let bannerN = 0;
  for (const { f, L, gate } of SIDES) {
    const P = (geo, mat, m, o) => put(geo, mat, f.clone().multiply(m), o);
    const B = (a, b, w, h, mat) => {   // a beam in side-local space
      const d = b.clone().sub(a), Ln = d.length(), mid = a.clone().add(b).multiplyScalar(.5), dir = d.normalize();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), Math.atan2(dir.x, dir.z), 0, 'YXZ'));
      P(boxGeo(w, h, Ln, 1), mat, new M4().compose(mid, q, new V3(1, 1, 1)));
    };
    const half = L / 2;
    const z0 = -T - .2, z1 = GD + .45, rl = Math.hypot(z1 - z0, RIDGE - EAVE), pitch = Math.atan2(RIDGE - EAVE, z1 - z0);
    const roofY = z => EAVE + (z1 - z) / (z1 - z0) * (RIDGE - EAVE) - .06;   // underside of the roof above z
    // stone bench along the foot of the wall (solid: you can be thrown onto it)
    const benches = gate ? [[-L / 2 + .5, -GW / 2 - .4], [GW / 2 + .4, L / 2 - .5]] : [[-L / 2 + .5, L / 2 - .5]];
    for (const [b0, b1] of benches) {
      P(boxGeo(b1 - b0, .42, .55, 1.6), MAT.ashlar, mtx((b0 + b1) / 2, .21, .27));
      const c0 = new V3(b0, 0, 0).applyMatrix4(f), c1 = new V3(b1, 0, .55).applyMatrix4(f);
      PH.solid((c0.x + c1.x) / 2, 0, (c0.z + c1.z) / 2, Math.abs(c1.x - c0.x), .42, Math.abs(c1.z - c0.z), 'concrete');
    }
    // gallery deck, the board wall behind it, and the timber sill on the stone
    P(boxGeo(L, .16, GD, 1), MAT.woodH, mtx(0, WH + .08, GD / 2));
    P(boxGeo(L, .24, .3, 1), MAT.woodH, mtx(0, WH - .1, .05));
    const BH = 8.25 - WH;
    P(boxGeo(L + 2 * GD, BH, .14, 2), MAT.board, mtx(0, WH + BH / 2, -.08));
    // brackets: a joist end and a raking strut under the deck at every bay
    for (let x = -half + .6; x <= half - .5; x += BAY) {
      P(boxGeo(.16, .2, GD + .2, 1), MAT.woodH, mtx(x, WH - .12, GD / 2 - .1));
      B(new V3(x, WH - 1.05, .02), new V3(x, WH - .2, GD - .3), .14, .14, MAT.woodH);
    }
    // railing: posts, a top rail, a mid rail and light diagonal rails between the posts
    const RY = 1.05, PZ = GD - .08;
    let i = 0;
    for (let x = -half + .6; x <= half - .5; x += BAY, i++) {
      P(boxGeo(.13, RY, .13, 1), MAT.woodV, mtx(x, WH + .16 + RY / 2, PZ));
      if (i % 2 === 0) { const ph = roofY(PZ) - .22 - WH - .16; P(boxGeo(.15, ph, .15, 1), MAT.woodV, mtx(x, WH + .16 + ph / 2, PZ)); }   // roof posts
      if (x + BAY <= half - .5) {
        B(new V3(x + .07, WH + .25, PZ), new V3(x + BAY / 2, WH + RY + .08, PZ), .05, .05, MAT.woodH);
        B(new V3(x + BAY - .07, WH + .25, PZ), new V3(x + BAY / 2, WH + RY + .08, PZ), .05, .05, MAT.woodH);
      }
    }
    P(boxGeo(L, .1, .14, 1), MAT.woodH, mtx(0, WH + .16 + RY, PZ));
    P(boxGeo(L, .07, .08, 1), MAT.woodH, mtx(0, WH + .62, PZ));
    // the roof: from the ridge over the wall out past the gallery, with its eave beam
    P(boxGeo(L + 2 * GD + .9, .1, rl, 1.2), MAT.shingle, mtx(0, (RIDGE + EAVE) / 2, (z0 + z1) / 2, pitch, 0, 0));
    P(boxGeo(L + 2 * GD, .2, .16, 1), MAT.woodH, mtx(0, roofY(PZ) - .12, PZ));
    // rafter ends showing under the eave
    for (let x = -half - GD + .3; x <= half + GD - .3; x += .9) {
      const a = new V3(x, roofY(z1 - .1) - .07, z1 - .1), b = new V3(x, roofY(-.1) - .07, -.1);
      B(a, b, .09, .12, MAT.woodH);
    }
    // banners under the eave, above the railing, bellied a little like cloth
    for (let x = -half + 1.3; x <= half - 1.2; x += 1.38) {
      const k = bannerN++ % BANNERS.length, bw = .84, bh = 1.8;
      const g = new THREE.PlaneGeometry(bw, bh, 4, 8), p = g.attributes.position;
      for (let j = 0; j < p.count; j++) { const u = p.getX(j) / bw, v = (p.getY(j) + bh / 2) / bh; p.setZ(j, .05 * Math.cos(u * Math.PI) * (1 - v) + .03 * Math.sin(v * 6 + x)); }
      g.computeVertexNormals();
      const top = 8.0;
      P(g, MAT.banners[k], mtx(x, top - bh / 2, .04), { noShadow: false });
      P(new THREE.CylinderGeometry(.018, .018, bw + .16, 6), MAT.woodH, mtx(x, top + .02, .05, 0, 0, Math.PI / 2));
    }
  }

  /* ---------- the keep tower (north-east) and a slim turret (south-west) ---------- */
  {
    const cx = X + 2.2, cz = -Z - 2.2, S = 6, H = 14;
    block(cx, 0, cz, S, H, S, MAT.wall, 5);
    for (const [y, sx] of [[4, 1], [8.5, 1], [12, 1]]) {   // dark slit windows on the two faces you see from the yard
      put(boxGeo(.28, 1.1, .05, 1), MAT.dark, mtx(cx - S / 2 - .02, y, cz + .8, 0, Math.PI / 2, 0));
      put(boxGeo(.28, 1.1, .05, 1), MAT.dark, mtx(cx - .6 * sx, y, cz + S / 2 + .02));
    }
    // overhanging timber top storey with a band of boards, then the steep pyramid spire and its finial
    const S2 = S + .8, TH = 2.6;
    block(cx, H, cz, S2, TH, S2, MAT.board, 2);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) beam(new V3(cx + dx * (S / 2 - .1), H - 1.1, cz + dz * (S / 2 - .1)), new V3(cx + dx * (S2 / 2 - .1), H + .05, cz + dz * (S2 / 2 - .1)), .16, .16, MAT.woodH);
    put(boxGeo(1.1, .9, .06, 1), MAT.dark, mtx(cx, H + 1.4, cz + S2 / 2 + .01));
    put(boxGeo(1.1, .9, .06, 1), MAT.dark, mtx(cx - S2 / 2 - .01, H + 1.4, cz, 0, Math.PI / 2, 0));
    const SPH = 9.5;
    let sp = new THREE.ConeGeometry((S2 + .6) / Math.SQRT2, SPH, 4, 1, false); sp.rotateY(Math.PI / 4);
    { const uv = sp.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 7); }
    sp = sp.toNonIndexed(); sp.computeVertexNormals();   // four flat faces, crisp hips
    put(sp, MAT.shingle, mtx(cx, H + TH + SPH / 2, cz));
    put(new THREE.CylinderGeometry(.03, .07, 2.4, 6), MAT.iron, mtx(cx, H + TH + SPH + 1.0, cz));
    put(new THREE.SphereGeometry(.13, 8, 6), MAT.iron, mtx(cx, H + TH + SPH + .25, cz));
    // a chimney on the spire's flank
    block(cx + 1.4, H + TH + .5, cz - 1.0, .7, 2.6, .7, MAT.ashlar, 1);
    out.chimney = new V3(cx + 1.4, H + TH + 3.2, cz - 1.0);
  }
  {
    const cx = -X - 1.6, cz = -Z - 1.6, r = 1.9, H = 11.5;
    const cyl = new THREE.CylinderGeometry(r, r, H, 20, 1, true);
    { const uv = cyl.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.4, uv.getY(i) * H / 5); }
    put(cyl, MAT.wall, mtx(cx, H / 2, cz));
    const cone = new THREE.ConeGeometry(r + .35, 7, 16, 1, true);
    { const uv = cone.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 5, uv.getY(i) * 5); }
    put(cone, MAT.shingle, mtx(cx, H + 3.5, cz));
    put(new THREE.CylinderGeometry(.025, .05, 1.8, 6), MAT.iron, mtx(cx, H + 7.6, cz));
    put(boxGeo(.26, 1.0, .05, 1), MAT.dark, mtx(cx + r * .72, 8.5, cz + r * .72, 0, Math.PI / 4, 0));
  }

  /* ---------- stairs up to the gallery (west wall, south end) ---------- */
  {
    const n = 16, rise = WH / n, run = .27, w = 1.0, x0 = -X + .55 + w / 2;
    for (let i = 0; i < n; i++) {
      const z = 1.2 - i * run - run / 2, y = i * rise;
      block(x0, y, z, w, rise, run, MAT.woodH, 1, 'wood');
    }
    beam(new V3(x0 + w / 2 + .05, 0, 1.4), new V3(x0 + w / 2 + .05, WH, 1.2 - n * run), .08, .28, MAT.woodH);
    for (let i = 0; i <= 4; i++) {   // handrail posts
      const z = 1.2 - i * n * run / 4 - .1, y = i * WH / 4;
      put(boxGeo(.08, 1.0, .08, 1), MAT.woodV, mtx(x0 + w / 2 + .06, y + .5, z));
    }
    beam(new V3(x0 + w / 2 + .06, 1.0, 1.1), new V3(x0 + w / 2 + .06, WH + 1.0, 1.1 - n * run), .07, .07, MAT.woodH);
  }

  /* ---------- the fighting pit fence ---------- */
  const FX = 9.2, FZ = 6.6, POST = .2, TOP = 1.22, SP = 2.3;
  {
    const sides = [
      { a: new V3(-FX, 0, -FZ), b: new V3(FX, 0, -FZ), out: new V3(0, 0, -1) },
      { a: new V3(FX, 0, FZ), b: new V3(-FX, 0, FZ), out: new V3(0, 0, 1) },
      { a: new V3(-FX, 0, FZ), b: new V3(-FX, 0, -FZ), out: new V3(-1, 0, 0) },
      { a: new V3(FX, 0, -FZ), b: new V3(FX, 0, FZ), out: new V3(1, 0, 0) },
    ];
    for (const { a, b, out: o } of sides) {
      const L = a.distanceTo(b), dir = b.clone().sub(a).normalize(), n = Math.round(L / SP), along = dir.x !== 0;
      // posts with a chamfered (pyramid) cap
      for (let i = 0; i <= n; i++) {
        const p = a.clone().addScaledVector(dir, L * i / n);
        block(p.x, 0, p.z, POST, TOP + .12, POST, MAT.woodV, 1, 'wood');
        const cap = new THREE.ConeGeometry(POST * .72, .12, 4); cap.rotateY(Math.PI / 4); put(cap, MAT.woodV, mtx(p.x, TOP + .18, p.z));
        // knee braces from the post up to the top rail, both ways
        for (const s of [-1, 1]) {
          if ((i === 0 && s < 0) || (i === n && s > 0)) continue;
          beam(p.clone().addScaledVector(dir, s * .1).setY(.52), p.clone().addScaledVector(dir, s * .62).setY(TOP - .1), .1, .1, MAT.woodH);
        }
        // every other post is shored from outside by a heavy raking strut
        if (i % 2 === 1) beam(p.clone().addScaledVector(o, .12).setY(TOP - .15), p.clone().addScaledVector(o, 1.05).setY(.02), .15, .15, MAT.woodH);
      }
      // thick top rail and a low rail (solid)
      const mid = a.clone().add(b).multiplyScalar(.5);
      block(mid.x, TOP - .1, mid.z, along ? L + .3 : .18, .17, along ? .18 : L + .3, MAT.woodH, 1, 'wood');
      block(mid.x, .4, mid.z, along ? L : .1, .12, along ? .1 : L, MAT.woodH, 1, 'wood');
    }
  }

  /* ---------- clutter: barrels, a weapon rack, a trestle bench ---------- */
  function barrel(x, z, yaw) {
    const g = new THREE.CylinderGeometry(.3, .3, .86, 16, 4); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 1 + .14 * (1 - Math.pow(y / .43, 2)); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    g.computeVertexNormals();
    { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * .9); }
    put(g, MAT.woodV, mtx(x, .43, z, 0, yaw, 0));
    for (const y of [.12, .74]) put(new THREE.TorusGeometry(.315, .015, 4, 20).rotateX(Math.PI / 2), MAT.iron, mtx(x, y, z));
    for (const y of [.33, .53]) put(new THREE.TorusGeometry(.34, .015, 4, 20).rotateX(Math.PI / 2), MAT.iron, mtx(x, y, z));
    PH.solid(x, 0, z, .62, .86, .62, 'wood');
  }
  barrel(-1.7, Z - 1.1, 0); barrel(-2.45, Z - .95, 1); barrel(-2.05, Z - 1.7, 2);
  barrel(X - 1.0, -Z + 1.1, 0); barrel(X - 1.05, -Z + 1.85, .5);
  {   // a weapon rack against the south wall: two trestles, a cross bar, staves leaning on it
    const x0 = -5, z0 = -Z + .95;
    for (const s of [-1, 1]) { beam(new V3(x0 + s * 1.1, 0, z0 - .35), new V3(x0 + s * 1.1, 1.25, z0), .08, .08, MAT.woodH); beam(new V3(x0 + s * 1.1, 0, z0 + .35), new V3(x0 + s * 1.1, 1.25, z0), .08, .08, MAT.woodH); }
    beam(new V3(x0 - 1.25, 1.2, z0), new V3(x0 + 1.25, 1.2, z0), .08, .08, MAT.woodH);
    for (let i = 0; i < 7; i++) beam(new V3(x0 - .9 + i * .3, 0, z0 + .45), new V3(x0 - .9 + i * .3 + rnd(-.05, .05), 1.85, z0 - .12), .045, .045, MAT.woodH);
    PH.solid(x0, 0, z0, 2.4, 1.25, .8, 'wood');
  }
  {   // a trestle bench outside the fence
    const x0 = 4, z0 = -FZ - 2.2;
    block(x0, .44, z0, 2.4, .07, .34, MAT.woodH, 1, 'wood');
    for (const s of [-1, 1]) for (const t of [-1, 1]) beam(new V3(x0 + s * .95, 0, z0 + t * .2), new V3(x0 + s * .95, .45, z0), .06, .06, MAT.woodH);
  }

  /* ---------- weeds and gravel: along the walls, round the posts, a few in the pit ---------- */
  function tuft(x, z, s) {
    const h = .25 * s, w = .35 * s, a = rand() * Math.PI;
    for (let k = 0; k < 2; k++) {
      const g = new THREE.PlaneGeometry(w, h); g.translate(0, h / 2, 0);
      put(g, MAT.grass, mtx(x, 0, z, 0, a + k * Math.PI / 2, 0), { noShadow: true });
    }
  }
  for (const { f, L } of SIDES) {
    for (let t = -L / 2 + .4; t < L / 2 - .4; t += rnd(.25, .9)) {
      if (rand() < .35) continue;
      const p = new V3(t, 0, .6 + rnd(0, .35)).applyMatrix4(f);
      tuft(p.x, p.z, rnd(1.0, 2.2));
    }
  }
  for (let i = 0; i < 220; i++) {   // round the fence foot
    const side = rand() < .5, t = rnd(-1, 1), o = rnd(-.35, .35);
    const x = side ? t * FX : (rand() < .5 ? -FX : FX) + o, z = side ? (rand() < .5 ? -FZ : FZ) + o : t * FZ;
    tuft(x, z, rnd(.8, 1.6));
  }
  for (let i = 0; i < 26; i++) tuft(rnd(-FX + .8, FX - .8), rnd(-FZ + .8, FZ - .8), rnd(.4, .8));   // stray weeds in the pit
  for (let i = 0; i < 380; i++) {   // loose stones, heaviest along the walls
    let x, z;
    if (rand() < .6) { const s = SIDES[(rand() * 4) | 0], p = new V3(rnd(-s.L / 2, s.L / 2), 0, rnd(.6, 2.4)).applyMatrix4(s.f); x = p.x; z = p.z; }
    else { x = rnd(-X + .7, X - .7); z = rnd(-Z + .7, Z - .7); }
    const s = rand() < .85 ? rnd(.02, .055) : rnd(.06, .1), g = new THREE.DodecahedronGeometry(s, 0);
    put(g, MAT.stone, mtx(x, s * .35, z, rnd(0, 3), rnd(0, 3), rnd(0, 3), rnd(.8, 1.4), rnd(.5, .8), 1));
  }
  flush();

  /* ---------- chimney smoke: a few soft puffs drifting off the tower ---------- */
  {
    const st = canvasTex(64, 64, (g, S) => { g.clearRect(0, 0, S, S); blot(g, S / 2, S / 2, S / 2, '120,118,115', .55); }, { clamp: true });
    const sm = new THREE.SpriteMaterial({ map: st, transparent: true, depthWrite: false, fog: true });
    const puffs = [];
    for (let i = 0; i < 14; i++) { const s = new THREE.Sprite(sm); scene.add(s); puffs.push({ s, t: i / 14 }); }
    out.update = dt => {
      for (const p of puffs) {
        p.t = (p.t + dt * .07) % 1;
        const t = p.t, sc = .8 + t * 4.5;
        p.s.position.copy(out.chimney).add(new V3(t * 6 + Math.sin(t * 9 + p.t) * .3, t * 9, -t * 2.5));
        p.s.scale.set(sc, sc, 1); p.s.material.opacity = 1;
      }
      sm.opacity = .9;
    };
    out.update(0);
    out.smoke = puffs;
  }

  out.bounds = { X, Z, FX, FZ };
  out.spawn = [{ x: 0, z: .4, h: 0 }, { x: -1.6, z: .7, h: .5 }, { x: 1.6, z: .3, h: -.5 }, { x: 1.2, z: -1.4, h: 2.6 }, { x: -1.5, z: -1.5, h: 2.0 }];
  return out;
}
