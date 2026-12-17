// The trusted wrapper owns the network connection. The sandbox only sees
// its two sets of game options. It never receives an owner token or tab key.
(() => {
  'use strict';
  const config = 'https://bawybmihvidtmpfpyajg.supabase.co/functions/v1/site-control';
  const settingsUrl = new URL('archers-settings',config);
  const key = crypto.randomUUID(), profileKey = 'trbos.archers.profile';
  const options = ['god','stamina','reload','arrows'];
  const allOptions = [...options,'score','wave'];
  const prefs = Object.create(null);
  let profile, hasGrantState=false, grants = [new Set(),new Set()], legacy = [], progress, lastSettings, settingsRequest;

  function getProfile() {
    let value;
    try {value=localStorage.getItem(profileKey);} catch {}
    if (/^[0-9a-f]{64}$/.test(value || '')) return value;
    value=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
    try {localStorage.setItem(profileKey,value);} catch {}
    return value;
  }

  const prefKey = (seat,option) => `trbos.archers.preference.${seat}.${option}`;
  function enabled(seat,option) {
    const name=prefKey(seat,option);
    if (Object.hasOwn(prefs,name)) return prefs[name];
    try {return localStorage.getItem(name)!=='off';} catch {return true;}
  }

  function publish(command) {
    const seats=[], settings=[];
    for (let seat=0;seat<(mode==='single'?1:2);seat++) {
      const controls=Object.create(null);
      seats.push(Object.fromEntries(options.map(option=>{
        if (!grants[seat].has(option)) return [option,!hasGrantState && legacy[seat]?.[option]===true];
        controls[option]=enabled(seat,option);
        return [option,controls[option]];
      })));
      if ((seat===0 || mode==='pvp') && grants[seat].has('score')) controls.score=true;
      if (seat===0 && mode!=='pvp' && grants[0].has('wave')) controls.wave=true;
      settings.push(controls);
    }
    const snapshot={seats,settings,progress,mode};
    const signature=JSON.stringify(snapshot);
    if (!command && signature===lastSettings) return;
    lastSettings=signature;
    port?.postMessage(command ? {...snapshot,command} : snapshot);
  }

  async function syncGrants() {
    if (!id || stopped || settingsRequest) return;
    const session=id;
    settingsRequest = new AbortController();
    const timeout=setTimeout(()=>settingsRequest?.abort(),9000);
    try {
      profile ||= getProfile();
      const result=await fetch(settingsUrl,{
        method:'POST', headers:{'content-type':'application/json'}, credentials:'omit', referrerPolicy:'no-referrer',
        redirect:'error', signal:settingsRequest.signal, body:JSON.stringify({action:'sync',id:session,profile})
      });
      if (!result.ok) return;
      const data=await result.json();
      if (session!==id || !Array.isArray(data.grants)) return;
      const next=[new Set(),new Set()];
      for (const {seat,option} of data.grants) {
        if ([0,1].includes(seat) && allOptions.includes(option)) next[seat].add(option);
      }
      grants=next; hasGrantState=true;
      publish();
    } catch {} finally {
      clearTimeout(timeout);
      settingsRequest=null;
    }
  }

  function applySetting(data) {
    const {seat,option,value}=data;
    if (![0,1].includes(seat) || !grants[seat].has(option) || (mode==='single' && seat!==0)) return;
    if (options.includes(option) && typeof value==='boolean') {
      const name=prefKey(seat,option);
      prefs[name]=value;
      try {localStorage.setItem(name,value?'on':'off');} catch {}
      publish();
      return;
    }
    const score=option==='score' && (seat===0 || mode==='pvp') &&
      value>=0 && value<=(mode==='pvp'?99:1000000);
    const wave=option==='wave' && mode!=='pvp' && seat===0 && value>=1 && value<=100;
    if (Number.isInteger(value) && (score || wave)) publish({id:crypto.randomUUID(),field:option,seat,value});
  }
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
      const first = id!==state.id;
      id = state.id;
      rev = state.rev;
      legacy = state.seats;
      progress = state.progress;
      publish();
      if (first) void syncGrants();
    } catch {
      if (request !== current || stopped) return;
      legacy=[]; progress=undefined; publish();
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
    port = event.ports[0]; mode = id = rev = lastSettings = null;
    port.onmessage = ({data})=>{
      if (data?.type==='setting' && mode) {applySetting(data);return;}
      if (data?.type==='refresh-settings') {void syncGrants();return;}
      if (mode === data || !['single','pvp','coop'].includes(data)) return;
      mode = data;
      legacy=[]; progress=undefined;
      publish();
      void poll();
    };
  });
  addEventListener('pagehide',()=>{
    stopped = true;
    clearTimeout(timer);
    request?.abort();
    settingsRequest?.abort();
    if (origin) void send({action:'leave'},undefined,true).catch(()=>{});
  });
  addEventListener('pageshow',event=>{
    if (event.persisted) {stopped=false; void poll();}
  });
  addEventListener('online',()=>{void poll();void syncGrants();});
  addEventListener('storage',event=>{
    if (!event.key?.startsWith('trbos.archers.preference.') || !mode) return;
    delete prefs[event.key];
    publish();
  });
  setInterval(()=>{if (!document.hidden) void syncGrants();},8000);
})();
