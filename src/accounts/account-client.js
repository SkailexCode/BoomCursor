/**
 * Client HTTP des comptes (same-origin avec le Worker Cloudflare).
 * Aucun token n'est lisible depuis ce module : la session est un cookie
 * HttpOnly. Les réponses HTML des hébergeurs statiques sont traitées comme
 * « comptes non disponibles », sans interrompre le jeu.
 */

export class AccountClient {
  constructor({ fetchImpl = null, onChange = null } = {}) {
    this.fetchImpl = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.onChange = onChange;
    this.state = {
      enabled: false,
      authenticated: false,
      profile: null,
      loading: true,
      error: null,
    };
  }

  #set(patch) {
    this.state = { ...this.state, ...patch };
    this.onChange?.(this.state);
    return this.state;
  }

  async #request(path, options = {}) {
    const response = await this.fetchImpl(path, {
      credentials: 'same-origin',
      ...options,
      headers: {
        accept: 'application/json',
        ...(options.headers || {}),
      },
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      const error = new Error('Comptes indisponibles sur cet hébergeur');
      error.code = 'ACCOUNTS_UNAVAILABLE';
      throw error;
    }
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data?.error || `Erreur compte (${response.status})`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  /** Recharge la session ; ne lève jamais pour un hébergeur statique. */
  async refresh() {
    try {
      const data = await this.#request('/api/auth/me', { cache: 'no-store' });
      return this.#set({
        enabled: !!data.enabled,
        authenticated: !!data.authenticated,
        profile: data.authenticated ? data.profile || null : null,
        loading: false,
        error: null,
      });
    } catch (error) {
      return this.#set({
        enabled: false,
        authenticated: false,
        profile: null,
        loading: false,
        error: error?.code === 'ACCOUNTS_UNAVAILABLE' ? null : 'Impossible de vérifier le compte.',
      });
    }
  }

  login(returnTo = '/') {
    if (!this.state.enabled)
      throw new Error('Les comptes ne sont pas configurés sur cet hébergeur.');
    const target = `/api/auth/discord?returnTo=${encodeURIComponent(returnTo)}`;
    window.location.assign(target);
  }

  async logout() {
    await this.#request('/api/auth/logout', { method: 'POST' });
    return this.refresh();
  }

  async saveProfile(profile) {
    const data = await this.#request('/api/account/profile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(profile || {}),
    });
    this.#set({ authenticated: true, profile: data.profile || null, error: null });
    return data.profile;
  }

  /** Statistiques cumulées + derniers matchs du joueur. */
  async loadStats() {
    const data = await this.#request('/api/stats', { cache: 'no-store' });
    return data?.stats || null;
  }

  /** Classement (top 100 par victoires). Public. */
  async loadLeaderboard() {
    const data = await this.#request('/api/leaderboard', { cache: 'no-store' });
    return Array.isArray(data?.leaderboard) ? data.leaderboard : [];
  }
}
