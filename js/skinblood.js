/* Blood running down the skin.
   Each rivulet walks vertex to vertex over the skinned mesh, always downhill in the body's CURRENT pose,
   painting a per-vertex blood amount as it goes. It thins out as it runs, and where it can't go any
   lower (the bottom of an arm, the chin, a fingertip) it gathers and drips off onto the floor. */
function makeSkinBlood(mesh, blood) {
  const V3 = THREE.Vector3, rnd = (a, b) => a + Math.random() * (b - a);
  let g, N, off, nb, amt, attr, nAttr, si, sw, bru, bAttr, bruT = new Float32Array(0), bruising = false;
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
    // bruises: the shown amount (attribute) creeps toward a target as the bruise comes up
    const eb = g.attributes.bruise, pb = bru;
    bru = eb && eb.count === N ? eb.array : new Float32Array(N);
    if ((!eb || eb.count !== N) && pb) bru.set(pb.subarray(0, Math.min(pb.length, N)));
    bAttr = new THREE.BufferAttribute(bru, 1); bAttr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('bruise', bAttr);
    const t2 = new Float32Array(N); t2.set(bruT.subarray(0, Math.min(bruT.length, N))); bruT = t2;
    nAttr = g.attributes.normal; si = g.attributes.skinIndex; sw = g.attributes.skinWeight;
  }
  bind(mesh.geometry);

  // the skin shader: blood colour where there is blood, wet and glossy, darker where it's thick
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  // dents: flesh and cloth give under an impact (a punch, a bullet, a blade) and spring back, before anything tears.
  // Up to 8 at once, in the body's own (bind) space so they move with him: xyz = centre, w = depth; DR = radius
  const DENT = [], DR = [], DT = [];
  for (let i = 0; i < 8; i++) { DENT.push(new THREE.Vector4(0, 0, 0, 0)); DR.push(.05); DT.push(9); }
  let dentI = 0;
  mesh.userData.dentU = { dents: DENT, dentR: DR };   // the outline dents with the flesh
  m.onBeforeCompile = sh => {
    sh.uniforms.dents = { value: DENT }; sh.uniforms.dentR = { value: DR };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float blood;\nattribute float bruise;\nattribute float cloth;\nvarying float vBlood;\nvarying float vBruise;\nvarying float vCloth;\nvarying vec3 vBind;\nuniform vec4 dents[8];\nuniform float dentR[8];')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vBlood = blood; vBruise = bruise; vCloth = cloth; vBind = position;
for (int i = 0; i < 8; i++) { vec3 dd = position - dents[i].xyz; float r = dentR[i]; float f = exp(-dot(dd, dd) / (r * r)); transformed += objectNormal * dents[i].w * f; }   // this model's normals point inward`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBlood;\nvarying float vBruise;\nvarying float vCloth;\nvarying vec3 vBind;\nfloat hsh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }')
      .replace('#include <color_fragment>', `#include <color_fragment>
        // what he's wearing: tan skin, teal shirt, blue denim overalls, grey shoes (colours given in sRGB)
        // which garment, worked out per pixel from where this point sits on him in the T-pose (crisp edges, any mesh)
        float ax = abs(vBind.x), y = vBind.y;
        float cl = y < .088 ? 3. : ax >= .528 ? 0. : (ax > .132 && y > 1.29) ? 1. : y >= 1.43 ? 0. : y < 1.265 ? 2. : (ax > .048 && ax < .086) ? 2. : 1.;
        vec3 tan = vec3(.78, .58, .42), teal = vec3(.2, .76, .64), denim = vec3(.12, .3, .78), shoe = vec3(.42, .42, .43);
        vec3 wear = cl < .5 ? tan : cl < 1.5 ? teal : cl < 2.5 ? denim : shoe;
        // cloth isn't flat colour: a fine weave and a little unevenness
        float weave = cl > .5 ? (hsh(floor(vBind * 220.)) - .5) * .022 : (hsh(floor(vBind * 300.)) - .5) * .012;
        if (cl > 1.5 && cl < 2.5) weave -= .05 * smoothstep(.004, 0., abs(y - 1.265)) + .05 * smoothstep(.003, 0., min(abs(ax - .048), abs(ax - .086))) * step(1.265, y);   // seams
        diffuseColor.rgb = pow(clamp(wear + weave, 0., 1.), vec3(2.2));
        // a bruise: red and faint as it comes up, then deep blue-purple; mottled, darkest in the middle
        float br = clamp(vBruise, 0., 1.3);
        vec3 bruiseC = mix(vec3(.5, .2, .22), vec3(.2, .1, .24), smoothstep(.2, .8, br));
        diffuseColor.rgb = mix(diffuseColor.rgb, pow(bruiseC, vec3(2.2)) * 1.4 * (1. - .3 * smoothstep(.6, 1.2, br)), smoothstep(.03, .45, br) * .9 * (1. - step(.5, cl)));
        float bl = smoothstep(.16, .42, vBlood);
        vec3 bc = mix(vec3(.2,.006,.01), vec3(.07,.0,.003), smoothstep(.6, 2.2, vBlood));
        diffuseColor.rgb = mix(diffuseColor.rgb, bc * (cl > .5 ? .55 : 1.), bl);
        if (gl_FrontFacing) diffuseColor.rgb = vec3(.2, .012, .02);   // this model's outside is wound as back faces: front faces are the inside`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = (cl > .5 ? .9 : .5); roughnessFactor = mix(roughnessFactor, .14, bl); if (gl_FrontFacing) roughnessFactor = .22;');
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
  let bruT0 = 0;
  // an impact at vertex v: depth in metres, radius in metres
  function dent(v, depth, radius) {
    if (v == null || !g) return;
    const P = g.attributes.position, i = dentI++ % 8;
    DENT[i].set(P.getX(v), P.getY(v), P.getZ(v), 0); DENT[i].d0 = depth; DR[i] = radius; DT[i] = 0;
  }
  function update(dt) {
    if (dt <= 0) return;
    for (let i = 0; i < 8; i++) if (DT[i] < 2) { DT[i] += dt; const t = DT[i], k = Math.min(1, t / .025);   // pushed in fast, wobbles back out
      DENT[i].w = (DENT[i].d0 || 0) * k * Math.exp(-t * 7) * Math.cos(Math.max(0, t - .025) * 22); }
      else DENT[i].w = 0;
    cache.clear();
    if (bruising && (bruT0 += dt) > .1) {   // bruises come up over a few seconds
      let any = false;
      for (let i = 0; i < N; i++) { const t = bruT[i], c = bru[i]; if (t > c + .002) { bru[i] = Math.min(t, c + bruT0 * .4); any = true; } }
      bAttr.needsUpdate = true; bruT0 = 0; if (!any) bruising = false;
    }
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
  // a bruise around a vertex: strongest at the centre, fading out over the radius (world metres); it comes up over seconds
  const D2 = new V3();
  function bruise(v0, radius, a) {
    if (v0 == null || v0 >= N) return;
    const c = wp(v0).clone(), seen = new Set([v0]); let front = [v0];
    while (front.length) {
      const next = [];
      for (const i of front) {
        const d = wp(i).distanceTo(c); if (d > radius) continue;
        const k = a * Math.pow(1 - d / radius, 1.4) * rnd(.75, 1.15);   // mottled
        bruT[i] = Math.min(1.3, bruT[i] + k);
        for (let q = off[i]; q < off[i + 1]; q++) { const j = nb[q]; if (!seen.has(j)) { seen.add(j); next.push(j); } }
      }
      front = next;
    }
    bruising = true;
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
  function clear() { amt.fill(0); bru.fill(0); bruT.fill(0); bAttr.needsUpdate = true; RIV.length = 0; attr.needsUpdate = true; }
  return { feed, splash, soak, bruise, nearest, update, clear, dent, RIV, rebuild: () => bind(mesh.geometry) };
}
