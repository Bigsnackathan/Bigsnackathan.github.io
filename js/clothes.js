/* His outfit, painted onto the skin mesh itself (so cuts, holes, gashes, blood and bruises all work on it):
   tan skin, a teal long-sleeved shirt, blue overalls with a bib and shoulder straps, grey shoes.
   Each vertex gets a code from where it sits in the T-pose (metres, +z is his front, +x his left):
   0 skin, 1 shirt, 2 overalls, 3 shoes. The skin shader turns codes into colours and cloth. */
function dressUp(geo) {
  const P = geo.attributes.position.array, n = geo.attributes.position.count, code = new Float32Array(n);
  const BIB = 1.265, NECK = 1.43, WRIST = .528, ANKLE = .088;
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], ax = Math.abs(x);
    let c;
    if (y < ANKLE) c = 3;                                   // shoes
    else if (ax >= WRIST) c = 0;                            // hands
    else if (ax > .132 && y > 1.29) c = 1;                  // sleeves, all the way to the wrist
    else if (y >= NECK) c = 0;                              // neck and head
    else if (y < BIB) c = 2;                                // overalls: legs, hips, belly, bib
    else if (ax > .048 && ax < .086) c = 2;                 // the straps, over the shoulders front and back
    else c = 1;                                             // shirt above the bib
    code[i] = c;
  }
  geo.setAttribute('cloth', new THREE.BufferAttribute(code, 1));
}
