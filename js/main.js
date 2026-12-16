(() => {
  const ROOM = 3.6, TEST = location.search.includes('test');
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

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x232427);
  scene.fog = new THREE.Fog(0x232427, 8, 20);
  const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, .05, 60);
  scene.add(new THREE.HemisphereLight(0xdfe3e8, 0x3d3b38, .6));
  const sun = new THREE.DirectionalLight(0xfff3e2, 1.25);
  sun.position.set(3.5, 7, 4.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5.5, right: 5.5, top: 5.5, bottom: -5.5, near: 1, far: 18 });
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xb8c6ff, .35); rim.position.set(-4, 3, -5); scene.add(rim);

  // concrete room
  function concrete(base, lines) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${Math.random() * .07})`;
      const s = 1 + Math.random() * 3; g.fillRect(Math.random() * 512, Math.random() * 512, s, s);
    }
    for (let i = 0; i < 6; i++) {   // stains
      const x = Math.random() * 512, y = Math.random() * 512, r = 30 + Math.random() * 90, gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(0,0,0,.06)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.strokeStyle = lines; g.lineWidth = 3; g.strokeRect(0, 0, 512, 512);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
    return t;
  }
  const ft = concrete('#8b8a86', '#64635f'); ft.repeat.set(5, 5);
  const floorM = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, ROOM * 2), new THREE.MeshStandardMaterial({ map: ft, roughness: .93 }));
  floorM.rotation.x = -Math.PI / 2; floorM.receiveShadow = true; scene.add(floorM);
  const wt = concrete('#6f6e6b', '#4e4d4a'); wt.repeat.set(5, 2);
  for (let i = 0; i < 4; i++) {   // one-sided, so the wall nearest the camera never blocks the view
    const w = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, 4), new THREE.MeshStandardMaterial({ map: wt, roughness: .96 }));
    const a = i * Math.PI / 2;
    w.position.set(-Math.sin(a) * ROOM, 2, -Math.cos(a) * ROOM); w.rotation.y = a; w.receiveShadow = true; scene.add(w);
  }

  const sfx = makeAudio();
  const blood = makeBlood(renderer, scene, ROOM, sfx);
  let guy = null, skin = null, skinBlood = null, layer = 0, tool = 'shoot', timeScale = 1, slow = false;
  const layers = [
    ['X-RAY', n => /^(Skin|Eye)/.test(n)],
    ['MUSCLE', n => /^(Anatomy_Muscles|Eye_)/.test(n)],
    ['BONES', n => /^(Anatomy_Skeleton|Anatomy_Teeth|Eye_)/.test(n)],
    ['ORGANS', n => /^(Organ|Circ|Eye_)/.test(n)],
  ];
  const meshes = [];
  function showLayer() {
    for (const m of meshes) m.obj.visible = layers[layer][1](m.name);
    $('xray').textContent = layers[layer][0];
    $('xray').classList.toggle('on', layer > 0);
  }

  /* ---------- loading + title ---------- */
  const bar = $('loadbar'), title = $('title');
  let loaded = false;
  new THREE.GLTFLoader().load('assets/guy.glb?v=0.1.2', gltf => {
    const model = gltf.scene;
    model.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false; o.castShadow = true;
      let n = o.name;
      if (o.parent && /^(Eye_|Eye[LR])/.test(o.parent.name) && !o.parent.isBone) n = o.parent.name;
      meshes.push({ obj: o, name: n });
      if (o.name === 'Skin') skin = o;
    });
    scene.add(model);
    skin.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3); skin.geometry.boundingBox = null;
    skin.material.envMap = blood.ENV; skin.material.envMapIntensity = .35;
    skinBlood = makeSkinBlood(skin, blood);
    guy = makeGuy(model, scene, blood, skinBlood, sfx, ROOM);
    showLayer();
    loaded = true;
    bar.style.width = '100%';
    $('start').textContent = matchMedia('(pointer: coarse)').matches ? 'TAP TO START' : 'CLICK TO START';
    title.classList.add('ready');
    Object.assign(window.__malform, { guy, meshes, skinBlood, ready: true });
    if (TEST) title.remove();
  }, x => { if (x.total) bar.style.width = (x.loaded / x.total * 92).toFixed(0) + '%'; },
  e => { $('start').textContent = location.protocol === 'file:' ? 'Run this through GitHub Pages or a local server (see README).' : 'Could not load the model: ' + e.message; });
  if (matchMedia('(pointer: coarse)').matches) document.querySelector('.keys').textContent = 'drag to look · pinch to zoom · tap him';
  title.addEventListener('pointerdown', () => { if (!loaded) return; sfx.init(); title.classList.add('gone'); setTimeout(() => title.remove(), 600); });

  /* ---------- camera ---------- */
  let yaw = .45, pitch = .2, dist = innerWidth < innerHeight ? 4.4 : 3.3;
  const focus = new THREE.Vector3(0, .95, 0), shake = new THREE.Vector3();
  let shakeK = 0;

  /* ---------- input ---------- */
  const el = renderer.domElement, ray = new THREE.Raycaster();
  const ptrs = new Map();
  let moved = 0, pinch = 0, multi = false, dragging = false;
  const grabPlane = new THREE.Plane(), tmp = new THREE.Vector3();
  function pick(x, y) {
    if (!guy) return [];
    ray.setFromCamera({ x: x / innerWidth * 2 - 1, y: -y / innerHeight * 2 + 1 }, camera);
    scene.updateMatrixWorld();
    const vis = skin.visible; skin.visible = true;
    const h = ray.intersectObject(skin, false);
    skin.visible = vis;
    return h;
  }
  el.addEventListener('pointerdown', e => {
    sfx.init();
    el.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      moved = 0; multi = false;
      if (tool === 'drag' && guy) {
        const h = pick(e.clientX, e.clientY)[0];
        if (h) {
          guy.grab(h.point);
          dragging = true;
          grabPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(tmp).negate(), h.point);
        }
      }
    } else { multi = true; pinch = 0; if (dragging) { guy.release(); dragging = false; } }
  });
  el.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (dragging) {
      ray.setFromCamera({ x: e.clientX / innerWidth * 2 - 1, y: -e.clientY / innerHeight * 2 + 1 }, camera);
      if (ray.ray.intersectPlane(grabPlane, tmp)) guy.moveGrab(tmp.clone());
      return;
    }
    if (ptrs.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 7) { yaw -= dx * .006; pitch = THREE.MathUtils.clamp(pitch + dy * .005, -.05, 1.35); }
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) dist = THREE.MathUtils.clamp(dist * pinch / d, 1.3, 9);
      pinch = d;
    }
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (dragging) { guy.release(); dragging = false; return; }
    if (e.type === 'pointerup' && !ptrs.size && !multi && moved <= 7) act(e.clientX, e.clientY);
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', e => { dist = THREE.MathUtils.clamp(dist * Math.exp(e.deltaY * .001), 1.3, 9); e.preventDefault(); }, { passive: false });

  function marker(x, y, cls) {
    const m = document.createElement('div'); m.className = 'hm ' + cls; m.style.left = x + 'px'; m.style.top = y + 'px';
    document.body.appendChild(m); setTimeout(() => m.remove(), 400);
  }
  function act(x, y) {
    if (!guy || tool === 'drag') return null;
    const hits = pick(x, y), h = hits[0];
    if (tool === 'shoot') {
      sfx.shot(); shakeK = .035;
      $('flash').classList.remove('go'); void $('flash').offsetWidth; $('flash').classList.add('go');
    }
    if (!h) { marker(x, y, 'miss'); return null; }
    const dir = ray.ray.direction.clone();
    const o = { kind: tool === 'punch' ? 'punch' : 'shot', vert: h.face.a };
    if (tool === 'shoot') {
      const ex = hits.find(k => k.distance > h.distance + .03);
      if (ex) { o.exit = ex.point; o.exitVert = ex.face.a; }
    } else shakeK = .02;
    marker(x, y, 'hit');
    return guy.hit(h.point, dir.clone().negate(), dir, o);
  }

  /* ---------- HUD ---------- */
  function setTool(t) {
    tool = t;
    for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
    el.dataset.tool = t;
  }
  for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
  const reset = () => guy && guy.reset();
  const toggleSlow = () => { slow = !slow; $('slow').classList.toggle('on', slow); };
  const nextLayer = () => { layer = (layer + 1) % layers.length; showLayer(); };
  const mute = () => { sfx.init(); $('mute').classList.toggle('on', sfx.toggle()); };
  $('reset').onclick = reset; $('slow').onclick = toggleSlow; $('xray').onclick = nextLayer; $('mute').onclick = mute;
  addEventListener('keydown', e => {
    if (e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 'r') reset(); else if (k === 't') toggleSlow(); else if (k === 'x') nextLayer(); else if (k === 'm') mute();
    else if (k === '1') setTool('shoot'); else if (k === '2') setTool('punch'); else if (k === '3') setTool('drag');
  });
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  });
  setTool('shoot');

  const hpEl = $('hp'), stEl = $('state');
  let lastLabel = '';
  function frame(dt) {
    timeScale += ((slow ? .2 : 1) - timeScale) * Math.min(1, dt * 6);
    const sdt = dt * timeScale;
    if (guy) {
      guy.update(sdt);
      skinBlood.update(sdt);
      const p = guy.P.pelvis.jw;
      focus.lerp(tmp.set(p.x, Math.max(.45, p.y * .75 + .3), p.z), 1 - Math.exp(-3 * dt));
      const l = guy.label();
      if (l !== lastLabel) { stEl.textContent = l; lastLabel = l; }
      hpEl.style.width = guy.health.toFixed(1) + '%';
      hpEl.parentNode.classList.toggle('low', guy.health < 35);
    }
    blood.update(sdt);
    shakeK *= Math.exp(-dt * 14);
    shake.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(shakeK);
    camera.position.set(
      focus.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      focus.y + Math.sin(pitch) * dist,
      focus.z + Math.cos(yaw) * Math.cos(pitch) * dist).add(shake);
    camera.lookAt(focus);
  }
  window.__malform = {
    ready: false, blood, camera, act, setTool,
    advance(seconds) { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) frame(1 / 60); },
    render() { renderer.render(scene, camera); },
    view(y, p, d) { yaw = y; pitch = p; dist = d; },
  };
  let last = performance.now();
  if (!TEST) renderer.setAnimationLoop(now => {
    frame(Math.min(.033, (now - last) / 1000)); last = now;
    renderer.render(scene, camera);
  });
})();
