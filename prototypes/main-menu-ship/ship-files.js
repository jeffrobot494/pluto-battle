// Where each ship's model lives, relative to this folder. The prototype loads these originals directly (no copies),
// so the dev server always shows the latest export, and build-standalone.mjs embeds them into standalone.html.
export const SHIP_FILES = {
  assault: '../../art/assault-ship-model/assault-ship-v1.glb',
  mothership: '../../art/mothership-model/mothership-v2.glb',
  'mothership-v3': '../../art/mothership-model/mothership-v3.glb',
  'mothership-v5': '../../art/mothership-v5-model/mothership-v5.glb',
  'mothership-v6': '../../art/mothership-v6-model/mothership-v6.glb',
};
