/**
 * The DOM layer for one-time hints (src/hints.ts): a bubble above everything, with an arrow for anchored hints. It never
 * takes input; taps go through to the real UI, which is what dismisses the hint.
 */
import { hints, tapDismissal, type Hint, type HintManager, type HintOverlay } from './hints.ts';
import './hint-overlay.css';

/** Arrow length and the gap between its tip and the target, in pixels; the bubble keeps this far from the screen edges. */
const ARROW = 10, GAP = 4, EDGE = 8;

function visibleElement(selector: string) {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest('[hidden]') || !element.getClientRects().length) continue;
    if (element.checkVisibility && !element.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
    const rect = element.getBoundingClientRect();
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) continue;
    return element;
  }
  return undefined;
}

export function mountHintOverlay(manager: HintManager = hints) {
  const layer = document.createElement('div');
  layer.className = 'hint-overlay';
  layer.setAttribute('aria-live', 'polite');
  layer.innerHTML = '<div class="hint-anchor"><div class="hint-bob"><p class="hint-bubble"></p><span class="hint-arrow" aria-hidden="true"></span></div></div>';
  document.body.append(layer);
  const anchor = layer.querySelector<HTMLElement>('.hint-anchor')!, bob = layer.querySelector<HTMLElement>('.hint-bob')!;
  const bubble = layer.querySelector<HTMLElement>('.hint-bubble')!;
  let frame = 0, listeners: AbortController | undefined;

  function place(hint: Hint) {
    frame = requestAnimationFrame(() => place(hint));
    const width = bob.offsetWidth, height = bob.offsetHeight;
    if (hint.placement === 'centered') {
      anchor.style.visibility = '';
      anchor.style.transform = `translate(${(innerWidth - width) / 2}px, ${(innerHeight - height) / 2 + (hint.offsetY ?? 0)}px)`;
      return;
    }
    // Re-found every frame: menus re-render their buttons. A target that is briefly gone hides the bubble, not the hint.
    const target = visibleElement(hint.target);
    anchor.style.visibility = target ? '' : 'hidden';
    if (!target) return;
    const rect = target.getBoundingClientRect(), cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
    const clampX = (x: number) => Math.max(EDGE, Math.min(innerWidth - width - EDGE, x));
    const clampY = (y: number) => Math.max(EDGE, Math.min(innerHeight - height - EDGE, y));
    let x: number, y: number, arrow: number;
    switch (hint.arrowSide) {
      case 'up': x = clampX(cx - width / 2); y = rect.bottom + GAP + ARROW; arrow = cx - x; break;
      case 'down': x = clampX(cx - width / 2); y = rect.top - GAP - ARROW - height; arrow = cx - x; break;
      case 'left': x = rect.right + GAP + ARROW; y = clampY(cy - height / 2); arrow = cy - y; break;
      case 'right': x = rect.left - GAP - ARROW - width; y = clampY(cy - height / 2); arrow = cy - y; break;
    }
    const along = hint.arrowSide === 'up' || hint.arrowSide === 'down' ? width : height;
    bob.style.setProperty('--hint-arrow-at', `${Math.max(12, Math.min(along - 12, arrow))}px`);
    anchor.style.transform = `translate(${x}px, ${y}px)`;
  }

  const overlay: HintOverlay = {
    targetVisible: selector => !!visibleElement(selector),
    show(hint, dismiss) {
      overlay.hide();
      bubble.textContent = hint.text;
      bob.dataset.arrow = hint.placement === 'anchored' ? hint.arrowSide : '';
      anchor.style.transform = ''; anchor.style.visibility = 'hidden';
      layer.hidden = false;
      // Restart the fade-in.
      layer.removeAttribute('data-on'); void layer.offsetWidth; layer.setAttribute('data-on', '');
      listeners = new AbortController();
      // Capture phase, without stopping the event: the tap still reaches the button or ground beneath.
      const tap = tapDismissal(hint);
      if (tap === 'anywhere') {
        document.addEventListener('pointerdown', () => dismiss(), { capture: true, signal: listeners.signal });
      } else if (tap) {
        // Only a tap that presses the button: a disabled or soft-disabled one (answered with the denied sound) does not count.
        document.addEventListener('click', event => {
          const button = event.target instanceof Element ? event.target.closest<HTMLElement>(tap.selector) : null;
          if (button && !button.matches(':disabled, [aria-disabled="true"]')) dismiss();
        }, { capture: true, signal: listeners.signal });
      }
      place(hint);
    },
    hide() {
      cancelAnimationFrame(frame); listeners?.abort(); listeners = undefined;
      layer.removeAttribute('data-on'); layer.hidden = true;
    },
  };
  layer.hidden = true;
  const detach = manager.attach(overlay);
  if (import.meta.env?.DEV) (window as unknown as { __hints?: HintManager }).__hints = manager;
  return () => { detach(); overlay.hide(); layer.remove(); };
}
