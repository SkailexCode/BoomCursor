/**
 * BoomCursor — audio/audio.js
 * -------------------------------------------------------------
 * Tout le son est synthétisé via la Web Audio API : zéro fichier
 * à charger, démarrage instantané, déployable partout.
 *
 * Contraintes navigateur : l'AudioContext doit être créé/repris
 * après une interaction utilisateur → `unlock()` est appelé sur le
 * premier clic/touche.
 */

export class AudioEngine {
  constructor({ volume = 0.65, muted = false } = {}) {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.pitch = 1; // multiplicateur de hauteur (Slow Motion : 0,4)
    this._streamDest = null; // destination MediaStream (export vidéo)
    this.volume = volume;
    this.muted = muted;
    this.enabled = true;
    this.activeLoops = new Set();
  }

  /** Crée (ou reprend) le contexte audio. À appeler sur un geste utilisateur. */
  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) {
          this.enabled = false;
          return;
        }
        this.ctx = new Ctx();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        this.master.connect(this.ctx.destination);
        // Hauteur globale pilotable (Slow Motion) : on enveloppe la
        // création d'oscillateurs, le detune est figé au start() avec
        // le facteur courant — un seul point de branchement pour tous
        // les sons synthétisés, sans toucher à chaque méthode.
        const origCreateOsc = this.ctx.createOscillator.bind(this.ctx);
        this.ctx.createOscillator = () => {
          const o = origCreateOsc();
          const origStart = o.start.bind(o);
          o.start = (when = 0) => {
            try {
              o.detune.setValueAtTime(
                1200 * Math.log2(Math.max(0.05, this.pitch || 1)),
                this.ctx.currentTime,
              );
            } catch {
              /* detune indisponible : hauteur inchangée */
            }
            return origStart(when);
          };
          return o;
        };
        this.noiseBuffer = this.#makeNoise(1.2);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.enabled = false;
    }
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /** Active/coupe le pitch baissé du Slow Motion (facteur ex. 0,4). */
  setSlowmoPitch(on, factor = 0.4) {
    this.pitch = on ? factor : 1;
  }

  /**
   * Destination MediaStream branchée sur le master : permet
   * d'enregistrer l'audio du jeu dans les exports vidéo
   * (MediaRecorder). Créée une seule fois, après unlock().
   */
  streamDestination() {
    if (!this.ctx || !this.master) return null;
    if (!this._streamDest) {
      try {
        this._streamDest = this.ctx.createMediaStreamDestination();
        this.master.connect(this._streamDest);
      } catch {
        return null;
      }
    }
    return this._streamDest;
  }

  /** Petit signal descendant à l'activation du Slow Motion. */
  slowmoCue() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, t);
    o.frequency.exponentialRampToValueAtTime(210, t + 0.32);
    this.#env(g, t, 0.006, 0.3, 0.14);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.36);
  }

  /** Saisie de dynamite : petit clic sec. */
  grabCue() {
    this.click();
  }

  /** Lancer de dynamite : whoosh bref. */
  throwCue() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(320, t);
    o.frequency.exponentialRampToValueAtTime(760, t + 0.12);
    this.#env(g, t, 0.004, 0.14, 0.1);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.16);
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = this.muted ? 0 : v;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
    if (m) this.stopAllLoops();
  }

  /* ------------------------------------------------------------ */
  /* Briques de synthèse                                          */
  /* ------------------------------------------------------------ */

  #makeNoise(seconds) {
    const rate = this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(1, Math.floor(rate * seconds), rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  #noiseSource() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    return src;
  }

  /** Petit utilitaire d'enveloppe percussive. */
  #env(gainNode, t0, attack, decay, peak = 1) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t0);
    g.setValueAtTime(0.0001, t0);
    g.exponentialRampToValueAtTime(Math.max(0.0001, peak), t0 + attack);
    g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  #ready() {
    if (!this.enabled || this.muted) return false;
    if (!this.ctx) this.unlock();
    return !!this.ctx && this.ctx.state === 'running';
  }

  /* ------------------------------------------------------------ */
  /* Sons UI                                                      */
  /* ------------------------------------------------------------ */

  click() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(520, t);
    o.frequency.exponentialRampToValueAtTime(720, t + 0.05);
    this.#env(g, t, 0.004, 0.07, 0.18);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.1);
  }

  hover() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1100, t);
    this.#env(g, t, 0.003, 0.04, 0.05);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.06);
  }

  /** File d'attente : petit blip dont la hauteur monte avec le remplissage. */
  queueTick(count = 0, need = 15) {
    if (!this.#ready()) return;
    const ratio = Math.max(0, Math.min(1, (count || 0) / Math.max(1, need || 15)));
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    const f0 = 420 * Math.pow(2, ratio * 0.9);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.18, t + 0.07);
    this.#env(g, t, 0.003, 0.09, count >= need ? 0.2 : 0.1);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.12);
  }

  /** Contact souple entre curseurs : petit thock feutré. */
  bump() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(75, t + 0.07);
    this.#env(g, t, 0.003, 0.08, 0.12);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.1);
  }

  error() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(200, t);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.16);
    this.#env(g, t, 0.005, 0.18, 0.16);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.24);
  }

  /* ------------------------------------------------------------ */
  /* Décompte TNT                                                 */
  /* ------------------------------------------------------------ */

  /** Bip du décompte. `pitch` monte quand l'explosion approche. */
  beep(step = 0, mega = false) {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    const base = mega
      ? [300, 360, 440][Math.min(step, 2)] || 360
      : [740, 880, 1040][Math.min(step, 2)] || 880;
    o.frequency.setValueAtTime(base, t);
    this.#env(g, t, 0.004, mega ? 0.18 : 0.1, mega ? 0.2 : 0.14);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + (mega ? 0.22 : 0.13));
  }

  /** Grésillement de mèche (très court, appelé à intervalle). */
  fuse() {
    if (!this.#ready()) return;
    const t = this.now;
    const src = this.#noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3200 + Math.random() * 1800;
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.002, 0.05, 0.075);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.08);
  }

  /* ------------------------------------------------------------ */
  /* Explosion                                                    */
  /* ------------------------------------------------------------ */

  /** BOOM : bruit filtré + sub bass + claquement. `power` = 0..1. */
  boom(power = 1) {
    if (!this.#ready()) return;
    const t = this.now;
    const p = Math.max(0.25, Math.min(1.4, power));

    // 1. corps du souffle
    const src = this.#noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400 * p, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 0.55);
    const g = this.ctx.createGain();
    this.#env(g, t, 0.006, 0.7 * p, 0.55 * p);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.9);

    // 2. sub bass
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(120 * p, t);
    sub.frequency.exponentialRampToValueAtTime(32, t + 0.45);
    const sg = this.ctx.createGain();
    this.#env(sg, t, 0.01, 0.55, 0.5 * p);
    sub.connect(sg).connect(this.master);
    sub.start(t);
    sub.stop(t + 0.7);

    // 3. claquement sec
    const crack = this.#noiseSource();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const cg = this.ctx.createGain();
    this.#env(cg, t, 0.001, 0.09, 0.28);
    crack.connect(hp).connect(cg).connect(this.master);
    crack.start(t);
    crack.stop(t + 0.14);
  }

  /* ------------------------------------------------------------ */
  /* Vent                                                         */
  /* ------------------------------------------------------------ */

  /**
   * Rafale de vent : bruit passe-bande qui monte puis retombe.
   * Renvoie un handle pour pouvoir couper le son si besoin.
   */
  wind(strength = 0.5, duration = 1.2) {
    if (!this.#ready()) return null;
    const t = this.now;
    const src = this.#noiseSource();
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(420, t);
    bp.frequency.linearRampToValueAtTime(500 + 1400 * strength, t + duration * 0.45);
    bp.frequency.linearRampToValueAtTime(380, t + duration);
    const g = this.ctx.createGain();
    const peak = 0.05 + 0.12 * strength;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.min(0.3, duration * 0.3));
    g.gain.linearRampToValueAtTime(0.0001, t + duration);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.05);

    const handle = { src, g, t0: t, duration };
    this.activeLoops.add(handle);
    src.onended = () => this.activeLoops.delete(handle);
    return handle;
  }

  stopAllLoops() {
    for (const h of this.activeLoops) {
      try {
        h.g.gain.cancelScheduledValues(this.now);
        h.g.gain.setTargetAtTime(0.0001, this.now, 0.05);
        h.src.stop(this.now + 0.2);
      } catch {
        /* déjà arrêté */
      }
    }
    this.activeLoops.clear();
    this.chargeOff();
    this.vortexOff();
  }

  /* ------------------------------------------------------------ */
  /* Événements de partie                                         */
  /* ------------------------------------------------------------ */

  /** Élimination (du joueur ou d'un bot). */
  elimination(isSelf = false) {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(300, t + 0.5);
    o.type = isSelf ? 'sawtooth' : 'triangle';
    o.frequency.setValueAtTime(isSelf ? 320 : 520, t);
    o.frequency.exponentialRampToValueAtTime(isSelf ? 52 : 140, t + 0.5);
    this.#env(g, t, 0.008, 0.52, isSelf ? 0.3 : 0.13);
    o.connect(lp).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.62);
  }

  /** Petit "tick" d'ambiance / dernier survivant. */
  tick() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1320, t);
    this.#env(g, t, 0.002, 0.05, 0.06);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.07);
  }

  /** Grande nouvelle (nouvelle vague de TNT, zone qui accélère). */
  alert() {
    if (!this.#ready()) return;
    const t = this.now;
    [0, 0.1].forEach((off, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(i === 0 ? 620 : 830, t + off);
      this.#env(g, t + off, 0.005, 0.12, 0.1);
      o.connect(g).connect(this.master);
      o.start(t + off);
      o.stop(t + off + 0.16);
    });
  }

  /** Victoire : petit arpège. */
  win() {
    if (!this.#ready()) return;
    const t = this.now;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t + i * 0.1);
      this.#env(g, t + i * 0.1, 0.01, 0.3, 0.16);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.1);
      o.stop(t + i * 0.1 + 0.4);
    });
  }

  /** Défaite : deux notes descendantes. */
  lose() {
    if (!this.#ready()) return;
    const t = this.now;
    [392, 261.6].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t + i * 0.16);
      this.#env(g, t + i * 0.16, 0.01, 0.34, 0.15);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.16);
      o.stop(t + i * 0.16 + 0.44);
    });
  }

  /** Compte à rebours de lancement (3-2-1-GO). */
  launch(step) {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(step >= 3 ? 1046 : 620, t);
    this.#env(g, t, 0.004, step >= 3 ? 0.22 : 0.1, 0.16);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.3);
  }

  /* ------------------------------------------------------------ */
  /* Game feel (dash, frôlement, bonus)                           */
  /* ------------------------------------------------------------ */

  /** Dash : souffle descendant + petit claquement. */
  dash() {
    if (!this.#ready()) return;
    const t = this.now;
    const src = this.#noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + 0.22);
    const g = this.ctx.createGain();
    this.#env(g, t, 0.004, 0.22, 0.16);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.26);

    const o = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(720, t);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.12);
    this.#env(og, t, 0.003, 0.1, 0.09);
    o.connect(og).connect(this.master);
    o.start(t);
    o.stop(t + 0.14);
  }

  /** Cooldown de dash encore chaud. */
  denied() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(180, t);
    this.#env(g, t, 0.003, 0.07, 0.07);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.09);
  }

  /** Frôlement réussi : blip cristallin qui monte avec le combo. */
  nearMiss(combo = 1) {
    if (!this.#ready()) return;
    const t = this.now;
    const base = 880 * Math.pow(1.12, Math.min(combo - 1, 7));
    [0, 0.06].forEach((off, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(base * (i === 0 ? 1 : 1.5), t + off);
      this.#env(g, t + off, 0.003, i === 0 ? 0.09 : 0.13, 0.1);
      o.connect(g).connect(this.master);
      o.start(t + off);
      o.stop(t + off + 0.16);
    });
  }

  /** Ramassage d'un bonus. */
  pickup(kind = 'shield') {
    if (!this.#ready()) return;
    const t = this.now;
    const notes = kind === 'shield' ? [523.25, 783.99] : [659.25, 987.77];
    notes.forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t + i * 0.07);
      this.#env(g, t + i * 0.07, 0.005, 0.16, 0.12);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.07);
      o.stop(t + i * 0.07 + 0.2);
    });
  }

  /** Bouclier qui encaisse : verre + note qui tombe. */
  shieldBreak() {
    if (!this.#ready()) return;
    const t = this.now;
    const src = this.#noiseSource();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.002, 0.28, 0.22);
    src.connect(hp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.32);

    const o = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, t);
    o.frequency.exponentialRampToValueAtTime(320, t + 0.3);
    this.#env(og, t, 0.004, 0.3, 0.14);
    o.connect(og).connect(this.master);
    o.start(t);
    o.stop(t + 0.34);
  }

  /* ------------------------------------------------------------ */
  /* Progression (niveau, défi, victoire)                         */
  /* ------------------------------------------------------------ */

  /** Montée de niveau : arpège montant + scintillement. */
  levelUp() {
    if (!this.#ready()) return;
    const t = this.now;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t + i * 0.075);
      this.#env(g, t + i * 0.075, 0.008, 0.34, 0.14);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.075);
      o.stop(t + i * 0.075 + 0.44);
    });
  }

  /** Défi accompli : trois notes pétillantes. */
  challenge() {
    if (!this.#ready()) return;
    const t = this.now;
    [783.99, 1046.5, 1318.5].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, t + i * 0.09);
      this.#env(g, t + i * 0.09, 0.006, 0.2, 0.1);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.09);
      o.stop(t + i * 0.09 + 0.26);
    });
  }

  /** Alerte grave (méga-bombe, événement d'arène). */
  megaAlert() {
    if (!this.#ready()) return;
    const t = this.now;
    [0, 0.18, 0.36].forEach((off, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(i % 2 ? 70 : 92, t + off);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700;
      this.#env(g, t + off, 0.01, 0.16, 0.14);
      o.connect(lp).connect(g).connect(this.master);
      o.start(t + off);
      o.stop(t + off + 0.2);
    });
  }

  /* ------------------------------------------------------------ */
  /* Tension de zone (bourdon continu)                            */
  /* ------------------------------------------------------------ */

  startTension() {
    if (!this.#ready() || this._tension) return;
    const t = this.now;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(52, t);
    lp.type = 'lowpass';
    lp.frequency.value = 400;
    gain.gain.setValueAtTime(0.0001, t);
    osc.connect(lp).connect(gain).connect(this.master);
    osc.start(t);
    this._tension = { osc, gain };
  }

  /** Impulsion chargée : oscillateur qui monte avec la charge. */
  chargeOn() {
    if (!this.#ready() || this._charge) return;
    const t = this.now;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, t);
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.setTargetAtTime(0.035, t, 0.06);
    osc.connect(lp).connect(gain).connect(this.master);
    osc.start(t);
    this._charge = { osc, gain };
  }

  /** ratio 0→1 pendant la charge ; null = arrêt propre. */
  setCharge(ratio) {
    if (ratio === null || ratio === undefined) {
      this.chargeOff();
      return;
    }
    if (!this._charge) this.chargeOn();
    if (!this._charge || !this.ctx) return;
    const t = this.now;
    const r = Math.max(0, Math.min(1, ratio));
    this._charge.osc.frequency.setTargetAtTime(110 + r * 540, t, 0.05);
    this._charge.gain.gain.setTargetAtTime(0.035 + r * 0.045, t, 0.08);
  }

  chargeOff() {
    if (!this._charge || !this.ctx) {
      this._charge = null;
      return;
    }
    const { osc, gain } = this._charge;
    this._charge = null;
    const t = this.now;
    try {
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(0.0001, t, 0.05);
      osc.frequency.setTargetAtTime(90, t, 0.06);
      osc.stop(t + 0.3);
    } catch {
      /* déjà arrêté */
    }
  }

  /** Relâchement chargé : coup de vent grave, proportionnel à la charge. */
  chargeRelease(ratio = 0) {
    this.chargeOff();
    if (!this.#ready()) return;
    const t = this.now;
    const r = Math.max(0, Math.min(1, ratio));
    const src = this.#noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(900 + r * 2200, t);
    bp.frequency.exponentialRampToValueAtTime(320, t + 0.28);
    const g = this.ctx.createGain();
    this.#env(g, t, 0.004, 0.2 + r * 0.14, 0.12 + r * 0.14);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.4);
  }

  /** Frôlement franc : whoosh aigu + blip qui monte avec le combo. */
  graze(combo = 1) {
    if (!this.#ready()) return;
    const t = this.now;
    const src = this.#noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(3400, t + 0.12);
    const g = this.ctx.createGain();
    this.#env(g, t, 0.003, 0.12, 0.13);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.16);
    const o = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(660 * Math.pow(1.12, Math.min(combo - 1, 7)), t);
    this.#env(og, t, 0.003, 0.1, 0.08);
    o.connect(og).connect(this.master);
    o.start(t);
    o.stop(t + 0.13);
  }

  /** Pose de mine : double blip carré. */
  minePlace() {
    if (!this.#ready()) return;
    const t = this.now;
    [0, 0.07].forEach((off, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(i === 0 ? 330 : 495, t + off);
      this.#env(g, t + off, 0.003, 0.07, 0.07);
      o.connect(g).connect(this.master);
      o.start(t + off);
      o.stop(t + off + 0.09);
    });
  }

  /** Bip d'approche de mine (step 0 loin → 2 proche). */
  mineBeep(step = 0) {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(760 + step * 260, t);
    this.#env(g, t, 0.002, 0.06, 0.09);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.08);
  }

  /** Vortex : nappe grave pendant la canalisation. */
  vortexOn() {
    if (!this.#ready() || this._vortex) return;
    const t = this.now;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(64, t);
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.setTargetAtTime(0.06, t, 0.15);
    osc.connect(lp).connect(gain).connect(this.master);
    osc.start(t);
    this._vortex = { osc, gain };
  }

  vortexOff() {
    if (!this._vortex || !this.ctx) {
      this._vortex = null;
      return;
    }
    const { osc, gain } = this._vortex;
    this._vortex = null;
    const t = this.now;
    try {
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(0.0001, t, 0.08);
      osc.stop(t + 0.35);
    } catch {
      /* déjà arrêté */
    }
  }

  /** 0 → calme, 1 → la zone va craquer. */
  setTension(v) {
    if (!this._tension || !this.ctx) return;
    const t = this.now;
    const k = Math.max(0, Math.min(1, v));
    this._tension.gain.gain.setTargetAtTime(0.0001 + k * 0.055, t, 0.25);
    this._tension.osc.frequency.setTargetAtTime(52 + k * 34, t, 0.4);
  }

  stopTension() {
    if (!this._tension || !this.ctx) return;
    const { osc, gain } = this._tension;
    const t = this.now;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0.0001, t, 0.12);
    try {
      osc.stop(t + 0.5);
    } catch {
      /* déjà arrêté */
    }
    this._tension = null;
  }

  /* ------------------------------------------------------------ */
  /* Modales                                                      */
  /* ------------------------------------------------------------ */

  uiOpen() {
    if (!this.#ready()) return;
    const t = this.now;
    [0, 0.05].forEach((off, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(i === 0 ? 420 : 630, t + off);
      this.#env(g, t + off, 0.004, 0.1, 0.08);
      o.connect(g).connect(this.master);
      o.start(t + off);
      o.stop(t + off + 0.14);
    });
  }

  uiClose() {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(560, t);
    o.frequency.exponentialRampToValueAtTime(300, t + 0.1);
    this.#env(g, t, 0.004, 0.1, 0.08);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.14);
  }
}
