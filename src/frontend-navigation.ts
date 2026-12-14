/** Application routes; navigation.ts remains battlefield pathfinding. No DOM or scene dependencies. */
import { snapshotSquadView, type SquadViewContext } from './squad-screen-state.ts';
export type MissionContext = { planetId: string; missionId: string };
export type MenuRoute =
  | { id: 'home' | 'campaign' | 'armory' | 'income' }
  | { id: 'planet'; planetId: string }
  | ({ id: 'mission-details' } & MissionContext);
export type OpenRoute = MenuRoute | { id: 'squads' | 'hangar' | 'simulator'; selectedId?: string };
export type FrontendRoute = OpenRoute
  | ({ id: 'deploy' | 'battle' | 'results' } & MissionContext)
  | { id: 'victory'; planetId: string };
export interface ViewPosition { scrollTop: number; selectedId?: string; squad?: SquadViewContext }
export interface NavigationEntry { readonly route: FrontendRoute; readonly view: Readonly<ViewPosition> }
export interface NavigationState {
  readonly current: NavigationEntry;
  readonly canBack: boolean;
  /** Changes on navigation, not busy/error publications. Scope callbacks to this lifetime. */
  readonly generation: number;
}
const entry = (route: FrontendRoute, view: ViewPosition = { scrollTop: 0 }): NavigationEntry =>
  Object.freeze({ route: Object.freeze({ ...route }), view: Object.freeze({ ...view,
    ...(view.squad ? { squad: snapshotSquadView(view.squad) } : {}) }) });
export const routeKey = (route: FrontendRoute) => JSON.stringify([route.id,
  'planetId' in route ? route.planetId : null, 'missionId' in route ? route.missionId : null,
  'selectedId' in route ? route.selectedId : null]);

/** Small caller stack. Results/deploy/battle are owned transitions, never public destinations. */
export class FrontendNavigation {
  private current = entry({ id: 'home' });
  private callers: NavigationEntry[] = [];
  private generation = 0;
  get state(): NavigationState {
    return Object.freeze({ current: this.current, canBack: this.callers.length > 0, generation: this.generation });
  }
  remember(view: Partial<ViewPosition>) {
    this.current = entry(this.current.route, { ...this.current.view, ...view,
      scrollTop: Number.isFinite(view.scrollTop) ? Math.max(0, view.scrollTop!) : this.current.view.scrollTop });
  }
  open(route: FrontendRoute) {
    if (routeKey(route) === routeKey(this.current.route)) return false;
    this.callers.push(this.current); this.current = entry(route); this.generation++; return true;
  }
  replace(route: FrontendRoute) { this.current = entry(route); this.generation++; }
  reset(route: FrontendRoute) { this.callers = []; this.replace(route); }
  back() {
    const caller = this.callers.pop();
    if (!caller) return false;
    this.current = caller; this.generation++; return true;
  }
}

/** Legacy presentation projection while the individual 2D screens migrate in phase 3. */
export function presentationScreen(route: FrontendRoute) {
  switch (route.id) {
    case 'planet': case 'mission-details': return 'campaign';
    case 'deploy': case 'battle': return 'mission';
    default: return route.id;
  }
}
