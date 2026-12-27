/**
 * Petit contrôleur DOM du tiroir « Compte ».
 * Le profil local reste la source de jeu ; le profil cloud ne sert qu'à le
 * restaurer ou à le synchroniser explicitement avec le bouton Enregistrer.
 */

export class AccountUI {
  constructor({ client, applyProfile = null, getProfile = null, toast = null } = {}) {
    this.client = client;
    this.applyProfile = applyProfile;
    this.getProfile = getProfile;
    this.toast = toast;
    this.appliedRemoteProfile = false;
    this.callbackStatus = null;
    this.statusEl = document.getElementById('account-status');
    this.guestEl = document.getElementById('account-guest');
    this.memberEl = document.getElementById('account-member');
    this.loginButton = document.getElementById('btn-discord-login');
    this.saveButton = document.getElementById('btn-account-save');
    this.logoutButton = document.getElementById('btn-account-logout');
    this.pseudoInput = document.getElementById('account-pseudo');
    this.usernameEl = document.getElementById('account-username');
    this.avatarEl = document.getElementById('account-avatar');
    this.noteEl = document.getElementById('account-note');
    this.errorEl = document.getElementById('account-error');
  }

  init() {
    this.client.onChange = (state) => this.render(state);
    this.loginButton?.addEventListener('click', () => {
      this.clearError();
      try {
        const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        this.client.login(returnTo);
      } catch (error) {
        this.showError(error?.message || 'Connexion indisponible.');
      }
    });
    this.saveButton?.addEventListener('click', () => this.save());
    this.logoutButton?.addEventListener('click', () => this.logout());
    this.pseudoInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.save();
      }
    });

    try {
      const url = new URL(window.location.href);
      this.callbackStatus = url.searchParams.get('account');
      if (this.callbackStatus) {
        url.searchParams.delete('account');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      /* noop */
    }
    this.render(this.client.state);
  }

  clearError() {
    if (this.errorEl) {
      this.errorEl.hidden = true;
      this.errorEl.textContent = '';
    }
  }

  showError(message) {
    if (!this.errorEl) return;
    this.errorEl.textContent = message;
    this.errorEl.hidden = false;
  }

  render(state) {
    const authenticated = !!state.authenticated && !!state.profile;
    if (this.statusEl) {
      this.statusEl.textContent = state.loading
        ? 'Vérification du compte…'
        : authenticated
          ? 'Compte Discord connecté'
          : state.enabled
            ? 'Tu joues en invité'
            : 'Comptes non configurés sur cet hébergeur';
    }
    if (this.guestEl) this.guestEl.hidden = authenticated || state.loading;
    if (this.memberEl) this.memberEl.hidden = !authenticated;
    if (this.loginButton) this.loginButton.disabled = !state.enabled || state.loading;
    if (this.saveButton) this.saveButton.disabled = !authenticated;
    if (this.logoutButton) this.logoutButton.disabled = !authenticated;
    if (this.noteEl) {
      this.noteEl.textContent = state.enabled
        ? 'Le pseudo et le style sont synchronisés uniquement quand tu cliques sur Enregistrer. Les parties restent jouables sans compte.'
        : 'Tu peux jouer en invité. Sur Cloudflare, configure Discord et D1 pour activer la synchronisation du profil.';
    }
    if (authenticated) {
      const profile = state.profile;
      if (this.usernameEl)
        this.usernameEl.textContent = profile.username || profile.name || 'Curseur';
      if (this.avatarEl)
        this.avatarEl.textContent =
          (profile.username || profile.name || '?').trim().charAt(0).toUpperCase() || '?';
      if (this.pseudoInput && document.activeElement !== this.pseudoInput)
        this.pseudoInput.value = profile.name || '';
      if (!this.appliedRemoteProfile) {
        this.appliedRemoteProfile = true;
        this.applyProfile?.(profile);
      }
    }
    if (!state.loading && this.callbackStatus) {
      const status = this.callbackStatus;
      this.callbackStatus = null;
      if (status === 'connected' && authenticated) this.toast?.('Compte Discord connecté', 'info');
      if (status === 'error')
        this.showError('La connexion Discord a échoué. Réessaie ou continue en invité.');
    }
  }

  async save() {
    if (!this.client.state.authenticated) return;
    this.clearError();
    if (this.saveButton) this.saveButton.disabled = true;
    try {
      const current = this.getProfile?.() || {};
      const profile = await this.client.saveProfile({
        ...current,
        name: this.pseudoInput?.value?.trim() || current.name || 'Curseur',
      });
      if (profile) this.applyProfile?.(profile);
      this.toast?.('Profil enregistré sur ton compte', 'info');
    } catch (error) {
      this.showError(error?.message || 'Enregistrement impossible.');
    } finally {
      this.render(this.client.state);
    }
  }

  async logout() {
    this.clearError();
    if (this.logoutButton) this.logoutButton.disabled = true;
    try {
      await this.client.logout();
      this.appliedRemoteProfile = false;
      this.toast?.('Déconnecté — ton profil local est conservé', 'info');
    } catch (error) {
      this.showError(error?.message || 'Déconnexion impossible.');
    } finally {
      this.render(this.client.state);
    }
  }
}
