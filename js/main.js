/* The page: one renderer, one sound engine and one mic for its whole life. Each map is a "boot" built around them, and
   switching maps tears the current one down and boots the other in place: no page reload, so a VR session carries on
   straight into the new map (that matters most in the installed Quest app, where there is no browser to fall back to). */
(() => {
  const $ = id => document.getElementById(id);
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
  catch (e) { $('start').textContent = 'This browser has 3D (WebGL) turned off, so MALFORM can\'t run here. Try Chrome, Safari or Firefox with hardware acceleration on.'; return; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.prepend(renderer.domElement);
  // which map: ?map=farm|room, else the last one picked
  let MAP = new URLSearchParams(location.search).get('map');
  try { if (!MAP) MAP = localStorage.getItem('malform.map'); } catch (e) {}
  const MAPS = ['room', 'farm', 'arena'];
  if (!MAPS.includes(MAP)) MAP = 'room';
  const S = { renderer, sfx: null, mic: null, DEF: null, cur: null, first: true };
  S.switchMap = id => {
    if (!MAPS.includes(id)) id = 'room';
    try { localStorage.setItem('malform.map', id); } catch (e) {}
    try { const u = new URL(location.href); u.searchParams.set('map', id); history.replaceState(null, '', u); } catch (e) {}
    if (S.cur) S.cur.teardown();
    S.first = false;
    S.cur = bootMalform(id, S);
  };
  S.cur = bootMalform(MAP, S);
})();

function bootMalform(MAP, S) {
  const TEST = location.search.includes('test');
  const FARM = MAP === 'farm', ARENA = MAP === 'arena', OUT = FARM || ARENA, ROOM = FARM ? 22 : ARENA ? 16 : 3.6;
  const $ = id => document.getElementById(id);
  const renderer = S.renderer;
  // everything this boot listens to is dropped in one go when it's torn down
  const life = new AbortController(), SIG = { signal: life.signal };
  const on = (t, ev, fn, o) => t.addEventListener(ev, fn, Object.assign({}, o, SIG));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x232427);
  scene.fog = FARM ? new THREE.Fog(0xe2a274, 45, 330) : ARENA ? new THREE.Fog(0xc4d2df, 70, 520) : new THREE.Fog(0x232427, 8, 20);
  const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, .05, OUT ? 1200 : 60);
  scene.add(FARM ? new THREE.HemisphereLight(0xffd6b5, 0x8a5634, .62) : ARENA ? new THREE.HemisphereLight(0xcfe0ff, 0x7d6a52, .5) : new THREE.HemisphereLight(0xdfe3e8, 0x3d3b38, .6));
  const sun = new THREE.DirectionalLight(FARM ? 0xffc48e : ARENA ? 0xfff0dc : 0xfff3e2, FARM ? 1.7 : ARENA ? 1.6 : 1.25);
  sun.position.set(3.5, 7, 4.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5.5, right: 5.5, top: 5.5, bottom: -5.5, near: 1, far: 18 });
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(FARM ? 0xb7a3c4 : ARENA ? 0xbfd2ff : 0xb8c6ff, FARM ? .25 : ARENA ? .2 : .35); rim.position.set(-4, 3, -5); scene.add(rim);

  function concrete(base, lines) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${Math.random() * .07})`;
      const s = 1 + Math.random() * 3; g.fillRect(Math.random() * 512, Math.random() * 512, s, s);
    }
    for (let i = 0; i < 6; i++) {
      const x = Math.random() * 512, y = Math.random() * 512, r = 30 + Math.random() * 90, gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(0,0,0,.06)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.strokeStyle = lines; g.lineWidth = 3; g.strokeRect(0, 0, 512, 512);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
    return t;
  }
  if (!OUT) {
  const ft = concrete('#8b8a86', '#64635f'); ft.repeat.set(4, 4);
  const floorM = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, ROOM * 2), new THREE.MeshStandardMaterial({ map: ft, roughness: .93 }));
  floorM.rotation.x = -Math.PI / 2; floorM.receiveShadow = true; scene.add(floorM);
  const wt = concrete('#6f6e6b', '#4e4d4a'); wt.repeat.set(4, 2);
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, 4), new THREE.MeshStandardMaterial({ map: wt, roughness: .96 }));
    const a = i * Math.PI / 2;
    w.position.set(-Math.sin(a) * ROOM, 2, -Math.cos(a) * ROOM); w.rotation.y = a; w.receiveShadow = true; scene.add(w);
  }
  }

  const sfx = S.sfx || (S.sfx = makeAudio({ outdoor: OUT, v: '0.16.0' })); sfx.setOutdoor(OUT);
  const PH = makePhysics(scene, ROOM, MAP);
  const farm = FARM ? buildFarm(scene, PH, renderer) : ARENA ? buildArena(scene, PH, renderer) : null;
  if (ARENA) {
    // high midday sun over the walled yard: the shadow box covers the whole courtyard and its galleries
    sun.position.copy(farm.sunDir).multiplyScalar(45);
    Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 5, far: 100 });
    sun.shadow.camera.updateProjectionMatrix(); sun.shadow.bias = -.0005;
  }
  if (FARM) {
    // the low evening sun: long shadows across the yard; the shadow box covers the yard, the silo and the barn's end
    sun.position.copy(farm.sunDir).multiplyScalar(40);
    Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 5, far: 90 });
    sun.shadow.camera.updateProjectionMatrix(); sun.shadow.bias = -.0006;
  }
  const blood = makeBlood(renderer, scene, ROOM, sfx, PH.groundY, FARM ? { floorHalf: 11, floorPx: 110, walls: false } : ARENA ? { floorHalf: 12, floorPx: 100, walls: false } : null);
  const gore = makeGore(scene, PH, blood, sfx);
  let gltfScene = null, guys = [], sel = null, layer = 0, tool = 'shoot', timeScale = 1, slow = false;
  const layers = [
    ['X-RAY', n => /^(Skin|Eye)/.test(n)],
    ['MUSCLE', n => /^(Anatomy_Muscles|Eye_)/.test(n)],
    ['BONES', n => /^(Anatomy_Skeleton|Anatomy_Teeth|Eye_)/.test(n)],
    ['ORGANS', n => /^(Organ|Circ|Eye_)/.test(n)],
  ];
  function showLayer() {
    // once he's been cut open, what's inside him is there to see
    for (const g of guys) for (const m of g.meshes) m.obj.visible = layers[layer][1](m.name) || (layer === 0 && g.insides && /^(Anatomy|Organ|Circ)/.test(m.name));
    for (const g of guys) if (g.stencil) g.stencil.visible = layer === 0;   // in x-ray the anatomy is shown whole
    $('xray').textContent = layers[layer][0];
    $('xray').classList.toggle('on', layer > 0);
  }

  // outer skin faces (this model's outside is wound as back faces), depth-equal to the drawn skin: stencil = 1
  const STENCIL_MAT = new THREE.MeshBasicMaterial({ skinning: true, side: THREE.BackSide, colorWrite: false, depthWrite: false, depthFunc: THREE.LessEqualDepth,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp });
  STENCIL_MAT.polygonOffset = true; STENCIL_MAT.polygonOffsetFactor = -1; STENCIL_MAT.polygonOffsetUnits = -1;
  function insideOnly(m) {
    if (!m || m.userData.insideOnly) return; m.userData.insideOnly = true;
    m.stencilWrite = true; m.stencilRef = 1; m.stencilFunc = THREE.NotEqualStencilFunc;
    m.stencilFail = m.stencilZFail = m.stencilZPass = THREE.KeepStencilOp;
  }

  /* ---------- what the inside of him looks like where it's cut ---------- */
  const CAPS = {};
  function capTex(draw) { const c = document.createElement('canvas'); c.width = c.height = 256; draw(c.getContext('2d'), 128); const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t; }
  const rnd = (a, b) => a + Math.random() * (b - a);
  function capFor(name) {
    const key = /Skeleton|Teeth/.test(name) ? 'bone' : /Muscles/.test(name) ? 'muscle' : name;
    if (CAPS[key]) return CAPS[key];
    let m;
    if (key === 'bone') m = new THREE.MeshStandardMaterial({ roughness: .55, skinning: true, side: THREE.DoubleSide, map: capTex((g, C) => {
      g.fillStyle = '#e8dfc8'; g.fillRect(0, 0, 256, 256);                                    // dense outer bone
      const sp = g.createRadialGradient(C, C, 10, C, C, 90); sp.addColorStop(0, '#7a1a16'); sp.addColorStop(.55, '#a8473a'); sp.addColorStop(1, '#cdb08a');
      g.fillStyle = sp; g.beginPath(); g.arc(C, C, 92, 0, 7); g.fill();                        // spongy bone and red marrow
      for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${90 + rnd(0, 60) | 0},${20 + rnd(0, 30) | 0},20,${rnd(.3, .7)})`; const a = rnd(0, 6.3), r = Math.sqrt(Math.random()) * 88; g.fillRect(C + Math.cos(a) * r, C + Math.sin(a) * r, rnd(2, 5), rnd(2, 5)); }
    }) });
    else if (key === 'muscle') m = new THREE.MeshStandardMaterial({ roughness: .28, skinning: true, side: THREE.DoubleSide, map: capTex((g, C) => {
      g.fillStyle = '#6a0b12'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 1400; i++) { g.fillStyle = Math.random() < .5 ? `rgba(30,0,4,${rnd(.2, .5)})` : `rgba(160,40,44,${rnd(.1, .3)})`; g.fillRect(rnd(0, 256), rnd(0, 256), rnd(1, 3), rnd(1, 3)); }   // fibres end-on
      g.strokeStyle = 'rgba(210,170,150,.35)'; g.lineWidth = 1.5;
      for (let i = 0; i < 10; i++) { g.beginPath(); g.moveTo(rnd(0, 256), rnd(0, 256)); g.bezierCurveTo(rnd(0, 256), rnd(0, 256), rnd(0, 256), rnd(0, 256), rnd(0, 256), rnd(0, 256)); g.stroke(); }   // fascia between muscles
    }) });
    else {   // organs, vessels, eyes: their own colour, a little darker and wet inside
      const mesh = []; scene.traverse(o => { if (o.name === name && o.material) mesh.push(o); });
      const base = mesh.length ? (Array.isArray(mesh[0].material) ? mesh[0].material[0] : mesh[0].material).color.clone() : new THREE.Color(0x8a2020);
      m = new THREE.MeshStandardMaterial({ color: base.multiplyScalar(.75), roughness: .25, skinning: true, side: THREE.DoubleSide });
    }
    return CAPS[key] = m;
  }

  /* ---------- characters ---------- */
  // spawn points on plain level floor, well clear of the ice, the mat, the ramp, the crate and the bench
  const SPAWN = OUT ? farm.spawn : [{ x: 0, z: .2, h: 0 }, { x: -1.3, z: .3, h: .5 }, { x: 1.4, z: .2, h: -.5 }, { x: .9, z: -1.3, h: 2.6 }, { x: -1.6, z: -1.0, h: 2.0 }];
  function makeOne(i, sp) {
    const model = THREE.SkeletonUtils.clone(gltfScene), meshes = [];
    let skin = null;
    model.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false; o.castShadow = true;
      let n = o.name;
      if (o.parent && /^(Eye_|Eye[LR])/.test(o.parent.name) && !o.parent.isBone) n = o.parent.name;
      meshes.push({ obj: o, name: n });
      if (/^Skin/.test(o.name)) skin = o;
    });
    // each character keeps its own blood on its own skin
    skin.geometry = skin.geometry.clone(); skin.material = skin.material.clone();
    dressUp(skin.geometry);   // his clothes are painted on the skin (before the slicer copies it)
    skin.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3); skin.geometry.boundingBox = null;
    skin.material.envMap = blood.ENV; skin.material.envMapIntensity = .35;
    scene.add(model);
    const slicer = makeSlicer(model, skin, { ring: true });   // before the skin blood: it swaps in its own copy of the mesh
    // everything under the skin (skeleton, muscles, organs, vessels, teeth) and the eyes and brows is cut by the same blade
    const subs = [];
    model.traverse(o => { if (o.isSkinnedMesh && o !== skin) subs.push(o); });
    const subSlicers = subs.map(o => { if (!/^Eye/.test(o.name)) o.castShadow = false; return makeSlicer(model, o, { share: slicer, capMat: capFor(o.name) }); });
    // the anatomy only shows where his outer skin isn't covering it (through cuts and holes), never poking through:
    // a second, invisible pass of the outer skin marks the pixels it covers in the stencil buffer
    const stencil = new THREE.SkinnedMesh(skin.geometry, [STENCIL_MAT]);
    stencil.bind(skin.skeleton, skin.bindMatrix); stencil.renderOrder = 1; stencil.frustumCulled = false;
    stencil.raycast = () => {};
    skin.parent.add(stencil);
    for (const o of subs) if (/^(Anatomy|Organ|Circ)/.test(o.name)) { o.renderOrder = 2; for (const m of o.material) insideOnly(m); }
    // this model's outside is wound as back faces, so its outline draws the other side
    skin.userData.olFront = true; for (const o of subs) o.userData.olFront = true;
    const sb = makeSkinBlood(skin, blood);
    let g;
    g = makeGuy(model, scene, blood, sb, sfx, ROOM, PH, sp || SPAWN[i % SPAWN.length], { slicer, gore, skin, subs: subSlicers, reveal: () => showLayer() });
    Object.assign(g, { skin, meshes, skinBlood: sb, idx: i, slicer, stencil });
    skin.userData.guy = g;
    return g;
  }
  function spawn(n) {
    for (const g of guys) { g.dispose(); scene.remove(g.model); }
    guys = []; for (let i = 0; i < n; i++) guys.push(makeOne(i));
    sel = guys[0]; blood.clear(); showLayer();
    window.__malform.guys = guys; window.__malform.guy = sel;
  }

  // one more man, standing at x,z facing h (the spawn gun); and taking one away again
  function addGuy(x, z, h) {
    if (!gltfScene || guys.length >= 12) return null;
    const g = makeOne(guys.length, { x, z, h });
    guys.push(g); window.__malform.guys = guys;
    outliner.sync();
    return g;
  }
  function removeGuy(g) {
    const i = guys.indexOf(g); if (i < 0) return;
    stakes.release(g); g.dispose(); scene.remove(g.model); guys.splice(i, 1);
    if (sel === g) sel = guys[0] || null;
    window.__malform.guys = guys;
  }

  /* ---------- loading + title ---------- */
  const bar = $('loadbar') || { style: {} }, title = $('title');   // (the title screen is gone after the first map)
  let loaded = false;
  new THREE.GLTFLoader().load('assets/guy.glb?v=0.3.1', gltf => {
    gltfScene = gltf.scene;
    spawn(CFG.count);
    gore.warm(renderer, camera);   // also compiles the cut-face material on every body
    loaded = true;
    bar.style.width = '100%';
    if ($('start')) $('start').textContent = matchMedia('(pointer: coarse)').matches ? 'TAP TO START' : 'CLICK TO START';
    if (title) title.classList.add('ready');
    window.__malform.ready = true;
    if (TEST && title) title.remove();
  }, x => { if (x.total) bar.style.width = (x.loaded / x.total * 92).toFixed(0) + '%'; },
  e => { if ($('start')) $('start').textContent = location.protocol === 'file:' ? 'Run this through GitHub Pages or a local server (see README).' : 'Could not load the model: ' + e.message; });
  if (matchMedia('(pointer: coarse)').matches && document.querySelector('.keys')) document.querySelector('.keys').textContent = 'drag to look · pinch to zoom · tap them';
  if (title) title.addEventListener('pointerdown', () => { if (!loaded) return; sfx.init(); title.classList.add('gone'); setTimeout(() => title.remove(), 600); }, SIG);

  /* ---------- camera ---------- */
  let yaw = .3, pitch = .28, dist = innerWidth < innerHeight ? 5.2 : 4.2;
  const focus = new THREE.Vector3(0, .9, 0), shake = new THREE.Vector3(), tmp = new THREE.Vector3();
  let shakeK = 0, follow = false;

  /* ---------- input ---------- */
  const el = renderer.domElement, ray = new THREE.Raycaster();
  const ptrs = new Map();
  let moved = 0, pinch = 0, multi = false, dragging = null, stroke = null;
  const grabPlane = new THREE.Plane();
  function pick(x, y) {
    ray.setFromCamera({ x: x / innerWidth * 2 - 1, y: -y / innerHeight * 2 + 1 }, camera);
    scene.updateMatrixWorld();
    const skins = guys.map(g => g.skin), vis = skins.map(s => s.visible);
    skins.forEach(s => s.visible = true);
    const h = ray.intersectObjects(skins, false);
    skins.forEach((s, i) => s.visible = vis[i]);
    return h;
  }
  on(el, 'pointerdown', e => {
    sfx.init();
    el.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      moved = 0; multi = false;
      if (tool === 'slice') { stroke = [[e.clientX, e.clientY, performance.now()]]; drawTrail(); }
      else if (tool === 'drag') {
        const h = pick(e.clientX, e.clientY)[0];
        if (h) {
          dragging = h.object.userData.guy; sel = dragging; follow = true;
          dragging.grab(h.point);
          grabPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(tmp).negate(), h.point);
        }
      }
    } else { multi = true; pinch = 0; if (dragging) { dragging.release(); dragging = null; } }
  });
  on(el, 'pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (stroke) { stroke.push([e.clientX, e.clientY, performance.now()]); drawTrail(); return; }
    if (dragging) {
      ray.setFromCamera({ x: e.clientX / innerWidth * 2 - 1, y: -e.clientY / innerHeight * 2 + 1 }, camera);
      if (ray.ray.intersectPlane(grabPlane, tmp)) dragging.moveGrab(tmp.clone());
      return;
    }
    if (ptrs.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 7) { yaw -= dx * .006; pitch = THREE.MathUtils.clamp(pitch + dy * .005, -.05, 1.35); }
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) dist = THREE.MathUtils.clamp(dist * pinch / d, 1.3, OUT ? 16 : 9);
      pinch = d;
    }
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (stroke) { const s = stroke; stroke = null; if (e.type === 'pointerup') swipe(s); setTimeout(drawTrail, 90); return; }
    if (dragging) { dragging.release(); dragging = null; return; }
    if (e.type === 'pointerup' && !ptrs.size && !multi && moved <= 7) act(e.clientX, e.clientY);
  };
  on(el, 'pointerup', up);
  on(el, 'pointercancel', up);
  on(el, 'wheel', e => { dist = THREE.MathUtils.clamp(dist * Math.exp(e.deltaY * .001), 1.3, OUT ? 16 : 9); e.preventDefault(); }, { passive: false });

  function marker(x, y, cls) {
    const m = document.createElement('div'); m.className = 'hm ' + cls; m.style.left = x + 'px'; m.style.top = y + 'px';
    document.body.appendChild(m); setTimeout(() => m.remove(), 400);
  }
  function nextSpawn() { sandbox.set(sandbox.next()); $('spawnBtn').textContent = 'SPAWN: ' + sandbox.kind.toUpperCase(); }
  function act(x, y) {
    if (tool === 'stake' || tool === 'spawn') {
      const r = rayAt(x, y), d = r.ray.direction.clone();
      if (tool === 'stake') { stakes.fire(camera.position.clone().add(new THREE.Vector3(0, -.15, 0)).addScaledVector(d, .3), d); sfx.thud(1); sfx.rack(); shakeK = .03; }
      else { const p = sandbox.aim(camera.position.clone(), d); if (p) sandbox.spawnAt(p, camera.position); else marker(x, y, 'miss'); }
      return null;
    }
    if (!guys.length || tool === 'drag') return null;
    const hits = pick(x, y), h = hits[0];
    if (tool === 'shoot') {
      sfx.shot(); shakeK = .035;
      $('flash').classList.remove('go'); void $('flash').offsetWidth; $('flash').classList.add('go');
    }
    if (!h) { marker(x, y, 'miss'); return null; }
    const g = h.object.userData.guy; sel = g; follow = true;
    const dir = ray.ray.direction.clone();
    const o = { kind: tool === 'punch' ? 'punch' : 'shot', vert: h.face.a };
    if (tool === 'shoot') {
      const ex = hits.find(k => k.object === h.object && k.distance > h.distance + .03);
      if (ex) { o.exit = ex.point; o.exitVert = ex.face.a; }
    } else shakeK = .02;
    marker(x, y, 'hit');
    return g.hit(h.point, dir.clone().negate(), dir, o);
  }

  /* ---------- slicing: swipe across a body ----------
     The swipe and the camera make a plane (the blade); every body under the swipe is cut along it. */
  const trail = document.querySelector('#trail polyline');
  function drawTrail() { trail.setAttribute('points', stroke ? stroke.map(p => p[0] + ',' + p[1]).join(' ') : ''); }
  function rayAt(x, y) { const r = new THREE.Raycaster(); r.setFromCamera({ x: x / innerWidth * 2 - 1, y: -y / innerHeight * 2 + 1 }, camera); return r; }
  // point in polygon (screen pixels)
  function inPoly(x, y, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; }
    return c;
  }
  const scrOf = p => { pv2.set(p.x, p.y, p.z).project(camera); return [(pv2.x + 1) / 2 * innerWidth, (1 - pv2.y) / 2 * innerHeight]; };
  /* A closed loop drawn on a body punches a hole straight through it, along the view.
     Any limb the loop covers right across is cut off on both sides of the hole (and the bit in between is gone). */
  function punchHole(poly) {
    const skins = guys.map(g => g.skin);
    const hitsIn = poly.map(([x, y]) => { const h = rayAt(x, y).intersectObjects(skins, false)[0]; return h && h.object.userData.guy; });
    const counts = new Map(); for (const g of hitsIn) if (g) counts.set(g, (counts.get(g) || 0) + 1);
    let g = null, best = 0; for (const [k, c] of counts) if (c > best) { best = c; g = k; }
    if (!g) return false;
    // limbs the loop covers from edge to edge somewhere along their length
    const cuts = [];
    for (const b of g.bodies()) {
      if (b.ghost || b.shapes.length < 2 || !/^(ua|la|ul|ll|hand|foot)/.test(b.part.n)) continue;
      const A = new CANNON.Vec3(), Bp = new CANNON.Vec3(); b.pointToWorldFrame(b.shapeOffsets[0], A); b.pointToWorldFrame(b.shapeOffsets[b.shapes.length - 1], Bp);
      const a3 = new THREE.Vector3(A.x, A.y, A.z), b3 = new THREE.Vector3(Bp.x, Bp.y, Bp.z), r = b.shapes[0].radius;
      const sa = scrOf(a3), sb = scrOf(b3), ax = sb[0] - sa[0], ay = sb[1] - sa[1], al = Math.hypot(ax, ay) || 1, px = -ay / al, py = ax / al;
      camR.set(1, 0, 0).applyQuaternion(camera.quaternion); const rr = Math.abs(scrOf(a3.clone().addScaledVector(camR, r))[0] - sa[0]) * .85;
      let t0 = -1, t1 = -1;
      for (let k = 0; k <= 40; k++) {
        const t = k / 40, cx = sa[0] + ax * t, cy = sa[1] + ay * t;
        const full = inPoly(cx, cy, poly) && inPoly(cx + px * rr, cy + py * rr, poly) && inPoly(cx - px * rr, cy - py * rr, poly);
        if (full) { if (t0 < 0) t0 = t; t1 = t; } else if (t0 >= 0) break;
      }
      if (t0 < 0) continue;
      cuts.push({ b, a3, b3, t0: Math.max(0, t0 - .03), t1: Math.min(1, t1 + .03) });
    }
    for (const c of cuts) {
      const axis = c.b3.clone().sub(c.a3).normalize(), P0 = c.a3.clone().lerp(c.b3, c.t0), P1 = c.a3.clone().lerp(c.b3, c.t1), mid = c.a3.clone().lerp(c.b3, (c.t0 + c.t1) / 2);
      if (c.t0 > .02) g.cut(P0, axis, { force: .2, only: new Set(g.bodies().filter(x => x === c.b || x.part === c.b.part)) });
      if (c.t1 < .98) g.cut(P1, axis, { force: .2, only: new Set(g.bodies().filter(x => x.part === c.b.part)) });
      // the bit between the two cuts was inside the hole
      const nb = g.near(mid); if (nb && nb.body.part === c.b.part) g.ghost(nb.body);
    }
    camera.updateMatrixWorld();
    const r = g.hole(poly, camera, innerWidth, innerHeight);
    if (r) { sel = g; follow = true; shakeK = .04; }
    return !!r;
  }
  function closedLoop(R) {
    if (R.length < 12) return null;
    const a = R[0], z = R[R.length - 1];
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of R) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const size = Math.hypot(x1 - x0, y1 - y0);
    // closes on itself: ends near where it started (or crosses back over its start)
    let close = Math.hypot(z[0] - a[0], z[1] - a[1]) < Math.max(30, size * .3), cut = R.length;
    if (!close) for (let i = R.length - 1; i > R.length * .6; i--) if (Math.hypot(R[i][0] - a[0], R[i][1] - a[1]) < 14) { close = true; cut = i + 1; break; }
    if (!close) return null;
    const poly = R.slice(0, cut).map(p => [p[0], p[1]]);
    let area = 0; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    area = Math.abs(area) / 2;
    return area > 250 && area > size * size * .12 ? poly : null;
  }
  // a thin closed outline around a stroke (screen pixels): the shape of a gash
  function slitPoly(line, half) {
    const L = [], Rr = [], n = line.length;
    for (let i = 0; i < n; i++) {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      const taper = Math.sin(Math.PI * (i + .5) / n) * .75 + .25, h = half * taper;   // pointed at both ends, widest in the middle
      L.push([line[i][0] - dy / l * h, line[i][1] + dx / l * h]); Rr.push([line[i][0] + dy / l * h, line[i][1] - dx / l * h]);
    }
    return L.concat(Rr.reverse());
  }
  const pxPerM = (cam, d, H) => H / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * d);
  // a gash between two world points, seen from a virtual camera square-on to the skin (the VR knife)
  const gashCam = new THREE.PerspectiveCamera(30, 1, .01, 5);
  function gashWorld(g, A, B, dir) {
    const mid = A.clone().lerp(B, .5), nb = g.near(mid); if (!nb) return null;
    gashCam.position.copy(nb.point).addScaledVector(nb.n, .35); gashCam.lookAt(nb.point); gashCam.updateMatrixWorld(); gashCam.updateProjectionMatrix();
    const W = 600, scr = p => { const q = p.clone().project(gashCam); return [(q.x + 1) / 2 * W, (1 - q.y) / 2 * W]; };
    const line = []; for (let k = 0; k <= 10; k++) line.push(scr(A.clone().lerp(B, k / 10)));
    const half = Math.max(1.5, .0035 * pxPerM(gashCam, .35, W));
    return g.gash([A, mid, B], dir, { poly: slitPoly(line, half), cam: gashCam, W, H: W, center: scr(mid), mid: line });
  }
  // desktop / phone stab: the knife goes in along the view where you tapped, stays a moment, and is drawn out
  let deskStab = null;
  function stabAt(x, y) {
    const ray = rayAt(x, y), h = ray.intersectObjects(guys.map(g => g.skin), false)[0];
    if (!h) return 0;
    if (deskStab) endDeskStab();
    const g = h.object.userData.guy, dir = ray.ray.direction.clone();
    const edge = new THREE.Vector3(0, -1, 0).addScaledVector(dir, dir.y).normalize();
    const pin = g.stab(h.point, dir, { vert: h.face.a, edge, power: 1, force: 0 });
    // show the knife in him: tip ~9 cm in, edge down
    const k = vr.knife, q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(edge.clone(), edge.clone().cross(dir).normalize(), dir.clone().negate()));
    k.g.quaternion.copy(q); k.g.updateMatrixWorld(true);
    const tipL = k.tip.position.clone();
    k.g.position.copy(h.point).addScaledVector(dir, .09).sub(tipL.applyQuaternion(q));
    k.g.visible = true; k.g.updateMatrixWorld(true);
    const b = pin.b, bm = new THREE.Matrix4().compose(new THREE.Vector3(b.position.x, b.position.y, b.position.z), new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w), new THREE.Vector3(1, 1, 1));
    k.stuckIn = { b, rel: bm.invert().multiply(k.g.matrixWorld) }; k.bloody = 1;
    deskStab = { g, pin, t: 1.3 };
    return 1;
  }
  function endDeskStab() {
    const d = deskStab; deskStab = null; if (!d) return;
    if (d.g.PINS.includes(d.pin)) d.g.unstab(d.pin, null);
    vr.knife.stuckIn = null; if (!vr.presenting) vr.knife.g.visible = false; else vr.knife.home && 0;
  }
  function swipe(pts) {
    if (pts.length < 2) return 0;
    { // a closed loop on a body: a hole through him
      const R0 = []; for (let i = 0; i < pts.length; i++) { const a = R0[R0.length - 1], b = pts[i]; if (!a || Math.hypot(b[0] - a[0], b[1] - a[1]) >= 4) R0.push(b); }
      const poly = closedLoop(R0);
      if (poly) {
        const skins = guys.map(g => g.skin);
        const on = poly.filter((p, i) => i % 2 === 0).map(([x, y]) => rayAt(x, y).intersectObjects(skins, false)[0]);
        if (on.filter(Boolean).length >= on.length * .8 && punchHole(poly)) return 1;
      }
    }
    // resample the stroke evenly (so a curve is followed, not straightened)
    const R = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = R[R.length - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let k = 6; k < d; k += 6) R.push([a[0] + (b[0] - a[0]) * k / d, a[1] + (b[1] - a[1]) * k / d, a[2] + (b[2] - a[2]) * k / d]);
      R.push(b);
    }
    const total = R.reduce((s, p, i) => i ? s + Math.hypot(p[0] - R[i - 1][0], p[1] - R[i - 1][1]) : 0, 0);
    if (total < 12) return stabAt(pts[pts.length - 1][0], pts[pts.length - 1][1]);   // a tap with the blade: a stab
    if (total < 30) return 0;
    const secs = Math.max(.03, (pts[pts.length - 1][2] - pts[0][2]) / 1000), speed = Math.min(2.5, total / innerHeight / secs);
    const skins = guys.map(g => g.skin);
    const hits = R.map(p => { const h = rayAt(p[0], p[1]).intersectObjects(skins, false)[0]; return h ? { g: h.object.userData.guy, p: h.point.clone() } : null; });
    swipeHits = hits.map(h => h && h.p);
    // every stretch of the stroke that runs across a body is its own cut, along that stretch's own direction
    let cuts = 0, i = 0;
    while (i < R.length) {
      if (!hits[i]) { i++; continue; }
      const g = hits[i].g; let j = i;
      while (j + 1 < R.length && hits[j + 1] && hits[j + 1].g === g) j++;
      // follow the stroke: wherever it turns (or after a long straight stretch) the blade starts a new cut,
      // so a zig-zag across him cuts a zig-zag through him
      const dirAt = k => { const p0 = R[Math.max(0, k - 2)], p1 = R[Math.min(R.length - 1, k + 2)]; return Math.atan2(p1[1] - p0[1], p1[0] - p0[0]); };
      const segs = []; let s0 = i;
      for (let k = i + 1; k <= j; k++) {
        let da = Math.abs(dirAt(k) - dirAt(s0)); if (da > Math.PI) da = 2 * Math.PI - da;
        if ((da > .6 && k - s0 >= 3) || k - s0 >= 22) { segs.push([s0, k]); s0 = k; }
      }
      if (j - s0 >= 2 || !segs.length) segs.push([s0, j]); else segs[segs.length - 1][1] = j;
      for (const [a0, a1] of segs) {
        const a = R[Math.max(0, a0 - 1)], b = R[Math.min(R.length - 1, a1 + 1)];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 4) continue;
        const ra = rayAt(a[0], a[1]).ray.direction, rb = rayAt(b[0], b[1]).ray.direction;
        const N = ra.clone().cross(rb).normalize(), swing = rb.clone().sub(ra).normalize();
        const list = []; for (let k = a0; k <= a1; k += 2) list.push(hits[k].p);
        if (list[list.length - 1] !== hits[a1].p) list.push(hits[a1].p);
        // only a part the stroke went right across is cut through; a part it only got into is gashed
        const across = crossed(g, R, a0, a1, a, b);
        const r = across.size ? g.cut(list, N, { dir: swing, force: .6 + speed * .6, only: across }) : null;
        if (r) { cuts++; sel = g; follow = true; shakeK = .03; }
        else {
          const gl = list.filter((p, k) => k % 2 === 0 || k === list.length - 1);
          const line = R.slice(a0, a1 + 1).map(p => [p[0], p[1]]), mp = hits[(a0 + a1) >> 1].p;
          const half = Math.max(1.5, .0035 * pxPerM(camera, camera.position.distanceTo(mp), innerHeight));
          camera.updateMatrixWorld();
          if (g.gash(gl, swing, line.length > 2 ? { poly: slitPoly(line, half), cam: camera, W: innerWidth, H: innerHeight, center: line[line.length >> 1], mid: line } : {})) { sel = g; follow = true; shakeK = .02; }
        }
      }
      i = j + 1;
    }
    return cuts;
  }
  // which body parts a stretch of the stroke went right across (on screen, edge to edge along the stroke)
  const SC = new CANNON.Vec3(), pv2 = new THREE.Vector3(), camR = new THREE.Vector3();
  function crossed(g, R, a0, a1, A, B) {
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); if (L < 1) return new Set();
    const ux = dx / L, uy = dy / L, along = p => p[0] * ux + p[1] * uy;
    let s0 = 1e9, s1 = -1e9; for (let k = a0; k <= a1; k++) { const t = along(R[k]); s0 = Math.min(s0, t); s1 = Math.max(s1, t); }
    // the stroke continues a little past the last point that was still on him
    s0 -= 8; s1 += 8;
    camR.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const out = new Set();
    for (const b of g.bodies()) {
      let lo = 1e9, hi = -1e9;
      for (let i = 0; i < b.shapes.length; i++) {
        b.quaternion.vmult(b.shapeOffsets[i], SC); SC.vadd(b.position, SC);
        pv2.set(SC.x, SC.y, SC.z).project(camera); const cx = (pv2.x + 1) / 2 * innerWidth, cy = (1 - pv2.y) / 2 * innerHeight;
        pv2.set(SC.x, SC.y, SC.z).addScaledVector(camR, b.shapes[i].radius).project(camera); const rr = Math.abs((pv2.x + 1) / 2 * innerWidth - cx);
        const t = along([cx, cy]); lo = Math.min(lo, t - rr * .55); hi = Math.max(hi, t + rr * .55);
      }
      // the body must lie under this stretch of the stroke, and the stroke must span it
      let near = false; for (let k = a0; k <= a1; k++) { const nb = g.near(swipeHits[k]); if (nb && nb.body === b && nb.d < .07) { near = true; break; } }
      if (near && s0 <= lo && s1 >= hi) out.add(b);
    }
    return out;
  }
  let swipeHits = [];
  // world-space shot (used by the VR gun)
  function shootRay(origin, dir) {
    const r = new THREE.Raycaster(origin, dir.clone().normalize(), 0, 30);
    scene.updateMatrixWorld();
    const hits = r.intersectObjects(guys.map(g => g.skin), false), h = hits[0];
    gore.shoot(origin, dir.clone().normalize(), h ? h.distance : 30);
    alarm(origin, .14);   // the gunshot itself   // a chunk of gore in the way gets blown about
    if (!h) { blood.wallHit && blood.wallHit(origin, dir); return null; }
    const g = h.object.userData.guy, o = { kind: 'shot', vert: h.face.a };
    const ex = hits.find(k => k.object === h.object && k.distance > h.distance + .03);
    if (ex) { o.exit = ex.point; o.exitVert = ex.face.a; }
    return { guy: g, part: g.hit(h.point, dir.clone().negate().normalize(), dir.clone().normalize(), o), point: h.point };
  }

  /* ---------- HUD ---------- */
  function setTool(t) {
    tool = t;
    for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
    el.dataset.tool = t;
  }
  for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
  $('spawnBtn').onclick = () => { if (tool === 'spawn') nextSpawn(); setTool('spawn'); };   // tap again for the next thing
  const reset = () => { stakes.clear(); for (const g of guys) g.reset(); blood.clear(); gore.clear(); };
  const toggleSlow = () => { slow = !slow; $('slow').classList.toggle('on', slow); };
  const nextLayer = () => { layer = (layer + 1) % layers.length; showLayer(); };
  const mute = () => { sfx.init(); $('mute').classList.toggle('on', sfx.toggle()); };
  const togglePanel = () => { $('panel').classList.toggle('open'); $('tune').classList.toggle('on', $('panel').classList.contains('open')); };
  $('reset').onclick = reset; $('slow').onclick = toggleSlow; $('xray').onclick = nextLayer; $('mute').onclick = mute; $('tune').onclick = togglePanel;
  $('slow').classList.remove('on'); $('mute').classList.toggle('on', sfx.muted);   // a fresh map starts at normal speed
  // maps: switching rebuilds the world, so it reloads with the other map
  // the mic: your voice reaches the dummies near you (loudness only)
  const firstMic = !S.mic, mic = S.mic || (S.mic = makeMic()), micBtn = $('mic');
  const micShow = () => { micBtn.textContent = mic.on ? 'MIC ON' : mic.error ? 'MIC BLOCKED' : 'MIC OFF'; micBtn.classList.toggle('live', mic.on); };
  micBtn.onclick = async () => { if (mic.on) mic.stop(); else await mic.start(); micShow(); };
  if (firstMic) mic.resume().then(() => setTimeout(micShow, 300)); else micShow();
  let heardT = 0;
  function listen(dt) {
    const l = mic.update(dt); heardT -= dt;
    if (l > .18 && heardT <= 0) { heardT = .45; for (const g of guys) g.hear(l); }
  }
  $('map').textContent = 'MAP: ' + ({ room: 'ROOM', farm: 'FARM', arena: 'YARD' })[MAP];
  $('map').onclick = () => S.switchMap(({ room: 'farm', farm: 'arena', arena: 'room' })[MAP]);
  on(window, 'keydown', e => {
    if (e.repeat || e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === 'r') reset(); else if (k === 't') toggleSlow(); else if (k === 'x') nextLayer(); else if (k === 'm') mute();
    else if (k === '1') setTool('shoot'); else if (k === '2') setTool('punch'); else if (k === '3') setTool('slice'); else if (k === '4') setTool('drag'); else if (k === '5') setTool('stake'); else if (k === '6') { if (tool === 'spawn') nextSpawn(); setTool('spawn'); }
    else if (k === '`' || k === 'f') togglePanel(); else if (k === 'g') { dbgOn = !dbgOn; $('dbgOn').checked = dbgOn; }
  });
  on(window, 'resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); sizeDbg();
  });
  setTool('shoot');

  /* ---------- VR ---------- */
  const vr = makeVR({ renderer, scene, camera, ROOM, PH, sfx, blood, gore, guys: () => guys, shootRay, gashWorld, reset: () => reset(), slow: () => toggleSlow(), sun });
  const player = makePlayer({ scene, camera, sfx, blood, gore, PH, R: vr, gun: vr.gun, knife: vr.knife, guys: () => guys });
  vr.player = player;
  // the sandbox: stakes, props, and the spawn gun's list
  const props = makeProps(scene, PH, sfx);
  const stakes = makeStakes({ scene, PH, sfx, blood, guys: () => guys });
  const sandbox = (() => {
    const KINDS = ['dummy', 'crate', 'barrel', 'plank', 'block'], made = [];
    const S = { KINDS, kind: 'dummy', made };
    S.next = () => (S.kind = KINDS[(KINDS.indexOf(S.kind) + 1) % KINDS.length]);
    S.set = k => { S.kind = k; vr.spawner.label(k); };
    // where a ray from the spawn gun meets something to stand things on (the floor, a table, a roof)
    S.aim = (o0, dir) => {
      const r = new CANNON.RaycastResult(), to = o0.clone().addScaledVector(dir, 30);
      PH.world.raycastClosest(new CANNON.Vec3(o0.x, o0.y, o0.z), new CANNON.Vec3(to.x, to.y, to.z), { skipBackfaces: true, collisionFilterMask: 1 }, r);
      if (!r.hasHit) return null;
      const p = new THREE.Vector3(r.hitPointWorld.x, r.hitPointWorld.y, r.hitPointWorld.z);
      if (r.hitNormalWorld.y < .6) p.addScaledVector(dir, -.4);   // a wall: in front of it
      p.y = PH.groundY(p.x, p.z, p.y + .05);
      return p;
    };
    S.spawnAt = (p, from) => {
      const face = Math.atan2(from.x - p.x, from.z - p.z);
      let it = null;
      if (S.kind === 'dummy') { const g = addGuy(p.x, p.z, face); if (g) it = { guy: g }; }
      else { const pr = props.spawn(S.kind, p, face + Math.PI / 2); if (pr) it = { prop: pr }; }
      if (it) { made.push(it); sfx.clink(.5); sfx.thud(.4); outliner.sync(); }
      return it;
    };
    S.undo = () => { const it = made.pop(); if (!it) return; if (it.guy) removeGuy(it.guy); else props.remove(it.prop); };
    S.clear = () => { while (made.length) S.undo(); stakes.clear(); };
    return S;
  })();
  vr.sandbox = sandbox; vr.stakes = stakes;
  // the VR menu (left controller's menu button)
  const menu = makeMenu({
    R: vr, camera, scene, sfx, version: '0.16', map: MAP, player, mic,
    switchMap: id => setTimeout(() => S.switchMap(id), 0),   // after this frame's menu work is done
    isSlow: () => slow, toggleSlow: () => toggleSlow(),
    isMuted: () => $('mute').classList.contains('on'), toggleMute: () => mute(),
    toggleMic: async () => { if (mic.on) mic.stop(); else await mic.start(); micShow(); menu.draw(); },
    resetDummies: () => reset(),
    resetAll: () => { reset(); player.reset(); vr.restock(); },
    heal: () => player.heal(), restock: () => vr.restock(),
    sandbox: () => sandbox, toHand: kind => vr.toHand(kind),
  });
  vr.menu = menu;

  /* ---------- settings panel ---------- */
  const SL = [
    ['strength', 'Muscle strength', 0, 2, .05], ['stiffness', 'Joint stiffness', .2, 2, .05], ['damping', 'Damping', .2, 3, .05],
    ['torque', 'Torque limit', .2, 3, .05], ['balance', 'Balance strength', .2, 2, .05], ['recovery', 'Recovery speed', .2, 3, .05],
    ['fatigue', 'Fatigue rate', 0, 4, .1], ['friction', 'Floor friction', .1, 1.5, .05], ['angDamp', 'Angular damping', 0, .9, .02],
    ['linDamp', 'Linear damping', 0, .5, .01], ['hz', 'Physics Hz', 50, 144, 1], ['substeps', 'Max substeps', 1, 8, 1],
    ['iterations', 'Solver iterations', 4, 30, 1], ['quality', 'Sim quality', 0, 1, .05], ['count', 'Characters', 1, 5, 1],
  ];
  const DEF = S.DEF || (S.DEF = Object.assign({}, CFG));
  const form = $('sliders'); form.innerHTML = '';
  for (const [k, label, lo, hi, st] of SL) {
    const row = document.createElement('label');
    row.innerHTML = `<span>${label}</span><input type="range" min="${lo}" max="${hi}" step="${st}" value="${CFG[k]}"><b>${CFG[k]}</b>`;
    const inp = row.querySelector('input'), out = row.querySelector('b');
    inp.oninput = () => {
      CFG[k] = +inp.value; out.textContent = CFG[k];
      if (k === 'angDamp' || k === 'linDamp') for (const g of guys) for (const n in g.P) { const b = g.P[n].b; if (b) { b.angularDamping = CFG.angDamp; b.linearDamping = CFG.linDamp; } }
    };
    if (k === 'count') inp.onchange = () => spawn(CFG.count);
    form.appendChild(row);
  }
  $('defaults').onclick = () => { Object.assign(CFG, DEF); for (const [i, r] of [...form.children].entries()) { const k = SL[i][0]; r.querySelector('input').value = CFG[k]; r.querySelector('b').textContent = CFG[k]; } spawn(CFG.count); };
  let dbgOn = false;
  $('dbgOn').onchange = e => { dbgOn = e.target.checked; };

  /* ---------- debug overlay ---------- */
  const dbg = $('dbg'), dc = dbg.getContext('2d');
  function sizeDbg() { const r = Math.min(devicePixelRatio, 2); dbg.width = innerWidth * r; dbg.height = innerHeight * r; dc.setTransform(r, 0, 0, r, 0, 0); }
  sizeDbg();
  const pv = new THREE.Vector3();
  const scr = p => { pv.copy(p).project(camera); return [(pv.x + 1) / 2 * innerWidth, (1 - pv.y) / 2 * innerHeight, pv.z < 1]; };
  const col = w => `hsl(${Math.round(120 * Math.max(0, Math.min(1, w)))},85%,55%)`;
  let fps = 60, frameMs = 0;
  function drawDebug() {
    dc.clearRect(0, 0, innerWidth, innerHeight);
    if (!dbgOn) { $('dbgText').textContent = ''; return; }
    for (const g of guys) {
      const d = g.debug(), P = g.P;
      // skeleton coloured by muscle strength
      dc.lineWidth = 2.5;
      for (const n in P) {
        const p = P[n]; if (!p.par) continue;
        const [x0, y0, v0] = scr(P[p.par].jw), [x1, y1, v1] = scr(p.jw);
        if (!v0 || !v1) continue;
        dc.strokeStyle = col(d.strength(n in d.TG ? n : p.par));
        dc.beginPath(); dc.moveTo(x0, y0); dc.lineTo(x1, y1); dc.stroke();
        dc.fillStyle = '#fff'; dc.fillRect(x1 - 2, y1 - 2, 4, 4);
      }
      // muscle targets while standing
      if (d.mode !== 'rag') { dc.fillStyle = 'rgba(80,200,255,.8)'; for (const n of d.RAGN) { const [x, y] = scr(d.TG[n].c); dc.fillRect(x - 1.5, y - 1.5, 3, 3); } }
      // support polygon, centre of mass, capture point
      if (d.mode !== 'rag') {
        const gy = Math.min(d.feet[0].y, d.feet[1].y) + .02;
        const f0 = scr(tmp.copy(d.feet[0]).setY(d.feet[0].y + .02)), f1 = scr(tmp.copy(d.feet[1]).setY(d.feet[1].y + .02));
        dc.strokeStyle = 'rgba(255,255,255,.8)'; dc.lineWidth = 1.5; dc.beginPath(); dc.moveTo(f0[0], f0[1]); dc.lineTo(f1[0], f1[1]); dc.stroke();
        const c = scr(tmp.set(d.com.x, gy, d.com.z)); dc.fillStyle = '#ff3bd4'; dc.beginPath(); dc.arc(c[0], c[1], 5, 0, 7); dc.fill();
        const cp = scr(tmp.set(d.com.x + d.vel.x * .32, gy, d.com.z + d.vel.z * .32)); dc.strokeStyle = '#ffd23b'; dc.beginPath(); dc.arc(cp[0], cp[1], 7, 0, 7); dc.stroke();
        if (d.brace) { const b = scr(d.brace.p); dc.strokeStyle = '#3bff8a'; dc.strokeRect(b[0] - 6, b[1] - 6, 12, 12); }
      }
      // velocity of the pelvis
      const pb = P.pelvis.b; if (pb) { const a = scr(pb.position), b = scr(tmp.set(pb.position.x + pb.velocity.x * .25, pb.position.y + pb.velocity.y * .25, pb.position.z + pb.velocity.z * .25)); dc.strokeStyle = '#ff8a3b'; dc.lineWidth = 2; dc.beginPath(); dc.moveTo(a[0], a[1]); dc.lineTo(b[0], b[1]); dc.stroke(); }
    }
    // contacts touching characters
    dc.fillStyle = '#ff3b3b'; let nc = 0;
    for (const c of PH.world.contacts) {
      const bi = c.bi, bj = c.bj; if (!bi.owner && !bj.owner) continue; nc++;
      const [x, y] = scr(tmp.set(bi.position.x + c.ri.x, bi.position.y + c.ri.y, bi.position.z + c.ri.z)); dc.fillRect(x - 2, y - 2, 4, 4);
    }
    // readout for the selected character
    if (!sel) return;
    const d = sel.debug(), P = sel.P;
    let maxW = 0; for (const n of d.RAGN) maxW = Math.max(maxW, P[n].b.angularVelocity.length());
    const rows = [
      `FPS ${fps.toFixed(0)}  frame ${frameMs.toFixed(1)}ms  physics ${PH.stats.ms.toFixed(1)}ms  bodies ${PH.world.bodies.length}  contacts ${PH.stats.contacts} (${nc} on bodies)`,
      `#${sel.idx + 1}  ${sel.label()}  mode ${d.mode}${d.lying ? '  lying ' + d.lying : ''}${d.sleeping ? '  SLEEP' : ''}`,
      `health ${sel.health.toFixed(0)}  conscious ${(sel.cons * 100).toFixed(0)}%  muscle ${(sel.mu * 100).toFixed(0)}%  fatigue ${(sel.fat * 100).toFixed(0)}%  balance ${(d.balance * 100).toFixed(0)}%  off-target ${d.devT.toFixed(2)}s`,
      `pelvis v ${P.pelvis.b.velocity.length().toFixed(2)} m/s  max spin ${maxW.toFixed(1)} rad/s  limp ${Object.keys(sel.limp).join(',') || '-'}`,
      'joint       strength  angle',
    ];
    const Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion();
    for (const n of d.RAGN) {
      const p = P[n], par = p.par && P[p.par] && P[p.par].b;
      let ang = 0;
      if (par) { Q.set(par.quaternion.x, par.quaternion.y, par.quaternion.z, par.quaternion.w).invert(); Q2.set(p.b.quaternion.x, p.b.quaternion.y, p.b.quaternion.z, p.b.quaternion.w).premultiply(Q); ang = 2 * Math.acos(Math.min(1, Math.abs(Q2.w))) * 57.3; }
      const w = d.strength(n);
      rows.push(`${n.padEnd(10)} ${'█'.repeat(Math.round(Math.max(0, w) * 8)).padEnd(8, '·')} ${(w * 100).toFixed(0).padStart(3)}%  ${ang.toFixed(0).padStart(4)}°`);
    }
    $('dbgText').textContent = rows.join('\n');
  }

  // everyone sees what happens to everyone else: deaths, limbs coming off, a man torn open, gunfire
  const headPos = new THREE.Vector3();
  function playerHead() {
    if (window.__malform.threatAt) headPos.copy(window.__malform.threatAt);
    else if (vr.presenting) camera.getWorldPosition(headPos);   // the camera rides in the rig: its world position is the head
    else headPos.copy(camera.position).setY(Math.min(camera.position.y, 1.7));
    return headPos;
  }
  function alarm(p, k, except) { for (const o of guys) if (o !== except) o.witness(p, k); }
  function witnesses() {
    const hp = playerHead();
    for (const g of guys) {
      if (!g.threat) g.threat = new THREE.Vector3(); g.threat.copy(hp); g.canFight = vr.presenting;
      const c = g.P.chest.b.position, at = new THREE.Vector3(c.x, c.y, c.z);
      const cuts = Object.values(g.P).filter(p => p.cut).length;
      if (g._seen === undefined) { g._seen = { hp: g.health, cuts }; continue; }
      const s = g._seen;
      if (s.hp > 0 && g.health <= 0) alarm(at, 1, g);
      else if (cuts > s.cuts) alarm(at, .8, g);
      else if (s.hp - g.health > 18) alarm(at, .35, g);
      s.hp = g.health; s.cuts = cuts;
    }
  }
  const hpEl = $('hp'), stEl = $('state');
  let lastLabel = '';
  function frame(dt) {
    if (farm && farm.update) farm.update(dt);
    if (deskStab && !vr.presenting) {
      const k = vr.knife, b = k.stuckIn && k.stuckIn.b;
      if (b) { const m = new THREE.Matrix4().compose(new THREE.Vector3(b.position.x, b.position.y, b.position.z), new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w), new THREE.Vector3(1, 1, 1)).multiply(k.stuckIn.rel); m.decompose(k.g.position, k.g.quaternion, new THREE.Vector3()); }
      if ((deskStab.t -= dt) <= 0) endDeskStab();
    }
    slicerFrame.n++;
    const t0 = performance.now();
    timeScale += ((slow ? .2 : 1) - timeScale) * Math.min(1, dt * 6);
    const sdt = dt * timeScale;
    for (const g of guys) g.pre(sdt);
    PH.step(sdt);
    for (const g of guys) { g.post(sdt); g.skinBlood.update(sdt); g.stencil.geometry = g.skin.geometry; }
    witnesses(); listen(dt);
    if (sel) {
      const p = sel.P.pelvis.jw;
      if (follow) focus.lerp(tmp.set(p.x, Math.max(.45, p.y * .75 + .3), p.z), 1 - Math.exp(-3 * dt));
      const l = '#' + (sel.idx + 1) + ' ' + sel.label();
      if (l !== lastLabel) { stEl.textContent = l; lastLabel = l; }
      hpEl.style.width = sel.health.toFixed(1) + '%';
      hpEl.parentNode.classList.toggle('low', sel.health < 35);
    }
    blood.update(sdt); gore.update(sdt); props.update(); stakes.update(sdt);
    if (vr.presenting) { vr.update(dt, sdt); frameMs = frameMs * .9 + (performance.now() - t0) * .1; return; }
    shakeK *= Math.exp(-dt * 14);
    shake.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(shakeK);
    camera.position.set(
      focus.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      focus.y + Math.sin(pitch) * dist,
      focus.z + Math.cos(yaw) * Math.cos(pitch) * dist).add(shake);
    camera.lookAt(focus);
    // adaptive quality: if physics is eating the frame, back off solver work
    if (PH.stats.ms > 9 && CFG.quality > .3) CFG.quality -= .01; else if (PH.stats.ms < 4 && CFG.quality < 1) CFG.quality = Math.min(1, CFG.quality + .002);
    frameMs = frameMs * .9 + (performance.now() - t0) * .1;
  }
  window.__malform = {
    ready: false, player, menu, sandbox, props, stakes, addGuy, removeGuy, threatAt: null, reset: () => reset(), mic, MAP, farm, renderer, sfx, blood, camera, act, setTool, PH, CFG, spawn, swipe, punchHole, gashWorld, shootRay, gore, scene,
    get vr() { return vr; },
    get sel() { return sel; }, set sel(g) { sel = g; },
    advance(seconds) { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) frame(1 / 60); },
    frame(dt) { frame(Math.min(.033, dt)); },
    render() { outliner.update(); renderer.render(scene, camera); drawDebug(); },
    outliner: null,
    view(y, p, d, f) { yaw = y; pitch = p; dist = d; if (f) { focus.copy(f); follow = false; }
      camera.position.set(focus.x + Math.sin(yaw) * Math.cos(pitch) * dist, focus.y + Math.sin(pitch) * dist, focus.z + Math.cos(yaw) * Math.cos(pitch) * dist); camera.lookAt(focus); camera.updateMatrixWorld(); },
    debug(on) { dbgOn = on; $('dbgOn').checked = on; },
  };
  // a thin black outline round every model
  const outliner = makeOutliner(renderer, scene, { px: Math.max(1, Math.min(2, devicePixelRatio)) * 1.9 });
  window.__malform.outliner = outliner;
  // this map's end: everything it built and listened to goes, the renderer, sound, mic and any VR session stay
  function teardown() {
    life.abort();
    renderer.setAnimationLoop(null);
    vr.dispose();
    for (const g of guys) { try { g.dispose(); } catch (e) {} }
    for (const b of PH.world.bodies.slice()) PH.world.removeBody(b);
    for (const c of PH.world.constraints.slice()) PH.world.removeConstraint(c);
    const seen = new Set(), drop = x => { if (x && !seen.has(x) && x.dispose) { seen.add(x); x.dispose(); } };
    scene.traverse(o => {
      if (o.isSkinnedMesh && o.skeleton) drop(o.skeleton);   // its bone texture
      drop(o.geometry);
      for (const m of [].concat(o.material || [])) {
        drop(m); for (const k in m) if (m[k] && m[k].isTexture) drop(m[k]);
        const U = Object.assign({}, m.uniforms, m.userData && m.userData.shader && m.userData.shader.uniforms);
        for (const k in U) { const v = U[k] && U[k].value; for (const t of [].concat(v || [])) if (t && t.isTexture) drop(t); }
      }
    });
    if (scene.background && scene.background.isTexture) drop(scene.background);
    scene.traverse(o => { if (o.isLight && o.shadow && o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; } });
    if (scene.environment) drop(scene.environment);
    for (const k in CAPS) { drop(CAPS[k].map); drop(CAPS[k]); }   // the cut-face materials live off-scene until something is cut
    drop(blood.ENV);
    if (blood.dispose) blood.dispose();
    renderer.renderLists.dispose();
    window.__malform = null;
  }
  let last = performance.now();
  if (!TEST) renderer.setAnimationLoop(now => {
    const dt = Math.min(.033, (now - last) / 1000); last = now;
    fps = fps * .95 + (1 / Math.max(dt, 1e-3)) * .05;
    frame(dt);
    outliner.update();
    renderer.render(scene, camera);
    if (!vr.presenting) drawDebug();
  });
  return { teardown, MAP };
}
