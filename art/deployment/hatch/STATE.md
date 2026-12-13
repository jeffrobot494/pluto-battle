# Dropship cargo hatch

The [approved concept](../deploy-concept.png) governs the centered cabin view. The [generated turnaround](turnaround.png) guides the unseen sides and the hull depth. The C-130 rear hatch photo informed the tapered opening and cargo tracks. The source image shows a deeper armored lip than the open ramp prototype already in the game.

The visual anchors are the tapered polygon opening, low sag of the raised upper door, the diagonal sidewall structure, three parallel cargo roller tracks, the recessed three-weapon column on the right and the upright lime GO pedestal on the left.

Forma is Z-up in metres. The exit is toward −Y, with the ramp lip at Y=0 and the walking surface at Z=0. The bay runs 7.8 m toward +Y. The inner opening is 4.96 m wide at the sill and 6.26 m at the elbows. The opening is about 3.8 m high at center. Positive X is screen left when looking out. In the GLB the exit is +Z and the floor is Y=0.

| Piece | Scope and source |
| --- | --- |
| Frame | `frame/frame.forma` defines the open shell, raised door, bracing and inset lamps. The inboard cut face stays open for camera and assembly access. |
| Deck | `deck/deck.forma` defines the static ramp, recessed tracks, sill and hinges. |
| Fittings | `fittings/fittings.forma` defines the rack, separate weapon groups and square GO pedestal. The cap and its lettering are grouped separately as `go-cap`. |

The aft view and exterior structure approximate what the concept leaves unseen. The turnaround's illustrated front and three-quarter views have perspective, so those comparisons use perspective from the cabin. Side and top use cutaway views to expose the modeled structure. The preview is a standalone Three.js render of the GLB. The model has no soldiers or battlefield geometry and is ready for a prototype integration pass.

To rebuild, evaluate the three `.forma` files in Forma in a scene containing only `hatch26_` parts. Export all parts to `forma-scene.glb`, then run these commands from the repo root.

```powershell
node art/deployment/hatch/assemble.mjs art/deployment/hatch/forma-scene.glb art/deployment/hatch
node art/deployment/hatch/preview.mjs
node art/viewer/make-viewer.mjs art/deployment/hatch/cargo-hatch.glb viewer.html 'Dropship cargo hatch'
```

Latest checks are [interior](interior.png) and [turnaround comparisons](comparisons.png). The assembly preserves the named weapon groups and groups the static geometry by material. The button and rack still need prototype interaction and camera checks when connected to the game.
