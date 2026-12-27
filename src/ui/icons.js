/**
 * BoomCursor — ui/icons.js
 * Icônes SVG inline (aucun asset externe : indispensable pour un
 * déploiement statique et pour l'aperçu en iframe).
 * Chaque icône hérite de la couleur du texte via `currentColor`.
 */

const svg = (paths, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${paths}</svg>`;

export const ICONS = {
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6v.6"/>'),
  palette: svg(
    '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-1.8 0-1-.7-1.6-.7-2.4 0-.8.6-1.3 1.5-1.3H17a4 4 0 0 0 4-4c0-4.4-4-8.5-9-8.5Z"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.6" r="1"/><circle cx="16" cy="9.6" r="1"/>',
  ),
  gear: svg(
    '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M4.5 12H2.1M21.9 12h-2.4M6.4 6.4 4.7 4.7M19.3 19.3l-1.7-1.7M17.6 6.4l1.7-1.7M4.7 19.3l1.7-1.7"/>',
  ),
  users: svg(
    '<circle cx="9" cy="8.5" r="3.4"/><path d="M2.6 20c0-3.3 2.9-5.6 6.4-5.6s6.4 2.3 6.4 5.6"/><path d="M16.4 5.4a3.4 3.4 0 0 1 0 6.5"/><path d="M18 14.7c2.2.6 3.7 2.3 3.7 4.6"/>',
  ),
  play: svg('<path d="M7.5 4.8 19 12 7.5 19.2Z" fill="currentColor" stroke-width="2.4"/>'),
  moon: svg('<path d="M20.4 14.6A8.6 8.6 0 0 1 9.4 3.6a8.7 8.7 0 1 0 11 11Z"/>'),
  sun: svg(
    '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M4.2 12H2M22 12h-2.2M6.3 6.3 4.8 4.8M19.2 19.2l-1.5-1.5M17.7 6.3l1.5-1.5M4.8 19.2l1.5-1.5"/>',
  ),
  target: svg(
    '<circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="0.9" fill="currentColor"/>',
  ),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  sound: svg(
    '<path d="M4 9.5h3.2L12 5.6v12.8L7.2 14.5H4z"/><path d="M15.6 9a4.4 4.4 0 0 1 0 6"/><path d="M18.2 6.6a7.8 7.8 0 0 1 0 10.8"/>',
  ),
  mute: svg(
    '<path d="M4 9.5h3.2L12 5.6v12.8L7.2 14.5H4z"/><path d="M16 9.6l4.2 4.8M20.2 9.6 16 14.4"/>',
  ),
  pause: svg('<path d="M9 5v14M15 5v14" stroke-width="3.2"/>'),
  home: svg('<path d="M4 10.5 12 4l8 6.5V20h-5v-5.4H9V20H4z"/>'),
  replay: svg('<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.4h-4.4"/>'),
  link: svg(
    '<path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.3-2.3a4 4 0 0 0-5.7-5.7L11.4 6.9"/><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.3 2.3a4 4 0 0 0 5.7 5.7l1.4-1.4"/>',
  ),
  check: svg('<path d="M4.5 12.6 9.6 18 19.5 6.6"/>'),
  wind: svg(
    '<path d="M3 8.4h9.6a2.6 2.6 0 1 0-2.6-2.6"/><path d="M3 15.6h12.4a2.6 2.6 0 1 1-2.6 2.6"/><path d="M3 12h6.4"/>',
  ),
  bomb: svg(
    '<circle cx="10.5" cy="14" r="6.4"/><path d="M14.4 8.4 17 5.6"/><path d="M15.6 4.2 18 2.6"/><path d="M19.4 3.6l.9-1.2"/>',
  ),
  zone: svg(
    '<circle cx="12" cy="12" r="9" stroke-dasharray="3 3.5"/><circle cx="12" cy="12" r="3.4"/>',
  ),
  mouse: svg('<rect x="6.6" y="2.6" width="10.8" height="18.8" rx="5.4"/><path d="M12 6.6v3.6"/>'),
  spark: svg(
    '<path d="M12 2.8l2.1 5.9 5.9 2.1-5.9 2.1L12 18.8l-2.1-5.9L4 10.8l5.9-2.1Z" fill="currentColor" stroke-width="1.2"/>',
  ),
  bolt: svg(
    '<path d="M13.4 2.6 6 13.4h4.6L9.4 21.4 18 10.2h-4.9z" fill="currentColor" stroke-width="1.6"/>',
  ),
  shield: svg('<path d="M12 3.2 19.4 6v6.2c0 4-3 7-7.4 8.6C7.6 19.2 4.6 16.2 4.6 12.2V6z"/>'),
  flame: svg(
    '<path d="M12 3.2c3.4 3.2 5.6 5.8 5.6 9a5.6 5.6 0 1 1-11.2 0c0-1.7.7-2.8 1.7-4 .3 1 .9 1.7 1.6 2 .1-2.6 1-4.6 2.3-7Z"/>',
  ),
  trophy: svg(
    '<path d="M8 4h8v4.4a4 4 0 0 1-8 0z"/><path d="M8 5.4H5.4v1.8A3 3 0 0 0 8.4 10"/><path d="M16 5.4h2.6v1.8A3 3 0 0 1 15.6 10"/><path d="M12 12.6V16"/><path d="M8.6 20h6.8"/><path d="M9.8 16h4.4l.6 4H9.2z"/>',
  ),
  coin: svg(
    '<circle cx="12" cy="12" r="8.4"/><path d="M9.4 15.2c.6.8 1.6 1.2 2.6 1.2 1.5 0 2.6-.8 2.6-2 0-1.3-1.1-1.8-2.6-2.1-1.4-.3-2.4-.8-2.4-1.9 0-1.1 1-1.8 2.4-1.8 1 0 1.9.4 2.4 1.1"/><path d="M12 7.6v1.2M12 16.4v1.2" stroke-width="1.6"/>',
  ),
  lock: svg(
    '<rect x="4.6" y="10.4" width="14.8" height="10.2" rx="2.6"/><path d="M8.4 10.4V8.2a3.6 3.6 0 0 1 7.2 0v2.2"/>',
  ),
  copy: svg(
    '<rect x="9" y="9" width="11" height="11" rx="2.4"/><path d="M15 5.6H6.4A2 2 0 0 0 4.4 7.6V16"/>',
  ),
};

/** Injecte les icônes dans tous les éléments `[data-icon]` du document. */
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.getAttribute('data-icon');
    if (!name || el.dataset.iconDone === '1') return;
    const markup = ICONS[name];
    if (!markup) return;
    el.innerHTML = markup;
    el.dataset.iconDone = '1';
  });
}

/** Renvoie le markup d'une icône (pour l'injection dynamique). */
export function iconMarkup(name) {
  return ICONS[name] || '';
}

/** Remplace le contenu d'un [data-icon] par une autre icône. */
export function setIcon(el, name) {
  if (!el) return;
  el.innerHTML = ICONS[name] || '';
  el.dataset.icon = name;
  el.dataset.iconDone = '1';
}
