import type { PlannedOrder } from './mission-attempt.ts';
import type { GroundRing } from './renderer.ts';
import { iconSvg } from './ui-icons.ts';

/**
 * Cancel markers for the command abilities queued while a battle is paused (MissionAttempt.plan). They look and behave
 * like the deploy screen's queued orders (deploy-orders.ts): the ability's icon over its zone, tap to cancel. The orders
 * and their reservations live in the MissionAttempt; this only draws them.
 */
export class PausedOrderMarkers {
  private readonly layer: HTMLElement;
  private markers = new Map<PlannedOrder, HTMLButtonElement>();

  constructor(host: HTMLElement, private readonly cancel: (order: PlannedOrder) => void) {
    this.layer = document.createElement('div');
    this.layer.className = 'deploy-orders paused-orders';
    host.append(this.layer);
  }

  /** Shows exactly `orders`: new ones get a marker, cast or cancelled ones lose theirs. */
  sync(orders: readonly PlannedOrder[]) {
    for (const [order, marker] of this.markers) if (!orders.includes(order)) { marker.remove(); this.markers.delete(order); }
    for (const order of orders) {
      if (this.markers.has(order)) continue;
      const { upgrade } = order, marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'deploy-order';
      marker.style.setProperty('--upgrade', upgrade.color);
      marker.setAttribute('aria-label', `Cancel queued ${upgrade.name}`);
      marker.title = `${upgrade.name} on resume · tap to cancel`;
      marker.innerHTML = `${iconSvg(upgrade.icon)}<span aria-hidden="true">×</span>`;
      marker.addEventListener('click', () => this.cancel(order));
      this.layer.append(marker);
      this.markers.set(order, marker);
    }
  }
  /** Ground rings for the queued orders, in their abilities' colours. */
  rings(): GroundRing[] {
    return [...this.markers.keys()].map(({ point, radius, upgrade }) => ({ x: point.x, z: point.z, radius, color: upgrade.color, fill: .45 }));
  }
  /** Keeps each marker over its zone's centre. */
  frame(project: (x: number, y: number, z: number) => { x: number; y: number } | null) {
    for (const [{ point }, marker] of this.markers) {
      const screen = project(point.x, point.y, point.z);
      marker.hidden = !screen;
      if (screen) marker.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`;
    }
  }
  dispose() { this.markers.clear(); this.layer.remove(); }
}
