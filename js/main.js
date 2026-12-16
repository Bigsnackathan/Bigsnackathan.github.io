(() => {
  const ROOM = 5;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2b2d30);
  scene.fog = new THREE.Fog(0x2b2d30, 9, 22);
  const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, .05, 60);
  scene.add(new THREE.HemisphereLight(0xdfe3e8, 0x4a4845, .65));
  const sun = new THREE.DirectionalLight(0xfff3e2, 1.05);
  sun.position.set(3.5, 7, 4.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -5.5, right: 5.5, top: 5.5, bottom: -5.5, near: 1, far: 18 });
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
  scene.add(sun);

  // concrete room
  function concrete(base, lines) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${Math.random() * .07})`;
      const s = 1 + Math.random() * 3; g.fillRect(Math.random() * 512, Math.random() * 512, s, s);
    }
    g.strokeStyle = lines; g.lineWidth = 3; g.strokeRect(0, 0, 512, 512);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
    return t;
  }
  const ft = concrete('#8b8a86', '#64635f'); ft.repeat.set(5, 5);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, ROOM * 2), new THREE.MeshStandardMaterial({ map: ft, roughness: .93 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const wt = concrete('#6f6e6b', '#4e4d4a'); wt.repeat.set(5, 2);
  for (let i = 0; i < 4; i++) {   // one-sided, so the wall nearest the camera never blocks the view
    const w = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, 4), new THREE.MeshStandardMaterial({ map: wt, roughness: .96 }));
    const a = i * Math.PI / 2;
    w.position.set(-Math.sin(a) * ROOM, 2, -Math.cos(a) * ROOM); w.rotation.y = a; w.receiveShadow = true; scene.add(w);
  }

  const blood = makeBlood(renderer, scene, ROOM);
  const msg = document.getElementById('msg'), stateEl = document.getElementById('state');
  let guy = null, skin = null, slow = false, layer = 0;
  const layers = [
    ['SKIN', n => /^(Skin|Eye)/.test(n)],
    ['MUSCLES', n => /^(Anatomy_Muscles|Eye_)/.test(n)],
    ['SKELETON', n => /^(Anatomy_Skeleton|Anatomy_Teeth|Eye_)/.test(n)],
    ['ORGANS', n => /^(Organ|Circ|Eye_)/.test(n)],
  ];
  const meshes = [];
  function showLayer() {
    for (const m of meshes) m.obj.visible = layers[layer][1](m.name);
    document.getElementById('xray').textContent = layers[layer][0];
  }

  new THREE.GLTFLoader().load('assets/guy.glb', gltf => {
    const model = gltf.scene;
    for (const o of model.children.slice()) o.updateMatrixWorld(true);
    model.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false; o.castShadow = true;
      // multi-material meshes (the eyes) load as a named group of primitives
      let n = o.name;
      if (o.parent && /^(Eye_|Eye[LR])/.test(o.parent.name) && !o.parent.isBone) n = o.parent.name;
      meshes.push({ obj: o, name: n });
      if (o.name === 'Skin') skin = o;
    });
    scene.add(model);
    // the rest-pose bounds are no use once he moves
    skin.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3);
    skin.geometry.boundingBox = null;
    guy = makeGuy(model, scene, blood, ROOM);
    showLayer();
    msg.remove();
    window.__malform.guy = guy; window.__malform.meshes = meshes; window.__malform.ready = true;
  }, undefined, e => {
    msg.textContent = location.protocol === 'file:' ? 'Open this through a local server or GitHub Pages (see README).' : 'Could not load the model: ' + e.message;
  });

  // ---- camera: drag to orbit, wheel / pinch to zoom, tap or click him to hit
  let yaw = .45, pitch = .22, dist = innerWidth < innerHeight ? 4.6 : 3.4;
  const focus = new THREE.Vector3(0, .95, 0);
  const ptrs = new Map();
  let moved = 0, pinch = 0, multi = false;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', e => {
    el.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { moved = 0; multi = false; } else { multi = true; pinch = 0; }
  });
  el.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 7) { yaw -= dx * .006; pitch = THREE.MathUtils.clamp(pitch + dy * .005, -.05, 1.35); }
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) dist = THREE.MathUtils.clamp(dist * pinch / d, 1.4, 9);
      pinch = d;
    }
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (e.type === 'pointerup' && !ptrs.size && !multi && moved <= 7) shoot(e.clientX, e.clientY);
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', e => { dist = THREE.MathUtils.clamp(dist * Math.exp(e.deltaY * .001), 1.4, 9); e.preventDefault(); }, { passive: false });

  const ray = new THREE.Raycaster();
  function shoot(x, y) {
    if (!guy) return null;
    ray.setFromCamera({ x: x / innerWidth * 2 - 1, y: -y / innerHeight * 2 + 1 }, camera);
    scene.updateMatrixWorld();
    // hit-test the skin even when an x-ray layer is showing
    const vis = skin.visible; skin.visible = true;
    const h = ray.intersectObject(skin, false)[0];
    skin.visible = vis;
    if (!h) return null;
    const n = ray.ray.direction.clone().negate();
    return guy.hit(h.point, n, ray.ray.direction.clone());
  }

  const $ = id => document.getElementById(id);
  const reset = () => guy && guy.reset();
  const toggleSlow = () => { slow = !slow; $('slow').classList.toggle('on', slow); };
  const nextLayer = () => { layer = (layer + 1) % layers.length; showLayer(); };
  $('reset').onclick = reset; $('slow').onclick = toggleSlow; $('xray').onclick = nextLayer;
  addEventListener('keydown', e => {
    if (e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 'r') reset(); else if (k === 't') toggleSlow(); else if (k === 'x') nextLayer();
  });
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  });

  function frame(dt) {
    const sdt = dt * (slow ? .22 : 1);
    if (guy) {
      guy.update(sdt);
      const p = guy.P.pelvis.jw;
      focus.lerp(new THREE.Vector3(p.x, Math.max(.45, p.y * .75 + .3), p.z), 1 - Math.exp(-3 * dt));
      stateEl.textContent = guy.label();
    }
    blood.update(sdt);
    camera.position.set(
      focus.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      focus.y + Math.sin(pitch) * dist,
      focus.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(focus);
  }
  const manual = location.search.includes('test');
  window.__malform = {
    ready: false, shoot, blood, camera,
    advance(seconds) { for (let t = 0; t < seconds; t += 1 / 60) frame(1 / 60); },
    render() { renderer.render(scene, camera); },
  };
  let last = performance.now();
  if (!manual) renderer.setAnimationLoop(now => {
    frame(Math.min(.033, (now - last) / 1000)); last = now;
    renderer.render(scene, camera);
  });
})();
