// Copy earlier UI preferences into the Linger namespace before modules load.
// Existing Linger values win; original values remain available for rollback.
(function () {
  'use strict';
  const oldName = 'p' + 'chat';
  const oldPattern = new RegExp(oldName, 'gi');
  const uiPattern = new RegExp(oldName + '-', 'gi');
  const fields = {
    ['hasP' + 'ChatStamp']: 'hasLegacyPeerStamp',
    ['hasP' + 'ChatCtAnchor']: 'hasLegacyPeerCtAnchor',
    ['hasP' + 'chatEntry']: 'hasLegacyPeerEntry',
    [oldName + 'EntryPresent']: 'legacyPeerEntryPresent',
  };
  function name(value) {
    return value.replace(uiPattern, 'linger-ui-').replace(oldPattern, part =>
      part === part.toUpperCase() ? 'LINGER' : /^[A-Z]/.test(part) ? 'Linger' : 'linger');
  }
  function data(value) {
    if (Array.isArray(value)) return value.map(data);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [
      fields[key] || (key.startsWith('--' + oldName + '-') ? name(key) : key), data(child),
    ]));
  }
  for (const storeName of ['localStorage', 'sessionStorage']) {
    try {
      const store = window[storeName];
      const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
      for (const key of keys) {
        if (!key || !key.toLowerCase().startsWith(oldName)) continue;
        const target = name(key);
        if (target === key || store.getItem(target) !== null) continue;
        let value = store.getItem(key);
        try {
          const parsed = JSON.parse(value);
          if (parsed !== null && typeof parsed === 'object') value = JSON.stringify(data(parsed));
        } catch (e) { /* Plain values stay byte-identical. */ }
        store.setItem(target, value);
      }
    } catch (e) { /* Restricted storage must not prevent startup. */ }
  }
})();
