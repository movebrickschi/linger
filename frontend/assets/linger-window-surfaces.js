// Derive glass colors from the original theme, never from an already mixed
// token. This keeps theme preview, portals, and disabling the image reversible.
export function windowSurfaceTokens(theme) {
  const mix = (name, amount) => `color-mix(in srgb, ${theme[name] || theme['--linger-ui-main-bg']} ${amount}%, transparent)`;
  const tokens = {};
  for (const [name, amount] of Object.entries({
    'surface': 80, 'surface-1': 78, 'surface-2': 84, 'surface-3': 88,
    'surface-hover': 88, 'surface-elevated': 96, 'ai-bubble': 78, 'user-bubble': 78
  })) {
    const key = '--linger-ui-' + name;
    if (theme[key]) tokens[key] = mix(key, amount);
  }
  const main = theme['--linger-ui-main-bg'];
  const text = theme['--linger-ui-text'];
  const accent = theme['--linger-ui-accent'];
  const card = `color-mix(in srgb, ${text} 5%, ${main})`;
  const user = `color-mix(in srgb, ${accent} 19%, ${main})`;
  return {
    ...tokens,
    '--linger-window-card-bg': `color-mix(in srgb, ${card} 65%, transparent)`,
    '--linger-window-user-bg': `color-mix(in srgb, ${user} 65%, transparent)`,
    '--linger-window-meta-bg': `color-mix(in srgb, ${card} 84%, transparent)`,
    '--linger-window-field-bg': `color-mix(in srgb, ${card} 84%, transparent)`,
    '--linger-window-read-bg': mix('--linger-ui-main-bg', 92),
    '--linger-window-overlay-bg': mix('--linger-ui-bg', 96),
    '--linger-window-menu-bg': mix('--linger-ui-surface-elevated', 96),
    '--linger-window-solid-bg': main,
    '--linger-window-solid-surface': theme['--linger-ui-surface-2'] || main
  };
}

export function applyWindowSurfaceTokens(tokens) {
  const root = document.documentElement;
  const previous = Object.entries(tokens).map(([key, value]) => {
    const before = root.style.getPropertyValue(key);
    root.style.setProperty(key, value);
    return [key, before];
  });
  root.toggleAttribute('data-linger-window-background', previous.length > 0);
  return () => {
    for (const [key, value] of previous) {
      if (value) root.style.setProperty(key, value); else root.style.removeProperty(key);
    }
    root.removeAttribute('data-linger-window-background');
  };
}
