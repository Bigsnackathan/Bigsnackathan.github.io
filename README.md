# malform

A rigged, full-anatomy character with a procedural stumble, active ("euphoria") ragdoll and 3D blood.
No canned animation: the body is a physical active ragdoll at all times. A balance model sets the goals (capture-point stepping, leaning, flailing, reaching for wounds, getting up) and Blacktop Knuckles' muscles and ragdoll physics carry them out. Blood is adapted from Blacktop Knuckles.

## Controls

| Action | Desktop | Phone |
|---|---|---|
| Shoot / Punch / Drag | 1 / 2 / 3, click him | tap the tool, tap him |
| Look around / zoom | drag / scroll | drag / pinch |
| Slow motion | T | SLOW-MO |
| X-ray (muscle, bones, organs) | X | X-RAY |
| Reset | R | RESET |
| Sound | M | SOUND |

## Running it

No build step. Serve the folder with any static server, e.g. `python3 -m http.server`, then open http://localhost:8000.
It also runs as-is on GitHub Pages.

## Layout

- `index.html` the page
- `css/style.css` UI styles
- `js/body.js` balance controller, stumble, ragdoll, get-up, wounds
- `js/blood.js` drops, splats, beads, pools, blood on and running down the walls
- `js/skinblood.js` blood running down his body
- `js/audio.js` synthesized sound
- `js/main.js` scene, camera, input, x-ray layers
- `assets/` the character (`guy.glb` is what the page loads; FBX and Blender source included)
- `vendor/` three.js r128, GLTFLoader, cannon.js
