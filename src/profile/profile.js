/**
 * BoomCursor — profile/profile.js
 * -------------------------------------------------------------
 * Profil local minimal : pseudo et équipement (curseur, traînée,
 * forme, explosion). Il n'y a plus de progression chiffrée : tout
 * l'équipement est disponible, le profil ne fait que mémoriser le
 * choix du joueur sur cet appareil.
 *
 * Aucune dépendance au DOM ici : le profil ne sait pas qu'une UI existe.
 */

import { readJSON, writeJSON } from '../utils/storage.js';
import { CONFIG } from '../config.js';

const STORAGE_KEY = 'boomcursor.profile.v3';
const LEGACY_KEYS = ['boomcursor.profile.v2', 'boomcursor.profile.v1'];
const SCHEMA = 3;

function emptyState() {
  return {
    schema: SCHEMA,
    pseudo: '',
    skin: 'orange',
    trail: 'fade',
    form: 'arrow',
    blast: 'classic',
  };
}

export class Profile {
  constructor(raw = null) {
    this.data = { ...emptyState(), ...(raw || {}) };
    this.data.schema = SCHEMA;
    this.listeners = new Set();
    // Progression compte (stats serveur) : null = invité ou compte non chargé.
    this.stats = null;
  }

  /** Stocke les statistiques du compte (vient de /api/stats). */
  setStats(stats) {
    this.stats = stats && typeof stats === 'object' ? stats : null;
  }

  /** Un défi est validé si la stats correspondante atteint le seuil. */
  defiValide(defi) {
    if (!defi || !this.stats) return false;
    const valeur = Number(this.stats[defi.stat]) || 0;
    return valeur >= Number(defi.seuil);
  }

  /** Charge depuis le stockage (+ récupération de l'ancien format). */
  static load() {
    let raw = readJSON(STORAGE_KEY, null);
    if (!raw) {
      for (const key of LEGACY_KEYS) {
        const legacy = readJSON(key, null);
        if (legacy) {
          raw = {
            pseudo: legacy.pseudo,
            skin: legacy.skin,
            trail: legacy.trail,
            form: legacy.form,
            blast: legacy.blast,
          };
          break;
        }
      }
    }
    return new Profile(raw);
  }

  save() {
    writeJSON(STORAGE_KEY, this.data);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #emit() {
    this.save();
    for (const fn of this.listeners) fn(this);
  }

  /* ---------------- accès rapides ---------------- */

  get pseudo() {
    return this.data.pseudo;
  }

  set pseudo(v) {
    this.data.pseudo = String(v || '').slice(0, 12);
    this.#emit();
  }

  get skin() {
    return this.data.skin;
  }

  set skin(v) {
    this.data.skin = v;
    this.#emit();
  }

  get trail() {
    return this.data.trail;
  }

  set trail(v) {
    this.data.trail = v;
    this.#emit();
  }

  get form() {
    return this.data.form;
  }

  set form(v) {
    this.data.form = v;
    this.#emit();
  }

  get blast() {
    return this.data.blast;
  }

  set blast(v) {
    this.data.blast = v;
    this.#emit();
  }

  /* ---------------- collection ---------------- */

  /** État d'un item : équipé + verrouillage (skin à débloquer). */
  itemState(type, item) {
    const equipped =
      (type === 'skin' && this.data.skin === item.id) ||
      (type === 'trail' && this.data.trail === item.id) ||
      (type === 'form' && this.data.form === item.id) ||
      (type === 'blast' && this.data.blast === item.id);
    let locked = false;
    if (type === 'skin' && item.unlock) {
      const defi = CONFIG.progression.defis.find((d) => d.id === item.unlock);
      locked = defi ? !this.defiValide(defi) : false;
    }
    return { equipped, owned: true, locked };
  }

  /** Équipe un item de collection (refuse les skins encore verrouillés). */
  selectItem(type, item) {
    if (type === 'skin' && item.unlock) {
      const defi = CONFIG.progression.defis.find((d) => d.id === item.unlock);
      if (defi && !this.defiValide(defi)) return { ok: false, locked: true };
    }
    if (type === 'skin') this.data.skin = item.id;
    else if (type === 'trail') this.data.trail = item.id;
    else if (type === 'form') this.data.form = item.id;
    else if (type === 'blast') this.data.blast = item.id;
    else return { ok: false };
    this.#emit();
    return { ok: true };
  }

  /** Résumé texte d'une partie (bouton « copier »). */
  shareText(result) {
    if (!result) return '';
    const name = this.data.pseudo || 'Curseur';
    const rank =
      result.rank && result.total ? `rang #${result.rank}/${result.total}` : 'partie en cours';
    const time = `${Math.floor(result.survived || 0)} s`;
    return `${name} · BoomCursor — ${rank} · ${time} · ${result.kills || 0} KO`;
  }
}
