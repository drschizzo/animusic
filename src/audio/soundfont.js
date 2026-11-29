import * as Tone from 'tone';
import { WorkletSynthesizer } from 'spessasynth_lib';
import processorUrl from 'spessasynth_lib/dist/spessasynth_processor.min.js?url';
import { DRUM_CHANNEL } from './synthEvents.js';

// Banque General MIDI (MuseScore General, licence MIT, voir public/soundfonts/LICENSE.md).
const BANK_URL = `${import.meta.env?.BASE_URL ?? './'}soundfonts/MuseScore_General.sf3`;
// Banque gardée dans le Cache API : 40 Mo téléchargés une seule fois. Changer de banque
// (ou de version de la banque) : changer ce nom, l'ancien cache est effacé.
const BANK_CACHE = 'animusic-sons-1';

/**
 * Banque SoundFont, depuis le cache si possible, sinon téléchargée (et mise en cache).
 * @param onProgress(fraction) avancement du téléchargement, de 0 à 1
 */
async function fetchBank(onProgress) {
  const cache = await openBankCache();
  const cached = await cache?.match(BANK_URL);
  if (cached) {
    onProgress(1);
    return cached.arrayBuffer();
  }
  const res = await fetch(BANK_URL);
  if (!res.ok) throw new Error(`banque SoundFont : HTTP ${res.status}`);
  const size = Number(res.headers.get('content-length')) || 0;
  let buffer;
  if (res.body && size) {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress(Math.min(1, received / size));
    }
    const bytes = new Uint8Array(received);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    buffer = bytes.buffer;
  } else buffer = await res.arrayBuffer();
  onProgress(1);
  // Mise en cache sans attendre : un échec (quota, navigation privée) n'empêche pas de jouer.
  cache?.put(BANK_URL, new Response(buffer.slice(0), { headers: { 'content-type': 'application/octet-stream' } })).catch((err) => console.warn('Banque de sons non mise en cache :', err));
  return buffer;
}

/** Cache de la banque (null sans Cache API : page hors contexte sécurisé). */
async function openBankCache() {
  if (typeof caches === 'undefined') return null;
  try {
    for (const name of await caches.keys()) if (name.startsWith('animusic-sons-') && name !== BANK_CACHE) await caches.delete(name);
    return await caches.open(BANK_CACHE);
  } catch {
    return null;
  }
}

/**
 * Lecteur SoundFont (SpessaSynth, dans un AudioWorklet) : joue les messages MIDI
 * préparés par synthEvents.js, programmés à l'instant exact donné par le transport Tone.
 * Boucles, enveloppes, couches de vélocité, pédale, bends, panoramique, réverbération
 * et chorus sont ceux de la banque.
 */
export class SoundFontEngine {
  /** @param output nœud Tone dans lequel le synthé se déverse */
  constructor(output) {
    this.output = output;
    this.synth = null;
    this.loading = null;
    // Canaux MIDI demandés à chaque synthé, confirmés ou non (voir setup).
    this.requestedChannels = new WeakMap();
    // Attaques envoyées en avance (le transport programme ~0,1 s à l'avance) :
    // la file du synthé les jouerait même après une pause ou un saut.
    this.pending = [];
    // Instant (horloge AudioContext) de la dernière coupure : Tone émet encore, après
    // l'événement pause / stop ou un saut, les ticks antérieurs à cet instant. Leurs
    // attaques arriveraient après silence() et ne recevraient jamais de relâché
    // (note bloquée) : on les ignore.
    this.gate = -Infinity;
    // Avance (s) de l'horloge du processeur sur celle du contexte (négative : il retarde).
    // Le processeur compte son temps à partir d'un instant lu à sa création, qui peut
    // être en retard de 0,1 s ou plus selon la session : sans correction, chaque note
    // sortirait d'autant après l'instant prévu, donc après l'image.
    this.clockOffset = 0;
    this.clockSamples = [];
    // Volume réglé par l'utilisateur, par canal (1 = celui du morceau), et dernier
    // volume de canal (CC7) voulu par le morceau, avant ce réglage.
    this.gains = new Map();
    this.hitGains = new Map();
    this.rawVolume = new Map();
  }

