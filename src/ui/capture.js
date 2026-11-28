// Sorties du morceau : vidéo enregistrée en temps réel (image du canevas + son mixé) et
// export glTF pour Blender (animation cuite, module chargé à la demande).

/** Propose un fichier au téléchargement. */
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/** Nom de fichier en ASCII : certains navigateurs ignorent les noms accentués. */
export const safeName = (name) =>
  (name || 'animusic')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\- ]+/g, '_')
    .trim() || 'animusic';

/** Formats essayés, du préféré au plus répandu. */
const MIME_TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

/** Enregistrement vidéo : le morceau est rejoué depuis le début, image et son captés à la source. */
export class VideoRecorder {
  constructor(canvas, player) {
    this.canvas = canvas;
    this.player = player;
    this.recorder = null;
  }

  static get supported() {
    return Boolean(window.MediaRecorder);
  }

  get active() {
    return Boolean(this.recorder);
  }

  /** Lance l'enregistrement ; `onSaved(ext)` une fois le fichier `fileName()`.ext proposé. */
  async start(fileName, onSaved) {
    const mime = MIME_TYPES.find((m) => MediaRecorder.isTypeSupported(m));
    const player = this.player;
    player.stop();
    const audio = player.startCapture();
    const stream = new MediaStream([...this.canvas.captureStream(60).getVideoTracks(), ...audio.getAudioTracks()]);
    const chunks = [];
    const recorder = (this.recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 }));
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      download(new Blob(chunks, { type: mime.split(';')[0] }), `${fileName()}.${ext}`);
      onSaved(ext);
    };
    recorder.start(1000);
    await player.play();
  }

  stop() {
    if (!this.recorder) return;
    this.recorder.stop();
    this.recorder = null;
    this.player.stopCapture();
    this.player.pause();
  }
}

/** Export glTF (.glb) de la scène animée, proposé au téléchargement ; renvoie sa taille (octets). */
export async function exportScene(stage, ensemble, shotPlan, { trackColors, name, onProgress }) {
  const { exportGLTF } = await import('../stage/exporter.js');
  const glb = await exportGLTF(stage, ensemble, shotPlan, { fps: 30, trackColors, name, onProgress });
  download(new Blob([glb], { type: 'model/gltf-binary' }), `${name}.glb`);
  return glb.byteLength;
}
