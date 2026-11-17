# Music system design

Status: implemented with the supplied title, mission and menu tracks. See `src/music.ts` and `public/audio/music/README.md` for playback assets and conversion details.

## Player behavior

One app-wide music player selects one of three looping tracks:

| Music context | Screens and states |
| --- | --- |
| `title` | Title / Start screen, including the still-image fallback |
| `mission` | Mission deployment, active combat, pause, simulator battles, battle replays |
| `ui` | Ship bridge, planet selection, mission sites, Armory, mission results, campaign victory, other menus |

- Changing screens within the same context keeps the current playback running. Rendering a menu again, opening a dialog, pausing combat, or restarting a battle must not restart its track.
- Changing contexts crossfades over about 400 ms. A track starts at the beginning on its first visit, then resumes its saved position whenever that context returns during the same app session.
- Tracks loop until the context changes. Playback positions reset on a full reload; volume and mute preferences persist.
- A pause overlay keeps mission music playing. Hiding/backgrounding the app pauses music; returning resumes the latest requested context from its saved position when playback is allowed. This does not automatically unpause combat.
- On a new visit, attempt music immediately. If browser autoplay policy blocks playback, retry on the first accepted pointer/key gesture. A small sound control on the title also enables audio while staying on that screen. Always use the latest requested screen's track when playback becomes available.
- Muting pauses music and preserves its position. Unmuting resumes the current context. A failed load or rejected playback request leaves navigation usable and never produces an unhandled error.

## Ownership and playback

Add `src/music.ts` with a single `MusicManager` instance created by `src/app.ts`. Screens request a context; they never construct, stop, or dispose the global player.

The small public interface is:

```ts
type MusicContext = 'title' | 'mission' | 'ui';

music.setContext(context); // Idempotent; remember requests even while locked/muted.
music.unlock();            // Called directly from a global user-gesture listener.
music.setVolume(percent);
music.setMuted(muted);
music.dispose();           // App shutdown only.
```

Use streaming `HTMLAudioElement` playback so full-length tracks do not require three decoded PCM buffers. Route the elements through a persistent Web Audio gain path for music volume and fades. Use at most two playing elements during a transition and cache only lightweight per-track state (URL, position, loading status). Keep the existing battle sound-effects engine independent.

Keep one desired context and a transition generation counter. A newer navigation request cancels older loads, fades, and playback attempts; stale completions cannot start an old track. Retire outgoing elements after fading and disconnect their nodes. Repeated requests for the desired context do nothing. During rapid navigation, retain at most the outgoing and incoming playback slots.

Start a transition when the destination track can play; retain the outgoing track during loading. If the destination fails, fade out the outgoing track and stay silent for that context. Retry on a later explicit context entry or enable-audio gesture, without continuous retries. Hidden/muted state overrides all pending playback.

## Screen integration

The app uses screen mount functions rather than a central router. Set contexts at these existing boundaries:

| Location | Request |
| --- | --- |
| `src/app.ts` | Initialize the singleton and global gesture/visibility lifecycle; initialize settings before applying saved audio preferences |
| `src/start-screen.ts`: `mountStart()` | `title` |
| `src/ship.ts`: ship mounted / `closeSession()` | `ui` |
| `src/mission-battle.ts`: `mountMissionBattle()` | `mission`, including deployment and direct replay entry |
| `src/main.ts`: `mountSandbox()` | `mission`, including the direct development sandbox entry |
| `src/ship.ts`: mission report and campaign victory views | `ui`, even though the battlefield may remain mounted underneath |

Use explicit context changes rather than DOM inspection. Battle disposal, effect resets, and calls to `BattleAudio.stop()` must leave background music alone. A failed destination mount restores the context of the screen actually shown.

## Controls and existing fanfares

- Provide a reusable, compact audio control on title, ship, and battle screens: mute/unmute and a Music volume slider. The existing development mixer controls the same music volume.
- Keep Music independent of effect volumes. Use the existing `pluto-battle.sound-volumes.v1` setting's `music` value, preserving saved preferences, and add a saved global mute setting to `src/rundot-storage.ts`'s allowlist.
- Propagate global mute to both the music manager and each active `BattleAudio`. Subscribe mounted controls to shared audio preferences so all controls stay in sync.
- Preserve the existing synthesized victory/defeat fanfares as one-shot cues. Briefly lower background music while a fanfare plays, then restore it. End-of-battle celebration retains the mission context; showing the report changes to `ui`. Restore the normal level if a cue ends, fails, or is cancelled by leaving the battle. Fanfares use the same Music volume and mute setting.
- Update the development Music preview so it previews the current background track without replacing it with the victory cue or resetting playback.

## Track assets

Add the supplied files under `public/audio/music/` and declare them in one small track manifest in `src/music.ts`. Each entry contains the file URL and a per-track level trim; screen code knows only the three context names. Resolve URLs against Vite's base path, matching this app's versioned RUN hosting.

Start with each file looping end to end. If a supplied track has an intro, tail, or audible loop gap, decide its loop treatment after listening to the actual asset. Request/preload the title track first and prepare other tracks when needed; music loading never blocks screen rendering.

## Implementation and verification

1. Add the track assets, manifest, persistent player, and shared audio preferences.
2. Wire screen/phase boundaries, settings initialization, user gestures, visibility, controls, and fanfare ducking.
3. Add focused state tests for same-context continuity, saved positions, latest-request wins, mute/visibility, load failure, and cancelled fanfares. Adapt existing audio browser coverage without weakening effect checks.
4. Verify title enable-audio; title to UI; uninterrupted planet/sites/Armory navigation; deployment to combat and pause; results to Armory; retry, simulator, and replay; rapid navigation; background/return; saved settings; missing track; and relative asset URLs in a production build. Listen for loop seams, transition clicks, and the balance against combat effects on desktop and a target mobile device.

The implementation streams the supplied tracks, loops them end to end, and waits for seekable media before restoring a saved position. Music load attempts time out after 15 seconds and can be retried from the audio controls. Run `npm run test:music:browser` for output, continuity, results, mobile layout, persistence and asset-failure checks.

RUN's hosting applies a CSP sandbox without `allow-same-origin`, giving the game an opaque origin. Music elements set `crossOrigin = 'anonymous'` before assigning `src`, so the server's permissive CORS headers authorize the stream for Web Audio. The browser regression measures all three tracks in this sandbox; same-origin playback checks alone cannot detect the silent-stream failure.