  /**
   * Applique le volume de l'utilisateur à un message : le volume de canal (CC7) est
   * multiplié ; au-delà de 127, le reste du gain passe par la vélocité des attaques.
   * Une frappe de percussion porte sa piste : celle-ci peut être baissée seule (vélocité).
   * Renvoie null pour une attaque rendue muette.
   */
  scale(m) {
    const ch = m[1];
    const isVolume = m[0] === 'cc' && m[2] === 7;
    if (isVolume) this.rawVolume.set(ch, m[3]);
    const f = this.gains.get(ch) ?? 1;
    if (isVolume) return f === 1 ? m : ['cc', ch, 7, Math.min(127, Math.round(m[3] * f))];
    if (m[0] !== 'on') return m;
    let v = m[3];
    const hit = m[4] === undefined ? 1 : (this.hitGains.get(m[4]) ?? 1);
    if (hit === 0 || f === 0) return null;
    v *= hit;
    if (f > 1) {
      const raw = this.rawVolume.get(ch) ?? 100;
      const wanted = raw * f;
      if (raw > 0 && wanted > 127) v *= wanted / 127;
    }
    return v === m[3] ? m : ['on', ch, m[2], Math.max(1, Math.min(127, Math.round(v)))];
  }

  /**
   * Volume de l'utilisateur, appliqué tout de suite sans couper ce qui sonne.
   * @param gains Map canal → facteur (0 = muet)
   * @param hitGains Map piste → facteur des frappes de percussion (≤ 1, voir Player.applyGains)
   */
  setGains(gains, hitGains = new Map()) {
    const changed = new Set([...this.gains.keys(), ...gains.keys()]);
    this.gains = gains;
    this.hitGains = hitGains;
    const s = this.synth;
    if (!s) return;
    // Aussi après les messages déjà en file, qui portent encore l'ancien réglage.
    const later = Math.max(s.currentTime, this.queuedUntil ?? 0) + 0.002;
    for (const ch of changed) {
      if (ch >= s.midiChannels.length) continue;
      const msg = [['cc', ch, 7, this.rawVolume.get(ch) ?? 100]];
      this.send(msg);
      this.send(msg, later);
    }
  }

  /**
   * Relevé de l'horloge du processeur : chaque message qu'il envoie porte son heure.
   * Le trajet du message ne fait que diminuer l'écart observé ; le plus grand écart
   * des 2 dernières secondes est donc le plus juste.
   */
  observeClock(messages, received) {
    for (const m of Array.isArray(messages) ? messages : [messages]) {
      if (typeof m?.currentTime !== 'number') continue;
      this.clockSamples.push({ at: received, offset: m.currentTime - received });
    }
    const recent = this.clockSamples.filter((c) => c.at > received - 2);
    this.clockSamples = recent.length ? recent : this.clockSamples.slice(-1);
    if (this.clockSamples.length) this.clockOffset = Math.max(...this.clockSamples.map((c) => c.offset));
  }

  /**
   * Premier relevé d'horloge, avant toute note (contexte audio en marche) : un contrôleur
   * sans effet (CC 102, non défini) fait répondre le processeur.
   */
  async calibrate() {
    const s = this.synth;
    if (!s || this.clockSamples.length || Tone.getContext().rawContext.state !== 'running') return;
    s.controllerChange(DRUM_CHANNEL, 102, 0);
    for (let i = 0; i < 25 && !this.clockSamples.length; i++) await new Promise((r) => setTimeout(r, 4));
  }

  /** Instant du contexte audio → instant de l'horloge du processeur. */
  synthTime(time) {
    return time + this.clockOffset;
  }

  /**
   * Charge le processeur et la banque (une seule fois). Rejette en cas d'échec.
   * @param onProgress(fraction) avancement du téléchargement de la banque (premier appel seulement)
   */
  load(onProgress = () => {}) {
    this.loading ??= (async () => {
      const ctx = Tone.getContext().rawContext;
      await ctx.audioWorklet.addModule(processorUrl);
      const synth = new WorkletSynthesizer(ctx);
      const port = synth.worklet.port;
      const handle = port.onmessage;
      port.onmessage = (e) => {
        this.observeClock(e.data, ctx.currentTime);
        handle.call(port, e);
      };
      // Branché tout de suite, avant le chargement de la banque : le processeur tient sa
      // propre horloge (instant de sa création + échantillons rendus), qui n'avance que
      // s'il est tiré par le graphe. Branché après le chargement, il retardait de toute la
      // durée de celui-ci (0,1 à plusieurs secondes selon le cache) : chaque note sortait
      // d'autant après l'image, avec un écart différent à chaque session.
      const tap = ctx.createGain();
      synth.connect(tap);
      Tone.connect(tap, this.output);
      await synth.soundBankManager.addSoundBank(await fetchBank(onProgress), 'main');
      await synth.isReady;
      this.synth = synth;
      await this.calibrate();
      return synth;
    })();
    return this.loading;
  }

