(() => {
  'use strict';
  if (!crypto.randomUUID) return;

  // The session ID routes commands and never appears in the game UI.
  const id = crypto.randomUUID();
  let driver, poll, retry, sequence = 0, lastState, lastReceipt, receipt, effect;
  const accessKey = 'trbos.polytrack.owner-access.v1';
  function loadAccess() {
    try { return JSON.parse(localStorage.getItem(accessKey)) || {}; } catch { return {}; }
  }
  const screen = document.getElementById('screen');
  let access = loadAccess();
  let allowControl = access.controls !== false, controlTag, assistMask = 0, assistExpires = 0;
  const canPreview = () => !!screen?.captureStream && access.preview !== false;
  window.polytrackSharedThrottle = () => allowControl && !document.hidden && !!(assistMask & 5) && performance.now() < assistExpires;
  function driverName() {
    try {
      const slot = localStorage.getItem('polytrack_v5_prod_user_slot') || '0';
      const profile = JSON.parse(localStorage.getItem('polytrack_v5_prod_user_' + slot));
      return profile?.nickname?.trim().slice(0, 32) || 'Guest';
    } catch { return 'Guest'; }
  }
  const isBoosted = () => !!effect && driver?.boosted && driver.applied === effect.receipt;
  function state() {
    if (effect) return isBoosted() ? 'boosted' : 'queued';
    return driver?.active && !document.hidden ? 'racing' : 'online';
  }
  function post(body, options) {
    const origin = window.PolyTrackBackend?.getState()?.origin;
    if (!origin) return Promise.reject(Error('backend_unavailable'));
    return fetch(origin + '/polytrack/boosts', {
      method:'POST', credentials:'omit', cache:'no-store', redirect:'error',
      referrerPolicy:'no-referrer', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id,...body}), ...options
    });
  }
  function stop() {
    clearTimeout(retry);
    poll?.abort();
    poll = null;
  }
  async function listen() {
    if (poll) return;
    const controller = new AbortController();
    poll = controller;
    lastState = state();
    lastReceipt = receipt;
    const timeout = setTimeout(() => controller.abort(), 28000);
    let delay = 0;
    try {
      const response = await post({action:'presence', sequence:++sequence, state:lastState,
        name:driverName(), boostProtocol:2, receipt, allowControl, controlTag,
        previewProtocol:1, allowPreview:canPreview(), previewTag}, {signal:controller.signal});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (poll !== controller) return;
      if (result.watch && typeof result.watch.tag === 'string') watchPreview(result.watch);
      if (result.input && typeof result.input.tag === 'string') {
        controlTag = result.input.tag;
        if (allowControl && driver && !document.hidden) sendAssist(result.input.mask, result.input.hold);
      }
      if (typeof result.clear === 'string' && result.clear !== receipt) {
        if (driver && effect) driver.worker.postMessage({
          messageType:'trbos:clear-boost', carId:driver.carId, receipt:effect.receipt
        });
        effect = null;
        receipt = result.clear;
        update();
      } else if (typeof result.boost === 'string' && result.boost !== receipt &&
          (result.seconds === null || Number.isFinite(result.seconds) && result.seconds > 0) &&
          Number.isFinite(result.power) && result.power > 0 &&
          Number.isFinite(result.gravity) && result.gravity >= 0 && result.gravity <= 10) {
        const handling = result.handling ?? 1;
        if (!Number.isFinite(handling) || handling < 0.1 || handling > 3) return;
        receipt = result.boost;
        effect = {power:result.power, gravity:result.gravity, handling, seconds:result.seconds, receipt};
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
    const dispatching = effect && driver?.active && !document.hidden && driver.sent !== effect.receipt;
    if (dispatching) {
      driver.sent = effect.receipt;
      driver.worker.postMessage({messageType:'trbos:boost', carId:driver.carId, ...effect});
    }
    // Wait for the worker's acknowledgement when a car can activate immediately.
    if (!dispatching && (state() !== lastState || receipt !== lastReceipt)) reconnect();
  }
  function sendAssist(mask, hold) {
    if (!Number.isInteger(mask) || mask < 0 || mask > 15 || !Number.isFinite(hold)) return;
    assistMask = mask;
    assistExpires = performance.now() + Math.max(0,Math.min(850,hold));
    driver?.worker.postMessage({messageType:'trbos:assist', carId:driver.carId, mask, hold});
  }
  function leaveCar() {
    if (effect && effect.seconds !== null && driver?.applied === effect.receipt) effect = null;
    assistMask = 0;
    driver = null;
    update();
  }
  window.connectPolyTrackBoosts = worker => {
    function onDriver({ data }) {
      if (data?.messageType !== 'trbos:driver') return;
      const sameCar = worker === driver?.worker && data.carId === driver.carId;
      if (data.removed) {
        if (sameCar) leaveCar();
        return;
      }
      const sent = sameCar ? driver.sent : null;
      driver = {worker, carId:data.carId, active:data.active, boosted:data.boosted,
        applied:data.applied, remaining:data.remaining, sent};
      if (effect && data.applied === effect.receipt && !data.boosted) effect = null;
      update();
    }
    worker.addEventListener('message', onDriver);
    return () => {
      worker.removeEventListener('message', onDriver);
      if (driver?.worker === worker) leaveCar();
    };
  };

  // Keep both switches in the game's Settings menu, outside the race HUD.
  function applyAccess() {
    allowControl = access.controls !== false;
    if (!allowControl) sendAssist(0,0);
    if (!canPreview()) stopCapture();
    reconnect();
  }
  function addAccessSettings(menu) {
    if (!menu || menu.querySelector('.trbos-owner-settings')) return;
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'trbos-owner-settings';
    const title = document.createElement('legend');
    title.textContent = 'TRBOS owner access';
    const description = document.createElement('p');
    description.textContent = 'The owner can view the game canvas and combine arrow keys with yours. Turn either permission off here.';
    fieldset.append(title,description);
    for (const [key,text,enabled] of [
      ['preview','Allow game preview',canPreview()],
      ['controls','Allow shared controls',allowControl]
    ]) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = enabled;
      input.disabled = key === 'preview' && !screen?.captureStream;
      label.append(input,document.createTextNode(text));
      fieldset.append(label);
      input.addEventListener('change', () => {
        access[key] = input.checked;
        try { localStorage.setItem(accessKey,JSON.stringify(access)); } catch { /* Apply for this tab. */ }
        applyAccess();
      });
    }
    menu.querySelector('h2')?.after(fieldset);
  }
  const ui = document.getElementById('ui');
  if (ui) {
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        addAccessSettings(node.matches('.settings-menu-ui') ? node : node.querySelector('.settings-menu-ui'));
      }
    }).observe(ui,{childList:true,subtree:true});
  }
  window.addEventListener('storage',event => {
    if (event.key !== accessKey) return;
    access = loadAccess();
    const menu = ui?.querySelector('.settings-menu-ui');
    menu?.querySelector('.trbos-owner-settings')?.remove();
    addAccessSettings(menu);
    applyAccess();
  });

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const thumbnail = document.createElement('canvas');
  thumbnail.width = 160;
  thumbnail.height = 90;
  const painter = thumbnail.getContext('2d');
  let stream, captureTimer, leaseTimer, previewTag, viewer, watchExpires = 0, previewSeq = 0;
  const hasViewer = () => !!viewer && performance.now() < watchExpires;
  function watchPreview(watch) {
    if (typeof watch.hold !== 'number' || !Number.isFinite(watch.hold)) return;
    previewTag = watch.tag;
    if (!canPreview() || typeof watch.viewer !== 'string' || watch.hold <= 0) {
      stopCapture();
      viewer = null;
      watchExpires = 0;
      return;
    }
    if (viewer !== watch.viewer) stopCapture();
    viewer = watch.viewer;
    watchExpires = performance.now() + Math.min(6500,watch.hold);
    clearTimeout(leaseTimer);
    leaseTimer = setTimeout(stopCapture,Math.min(6500,watch.hold));
    void startCapture();
  }
  function stopCapture() {
    clearTimeout(captureTimer);
    const wasCapturing = !!stream;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    if (wasCapturing) void post({action:'preview-stop',viewer,previewSeq:++previewSeq}, {keepalive:true}).catch(() => {});
  }
  async function capture(current) {
    if (stream !== current || document.hidden) return;
    if (!canPreview() || !hasViewer()) { stopCapture(); return; }
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const height = Math.max(1, Math.min(120, Math.round(160 * video.videoHeight / video.videoWidth)));
        if (thumbnail.height !== height) thumbnail.height = height;
        painter.drawImage(video,0,0,thumbnail.width,thumbnail.height);
        await post({action:'preview-share',viewer,previewSeq:++previewSeq,image:thumbnail.toDataURL('image/jpeg',0.28)},
          {signal:AbortSignal.timeout(6000)});
      }
    } catch { /* A dropped frame expires on the server. */ }
    if (stream === current) captureTimer = setTimeout(() => void capture(current),700);
  }
  async function startCapture() {
    if (!canPreview() || !hasViewer() || document.hidden || stream || !painter) return;
    try {
      stream = screen.captureStream(2);
      const current = stream;
      video.srcObject = current;
      await video.play();
      void capture(current);
    } catch {
      stopCapture();
    }
  }
  document.addEventListener('visibilitychange', () => {
    update();
    if (document.hidden) {
      sendAssist(0,0);
      stopCapture();
    } else void startCapture();
  });
  window.addEventListener('polytrack:backend-changed', () => {
    stopCapture();
    viewer = null;
    watchExpires = 0;
    previewTag = undefined;
    reconnect();
  });
  window.addEventListener('pagehide', () => {
    stop();
    stopCapture();
    void post({action:'leave',sequence:++sequence},{keepalive:true}).catch(() => {});
    viewer = null;
    watchExpires = 0;
    clearTimeout(leaseTimer);
  });
  window.addEventListener('pageshow', event => { if (event.persisted) { reconnect(); void startCapture(); } });
  void listen();
})();
