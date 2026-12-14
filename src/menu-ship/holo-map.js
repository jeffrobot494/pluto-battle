// The C&C hologram table uses the authored room planets for the system and binds campaign destinations to them.
// The base, disc, rings, and animated sun also come from the room. Each campaign opens its own mission globe.
// On a planet the system shrinks away and that planet grows into a globe over the same table, with one glowing site
// glyph per mission at a stable latitude and longitude.
// The table only draws and picks; the 2D frontend owns the cards, and every pick is reported as an id.
import * as THREE from 'three';
import { hashString, planetGeometry, plutoGeometry } from './world-bodies.js';
import { TEAM_COLORS } from '../config.ts';

const LIME = new THREE.Color(0xb8ff1a), GOLD = new THREE.Color(0xffc23a), WHITE = new THREE.Color(0xf4fff0);
const DECORATIVE = /^ccmp_(p\d|halo\d|reticle|marker|stems)/;
const BODY_RADIUS = 0.21, GLOBE_RADIUS = 0.78;
const SUN_SCALE = 0.5;
// Captured worlds: a camera-facing halo in the player's colour (a perfect circle, unlike the authored tilted orbit rings)
// with a gold pennant planted on top (the gold of won sites and captured labels). The planet's own colours are washed
// out so open targets stand out.
const PLAYER = new THREE.Color(TEAM_COLORS[0]);
const CAPTURED_DESATURATE = 0.65, CAPTURED_DIM = 0.8;
// The pale ash world represents Pluto. The other slots are used in campaign order.
const PLANET_SLOTS = [6, 3, 1, 5, 7, 4, 2];
const MODE_SECONDS = 0.8;
const ease = (x) => x * x * (3 - 2 * x);
const wrap = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;