  get ready() {
    return !!this.synth;
  }

  /** Remet les canaux à zéro et leur attribue leur instrument. */
  setup(channels) {
    const s = this.synth;
    if (!s) return;
    s.stopAll(true);
    s.reset();
    const needed = Math.max(DRUM_CHANNEL, ...channels.map((c) => c.channel)) + 1;
    // midiChannels ne grandit qu'à la confirmation du worklet (message asynchrone) : on compte
    // nous-mêmes les canaux demandés. Relire midiChannels.length bouclait sans fin dès qu'un
    // morceau dépassait 16 canaux (onglet figé puis planté). Les messages partent dans l'ordre,
    // donc les changements de programme qui suivent visent bien les nouveaux canaux.
    const have = Math.max(s.midiChannels.length, this.requestedChannels.get(s) ?? 0);
    for (let k = have; k < needed; k++) s.addNewChannel();
    this.requestedChannels.set(s, Math.max(have, needed));
    for (const { channel, program } of channels) s.programChange(channel, program);
    // reset() remet le volume de canal à sa valeur par défaut (100) : on y applique le réglage.
    this.rawVolume.clear();
    for (const ch of this.gains.keys()) if (ch < needed) this.send([['cc', ch, 7, 100]]);
  }

  /** Envoie une trame de messages (voir buildSynthEvents) à l'instant time (horloge AudioContext). */
  send(msgs, time) {
    const s = this.synth;
    if (!s) return;
    if (time !== undefined && time < this.gate) return;
    const opt = time === undefined ? undefined : { time: this.synthTime(time) };
    if (time !== undefined) this.queuedUntil = Math.max(this.queuedUntil ?? 0, time);
    if (this.pending.length > 64) this.pending = this.pending.filter((p) => p.time > s.currentTime - 0.5);
    for (const raw of msgs) {
      const m = this.scale(raw);
      switch (m?.[0]) {
        case 'on':
          s.noteOn(m[1], m[2], m[3], opt);
          if (time !== undefined) this.pending.push({ channel: m[1], note: m[2], time });
          break;
        case 'off':
          s.noteOff(m[1], m[2], opt);
          break;
        case 'cc':
          s.controllerChange(m[1], m[2], m[3], opt);
          break;
        case 'bend':
          s.pitchWheel(m[1], m[2], opt);
          break;
      }
    }
  }

  /**
   * Coupe tout ce qui sonne (pause, saut, arrêt), avec le relâché naturel des notes.
   * @param gate instant de la coupure : les messages programmés avant lui et reçus
   *   ensuite (ticks en retard du transport) sont ignorés
   */
  silence(force = false, gate = Tone.now()) {
    this.gate = Math.max(this.gate, gate);
    const s = this.synth;
    if (!s) return;
    // La pédale de sustain retiendrait les notes relâchées : on la relève (restoreState
    // la remet à la reprise).
    // Aussi après les messages encore en file, qui pourraient la renfoncer.
    const later = Math.max(s.currentTime, this.queuedUntil ?? 0) + 0.002;
    for (let ch = 0; ch < s.midiChannels.length; ch++) {
      s.controllerChange(ch, 64, 0);
      s.controllerChange(ch, 64, 0, { time: this.synthTime(later) });
    }
    s.stopAll(force);
    // Les attaques récentes reçoivent un relâché : celles encore en file, mais aussi celles
    // dont l'heure vient de passer (le processeur peut ne les jouer qu'après stopAll).
    for (const p of this.pending) s.noteOff(p.channel, p.note, { time: this.synthTime(later) });
    this.pending = [];
  }
}
