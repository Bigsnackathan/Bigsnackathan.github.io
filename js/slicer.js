/* Real-time slicing of the skinned body mesh by an arbitrary plane.
   1. Every vertex is skinned to its current world position and measured against the cut plane.
   2. The piece being cut off is flood-filled from its own bones on the far side of the plane, so a plane through the
      shoulder never takes the other arm with it.
   3. Triangles crossing the plane are split exactly on it (new vertices interpolated from the originals), so the edge
      is clean, not jagged.
   4. Vertices on the cut-off side are re-skinned to the bones that leave with the piece (or to a spare "piece bone"
      when a body part is cut through its middle); vertices left behind lose any weight on the bones that left.
   5. Both open faces get a cap (skin rim, fat, muscle, bone and marrow), skinned to their own side so they move with it.
   Pieces can be cut again. reset() restores the original mesh. */
const slicerFrame = { n: 0 };   // bumped once per frame by the game loop
function makeSlicer(model, skin, opts) {
  opts = opts || {}; const share = opts.share;
  const V3 = THREE.Vector3, M4 = THREE.Matrix4;
  const original = skin.geometry;
  let geo = original.clone();
  skin.geometry = geo;
  geo.boundingSphere = new THREE.Sphere(new V3(), 1e3); geo.boundingBox = null;

  // spare bones for pieces of a part cut through the middle
  // (anatomy meshes share the skin's skeleton and spare bones, so one cut moves every layer the same way)
  const sk = skin.skeleton, base = sk.bones.length, SPARE = share ? share.SPARE : [];
  if (!share) for (let i = 0; i < 40; i++) {
    const b = new THREE.Bone(); b.name = 'CutPiece' + i; b.matrixAutoUpdate = false; model.add(b);
    SPARE.push({ bone: b, idx: base + i, used: false });
  }
  const nsk = share ? share.skeleton : new THREE.Skeleton(sk.bones.concat(SPARE.map(s => s.bone)), sk.boneInverses.concat(SPARE.map(() => new M4())));
  skin.bind(nsk, skin.bindMatrix);
  const boneIndex = b => skin.skeleton.bones.indexOf(b);

  // the cut face
  const fleshTex = share ? null : (() => {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d'), C = 256, rnd = (a, b) => a + Math.random() * (b - a);
    g.fillStyle = '#2a0306'; g.fillRect(0, 0, 512, 512);
    const ring = (r, col, wob) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i <= 64; i++) { const a = i / 64 * 6.283, rr = r * (1 + (wob || 0) * (Math.sin(a * 7 + r) * .5 + Math.sin(a * 13) * .5)); g[i ? 'lineTo' : 'moveTo'](C + Math.cos(a) * rr, C + Math.sin(a) * rr); } g.fill(); };
    ring(256, '#5c1418'); ring(246, '#b99a78', .02); ring(232, '#8a5a40', .03);              // torn skin edge, thin yellow fat
    const m = g.createRadialGradient(C, C, 20, C, C, 230);
    m.addColorStop(0, '#4a040a'); m.addColorStop(.6, '#6e0a12'); m.addColorStop(1, '#3c0307');
    g.fillStyle = m; g.beginPath(); g.arc(C, C, 226, 0, 7); g.fill();                       // muscle
    for (let i = 0; i < 9; i++) {                                                            // muscle bundles split by fascia
      const a0 = rnd(0, 6.3); g.strokeStyle = `rgba(150,90,80,${rnd(.12, .25)})`; g.lineWidth = rnd(1, 2.5);
      g.beginPath(); g.moveTo(C + Math.cos(a0) * rnd(40, 90), C + Math.sin(a0) * rnd(40, 90)); g.quadraticCurveTo(C + Math.cos(a0 + .4) * 150, C + Math.sin(a0 + .4) * 150, C + Math.cos(a0 + .2) * 224, C + Math.sin(a0 + .2) * 224); g.stroke();
    }
    for (let i = 0; i < 2200; i++) {                                                         // raw fibre texture
      const a = rnd(0, 6.3), r = Math.sqrt(Math.random()) * 222; g.fillStyle = Math.random() < .5 ? `rgba(20,0,2,${rnd(.15, .4)})` : `rgba(150,25,30,${rnd(.08, .2)})`;
      g.fillRect(C + Math.cos(a) * r, C + Math.sin(a) * r, rnd(1, 3), rnd(1, 3));
    }
    for (let i = 0; i < 14; i++) { const a = rnd(0, 6.3), r = rnd(50, 200), x = C + Math.cos(a) * r, y = C + Math.sin(a) * r, s = rnd(3, 7);   // vessels
      g.fillStyle = '#16000a'; g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); g.strokeStyle = '#7a1c24'; g.lineWidth = 1.5; g.stroke(); }
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(10,0,1,${rnd(.4, .8)})`; g.beginPath(); g.ellipse(C + rnd(-200, 200), C + rnd(-200, 200), rnd(3, 14), rnd(2, 8), rnd(0, 3), 0, 7); g.fill(); }   // pooled blood
    ring(50, '#d8ccb0', .05); ring(42, '#c4b392', .05); ring(30, '#5a0c10', .1); ring(20, '#3a0508', .1);   // bone, marrow
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
  })();
  const fleshMat = opts.capMat || new THREE.MeshStandardMaterial({ map: fleshTex, roughness: .2, metalness: 0, skinning: true, side: THREE.DoubleSide });
  const skinMat = Array.isArray(skin.material) ? skin.material[0] : skin.material;
  skin.material = [skinMat, fleshMat];

  let skinTris, capTris;
  // growable Uint32 list (the index buffer is ~100k entries; plain JS arrays made cuts slow)
  function U32(cap) { return { a: new Uint32Array(cap), n: 0 }; }
  function push3(L, x, y, z) { if (L.n + 3 > L.a.length) { const b = new Uint32Array(L.a.length * 2 + 3); b.set(L.a); L.a = b; } L.a[L.n++] = x; L.a[L.n++] = y; L.a[L.n++] = z; }
  const view = L => L.a.subarray(0, L.n);
  function joinIdx() { const o = new Uint32Array(skinTris.n + capTris.n); o.set(view(skinTris)); o.set(view(capTris), skinTris.n); return o; }
  function prepare(g) {
    const ix = g.index.array;
    skinTris = U32(ix.length + 3000); skinTris.a.set(ix); skinTris.n = ix.length; capTris = U32(3000);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups(); g.addGroup(0, skinTris.n, 0);
  }
  prepare(geo);

  const t3 = new V3(), M = new M4(), M3 = new THREE.Matrix3();
  function boneMatrix(i) { const b = skin.skeleton.bones[i]; return new M4().multiplyMatrices(b.matrixWorld, skin.skeleton.boneInverses[i]); }

  /* Two steps. classify(): which vertices of each candidate body lie on each side of the blade plane.
     cut(): split every chosen body's skin along the plane.
       entries: [{ bones: Set of bone indices that move with that body, keep: +1/-1 (side that keeps those bones),
                   spare: bone index the other half is re-skinned to }]
       sideOf: Map bone index -> +1/-1 for bones of bodies that were not cut (which side they ended up attached to) */
  let C = null;
  // fast skinned world position: per bone, worldMatrix * bindMatrixInverse * boneMatrix * bindMatrix, cached per cut
  let BM = null;
  function prepSkin() {
    skin.skeleton.update();
    const bm = skin.skeleton.boneMatrices, nb = skin.skeleton.bones.length, out = new Float32Array(nb * 16), A = new M4(), B = new M4();
    const pre = new M4().multiplyMatrices(skin.matrixWorld, skin.bindMatrixInverse);
    for (let b = 0; b < nb; b++) { B.fromArray(bm, b * 16); A.multiplyMatrices(pre, B).multiply(skin.bindMatrix); out.set(A.elements, b * 16); }
    BM = out;
  }
  function worldPos(i, out) {
    const P = geo.attributes.position.array, si = geo.attributes.skinIndex.array, sw = geo.attributes.skinWeight.array;
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < 4; k++) {
      const w = sw[i * 4 + k]; if (w <= 0) continue;
      const e = si[i * 4 + k] * 16;
      ox += w * (BM[e] * x + BM[e + 4] * y + BM[e + 8] * z + BM[e + 12]);
      oy += w * (BM[e + 1] * x + BM[e + 5] * y + BM[e + 9] * z + BM[e + 13]);
      oz += w * (BM[e + 2] * x + BM[e + 6] * y + BM[e + 10] * z + BM[e + 14]);
    }
    return out.set(ox, oy, oz);
  }
  const wOf = (sw, i) => { const a = sw.array; return [a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]]; };
  const iOf = (si, i) => { const a = si.array; return [a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]]; };
  function classify(P0, N, cands) {
    model.updateMatrixWorld(true); prepSkin();
    const attrs = geo.attributes, n = attrs.position.count, si = attrs.skinIndex, sw = attrs.skinWeight;
    const owner = new Map(); cands.forEach((c, k) => { for (const b of c.bones) owner.set(b, k); });
    const dist = new Float32Array(n).fill(NaN), W = new Float32Array(n * 3), home = new Int16Array(n).fill(-1);
    const st = cands.map(() => ({ pos: 0, neg: 0, cp: new V3(), cn: new V3(), ep: 0, en: 0 }));
    const SWa = sw.array, SIa = si.array, own = new Int16Array(skin.skeleton.bones.length).fill(-1);
    for (const [b, k] of owner) own[b] = k;
    for (let i = 0; i < n; i++) {
      let best = -1, bw = 0;
      for (let k = 0; k < 4; k++) { const w = SWa[i * 4 + k], o = own[SIa[i * 4 + k]]; if (w > bw && o >= 0) { bw = w; best = o; } }
      if (best < 0) continue;
      home[i] = best;
      worldPos(i, t3);
      W[i * 3] = t3.x; W[i * 3 + 1] = t3.y; W[i * 3 + 2] = t3.z;
      const d = dist[i] = (t3.x - P0.x) * N.x + (t3.y - P0.y) * N.y + (t3.z - P0.z) * N.z;
      if (bw < .5) continue;
      const S = st[best];
      if (d > 0) { S.pos++; S.cp.add(t3); } else { S.neg++; S.cn.add(t3); }
    }
    for (const S of st) { if (S.pos) S.cp.divideScalar(S.pos); if (S.neg) S.cn.divideScalar(S.neg); }
    // extent of each half around its centroid
    for (let i = 0; i < n; i++) {
      if (home[i] < 0) continue; const S = st[home[i]];
      t3.set(W[i * 3], W[i * 3 + 1], W[i * 3 + 2]);
      if (dist[i] > 0) S.ep = Math.max(S.ep, t3.distanceTo(S.cp)); else S.en = Math.max(S.en, t3.distanceTo(S.cn));
    }
    C = { P0: P0.clone(), N: N.clone(), dist, W, home, n, owner };
    return st;
  }

  function cut(entries, sideOf) {
    const { P0, N, dist, W, n } = C;
    const attrs = geo.attributes, names = Object.keys(attrs);
    const ent = new Map(); entries.forEach(e => { for (const b of e.bones) ent.set(b, e); });
    // the side of every region vertex, and where new vertices go
    const add = {}; for (const k of names) add[k] = [];
    let count = n;
    const sideArr = [];   // side of new vertices
    const srcArr = [];
    const newVert = (u, w, t, side) => {
      const src = (dist[u] > 0 ? 1 : -1) === side ? u : w;
      srcArr.push(src);
      for (const k of names) {
        const a = attrs[k], sz = a.itemSize, arr = a.array;
        if (k === 'skinIndex' || k === 'skinWeight') for (let c = 0; c < sz; c++) add[k].push(arr[src * sz + c]);
        else for (let c = 0; c < sz; c++) add[k].push(arr[u * sz + c] + (arr[w * sz + c] - arr[u * sz + c]) * t);
      }
      sideArr.push(side);
      return count++;
    };
    // region 1: weighted to a body being cut. 2: skin of a neighbouring body that ends up on the wrong side of the blade
    // (it goes with the cut piece instead of stretching across the gap). 3: right-side neighbours (only split, not moved)
    const regionV = new Uint8Array(n), homeE = new Int16Array(n).fill(-1), entList = entries;
    const si0 = attrs.skinIndex, sw0 = attrs.skinWeight;
    const domBone = i => { const ws = wOf(sw0, i), bs = iOf(si0, i); let b = bs[0], w = -1; for (let k = 0; k < 4; k++) if (ws[k] > w) { w = ws[k]; b = bs[k]; } return b; };
    for (let i = 0; i < n; i++) if (!isNaN(dist[i])) {
      const ws = wOf(sw0, i), bs = iOf(si0, i); let bw = 0;
      for (let k = 0; k < 4; k++) if (ws[k] > 0 && ent.has(bs[k]) && ws[k] > bw) { bw = ws[k]; regionV[i] = 1; homeE[i] = entList.indexOf(ent.get(bs[k])); }
    }
    {
      const nbs = new Map(); const link = (a, b) => { let l = nbs.get(a); if (!l) nbs.set(a, l = []); l.push(b); };
      const T = skinTris.a;
      for (let i = 0; i < skinTris.n; i += 3) { const a = T[i], b = T[i + 1], c = T[i + 2]; if (isNaN(dist[a]) && isNaN(dist[b]) && isNaN(dist[c])) continue; link(a, b); link(a, c); link(b, a); link(b, c); link(c, a); link(c, b); }
      let q = []; for (let i = 0; i < n; i++) if (regionV[i] === 1) q.push(i);
      let budget = 6000;
      for (let depth = 0; depth < 4 && q.length && budget > 0; depth++) {
       const next = [];
       for (const i of q) {
        for (const j of nbs.get(i) || []) {
          if (regionV[j]) continue;
          if (isNaN(dist[j])) { worldPos(j, t3); W[j * 3] = t3.x; W[j * 3 + 1] = t3.y; W[j * 3 + 2] = t3.z; dist[j] = (t3.x - P0.x) * N.x + (t3.y - P0.y) * N.y + (t3.z - P0.z) * N.z; budget--; }
          const sb = sideOf.get(domBone(j)), side = dist[j] > 0 ? 1 : -1;
          homeE[j] = homeE[i];
          if (sb && sb !== side && depth < 3) { regionV[j] = 2; next.push(j); } else regionV[j] = 3;
        }
       }
       q = next;
      }
    }
    const inRegion = i => regionV[i] > 0 && !isNaN(dist[i]);
    const edgeCache = new Map(), segs = [];
    const cutEdge = (u, w) => {
      const key = u < w ? u * 1e6 + w : w * 1e6 + u;
      let e = edgeCache.get(key); if (e) return e;
      const t = Math.min(.999, Math.max(.001, dist[u] / (dist[u] - dist[w])));
      e = { pos: newVert(u, w, t, 1), neg: newVert(u, w, t, -1), w: new V3(W[u * 3] + (W[w * 3] - W[u * 3]) * t, W[u * 3 + 1] + (W[w * 3 + 1] - W[u * 3 + 1]) * t, W[u * 3 + 2] + (W[w * 3 + 2] - W[u * 3 + 2]) * t) };
      edgeCache.set(key, e); return e;
    };
    const out = U32(skinTris.n + 6000), sgn = i => dist[i] > 0 ? 1 : -1, ST = skinTris.a, tri = [0, 0, 0];
    for (let i = 0; i < skinTris.n; i += 3) {
      const t0 = ST[i], t1 = ST[i + 1], t2 = ST[i + 2];
      if (!(regionV[t0] && regionV[t1] && regionV[t2])) { push3(out, t0, t1, t2); continue; }
      const m = (dist[t0] > 0) + (dist[t1] > 0) + (dist[t2] > 0);
      if (m === 0 || m === 3) { push3(out, t0, t1, t2); continue; }
      tri[0] = t0; tri[1] = t1; tri[2] = t2;
      const odd = m === 1 ? 1 : -1;
      let r = 0; while (sgn(tri[r]) !== odd) r++;
      const o = tri[r], p = tri[(r + 1) % 3], q = tri[(r + 2) % 3];
      const eop = cutEdge(o, p), eoq = cutEdge(o, q);
      const oo = odd > 0 ? 'pos' : 'neg', ot = odd > 0 ? 'neg' : 'pos';
      push3(out, o, eop[oo], eoq[oo]);
      push3(out, p, q, eoq[ot]); push3(out, p, eoq[ot], eop[ot]);
      segs.push([eop, eoq]);
    }
    // re-skin: the half that doesn't keep a body's bones moves to its spare bone
    const total0 = count, SI = new Float32Array(total0 * 4), SW = new Float32Array(total0 * 4);
    SI.set(attrs.skinIndex.array); SI.set(add.skinIndex, n * 4); SW.set(attrs.skinWeight.array); SW.set(add.skinWeight, n * 4);
    const homeBone = (i, side) => {   // the bone a stray weight on this vertex should move to
      let best = null, bw = 0;
      for (let k = 0; k < 4; k++) { const e = ent.get(SI[i * 4 + k]); if (e && SW[i * 4 + k] > bw) { bw = SW[i * 4 + k]; best = e; } }
      return best ? (side === best.keep ? best.main : best.spare) : null;
    };
    for (let i = 0; i < total0; i++) {
      const src = i < n ? i : srcArr[i - n], type = regionV[src];
      const side = i < n ? (type ? sgn(i) : 0) : sideArr[i - n];
      if (!side || type === 3) continue;
      if (type === 2) {   // neighbour skin on the wrong side: follows the cut piece on its side
        const E = entList[homeE[src]]; if (!E) continue;
        const to = side === E.keep ? E.main : E.spare;
        for (let k = 0; k < 4; k++) if (SW[i * 4 + k] > 0) SI[i * 4 + k] = to;
        continue;
      }
      const h = homeBone(i, side);
      for (let k = 0; k < 4; k++) {
        if (SW[i * 4 + k] <= 0) continue;
        const b = SI[i * 4 + k], e = ent.get(b);
        if (e) { if (side !== e.keep) SI[i * 4 + k] = e.spare; }
        else { const sb = sideOf.get(b); if (sb && sb !== side && h != null) SI[i * 4 + k] = h; }
      }
    }
    // caps, one per loop of the cut, on both sides
    const posOf = i => i < n ? [attrs.position.array[i * 3], attrs.position.array[i * 3 + 1], attrs.position.array[i * 3 + 2]] : add.position.slice((i - n) * 3, (i - n) * 3 + 3);
    const par = new Map(); const find = x => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
    for (const [a, b] of segs) { for (const e of [a, b]) if (!par.has(e)) par.set(e, e); par.set(find(a), find(b)); }
    const loops = new Map(); for (const sg of segs) { const r = find(sg[0]); if (!loops.has(r)) loops.set(r, []); loops.get(r).push(sg); }
    const cap = { pos: [], nor: [], uv: [], si: [], sw: [] }; let capBase = total0;
    const U = Math.abs(N.y) < .9 ? new V3(0, 1, 0).cross(N).normalize() : new V3(1, 0, 0).cross(N).normalize(), Vv = N.clone().cross(U);
    const result = [];
    for (const L of loops.values()) {
      if (L.length < 4) continue;
      const pts = L.flatMap(s => [s[0].w, s[1].w]);
      const center = pts.reduce((a, b) => a.add(b), new V3()).divideScalar(pts.length);
      let radius = 0; for (const p of pts) radius = Math.max(radius, p.distanceTo(center));
      result.push({ center, radius });
      for (const side of [1, -1]) {
        const key = side > 0 ? 'pos' : 'neg', sign = -side;   // each face looks out of its own half
        // bind-space normal through the main bone of this side (all halves still coincide right now)
        let db = SI[L[0][0][key] * 4]; { let bw = -1; for (let k = 0; k < 4; k++) if (SW[L[0][0][key] * 4 + k] > bw) { bw = SW[L[0][0][key] * 4 + k]; db = SI[L[0][0][key] * 4 + k]; } }
        const Mx = new M4().copy(skin.matrixWorld).multiply(skin.bindMatrixInverse).multiply(boneMatrix(db)).multiply(skin.bindMatrix);
        const nb = N.clone().applyMatrix3(M3.setFromMatrix4(Mx).invert()).normalize().multiplyScalar(sign);
        const bc = [0, 0, 0]; let nc = 0;
        for (const s of L) for (const e of s) { const b = posOf(e[key]); bc[0] += b[0]; bc[1] += b[1]; bc[2] += b[2]; nc++; }
        bc[0] /= nc; bc[1] /= nc; bc[2] /= nc;
        const pushV = (bpos, wpos, src) => {
          cap.pos.push(...bpos); cap.nor.push(nb.x, nb.y, nb.z);
          const d = wpos.clone().sub(center);
          cap.uv.push(.5 + d.dot(U) / (radius * 2.05), .5 + d.dot(Vv) / (radius * 2.05));
          for (let k = 0; k < 4; k++) { cap.si.push(SI[src * 4 + k]); cap.sw.push(SW[src * 4 + k]); }
          return capBase++;
        };
        const dent = opts.ring ? 0 : radius * .14; bc[0] -= nb.x * dent; bc[1] -= nb.y * dent; bc[2] -= nb.z * dent;   // the meat sinks a little
        if (opts.ring) {   // the skin's face: a rim of skin and fat; inside it, the cut anatomy shows
          const w = Math.min(.014, radius * .4);
          const inner = (e) => { const bp = posOf(e[key]), dx = bc[0] - bp[0], dy = bc[1] - bp[1], dz = bc[2] - bp[2], l = Math.hypot(dx, dy, dz) || 1, k = Math.min(.85, w / l);
            const wp = e.w.clone().lerp(center, Math.min(.85, w / (e.w.distanceTo(center) || 1))); return pushV([bp[0] + dx * k, bp[1] + dy * k, bp[2] + dz * k], wp, e[key]); };
          for (const [a, b] of L) {
            const ia = pushV(posOf(a[key]), a.w, a[key]), ib = pushV(posOf(b[key]), b.w, b[key]), ja = inner(a), jb = inner(b);
            const f = a.w.clone().sub(center).cross(b.w.clone().sub(center)).dot(N) * sign;
            if (f >= 0) { push3(capTris, ia, ib, jb); push3(capTris, ia, jb, ja); } else { push3(capTris, ib, ia, ja); push3(capTris, ib, ja, jb); }
          }
          continue;
        }
        const c = pushV(bc, center, L[0][0][key]);
        for (const [a, b] of L) {
          const ia = pushV(posOf(a[key]), a.w, a[key]), ib = pushV(posOf(b[key]), b.w, b[key]);
          const f = a.w.clone().sub(center).cross(b.w.clone().sub(center)).dot(N) * sign;
          if (f >= 0) push3(capTris, c, ia, ib); else push3(capTris, c, ib, ia);
        }
      }
    }
    // new geometry
    const total = capBase, g2 = new THREE.BufferGeometry();
    for (const k of names) {
      const a = attrs[k], sz = a.itemSize, arr = new (a.array.constructor)(total * sz);
      arr.set(a.array); arr.set(add[k], a.array.length);
      if (k === 'skinIndex') { for (let i = 0; i < total0 * 4; i++) arr[i] = SI[i]; arr.set(cap.si, total0 * 4); }
      else if (k === 'skinWeight') { for (let i = 0; i < total0 * 4; i++) arr[i] = SW[i]; arr.set(cap.sw, total0 * 4); }
      else if (k === 'position') arr.set(cap.pos, total0 * 3);
      else if (k === 'normal') arr.set(cap.nor, total0 * 3);
      else if (k === 'uv') arr.set(cap.uv, total0 * 2);
      g2.setAttribute(k, new THREE.BufferAttribute(arr, sz, a.normalized));
    }
    skinTris = out;
    g2.setIndex(new THREE.BufferAttribute(joinIdx(), 1));
    g2.addGroup(0, skinTris.n, 0); g2.addGroup(skinTris.n, capTris.n, 1);
    g2.boundingSphere = new THREE.Sphere(new V3(), 1e3);
    const old = geo; geo = g2; skin.geometry = g2; if (old !== original) old.dispose();
    C = null;
    const edge = []; for (const e of edgeCache.values()) edge.push(e.pos, e.neg);
    return { loops: result, segs: segs.length, caps: capTris.n / 3, edge };
  }

  /* No skin may bridge two pieces that are no longer connected: weights on a bone of another piece move to the vertex's
     own piece, and any triangle whose corners belong to different pieces is removed. group: Map bone index -> piece id */
  function unstretch(group, adj) {
    const ok2 = (x, y) => x === y || x < 0 || y < 0 || (adj && adj.has(x < y ? x * 4096 + y : y * 4096 + x));
    const a = geo.attributes, n = a.position.count, si = a.skinIndex.array, sw = a.skinWeight.array, g = new Int32Array(n);
    let changed = false;
    for (let i = 0; i < n; i++) {
      let best = -1, bw = -1, bb = 0;
      for (let k = 0; k < 4; k++) { const w = sw[i * 4 + k]; if (w > bw) { bw = w; bb = si[i * 4 + k]; best = group.has(bb) ? group.get(bb) : -1; } }
      g[i] = best;
      if (best < 0) continue;
      for (let k = 0; k < 4; k++) { const b = si[i * 4 + k]; if (sw[i * 4 + k] > 0 && group.has(b) && !ok2(group.get(b), best)) { si[i * 4 + k] = bb; changed = true; } }
    }
    const keep = L => { const t = L.a, out = U32(L.n + 3); for (let i = 0; i < L.n; i += 3) { const x = g[t[i]], y = g[t[i + 1]], z = g[t[i + 2]]; if (ok2(x, y) && ok2(y, z) && ok2(x, z)) push3(out, t[i], t[i + 1], t[i + 2]); } return out; };
    const s2 = keep(skinTris), c2 = keep(capTris);
    if (s2.n !== skinTris.n || c2.n !== capTris.n) {
      skinTris = s2; capTris = c2;
      geo.setIndex(new THREE.BufferAttribute(joinIdx(), 1));
      geo.clearGroups(); geo.addGroup(0, skinTris.n, 0); geo.addGroup(skinTris.n, capTris.n, 1);
      changed = true;
    }
    if (changed) a.skinIndex.needsUpdate = true;
    return changed;
  }

  /* A hole punched straight through along the view: everything whose screen position is inside the drawn loop is
     removed (triangles crossing the loop's edge are split exactly on it), and the tunnel is lined with flesh walls
     that run from where the loop enters the body to where it comes out the back, skinned so they move with him.
     poly: [[x, y], ...] screen pixels, closed. cam: the camera. W, H: viewport size. */
  function hole(poly, cam, Wd, Hd, o) {
    o = o || {};
    model.updateMatrixWorld(true); prepSkin();
    const attrs = geo.attributes, n = attrs.position.count, names = Object.keys(attrs);
    const PM = new M4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const SX = new Float32Array(n), SY = new Float32Array(n), WP = new Float32Array(n * 3), F = new Float32Array(n);
    // signed distance (px) to the loop: negative inside
    const np = poly.length;
    let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9; for (const [x, y] of poly) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    function sdf(x, y) {
      if (x < bx0 - 40 || x > bx1 + 40 || y < by0 - 40 || y > by1 + 40) return 40;
      let d = 1e9, inside = false;
      for (let i = 0, j = np - 1; i < np; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        const ex = xj - xi, ey = yj - yi, l2 = ex * ex + ey * ey || 1, t = Math.max(0, Math.min(1, ((x - xi) * ex + (y - yi) * ey) / l2));
        d = Math.min(d, Math.hypot(x - xi - ex * t, y - yi - ey * t));
      }
      return inside ? -d : d;
    }
    const v4 = new THREE.Vector4();
    for (let i = 0; i < n; i++) {
      worldPos(i, t3); WP[i * 3] = t3.x; WP[i * 3 + 1] = t3.y; WP[i * 3 + 2] = t3.z;
      v4.set(t3.x, t3.y, t3.z, 1).applyMatrix4(PM);
      SX[i] = (v4.x / v4.w + 1) / 2 * Wd; SY[i] = (1 - v4.y / v4.w) / 2 * Hd;
      F[i] = v4.w > 0 ? sdf(SX[i], SY[i]) : 40;
      if (Math.abs(F[i]) < 1e-3) F[i] = 1e-3;
    }
    // depth of the body under a screen point: every skin surface the view ray passes, nearest first
    const ST = skinTris.a, camPos = new V3().setFromMatrixPosition(cam.matrixWorld);
    // only triangles near the loop on screen can be under it
    const near = [];
    for (let t = 0; t < skinTris.n; t += 3) {
      const a = ST[t], b = ST[t + 1], c = ST[t + 2];
      if (Math.max(SX[a], SX[b], SX[c]) < bx0 - 12 || Math.min(SX[a], SX[b], SX[c]) > bx1 + 12 || Math.max(SY[a], SY[b], SY[c]) < by0 - 12 || Math.min(SY[a], SY[b], SY[c]) > by1 + 12) continue;
      near.push(t);
    }
    function surfaces(x, y) {
      const out = [];
      for (const t of near) {
        const a = ST[t], b = ST[t + 1], c = ST[t + 2];
        const ax = SX[a], ay = SY[a], bxx = SX[b], byy = SY[b], cx = SX[c], cy = SY[c];
        if (x < Math.min(ax, bxx, cx) || x > Math.max(ax, bxx, cx) || y < Math.min(ay, byy, cy) || y > Math.max(ay, byy, cy)) continue;
        const den = (byy - cy) * (ax - cx) + (cx - bxx) * (ay - cy); if (Math.abs(den) < 1e-9) continue;
        const l1 = ((byy - cy) * (x - cx) + (cx - bxx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        const p = new V3(WP[a * 3] * l1 + WP[b * 3] * l2 + WP[c * 3] * l3, WP[a * 3 + 1] * l1 + WP[b * 3 + 1] * l2 + WP[c * 3 + 1] * l3, WP[a * 3 + 2] * l1 + WP[b * 3 + 2] * l2 + WP[c * 3 + 2] * l3);
        out.push({ p, d: p.distanceTo(camPos), v: l1 >= l2 && l1 >= l3 ? a : l2 >= l3 ? b : c, t, sg: Math.sign((bxx - ax) * (cy - ay) - (byy - ay) * (cx - ax)) });
      }
      out.sort((u, w) => u.d - w.d);
      // merge surfaces closer than 5 mm (seams, duplicated vertices)
      const m = []; for (const s of out) if (!m.length || s.d - m[m.length - 1].d > .005) m.push(s);
      return m;
    }
    // the tunnel wall: samples around the loop, each from where the ray enters him to where it leaves
    const ring = [];
    { let per = 0; for (let i = 0; i < np; i++) { const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % np]; per += Math.hypot(x1 - x0, y1 - y0); }
      const step = Math.max(5, per / 64); let acc = 0;
      for (let i = 0; i < np; i++) {
        const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % np], L = Math.hypot(x1 - x0, y1 - y0);
        for (let s = (step - acc) % step; s < L; s += step) { const u = s / L; ring.push([x0 + (x1 - x0) * u, y0 + (y1 - y0) * u]); }
        acc = (acc + L) % step;
      }
    }
    // a gash (shallow) opens only the near surface: triangles facing the same way as the skin under the slit, and no deeper
    let s0 = 0, dMax = 1e9;
    if (o.shallow) {
      const c = o.center ? surfaces(o.center[0], o.center[1]) : [];
      if (!c.length) return { removed: 0, wall: 0, edge: [], front: [], back: [], verts: [] };
      s0 = c[0].sg; let dm = c[0].d;
      for (const [x, y] of ring.filter((r, i) => i % 3 === 0)) { const q = surfaces(x, y); if (q.length) dm = Math.max(dm, q[0].d); }
      dMax = dm + .025;
    }
    const tSign = t => { const a = ST[t], b = ST[t + 1], c = ST[t + 2]; return Math.sign((SX[b] - SX[a]) * (SY[c] - SY[a]) - (SY[b] - SY[a]) * (SX[c] - SX[a])); };
    const vDepth = i => Math.hypot(WP[i * 3] - camPos.x, WP[i * 3 + 1] - camPos.y, WP[i * 3 + 2] - camPos.z);
    const walls = share ? [] : o.shallow ? ring.map(([x, y]) => { const q = surfaces(x, y); return q.length ? [q[0], null] : null; }) : ring.map(([x, y]) => { const s = surfaces(x, y); return s.length >= 2 ? [s[0], s[s.length > 2 && s[1].d - s[0].d < .03 ? 2 : 1]] : null; });
    // split triangles on the loop's edge; keep only the outside
    const add = {}; for (const k of names) add[k] = [];
    let count = n; const ec = new Map();
    const FE = [], XE = [], YE = [], WE = [];   // the same per-vertex data for vertices added by refining
    const fv = i => i < n ? F[i] : FE[i - n], sx = i => i < n ? SX[i] : XE[i - n], sy = i => i < n ? SY[i] : YE[i - n];
    const wpv = (i, c) => i < n ? WP[i * 3 + c] : WE[(i - n) * 3 + c];
    const av = (k, i, c, sz) => i < n ? attrs[k].array[i * sz + c] : add[k][(i - n) * sz + c];
    const newV = (u, w) => {
      const key = u < w ? u * 1e7 + w : w * 1e7 + u; let e = ec.get(key); if (e != null) return e;
      const t = Math.min(.999, Math.max(.001, fv(u) / (fv(u) - fv(w)))), src = fv(u) > 0 ? u : w;
      for (const k of names) {
        const sz = attrs[k].itemSize;
        if (k === 'skinIndex' || k === 'skinWeight') for (let c = 0; c < sz; c++) add[k].push(av(k, src, c, sz));
        else for (let c = 0; c < sz; c++) { const x = av(k, u, c, sz); add[k].push(x + (av(k, w, c, sz) - x) * t); }
      }
      FE.push(1); XE.push(0); YE.push(0); WE.push(0, 0, 0);
      ec.set(key, count); return count++;
    };
    let TL;
    if (o.shallow) {
      // a gash is narrower than his skin's triangles: refine the skin along the slit first, so it can open cleanly
      const mc = new Map();
      const midV = (u, w) => {
        const key = u < w ? u * 1e7 + w : w * 1e7 + u; let e = mc.get(key); if (e != null) return e;
        for (const k of names) {
          const sz = attrs[k].itemSize;
          if (k === 'skinIndex' || k === 'skinWeight') for (let c = 0; c < sz; c++) add[k].push(av(k, u, c, sz));
          else for (let c = 0; c < sz; c++) add[k].push((av(k, u, c, sz) + av(k, w, c, sz)) / 2);
        }
        const wx = (wpv(u, 0) + wpv(w, 0)) / 2, wy = (wpv(u, 1) + wpv(w, 1)) / 2, wz = (wpv(u, 2) + wpv(w, 2)) / 2;
        v4.set(wx, wy, wz, 1).applyMatrix4(PM);
        const X = (v4.x / v4.w + 1) / 2 * Wd, Y = (1 - v4.y / v4.w) / 2 * Hd;
        let f = sdf(X, Y); if (Math.abs(f) < 1e-3) f = 1e-3;
        FE.push(f); XE.push(X); YE.push(Y); WE.push(wx, wy, wz);
        mc.set(key, count); return count++;
      };
      const sgnT = (a, b, c) => Math.sign((sx(b) - sx(a)) * (sy(c) - sy(a)) - (sy(b) - sy(a)) * (sx(c) - sx(a)));
      const dep = i => Math.hypot(wpv(i, 0) - camPos.x, wpv(i, 1) - camPos.y, wpv(i, 2) - camPos.z);
      const front = (a, b, c) => sgnT(a, b, c) === s0 && dep(a) <= dMax && dep(b) <= dMax && dep(c) <= dMax;
      TL = Array.from(view(skinTris));
      const mkey = (u, w) => u < w ? u * 1e7 + w : w * 1e7 + u;
      for (let pass = 0; pass < 3; pass++) {
        // 1) mark the triangles along the slit and give their edges midpoints
        for (let t = 0; t < TL.length; t += 3) {
          const a = TL[t], b = TL[t + 1], c = TL[t + 2];
          const L = Math.max(Math.hypot(sx(a) - sx(b), sy(a) - sy(b)), Math.hypot(sx(b) - sx(c), sy(b) - sy(c)), Math.hypot(sx(c) - sx(a), sy(c) - sy(a)));
          const near = Math.min(Math.abs(fv(a)), Math.abs(fv(b)), Math.abs(fv(c))) < L * .9 || (fv(a) < 0 || fv(b) < 0 || fv(c) < 0);
          if (L > (o.fine || 3) && near && Math.min(fv(a), fv(b), fv(c)) < L && front(a, b, c)) { midV(a, b); midV(b, c); midV(c, a); }
        }
        // 2) split every triangle by the midpoints its edges now have (1, 2 or 3), so no edge is left with a crack
        const nx = [];
        for (let t = 0; t < TL.length; t += 3) {
          let a = TL[t], b = TL[t + 1], c = TL[t + 2];
          let mab = mc.get(mkey(a, b)), mbc = mc.get(mkey(b, c)), mca = mc.get(mkey(c, a));
          const k = (mab != null) + (mbc != null) + (mca != null);
          if (k === 0) { nx.push(a, b, c); continue; }
          if (k === 3) { nx.push(a, mab, mca, mab, b, mbc, mca, mbc, c, mab, mbc, mca); continue; }
          // rotate so the split edges come first: (a,b) always split; for two, (b,c) too
          for (let r = 0; r < 3; r++) {
            const ok = k === 1 ? mab != null : (mab != null && mbc != null);
            if (ok) break;
            [a, b, c] = [b, c, a]; [mab, mbc, mca] = [mbc, mca, mab];
          }
          if (k === 1) nx.push(a, mab, c, mab, b, c);
          else nx.push(mab, b, mbc, a, mab, mbc, a, mbc, c);
        }
        TL = nx;
      }
      var frontT = front;
    } else TL = view(skinTris);
    const out = U32(TL.length + 3000); let removed = 0;
    for (let t = 0; t < TL.length; t += 3) {
      const tri = [TL[t], TL[t + 1], TL[t + 2]], ins = tri.map(i => fv(i) < 0), m = ins[0] + ins[1] + ins[2];
      if (m === 0) { push3(out, tri[0], tri[1], tri[2]); continue; }
      if (o.shallow && !frontT(tri[0], tri[1], tri[2])) { push3(out, tri[0], tri[1], tri[2]); continue; }
      removed++;
      if (m === 3) continue;
      if (m === 1) {   // one corner inside: keep the quad outside it
        let r = 0; while (!ins[r]) r++;
        const o = tri[r], p = tri[(r + 1) % 3], q = tri[(r + 2) % 3], ep = newV(o, p), eq = newV(o, q);
        push3(out, p, q, eq); push3(out, p, eq, ep);
      } else {         // two inside: keep the corner outside
        let r = 0; while (ins[r]) r++;
        const o = tri[r], p = tri[(r + 1) % 3], q = tri[(r + 2) % 3];
        push3(out, o, newV(o, p), newV(o, q));
      }
    }
    // caps of earlier cuts inside the loop go too
    const capKeep = U32(capTris.n + 3);
    for (let t = 0; t < capTris.n; t += 3) { const a = capTris.a[t], b = capTris.a[t + 1], c = capTris.a[t + 2]; if (!(a < n && b < n && c < n && F[a] < 0 && F[b] < 0 && F[c] < 0)) push3(capKeep, a, b, c); }
    capTris = capKeep;
    // wall vertices: bind position = the inverse of the skinning of the vertex they copy their weights from
    const wall = { pos: [], nor: [], uv: [], si: [], sw: [] }, SIa = attrs.skinIndex.array, SWa = attrs.skinWeight.array;
    const Mv = new M4(), Mi = new M4(), N3 = new THREE.Matrix3();
    const cx0 = ring.reduce((s, p) => s + p[0], 0) / Math.max(1, ring.length), cy0 = ring.reduce((s, p) => s + p[1], 0) / Math.max(1, ring.length);
    const wallBase = count;
    let wcount = 0; const wIdx = [];
    function wallVert(sf, inward, u, v) {
      const src = sf.v, e = Mv.elements; e.fill(0);
      for (let k = 0; k < 4; k++) { const w = SWa[src * 4 + k]; if (w <= 0) continue; const o = SIa[src * 4 + k] * 16; for (let q = 0; q < 16; q++) e[q] += w * BM[o + q]; }
      Mi.copy(Mv).invert();
      const bp = sf.p.clone().applyMatrix4(Mi), bn = inward.clone().applyMatrix3(N3.setFromMatrix4(Mi)).normalize();
      wall.pos.push(bp.x, bp.y, bp.z); wall.nor.push(bn.x, bn.y, bn.z); wall.uv.push(u, v);
      for (let k = 0; k < 4; k++) { wall.si.push(SIa[src * 4 + k]); wall.sw.push(SWa[src * 4 + k]); }
      return wallBase + (wcount++);
    }
    const wallTris = [];
    const R = ring.length;
    const vf = [], vb = [], vf2 = [], vb2 = [];
    const viewDir = new V3(0, 0, -1).applyQuaternion(cam.quaternion);
    if (o.shallow) {
      const mids = (o.mid || []).map(([x, y]) => { const q = surfaces(x, y); return q.length ? q[0].p : null; }).filter(Boolean);
      for (let i = 0; i < R; i++) {
        const w = walls[i]; if (!w) { vf.push(-1); vf2.push(-1); continue; }
        const f = w[0].p; let near = null, bd = 1e9; for (const m of mids) { const d = m.distanceTo(f); if (d < bd) { bd = d; near = m; } }
        const inward = near ? near.clone().sub(f) : viewDir.clone().negate(); if (inward.lengthSq() < 1e-9) inward.copy(viewDir).negate(); inward.normalize();
        const ang = Math.atan2(ring[i][1] - cy0, ring[i][0] - cx0);
        vf.push(wallVert(w[0], inward, .5 + .49 * Math.cos(ang), .5 + .49 * Math.sin(ang)));
        vf2.push(wallVert({ p: f.clone().addScaledVector(viewDir, o.depth || .011), v: w[0].v }, inward, .5 + .42 * Math.cos(ang), .5 + .42 * Math.sin(ang)));
      }
      for (let i = 0; i < R; i++) {
        const j = (i + 1) % R; if (vf[i] < 0 || vf[j] < 0) continue;
        if (walls[i][0].p.distanceTo(walls[j][0].p) > .04) continue;
        wallTris.push(vf[i], vf2[i], vf[j], vf[j], vf2[i], vf2[j]);
      }
    } else
    for (let i = 0; i < R; i++) {
      const w = walls[i]; if (!w) { vf.push(-1); vb.push(-1); vf2.push(-1); vb2.push(-1); continue; }
      const ang = Math.atan2(ring[i][1] - cy0, ring[i][0] - cx0);
      const front = w[0].p, back = w[1].p, mid = front.clone().add(back).multiplyScalar(.5);
      // inward: towards the loop's centre line, across the tunnel
      const cen = new V3(); { const rays = [ring[(i + (R >> 1)) % R]]; const o = walls[(i + (R >> 1)) % R]; if (o) cen.copy(o[0].p).add(o[1].p).multiplyScalar(.5); else cen.copy(mid); }
      const inward = cen.clone().sub(mid); inward.addScaledVector(back.clone().sub(front).normalize(), -inward.dot(back.clone().sub(front).normalize())); if (inward.lengthSq() < 1e-8) inward.set(0, 1, 0); inward.normalize();
      const u = .5 + .49 * Math.cos(ang), r2 = .49;
      const dir = back.clone().sub(front), th = dir.length(); dir.divideScalar(th || 1);
      const dd = Math.min(.016, th * .45);
      vf.push(wallVert(w[0], inward, u, .5 + r2 * Math.sin(ang)));
      vb.push(wallVert(w[1], inward, u, .5 + r2 * Math.sin(ang)));
      vf2.push(wallVert({ p: front.clone().addScaledVector(dir, dd), v: w[0].v }, inward, .5 + .41 * Math.cos(ang), .5 + .41 * Math.sin(ang)));
      vb2.push(wallVert({ p: back.clone().addScaledVector(dir, -dd), v: w[1].v }, inward, .5 + .41 * Math.cos(ang), .5 + .41 * Math.sin(ang)));
    }
    if (!o.shallow) for (let i = 0; i < R; i++) {
      const j = (i + 1) % R; if (vf[i] < 0 || vf[j] < 0) continue;
      if (walls[i][0].p.distanceTo(walls[j][0].p) > .06 || walls[i][1].p.distanceTo(walls[j][1].p) > .06) continue;   // the loop left the body here
      wallTris.push(vf[i], vf2[i], vf[j], vf[j], vf2[i], vf2[j], vb[i], vb2[i], vb[j], vb[j], vb2[i], vb2[j]);
    }
    for (let t = 0; t < wallTris.length; t += 3) push3(capTris, wallTris[t], wallTris[t + 1], wallTris[t + 2]);
    // assemble
    const total = count + wcount, g2 = new THREE.BufferGeometry();
    for (const k of names) {
      const a = attrs[k], sz = a.itemSize, arr = new (a.array.constructor)(total * sz);
      arr.set(a.array); arr.set(add[k], a.array.length);
      const off = count * sz;
      if (k === 'position') arr.set(wall.pos, off); else if (k === 'normal') arr.set(wall.nor, off); else if (k === 'uv') arr.set(wall.uv, off);
      else if (k === 'skinIndex') arr.set(wall.si, off); else if (k === 'skinWeight') arr.set(wall.sw, off);
      g2.setAttribute(k, new THREE.BufferAttribute(arr, sz, a.normalized));
    }
    skinTris = out;
    g2.setIndex(new THREE.BufferAttribute(joinIdx(), 1));
    g2.addGroup(0, skinTris.n, 0); g2.addGroup(skinTris.n, capTris.n, 1);
    g2.boundingSphere = new THREE.Sphere(new V3(), 1e3);
    const old = geo; geo = g2; skin.geometry = g2; if (old !== original) old.dispose();
    const edge = [...ec.values()];
    const fr = walls.filter(Boolean);
    return { removed, wall: wallTris.length / 3, edge, front: fr.map(w => w[0].p), back: fr.filter(w => w[1]).map(w => w[1].p), verts: fr.map(w => w[0].v) };
  }

  /* Fast ray test for the skinned body. three.js re-skins three vertices per triangle for every ray (100k+ per ray);
     here the skinned positions are computed once per frame and reused by every ray in that frame. */
  let RC = null, rcStamp = -1;
  const e1 = new V3(), e2 = new V3(), pv = new V3(), tv = new V3(), qv = new V3(), A = new V3(), B = new V3(), Cc = new V3();
  function rcPositions() {
    const stamp = slicerFrame.n;
    if (RC && rcStamp === stamp && RC.geo === geo) return RC;
    model.updateMatrixWorld(true); prepSkin();
    const n = geo.attributes.position.count, P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { worldPos(i, t3); P[i * 3] = t3.x; P[i * 3 + 1] = t3.y; P[i * 3 + 2] = t3.z; }
    let cx = 0, cy = 0, cz = 0; for (let i = 0; i < n; i++) { cx += P[i * 3]; cy += P[i * 3 + 1]; cz += P[i * 3 + 2]; }
    RC = { geo, P }; rcStamp = stamp;
    return RC;
  }
  if (!share) skin.raycast = function (raycaster, intersects) {
    const { P } = rcPositions(), ray = raycaster.ray, o = ray.origin, d = ray.direction, idx = geo.index.array;
    const groups = geo.groups, end = groups.length > 1 ? groups[1].start + groups[1].count : idx.length;
    let best = null;
    for (let t = 0; t < end; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      A.set(P[a * 3], P[a * 3 + 1], P[a * 3 + 2]); B.set(P[b * 3], P[b * 3 + 1], P[b * 3 + 2]); Cc.set(P[c * 3], P[c * 3 + 1], P[c * 3 + 2]);
      e1.subVectors(B, A); e2.subVectors(Cc, A); pv.crossVectors(d, e2);
      const det = e1.dot(pv); if (det > -1e-9 && det < 1e-9) continue;
      const inv = 1 / det; tv.subVectors(o, A);
      const u = tv.dot(pv) * inv; if (u < 0 || u > 1) continue;
      qv.crossVectors(tv, e1); const w = d.dot(qv) * inv; if (w < 0 || u + w > 1) continue;
      const dist = e2.dot(qv) * inv; if (dist < raycaster.near || dist > raycaster.far) continue;
      intersects.push({ distance: dist, point: o.clone().addScaledVector(d, dist), face: { a, b, c }, faceIndex: t / 3, object: this });
    }
  };

  // vertices weighted both to some of these bones and to others (the seam between two parts)
  function mixed(bones) {
    const a = geo.attributes, si = a.skinIndex.array, sw = a.skinWeight.array, out = [];
    for (let i = 0; i < a.position.count; i++) { let inn = false, outB = false; for (let k = 0; k < 4; k++) if (sw[i * 4 + k] > 0) { if (bones.has(si[i * 4 + k])) inn = true; else outB = true; } if (inn && outB) out.push(i); }
    return out;
  }
  function spare() { const s = SPARE.find(s => !s.used); if (s) s.used = true; return s; }
  // drive a spare bone so its vertices follow `now` relative to where the piece was at the cut
  function driveSpare(s) {
    if (!s.T0inv) return;
    const W = new M4().multiplyMatrices(s.Tnow, s.T0inv).multiply(s.B0);
    s.bone.matrix.copy(new M4().copy(model.matrixWorld).invert().multiply(W));
    s.bone.matrixWorldNeedsUpdate = true;
  }
  function reset() {
    if (geo !== original) geo.dispose();
    geo = original.clone(); skin.geometry = geo; prepare(geo);
    geo.boundingSphere = new THREE.Sphere(new V3(), 1e3); geo.boundingBox = null;
    for (const s of SPARE) { s.used = false; s.T0inv = null; s.bone.matrix.identity(); }
  }
  return { classify, cut, hole, unstretch, mixed, spare, driveSpare, reset, boneIndex, SPARE, skeleton: nsk, mesh: skin, get geometry() { return geo; } };
}
