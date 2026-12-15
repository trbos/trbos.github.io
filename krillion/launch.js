(async () => {
  'use strict';

  // Use the same rotating Browser runtime as the launcher, without its UI.
  const control = 'https://bawybmihvidtmpfpyajg.supabase.co/functions/v1/site-control';
  const fallback = 'https://vfo--wordbuilder--675vggg6lnyg.code.run';
  const validOrigin = value => {
    if (typeof value !== 'string') return false;
    const match = /^https:\/\/([a-z](?:[a-z0-9-]{0,6}[a-z0-9])?)--wordbuilder--675vggg6lnyg\.code\.run$/.exec(value);
    return match && !match[1].includes('--') &&
      !['p01','launch','admin','api','www','assets','internal','root'].includes(match[1]);
  };

  let origin = fallback;
  try {
    const saved = localStorage.getItem('siteBrowserOrigin');
    if (validOrigin(saved)) origin = saved;
  } catch {}
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(control, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    if (response.ok) {
      const config = await response.json();
      if (validOrigin(config.runtimeOrigin) && Number.isSafeInteger(config.configRevision) && config.configRevision > 0) {
        origin = config.runtimeOrigin;
        try { localStorage.setItem('siteBrowserOrigin', origin); } catch {}
      }
    }
  } catch {
    // Embedded pages may have restricted networking or storage.
  } finally {
    clearTimeout(timer);
  }

  const game = document.createElement('iframe');
  game.title = 'Krillion';
  game.allow = 'autoplay; fullscreen; clipboard-write';
  game.sandbox = 'allow-scripts allow-same-origin allow-forms';
  game.referrerPolicy = 'no-referrer';
  game.src = origin + '/krillion/';
  document.body.append(game);
})();
