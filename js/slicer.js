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
  for (let i = 0; i < 10; i++) {
    const b = new THREE.Bone(); b.name = 'CutPiece' + i; b.matrixAutoUpdate = false; model.add(b);
    SPARE.push({ bone: b, idx: base + i, used: false });
  }
  const nsk = new THREE.Skeleton(sk.bones.concat(SPARE.map(s => s.bone)), sk.boneInverses.concat(SPARE.map(() => new M4())));
  skin.bind(nsk, skin.bindMatrix);
  const boneIndex = b => skin.skeleton.bones.indexOf(b);

  // the cut face
  const fleshTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), C = 128;
    g.fillStyle = '#5a2a28'; g.fillRect(0, 0, 256, 256);
    const ring = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(C, C, r, 0, 7); g.fill(); };
    ring(128, '#8f8885'); ring(121, '#e7cfa6'); ring(112, '#d9b98d');           // skin, fat
    const m = g.createRadialGradient(C, C, 10, C, C, 112);
    m.addColorStop(0, '#9e1a22'); m.addColorStop(.7, '#86121a'); m.addColorStop(1, '#6a0d14');
    g.fillStyle = m; g.beginPath(); g.arc(C, C, 110, 0, 7); g.fill();          // muscle
    g.strokeStyle = 'rgba(40,0,4,.35)'; g.lineWidth = 2;
    for (let i = 0; i < 26; i++) { const a = Math.random() * 6.3, r0 = 30 + Math.random() * 30; g.beginPath(); g.moveTo(C + Math.cos(a) * r0, C + Math.sin(a) * r0); g.lineTo(C + Math.cos(a + .2) * 108, C + Math.sin(a + .2) * 108); g.stroke(); }
    g.strokeStyle = 'rgba(230,200,190,.35)'; g.lineWidth = 1.5;
    for (let i = 0; i < 7; i++) { const a = Math.random() * 6.3; g.beginPath(); g.arc(C, C, 40 + Math.random() * 60, a, a + .8); g.stroke(); }  // fascia
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(${40 + Math.random() * 40 | 0},0,4,${.3 + Math.random() * .4})`; g.beginPath(); g.arc(C + (Math.random() - .5) * 190, C + (Math.random() - .5) * 190, 2 + Math.random() * 6, 0, 7); g.fill(); }
    ring(30, '#efe6d2'); ring(24, '#dccdb0'); ring(13, '#9b2a2a'); ring(8, '#6e1414');   // bone and marrow
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
  })();
  const fleshMat = new THREE.MeshStandardMaterial({ map: fleshTex, roughness: .32, metalness: 0, skinning: true, side: THREE.DoubleSide });
  const skinMat = Array.isArray(skin.material) ? skin.material[0] : skin.material;
  skin.material = [skinMat, fleshMat];

  let skinTris, capTris;
  function prepare(g) {
    const ix = g.index.array;
    skinTris = Array.from(ix); capTris = [];
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups(); g.addGroup(0, skinTris.length, 0);
  }
  prepare(geo);

  const t3 = new V3(), M = new M4(), M3 = new THREE.Matrix3();
  function boneMatrix(i) { const b = skin.skeleton.bones[i]; return new M4().multiplyMatrices(b.matrixWorld, skin.skeleton.boneInverses[i]); }

  /* spec: { S: Set of bone indices leaving with the piece, D: bone index for the rest of the piece's vertices,
             X: bone index that stays (takes weights of leaving bones on this side), cand: Set of bone indices that may
             be split, seed: Set of bone indices to grow the piece from } */
  function slice(P0, N, spec) {
    model.updateMatrixWorld(true); skin.skeleton.update();
    const attrs = geo.attributes, n = attrs.position.count, si = attrs.skinIndex, sw = attrs.skinWeight;
    const dist = new Float32Array(n).fill(NaN), W = new Float32Array(n * 3), dom = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) { const w = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)][k], b = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)][k]; if (w > bw) { bw = w; best = b; } }
      dom[i] = best;
      let any = false;
      for (let k = 0; k < 4; k++) if ([sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)][k] > 0 && spec.cand.has([si.getX(i), si.getY(i), si.getZ(i), si.getW(i)][k])) any = true;
      if (!any) continue;
      skin.boneTransform(i, t3); t3.applyMatrix4(skin.matrixWorld);
      W[i * 3] = t3.x; W[i * 3 + 1] = t3.y; W[i * 3 + 2] = t3.z;
      dist[i] = (t3.x - P0.x) * N.x + (t3.y - P0.y) * N.y + (t3.z - P0.z) * N.z;
    }
    // adjacency over the current skin triangles
    const adj = new Map(); const link = (a, b) => { let s = adj.get(a); if (!s) adj.set(a, s = []); s.push(b); };
    for (let i = 0; i < skinTris.length; i += 3) { const a = skinTris[i], b = skinTris[i + 1], c = skinTris[i + 2]; link(a, b); link(a, c); link(b, a); link(b, c); link(c, a); link(c, b); }
    // grow the piece from its own bones on the far side
    const inD = new Uint8Array(n), q = [];
    for (let i = 0; i < n; i++) if (dist[i] > 0 && spec.seed.has(dom[i]) && adj.has(i)) { inD[i] = 1; q.push(i); }
    if (!q.length) return null;
    const grow = spec.grow || spec.cand;
    const nb = spec.near, nr2 = nb ? nb.r * nb.r : 0;
    const ok = j => grow.has(dom[j]) || (nb && nb.bones.has(dom[j]) && (W[j * 3] - P0.x) ** 2 + (W[j * 3 + 1] - P0.y) ** 2 + (W[j * 3 + 2] - P0.z) ** 2 < nr2);
    while (q.length) { const i = q.pop(); for (const j of adj.get(i) || []) if (!inD[j] && dist[j] > 0 && ok(j)) { inD[j] = 1; q.push(j); } }

    // new vertex storage
    const names = Object.keys(attrs), add = {}; for (const k of names) add[k] = [];
    let count = n;
    const newVert = (u, w, t, side) => {
      for (const k of names) {
        const a = attrs[k], sz = a.itemSize, arr = a.array;
        if (k === 'skinIndex' || k === 'skinWeight') { const src = side ? (inD[u] ? u : w) : (inD[u] ? w : u); for (let c = 0; c < sz; c++) add[k].push(arr[src * sz + c]); }
        else for (let c = 0; c < sz; c++) add[k].push(arr[u * sz + c] + (arr[w * sz + c] - arr[u * sz + c]) * t);
      }
      return count++;
    };
    const edgeCache = new Map(), segs = [], wp = [];
    const cutEdge = (u, w) => {
      const key = u < w ? u * 1e6 + w : w * 1e6 + u;
      let e = edgeCache.get(key);
      if (e) return e;
      let t = .5;
      if (!isNaN(dist[u]) && !isNaN(dist[w]) && dist[u] !== dist[w]) t = Math.min(.98, Math.max(.02, dist[u] / (dist[u] - dist[w])));
      const p = [], d = [];
      e = { p: newVert(u, w, t, 0), d: newVert(u, w, t, 1) };
      const pu = isNaN(dist[u]) ? null : [W[u * 3], W[u * 3 + 1], W[u * 3 + 2]], pw = isNaN(dist[w]) ? null : [W[w * 3], W[w * 3 + 1], W[w * 3 + 2]];
      e.plane = !!(pu && pw) && (dist[u] > 0) !== (dist[w] > 0);
      e.w = pu && pw ? new V3(pu[0] + (pw[0] - pu[0]) * t, pu[1] + (pw[1] - pu[1]) * t, pu[2] + (pw[2] - pu[2]) * t) : null;
      edgeCache.set(key, e); return e;
    };
    const out = [];
    for (let i = 0; i < skinTris.length; i += 3) {
      const tri = [skinTris[i], skinTris[i + 1], skinTris[i + 2]], m = inD[tri[0]] + inD[tri[1]] + inD[tri[2]];
      if (m === 0 || m === 3) { out.push(tri[0], tri[1], tri[2]); continue; }
      // rotate so the odd one out is first, keeping the winding
      const oddSide = m === 1 ? 1 : 0;
      let r = 0; while (inD[tri[r]] !== oddSide) r++;
      const o = tri[r], p = tri[(r + 1) % 3], qv = tri[(r + 2) % 3];
      const eop = cutEdge(o, p), eoq = cutEdge(o, qv);
      const oo = oddSide ? 'd' : 'p', ot = oddSide ? 'p' : 'd';
      out.push(o, eop[oo], eoq[oo]);
      out.push(p, qv, eoq[ot], p, eoq[ot], eop[ot]);
      if (eop.plane && eoq.plane) segs.push([eop, eoq]);
    }
    // re-skin
    const nCount = count, SI = new Float32Array(nCount * 4), SW = new Float32Array(nCount * 4);
    const take = (k, arr) => { const a = attrs[k].array; arr.set(a); arr.set(add[k], a.length); };
    take('skinIndex', SI); take('skinWeight', SW);
    const distal = new Uint8Array(nCount); distal.set(inD);
    for (const e of edgeCache.values()) distal[e.d] = 1;
    const prox = new Uint8Array(nCount);
    for (let i = 0; i < n; i++) if (!inD[i] && !isNaN(dist[i])) prox[i] = 1;
    for (const e of edgeCache.values()) prox[e.p] = 1;
    function reskin(i, toward, keep) {
      for (let k = 0; k < 4; k++) { const b = SI[i * 4 + k]; if (SW[i * 4 + k] > 0 && keep(b) === false) SI[i * 4 + k] = toward; }
    }
    for (let i = 0; i < nCount; i++) {
      if (distal[i]) reskin(i, spec.D, b => spec.S.has(b));
      else if (prox[i]) reskin(i, spec.X, b => !spec.S.has(b) && b !== spec.D);
    }
    // caps: one fan per side, from the centre of the cut
    const capAdd = { pos: [], nor: [], uv: [], si: [], sw: [] };
    let capBase = nCount;
    // separate loops (a cut can cross the body in more than one place): one cap per loop
    const par = new Map(); const find = x => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
    for (const [a, b] of segs) { for (const e of [a, b]) if (!par.has(e)) par.set(e, e); par.set(find(a), find(b)); }
    const loops = new Map(); for (const sg of segs) { const r = find(sg[0]); if (!loops.has(r)) loops.set(r, []); loops.get(r).push(sg); }
    let center = null, radius = 0, best = 0;
    for (const L of loops.values()) {
      if (L.length < 4) continue;
      const pts = L.flatMap(s => [s[0].w, s[1].w]).filter(Boolean);
      const c = pts.reduce((a, b) => a.add(b), new V3()).divideScalar(pts.length);
      let r = 0; for (const p of pts) r = Math.max(r, p.distanceTo(c));
      if (L.length > best) { best = L.length; center = c; radius = r; }
      buildCap(L, c, r);
    }
    function buildCap(segs, center, radius) {
    const cutPts = segs.flatMap(s => [s[0].w, s[1].w]).filter(Boolean);
    if (cutPts.length >= 6) {
      center = cutPts.reduce((a, b) => a.add(b), new V3()).divideScalar(cutPts.length);
      for (const p of cutPts) radius = Math.max(radius, p.distanceTo(center));
      const U = Math.abs(N.y) < .9 ? new V3(0, 1, 0).cross(N).normalize() : new V3(1, 0, 0).cross(N).normalize(), Vv = N.clone().cross(U);
      // bind-space normal: undo the current skinning of the side that stays
      const Mx = new M4().copy(skin.matrixWorld).multiply(skin.bindMatrixInverse).multiply(boneMatrix(spec.X)).multiply(skin.bindMatrix);
      const nb = N.clone().applyMatrix3(M3.setFromMatrix4(Mx).invert()).normalize();
      const P = attrs.position.array, posAll = (i) => i < n ? [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]] : add.position.slice((i - n) * 3, (i - n) * 3 + 3);
      const bindCenter = [0, 0, 0]; let nc = 0;
      for (const s of segs) for (const e of s) { const b = posAll(e.p); bindCenter[0] += b[0]; bindCenter[1] += b[1]; bindCenter[2] += b[2]; nc++; }
      for (let k = 0; k < 3; k++) bindCenter[k] /= nc;
      const pushV = (bpos, wpos, side, srcIdx, sign) => {
        capAdd.pos.push(...bpos); capAdd.nor.push(nb.x * sign, nb.y * sign, nb.z * sign);
        const d = wpos ? wpos.clone().sub(center) : new V3();
        capAdd.uv.push(.5 + d.dot(U) / (radius * 2.05), .5 + d.dot(Vv) / (radius * 2.05));
        for (let k = 0; k < 4; k++) { capAdd.si.push(SI[srcIdx * 4 + k]); capAdd.sw.push(SW[srcIdx * 4 + k]); }
        return capBase++;
      };
      for (const side of [0, 1]) {
        const sign = side ? -1 : 1, key = side ? 'd' : 'p';
        const anyIdx = segs[0][0][key];
        const c = pushV(bindCenter, center, side, anyIdx, sign);
        for (const [a, b] of segs) {
          if (!a.w || !b.w) continue;
          const ia = pushV(posAll(a[key]), a.w, side, a[key], sign), ib = pushV(posAll(b[key]), b.w, side, b[key], sign);
          const f = a.w.clone().sub(center).cross(b.w.clone().sub(center)).dot(N) * sign;
          if (f >= 0) capTris.push(c, ia, ib); else capTris.push(c, ib, ia);
        }
      }
    }
    }
    // build the new geometry
    const total = capBase, g2 = new THREE.BufferGeometry();
    for (const k of names) {
      const a = attrs[k], sz = a.itemSize, arr = new (a.array.constructor)(total * sz);
      arr.set(a.array); arr.set(add[k], a.array.length);
      if (k === 'skinIndex') { for (let i = 0; i < nCount * 4; i++) arr[i] = SI[i]; arr.set(capAdd.si, nCount * 4); }
      else if (k === 'skinWeight') { for (let i = 0; i < nCount * 4; i++) arr[i] = SW[i]; arr.set(capAdd.sw, nCount * 4); }
      else if (k === 'position') arr.set(capAdd.pos, nCount * 3);
      else if (k === 'normal') arr.set(capAdd.nor, nCount * 3);
      else if (k === 'uv') arr.set(capAdd.uv, nCount * 2);
      g2.setAttribute(k, new THREE.BufferAttribute(arr, sz, a.normalized));
    }
    g2.setIndex(new THREE.BufferAttribute(new Uint32Array(out.concat(capTris)), 1));
    skinTris = out;
    g2.addGroup(0, out.length, 0); g2.addGroup(out.length, capTris.length, 1);
    g2.boundingSphere = new THREE.Sphere(new V3(), 1e3);
    const old = geo; geo = g2; skin.geometry = g2; if (old !== original) old.dispose();
    return { center, radius, verts: inD.reduce((a, b) => a + b, 0), caps: capTris.length / 3, segs: segs.length };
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
  return { slice, spare, driveSpare, reset, boneIndex, SPARE, get geometry() { return geo; } };
}
