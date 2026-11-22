# Notes for AI developers

- Always commit your changes when you finish a piece of work, unless you have a reason not to. Commit only your own changes: other sessions may be editing this repo at the same time, so stage just the files and hunks you wrote.
- Collision questions (sight, firing lanes, projectile flight, movement, blasts, placement) go through `src/world-collision.ts`; never call terrain/cover/vehicle collision backends directly. See [world-collision.md](world-collision.md) for the API, policies and how to add an obstacle type.
