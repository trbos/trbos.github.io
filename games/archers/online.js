// The trusted wrapper owns the network connection. The sandbox only sees
// its two sets of game options. It never receives an owner token or tab key.
(() => {
  'use strict';
  const config = 'https://bawybmihvidtmpfpyajg.supabase.co/functions/v1/site-control';
  const key = crypto.randomUUID();
  let port, request, timer, seq=0, mode, origin, id, rev, stopped=false;
  async function send(body, signal, keepalive=false) {
    const result = await fetch(origin+'/archers/controls',{
      method:'POST', headers:{'content-type':'application/json'},
      credentials:'omit', referrerPolicy:'no-referrer', redirect:'error',
      signal,keepalive,body:JSON.stringify({...body,key,seq:++seq})
    });
    if (!result.ok) throw Error('Controls offline');
    return result.json();
  }
  async function poll() {
    clearTimeout(timer);
    request?.abort();
    if (stopped || !mode) return;
    const current = request = new AbortController();
    const timeout = setTimeout(()=>current.abort(),25000);
    let delay = 0;
    try {
      if (!origin) {
        const response = await fetch(config,{signal:current.signal,credentials:'omit',
          cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});
        const data = await response.json();
        if (!response.ok || !/^https:\/\/[a-z][a-z0-9-]{0,7}--wordbuilder--675vggg6lnyg\.code\.run$/.test(data?.polytrackOrigin)) {
          throw Error('Bad game origin');
        }
        if (request !== current) return;
        origin = data.polytrackOrigin;
      }
      const state = await send({action:'poll',mode,id,rev}, current.signal);
      if (request !== current) return;
      id = state.id;
      rev = state.rev;
      port.postMessage({seats:state.seats,progress:state.progress});
    } catch {
      if (request !== current || stopped) return;
      port.postMessage([]);
      origin = id = rev = null;
      delay = 4000;
    } finally {
      clearTimeout(timeout);
      if (request === current && !stopped) timer = setTimeout(poll,delay);
    }
  }
  addEventListener('message',event=>{
    const frame = document.querySelector('#unity-frame-host iframe');
    if (!frame || event.source !== frame.contentWindow || event.origin !== 'null' ||
        event.data?.type !== 'archers:connect' || event.data.id !== 'archers' || !event.ports[0]) return;
    port?.close();
    port = event.ports[0]; mode = id = rev = null;
    port.onmessage = ({data})=>{
      if (mode === data || !['single','pvp','coop'].includes(data)) return;
      mode = data;
      void poll();
    };
  });
  addEventListener('pagehide',()=>{
    stopped = true;
    clearTimeout(timer);
    request?.abort();
    if (origin) void send({action:'leave'},undefined,true).catch(()=>{});
  });
  addEventListener('pageshow',event=>{
    if (event.persisted) {stopped=false; void poll();}
  });
  addEventListener('online',()=>void poll());
})();
