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
  beep(step = 0) {
    if (!this.#ready()) return;
    const t = this.now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    const base = [740, 880, 1040][Math.min(step, 2)] || 880;
    o.frequency.setValueAtTime(base, t);
    this.#env(g, t, 0.004, 0.1, 0.14);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.13);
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
}
