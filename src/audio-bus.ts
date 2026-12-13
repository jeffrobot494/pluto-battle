import { audioPreferences } from './audio-preferences.ts';

/**
 * The game's one audio engine. Every sound connects to one of its two buses, never to its own AudioContext or to the
 * speakers directly, so the player's audio settings reach every sound without each sound handling them:
 *
 *   effects  every sound effect (battle, menus, ship engines, fanfares): the Sound effects slider, then the master.
 *   music    background and end-of-battle music: straight to the master. The Music slider is applied by the music
 *            players themselves (music.ts, and BattleAudio's theme channel), because music.ts also ducks it.
 *   master   silent while the game is muted or the page is hidden.
 *
 * The engine is made on first use. Browsers keep it suspended until the first tap or key press; the bus resumes it
 * then, so a sound may connect before that and simply start being heard on the first gesture.
 */
export type AudioBus = { readonly context: AudioContext; readonly effects: GainNode; readonly music: GainNode };

/** Seconds for a settings change to glide in, so slider drags and mute do not click. */
const GLIDE = 0.01;

let bus: AudioBus | undefined;
let master: GainNode | undefined;
let unavailable = false;

const masterLevel = () => audioPreferences.muted || document.hidden ? 0 : 1;
const effectsLevel = () => audioPreferences.effectsVolume / 100;

/** The shared engine and its buses, made on first call; undefined if this browser has no Web Audio. */
export function audioBus(): AudioBus | undefined {
  if (bus || unavailable) return bus;
  if (typeof AudioContext === 'undefined') { unavailable = true; return undefined; }
  try {
    const context = new AudioContext({ latencyHint: 'interactive' });
    master = context.createGain(); master.gain.value = masterLevel(); master.connect(context.destination);
    const effects = context.createGain(); effects.gain.value = effectsLevel(); effects.connect(master);
    const music = context.createGain(); music.connect(master);
    bus = { context, effects, music };
  } catch { unavailable = true; return undefined; }
  const apply = () => {
    if (!bus || !master) return;
    const now = bus.context.currentTime;
    master.gain.setTargetAtTime(masterLevel(), now, GLIDE);
    bus.effects.gain.setTargetAtTime(effectsLevel(), now, GLIDE);
  };
  audioPreferences.subscribe(() => { apply(); if (!audioPreferences.muted) quietResume(); });
  document.addEventListener('visibilitychange', apply);
  const gesture = () => { if (!document.hidden) quietResume(); };
  document.addEventListener('pointerdown', gesture, { capture: true });
  document.addEventListener('keydown', gesture, { capture: true });
  return bus;
}

/** Resumes the engine if the browser suspended it; call inside a tap or key press. Resolves once it is running. */
export function resumeAudio(): Promise<void> {
  const context = bus?.context;
  if (!context || context.state === 'running' || context.state === 'closed') return Promise.resolve();
  return context.resume();
}

const quietResume = () => { void resumeAudio().catch(() => {}); };

/** True when an effect would be heard: not muted and the Sound effects slider above zero. Skip building sounds otherwise. */
export function effectsAudible() { return !audioPreferences.muted && audioPreferences.effectsVolume > 0; }
