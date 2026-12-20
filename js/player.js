// The player's own body in VR: holster, sheath and pouches on you, a wrist display, your health, and looking after
// yourself: wrap a bleeding wound, dig a bullet out with the knife, put a broken wrist back.
function makePlayer(o) {
  const { scene, camera, sfx, blood, gore, R, gun, knife } = o;
  const V3 = THREE.Vector3, Q4 = THREE.Quaternion, rnd = (a, b) => a + Math.random() * (b - a), clamp = THREE.MathUtils.clamp;
  const P = { hp: 100, bleed: [], broken: [false, false], lodged: [], dead: 0, kills: 0, hurtFlash: 0, msg: '', msgT: 0 };
  const leather = new THREE.MeshStandardMaterial({ color: 0x2a1d14, roughness: .75 });
  const nylon = new THREE.MeshStandardMaterial({ color: 0x2f3328, roughness: .9 });
  const poly = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: .6 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: .85, roughness: .3, envMap: R.envT });
  const box = (w, h, d, m, x, y, z, parent) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; parent.add(b); return b; };

  /* ---------- the kit you wear: each piece hangs off your hips or chest, which follow your head ---------- */
  const body = new THREE.Group(); body.visible = false; scene.add(body);
  const ANCH = {};
  function anchor(name, x, y, z, rot) { const g = new THREE.Group(); g.position.set(x, y, z); if (rot) g.quaternion.setFromEuler(rot); body.add(g); ANCH[name] = g; return g; }
  // gun holster on the right hip: the pistol hangs muzzle down, grip back, slide outwards
  const hol = anchor('gun', .2, -.74, .03, new THREE.Euler(-Math.PI / 2 + .25, 0, 0, 'XYZ'));
  box(.036, .088, .18, leather, 0, .036, -.083, hol);   // the shell around the slide and frame, the grip left out
  box(.038, .03, .05, leather, 0, -.005, -.035, hol);   // trigger guard cover
  box(.008, .09, .05, leather, .02, .03, .005, hol);   // belt loop
  // knife sheath on the left of the chest, handle up and towards the right hand
  const sh = anchor('knife', -.09, -.43, -.13, new THREE.Euler(-Math.PI / 2, 0, -.5, 'ZXY'));
  box(.058, .016, .21, leather, .018, 0, -.17, sh);
  box(.06, .02, .03, nylon, .018, 0, -.06, sh);   // the retaining strap
  // magazine pouch on the left hip, the next magazine standing in it
  const mp = anchor('mag', -.2, -.72, .02);
  box(.04, .1, .034, nylon, 0, -.03, 0, mp); box(.042, .012, .036, nylon, 0, .01, 0, mp);
  // bandage pouch on the right of the chest, with a red cross
  const bp = anchor('bandage', .1, -.44, -.13);
  box(.07, .08, .035, nylon, 0, 0, 0, bp);
  const cross = new THREE.MeshBasicMaterial({ color: 0xc81e1e });
  box(.028, .008, .002, cross, 0, .005, -.0185, bp); box(.008, .028, .002, cross, 0, .005, -.0185, bp);

  /* ---------- loose items: magazines and bandage rolls ---------- */
  function makeMag(rounds) {
    const g = new THREE.Group();
    const s = new THREE.Group(); s.rotation.x = -.33; g.add(s);   // raked like the grip
    box(.021, .118, .031, poly, 0, -.059, 0, s); box(.025, .01, .036, poly, 0, -.121, .002, s);   // body and floorplate
    const top = new THREE.Mesh(new THREE.CylinderGeometry(.0048, .0048, .016, 10), brass); top.rotation.x = Math.PI / 2; top.position.set(0, .002, -.002); s.add(top);
    top.visible = rounds > 0;
    scene.add(g);
    return { item: true, kind: 'mag', g, rounds, top, held: null, v: new V3(), free: false };
  }
  const bandM = new THREE.MeshStandardMaterial({ color: 0xf0ede6, roughness: .95 });
  function makeRoll() {
    const g = new THREE.Group();
    const c = new THREE.Mesh(new THREE.CylinderGeometry(.022, .022, .05, 16), bandM); c.rotation.z = Math.PI / 2; g.add(c);
    const tail = box(.045, .002, .05, bandM, 0, -.02, .03, g); tail.rotation.x = .5;
    scene.add(g);
    return { item: true, kind: 'bandage', g, held: null, v: new V3(), free: false, wrap: 0, path: 0, lastA: null, lastP: null };
  }
  const ITEMS = [];
  const HOLD = { mag: { p: new V3(0, -.01, -.03), q: new Q4().setFromEuler(new THREE.Euler(-.9, 0, 0)) }, bandage: { p: new V3(0, -.02, -.035), q: new Q4() } };

  /* ---------- gun state: a round in the chamber and a magazine in the grip ---------- */
  gun.chamber = 1; gun.mag = 17;   // null = no magazine
  P.ammoText = () => (gun.mag === null ? '--' : gun.mag) + '+' + gun.chamber;
  // pulling the trigger: true if it fires
  P.fire = () => {
    if (!gun.chamber) { sfx.dry(); return false; }
    gun.chamber = 0;
    if (gun.mag > 0) { gun.mag--; gun.chamber = 1; }
    return true;
  };
  const MAGWELL = new V3(0, -.075, .018);
  P.magRelease = h => {
    if (gun.mag === null) return;
    const m = makeMag(gun.mag); gun.mag = null;
    gun.g.localToWorld(m.g.position.copy(MAGWELL)); m.g.quaternion.copy(gun.g.getWorldQuaternion(new Q4()));
    m.free = true; m.v.copy(h.vel).add(new V3(0, -1.2, 0)); ITEMS.push(m);
    sfx.clink(.6); R.haptic(h, .4, 30);
  };

  /* ---------- the wrist display (left wrist, read it like a watch) ---------- */
  const wc = document.createElement('canvas'); wc.width = 256; wc.height = 112;
  const wt = new THREE.CanvasTexture(wc);
  const wrist = new THREE.Mesh(new THREE.PlaneGeometry(.064, .028), new THREE.MeshBasicMaterial({ map: wt, transparent: true }));
  wrist.position.set(0, .031, .075); wrist.rotation.set(-Math.PI / 2, 0, Math.PI / 2);   // on the back of the wrist, reading along the forearm
  R.hands[0].g.children[0].add(wrist);
  let hudKey = '';
  function drawHud() {
    const st = P.status();
    const key = [Math.ceil(P.hp), P.ammoText(), P.kills, st.join('|'), P.msg, P.dead > 0].join(';');
    if (key === hudKey) return; hudKey = key;
    const x = wc.getContext('2d');
    x.clearRect(0, 0, 256, 112);
    x.fillStyle = 'rgba(12,12,14,.82)'; x.beginPath(); x.roundRect ? x.roundRect(0, 0, 256, 112, 14) : x.rect(0, 0, 256, 112); x.fill();
    x.fillStyle = '#3a1212'; x.fillRect(12, 12, 150, 16);
    x.fillStyle = P.hp > 35 ? '#d33b2c' : '#ff2a1a'; x.fillRect(12, 12, 150 * clamp(P.hp / 100, 0, 1), 16);
    x.font = 'bold 18px monospace'; x.fillStyle = '#eee'; x.textBaseline = 'top';
    x.fillText(P.dead > 0 ? 'DEAD' : String(Math.ceil(P.hp)), 170, 11);
    x.fillText(P.ammoText(), 12, 36);
    x.fillStyle = '#9a9a9a'; x.font = '14px monospace'; x.fillText('KILLS ' + P.kills, 150, 40);
    x.font = 'bold 13px monospace';
    const lines = P.msg ? [P.msg] : st;
    lines.slice(0, 3).forEach((l, i) => { x.fillStyle = P.msg ? '#ffd166' : '#ff6b5b'; x.fillText(l, 12, 60 + i * 16); });
    wt.needsUpdate = true;
  }
  P.status = () => {
    const s = [];
    for (const l of P.lodged) s.push('BULLET IN ' + (l.where === 'body' ? 'BODY' : (l.where === 0 ? 'L' : 'R') + ' HAND'));
    for (const b of P.bleed) if (!P.lodged.some(l => l.where === b.where)) s.push('BLEEDING ' + (b.where === 'body' ? 'BODY' : (b.where === 0 ? 'L' : 'R') + ' HAND'));
    P.broken.forEach((b, i) => b && s.push((i ? 'R' : 'L') + ' WRIST BROKEN'));
    return s;
  };
  const say = (m, t = 2) => { P.msg = m; P.msgT = t; };

  /* ---------- seeing red: a flash when you're hurt, a pulse when you're low ---------- */
  const veil = new THREE.Mesh(new THREE.SphereGeometry(.25, 16, 8), new THREE.MeshBasicMaterial({ color: 0x8a0000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
  veil.renderOrder = 999; veil.visible = false; camera.add(veil);

  /* ---------- your body, for things that can hit it ---------- */
  const head = new V3(), fwd = new V3(), right = new V3(), yawQ = new Q4();
  let yaw = 0;
  const torso = (k, out) => out.copy(head).addScaledVector(new V3(0, 1, 0), -.25 - .55 * k).addScaledVector(fwd, -.04);   // k 0 = neck, 1 = hips
  const wristOf = (h, out) => h.g.children[0].localToWorld(out.set(0, .005, .07));
  const axisOf = h => new V3(0, 0, 1).applyQuaternion(h.g.children[0].getWorldQuaternion(new Q4()));
  P.hurt = (dmg, where, dir) => {
    if (P.dead > 0) return;
    P.hp -= dmg; P.hurtFlash = Math.min(1, P.hurtFlash + dmg / 25);
    for (const h of R.hands) R.haptic(h, Math.min(1, dmg / 15), 120);
    if (P.hp <= 0) { P.hp = 0; P.dead = 3.5; sfx.death(); say('YOU DIED', 3.5); }
  };
  function addBleed(where, rate) { const b = P.bleed.find(b => b.where === where); if (b) b.rate = Math.min(2, b.rate + rate); else P.bleed.push({ where, rate }); }
  // a bullet that hits you: your other hand or your body
  const woundM = new THREE.MeshBasicMaterial({ color: 0x3a0306, polygonOffset: true, polygonOffsetFactor: -2 });
  P.selfShot = (o0, dir, shooter) => {
    let best = null;
    for (const h of R.hands) {
      if (h === shooter || !h.g.visible) continue;
      const c = h.g.position, t = c.clone().sub(o0).dot(dir);
      if (t < 0 || t > 1.2) continue;
      const d = o0.clone().addScaledVector(dir, t).distanceTo(c);
      if (d < .05 && (!best || t < best.t)) best = { t, where: h.i, h };
    }
    for (let k = 0; k <= 1.001; k += .1) {
      const c = torso(k, new V3()), t = c.clone().sub(o0).dot(dir);
      if (t < .05 || t > 1.5) continue;
      if (o0.clone().addScaledVector(dir, t).distanceTo(c) < .15 && (!best || t < best.t)) best = { t, where: 'body', k };
    }
    if (!best) return null;
    const at = o0.clone().addScaledVector(dir, best.t);
    sfx.flesh(1.2); blood.burst && blood.burst(at, dir.clone().negate(), 10, .3);
    if (best.where === 'body') {
      P.lodged.push({ where: 'body', local: at.clone().sub(head).applyQuaternion(yawQ.clone().invert()), dig: 0 });
      addBleed('body', .9); P.hurt(34, 'body', dir); say('YOU SHOT YOURSELF');
    } else {
      const h = best.h, local = h.g.worldToLocal(at.clone());
      local.multiplyScalar(.03 / Math.max(.01, local.length()));   // on the skin
      const m = new THREE.Mesh(new THREE.CircleGeometry(.0065, 10), woundM); m.position.copy(local); m.lookAt(local.clone().multiplyScalar(2)); h.g.add(m);
      P.lodged.push({ where: h.i, local, mark: m, dig: 0 });
      addBleed(h.i, .6); P.hurt(18, h.i, dir); say('BULLET IN YOUR HAND');
      if (h.holding) R.drop(h);   // it goes out of your fingers
    }
    return best.t;
  };
  const lodgedWorld = l => l.where === 'body' ? l.local.clone().applyQuaternion(yawQ).add(head) : R.hands[l.where].g.localToWorld(l.local.clone());

  /* ---------- taking things off your kit and putting them back ---------- */
  const near = (h, name, r) => ANCH[name].getWorldPosition(new V3()).distanceTo(h.st.pos) < r;
  // squeeze with an empty hand: something from your kit? true if it took something
  P.take = h => {
    if (!body.visible) return false;
    if (gun.holstered && near(h, 'gun', .12)) { gun.holstered = false; R.giveHand(h, gun); sfx.draw(); return true; }
    if (knife.holstered && near(h, 'knife', .12)) { knife.holstered = false; R.giveHand(h, knife); sfx.draw(); return true; }
    if (near(h, 'mag', .1)) { const m = makeMag(17); ITEMS.push(m); m.held = h; h.holding = m; sfx.clink(.3); R.haptic(h, .3, 30); return true; }
    if (near(h, 'bandage', .1)) { const b = makeRoll(); ITEMS.push(b); b.held = h; h.holding = b; R.haptic(h, .3, 30); return true; }
    // a broken wrist: take hold of it to set it
    const other = R.hands[1 - h.i];
    if (P.broken[other.i] && wristOf(other, new V3()).distanceTo(h.st.pos) < .1) { h.setting = { d0: h.st.pos.distanceTo(other.st.pos), t: 0 }; R.haptic(h, .3, 40); R.haptic(other, .6, 80); say('PULL TO SET IT', 1.5); return true; }
    return false;
  };
  // squeeze while holding: back on your kit? true if it was put away
  P.stow = h => {
    const w = h.holding; if (!w || !body.visible) return false;
    if (w === gun && near(h, 'gun', .15)) { gun.holstered = true; gun.held = null; h.holding = null; sfx.clink(.4); R.haptic(h, .3, 30); return true; }
    if (w === knife && near(h, 'knife', .15) && !knife.stuck) { knife.holstered = true; knife.held = null; h.holding = null; sfx.draw(); R.haptic(h, .3, 30); return true; }
    if (w.item && near(h, w.kind === 'mag' ? 'mag' : 'bandage', .12)) { removeItem(w); h.holding = null; return true; }
    return false;
  };
  P.drop = h => { const w = h.holding; h.holding = null; w.held = null; w.free = true; w.v.copy(h.throwV || h.vel); };
  function removeItem(w) { scene.remove(w.g); ITEMS.splice(ITEMS.indexOf(w), 1); if (w.held) w.held.holding = null; w.held = null; }
  // hand jitter: a broken wrist can't hold a gun steady
  P.wobble = (w, h) => {
    if (!P.broken[h.i] && !P.lodged.some(l => l.where === h.i)) return;
    const k = P.broken[h.i] ? .07 : .035;
    w.g.rotateX((Math.random() - .5) * k); w.g.rotateY((Math.random() - .5) * k);
  };
  P.curlLimit = h => P.broken[h.i] ? .55 : 1;
  // a fist hitting something solid hard enough breaks the wrist
  P.impact = (h, sp) => {
    if (P.broken[h.i] || sp < 5.5 || Math.random() > .7) return;
    P.broken[h.i] = true; sfx.bone(); sfx.grunt(); P.hurt(8, h.i); say((h.i ? 'R' : 'L') + ' WRIST BROKEN');
    if (h.holding && h.holding !== knife) R.drop(h);
  };

  /* ---------- per frame ---------- */
  let hudT = 0;
  P.update = (dt, sdt) => {
    body.visible = R.presenting;
    if (!R.presenting) { veil.visible = false; return; }
    camera.getWorldPosition(head); camera.getWorldDirection(fwd); fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1); fwd.normalize();
    // the body turns with the head, but lazily (looking over your shoulder doesn't swing your hips round)
    const want = Math.atan2(-fwd.x, -fwd.z); let d = want - yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(d) > .6) yaw += d - Math.sign(d) * .6; yaw += d * Math.min(1, dt * 2);
    yawQ.setFromAxisAngle(new V3(0, 1, 0), yaw);
    fwd.set(0, 0, -1).applyQuaternion(yawQ); right.set(1, 0, 0).applyQuaternion(yawQ);
    body.position.copy(head); body.quaternion.copy(yawQ); body.updateMatrixWorld(true);
    // holstered weapons ride on the body
    for (const w of [gun, knife]) if (w.holstered && !w.held) { ANCH[w.kind].getWorldPosition(w.g.position); ANCH[w.kind].getWorldQuaternion(w.g.quaternion); w.free = false; w.g.updateMatrixWorld(true); }
    // items: in a hand, or falling to the floor and lying there
    for (const w of ITEMS.slice()) {
      if (w.held) { const hg = w.held.g, H = HOLD[w.kind]; w.g.quaternion.copy(hg.quaternion).multiply(H.q); w.g.position.copy(H.p).applyQuaternion(hg.quaternion).add(hg.position); }
      else if (w.free) {
        w.v.y -= 9.8 * dt; w.g.position.addScaledVector(w.v, dt);
        const gy = o.PH.groundY(w.g.position.x, w.g.position.z, w.g.position.y) + .015;
        if (w.g.position.y < gy) { w.g.position.y = gy; if (w.v.y < -1) sfx.tink(Math.abs(w.v.y)); w.v.y *= -.2; w.v.x *= .5; w.v.z *= .5; if (w.v.lengthSq() < .01) { w.free = false; w.g.rotation.set(Math.PI / 2, 0, rnd(0, 6)); } }
      }
      // a full magazine brought up into the gun's grip goes in
      if (w.kind === 'mag' && w.held && gun.held && gun.held !== w.held && gun.mag === null) {
        const well = gun.g.localToWorld(MAGWELL.clone());
        if (w.g.position.distanceTo(well) < .05) {
          gun.mag = w.rounds; removeItem(w); sfx.rack(); R.haptic(gun.held, .7, 60);
          if (!gun.chamber && gun.mag > 0) { gun.mag--; gun.chamber = 1; }   // the slide goes home on the fresh magazine
        }
      }
    }
    // self-care
    for (const h of R.hands) {
      const other = R.hands[1 - h.i];
      // setting a broken wrist: hold it and pull
      if (h.setting) {
        h.setting.t += dt;
        const pull = h.st.pos.distanceTo(other.st.pos) - h.setting.d0;
        R.haptic(other, clamp(pull * 8, .1, 1), 20);
        if (pull > .09) { P.broken[other.i] = false; h.setting = null; sfx.bone(); sfx.splat(.4); sfx.grunt(); P.hurt(3, other.i); say('SET IT'); }
        else if (!h.sq || h.setting.t > 2.5) h.setting = null;
      }
      const w = h.holding;
      // digging a bullet out with the knife tip
      if (w === knife && !knife.stuck) {
        const tip = knife.tip.getWorldPosition(new V3());
        for (const l of P.lodged) {
          if (l.where === h.i) continue;
          const at = lodgedWorld(l);
          if (tip.distanceTo(at) < .035) {
            l.lastTip = l.lastTip || tip.clone(); l.dig += tip.distanceTo(l.lastTip); l.lastTip.copy(tip);
            l.sndT = (l.sndT || 0) - dt; if (l.sndT <= 0) { sfx.flesh(.5); sfx.squirt(.4); l.sndT = rnd(.15, .3); P.hurt(.6); }
            R.haptic(h, .5, 20); if (l.where !== 'body') R.haptic(other, .8, 20);
            if (Math.random() < dt * 8) blood.emit && blood.emit(at, new V3(rnd(-.3, .3), .6, rnd(-.3, .3)), .004);
            if (l.dig > .28) {   // out it comes
              gore.casing(at, new V3(rnd(-.4, .4), 1.2, rnd(-.4, .4)));
              if (l.mark) l.mark.parent.remove(l.mark);
              P.lodged.splice(P.lodged.indexOf(l), 1); sfx.splat(.6); sfx.grunt(); say('BULLET OUT. NOW WRAP IT');
            }
            break;
          } else l.lastTip = null;
        }
      }
      // wrapping a bandage: round the other wrist, or pressed against your body and worked round
      if (w && w.kind === 'bandage') {
        const W = wristOf(other, new V3()), A = axisOf(other);
        const bleedHand = P.bleed.find(b => b.where === other.i), bleedBody = P.bleed.find(b => b.where === 'body');
        if (bleedHand && w.g.position.distanceTo(W) < .1) {
          if (P.lodged.some(l => l.where === other.i)) { say('DIG THE BULLET OUT FIRST', 1); continue; }
          const r = w.g.position.clone().sub(W); r.addScaledVector(A, -r.dot(A));
          const ref = new V3(0, 1, 0).addScaledVector(A, -A.y).normalize(), ang = Math.atan2(ref.clone().cross(r).dot(A), ref.dot(r));
          if (w.lastA !== null) { let da = ang - w.lastA; da = Math.atan2(Math.sin(da), Math.cos(da)); w.wrap += Math.abs(da); if (Math.floor(w.wrap / 1.6) !== Math.floor((w.wrap - Math.abs(da)) / 1.6)) R.haptic(h, .3, 25); }
          w.lastA = ang;
          if (w.wrap > Math.PI * 3) { wrapHand(other.i); P.bleed.splice(P.bleed.indexOf(bleedHand), 1); P.hp = Math.min(100, P.hp + 5); removeItem(w); say('WRAPPED'); }
        } else if (bleedBody && w.g.position.distanceTo(torso(.35, new V3()).addScaledVector(fwd, .12)) < .2) {
          if (P.lodged.some(l => l.where === 'body')) { say('DIG THE BULLET OUT FIRST', 1); continue; }
          if (w.lastP) w.path += w.g.position.distanceTo(w.lastP); w.lastP = w.g.position.clone();
          if (w.path > 1.4) { P.bleed.splice(P.bleed.indexOf(bleedBody), 1); P.hp = Math.min(100, P.hp + 5); removeItem(w); say('WRAPPED'); }
        } else { w.lastA = null; w.lastP = null; }
      }
    }
    // bleeding out
    for (const b of P.bleed) {
      P.hp -= b.rate * dt * (P.lodged.some(l => l.where === b.where) ? 1.4 : 1);
      if (Math.random() < dt * 3 * b.rate) {
        const at = b.where === 'body' ? torso(.5, new V3()).addScaledVector(fwd, .14) : R.hands[b.where].g.position.clone();
        blood.emit && blood.emit(at, new V3(0, -.3, 0), .004);
      }
    }
    for (const bd of BANDS) bd.t += dt, bd.m.material.color.lerpColors(bandM.color, new THREE.Color(0x8a1a16), clamp(bd.t / 40, 0, .55));
    if (P.hp <= 0 && P.dead <= 0) P.hurt(1);
    // dead: everything goes dark red for a few seconds, then you're back
    if (P.dead > 0) { P.dead -= dt; if (P.dead <= 0) revive(); }
    // dummies' fists
    for (const g of o.guys()) {
      const s = g.swing; if (!s || s.done || !s.live || P.dead > 0) continue;
      const fist = g.P['hand' + s.side].b.position, f = new V3(fist.x, fist.y, fist.z);
      // something in the way? a man you're holding takes the punch for you
      const shield = R.hands.map(h => h.grabbed).find(x => x && x !== g && x.near(f) && x.near(f).d < .12);
      if (shield) { const n = shield.near(f); shield.hit(n.point, n.n, head.clone().sub(f).normalize(), { kind: 'punch', power: 1.2 }); s.done = true; continue; }
      if (f.distanceTo(head) < .22 || f.distanceTo(torso(.2, new V3())) < .18) {
        s.done = true; sfx.punch(); const dmg = rnd(6, 11);
        P.hurt(dmg, 'body', head.clone().sub(f).normalize());
        if (Math.random() < .3) addBleed('body', .35);
      }
    }
    P.hurtFlash *= Math.exp(-dt * 2.5);
    const low = P.hp < 35 ? (35 - P.hp) / 35 * (.5 + .5 * Math.sin(performance.now() / 180)) * .35 : 0;
    veil.material.opacity = P.dead > 0 ? .85 : clamp(P.hurtFlash * .55 + low, 0, .7); veil.visible = veil.material.opacity > .01;
    P.kills = o.guys().filter(g => g.health <= 0).length;
    if (P.msgT > 0) { P.msgT -= dt; if (P.msgT <= 0) P.msg = ''; }
    if ((hudT -= dt) <= 0) { hudT = .2; drawHud(); }
  };
  const BANDS = [];
  function wrapHand(i) {
    const fr = R.hands[i].g.children[0];
    const m = new THREE.Mesh(new THREE.CylinderGeometry(.03, .028, .055, 18, 1, true), bandM.clone());
    m.material.side = THREE.DoubleSide; m.rotation.x = Math.PI / 2; m.scale.set(1.35, 1, .62); m.position.set(0, .002, .06); fr.add(m);
    BANDS.push({ m, t: 0, i });
  }
  function revive() {
    P.hp = 100; P.bleed.length = 0; P.broken = [false, false];
    for (const l of P.lodged) if (l.mark) l.mark.parent.remove(l.mark);
    P.lodged.length = 0; P.dead = 0; P.hurtFlash = 0;
  }
  P.reset = () => {
    revive();
    for (const b of BANDS) b.m.parent.remove(b.m); BANDS.length = 0;
    for (const w of ITEMS.slice()) removeItem(w);
    gun.chamber = 1; gun.mag = 17;
  };
  P.heal = () => revive();
  P.ANCH = ANCH; P.ITEMS = ITEMS; P.BANDS = BANDS; P.body = body;
  return P;
}
