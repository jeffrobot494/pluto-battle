# Mission entry checkpoints

Phase 1 measures whether players reach a mission. Gameplay recording is a separate later phase.

The full roadmap is [Player sessions, checkpoints and mission replays](player-observation-plan.md). The next phase adds
individual sessions with actual dates/times and explicit Retry/Continue actions; these aggregate exports do not provide
that information per play.

The `mission_entry_v1` funnel records each step once per page open. Custom events with the same names also record repeat visits and later missions. They include elapsed seconds, the last checkpoint, a per-open journey ID and, where relevant, campaign/mission IDs and the mission index. RUN stamps its build version automatically.

| Step | Event | Meaning |
| --- | --- | --- |
| 1 | `game_loaded` | The app analytics module executed, before settings and title rendering. |
| 2 | `start_screen_viewed` | The title and navigation buttons were mounted. |
| 3 | `campaign_clicked` | The player clicked Campaign on the title. |
| 4 | `campaign_screen_viewed` | The planet selection screen was mounted. |
| 5 | `planet_selected` | The player selected an available planet to start its campaign. |
| 6 | `mission_selected` | The player confirmed the ready mission site. |
| 7 | `deployment_viewed` | The mission/deployment screen mounted successfully. |
| 8 | `mission_started` | Deployment succeeded and combat began. |

`screen_view` includes the previous screen and time spent there. Screens include title, planet/mission selection, Armory, Simulator, deployment, combat and results. `navigation_error` includes a stable stage, without error messages or player details. `mission_finished` includes the outcome.

`session_end` reports `screen`, `trigger`, `duration_seconds`, `screen_seconds` and `last_checkpoint` on page hiding, pagehide or host quit. Duplicate signals are suppressed until the page becomes visible again. Hiding means backgrounding, not proven permanent abandonment; resumed play can produce another exit. Host pause alone is not treated as quitting because overlays can cause it. An OS kill can lose an exit event, so use the checkpoints themselves as the main dropout evidence.

## Download reports

After publishing a build containing these changes and letting hosted players use it:

```sh
npm run analytics:fetch
```

Requires the installed, authenticated RUN CLI. Reports go under the gitignored `artifacts/analytics/<timestamp>/` directory:

- `funnel.csv`: select `mission_entry_v1` to see reached sessions and step conversion.
- `exits.csv`: exit counts by last screen and trigger.
- `events.csv`: event counts and reported players/sessions.
- `timings.csv`: numeric event parameters by platform/build, including checkpoint elapsed seconds.

These are aggregate 30-day reports, not individual session playback. Host/warehouse delivery can be delayed. Existing players' earlier paths cannot be reconstructed. The funnel deduplicates within each page open; RUN's report groups by host session, which can span reloads. Custom-event exports have top-event limits, so use the funnel report as the primary checkpoint report.

Standalone local play does not send analytics to RUN. In dev/browser-test builds, `window.__journeyEvents` exposes the last 250 local events for verification. Editor playtests and replay playback do not mark mission-entry checkpoints. SDK initialization and telemetry failures do not block navigation.
