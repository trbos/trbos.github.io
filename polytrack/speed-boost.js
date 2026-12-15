(() => {
  'use strict';
  if (!crypto.randomUUID) return;

  // A tab has a temporary ID. No account token, save, or backup ID leaves the game.
  const id = crypto.randomUUID();
  let driver, badge, poll, retry, sequence = 0, lastState, receipt;
  let queued = null;
  const tag = document.createElement('div');
  tag.className = 'trbos-driver-id';
  tag.textContent = '#' + id.slice(0,4);
  document.body.append(tag);
  function driverName() {
    try {
      const slot = localStorage.getItem('polytrack_v5_prod_user_slot') || '0';
      const profile = JSON.parse(localStorage.getItem('polytrack_v5_prod_user_' + slot));
      return profile?.nickname?.trim().slice(0, 32) || 'Guest';
    } catch { return 'Guest'; }
  }
  function state() {
    if (queued) return 'queued';
    if (driver?.remaining) return 'boosted';
    return !driver || document.hidden ? 'online' : 'racing';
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
          state:lastState, name:driverName(), canQueue:true, engineBoost:true, receipt })
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (poll === controller && typeof result.boost === 'string' && result.boost !== receipt &&
          Number.isInteger(result.seconds) && result.seconds >= 1 && result.seconds <= 30 &&
          Number.isFinite(result.power) && result.power >= 1.1 && result.power <= 3) {
        receipt = result.boost;
        queued = { power:result.power, seconds:result.seconds };
        update();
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
    if (queued && driver && !driver.remaining && !document.hidden) {
      driver.worker.postMessage({ messageType:'trbos:boost', carId:driver.carId, ...queued });
    }
    if (!queued && !driver?.remaining) {
      badge?.remove();
      badge = null;
      receipt = undefined;
    } else {
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'trbos-boost';
        document.body.append(badge);
      }
      badge.textContent = queued ? 'BOOST READY' :
        driver.power + '× ENGINE  ·  ' + Math.ceil(driver.remaining / 1000) + 's';
    }
    // Let a moving car confirm activation directly, without a second network round trip.
    if (queued && driver && !document.hidden) return;
    if (state() !== lastState) reconnect();
  }
  window.connectPolyTrackBoosts = worker => {
    function onDriver({ data }) {
      if (data?.messageType !== 'trbos:driver') return;
      if (!data.active && (worker !== driver?.worker || data.carId !== driver.carId)) return;
      if (data.active && data.remaining > 0) queued = null;
      driver = data.active ? { worker, carId:data.carId, remaining:data.remaining, power:data.power } : null;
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
