// The ticker ring of the Command & Control room: a flat hologram ring on the projector's terrace above the orange plates, that
// calls out the name of the screen being shown ("Cartologia Solara" for the solar-system map, "Armory", ...).
// Styled like the map's text rings: thin lime and teal lines, a light 30% translucent band, gold-lime glowing letters
// separated by little star glyphs. The text is drawn live on a canvas so any name can be shown. It repeats 2 or 3
// times, as many as fit the ring (at least MIN_REPEATS[name] when listed), and scrolls slowly round the ring. Changing
// the name dips the text out with a flicker and brings the new one in with a bright flash. Letters stand with their tops
// toward the projector, running so the near arc reads left to right from the default camera side.
import * as THREE from 'three';

const LIME = 0xb8ff1a, TEAL = 0x1acfa6;
export const TICKER_RING = { inner: 1.70, outer: 2.04, height: 1.02 }; // metres from the projector centre, and above its foot: the terrace above the one with the orange plates
const OPACITY = 0.5; // the whole ring (band, lines and letters) at half strength: it is a secondary element
const MAX_REPEATS = 3;
const MIN_REPEATS = { 'cartologia solara': 3 }; // names that must show at least this many times
const SPEED = 0.22; // metres per second round the ring
const hash = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

// A flat annulus in the XZ plane. u runs round the ring (repeats times), v is 1 at the inner edge and 0 at the outer.
function annulus(cx, cz, r0, r1, repeats = 1, segments = 192) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segments; i++) {
    const phi = i / segments * Math.PI * 2, s = Math.sin(phi), c = Math.cos(phi);
    pos.push(cx + r0 * s, 0, cz + r0 * c, cx + r1 * s, 0, cz + r1 * c);
    uv.push(i / segments * repeats, 1, i / segments * repeats, 0);
    if (i < segments) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const FONT = (px) => `700 ${px}px "Cinzel", "Trajan Pro", "Palatino Linotype", Palatino, Georgia, serif`;
const TRACK = 0.3; // letter spacing, in ems

// Width of the upper-cased text in ems (with tracking), measured with the real font.
function emWidth(ctx, text) {
  ctx.font = FONT(100);
  let w = 0;
  for (const ch of text) w += ctx.measureText(ch).width / 100 + TRACK;
  return w - TRACK;
}

// How many repeats fit, and at what letter size (metres), for a ring of this circumference and band width.
export function fitTicker(text, circumference, band, probe) {
  const min = MIN_REPEATS[text.toLowerCase()] ?? 2;
  const em = emWidth(probe, text);
  let size = band * 0.42, repeats = 0;
  for (let i = 0; i < 30; i++) {
    repeats = Math.min(MAX_REPEATS, Math.floor(circumference / (em * size + size * 3)));
    if (repeats >= min) break;
    size *= 0.92; // too big to repeat enough times: shrink the letters
  }
  return { repeats: Math.max(min, repeats), size, em };
}

function star(ctx, x, y, r, fill) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? r * 0.28 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
}

function drawRepeat(text, fit, circumference, band) {
  const L = circumference / fit.repeats;
  const ppu = Math.min(512, Math.floor(4096 / L));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(L * ppu); canvas.height = Math.ceil(band * ppu);
  const ctx = canvas.getContext('2d');
  const px = fit.size * ppu, tw = fit.em * px, x0 = (canvas.width - tw) / 2, cy = canvas.height / 2;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = FONT(px);
  const glow = (draw) => { // soft lime halo under a bright core
    ctx.save(); ctx.shadowColor = '#b8ff1a'; ctx.shadowBlur = px * 0.35; draw('#c8ff5a'); ctx.restore();
    draw('#f2ffc0');
  };
  glow((color) => {
    ctx.fillStyle = color;
    let x = x0;
    for (const ch of text) { ctx.fillText(ch, x, cy); x += ctx.measureText(ch).width + TRACK * px; }
  });
  // separators: a four-point star with a dot either side, centred in the gap, drawn at both seams so the repeat tiles
  for (const sx of [0, canvas.width]) {
    glow((color) => {
      star(ctx, sx, cy, px * 0.5, color);
      for (const d of [-1, 1]) { ctx.beginPath(); ctx.arc(sx + d * px * 1.0, cy, px * 0.07, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); }
    });
  }
  return { canvas, L };
}

