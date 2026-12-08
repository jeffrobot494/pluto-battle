# Pluto Battle project orientation

## Platform first

Pluto Battle runs on **Run (RUN / rundot)**. Hosted gameplay cannot contact arbitrary external servers; use documented, supported Run APIs. Before recommending analytics, tools, architecture, or product changes, read the [project and platform overview](README.md#project-and-platform-overview) and inspect the existing SDK integrations. Do not assume a third-party analytics/session-replay SDK or custom backend can run in the hosted game. Standalone local development has different capabilities and does not prove hosted support. State unverified capabilities explicitly.

The overview links the current analytics documentation, platform/content plan, and relevant engineering context from [CLAUDE.md](CLAUDE.md); read the relevant linked guidance explicitly rather than assuming Codex automatically loads that file.

## Visual identity and references

Pluto Battle / Plutonian Tactics is a mobile-first, portrait, low-poly 3D tactics game. Its infantry are compact capsule-shaped figures: black/charcoal Plutonians with narrow lime-green visors, and orange/brown Sectoids with red visors. They are not realistically proportioned human marines. Geometry is faceted and simple; green accents, purple alien landscapes, and angular dark spacecraft establish the visual identity.

Before creating or changing game art, character models, environments, visual UI concepts, or screenshots, read and apply [the game visual-reference skill](skills/pluto-battle-visuals/SKILL.md), then actually open its relevant reference images. Do not infer the game's appearance from conversation alone. For generated art, supply the inspected images to the image tool as visual references.

The skill distinguishes implemented gameplay captures from aspirational concept art and records current squad-screen layout requirements. Existing generated squad concepts without the game's capsule characters are exploratory misses, not visual references. Current user direction and current implementation take precedence over old screenshot UI.
