(() => {
  'use strict';
  if (!crypto.randomUUID) return;

  // A tab has a temporary ID. No account token, save, or backup ID leaves the game.
  const id = crypto.randomUUID();
  let driver, badge, poll, retry, sequence = 0, lastState, receipt;
  function driverName() {
    try {
      const slot = localStorage.getItem('polytrack_v5_prod_user_slot') || '0';
      const profile = JSON.parse(localStorage.getItem('polytrack_v5_prod_user_' + slot));
      return profile?.nickname?.trim().slice(0, 32) || 'Guest';
    } catch { return 'Guest'; }
  }
  function state() {
    return !driver || document.hidden ? 'online' : driver.remaining ? 'boosted' : 'racing';
  }
  function stop() {
    clearTimeout(retry);
    poll?.abort();
    poll = null;
  }
  async function listen() {
    const origin = window.PolyTrackBackend?.getState()?.origin;
    if (!origin || poll) return;
    const controller = new AbortController();
    poll = controller;
    lastState = state();
    const timeout = setTimeout(() => controller.abort(), 28000);
    let delay = 0;
    try {
      const response = await fetch(origin + '/polytrack/boosts', {
        method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action:'presence', id, sequence:++sequence,
          state:lastState, name:driverName(), receipt })
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (poll === controller && typeof result.boost === 'string' && state() === 'racing') {
        receipt = result.boost;
        driver.worker.postMessage({ messageType:'trbos:boost', carId:driver.carId });
        delay = 1500; // Retry presence if the car disappears before activation.
      }
    } catch { delay = 5000; }
    finally {
      clearTimeout(timeout);
      if (poll === controller) {
        poll = null;
        retry = setTimeout(listen, delay);
      }
    }
  }
  function reconnect() {
    stop();
    void listen();
  }
  function update() {
    if (!driver?.remaining) {
      badge?.remove();
      badge = null;
      receipt = undefined;
    } else {
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'trbos-boost';
        document.body.append(badge);
      }
      badge.textContent = 'BOOST 1.5×  ·  ' + Math.ceil(driver.remaining / 1000) + 's';
    }
    if (state() !== lastState) reconnect();
  }
  window.connectPolyTrackBoosts = worker => {
    function onDriver({ data }) {
      if (data?.messageType !== 'trbos:driver') return;
      if (!data.active && (worker !== driver?.worker || data.carId !== driver.carId)) return;
      driver = data.active ? { worker, carId:data.carId, remaining:data.remaining } : null;
      update();
    }
    worker.addEventListener('message', onDriver);
    return () => {
      worker.removeEventListener('message', onDriver);
      if (driver?.worker === worker) { driver = null; update(); }
    };
  };
  document.addEventListener('visibilitychange', update);
  window.addEventListener('polytrack:backend-changed', reconnect);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', event => { if (event.persisted) reconnect(); });
  void listen();
})();
