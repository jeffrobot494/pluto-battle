// Where each ship's model lives, relative to this folder. The prototype loads these originals directly (no copies),
// so the dev server always shows the latest export, and build-standalone.mjs embeds them into standalone.html.
export const SHIP_FILES = {
  'mothership-v6': '../../art/mothership-v6-model/mothership-v6.glb',
  assault: '../../art/assault-ship-model/assault-ship-v1.glb',
  'command-control-interior': '../../art/command-control-interior/model/cc-room.glb',
};
