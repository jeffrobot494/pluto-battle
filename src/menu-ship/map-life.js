// Life for the C&C room's solar-system map (the ccmp_* parts of cc-room.glb, baked in map-local coordinates with no node
// transforms; see art/command-control-interior/pieces/map/STATE.md). No rig and no re-export needed:
// - the sun's 30-odd parts are re-parented under one pivot at the sphere's centre, which turns to face the camera;
// - the sun and every planet (with its halo, and the earth's reticle and marker) bob gently on their own clocks, and the
//   tops of the shared stem mesh follow whichever body they hold up;
// - the sun is a tempestuous old man: his brow slab and glowing eyes are deformed per vertex (both are one mirrored mesh,
//   so each side is driven separately by the sign of x) through a little mood machine of grumbling, scowling,
//   skeptical one-brow raises, indignant harrumphs and the occasional trembling outburst, with slow old-man blinks and
//   darting glances on top.
// With prefers-reduced-motion the bob, the moods and the head shake stop; the sun still turns to face the camera.
import * as THREE from 'three';

const SUN_PART = /^ccmp_(sun|sunface_|sunrays|beard|eyes)/;
// The face's forward and up in the map frame as authored (spherize.mjs pitched the face 17 deg down, at the commander):
// the eye lozenges' front normal.
const FACE_FWD = new THREE.Vector3(0, -0.292, -0.956).normalize();
const FACE_UP = new THREE.Vector3(0, 1, 0).addScaledVector(FACE_FWD, -FACE_FWD.y).normalize();
const BOB = { sun: { amp: 0.05, period: 5.2 }, planet: { amp: 0.06, period: [3.4, 6.2] } }; // amp: rise above the authored height (never below: the rust planet nearly sits on the disc)
const HEAD_TURN_RATE = 2.4; // 1/s: a slow, heavy turn of the head

// Moods: per-side brow raise (-1 low .. 1 high), furrow (0..1 pulls the inner ends down and together), eye openness per
// side, how long they hold, how fast they arrive and how often they're picked.
const MOODS = {
  grumble: { brow: [-0.2, -0.2], furrow: 0.6, open: [0.75, 0.75], hold: [1.8, 3.5], rate: 4, weight: 4 },
  scowl: { brow: [-0.6, -0.6], furrow: 1, open: [0.45, 0.45], hold: [1.2, 2.6], rate: 6, weight: 3 },
  skepticL: { brow: [0.9, -0.5], furrow: 0.35, open: [1.0, 0.5], hold: [1.0, 2.0], rate: 7, weight: 1.2 },
  skepticR: { brow: [-0.5, 0.9], furrow: 0.35, open: [0.5, 1.0], hold: [1.0, 2.0], rate: 7, weight: 1.2 },
  harrumph: { brow: [0.7, 0.7], furrow: 0, open: [1.1, 1.1], hold: [0.5, 0.9], rate: 10, weight: 1, next: 'scowl' },
  outburst: { brow: [-0.9, -0.9], furrow: 1, open: [1.2, 1.2], hold: [0.9, 1.5], rate: 14, weight: 0.8, shake: 1, next: 'scowl' },
};
const MOOD_PICK = Object.entries(MOODS);
const BROW = { raise: 0.05, furrowDown: 0.05, furrowUp: 0.015, knit: 0.02, halfWidth: 0.26 };

const rand = (a, b) => a + Math.random() * (b - a);
const damp = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));

