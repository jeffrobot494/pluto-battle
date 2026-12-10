/**
 * The boot screen: the title and a loading bar, drawn by index.html on the first paint. The ship menu reveals the 3D
 * scene under it with a scanline wipe once the scene is on screen; every other screen just removes it. While
 * <html data-booting> is set, the Start button and the audio button stay hidden (src/boot-screen.css);
 * they fade in when the wipe ends.
 */
import './boot-screen.css';

const boot = document.getElementById('boot');
const bar = boot?.querySelector<HTMLElement>('.boot-bar');
let progress = 0, finished = !boot, failed = false;
let resolveDone!: () => void;
const done = new Promise<void>(resolve => { resolveDone = resolve; });
if (finished) end();

/** Model downloads are the bulk of the wait; these are their share of the bar. The rest is code, building the C&C room
 *  and compiling shaders. */
export const BOOT_STAGES = { code: 0.1, modelStart: 0.12, modelEnd: 0.8, modelReady: 0.86, roomReady: 0.94 } as const;

/** Moves the bar to `fraction` (0..1). It never goes back. */
export function bootProgress(fraction: number) {
  if (finished || failed || !bar || !(fraction > progress)) return;
  progress = Math.min(1, fraction);
  bar.style.setProperty('--boot-progress', String(Math.max(0.04, progress)));
}

export function isBooting() { return !finished; }
/** Resolves once the boot screen is gone and the buttons have started fading in. */
export function bootDone() { return done; }

/** The ship menu's reveal: fill the bar, then sweep a scanline down the screen, uncovering the scene under it. */
export async function revealBoot() {
  if (finished || failed || !boot) return;
  bootProgress(1);
  await new Promise(resolve => setTimeout(resolve, 250)); // let the bar visibly reach the end
  if (finished) return;
  const load = boot.querySelector<HTMLElement>('.boot-load');
  if (load) load.style.opacity = '0';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await boot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }).finished.catch(() => {});
  } else {
    const line = document.createElement('div');
    line.className = 'boot-scanline'; line.setAttribute('aria-hidden', 'true');
    line.innerHTML = '<i></i>';
    document.body.append(line);
    const timing: KeyframeAnimationOptions = { duration: 750, easing: 'cubic-bezier(.55, .05, .45, 1)', fill: 'forwards' };
    const wipe = boot.animate([{ clipPath: 'inset(0% 0 0 0)' }, { clipPath: 'inset(100% 0 0 0)' }], timing);
    line.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(100dvh)' }], timing);
    await wipe.finished.catch(() => {});
    await line.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' }).finished.catch(() => {});
    line.remove();
  }
  end();
}

/** Screens without a reveal (the sandbox, the button menu): just take it away. */
export function dismissBoot() { if (!failed) end(); }

/** Loading failed: keep the title up with a reason and a Retry (reload) button. */
export function bootFailed(message = "Couldn't load the game.") {
  if (finished || failed || !boot) return;
  failed = true;
  boot.setAttribute('data-failed', '');
  const label = boot.querySelector('p');
  if (label) label.textContent = message;
  const retry = document.createElement('button');
  retry.type = 'button'; retry.textContent = 'Retry';
  retry.addEventListener('click', () => location.reload());
  boot.querySelector('.boot-load')?.append(retry);
  bar?.style.setProperty('--boot-progress', '1');
}

function end() {
  finished = true;
  boot?.remove();
  const root = document.documentElement;
  root.removeAttribute('data-booting');
  resolveDone();
}
