// Outils de mesure pour la console (serveur de développement seulement, voir main.js) :
//   await animusic.measure()          appels de rendu, CPU de stage.render, intervalle entre images
//   await animusic.drawsByOwner()     appels d'une image, par instrument et par passe
// La lecture est mise en pause et le son suspendu ; caméra libre, plan d'ensemble fixe.

export function installDevtools(api) {
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const median = (v) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)];
  const p90 = (v) => [...v].sort((x, y) => x - y)[Math.floor(v.length * 0.9)];

  async function freeze(t) {
    const { stage, player } = api;
    await player.rawContext?.suspend?.();
    player.pause();
    document.querySelector('[data-cam="free"]')?.click();
    stage.resetView();
    if (t !== undefined) player.seek(t);
    for (let i = 0; i < 20; i++) await raf();
  }

  api.measure = async ({ times = [30, 90, 150, 240], frames = 60 } = {}) => {
    const { stage } = api;
    const backend = stage.renderer.backend;
    const draw = backend.draw;
    let drawn = 0;
    backend.draw = function (...args) {
      drawn++;
      return draw.apply(this, args);
    };
    const render = stage.render;
    let cpu = [];
    stage.render = function () {
      const t0 = performance.now();
      render.call(this);
      cpu.push(performance.now() - t0);
    };
    const out = [];
    try {
      for (const t of times) {
        await freeze(t);
        const calls = [];
        const gaps = [];
        cpu = [];
        let last = performance.now();
        for (let i = 0; i < frames; i++) {
          drawn = 0;
          await raf();
          const now = performance.now();
          gaps.push(now - last);
          last = now;
          calls.push(drawn);
        }
        out.push({ t, calls: median(calls), callsMax: Math.max(...calls), cpu: +median(cpu).toFixed(2), raf: +median(gaps).toFixed(1), raf90: +p90(gaps).toFixed(1) });
      }
    } finally {
      stage.render = render;
      backend.draw = draw;
    }
    return out;
  };

  api.drawsByOwner = async () => {
    const { stage } = api;
    const backend = stage.renderer.backend;
    const draw = backend.draw;
    const owner = new Map();
    stage.lifts.forEach((l, k) => l.traverse((o) => owner.set(o, `${k}:${stage.ensemble.instruments[k].kind}`)));
    stage.trunkView?.group.traverse((o) => owner.set(o, 'réseau'));
    const byOwner = {};
    const byPass = {};
    backend.draw = function (ro, info) {
      const who = owner.get(ro.object) ?? 'décor';
      byOwner[who] = (byOwner[who] ?? 0) + 1;
      const pass = ro.camera === stage.camera ? 'image' : ro.camera?.isOrthographicCamera ? 'ombre ensemble' : 'ombres poursuites / sonde';
      byPass[pass] = (byPass[pass] ?? 0) + 1;
      return draw.call(this, ro, info);
    };
    try {
      await raf();
      for (const k of Object.keys(byOwner)) delete byOwner[k];
      for (const k of Object.keys(byPass)) delete byPass[k];
      await raf();
    } finally {
      backend.draw = draw;
    }
    return { byOwner, byPass };
  };
}
