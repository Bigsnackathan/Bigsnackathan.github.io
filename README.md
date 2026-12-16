# malform

A rigged, full-anatomy character with a procedural stumble, active ("euphoria") ragdoll and 3D blood.


## How the bodies work

Every character is a physical active ragdoll at all times. There are no canned animations.

- **Body:** 16 rigid parts (pelvis, belly, chest, head, upper and lower arms, hands, thighs, shins, feet) with their own mass, cone-twist joints with anatomical limits, and hinge elbows and knees. Joints are corrected after every step so they never stretch apart.
- **Muscles:** every joint has a PD controller with its own torque limit and adaptive damping. Strength changes all the time with health, consciousness, fatigue, local hit weakness and limp limbs (partial ragdoll).
- **Balance:** a balance model tracks the centre of mass, capture point and support polygon, and places catch steps (including shuffle steps) on whatever is under the foot. Muscles carry it out on the physical body. When recovery is no longer possible, he falls.
- **Reactions:** hits are real impulses plus local muscle give, carried through the body. He windmills, holds his wounds, braces a hand on walls and crates, throws his hands out when falling, and reacts when another body hits him.
- **Recovery:** it depends on how he's lying. Face down he pushes up. Face up he sits up or rolls over first. On his side he rolls onto his front. Sitting, he stands straight up. All of it is muscle-driven; if he's too hurt, he fails.
- **World:** one shared physics world with concrete, slippery wet tiles, a rubber mat, a crate, a bench and a ramp. Fixed timestep with configurable substeps, and settled dead bodies go to sleep.
- **Tuning and debug:** press F (or TUNE) for live settings, and G for the debug overlay (joints coloured by muscle strength, targets, centre of mass, capture point, contacts, velocities, timings).

Ragdoll physics are ported from Blacktop Knuckles, and the blood is adapted from it.

## Controls

| Action | Desktop | Phone |
|---|---|---|
| Shoot / Punch / Drag | 1 / 2 / 3, click him | tap the tool, tap him |
| Look around / zoom | drag / scroll | drag / pinch |
| Slow motion | T | SLOW-MO |
| X-ray (muscle, bones, organs) | X | X-RAY |
| Settings | F | TUNE |
| Debug overlay | G | in TUNE |
| Reset | R | RESET |
| Sound | M | SOUND |

## Running it

No build step. Serve the folder with any static server, e.g. `python3 -m http.server`, then open http://localhost:8000.
It also runs as-is on GitHub Pages.

## Layout

- `index.html` the page
- `css/style.css` UI styles
- `js/physics.js` shared world, surfaces, props, settings
- `js/body.js` the character: balance model, muscles, ragdoll, reflexes, recovery, wounds
- `js/blood.js` drops, splats, beads, pools, blood on and running down the walls
- `js/skinblood.js` blood running down his body
- `js/audio.js` synthesized sound
- `js/main.js` scene, camera, input, x-ray layers
- `assets/` the character (`guy.glb` is what the page loads; FBX and Blender source included)
- `vendor/` three.js r128, GLTFLoader, cannon.js
