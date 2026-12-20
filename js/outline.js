/* A thin black outline round every solid model (inverted hull, the usual way to do it in VR: no post pass).
   Each mesh gets a black twin, drawn on its far side only and pushed out along its normals by a constant number of
   screen pixels, so the line stays thin and even whatever the distance. Skinned meshes get a skinned twin on the
   same skeleton, so the line follows every bend, cut and severed piece. Box-like meshes use smoothed normals so
   the line doesn't split at sharp corners. Decals, glass, sky, flat planes and the anatomy behind the skin are left
   alone. New meshes (cut pieces, gibs, guts) pick up an outline on the next sync. */
function makeOutliner(renderer, scene, o) {
  o = o || {};
  const px = { value: o.px || 1.4 }, res = { value: new THREE.Vector2(1, 1) };
  const vert = `
    #include <common>
    #include <skinning_pars_vertex>
    uniform float px; uniform vec2 res;
    #ifdef DENT
    uniform vec4 dents[8]; uniform float dentR[8];
    #endif
    #ifdef USE_OLN
    attribute vec3 olN;
    #endif
    void main() {
      #include <beginnormal_vertex>
      #ifdef USE_OLN
      objectNormal = olN;
      #endif
      #include <skinbase_vertex>
      #include <skinnormal_vertex>
      #include <begin_vertex>
      #ifdef DENT
      for (int i = 0; i < 8; i++) { vec3 dd = position - dents[i].xyz; float r = dentR[i]; transformed += objectNormal * dents[i].w * exp(-dot(dd, dd) / (r * r)); }
      #endif
      #include <skinning_vertex>
      vec4 mv = modelViewMatrix * vec4(transformed, 1.);
      mv.xyz += normalize(mv.xyz) * .01;   // pushed a little away from the eye: only shows past the silhouette, not through creases
      vec4 clip = projectionMatrix * mv;
      vec3 nv = normalize(normalMatrix * objectNormal);
      vec2 d = (projectionMatrix * vec4(nv, 0.)).xy;
      float l = length(d);
      #ifdef FLIP
      d = -d;   // an inside-out mesh: its normals point in
      #endif
      if (l > 1e-5) clip.xy += d / l * px * 2. / res * clip.w;
      gl_Position = clip;
    }`;
  const frag = 'void main() { gl_FragColor = vec4(.02, .02, .02, 1.); }';
  const mats = {};
  function mat(skinned, smooth, front) {
    const k = (skinned ? 's' : '') + (smooth ? 'n' : '') + (front ? 'f' : '');
    if (!mats[k]) {
      mats[k] = new THREE.ShaderMaterial({ uniforms: { px, res }, vertexShader: vert, fragmentShader: frag, skinning: skinned,
        side: front ? THREE.FrontSide : THREE.BackSide, defines: Object.assign(smooth ? { USE_OLN: '' } : {}, front ? { FLIP: '' } : {}) });
    }
    return mats[k];
  }
  // smoothed normals: average the normals of every vertex sharing a position (welds the split corners of boxes)
  function smoothNormals(g) {
    const p = g.attributes.position, n = g.attributes.normal; if (!p || !n) return false;
    if (p.count > 200000) return false;
    const map = new Map(), acc = [], key = i => `${Math.round(p.getX(i) * 2000)},${Math.round(p.getY(i) * 2000)},${Math.round(p.getZ(i) * 2000)}`;
    const ids = new Int32Array(p.count);
    for (let i = 0; i < p.count; i++) { const k = key(i); let id = map.get(k); if (id === undefined) { id = acc.length / 3; map.set(k, id); acc.push(0, 0, 0); } ids[i] = id;
      acc[id * 3] += n.getX(i); acc[id * 3 + 1] += n.getY(i); acc[id * 3 + 2] += n.getZ(i); }
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const id = ids[i]; let x = acc[id * 3], y = acc[id * 3 + 1], z = acc[id * 3 + 2]; const l = Math.hypot(x, y, z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l; }
    g.setAttribute('olN', new THREE.BufferAttribute(out, 3)); g.userData.olVer = p.version;
    return true;
  }
  const flat = g => { if (!g.boundingBox) g.computeBoundingBox(); const s = g.boundingBox.getSize(new THREE.Vector3()); return Math.min(s.x, s.y, s.z) < 1e-4; };
  function eligible(m) {
    if (!m.isMesh || m.userData.isOutline || m.userData.noOutline || m.isInstancedMesh) return false;
    const mt = Array.isArray(m.material) ? m.material[0] : m.material;
    if (!mt || mt.transparent || mt.colorWrite === false || mt.side === THREE.BackSide && !m.isSkinnedMesh || mt.userData.insideOnly || mt.stencilWrite || mt.isShaderMaterial && mt.side === THREE.BackSide) return false;
    if (mt.isMeshBasicMaterial && !m.isSkinnedMesh && !m.userData.outline) return false;   // lamps, flashes, marks
    const g = m.geometry; if (!g || !g.attributes.position || !g.attributes.normal) return false;
    if (!m.isSkinnedMesh && flat(g)) return false;
    return true;
  }
  const twins = [];
  function attach(m) {
    m.userData.ol = true;
    const skinned = !!m.isSkinnedMesh, front = !!m.userData.olFront;
    let smooth = false;
    if (!skinned && !m.userData.olDynamic) smooth = smoothNormals(m.geometry);
    let om = skinned ? mat(true, false, front) : mat(false, smooth, front);
    if (m.userData.dentU) { om = om.clone(); om.uniforms = { px, res, dents: { value: m.userData.dentU.dents }, dentR: { value: m.userData.dentU.dentR } }; om.defines = Object.assign({}, om.defines, { DENT: '' }); }
    const t = skinned ? new THREE.SkinnedMesh(m.geometry, om) : new THREE.Mesh(m.geometry, om);
    if (skinned) { t.bind(m.skeleton, m.bindMatrix); t.bindMode = m.bindMode; }
    t.userData.isOutline = true; t.castShadow = t.receiveShadow = false; t.frustumCulled = m.frustumCulled; t.renderOrder = m.renderOrder;
    t.raycast = () => {}; t.matrixAutoUpdate = true;
    m.add(t); twins.push({ m, t, skinned, front, smooth });
  }
  // keep twins on their meshes' current geometry (the slicer swaps geometry when it cuts)
  function follow() {
    for (let i = twins.length - 1; i >= 0; i--) {
      const w = twins[i];
      if (!w.m.parent) { twins.splice(i, 1); continue; }
      if (w.t.geometry !== w.m.geometry) {
        w.t.geometry = w.m.geometry;
        if (!w.skinned) { w.smooth = !w.m.userData.olDynamic && smoothNormals(w.m.geometry); w.t.material = mat(false, w.smooth, w.front); }
      } else if (w.smooth && w.m.geometry.attributes.position.version !== w.m.geometry.userData.olVer) {
        w.smooth = false; w.t.material = mat(false, false, w.front);   // its shape is being changed every frame: use its own normals
      }
      if (w.skinned && w.t.skeleton !== w.m.skeleton) w.t.bind(w.m.skeleton, w.m.bindMatrix);
    }
  }
  let n = 0, on = o.on !== false;
  const O = {
    get on() { return on; },
    set on(v) { on = v; for (const w of twins) w.t.visible = v; },
    px,
    sync() { scene.traverse(m => { if (!m.userData.ol && eligible(m)) attach(m); }); for (const w of twins) w.t.visible = on; },
    // once per frame: screen size for the pixel width, geometry follow, and a full sync every so often
    update() {
      const s = renderer.getDrawingBufferSize(new THREE.Vector2());
      if (renderer.xr && renderer.xr.isPresenting) s.x /= 2;   // side-by-side eyes
      res.value.copy(s);
      follow();
      if (++n % 20 === 0) O.sync();
    },
    count: () => twins.length,
  };
  return O;
}
