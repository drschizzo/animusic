import * as Tone from 'tone';

import { SoundFontEngine } from './soundfont.js';
import { DRUM_CHANNEL, buildSynthEvents, controllerStateAt, notesSoundingAt } from './synthEvents.js';

/** Synthés de batterie, un par élément (voir drums.js). */
function createDrumSynths() {
  const out = new Tone.Volume(-4).toDestination();
  const kick = new Tone.MembraneSynth({
    pitchDecay: 0.05,
    octaves: 6,
    envelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.1 },
  }).connect(out);
  const snareHp = new Tone.Filter(1200, 'highpass').connect(out);
  const snare = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.18, sustain: 0 } }).connect(snareHp);
  snare.volume.value = -8;
  const snareBody = new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 2, envelope: { attack: 0.001, decay: 0.12, sustain: 0 } }).connect(out);
  snareBody.volume.value = -10;
  const metal = (decay, freq, vol) => {
    const s = new Tone.MetalSynth({
      envelope: { attack: 0.001, decay, release: 0.05 },
      harmonicity: 5.1,
      modulationIndex: 32,
      resonance: 4000,
      octaves: 1.5,
    }).connect(out);
    s.frequency.value = freq;
    s.volume.value = vol;
    return s;
  };
  const tom = (vol) => {
    const s = new Tone.MembraneSynth({ pitchDecay: 0.08, octaves: 3, envelope: { attack: 0.001, decay: 0.35, sustain: 0 } }).connect(out);
    s.volume.value = vol;
    return s;
  };
  const synths = {
    kick: kick,
    snare,
    snareBody,
    hihat: metal(0.07, 300, -22),
    crash: metal(1.2, 250, -20),
    ride: metal(0.6, 450, -24),
    tomHigh: tom(-6),
    tomMid: tom(-6),
    tomLow: tom(-6),
    perc: tom(-14),
  };
  const pitch = { kick: 'C1', tomHigh: 'E2', tomMid: 'C2', tomLow: 'G1', perc: 'E5' };
  return (piece, time, velocity) => {
    switch (piece) {
      case 'snare':
        synths.snare.triggerAttackRelease(0.15, time, velocity);
        synths.snareBody.triggerAttackRelease('G2', 0.1, time, velocity);
        break;
      case 'hihat':
      case 'crash':
      case 'ride':
        synths[piece].triggerAttackRelease(synths[piece].frequency.value, 0.1, time, velocity);
        break;
      default:
        synths[piece].triggerAttackRelease(pitch[piece], 0.2, time, velocity);
    }
  };
}

/**
 * Suite d'événements posés un à un sur le transport. Tone.Part fait la même chose, mais y met un
 * objet et une copie d'options par note : plus d'une seconde de chargement pour un long morceau.
 */
class Score {
  constructor(transport, events, play) {
    this.transport = transport;
    this.mute = false;
    this.ids = events.map((ev) => transport.schedule((time) => this.mute || play(time, ev), ev.time));
  }

  dispose() {
    for (const id of this.ids) this.transport.clear(id);
    this.ids = [];
  }
}

/**
 * Lecteur audio. L'horloge du transport Tone.js est la référence de temps
 * pour toute l'animation : la scène est dessinée à player.currentTime().
 */