/** Unit direction on a globe for a latitude/longitude in radians (longitude 0 faces +Z). */
export function siteDirection(lat, lon, out = new THREE.Vector3()) {
  return out.set(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
}

function ringMesh(radius, tube, color, { arc = Math.PI * 2, sides = 24, opacity = 0.9 } = {}) {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 3, sides, arc),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}
/** Pull a colour toward its own grey (by `amount`) and dim it, in place. */
function washOut(color, amount = CAPTURED_DESATURATE, dim = CAPTURED_DIM) {
  const grey = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
  return color.lerp(new THREE.Color(grey, grey, grey), amount).multiplyScalar(dim);
}
function washOutGeometry(geometry) {
  const colors = geometry.getAttribute('color');
  if (!colors) return geometry;
  const c = new THREE.Color();
  for (let i = 0; i < colors.count; i++) {
    c.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i));
    const grey = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
    const k = 1 - CAPTURED_DESATURATE;
    colors.setXYZ(i, (grey + (c.r - grey) * k) * CAPTURED_DIM, (grey + (c.g - grey) * k) * CAPTURED_DIM, (grey + (c.b - grey) * k) * CAPTURED_DIM);
  }
  colors.needsUpdate = true;
  return geometry;
}
/** A washed-out copy of a planet material that keeps its hologram shader patch. */
function washOutMaterial(material) {
  const copy = material.clone();
  copy.onBeforeCompile = material.onBeforeCompile;
  if (material.customProgramCacheKey) copy.customProgramCacheKey = material.customProgramCacheKey;
  if (copy.color) washOut(copy.color);
  if (copy.emissive) washOut(copy.emissive);
  return copy;
}
/** The "captured" marker: halo and pennant, drawn flat and turned to face the camera each frame. */
function capturedBadge(radius) {
  const g = new THREE.Group();
  g.name = 'holo-map-captured-badge';
  const flat = (color, opacity, blending = THREE.NormalBlending) => new THREE.MeshBasicMaterial({
    color, toneMapped: false, transparent: true, opacity, blending, depthWrite: false, side: THREE.DoubleSide });
  const inner = radius * 1.3, outer = radius * 1.4;
  // A dark backing keeps the halo readable over the lime table.
  const backing = new THREE.Mesh(new THREE.RingGeometry(inner - 0.012, outer + 0.012, 48), flat(0x050a08, 0.55));
  backing.renderOrder = 1;
  const halo = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 48), flat(PLAYER, 0.95));
  halo.renderOrder = 2;
  g.add(backing, halo);
  const gold = flat(GOLD, 0.95);
  const h = Math.max(0.1, radius * 0.75);
  const pole = new THREE.Mesh(new THREE.PlaneGeometry(0.014, h), gold);
  pole.position.y = outer + h / 2;
  const w = h * 0.6;
  const flag = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([
    [0, 0], [w, 0], [w * 0.75, -h * 0.2], [w, -h * 0.4], [0, -h * 0.4],
  ].map(([x, y]) => new THREE.Vector2(x, y)))), gold);
  flag.position.set(0.007, outer + h, 0);
  pole.renderOrder = flag.renderOrder = 2;
  g.add(pole, flag);
  return g;
}
export function createHoloMap(root, { holoPatch }) {
  const map = root.getObjectByName('map');
  if (!map) return null;
  root.updateMatrixWorld(true); // map-life.js has just re-parented the sun under new groups
  const disc = map.getObjectByName('ccmp_disc_holo');
  const sunMesh = map.getObjectByName('ccmp_sun_sungold');
  const discBox = disc ? new THREE.Box3().setFromObject(disc) : new THREE.Box3(new THREE.Vector3(-1.6, 24.5, 22.8), new THREE.Vector3(1.6, 24.55, 26));
  const centre = discBox.getCenter(new THREE.Vector3());
  const discTop = discBox.max.y, discRadius = Math.max(discBox.max.x - discBox.min.x, discBox.max.z - discBox.min.z) / 2;
  const sunBox = sunMesh ? new THREE.Box3().setFromObject(sunMesh) : null;
  const sunHeight = sunBox ? sunBox.getCenter(new THREE.Vector3()).y - discTop : 1.1;
  const sunBob = map.getObjectByName('map-sun-bob');
  const sunHead = map.getObjectByName('map-sun-head');
  sunHead?.scale.setScalar(SUN_SCALE);

  const group = new THREE.Group();
  group.name = 'holo-map';
  group.position.set(centre.x, discTop, centre.z);
  root.add(group);
  const system = new THREE.Group(); system.name = 'holo-map-system'; group.add(system);

  // Reuse the original spheres, continents, bands, rings and halos from the room GLB.
  // Keep the authored orientation so the red planet sits on the commander’s side of the table.
  const authoredPlanets = PLANET_SLOTS.map(number => {
    const bob = map.getObjectByName(`map-planet${number}-bob`);
    const body = bob?.children.find(mesh => mesh.name.startsWith(`ccmp_p${number}_`));
    if (!body) return null;
    const bounds = new THREE.Box3().setFromObject(body);
    const origin = bounds.getCenter(new THREE.Vector3());
    const radius = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5).x;
    const toOrigin = new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z);
    const parts = bob.children
      .filter(mesh => mesh.name.startsWith(`ccmp_p${number}`) || mesh.name.startsWith(`ccmp_halo${number}_`))
      .map(mesh => ({ geometry: mesh.geometry, material: mesh.material, matrix: toOrigin.clone().multiply(mesh.matrixWorld) }));
    return { origin, radius, parts };
  });
  map.traverse(o => { if (o.isMesh && DECORATIVE.test(o.name)) o.visible = false; });

  const globeHolder = new THREE.Group(); globeHolder.name = 'holo-map-globe-holder'; globeHolder.position.y = sunHeight + 0.05; group.add(globeHolder);
  const globe = new THREE.Group(); globe.name = 'holo-map-globe'; globeHolder.add(globe);
  globeHolder.visible = false;

  // Front silhouette of the mothership: wide faceted hull, raised bridge and landing arms.
  const shipMarker = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([
    [-0.18, 0.015], [-0.128, 0.066], [-0.063, 0.080], [-0.035, 0.118], [0.030, 0.118],
    [0.063, 0.080], [0.128, 0.066], [0.18, 0.015], [0.138, -0.026],
    [0.105, -0.030], [0.091, -0.089], [0.066, -0.058], [0.052, -0.037],
    [0.028, -0.043], [0.008, -0.111], [-0.011, -0.111], [-0.030, -0.043],
    [-0.054, -0.037], [-0.067, -0.058], [-0.091, -0.089], [-0.105, -0.030], [-0.138, -0.026],
  ].map(([x, y]) => new THREE.Vector2(x, y)))), new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.85, 0.21, 1.65), toneMapped: false, depthWrite: false,
  }));
  shipMarker.name = 'holo-map-ship';
  shipMarker.visible = false;
  group.add(shipMarker);

  const globeMarker = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.16, 3), new THREE.MeshBasicMaterial({
    color: LIME, toneMapped: false, transparent: true, opacity: 0.95,
  }));
  globeMarker.rotation.x = Math.PI;
  globeMarker.visible = false;
  group.add(globeMarker);

  const markerParentRotation = new THREE.Quaternion();
  const bodyMaterials = new Map();
  function holoMaterial(key, build) {
    if (!bodyMaterials.has(key)) bodyMaterials.set(key, build());
    return bodyMaterials.get(key);
  }
  const baseMaterial = () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, flatShading: true }), 0.85);

  const washedMaterials = new Map();
  const washed = (material) => {
    if (!washedMaterials.has(material)) washedMaterials.set(material, washOutMaterial(material));
    return washedMaterials.get(material);
  };

  let bodies = [], bodyKey = '', sites = [], siteKey = '', view = null;
  let modeBlend = 0, modeGoal = 0;
  const pose = { yaw: 0, pitch: 0.25, yawGoal: 0, pitchGoal: 0.25, spinYaw: 0, spinPitch: 0 };
  let focusSite = null;

  function disposeGroup(g) {
    for (const child of [...g.children]) { g.remove(child); child.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); }
  }
  function buildBodies(list) {
    disposeGroup(system);
    const destinations = [];
    const count = Math.max(list.length, authoredPlanets.length);
    for (let i = 0; i < count; i++) {
      const body = list[i], authored = authoredPlanets[i];
      if (!body && !authored) continue;
      const radius = authored?.radius ?? BODY_RADIUS;
      const holder = new THREE.Group();
      if (authored) {
        const offset = authored.origin.clone().sub(group.position);
        holder.position.copy(offset);
      } else {
        const extra = i - authoredPlanets.length;
        holder.position.set(i % 2 ? 0.46 : -0.46, 2.4 + Math.max(0, extra) * 0.47, -0.2);
      }

      const mesh = new THREE.Group();
      holder.add(mesh);
      const captured = body?.status === 'captured';
      if (authored) {
        for (const part of authored.parts) {
          const geometry = part.geometry.clone().applyMatrix4(part.matrix);
          mesh.add(captured ? new THREE.Mesh(washOutGeometry(geometry), washed(part.material)) : new THREE.Mesh(geometry, part.material));
        }
      } else {
        const geometry = body.appearance ? planetGeometry(radius, body.appearance, hashString(body.id), 2) : plutoGeometry(radius, 2);
        mesh.add(new THREE.Mesh(captured ? washOutGeometry(geometry) : geometry, holoMaterial('extra', baseMaterial)));
      }
      let badge = null;
      if (captured) {
        badge = capturedBadge(radius);
        mesh.add(badge);
      }

      const selection = body ? ringMesh(radius * 2.0, 0.01, WHITE, { opacity: 0 }) : null;
      if (selection) holder.add(selection);
      const height = holder.position.y;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, height, 4), new THREE.MeshBasicMaterial({ color: LIME, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      stem.position.y = -height / 2;
      holder.add(stem);
      system.add(holder);
      destinations.push({ id: body?.id, holder, mesh, selection, badge, radius, x: holder.position.x, phase: i * 2.17 });
    }
    bodies = destinations;
  }

  function siteGlyph(status) {
    const won = status === 'won', color = won ? GOLD : LIME;
    const g = new THREE.Group();
    const glow = new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: won ? 0.8 : 1 });
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.03, 0.08, 6), new THREE.MeshStandardMaterial({ color: 0x2a1a30, emissive: color, emissiveIntensity: won ? 0.25 : 0.5, flatShading: true }));
    tower.position.y = 0.04; g.add(tower);
    // Ready: a lit beacon on the tower; completed: a flag instead.
    const tip = won ? new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.004), glow) : new THREE.Mesh(new THREE.OctahedronGeometry(0.03), glow);
    tip.position.set(won ? 0.025 : 0, won ? 0.1 : 0.11, 0); g.add(tip);
    const base = ringMesh(0.06, 0.006, color, { opacity: won ? 0.6 : 0.9, sides: won ? 4 : 16 });
    g.add(base);
    const selection = ringMesh(0.1, 0.008, WHITE, { opacity: 0 });
    g.add(selection);
    return { g, tip, selection };
  }
  function buildGlobe(globeView) {
    disposeGroup(globe);
    const mesh = new THREE.Mesh(globeView.appearance ? planetGeometry(GLOBE_RADIUS, globeView.appearance, hashString(globeView.id), 3) : plutoGeometry(GLOBE_RADIUS, 4),
      holoMaterial('globe', () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, flatShading: true, emissive: new THREE.Color(0x0c1206) }), 0.7)));
    mesh.name = 'holo-map-globe-body';
    globe.add(mesh);
    const halo = ringMesh(GLOBE_RADIUS * 1.12, 0.01, LIME, { opacity: 0.4, sides: 48 });
    globeHolder.add(halo); halo.name = 'holo-map-globe-halo';
    sites = globeView.sites.map(site => {
      const glyph = siteGlyph(site.status);
      const dir = siteDirection(site.lat, site.lon);
      glyph.g.position.copy(dir).multiplyScalar(GLOBE_RADIUS * 0.98);
      glyph.g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      globe.add(glyph.g);
      return { id: site.id, site, dir, ...glyph, phase: hashString(site.id) % 100 / 16 };
    });
    globe.userData.halo = halo;
  }

  /** Turn the globe so `dir` (globe-local) faces the camera. */
  function poseFacing(dir, camera) {
    const toCamera = camera.position.clone();
    globeHolder.worldToLocal(toCamera);
    toCamera.normalize();
    // yaw about Y first (longitude), then pitch about X (latitude), matching rotation order 'XYZ' (Rx * Ry).
    const lonCam = Math.atan2(toCamera.x, toCamera.z), lonDir = Math.atan2(dir.x, dir.z);
    const yaw = lonCam - lonDir;
    const latCam = Math.asin(THREE.MathUtils.clamp(toCamera.y, -1, 1)), latDir = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    // Pitching about X by +p moves a point at the camera's longitude (z < 0 here) up when... test both and keep the better.
    let best = 0, bestDot = -2;
    for (const sign of [1, -1]) {
      const p = THREE.MathUtils.clamp(sign * (latCam - latDir), -1.1, 1.1);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p, yaw, 0, 'XYZ'));
      const d = dir.clone().applyQuaternion(q).dot(toCamera);
      if (d > bestDot) { bestDot = d; best = p; }
    }
    return { yaw, pitch: best };
  }

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), camLocal = new THREE.Vector3();
  function project(worldPoint, camera, rect) {
    tmp.copy(worldPoint).project(camera);
    return { x: (tmp.x + 1) / 2 * rect.width, y: (1 - tmp.y) / 2 * rect.height, z: tmp.z };
  }
  function siteFacing(site, camera) {
    site.g.getWorldPosition(tmp2);
    globeHolder.getWorldPosition(tmp);
    const normal = tmp2.clone().sub(tmp).normalize();
    const toCam = camera.position.clone().sub(tmp2).normalize();
    return normal.dot(toCam);
  }

  return {
    group,
    /** The map's view data; rebuilt only when its content changes. */
    setView(next, camera) {
      const prevView = view;
      view = next;
      const key = JSON.stringify(next.bodies.map(b => [b.id, b.appearance, b.status === 'captured']));
      if (key !== bodyKey) { bodyKey = key; buildBodies(next.bodies); }
      const nextGlobe = next.mode === 'globe' && next.globe ? next.globe : null;
      const gKey = nextGlobe ? JSON.stringify([nextGlobe.id, nextGlobe.appearance, nextGlobe.sites.map(s => [s.id, s.status, s.lat, s.lon])]) : '';
      if (gKey && gKey !== siteKey) {
        const samePlanet = prevView?.globe?.id === nextGlobe.id && siteKey !== '';
        siteKey = gKey; buildGlobe(nextGlobe);
        if (!samePlanet) {
          const remembered = nextGlobe.pose;
          if (remembered) Object.assign(pose, { yaw: remembered.yaw, pitch: remembered.pitch, yawGoal: remembered.yaw, pitchGoal: remembered.pitch });
          else {
            // First ready site (authored order) on the visible side; else the first site.
            const first = sites.find(s => s.site.status === 'ready') ?? sites[0];
            if (first && camera) { const p = poseFacing(first.dir, camera); Object.assign(pose, { yaw: p.yaw, pitch: p.pitch, yawGoal: p.yaw, pitchGoal: p.pitch }); }
          }
        }
      }
      modeGoal = nextGlobe ? 1 : 0;
      for (const body of bodies) body.selected = next.mode === 'system' && body.id === next.selectedId;
      for (const site of sites) site.selected = next.mode === 'globe' && site.id === next.selectedId;
    },
    /** Bring a site to the front of the globe (focus cycling, keyboard focus, or a preview opening). */
    focus(id, camera) {
      const site = sites.find(s => s.id === id);
      if (!site || !camera) return;
      focusSite = site;
      const p = poseFacing(site.dir, camera);
      pose.yawGoal = pose.yaw + wrap(p.yaw - pose.yaw); pose.pitchGoal = p.pitch;
      pose.spinYaw = pose.spinPitch = 0;
    },
    /** A drag on the globe, in fractions of the screen; `release` hands over a coast. */
    dragGlobe(dx, dy, velocity) {
      focusSite = null;
      pose.yaw += dx * Math.PI; pose.pitch = THREE.MathUtils.clamp(pose.pitch + dy * Math.PI * 0.8, -1.15, 1.15);
      pose.yawGoal = pose.yaw; pose.pitchGoal = pose.pitch;
      if (velocity) { pose.spinYaw = velocity.x * Math.PI; pose.spinPitch = velocity.y * Math.PI * 0.8; }
    },
    get globeActive() { return modeGoal === 1 && modeBlend > 0.5; },
    get pose() { return { yaw: wrap(pose.yaw), pitch: pose.pitch }; },
    get modeBlend() { return modeBlend; },
    get shipLocation() { return shipMarker.visible ? view.location : null; },
    update(camera, dt, motion, t) {
      modeBlend = motion ? THREE.MathUtils.clamp(modeBlend + (modeGoal ? 1 : -1) * dt / MODE_SECONDS, 0, 1) : modeGoal;
      const m = ease(modeBlend);
      system.visible = m < 0.999;
      system.scale.setScalar(Math.max(0.001, 1 - m));
      globeHolder.visible = m > 0.001;
      globeHolder.scale.setScalar(Math.max(0.001, 0.25 + 0.75 * m));
      if (sunBob) { sunBob.scale.setScalar(Math.max(0.001, 1 - m)); sunBob.visible = m < 0.999; }
      // Globe orientation: coast after a drag, ease to a focus goal.
      if (pose.spinYaw || pose.spinPitch) {
        pose.yaw += pose.spinYaw * dt; pose.pitch = THREE.MathUtils.clamp(pose.pitch + pose.spinPitch * dt, -1.15, 1.15);
        pose.yawGoal = pose.yaw; pose.pitchGoal = pose.pitch;
        const decay = Math.exp(-dt * 4);
        pose.spinYaw *= decay; pose.spinPitch *= decay;
        if (Math.abs(pose.spinYaw) + Math.abs(pose.spinPitch) < 0.01) pose.spinYaw = pose.spinPitch = 0;
      } else {
        const k = motion ? 1 - Math.exp(-dt * 6) : 1;
        pose.yaw += (pose.yawGoal - pose.yaw) * k; pose.pitch += (pose.pitchGoal - pose.pitch) * k;
      }
      globe.rotation.set(pose.pitch, pose.yaw, 0, 'XYZ');
      // Keep the authored arrangement, tightening only on especially narrow portrait screens.
      const horizontalSpread = Math.min(1, camera.aspect / 0.54);
      if (bodies.some(b => b.badge)) group.getWorldQuaternion(markerParentRotation).invert();
      for (const b of bodies) {
        b.holder.position.x = b.x * horizontalSpread;
        if (b.badge) b.badge.quaternion.copy(markerParentRotation).multiply(camera.quaternion);
        b.mesh.position.y = motion ? 0.03 * (1 + Math.sin(t * 1.3 + b.phase)) : 0;
        if (!b.selection) continue;
        b.selection.position.y = b.mesh.position.y;
        b.selection.material.opacity = b.selected ? 0.9 : 0;
        b.selection.scale.setScalar(b.selected && motion ? 1 + 0.05 * Math.sin(t * 5) : 1);
        b.holder.scale.setScalar(b.selected ? 1.08 : 1);
      }
      for (const s of sites) {
        s.tip.scale.setScalar(s.site.status === 'ready' && motion ? 1 + 0.25 * Math.sin(t * 4 + s.phase) : 1);
        s.selection.material.opacity = s.selected ? 0.95 : 0;
        s.g.scale.setScalar(s.selected ? 1.35 : 1);
      }
      const at = bodies.find(b => b.id && b.id === view?.location);
      globeMarker.visible = m > 0.5;
      globeMarker.position.set(0, globeHolder.position.y + (GLOBE_RADIUS + 0.22) * globeHolder.scale.y, 0);
      globeMarker.rotation.y += motion ? dt * 1.5 : 0;
      shipMarker.visible = !!at && m <= 0.5;
      if (shipMarker.visible) {
        at.mesh.getWorldPosition(tmp);
        group.worldToLocal(tmp);
        const scale = system.scale.x;
        const towardCentre = at.holder.position.x > 0 ? -1 : 1;
        const bob = motion ? 0.045 * Math.sin(t * 2.3) : 0;
        shipMarker.position.set(tmp.x + towardCentre * (at.radius + 0.28) * scale, tmp.y + (0.13 + bob) * scale, tmp.z);
        shipMarker.scale.setScalar(0.72 * scale);
        shipMarker.quaternion.copy(camera.quaternion);
        group.getWorldQuaternion(markerParentRotation);
        shipMarker.quaternion.premultiply(markerParentRotation.invert());
      }
    },
    /**
     * Pickable things on screen right now (CSS px within `rect`): bodies on the system map, front-facing sites on a globe.
     * `radius` is the touch radius (enlarged beyond the drawn size).
     */
    targets(camera, rect) {
      const out = [];
      if (modeBlend < 0.5) {
        for (const b of bodies) {
          if (!b.id) continue;
          b.mesh.getWorldPosition(tmp2);
          const p = project(tmp2, camera, rect);
          // The body's apparent radius in px, from a point on its silhouette.
          const edge = tmp2.clone().add(camLocal.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(b.radius * b.holder.scale.x * system.scale.x));
          const pe = project(edge, camera, rect);
          const anchor = project(tmp2.clone().add(new THREE.Vector3(0, (b.radius * 1.9 + 0.05) * system.scale.x, 0)), camera, rect);
          out.push({ kind: 'body', id: b.id, x: p.x, y: p.y, labelX: anchor.x, labelY: anchor.y, depth: p.z,
            radius: Math.max(30, Math.hypot(pe.x - p.x, pe.y - p.y) + 16), visible: p.z < 1 });
        }
      } else {
        for (const s of sites) {
          s.tip.getWorldPosition(tmp2);
          const p = project(tmp2, camera, rect), facing = siteFacing(s, camera);
          out.push({ kind: 'site', id: s.id, x: p.x, y: p.y, labelX: p.x, labelY: p.y - 14, depth: p.z, radius: 30, visible: facing > 0.12 && p.z < 1 });
        }
      }
      return out;
    },
    /** The globe's centre and radius on screen, so a drag that starts on it turns it. */
    globeScreen(camera, rect) {
      globeHolder.getWorldPosition(tmp2);
      const c = project(tmp2, camera, rect);
      const edge = project(tmp2.clone().add(camLocal.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(GLOBE_RADIUS * globeHolder.scale.x)), camera, rect);
      return { x: c.x, y: c.y, radius: Math.hypot(edge.x - c.x, edge.y - c.y) };
    },
    get frame() { return { discTop, discRadius, sunHeight, centre: centre.toArray() }; },
    get bodies() { return bodies.flatMap(b => b.id ? [b.id] : []); },
    get sites() { return sites.map(s => s.id); },
    get focusedSite() { return focusSite?.id ?? null; },
  };
}
