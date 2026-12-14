import type { GroundPoint } from './battle-input.ts';
import type { BattleRenderer } from './renderer.ts';
import type { Terrain } from './terrain.ts';
import { setCreditText } from './ui-icons.ts';

type ScaleState = 'initial' | 'scaling' | 'ready';

/** The gesture cues sit over the terrain ring and let pointer events reach the battlefield. */
export class ScaleZoneCue {
  private readonly element = document.createElement('div');
  private readonly readout: HTMLElement;
  private readonly count: HTMLElement;
  private readonly quote: HTMLElement;
  private readonly grips: NodeListOf<HTMLElement>;
  private readonly button: HTMLButtonElement;
  private readonly action: HTMLElement;

  constructor(private readonly viewport: HTMLElement, confirm: () => void) {
    this.element.className = 'scale-zone-cue';
    this.element.hidden = true;
    this.element.innerHTML = `
      <span class="scale-zone-arrow" aria-hidden="true"><i></i><i></i></span>
      <span class="scale-zone-arrow" aria-hidden="true"><i></i><i></i></span>
      <span class="scale-zone-grip" aria-hidden="true"></span><span class="scale-zone-grip" aria-hidden="true"></span>
      <div class="scale-zone-readout">
        <span class="scale-zone-count" data-zone-count></span>
        <span class="scale-zone-quote" id="scale-zone-quote" data-scale-quote></span>
      </div>
      <button type="button" class="scale-zone-confirm" data-scale-confirm hidden aria-describedby="scale-zone-quote">
        <span class="scale-zone-action"><span aria-hidden="true">✓</span> <span data-scale-action>Tap to place</span></span>
      </button>`;
    this.readout = this.element.querySelector('.scale-zone-readout')!;
    this.count = this.element.querySelector('[data-zone-count]')!;
    this.quote = this.element.querySelector('[data-scale-quote]')!;
    this.grips = this.element.querySelectorAll('.scale-zone-grip');
    this.button = this.element.querySelector('[data-scale-confirm]')!;
    this.action = this.element.querySelector('[data-scale-action]')!;
    this.button.addEventListener('click', confirm);
    viewport.append(this.element);
  }

  hide() {
    this.element.hidden = true;
    delete this.element.dataset.scaleState;
  }

  dispose() { this.element.remove(); }

  hitsButton(x: number, y: number) {
    if (this.element.hidden || this.button.hidden || this.button.disabled) return false;
    const { left, top, width, height } = this.button.getBoundingClientRect();
    return ((x - left) / width * 2 - 1) ** 2 + ((y - top) / height * 2 - 1) ** 2 <= 1;
  }

  update(renderer: BattleRenderer, terrain: Terrain, point: GroundPoint, radius: number, state: ScaleState, count?: number, quote = '') {
    const center = renderer.worldScreen(point.x, point.y + .12, point.z);
    if (!center) { this.hide(); return; }
    const { x, y } = center;
    const { clientWidth, clientHeight } = this.viewport;
    if (x < 0 || x > clientWidth || y < 0 || y > clientHeight) { this.hide(); return; }

    // Project opposite points along the camera's horizontal axis onto the terrain ring.
    const camera = renderer.camera.matrixWorld.elements;
    const span = radius / Math.hypot(camera[0], camera[2]);
    const edge = (dx: number, dz: number) => {
      const x = point.x + dx * span, z = point.z + dz * span;
      return renderer.worldScreen(x, terrain.heightAt(x, z) + .12, z);
    };
    const left = edge(-camera[0], -camera[2]), right = edge(camera[0], camera[2]);
    const ringWidth = left && right ? Math.abs(right.x - left.x) : 0;
    const width = Math.max(96, Math.min(148, ringWidth));
    const height = Math.max(48, width * .65);

    this.element.hidden = false;
    if (this.element.dataset.scaleState !== state) {
      this.element.dataset.scaleState = state;
      (state === 'ready' ? this.button : this.readout).prepend(this.count);
    }
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;
    this.element.style.setProperty('--scale-arrow-gap', `${Math.max(15, ringWidth / 2 + 5)}px`);
    this.element.style.setProperty('--scale-button-width', `${width}px`);
    this.element.style.setProperty('--scale-button-height', `${height}px`);

    if (state === 'scaling') [left, right].forEach((point, i) => {
      const grip = this.grips[i];
      grip.hidden = !point;
      if (point) grip.style.transform = `translate(${point.x - x}px, ${point.y - y}px) translate(-50%, -50%)`;
    });

    const countText = count === undefined ? '' : `${count} ${count === 1 ? 'soldier' : 'soldiers'}`;
    this.count.hidden = count === undefined;
    if (this.count.textContent !== countText) this.count.textContent = countText;
    this.quote.hidden = !quote;
    setCreditText(this.quote, quote);
    this.readout.hidden = !quote && (count === undefined || state === 'ready');
    this.button.hidden = state !== 'ready';
    this.button.disabled = count === 0;
    const action = count === 0 ? 'Resize to fit' : 'Tap to place';
    if (this.action.textContent !== action) this.action.textContent = action;
    if (this.readout.hidden) return;
    const margin = this.readout.offsetWidth / 2 + 4;
    this.readout.style.left = `${Math.max(margin, Math.min(x, clientWidth - margin)) - x}px`;
    this.readout.style.top = `${Math.max(4, y - (state === 'ready' ? height / 2 + 8 : 20) - this.readout.offsetHeight) - y}px`;
  }
}
