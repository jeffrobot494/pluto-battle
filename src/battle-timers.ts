import * as THREE from 'three';

/**
 * Small countdown labels anchored to points on the battlefield (e.g. the seconds left before a command ability lands).
 *
 * Immediate mode, like the rest of the battle renderer: every frame, call `begin()`, then `show()` once per timer you
 * want on screen with the seconds it has left, then `end()`. Nothing is stored between frames, so timers derived from
 * battle time stay right through pauses, replays and scrubbing. Labels face the camera and keep a fixed size in CSS
 * pixels however far the camera is; each label's texture is only redrawn when its text changes.
 */
export interface TimerStyle {
  /** Text height in CSS pixels. */
  size?: number;
  /** Text colour (any CSS colour). */
  color?: string;
  /** 0–1. */
  opacity?: number;
  /** Shown with one decimal below this many seconds (0 = whole seconds only). */
  decimalsBelow?: number;
}
const DEFAULT_STYLE: Required<TimerStyle> = { size: 13, color: '#ffffff', opacity: 0.78, decimalsBelow: 0 };

/** Seconds left as a countdown: "12", "3", "0.4" (with `decimalsBelow`), "1:05" from a minute up. Rounds up, so "1" shows until it hits zero. */
export function formatCountdown(seconds: number, decimalsBelow = 0) {
  const left = Math.max(0, seconds);
  if (left < decimalsBelow) return (Math.ceil(left * 10) / 10).toFixed(1);
  const whole = Math.ceil(left - 1e-6);
  return whole >= 60 ? `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}` : String(whole);
}

/** Texture pixels per CSS pixel, so labels stay crisp on high-density screens. */
const TEXTURE_SCALE = 3;
const FONT = '600 {px}px system-ui, -apple-system, "Segoe UI", sans-serif';

interface Label {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  /** What the texture currently shows. */
  key: string;
  /** CSS pixel size of the drawn texture. */
  width: number;
  height: number;
}

export class BattleTimers {
  private readonly labels: Label[] = [];
  private readonly group = new THREE.Group();
  private readonly size = new THREE.Vector2();
  private count = 0;

  constructor(scene: THREE.Scene, private readonly capacity = 32) {
    this.group.name = 'Battle timers';
    scene.add(this.group);
  }

  begin() { this.count = 0; }

  /** Shows a countdown of `seconds` at world point (x, y, z) this frame. Returns false when the pool is full. */
  show(x: number, y: number, z: number, seconds: number, style: TimerStyle = DEFAULT_STYLE) {
    if (this.count >= this.capacity) return false;
    const s = style === DEFAULT_STYLE ? DEFAULT_STYLE : { ...DEFAULT_STYLE, ...style };
    const label = this.labels[this.count] ?? this.create();
    this.count++;
    this.draw(label, formatCountdown(seconds, s.decimalsBelow), s);
    label.material.opacity = s.opacity;
    label.sprite.position.set(x, y, z);
    label.sprite.visible = true;
    return true;
  }

  /** Hides every label not shown since `begin()`. Returns how many are on screen. */
  end() {
    for (let n = this.count; n < this.labels.length; n++) this.labels[n].sprite.visible = false;
    return this.count;
  }

  dispose() {
    for (const label of this.labels) { label.texture.dispose(); label.material.dispose(); }
    this.group.removeFromParent();
  }

  private create(): Label {
    const canvas = document.createElement('canvas');
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace; texture.minFilter = THREE.LinearFilter; texture.generateMipmaps = false;
    // On top of the terrain and effects: a timer is UI, it should never be buried in a hill.
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, sizeAttenuation: false });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = 20; sprite.frustumCulled = false;
    const label: Label = { sprite, material, canvas, texture, key: '', width: 1, height: 1 };
    // Sized at draw time from the camera actually rendering, so it holds its pixel size in every view (POV included).
    sprite.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getSize(this.size);
      // Without size attenuation a sprite of scale s spans s × projection[1][1] in clip space at any depth.
      const perPixel = 2 / (Math.max(1, this.size.y) * camera.projectionMatrix.elements[5]);
      sprite.scale.set(label.width * perPixel, label.height * perPixel, 1);
      sprite.updateMatrixWorld();
    };
    this.group.add(sprite);
    this.labels.push(label);
    return label;
  }

  private draw(label: Label, text: string, style: Required<TimerStyle>) {
    const key = `${text}|${style.size}|${style.color}`;
    if (label.key === key) return;
    label.key = key;
    const font = FONT.replace('{px}', String(style.size * TEXTURE_SCALE));
    const context = label.canvas.getContext('2d')!;
    context.font = font;
    // A little padding around the glyphs leaves room for the soft shadow that keeps white text readable on pale ground.
    const pad = style.size * 0.35;
    label.width = Math.ceil(context.measureText(text).width / TEXTURE_SCALE + pad * 2);
    label.height = Math.ceil(style.size * 1.25 + pad * 2);
    label.canvas.width = label.width * TEXTURE_SCALE; label.canvas.height = label.height * TEXTURE_SCALE;
    context.font = font; // resizing the canvas resets its state
    context.textAlign = 'center'; context.textBaseline = 'middle';
    context.shadowColor = 'rgba(0, 0, 0, 0.55)'; context.shadowBlur = 2.5 * TEXTURE_SCALE;
    context.fillStyle = style.color;
    context.fillText(text, label.canvas.width / 2, label.canvas.height / 2);
    label.texture.dispose(); // the canvas changed size, so the GPU texture must be reallocated
    label.texture.needsUpdate = true;
  }
}
