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
| Shoot / Punch | 1 / 2, click him | tap the tool, tap him |
| Slice | 3, swipe across him | SLICE, swipe across him |
| Drag | 4, drag him | DRAG, drag him |
| Look around / zoom | drag / scroll | drag / pinch |
| Slow motion | T | SLOW-MO |
| X-ray (muscle, bones, organs) | X | X-RAY |
| Settings | F | TUNE |
| Debug overlay | G | in TUNE |
| Reset | R | RESET |
| Sound | M | SOUND |

## Slicing and gore

Cut anywhere. The blade is a plane, and every body part it actually passes through is split along it, wherever on the
part, at any angle, as many times as you like: through the skull, diagonally from shoulder to hip, lengthwise down the
torso, a hand in half, a severed leg into three.
- The skinned mesh is cut along the plane at runtime: triangles crossing it are split exactly on it, and both open ends
  get a cap (skin rim, fat, muscle, bone and marrow).
- The physics body is split into two bodies at the same place; the half holding the joint towards his centre keeps the
  bone, the other half becomes its own body with its half of the skin following a spare bone. Every joint goes with the
  half it sits in, so a cut through the elbow leaves the right bits connected.
- Whatever is no longer connected to his pelvis is severed: no muscle, its own ragdoll.
- Stumps still connected to him pump arterial blood with his heartbeat and run blood down the skin; cut-off pieces drain
  for a few seconds. Cuts throw meat chunks, leave bone ends, and torso cuts spill a physical rope of intestine.
- Draw a closed loop on him and it punches a hole straight through, along your view: the skin inside the loop is removed
  front and back, the tunnel is lined with flesh, blood and chunks blow out of the back, and any limb the loop covers
  right across comes off. Through the head or chest is fatal.
- Real anatomy inside: his skeleton, muscles, organs (brain, heart, lungs, liver, stomach, intestines, kidneys),
  arteries and veins are cut by the same blade. A cut shows a rim of skin and fat with the cut bone (cortex, spongy bone,
  marrow), muscle, vessels and organs inside it; a hole shows the ribs, muscle and organs it went through. The anatomy is
  only drawn where his outer skin isn't covering it (a stencil pass), so nothing shows through the skin, and only once
  he's been cut, so uncut bodies cost nothing extra.
- Blood is restrained and physical: a small spatter at an entry wound, a fine mist out of an exit wound, wounds that
  seep and pulse and run down the skin, pools that grow from where he bleeds onto the floor, dark irregular splats.
- Bruises: punches and hard knocks bruise the skin where they landed; a bruise comes up over seconds, red then
  blue-purple, bigger and darker for harder hits.
- Gashes are real: a blade that doesn't go through opens a slit in the skin along its path (the skin is refined there so
  it opens cleanly), lined with flesh, with the muscle showing underneath. In VR a light knife stroke gashes; a hard
  swing cuts through.
- The jaw is its own body part, hinged under the skull. A hard punch to the chin or a shot breaks it (it hangs loose and
  the mouth bleeds); grab it and wrench it and it breaks, keep pulling and it rips off. It can be cut like anything else.
- A swipe follows your stroke: every turn starts a new cut, so a zig-zag cuts a zig-zag. A body part is only cut through
  if the stroke goes right across it; a stroke that stops on him, or only gets into a part, leaves a bleeding slash.
- Head, or severing the chest from the pelvis, kills him. Any leg cut means he can't get up.

## VR (first version)

Press ENTER VR in a WebXR browser (Quest Browser, or desktop Chrome with a PC headset).
The gun and knife are on the table in front of you.

| Action | Control |
| --- | --- |
| Pick up / drop or throw a weapon | grip (press once to pick up, again to drop) |
| Grab and drag him | hold grip on his body |
| Punch | swing an empty hand into him (harder swing, harder hit) |
| Shoot | trigger, with the gun |
| Slice / stab | swing the knife through him / thrust it point first |
| Move / turn | left stick / right stick (snap) |
| Gun to right hand / knife to left hand | A / X |
| Slow-mo / reset | B / Y |

In VR it switches to a lighter mode for standalone headsets: 85% render resolution, a small shadow map redrawn every third frame, 60 Hz physics with fewer solver iterations, and half the blood particles.

VR has been tested with simulated controllers only so far, not yet on a headset.

## Running it

No build step. Serve the folder with any static server, e.g. `python3 -m http.server`, then open http://localhost:8000.
It also runs as-is on GitHub Pages.

## Layout

- `index.html` the page
- `css/style.css` UI styles
- `js/physics.js` shared world, surfaces, props, settings
- `js/slicer.js` mesh slicing: plane cut, re-skinning, flesh and bone caps
- `js/gore.js` meat chunks, intestines, bone ends
- `js/vr.js` WebXR: hands, gun, knife, locomotion
- `js/body.js` the character: balance model, muscles, ragdoll, reflexes, recovery, wounds
- `js/blood.js` drops, splats, beads, pools, blood on and running down the walls
- `js/skinblood.js` blood running down his body
- `js/audio.js` synthesized sound
- `js/main.js` scene, camera, input, x-ray layers
- `assets/` the character (`guy.glb` is what the page loads; FBX and Blender source included)
- `vendor/` three.js r128, GLTFLoader, cannon.js
