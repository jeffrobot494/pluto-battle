// The C&C hologram table as the game's map. It replaces the baked decorative planets (ccmp_p1..p7, their halos, the
// earth's reticle and marker, and the stems that held them) with the real catalog: Pluto as the home marker, every
// published campaign as a body around the table's sun, a ship marker over the occupied world, and status rings that
// differ in shape as well as colour. The base, the disc, its rings and text and the animated sun stay.
// On a planet the system shrinks away and that planet grows into a globe over the same table, with one glowing site
// glyph per mission at a stable latitude and longitude.
// The table only draws and picks; the 2D frontend owns the cards, and every pick is reported as an id.
import * as THREE from 'three';
import { hashString, planetGeometry, plutoGeometry } from './world-bodies.js';

const LIME = new THREE.Color(0xb8ff1a), GOLD = new THREE.Color(0xffc23a), WHITE = new THREE.Color(0xf4fff0), GREY = new THREE.Color(0x7d8a80);
const DECORATIVE = /^ccmp_(p\d|halo\d|reticle|marker|stems)/;
const BODY_RADIUS = 0.15, HOME_RADIUS = 0.11, GLOBE_RADIUS = 0.78;
const SYSTEM_RING = 0.98, HOME_RING = 0.7;
const HEIGHTS = [0.75, 0.3, 1.1, 0.5, 1.3, 0.2]; // above the disc, by slot, so neighbours don't stack on screen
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
function dashedRing(radius, color) {
  const group = new THREE.Group();
  for (let i = 0; i < 10; i++) {
    const dash = ringMesh(radius, 0.008, color, { arc: Math.PI * 2 / 10 * 0.5, opacity: 0.7 });
    dash.rotation.z = i * Math.PI * 2 / 10;
    group.add(dash);
  }
  return group;
}

