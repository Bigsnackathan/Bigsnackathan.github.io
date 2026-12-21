// The VR menu: opened with the left controller's menu button (or a click of the left stick). It floats over your left
// wrist and always turns to face you. Point at it with your right hand and pull the trigger, or touch it with a
// fingertip. Tabs down the side: MAPS, GAME, PLAYER, CONTROLS.
function makeMenu(o) {
  const { R, camera, scene, sfx } = o;
  const V3 = THREE.Vector3;
  const W = 1024, H = 640, PW = .30, PH = PW * H / W;   // canvas pixels, panel metres
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const tex = new THREE.CanvasTexture(cv); tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 4;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false }));
  panel.renderOrder = 1000; panel.visible = false; scene.add(panel);
  // the pointer: a thin ray from the right hand and a dot where it meets the panel
  const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new V3(), new V3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .5, depthTest: false }));
  ray.renderOrder = 1001; ray.visible = false; scene.add(ray);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(.004, 16), new THREE.MeshBasicMaterial({ color: 0xff4a3a, depthTest: false }));
  dot.renderOrder = 1002; dot.visible = false; scene.add(dot);

  const M = { open: false, tab: 'maps', hover: null };
  const MAPS = [
    { id: 'room', name: 'TEST ROOM', desc: ['Concrete room, 7 x 7 m.', 'Crates, a table, bare walls.'] },
    { id: 'farm', name: 'FARMLAND', desc: ['Barn, two silos, spiral stair,', 'hay bales and a trough.'] },
    { id: 'arena', name: 'THE YARD', desc: ['Walled medieval fighting yard,', 'fenced pit, galleries, banners.'] },
  ];
  const TABS = [['maps', 'MAPS'], ['game', 'GAME'], ['sandbox', 'SANDBOX'], ['player', 'PLAYER'], ['controls', 'CONTROLS']];
  let buttons = [], confirm = null;

  /* ---------- drawing ---------- */
  const C = { bg: 'rgba(16,16,18,.94)', side: '#1d1d21', line: '#34343a', text: '#ecebe8', dim: '#8d8c88', red: '#d6402e', hot: '#2a2a30', ok: '#58b368' };
  function rr(x, y, w, h, r) { const c = cv.getContext('2d'); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function btn(id, x, y, w, h, label, o2 = {}) {
    const c = cv.getContext('2d'), hot = M.hover === id;
    rr(x, y, w, h, 10); c.fillStyle = o2.on ? C.red : hot ? '#3a3a42' : o2.fill || C.hot; c.fill();
    if (o2.outline) { c.strokeStyle = o2.outline; c.lineWidth = 3; c.stroke(); }
    c.fillStyle = o2.on ? '#fff' : C.text; c.font = `600 ${o2.size || 26}px monospace`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, x + w / 2, y + h / 2 + 1);
    buttons.push({ id, x, y, w, h, act: o2.act });
  }
  function text(s, x, y, size = 24, col = C.text, align = 'left', weight = 400) { const c = cv.getContext('2d'); c.font = `${weight} ${size}px monospace`; c.fillStyle = col; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillText(s, x, y); }
  function toggleRow(id, y, label, sub, on, act) {
    text(label, 290, y + 30, 26, C.text, 'left', 600); text(sub, 290, y + 58, 19, C.dim);
    btn(id, 840, y + 8, 150, 52, on ? 'ON' : 'OFF', { on, act });
  }
  function draw() {
    const c = cv.getContext('2d'); buttons = [];
    c.clearRect(0, 0, W, H);
    rr(0, 0, W, H, 26); c.fillStyle = C.bg; c.fill();
    // header
    text('MALFORM', 34, 62, 40, C.text, 'left', 700); text('alpha ' + o.version, 250, 60, 22, C.dim);
    btn('close', W - 96, 20, 70, 56, 'X', { act: () => M.toggle(false), size: 30 });
    c.fillStyle = C.line; c.fillRect(24, 92, W - 48, 2);
    // tabs
    TABS.forEach(([id, label], i) => btn('tab_' + id, 24, 110 + i * 102, 230, 86, label, { on: M.tab === id, act: () => { M.tab = id; confirm = null; } }));
    c.fillStyle = C.line; c.fillRect(268, 112, 2, H - 136);
    const X = 290;
    if (M.tab === 'maps') {
      text('MAPS', X, 146, 30, C.text, 'left', 700); text('The new map loads around you; you stay in VR.', X, 178, 18, C.dim);
      MAPS.forEach((m, i) => {
        const y = 196 + i * 142, cur = o.map === m.id, pend = confirm === m.id;
        rr(X, y, 700, 130, 14); c.fillStyle = cur ? '#24201f' : '#1f1f23'; c.fill(); c.strokeStyle = cur ? C.red : C.line; c.lineWidth = 3; c.stroke();
        text(m.name, X + 28, y + 44, 30, C.text, 'left', 700);
        m.desc.forEach((d, k) => text(d, X + 28, y + 78 + k * 28, 20, C.dim));
        if (cur) { rr(X + 520, y + 20, 150, 44, 8); c.fillStyle = C.red; c.fill(); text('CURRENT', X + 595, y + 50, 20, '#fff', 'center', 700); }
        else btn('map_' + m.id, X + 470, y + 62, 200, 54, pend ? 'CONFIRM' : 'LOAD', { outline: pend ? C.red : null, act: () => { if (pend) o.switchMap(m.id); else confirm = m.id; } });
      });
    } else if (M.tab === 'game') {
      text('GAME', X, 146, 30, C.text, 'left', 700);
      toggleRow('slow', 170, 'Slow motion', 'Time at a fifth of normal speed', o.isSlow(), o.toggleSlow);
      toggleRow('sound', 250, 'Sound', 'All effects and voices', !o.isMuted(), o.toggleMute);
      toggleRow('mic', 330, 'Microphone', 'Dummies hear how loud you are', o.mic.on, o.toggleMic);
      c.fillStyle = C.line; c.fillRect(X, 420, 700, 2);
      btn('resetDummies', X, 446, 340, 64, 'RESET DUMMIES', { act: o.resetDummies });
      btn('resetAll', X + 360, 446, 340, 64, 'RESET EVERYTHING', { act: o.resetAll });
      text('Reset everything also refills your kit and heals you.', X, 548, 18, C.dim);
    } else if (M.tab === 'sandbox') {
      const S = o.sandbox();
      text('SANDBOX', X, 146, 30, C.text, 'left', 700); text('What the spawn gun makes (A on the spawn gun cycles it):', X, 178, 18, C.dim);
      S.KINDS.forEach((k, i) => btn('kind_' + k, X + (i % 3) * 236, 196 + Math.floor(i / 3) * 76, 222, 62, k.toUpperCase(), { on: S.kind === k, act: () => { S.set(k); } }));
      c.fillStyle = C.line; c.fillRect(X, 362, 700, 2);
      btn('hand_spawner', X, 384, 340, 64, 'SPAWN GUN TO HAND', { act: () => o.toHand('spawner') });
      btn('hand_stake', X + 360, 384, 340, 64, 'STAKE LAUNCHER', { act: () => o.toHand('stake') });
      btn('undo', X, 468, 340, 64, 'UNDO  (' + S.made.length + ')', { act: S.undo });
      btn('clearSpawned', X + 360, 468, 340, 64, 'CLEAR ALL SPAWNED', { act: S.clear });
      text('Stakes nail people to walls. Clear removes stakes too.', X, 570, 18, C.dim);
    } else if (M.tab === 'player') {
      const P = o.player;
      text('PLAYER', X, 146, 30, C.text, 'left', 700);
      text('HEALTH', X, 196, 20, C.dim);
      rr(X, 208, 560, 34, 8); c.fillStyle = '#3a1414'; c.fill();
      rr(X, 208, Math.max(8, 560 * Math.max(0, P.hp) / 100), 34, 8); c.fillStyle = P.hp > 35 ? C.red : '#ff2a1a'; c.fill();
      text(String(Math.ceil(P.hp)), X + 590, 236, 28, C.text, 'left', 700);
      text('AMMO  ' + P.ammoText(), X, 290, 24, C.text, 'left', 600); text('KILLS  ' + P.kills, X + 330, 290, 24, C.text, 'left', 600);
      text('INJURIES', X, 340, 20, C.dim);
      const st = P.status();
      if (!st.length) text('None', X, 374, 22, C.ok);
      st.slice(0, 4).forEach((s, i) => text(s, X, 374 + i * 30, 22, '#ff6b5b', 'left', 600));
      btn('heal', X, 510, 340, 64, 'FULL HEAL', { act: o.heal });
      btn('restock', X + 360, 510, 340, 64, 'KIT BACK ON BELT', { act: o.restock });
    } else {
      text('CONTROLS', X, 146, 30, C.text, 'left', 700);
      const rows = [
        ['Left stick', 'walk'], ['Right stick', 'snap turn'], ['Grip', 'grab / hold / let go'], ['Trigger', 'fire the pistol'],
        ['A (holding gun)', 'drop the magazine'], ['A (spawn gun)', 'next thing to spawn'], ['A / X', 'pistol / knife to hand'], ['B', 'slow motion'], ['Y', 'reset the dummies'], ['Menu / L stick click', 'this menu'],
      ];
      rows.forEach(([k, v], i) => { text(k, X, 190 + i * 44, 22, C.text, 'left', 600); text(v, X + 300, 190 + i * 44, 22, C.dim); });
    }
    tex.needsUpdate = true;
  }

  /* ---------- placement: over the left wrist, turned to your face ---------- */
  const head = new V3(), wrist = new V3();
  function place() {
    const L = R.hands[0];
    camera.getWorldPosition(head);
    L.g.children[0].localToWorld(wrist.set(0, .03, .07));
    const toHead = head.clone().sub(wrist).normalize();
    panel.position.copy(wrist).add(new V3(0, .13, 0)).addScaledVector(toHead, .05);   // just above the wrist, a little toward you
    panel.lookAt(head);
  }

  /* ---------- pointing and touching ---------- */
  const rc = new THREE.Raycaster();
  function hitAt(pt) {   // world point on the panel -> button
    const l = panel.worldToLocal(pt.clone()), px = (l.x / PW + .5) * W, py = (.5 - l.y / PH) * H;
    return buttons.find(b => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) || null;
  }
  let pressT = 0, touchLatch = false;
  function press(b, h) { if (!b || pressT > 0) return; pressT = .25; sfx.clink && sfx.clink(.25); R.haptic(h, .35, 25); b.act && b.act(); draw(); }
  M.toggle = on => {
    M.open = on === undefined ? !M.open : on;
    panel.visible = M.open; ray.visible = dot.visible = false; confirm = null;
    if (M.open) { place(); draw(); }
    R.haptic(R.hands[0], .3, 30);
  };
  let drawT = 0;
  M.update = dt => {
    pressT -= dt;
    if (!M.open || !R.presenting) { panel.visible = ray.visible = dot.visible = false; return; }
    place(); panel.updateMatrixWorld(true);
    const h = R.hands[1];
    // a fingertip pressing the panel
    const tip = h.tips[1].getWorldPosition(new V3()), l = panel.worldToLocal(tip.clone());
    let hover = null;
    if (Math.abs(l.x) < PW / 2 && Math.abs(l.y) < PH / 2 && l.z < .012 && l.z > -.03) {
      hover = hitAt(tip); ray.visible = false; dot.visible = true; dot.position.copy(panel.localToWorld(new V3(l.x, l.y, .001))); dot.quaternion.copy(panel.quaternion);
      if (!touchLatch && l.z < .004) { touchLatch = true; press(hover, h); }
    } else {
      if (l.z > .02) touchLatch = false;
      // or a ray from the hand
      const o0 = h.g.position.clone(), dir = new V3(0, 0, -1).applyQuaternion(h.g.quaternion);
      rc.set(o0, dir); const hit = rc.intersectObject(panel)[0];
      ray.visible = true;
      ray.position.copy(o0); ray.quaternion.setFromUnitVectors(new V3(0, 0, -1), dir); ray.scale.setScalar(hit ? hit.distance : .6);
      dot.visible = !!hit;
      if (hit) { dot.position.copy(hit.point).addScaledVector(dir, -.001); dot.quaternion.copy(panel.quaternion); hover = hitAt(hit.point); if (h.st.trigger > .6 && !M.trigWas) press(hover, h); }
    }
    M.trigWas = h.st.trigger > .6;
    const hid = hover ? hover.id : null;
    if (hid !== M.hover) { M.hover = hid; draw(); }
    if ((drawT -= dt) <= 0) { drawT = .5; if (M.tab === 'player') draw(); }   // live numbers
  };
  M.panel = panel; M.buttons = () => buttons; M.draw = draw; M.hitAt = hitAt;
  return M;
}
