(() => {
  'use strict';
  if (!crypto.randomUUID) return;

  // The session ID routes commands and never appears in the game UI.
  const id = crypto.randomUUID();
  let driver, poll, retry, sequence = 0, lastState, lastReceipt, receipt, effect;
  let allowControl = false, controlTag, assistMask = 0, assistExpires = 0;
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
        name:driverName(), boostProtocol:2, receipt, allowControl, controlTag}, {signal:controller.signal});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (poll !== controller) return;
      if (result.input && typeof result.input.tag === 'string') {
        controlTag = result.input.tag;
        if (allowControl && driver && !document.hidden) sendAssist(result.input.mask, result.input.hold);
      } else if (typeof result.clear === 'string' && result.clear !== receipt) {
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
        receipt = result.boost;
        effect = {power:result.power, gravity:result.gravity, seconds:result.seconds, receipt};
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

  // Capture only the rendered game canvas, after the player opts in.
  const screen = document.getElementById('screen');
  const share = document.createElement('button');
  share.type = 'button';
  share.textContent = 'Share game preview';
  share.setAttribute('aria-pressed','false');
  const assist = document.createElement('button');
  assist.type = 'button';
  assist.textContent = 'Allow shared controls';
  assist.setAttribute('aria-pressed','false');
  const sharingControls = document.createElement('div');
  sharingControls.className = 'trbos-player-controls';
  if (screen?.captureStream) sharingControls.append(share);
  sharingControls.append(assist);
  document.body.append(sharingControls);
  share.className = assist.className = 'trbos-player-control';
  assist.addEventListener('click', () => {
    allowControl = !allowControl;
    assist.textContent = allowControl ? 'Stop shared controls' : 'Allow shared controls';
    assist.setAttribute('aria-pressed',String(allowControl));
    if (!allowControl) sendAssist(0,0);
    reconnect();
  });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const thumbnail = document.createElement('canvas');
  thumbnail.width = 160;
  thumbnail.height = 90;
  const painter = thumbnail.getContext('2d');
  let stream, captureTimer, previewSeq = 0, sharing = false;
  function stopCapture() {
    clearTimeout(captureTimer);
    const wasCapturing = !!stream;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    if (wasCapturing) void post({action:'preview-stop',previewSeq:++previewSeq}, {keepalive:true}).catch(() => {});
  }
  async function capture(current) {
    if (stream !== current || document.hidden) return;
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const height = Math.max(1, Math.min(120, Math.round(160 * video.videoHeight / video.videoWidth)));
        if (thumbnail.height !== height) thumbnail.height = height;
        painter.drawImage(video,0,0,thumbnail.width,thumbnail.height);
        await post({action:'preview-share',previewSeq:++previewSeq,image:thumbnail.toDataURL('image/jpeg',0.28)},
          {signal:AbortSignal.timeout(6000)});
      }
    } catch { /* A dropped frame expires on the server. */ }
    if (stream === current) captureTimer = setTimeout(() => void capture(current),2000);
  }
  async function startCapture() {
    if (!sharing || document.hidden || stream || !painter) return;
    try {
      stream = screen.captureStream(1);
      const current = stream;
      video.srcObject = current;
      await video.play();
      void capture(current);
    } catch {
      sharing = false;
      stopCapture();
      share.textContent = 'Preview unavailable';
      share.setAttribute('aria-pressed','false');
    }
  }
  share.addEventListener('click', () => {
    sharing = !sharing;
    share.textContent = sharing ? 'Stop sharing preview' : 'Share game preview';
    share.setAttribute('aria-pressed',String(sharing));
    if (sharing) void startCapture(); else stopCapture();
  });
  document.addEventListener('visibilitychange', () => {
    update();
    if (document.hidden) {
      sendAssist(0,0);
      stopCapture();
    } else void startCapture();
  });
  window.addEventListener('polytrack:backend-changed', reconnect);
  window.addEventListener('pagehide', () => { stop(); stopCapture(); });
  window.addEventListener('pageshow', event => { if (event.persisted) { reconnect(); void startCapture(); } });
  void listen();
})();
