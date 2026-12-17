export type Scene = 'generator' | 'level-editor' | 'campaign-editor' | 'game-settings' | 'battle';
type Mount = (host: HTMLElement) => void | (() => void);

export class SceneManager {
  private cleanup?: () => void;
  constructor(private readonly root: HTMLElement) {}

  open(scene: Scene, mount: Mount) {
    this.close();
    const host = document.createElement('div');
    host.dataset.scene = scene;
    this.root.append(host);
    try { this.cleanup = mount(host) || undefined; }
    catch (error) { host.remove(); throw error; }
  }

  close() {
    this.cleanup?.();
    this.cleanup = undefined;
    this.root.replaceChildren();
  }
}
