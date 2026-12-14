import { VehicleHangarScene } from './vehicle-hangar-scene.ts';
import type { OwnedVehicle } from './owned-vehicles.ts';
import './squad-hangar.css';
import './holo-theme.css';

/** The vehicle hangar: the 3D scene only. Tapping a vehicle moves it between the inactive and active groups. */
export function mountFleetHangar(host: HTMLElement, initial: OwnedVehicle[], _living: number, back: () => void,
  change: (id: number, active: boolean) => Promise<OwnedVehicle[]>) {
  const root = document.createElement('section');
  root.className = 'squad-hangar fleet-hangar';
  root.setAttribute('aria-label', 'Hangar');
  root.innerHTML = `<div class="hangar-stage" data-fleet-stage></div>
    <button type="button" class="hangar-corner hangar-back" data-fleet-back>Back</button>`;
  host.replaceChildren(root);
  const stage = root.querySelector<HTMLElement>('[data-fleet-stage]')!;
  const events = new AbortController(), { signal } = events;
  let fleet = initial, pending = false, scene: VehicleHangarScene | undefined;
  root.querySelector('[data-fleet-back]')!.addEventListener('click', back, { signal });
  void VehicleHangarScene.open(stage, fleet, signal).then(loaded => {
    if (signal.aborted) { loaded.dispose(); return; }
    scene = loaded;
    scene.onTap = async id => {
      const vehicle = fleet.find(v => v.id === id);
      if (!vehicle || pending) return false;
      pending = true;
      try { fleet = await change(id, !vehicle.active); }
      catch { return false; }
      finally { pending = false; }
      if (signal.aborted) return true;
      scene?.setFleet(fleet);
      return fleet.find(v => v.id === id)?.active !== vehicle.active;
    };
  }).catch(() => {});
  return () => { events.abort(); scene?.dispose(); root.remove(); };
}
