# Background music

User-supplied tracks, packaged for streaming playback:

| Context | Playback asset | Supplied source |
| --- | --- | --- |
| Title | `title-bgm.mp3` | `images/title-bgm.mp3` (copied unchanged) |
| Mission | `mission-bgm.mp3` | `images/mission-bgm.wav` |
| Shared UI | `menu-bgm.mp3` | `images/menu-bgm.wav` |

The WAV playback copies use MP3 VBR quality 3 to reduce each download from about 10.6 MB to 1.2–1.3 MB. Originals stay in `images/`. Reproduce the conversions from the project root:

```sh
ffmpeg -i images/mission-bgm.wav -codec:a libmp3lame -q:a 3 -map_metadata -1 public/audio/music/mission-bgm.mp3
ffmpeg -i images/menu-bgm.wav -codec:a libmp3lame -q:a 3 -map_metadata -1 public/audio/music/menu-bgm.mp3
```

Tracks loop end to end. The context mapping, relative asset paths and level trims live in `src/music.ts`. Replacing a playback file requires no screen changes.
