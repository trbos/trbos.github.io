(() => {
  'use strict';
  const {on} = ArchersBridge;
  const port = new MessageChannel();
  const players = new Map(), bows = new Map(), shots = new Set(), pickers = new Map();
  const enemies = new Set(), flying = new Map();
  let options = [], mode = '', engine, staminaActor;
  const word = (p, offset) => engine.HEAPU32[(p+offset) >>> 2];
  const byte = (p, offset) => engine.HEAPU8[p+offset];
  const list = p => {
    if (!p) return [];
    const count = word(p,12);
    return count > 256 ? [] : Array.from(engine.HEAPU32.subarray((p+16)/4,(p+16)/4+count));
  };
  const active = (seat, option) => options[seat]?.[option] === true;
  const parentOrigin = new URL(document.baseURI).origin;
  parent.postMessage({type:'archers:connect',id:'archers'},parentOrigin,[port.port2]);
  port.port1.onmessage = ({data}) => { options = Array.isArray(data) ? data.slice(0,2) : []; };

  function setMode(next) {
    if (mode === next) return;
    players.clear(); bows.clear(); shots.clear(); enemies.clear(); flying.clear();
    mode = next;
    port.port1.postMessage(mode);
  }

  // Menu objects are rebuilt for each mode. Borrowed buttons use the game's
  // own rendering, without changing the score used by CanSavePick.
  const versus = new Set();
  on(9, (m, picker) => versus.add(picker));
  function register(m,picker,score,coop) {
    engine = m;
    const listView = word(picker,16);
    const pvp = versus.delete(picker);
    const next = pvp ? 'pvp' : coop ? 'coop' : 'single';
    if (mode !== next) pickers.clear();
    setMode(next);
    const seat = pvp && !byte(listView,24) ? 1 : 0;
    pickers.set(seat,{picker,score,listView,enabled:false});
  }
  on(7, (m,p,s) => register(m,p,s,false));
  on(8, (m,p,s) => register(m,p,s,true));
  function updatePicker(seat) {
    const menu = pickers.get(seat);
    if (!menu) return;
    let target = seat;
    if (mode === 'coop') target = byte(word(menu.picker,36),60) ? 0 : 1;
    const enabled = active(target,'arrows');
    if (enabled === menu.enabled) return;
    menu.enabled = enabled;
    for (const button of list(word(menu.listView,16))) {
      if (!button || !word(button,8)) continue;
      const prefab = word(button,20);
      if (!prefab || word(prefab,20) <= menu.score) continue;
      engine.asm.initButton(button, enabled ? 2147483647 : menu.score, 0);
    }
  }

  // Unity subscribes click handlers only for buttons unlocked at menu creation.
  // Send clicks on the additional, temporarily available buttons to the same
  // picker. Keep its real score so borrowed selections are not saved.
  function pick(m,control) {
    for (const menu of pickers.values()) {
      if (!menu.enabled) continue;
      const button = list(word(menu.listView,16)).find(b=>b && word(b,16)===control);
      if (!button || word(word(button,20),20)<=menu.score || byte(button,140)) continue;
      const choose = mode==='coop' ? m.asm.coopPick : mode==='pvp' ? m.asm.pvpPick : m.asm.soloPick;
      choose(menu.picker,button,0);
      return;
    }
  }
  on(12,(m,control,event)=>{if (engine && !word(event,268)) pick(m,control);});
  on(13,pick);

  function update(m, input) {
    engine = m;
    const seat = word(input,32) === 273 ? 1 : 0;
    const actor = word(input,24);
    staminaActor = actor && active(seat,'stamina') ? actor : 0;
    if (!actor) return;
    const bow = word(actor,28);
    players.set(actor,seat);
    if (bow) bows.set(bow,actor);
    updatePicker(seat);
    if (!options[seat] || byte(actor,92)) return;
    if (!bow || !active(seat,'reload')) return;
    const magazine = word(bow,28);
    if (byte(bow,36) && magazine && m.HEAP32[(magazine+24)/4] <= 0) m.asm.refill(magazine,0);
    if (byte(actor,93)) {
      const string = word(bow,16), middle = word(string,24);
      if (!middle) return;
      withVector(out => {
        m.asm.localPosition(out,middle,0);
        m.HEAPF32[out/4] = m.HEAPF32[(string+32)/4];
        m.asm.setLocalPosition(middle,out,0);
      });
    }
  }
  on(1,update);
  on(2,update);
  on(14,m=>{
    const actor = staminaActor;
    staminaActor = 0;
    if (!actor || !alive(actor)) return;
    const missing = m.HEAPF32[(actor+136)/4] - m.HEAPF32[(actor+140)/4];
    if (missing>0) m.asm.changeStamina(actor,missing,0,0);
  });

  function withVector(fn) {
    const stack = engine.stackSave();
    try { return fn(engine.stackAlloc(32)); }
    finally {engine.stackRestore(stack);}
  }

  // Use the actual sprite type from the archer. Disabling its renderers
  // leaves the engine in charge of movement, collisions and round scoring.
  function sprites(actor,component) {
    const {asm} = engine;
    const head = word(word(actor,16),16);
    const first = word(word(head,56),16);
    if (!first) return [];
    return list(asm.components(asm.gameObject(component,0),asm.typeOf(first,0),1,1,1,0,0,0));
  }
  function visible(actor, component, enabled) {
    for (const sprite of sprites(actor,component)) {
      if (sprite && word(sprite,8)) engine.asm.rendererEnabled(sprite,Number(enabled),0);
    }
  }
  on(3, (m,bow,arrow) => {
    const actor = bows.get(bow);
    if (actor && active(players.get(actor),'god')) {
      visible(actor,arrow,false);
      shots.add(arrow);
    }
  });
  on(4, (m,actor) => {
    if (!players.has(actor) || !byte(actor,93)) return;
    const arrow = word(word(actor,28),40);
    if (!arrow) return;
    const god = active(players.get(actor),'god');
    if (god !== shots.has(arrow)) visible(actor,arrow,!god);
    if (god) {
      shots.add(arrow);
      flying.set(arrow,{actor,elapsed:0});
    }
    else shots.delete(arrow);
  });
  on(6, (m,arrow) => {shots.delete(arrow); flying.delete(arrow);});
  on(10, (m,actor) => enemies.add(actor));
  on(11, (m,actor) => {
    if (players.has(actor)) bows.delete(word(actor,28));
    enemies.delete(actor);
    players.delete(actor);
  });
  on(5, (m,victim,arrow) => {
    if (!shots.has(arrow) || byte(victim,92)) return;
    flying.delete(arrow);
    m.HEAP32[(arrow+92)/4] = 1000000;
    const camera = m.asm.camera(0);
    if (!camera) return;
    const points = withVector(out => list(word(victim,16)).map(part => project(part,camera,out)));
    if (!points[0] || !points[4]) return;
    visible(victim,victim,false);
    window.meltArcher(points);
  });
  function project(component,camera,out) {
    if (!component || !word(component,8)) return null;
    const {asm,HEAPF32:f} = engine;
    asm.position(out,asm.transform(component,0),0);
    asm.project(out+16,camera,out,0);
    return [f[out/4+4],f[out/4+5]];
  }
  function alive(actor) {
    return actor && word(actor,8) && !byte(actor,92);
  }
  function follow(arrow, flight, camera, out, dt) {
    const {asm,HEAPF32:f} = engine;
    const targets = mode === 'pvp' ? players : enemies;
    if (!targets.has(flight.target) || !alive(flight.target)) {
      flight.target = Array.from(targets.keys()).find(p=>p!==flight.actor && alive(p));
    }
    if (!flight.origin) {
      const body = word(arrow,28);
      if (body) asm.simulate(body,0,0);
      asm.position(out,asm.transform(arrow,0),0);
      flight.origin = f.slice(out/4,out/4+3);
    }
    flight.elapsed += dt;
    if (!flight.target) {
      if (flight.elapsed>.75) remove(arrow);
      return;
    }
    const part = word(word(flight.target,16),20);
    if (!part || !word(part,8)) return;
    // Follow the live ragdoll through its jump. Use game time so pause and
    // slow motion also pause or slow the spell.
    const u = Math.min(1,flight.elapsed/.50);
    const v = out/4;
    asm.position(out,asm.transform(part,0),0);
    const dx = f[v]-flight.origin[0], dy = f[v+1]-flight.origin[1];
    const arc = .9;
    f[v] = flight.origin[0]+u*dx;
    f[v+1] = flight.origin[1]+u*dy+arc*4*u*(1-u);
    asm.setPosition(asm.transform(arrow,0),out,0);
    if (u>=1) {
      asm.damage(flight.target,part,arrow,0);
      remove(arrow);
      return;
    }
    asm.project(out+16,camera,out,0);
    const x=f[v+4], y=f[v+5];
    f[v]+=1.08;
    asm.project(out+16,camera,out,0);
    return {x,y,length:Math.abs(f[v+4]-x),angle:Math.atan2(-dy-arc*4*(1-2*u),dx)};
  }
  function remove(arrow) {
    flying.delete(arrow);
    shots.delete(arrow);
    if (word(arrow,8)) engine.asm.removeArrow(arrow,0);
  }
  window.updateArchers = () => {
    if (!engine) return;
    if (!shots.size) {window.drawGodArrows([]);return;}
    const camera = engine.asm.camera(0), dt = engine.asm.delta(0);
    const frames = [];
    if (camera) withVector(out => {
      for (const actor of players.keys()) {
        if (!alive(actor) || !byte(actor,93)) continue;
        const bow = word(actor,28), arrow = bow && word(bow,40);
        if (!arrow || !shots.has(arrow) || flying.has(arrow)) continue;
        const tip = project(arrow,camera,out);
        const tail = project(word(arrow,24),camera,out);
        if (!tip || !tail) continue;
        const dx=tip[0]-tail[0], dy=tip[1]-tail[1];
        frames.push({drawn:true,x:(tip[0]+tail[0])/2,y:(tip[1]+tail[1])/2,
          angle:Math.atan2(-dy,dx),length:Math.hypot(dx,dy)});
      }
      for (const [arrow,flight] of flying) {
        if (!word(arrow,8)) {flying.delete(arrow);continue;}
        const sprite = follow(arrow,flight,camera,out,dt);
        if (sprite) frames.push(sprite);
      }
    });
    window.drawGodArrows(frames);
  };
})();