export function createTicker(centre, y) {
  const [cx, cz] = centre;
  const { inner: r0, outer: r1 } = TICKER_RING;
  const group = new THREE.Group();
  group.name = 'ticker-ring';
  group.position.y = y;
  const flat = { transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const mats = [];
  const add = (geom, mat, order, base) => { const m = new THREE.Mesh(geom, mat); m.renderOrder = order; m.frustumCulled = false; group.add(m); mats.push({ mat, base }); return m; };
  const additive = { ...flat, blending: THREE.AdditiveBlending };
  add(annulus(cx, cz, r0, r1), new THREE.MeshBasicMaterial({ ...flat, color: 0xb8ff1a }), 2, 0.3);           // light, 30% band: secondary
  add(annulus(cx, cz, r0, r0 + 0.022), new THREE.MeshBasicMaterial({ ...additive, color: LIME }), 3, 1);    // lime edge lines
  add(annulus(cx, cz, r1 - 0.022, r1), new THREE.MeshBasicMaterial({ ...additive, color: LIME }), 3, 1);
  add(annulus(cx, cz, r1 + 0.03, r1 + 0.042), new THREE.MeshBasicMaterial({ ...additive, color: TEAL }), 3, 0.8); // teal hairlines
  add(annulus(cx, cz, r0 - 0.042, r0 - 0.03), new THREE.MeshBasicMaterial({ ...additive, color: TEAL }), 3, 0.8);
  const circumference = 2 * Math.PI * (r0 + r1) / 2, band = r1 - r0;
  const probe = document.createElement('canvas').getContext('2d');
  const textMat = new THREE.MeshBasicMaterial({ ...additive, color: 0xffffff, opacity: 0 });
  let textMesh = null, texture = null, L = 1;
  const state = { name: '', repeats: 0, phase: 'idle', t: 0, pending: null, last: performance.now() / 1000 };

  function build(name) {
    const text = name.toUpperCase();
    const fit = fitTicker(text, circumference, band, probe);
    const drawn = drawRepeat(text, fit, circumference, band);
    texture?.dispose();
    texture = new THREE.CanvasTexture(drawn.canvas);
    texture.wrapS = THREE.RepeatWrapping; texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
    L = drawn.L;
    textMat.map = texture; textMat.needsUpdate = true;
    if (textMesh) { textMesh.geometry.dispose(); group.remove(textMesh); }
    textMesh = new THREE.Mesh(annulus(cx, cz, r0, r1, fit.repeats), textMat);
    textMesh.renderOrder = 4; textMesh.frustumCulled = false; group.add(textMesh);
    state.name = name; state.repeats = fit.repeats;
  }

  return {
    group,
    get name() { return state.name; },
    get repeats() { return state.repeats; },
    // immediate: draw it at once (first show); otherwise the old text flickers out and the new one flashes in
    setText(name, immediate = false) {
      if (name === state.name && !state.pending) return;
      if (immediate || !state.name) { build(name); state.phase = 'idle'; return; }
      state.pending = name; if (state.phase !== 'out') { state.phase = 'out'; state.t = 0; }
    },
    update(lightP) {
      const now = performance.now() / 1000, dt = Math.min(0.1, now - state.last); state.last = now;
      const motion = reduceMotion?.matches ? 0 : 1;
      state.t += dt;
      let alpha = 1, boost = 1;
      if (state.phase === 'out') {
        alpha = Math.max(0, 1 - state.t / 0.18) * (0.5 + 0.5 * hash(Math.floor(now * 40)));
        if (state.t >= 0.18) { build(state.pending); state.pending = null; state.phase = 'in'; state.t = 0; }
      } else if (state.phase === 'in') {
        const k = Math.min(1, state.t / 0.4);
        alpha = k * (0.7 + 0.3 * hash(Math.floor(now * 40)));
        boost = 1 + 1.4 * (1 - k) * (1 - k);
        if (k >= 1) state.phase = 'idle';
      }
      const flicker = motion ? (1 - 0.45 * (hash(Math.floor(now * 14)) > 0.93 ? 1 : 0)) * (0.93 + 0.07 * Math.sin(now * 37)) : 1;
      for (const { mat, base } of mats) mat.opacity = base * lightP * OPACITY * (0.85 + 0.15 * flicker);
      textMat.opacity = Math.min(1, alpha * flicker * lightP) * OPACITY;
      textMat.color.setScalar(boost);
      if (texture) texture.offset.x = motion ? ((now * SPEED / L) % 1) : 0;
    },
  };
}