export function createHoloMap(root, { holoPatch }) {
  const map = root.getObjectByName('map');
  if (!map) return null;
  // Hide the decorative destinations; keep disc, rings, ring text, base and sun.
  map.traverse(o => { if (o.isMesh && DECORATIVE.test(o.name)) o.visible = false; });
  root.updateMatrixWorld(true); // map-life.js has just re-parented the sun under new groups
  const disc = map.getObjectByName('ccmp_disc_holo');
  const sunMesh = map.getObjectByName('ccmp_sun_sungold');
  const discBox = disc ? new THREE.Box3().setFromObject(disc) : new THREE.Box3(new THREE.Vector3(-1.6, 24.5, 22.8), new THREE.Vector3(1.6, 24.55, 26));
  const centre = discBox.getCenter(new THREE.Vector3());
  const discTop = discBox.max.y, discRadius = Math.max(discBox.max.x - discBox.min.x, discBox.max.z - discBox.min.z) / 2;
  const sunBox = sunMesh ? new THREE.Box3().setFromObject(sunMesh) : null;
  const sunHeight = sunBox ? sunBox.getCenter(new THREE.Vector3()).y - discTop : 1.1;
  const sunBob = map.getObjectByName('map-sun-bob');

  const group = new THREE.Group();
  group.name = 'holo-map';
  group.position.set(centre.x, discTop, centre.z);
  root.add(group);
  const system = new THREE.Group(); system.name = 'holo-map-system'; group.add(system);
  const globeHolder = new THREE.Group(); globeHolder.name = 'holo-map-globe-holder'; globeHolder.position.y = sunHeight + 0.05; group.add(globeHolder);
  const globe = new THREE.Group(); globe.name = 'holo-map-globe'; globeHolder.add(globe);
  globeHolder.visible = false;

  // Ship marker: a lime chevron over the occupied body, with a thin beam down to it.
  const shipMarker = new THREE.Group(); shipMarker.name = 'holo-map-ship';
  const chevronMaterial = new THREE.MeshBasicMaterial({ color: LIME, toneMapped: false, transparent: true, opacity: 0.95 });
  const chevron = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.16, 3), chevronMaterial);
  chevron.rotation.x = Math.PI; // pointing down at the world
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 4), new THREE.MeshBasicMaterial({ color: LIME, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  shipMarker.add(chevron, beam);
  group.add(shipMarker);

  const bodyMaterials = new Map();
  function holoMaterial(key, build) {
    if (!bodyMaterials.has(key)) bodyMaterials.set(key, build());
    return bodyMaterials.get(key);
  }
  const baseMaterial = (dim) => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, flatShading: true,
    emissive: new THREE.Color(0x101808), transparent: dim, opacity: dim ? 0.55 : 1, color: dim ? new THREE.Color(0x8c948c) : new THREE.Color(0xffffff) }), 1);

  let bodies = [], bodyKey = '', sites = [], siteKey = '', view = null;
  let modeBlend = 0, modeGoal = 0;
  const pose = { yaw: 0, pitch: 0.25, yawGoal: 0, pitchGoal: 0.25, spinYaw: 0, spinPitch: 0 };
  let focusSite = null;

  function disposeGroup(g) {
    for (const child of [...g.children]) { g.remove(child); child.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); }
  }
  /** Placement by id: home at the front of the table, campaigns spread over the rest, away from the sun's back. */
  function layoutBodies(list) {
    const home = list.filter(b => b.kind === 'home'), others = list.filter(b => b.kind !== 'home')
      .sort((a, b) => hashString(a.id) - hashString(b.id) || (a.id < b.id ? -1 : 1));
    const placed = home.map(body => ({ body, angle: Math.PI, ring: HOME_RING, height: 0.18 }));
    // Two arcs either side of the home slot: [0.95, pi - 0.55] and [pi + 0.55, 2pi - 0.95] (0 is the table's far side).
    const arcA = Math.PI - 0.55 - 0.95, total = arcA * 2;
    others.forEach((body, i) => {
      const s = others.length === 1 ? total * 0.25 : total * (i + 0.5) / others.length;
      const angle = s < arcA ? 0.95 + s : Math.PI + 0.55 + (s - arcA);
      placed.push({ body, angle, ring: SYSTEM_RING, height: HEIGHTS[i % HEIGHTS.length] + 0.15 });
    });
    return placed;
  }
  function buildBodies(list) {
    disposeGroup(system);
    bodies = layoutBodies(list).map(({ body, angle, ring, height }) => {
      const home = body.kind === 'home', locked = body.status === 'locked' || body.status === 'unavailable';
      const radius = home ? HOME_RADIUS : BODY_RADIUS;
      const holder = new THREE.Group();
      holder.position.set(Math.sin(angle) * ring, height, Math.cos(angle) * ring);
      const geometry = home ? plutoGeometry(radius, 2) : planetGeometry(radius, body.appearance, hashString(body.id), 2);
      const mesh = new THREE.Mesh(geometry, holoMaterial(locked ? 'dim' : 'lit', () => baseMaterial(locked)));
      mesh.rotation.y = home ? Math.PI : 0; // Pluto's heart toward the commander
      holder.add(mesh);
      // Status: shape and colour.
      const marks = new THREE.Group();
      if (home) marks.add(ringMesh(radius * 1.9, 0.01, WHITE, { sides: 6 }));
      else if (body.status === 'captured') {
        marks.add(ringMesh(radius * 1.75, 0.014, GOLD));
        const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.035), new THREE.MeshBasicMaterial({ color: GOLD, toneMapped: false }));
        crown.position.y = radius + 0.07; marks.add(crown);
      } else if (body.status === 'in-progress') { marks.add(ringMesh(radius * 1.75, 0.012, LIME, { arc: Math.PI })); marks.add(ringMesh(radius * 1.75, 0.005, LIME, { opacity: 0.35 })); }
      else if (body.status === 'available') marks.add(ringMesh(radius * 1.75, 0.012, LIME));
      else marks.add(dashedRing(radius * 1.75, GREY));
      holder.add(marks);
      const selection = ringMesh(radius * 2.25, 0.01, WHITE, { opacity: 0 });
      holder.add(selection);
      // A thin stem down to the disc, like the baked planets had.
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, height, 4), new THREE.MeshBasicMaterial({ color: LIME, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      stem.position.y = -height / 2;
      holder.add(stem);
      system.add(holder);
      return { id: body.id, body, holder, mesh, marks, selection, radius, phase: hashString(body.id) % 100 / 16 };
    });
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
      const key = JSON.stringify(next.bodies.map(b => [b.id, b.kind, b.status, b.appearance]));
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
      // Bodies: a gentle bob, a pulse on live status rings, a white ring on the selection.
      for (const b of bodies) {
        b.mesh.position.y = motion ? 0.025 * Math.sin(t * 1.3 + b.phase) : 0;
        b.marks.position.y = b.mesh.position.y;
        b.mesh.rotation.y += motion ? dt * 0.15 : 0;
        const pulse = motion ? 1 + 0.06 * Math.sin(t * 3 + b.phase) : 1;
        b.marks.scale.setScalar(b.body.status === 'available' ? pulse : 1);
        b.selection.material.opacity = b.selected ? 0.9 : 0;
        b.selection.scale.setScalar(b.selected && motion ? 1 + 0.05 * Math.sin(t * 5) : 1);
        b.holder.scale.setScalar(b.selected ? 1.18 : 1);
      }
      for (const s of sites) {
        s.tip.scale.setScalar(s.site.status === 'ready' && motion ? 1 + 0.25 * Math.sin(t * 4 + s.phase) : 1);
        s.selection.material.opacity = s.selected ? 0.95 : 0;
        s.g.scale.setScalar(s.selected ? 1.35 : 1);
      }
      // Ship marker: over the occupied body on the system map, over the globe's north pole on a planet.
      const at = bodies.find(b => b.id === view?.location);
      if (m > 0.5) {
        shipMarker.visible = true;
        shipMarker.position.set(0, globeHolder.position.y + (GLOBE_RADIUS + 0.22) * globeHolder.scale.y, 0);
        beam.visible = false;
      } else if (at) {
        shipMarker.visible = true;
        at.holder.getWorldPosition(tmp); group.worldToLocal(tmp);
        shipMarker.position.set(tmp.x, tmp.y + (at.radius + 0.2 + (motion ? 0.02 * Math.sin(t * 2) : 0)) * system.scale.x, tmp.z);
        beam.visible = true; beam.scale.y = 0.12; beam.position.y = -0.11;
      } else shipMarker.visible = false;
      chevron.rotation.y += motion ? dt * 1.5 : 0;
    },
    /**
     * Pickable things on screen right now (CSS px within `rect`): bodies on the system map, front-facing sites on a globe.
     * `radius` is the touch radius (enlarged beyond the drawn size).
     */
    targets(camera, rect) {
      const out = [];
      if (modeBlend < 0.5) {
        for (const b of bodies) {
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
    get bodies() { return bodies.map(b => b.id); },
    get sites() { return sites.map(s => s.id); },
    get focusedSite() { return focusSite?.id ?? null; },
  };
}