export class Player {
  constructor() {
    // Contexte audio natif : l'enveloppe par défaut de Tone masque outputLatency et
    // getOutputTimestamp, indispensables pour caler l'image sur le son réellement entendu.
    const Native = window.AudioContext || window.webkitAudioContext;
    if (Native) Tone.setContext(new Tone.Context({ context: new Native({ latencyHint: 'interactive' }) }));
    this.rawContext = Tone.getContext().rawContext;
    this.transport = Tone.getTransport();
    this.reverb = new Tone.Reverb({ decay: 2.5, wet: 0.25 }).toDestination();
    // Son de marimba approximatif : FM avec attaque sèche et décroissance rapide.
    this.synth = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 4,
      modulationIndex: 2.5,
      oscillator: { type: 'sine' },
      modulation: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.7, sustain: 0, release: 0.6 },
      modulationEnvelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.1 },
    }).connect(this.reverb);
    this.synth.maxPolyphony = 64;
    this.synth.volume.value = -10;
    const bass = new Tone.PolySynth(Tone.MonoSynth, {
      oscillator: { type: 'sawtooth' },
      filter: { Q: 2, type: 'lowpass', rolloff: -24 },
      filterEnvelope: { attack: 0.001, decay: 0.25, sustain: 0.3, release: 0.3, baseFrequency: 110, octaves: 2.6 },
      envelope: { attack: 0.004, decay: 0.3, sustain: 0.6, release: 0.25 },
    }).toDestination();
    bass.volume.value = -16;
    const pad = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fattriangle', count: 3, spread: 18 },
      envelope: { attack: 0.12, decay: 0.3, sustain: 0.8, release: 0.7 },
    }).connect(this.reverb);
    pad.maxPolyphony = 32;
    pad.volume.value = -20;
    // Un son par rôle d'instrument (remplacé par des échantillons quand ils sont disponibles).
    this.voices = { mallet: this.synth, bass, pad };
    this.playDrum = createDrumSynths();
    this.parts = [];
    this.lead = 0;
    this.playing = false;
    this.lastDrum = new Map();
    // Lecteur SoundFont (banque General MIDI complète) ; les synthés ci-dessus servent
    // tant qu'il n'est pas chargé, en cas d'échec, ou si l'utilisateur le désactive.
    this.useSamples = true;
    this.limiter = new Tone.Limiter(-1).toDestination();
    this.soundfont = new SoundFontEngine(this.limiter);
    this.sf = { channels: [], frames: [] };
    // Retard supplémentaire (s) réglable par l'utilisateur si le son arrive encore après l'image.
    this.manualOffset = 0;
    // Tone transmet l'instant de l'arrêt / de la pause : barrière pour les ticks en retard.
    this.transport.on('stop', (time) => {
      this.cutAt = time;
      this.lastDrum.clear();
      this.soundfont.silence(false, time);
      this.soundfont.setup(this.sf.channels);
    });
    this.transport.on('pause', (time) => this.soundfont.silence(false, time));
  }

  /** Le lecteur SoundFont joue-t-il (sinon : synthèse de secours) ? */
  get soundfontOn() {
    return this.useSamples && this.soundfont.ready;
  }

  /**
   * @param notes notes mélodiques [{track,midi,time,duration,held,velocity,voice}]
   *   voice (mallet | bass | pad) : son de synthèse de secours ; duration inclut la pédale,
   *   held est la durée réelle de la touche (le lecteur SoundFont gère la pédale lui-même)
   * @param drumHits frappes [{piece,midi,time,velocity}]
   * @param lead avance (s) laissée avant la première note
   * @param audio AudioBuffer de l'enregistrement original (import audio), ou null
   * @param tracks pistes du morceau (programme General MIDI, contrôleurs, bends)
   */
  load(notes, drumHits, lead, audio = null, tracks = []) {
    this.stop();
    this.parts.forEach((p) => p.dispose());
    this.lead = lead;
    this.setRain(null);

    // Enregistrement original : calé sur le transport (pause, saut et vidéo suivent).
    this.original?.dispose();
    this.original = null;
    if (audio) {
      this.original = new Tone.Player(audio).toDestination();
      this.original.sync().start(lead);
    }

    const melodic = notes.map((n) => ({ ...n, time: n.time + lead }));
    const drums = drumHits.map((h) => ({ time: h.time + lead, piece: h.piece, midi: h.midi, velocity: h.velocity, track: h.track }));
    // Les synthés monophoniques refusent deux attaques au même instant (ex. 38 + 40 → caisse claire).
    const last = this.lastDrum;
    last.clear();
    this.source = { notes, drumHits, tracks, lead };
    this.sf = buildSynthEvents(notes, drumHits, tracks, lead, this.balanced);
    this.soundfont.setup(this.sf.channels);
    this.applyGains();
    this.parts = [
      this.soundfontPart(),
      new Score(this.transport, melodic, (time, ev) => {
        if (this.soundfontOn) return;
        const synth = this.voices[ev.voice] ?? this.synth;
        const dur = ev.voice === 'mallet' ? 0.4 : Math.max(0.05, ev.duration);
        const velocity = Math.min(1, ev.velocity * this.trackGain(ev.track));
        if (velocity > 0) synth.triggerAttackRelease(Tone.Frequency(ev.midi, 'midi').toFrequency(), dur, time, velocity);
      }),
      new Score(this.transport, drums, (time, ev) => {
        // Si le navigateur prend du retard, Tone ramène les attaques passées à « maintenant » :
        // on décale légèrement pour garder des instants strictement croissants par synthé.
        if (this.soundfontOn) return;
        const velocity = Math.min(1, ev.velocity * this.trackGain(ev.track));
        if (velocity <= 0) return;
        const t = Math.max(time, Tone.now(), (last.get(ev.piece) ?? -1) + 0.005);
        last.set(ev.piece, t);
        try {
          this.playDrum(ev.piece, t, velocity);
        } catch (err) {
          console.warn('Frappe ignorée :', err.message);
        }
      }),
    ];
    this.setListenOriginal(!!audio);
  }

  /**
   * Bande des billes qui tombent à la fin, calée sur le transport comme l'enregistrement original.
   * @param sound { rate, left, right } (models/tinkle.js), ou null ; at : instant musical (s) de son début
   */
  setRain(sound, at) {
    this.rain?.dispose();
    this.rain = null;
    if (!sound) return;
    const buffer = this.rawContext.createBuffer(2, sound.left.length, sound.rate);
    buffer.copyToChannel(sound.left, 0);
    buffer.copyToChannel(sound.right, 1);
    this.rain = new Tone.Player(buffer).connect(this.reverb);
    this.rain.volume.value = -6; // sous la musique : dans l'aigu, à niveau égal, l'averse la couvrirait
    this.rain.sync().start(at + this.lead);
  }

  soundfontPart() {
    const part = new Score(this.transport, this.sf.frames, (time, frame) => {
      if (this.soundfontOn) this.soundfont.send(frame.msgs, time);
    });
    part.mute = !!this.listenOriginal;
    return part;
  }

  /** Mix équilibré : reconstruit les messages SoundFont sans interrompre la lecture. */
  setBalanced(on) {
    this.balanced = on;
    if (!this.source) return;
    const { notes, drumHits, tracks, lead } = this.source;
    this.sf = buildSynthEvents(notes, drumHits, tracks, lead, on);
    this.parts[0].dispose();
    this.parts[0] = this.soundfontPart();
    // Coupe les notes en cours, puis renvoie volumes / pédale / bends à la position actuelle.
    this.soundfont.silence(false, Tone.now());
    this.soundfont.setup(this.sf.channels);
    this.restoreState(this.transport.seconds, Tone.now(), this.playing);
  }

  /** Volume réglé par l'utilisateur pour la piste i (1 = celui du morceau, 0 = muette). */
  trackGain(i) {
    return this.source?.tracks[i]?.gain ?? 1;
  }

  /** Règle le volume de la piste i, sans interrompre la lecture. */
  setTrackGain(i, gain) {
    const track = this.source?.tracks[i];
    if (!track) return;
    track.gain = gain;
    this.applyGains();
  }

  /**
   * Transmet les volumes de piste au lecteur SoundFont : un facteur par canal (CC7).
   * Les percussions partagent un seul canal : il suit la plus forte des pistes de
   * batterie, et les frappes des autres sont adoucies d'autant (vélocité).
   */
  applyGains() {
    const gains = new Map();
    for (const { channel, track } of this.sf.channels) {
      const g = this.trackGain(track);
      if (g !== 1) gains.set(channel, g);
    }
    const hitGains = new Map();
    const drumTracks = (this.source?.tracks ?? []).map((t, i) => (t.percussion ? i : -1)).filter((i) => i >= 0);
    if (drumTracks.length) {
      const top = Math.max(...drumTracks.map((i) => this.trackGain(i)));
      if (top !== 1) gains.set(DRUM_CHANNEL, top);
      for (const i of drumTracks) {
        const g = top > 0 ? this.trackGain(i) / top : 0;
        if (g !== 1) hitGains.set(i, g);
      }
    }
    this.soundfont.setGains(gains, hitGains);
  }

  /** Avec un enregistrement importé : l'entendre lui (true) ou la transcription jouée (false). */
  setListenOriginal(original) {
    this.listenOriginal = original && !!this.original;
    for (const p of this.parts) p.mute = this.listenOriginal;
    if (this.original) this.original.mute = !this.listenOriginal;
  }

  /** Charge le lecteur SoundFont ; renvoie false (synthèse de secours) en cas d'échec. */
  async prepareSounds(onProgress) {
    try {
      await this.soundfont.load(onProgress);
    } catch (err) {
      console.warn('Lecteur SoundFont indisponible, synthèse utilisée :', err?.message ?? err);
      return false;
    }
    this.soundfont.setup(this.sf.channels);
    this.restoreState(this.transport.seconds, Tone.now(), this.playing);
    return true;
  }

  /**
   * Renvoie au synthé l'état du morceau à la position `pos` (échelle du transport) :
   * contrôleurs (volume, pédale, bend…) et, si `notes`, les notes tenues à cet instant.
   * @param at instant (horloge AudioContext) où la lecture reprend à `pos`
   */
  restoreState(pos, at = Tone.now(), notes = false) {
    if (!this.soundfontOn) return;
    // Après les messages déjà en file (dont la pédale relevée par silence()).
    const when = Math.max(at, Tone.now(), this.rawContext.currentTime, (this.soundfont.queuedUntil ?? 0) + 0.002) + 0.003;
    // État à l'instant où il arrive, et non à `pos` : les réglages joués entre les deux
    // seraient sinon écrasés par l'ancienne valeur, jusqu'au réglage suivant.
    const msgs = controllerStateAt(this.sf.frames, pos + Math.max(0, when - at) + 1e-4);
    if (notes && !this.listenOriginal) msgs.push(...notesSoundingAt(this.sf.frames, pos));
    if (!msgs.length) return;
    this.soundfont.send(msgs, when);
  }

  /** Fait entendre une note, hors de la lecture (éditeur de notes). */
  async audition(track, t, midi, velocity = 0.7) {
    if (this.playing) return;
    await Tone.start();
    if (this.soundfont.ready && this.useSamples) {
      const channel = t.percussion ? 9 : this.sf?.channels.find((c) => c.track === track)?.channel;
      if (channel === undefined) return;
      const v = Math.max(1, Math.round(velocity * 127));
      this.soundfont.send([['on', channel, midi, v, track]]);
      setTimeout(() => this.soundfont.send([['off', channel, midi]]), 350);
    } else if (!t.percussion) this.synth.triggerAttackRelease(Tone.Frequency(midi, 'midi').toFrequency(), 0.3, undefined, velocity * 0.7);
  }

  /** Débloque le contexte audio : à appeler pendant le geste de l'utilisateur. */
  unlock() {
    return Tone.start();
  }

  async play() {
    await Tone.start();
    await this.soundfont.calibrate();
    this.seekTarget = null;
    // Les notes tenues reprennent à l'instant exact où le transport repart, pas avant.
    const at = Tone.now() + 0.05;
    this.transport.start(at);
    this.restoreState(this.transport.seconds, at, true);
    this.playing = true;
  }

  pause() {
    this.seekTarget = null;
    // On repart de ce qui a réellement été entendu (et non de l'horloge en avance de Tone).
    const t = this.currentTime();
    this.transport.pause();
    this.transport.seconds = Math.max(0, t + this.lead);
    this.playing = false;
  }

  /** Saute à l'instant musical t (secondes), en lecture comme en pause. */
  seek(t) {
    // Les ticks de l'ancienne position encore à émettre sont tous antérieurs à cet instant.
    const gate = Tone.now();
    const pos = Math.max(0, t + this.lead);
    const started = this.transport.state === 'started';
    this.cutAt = gate;
    this.transport.seconds = pos;
    // En lecture, Tone saute au tick suivant (instant transmis par l'événement stop).
    const at = Math.max(gate, this.cutAt);
    this.lastDrum.clear();
    this.soundfont.silence(false, at);
    // En pause, play() renverra l'état (et les notes tenues) au moment de repartir.
    if (started) this.restoreState(pos, at, true);
    // Le saut ne s'entend qu'après l'avance de programmation et la latence de sortie :
    // d'ici là, l'image (calée sur le son) montre encore l'ancienne position.
    this.seekTarget = started ? { t: pos - this.lead, at } : null;
  }

  /**
   * Position visée par le dernier saut tant qu'il n'est pas encore entendu, sinon null.
   * Pour l'interface (barre de lecture, sauts successifs au clavier), pas pour l'image.
   */
  pendingSeek() {
    const s = this.seekTarget;
    if (!s) return null;
    if (this.transport.state !== 'started' || this.audibleClock() >= s.at) {
      this.seekTarget = null;
      return null;
    }
    return s.t;
  }

  /** Position pour l'interface : cible d'un saut en cours, sinon ce qui s'entend. */
  position() {
    return this.pendingSeek() ?? this.currentTime();
  }

  stop() {
    this.seekTarget = null;
    this.transport.stop();
    this.transport.seconds = 0;
    this.playing = false;
  }

  /**
   * Instant (horloge AudioContext) actuellement entendu dans les haut-parleurs.
   * Attention : transport.seconds correspond à currentTime + lookAhead (≈ 0,1 s d'avance),
   * et le son met encore outputLatency à sortir (bien plus en Bluetooth).
   */
  audibleContextTime() {
    const ctx = this.rawContext;
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
      // Échantillon en cours de sortie, extrapolé jusqu'à maintenant (plus fluide que currentTime).
      return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    }
    return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
  }

  /** Avance (s) de l'horloge de programmation sur le son entendu, pour information. */
  compensation() {
    return Tone.now() - this.audibleContextTime();
  }

  /**
   * Flux audio du mixage, pour l'enregistrement vidéo. Pendant l'enregistrement,
   * le son est capté à la source (sans latence de sortie) : l'image doit suivre
   * l'horloge de rendu audio et non ce qui sort des haut-parleurs.
   */
  startCapture() {
    this.captureDest ??= this.rawContext.createMediaStreamDestination();
    Tone.getDestination().connect(this.captureDest);
    this.recording = true;
    return this.captureDest.stream;
  }

  stopCapture() {
    if (this.captureDest) Tone.getDestination().disconnect(this.captureDest);
    this.recording = false;
  }

  /** Temps musical (secondes) tel qu'il est entendu : négatif pendant la pré-roll. */
  currentTime() {
    if (this.transport.state !== 'started') return this.transport.seconds - this.lead;
    return this.transport.getSecondsAtTime(this.audibleClock()) - this.lead;
  }

  /** Instant (horloge AudioContext) que l'image doit montrer. */
  audibleClock() {
    return this.recording ? this.rawContext.currentTime : this.audibleContextTime() - this.manualOffset;
  }
}
