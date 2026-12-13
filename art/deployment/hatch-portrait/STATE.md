# Portrait cargo hatch

Separate model for portrait phone deployment. The hatch uses a tall tapered mouth, a shallow visible ramp, two parallel roller tracks, a left GO pedestal and the three-weapon rack in one vertical column on the right. The airframe uses the [approved deployment concept](../deploy-concept.png) and [portrait turnaround](turnaround.png). The roof in the turnaround was superseded by linked armored plates, a boxed header, hinge hardware and dedicated status lamps.

Forma units are metres, Z-up. The lip and deck top intersect at Y=0, Z=0. The opening is 1.92 m wide at the sill and 2.43 m at the elbows. The bay is 6.55 m long. The GLB opens toward +Z with the floor at Y=0. The portrait preset uses a centered camera at (0, 2.17, −5.65) in GLB coordinates and a 52° vertical field of view at 390×844. Narrower frames preserve the horizontal field of view to keep the edge controls visible.

- `frame/frame.forma` owns the armored door, side structures and `jump-safe` and `jump-hold` light groups.
- `deck/deck.forma` owns the roller channels, threshold and sill hardware.
- `fittings/fittings.forma` owns the pedestal, movable `go-cap` group and independently selectable weapon groups.

The standalone viewer simulates the status lamps. Its clear state lights the green lamp and GO cap. Its hold state lights the red lamp and dims GO. Connecting these states to mission logic is outside this asset change. The GLB contains no soldiers or terrain.

To rebuild, load each `.forma` file into Forma and export a scene GLB. The shared assembler filters the portrait prefix out of the export. Run these commands from the repo root.

```powershell
node art/deployment/hatch/assemble.mjs forma-scene.glb art/deployment/hatch-portrait hatchportrait
node art/deployment/hatch-portrait/viewer.mjs portrait-hatch-viewer.html
node art/deployment/hatch-portrait/preview.mjs portrait-hatch-viewer.html
```

[Before and after](portrait-comparison.png) · [Clear to jump](clear-390x844.png) · [Hold](hold-390x844.png) · [Narrow phone](clear-320x740.png) · [Orbit](orbit.png)
