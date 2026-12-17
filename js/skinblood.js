/* Blood running down the skin.
   Each rivulet walks vertex to vertex over the skinned mesh, always downhill in the body's CURRENT pose,
   painting a per-vertex blood amount as it goes. It thins out as it runs, and where it can't go any
   lower (the bottom of an arm, the chin, a fingertip) it gathers and drips off onto the floor. */
function makeSkinBlood(mesh, blood) {
  const V3 = THREE.Vector3, rnd = (a, b) => a + Math.random() * (b - a);
  let g, N, off, nb, amt, attr, nAttr, si, sw;
  // (re)build vertex adjacency and the blood attribute for the current geometry (the slicer replaces it)
  function bind(geo) {
    const prev = amt;
    g = geo; N = g.attributes.position.count;
    const idx = g.index.array, cnt = new Uint32Array(N + 1);
    for (let i = 0; i < idx.length; i++) cnt[idx[i] + 1] += 2;
    for (let i = 0; i < N; i++) cnt[i + 1] += cnt[i];
    const tmpNb = new Int32Array(cnt[N]), fill = cnt.slice(0, N);
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      tmpNb[fill[a]++] = b; tmpNb[fill[a]++] = c; tmpNb[fill[b]++] = a; tmpNb[fill[b]++] = c; tmpNb[fill[c]++] = a; tmpNb[fill[c]++] = b;
    }
    off = cnt; nb = tmpNb;   // neighbours may repeat; the downhill walk doesn't care
    const ex = g.attributes.blood;
    amt = ex && ex.count === N ? ex.array : new Float32Array(N);
    if (!ex || ex.count !== N) { if (prev) amt.set(prev.subarray(0, Math.min(prev.length, N))); }
    attr = new THREE.BufferAttribute(amt, 1); attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('blood', attr);
    nAttr = g.attributes.normal; si = g.attributes.skinIndex; sw = g.attributes.skinWeight;
  }
  bind(mesh.geometry);

  // the skin shader: blood colour where there is blood, wet and glossy, darker where it's thick
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float blood;\nvarying float vBlood;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlood = blood;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBlood;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float bl = smoothstep(.16, .42, vBlood);
        vec3 bc = mix(vec3(.2,.006,.01), vec3(.07,.0,.003), smoothstep(.6, 2.2, vBlood));
        diffuseColor.rgb = mix(diffuseColor.rgb, bc, bl);
        if (gl_FrontFacing) diffuseColor.rgb = vec3(.2, .012, .02);   // this model's outside is wound as back faces: front faces are the inside`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .14, bl); if (gl_FrontFacing) roughnessFactor = .22;');
  };
  m.side = THREE.DoubleSide;   // (already double-sided in the model) holes in the skin show raw flesh
  m.customProgramCacheKey = () => 'skinblood';
  m.needsUpdate = true;

  const cache = new Map();
  function wp(i) {
    let p = cache.get(i);
    if (!p) { p = new V3(); mesh.boneTransform(i, p); p.applyMatrix4(mesh.matrixWorld); cache.set(i, p); }
    return p;
  }
  // world normal of a vertex, through its main bone
  const M = new THREE.Matrix4(), M3 = new THREE.Matrix3();
  function wn(i) {
    let best = 0, bw = -1;
    const W = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], I = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)];
    for (let k = 0; k < 4; k++) if (W[k] > bw) { bw = W[k]; best = I[k]; }
    const sk = mesh.skeleton;
    M.multiplyMatrices(sk.bones[best].matrixWorld, sk.boneInverses[best]).multiply(mesh.bindMatrix);
    return new V3().fromBufferAttribute(nAttr, i).applyMatrix3(M3.setFromMatrix4(M)).normalize();
  }

  let dirty = false, upT = 0;
  function paint(i, a) {
    amt[i] = Math.min(3, amt[i] + a);
    for (let k = off[i]; k < off[i + 1]; k++) { const j = nb[k]; amt[j] = Math.min(3, amt[j] + a * .45); }
    dirty = true;
  }
  // a patch of blood around a wound
  function splash(v0, radius, a) {
    const c = wp(v0).clone(), seen = new Set([v0]), q = [v0];
    while (q.length) {
      const i = q.pop(), d = wp(i).distanceTo(c);
      if (d > radius) continue;
      const f = 1 - d / radius;
      amt[i] = Math.min(3, amt[i] + a * f * (.75 + .5 * Math.random()));
      for (let k = off[i]; k < off[i + 1]; k++) { const j = nb[k]; if (!seen.has(j)) { seen.add(j); q.push(j); } }
    }
    dirty = true;
    cache.clear();
  }
  function nearest(p) {
    mesh.skeleton.update();
    let best = 0, bd = 1e9; const t = new V3();
    for (let i = 0; i < N; i += 1) {
      mesh.boneTransform(i, t); t.applyMatrix4(mesh.matrixWorld);
      const d = t.distanceToSquared(p);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  const RIV = [];
  function feed(v0, vol) {
    if (RIV.length > 90) return;
    RIV.push({ v: v0, vol, dir: new V3(0, -1, 0), budget: 0, stuck: 0, age: 0 });
  }
  const D = new V3();
  function update(dt) {
    if (dt <= 0) return;
    cache.clear();
    mesh.skeleton.update();
    for (let r = RIV.length - 1; r >= 0; r--) {
      const R = RIV[r];
      R.age += dt;
      R.budget += (.035 + .16 * Math.min(1, R.vol)) * dt;
      let steps = 0;
      while (R.budget > 0 && steps++ < 8) {
        const cur = wp(R.v);
        let best = -1, bs = -1e9, bp = null, be = 0;
        for (let k = off[R.v]; k < off[R.v + 1]; k++) {
          const j = nb[k], p = wp(j);
          D.subVectors(p, cur);
          const e = D.length() || 1e-6, dy = -D.y / e;
          if (dy < .1) continue;   // needs a real slope
          const s = dy + .55 * D.dot(R.dir) / e + Math.random() * .3;
          if (s > bs) { bs = s; best = j; bp = p; be = e; }
        }
        if (best < 0) {
          // can't go lower: gather, then drip off if it's hanging under something; soak in if it's a flat top
          R.stuck += dt; R.budget = 0;
          if (R.stuck > .35) {
            R.stuck = 0;
            const n = wn(R.v);
            if (n.y < .35) {
              blood.emit(cur.clone().addScaledVector(n, .004).add(new V3(0, -.004, 0)), new V3(rnd(-.05, .05), -.25, rnd(-.05, .05)), rnd(.0032, .0055));
              R.vol -= .22;
            } else { paint(R.v, .5); R.vol -= .35; }
          }
          break;
        }
        R.dir.subVectors(bp, cur).normalize();
        R.budget -= be; R.v = best; R.stuck = 0;
        R.vol -= be * 1.6;
        paint(best, .3 + .3 * Math.min(1, R.vol));
      }
      if (R.vol <= 0 || R.age > 40) { RIV[r] = RIV[RIV.length - 1]; RIV.pop(); }
    }
    upT += dt;
    if (dirty && upT > .05) { attr.needsUpdate = true; dirty = false; upT = 0; }
  }
  // soak the skin around a list of vertices (the edge of a cut): full at the edge, fading over a few rings
  function soak(list, a, rings) {
    let front = list.filter(i => i < N), seen = new Set(front), k = a;
    for (let r = 0; r <= rings && front.length; r++) {
      const next = [];
      for (const i of front) { amt[i] = Math.max(amt[i], k * rnd(.8, 1.2)); for (let q = off[i]; q < off[i + 1]; q++) { const j = nb[q]; if (!seen.has(j)) { seen.add(j); next.push(j); } } }
      front = next; k *= .72;
    }
    attr.needsUpdate = true;
  }
  function clear() { amt.fill(0); RIV.length = 0; attr.needsUpdate = true; }
  return { feed, splash, soak, nearest, update, clear, RIV, rebuild: () => bind(mesh.geometry) };
}