// The mesh's own copy of its positions (the GLB's are interleaved with the normals; flat shading ignores the normals).
function ownPositions(mesh) {
  const src = mesh.geometry.getAttribute('position');
  const base = new Float32Array(src.count * 3);
  for (let i = 0; i < src.count; i++) base.set([src.getX(i), src.getY(i), src.getZ(i)], i * 3);
  const attr = new THREE.BufferAttribute(base.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  mesh.geometry.setAttribute('position', attr);
  mesh.frustumCulled = false; // the moving vertices outgrow the authored bounds a little
  return { attr, base };
}

export function createMapLife(root) {
  const map = root.getObjectByName('map');
  const sunBody = map?.getObjectByName('ccmp_sun_sungold');
  if (!map || !sunBody) return { update() {} };
  const meshes = map.children.filter(o => o.isMesh && o.name.startsWith('ccmp_'));
  const centreOf = (mesh) => { mesh.geometry.computeBoundingBox(); return mesh.geometry.boundingBox.getCenter(new THREE.Vector3()); };

  // Bobbing bodies: 0 is the sun, 1..7 the planets. Each gets a group the bob moves.
  const bodies = [];
  const bodyGroup = (i, centre, amp, period) => {
    const g = new THREE.Group();
    g.name = i === 0 ? 'map-sun-bob' : `map-planet${i}-bob`;
    map.add(g);
    return (bodies[i] = { group: g, centre, amp, period, phase: rand(0, Math.PI * 2), y: 0 });
  };
  const sunCentre = centreOf(sunBody);
  bodyGroup(0, sunCentre, BOB.sun.amp, BOB.sun.period);
  const head = new THREE.Group();
  head.name = 'map-sun-head';
  head.position.copy(sunCentre);
  bodies[0].group.add(head);
  for (const mesh of meshes) {
    if (SUN_PART.test(mesh.name)) { head.add(mesh); mesh.position.copy(sunCentre).negate(); continue; }
    const m = mesh.name.match(/^ccmp_(?:p(\d)|halo(\d)|(reticle|marker))/);
    if (!m) continue;
    const i = Number(m[1] ?? m[2] ?? 1); // the reticle and marker ride with the earth (p1)
    if (!bodies[i]) bodyGroup(i, new THREE.Vector3(), BOB.planet.amp, rand(...BOB.planet.period));
    if (m[1] && !mesh.name.includes('band') && !mesh.name.includes('ring') && !mesh.name.includes('land')) bodies[i].centre.copy(centreOf(mesh));
    bodies[i].group.add(mesh);
  }
  const bodyList = bodies.filter(Boolean);

  // Stems: every vertex belongs to the body nearest in plan; the upper half of each body's stem follows its bob.
  const stems = map.getObjectByName('ccmp_stems_holo');
  let stemTops = null;
  if (stems) {
    const { attr, base } = ownPositions(stems);
    const owner = new Int16Array(attr.count), lo = bodyList.map(() => Infinity), hi = bodyList.map(() => -Infinity);
    for (let v = 0; v < attr.count; v++) {
      let best = 0, bestD = Infinity;
      bodyList.forEach((b, k) => { const d = Math.hypot(base[v * 3] - b.centre.x, base[v * 3 + 2] - b.centre.z); if (d < bestD) { bestD = d; best = k; } });
      owner[v] = best;
      lo[best] = Math.min(lo[best], base[v * 3 + 1]); hi[best] = Math.max(hi[best], base[v * 3 + 1]);
    }
    const tops = [];
    for (let v = 0; v < attr.count; v++) if (base[v * 3 + 1] > (lo[owner[v]] + hi[owner[v]]) / 2) tops.push(v, owner[v]);
    stemTops = { attr, base, tops };
  }

  // Face parts to animate.
  const brow = head.getObjectByName('ccmp_sunface_brow_sungoldlt');
  const eyes = head.getObjectByName('ccmp_eyes_sunglow');
  const browPos = brow && ownPositions(brow);
  const eyePos = eyes && ownPositions(eyes);
  const eyeCentre = [new THREE.Vector3(), new THREE.Vector3()]; // [left (x<0), right]
  if (eyePos) {
    const n = [0, 0];
    for (let v = 0; v < eyePos.attr.count; v++) {
      const s = eyePos.base[v * 3] < 0 ? 0 : 1;
      eyeCentre[s].add(new THREE.Vector3().fromArray(eyePos.base, v * 3)); n[s]++;
    }
    eyeCentre.forEach((c, s) => c.divideScalar(n[s] || 1));
  }

  // Expression state.
  const face = { brow: [-0.2, -0.2], furrow: 0.6, open: [0.75, 0.75], glance: 0, shake: 0 };
  let mood = MOODS.grumble, moodLeft = rand(...mood.hold);
  let blinkIn = rand(1.5, 4), blinkT = -1, glanceTarget = 0, glanceIn = rand(0.8, 2), twitch = [0, 0], twitchIn = rand(3, 7);
  const pickMood = () => {
    if (mood.next) return MOODS[mood.next];
    let r = Math.random() * MOOD_PICK.reduce((s, [, m]) => s + m.weight, 0);
    for (const [, m] of MOOD_PICK) if ((r -= m.weight) <= 0) return m;
    return MOODS.grumble;
  };

  function updateFace(dt, t) {
    if ((moodLeft -= dt) <= 0) { mood = pickMood(); moodLeft = rand(...mood.hold); }
    if ((glanceIn -= dt) <= 0) { glanceTarget = Math.random() < 0.4 ? 0 : rand(-1, 1); glanceIn = rand(0.6, 2.4); }
    if ((twitchIn -= dt) <= 0) { twitch[Math.random() < 0.5 ? 0 : 1] = rand(0.3, 0.6); twitchIn = rand(3, 8); }
    if ((blinkIn -= dt) <= 0) { blinkT = 0; blinkIn = Math.random() < 0.2 ? 0.35 : rand(2.5, 6); } // now and then a double blink
    for (let s = 0; s < 2; s++) {
      face.brow[s] = damp(face.brow[s], mood.brow[s], mood.rate, dt);
      face.open[s] = damp(face.open[s], mood.open[s], mood.rate, dt);
      twitch[s] = damp(twitch[s], 0, 9, dt);
    }
    face.furrow = damp(face.furrow, mood.furrow, mood.rate, dt);
    face.shake = damp(face.shake, mood.shake ?? 0, mood.shake ? 12 : 3, dt);
    face.glance = damp(face.glance, glanceTarget, 22, dt); // a saccade: quick
    let blink = 1;
    if (blinkT >= 0) { blinkT += dt; const u = blinkT / 0.22; blink = u >= 1 ? 1 : 1 - Math.sin(Math.PI * u); if (u >= 1) blinkT = -1; }
    const tremble = face.shake * 0.25 * Math.sin(t * 47) * Math.sin(t * 13);

    if (browPos) {
      const { attr, base } = browPos, a = attr.array;
      for (let v = 0; v < attr.count; v++) {
        const x = base[v * 3], side = THREE.MathUtils.clamp(x / 0.06 * 0.5 + 0.5, 0, 1); // blend the two sides across the ridge
        const raise = THREE.MathUtils.lerp(face.brow[0] + twitch[0], face.brow[1] + twitch[1], side) + tremble;
        const outer = Math.min(1, Math.abs(x) / BROW.halfWidth);
        const up = raise * BROW.raise + face.furrow * (outer * BROW.furrowUp - (1 - outer) * BROW.furrowDown);
        a[v * 3] = x - Math.sign(x) * face.furrow * BROW.knit * (1 - outer);
        a[v * 3 + 1] = base[v * 3 + 1] + FACE_UP.y * up;
        a[v * 3 + 2] = base[v * 3 + 2] + FACE_UP.z * up;
      }
      attr.needsUpdate = true;
    }
    if (eyePos) {
      const { attr, base } = eyePos, a = attr.array, p = new THREE.Vector3();
      for (let v = 0; v < attr.count; v++) {
        const s = base[v * 3] < 0 ? 0 : 1, c = eyeCentre[s];
        p.fromArray(base, v * 3).sub(c);
        const along = p.dot(FACE_UP), open = Math.max(0.06, face.open[s] * blink);
        p.addScaledVector(FACE_UP, along * (open - 1)); // squash or stretch the lozenge about its centre, along the face's up
        if (face.open[s] > 1) p.x *= 1 + (face.open[s] - 1) * 0.5; // bulging with rage
        p.add(c);
        p.x += face.glance * 0.014;
        p.toArray(a, v * 3);
      }
      attr.needsUpdate = true;
    }
  }

  const camLocal = new THREE.Vector3(), dir = new THREE.Vector3(), m4 = new THREE.Matrix4();
  const restInverse = new THREE.Quaternion().setFromRotationMatrix(m4.lookAt(FACE_FWD, new THREE.Vector3(), THREE.Object3D.DEFAULT_UP)).invert();
  const goal = new THREE.Quaternion(), shakeQ = new THREE.Quaternion(), shakeAxis = new THREE.Vector3(0, 1, 0);
  let snapped = false;
  return {
    head,
    get mood() { return Object.keys(MOODS).find(k => MOODS[k] === mood); },
    update(camera, dt, motion = true) {
      const t = performance.now() / 1000;
      for (const b of bodyList) {
        b.y = motion ? b.amp * (0.5 + 0.5 * Math.sin(t * Math.PI * 2 / b.period + b.phase)) : 0;
        b.group.position.y = b.y;
      }
      if (stemTops) {
        const { attr, base, tops } = stemTops;
        for (let k = 0; k < tops.length; k += 2) attr.array[tops[k] * 3 + 1] = base[tops[k] * 3 + 1] + bodyList[tops[k + 1]].y;
        attr.needsUpdate = true;
      }
      if (motion) updateFace(dt, t);

      // Face the camera: the rotation that takes the authored gaze to the camera, built without roll.
      if (camera) {
        map.updateWorldMatrix(true, false);
        camLocal.setFromMatrixPosition(camera.matrixWorld);
        map.worldToLocal(camLocal);
        dir.copy(camLocal).sub(sunCentre).sub(bodies[0].group.position);
        if (dir.lengthSq() > 1e-6) {
          goal.setFromRotationMatrix(m4.lookAt(dir.normalize(), new THREE.Vector3(), THREE.Object3D.DEFAULT_UP)).multiply(restInverse);
          if (motion && face.shake > 0.01) goal.premultiply(shakeQ.setFromAxisAngle(shakeAxis, face.shake * 0.07 * Math.sin(t * 31)));
          if (!snapped) { head.quaternion.copy(goal); snapped = true; }
          else head.quaternion.slerp(goal, 1 - Math.exp(-HEAD_TURN_RATE * dt));
        }
      }
    },
  };
}
