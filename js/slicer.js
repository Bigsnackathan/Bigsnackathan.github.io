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
function makeSlicer(model, skin) {
  const V3 = THREE.Vector3, M4 = THREE.Matrix4;
  const original = skin.geometry;
  let geo = original.clone();
  skin.geometry = geo;
  geo.boundingSphere = new THREE.Sphere(new V3(), 1e3); geo.boundingBox = null;

  // spare bones for pieces of a part cut through the middle
  const sk = skin.skeleton, base = sk.bones.length, SPARE = [];
  for (let i = 0; i < 40; i++) {
    const b = new THREE.Bone(); b.name = 'CutPiece' + i; b.matrixAutoUpdate = false; model.add(b);
    SPARE.push({ bone: b, idx: base + i, used: false });
  }
  const nsk = new THREE.Skeleton(sk.bones.concat(SPARE.map(s => s.bone)), sk.boneInverses.concat(SPARE.map(() => new M4())));
  skin.bind(nsk, skin.bindMatrix);
  const boneIndex = b => skin.skeleton.bones.indexOf(b);

  // the cut face
  const fleshTex = (() => {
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
  const fleshMat = new THREE.MeshStandardMaterial({ map: fleshTex, roughness: .2, metalness: 0, skinning: true, side: THREE.DoubleSide });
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
        const dent = radius * .14; bc[0] -= nb.x * dent; bc[1] -= nb.y * dent; bc[2] -= nb.z * dent;   // the meat sinks a little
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
  return { classify, cut, unstretch, mixed, spare, driveSpare, reset, boneIndex, SPARE, get geometry() { return geo; } };
}
