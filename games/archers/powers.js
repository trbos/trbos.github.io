(() => {
  'use strict';
  const {on} = ArchersBridge;
  const port = new MessageChannel();
  const players = new Map(), bows = new Map(), pickers = new Map();
  const regularArrows = new Map(), styles = new Map();
  const gunReady = new Set(), justNocked = new Set();
  const canvas = document.getElementById('game');
  const selected = [false, false];
  const enemies = new Set(), flying = new Map();
  const arrowScale=.72;
  const gravity=5;
  const activeRains=new Set(), spentRains=new Set();
  const radiansToDegrees=180/Math.PI;
  let options = [], mode = '', engine, staminaActor, reloadActor, reloadInput, reloadKeyboard, nativeGame;
  let progress={}, soloGodSlot, soloSlots;
  const applied={};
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
  port.port1.onmessage = ({data}) => {
    const seats=Array.isArray(data) ? data : data?.seats;
    options=Array.isArray(seats) ? seats.slice(0,2) : [];
    progress=data?.progress || {};
    for (const seat of [0,1]) if (!active(seat,'god')) selected[seat] = false;
  };

  function setMode(next) {
    if (mode === next) return;
    for (const arrow of flying.keys()) remove(arrow);
    progress={};
    for (const arrow of styles.keys()) restoreStyle(arrow);
    players.clear(); bows.clear(); regularArrows.clear(); enemies.clear();
    selected.fill(false);
    if (next!=='single') soloGodSlot=soloSlots=undefined;
    activeRains.clear();spentRains.clear();
    justNocked.clear();
    mode = next;
    window.clearGoldMelts();
    port.port1.postMessage(mode);
  }

  function startGame(m,game,kind) {
    engine=m;
    if (nativeGame?.game!==game) {
      const rounds=word(word(2815904,0),92);
      const nextRound=kind==='pvp' && nativeGame?.kind==='pvp' && rounds && word(rounds,24)>1;
      if (!nextRound) for (const arrow of flying.keys()) remove(arrow);
    }
    nativeGame={game,kind};
  }
  on(20,(m,g)=>startGame(m,g,'single'));
  on(21,(m,g)=>startGame(m,g,'coop'));
  on(22,(m,g)=>startGame(m,g,'pvp'));

  function consumeProgress(key,min,max,apply) {
    const command=progress[key];
    if (!command || applied[key]===command.id || !Number.isInteger(command.value) ||
        command.value<min || command.value>max) return;
    if (apply(command.value)!==false) applied[key]=command.id;
  }
  on(23,(m,iterator)=>{
    if (m.HEAP32[iterator/4]!==-1) return;
    const spawner=word(iterator,12);
    if (!nativeGame || nativeGame.kind!==mode || mode==='pvp') return;
    const offset=mode==='coop' ? 76 : 64;
    if (word(nativeGame.game,offset)!==spawner) return;
    consumeProgress('wave0',1,100,value=>{m.HEAP32[(spawner+100)/4]=value-1;});
  });

  function updateScore() {
    if (!nativeGame || nativeGame.kind!==mode || !word(nativeGame.game,8)) return;
    const {game}=nativeGame, {asm,HEAP32}=engine;
    if (mode==='pvp') {
      const klass=word(2815904,0), points=klass && word(klass,92);
      if (!points) return;
      for (const seat of [0,1]) consumeProgress('score'+seat,0,99,value=>{
        HEAP32[(points+28+4*seat)/4]=value;
        asm.pvpScore(game,0);
      });
    } else {
      consumeProgress('score0',0,1000000,value=>{
        const hud=word(game,16);
        if (!hud) return false;
        HEAP32[(game+32)/4]=value;
        asm.runScore(hud,value,word(game,36),0);
      });
    }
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
    if (mode!==next) {
      for (const menu of pickers.values()) removeGodRow(menu);
      pickers.clear();
    }
    setMode(next);
    const seat=pvp && !byte(listView,24) ? 1 : 0;
    const old=pickers.get(seat);
    if (old && old.picker!==picker) removeGodRow(old);
    const row=old?.picker===picker ? old.row : null;
    pickers.set(seat,{picker,score,listView,row,enabled:false,availableAds:new Set()});
  }
  on(7, (m,p,s) => register(m,p,s,false));
  on(8, (m,p,s) => register(m,p,s,true));
  function menuSeat(seat,menu) {
    return mode==='coop' && !byte(word(menu.picker,36),60) ? 1 : seat;
  }

  // Standard menu GameObjects supply the layout, scroll clipping, arrow art,
  // and selection colors. The added row stays outside the stock save list.
  function syncGodRow(seat,menu) {
    const target=menuSeat(seat,menu);
    const grant=active(target,'god');
    const {asm}=engine;
    if (menu.row && !word(menu.row.button,8)) menu.row=null;
    if (grant && !menu.row) menu.row=createGodRow(menu);
    const row=menu.row;
    if (!row) return;
    const equipped=grant && (mode==='single' && soloGodSlot ? selectedGodSlot() : selected[target]);
    if (row.highlighted!==equipped) {
      if (equipped) {
        if (mode==='pvp') {
          row.previous=list(word(menu.listView,16)).find(button=>button && byte(button,153));
          if (row.previous) asm.unselectArrowButton(row.previous,0);
        }
        asm.selectArrowButton(row.button,0);
      } else {
        asm.unselectArrowButton(row.button,0);
        if (row.previous && word(row.previous,8)) asm.selectArrowButton(row.previous,0);
        row.previous=0;
      }
      row.highlighted=equipped;
    }
    if (row.visible!==grant) {
      asm.setActive(asm.gameObject(row.button,0),Number(grant),0);
      asm.layout(row.content,0);
      row.visible=grant;
    }
  }

  function defaultButton(menu) {
    return list(word(menu.listView,16)).find(button=>{
      const prefab=button && word(button,20);
      return prefab && word(prefab,16)===0;
    });
  }
  function createGodRow(menu) {
    const {asm}=engine;
    const standard=defaultButton(menu);
    if (!standard || !word(standard,8) || !word(standard,24) || !word(standard,32)) return null;
    const source=asm.transform(standard,0);
    const content=asm.getParent(source,0);
    const button=asm.cloneInto(standard,content,0,0);
    const buttonTransform=asm.transform(button,0);
    asm.moveSibling(buttonTransform,asm.siblingIndex(source,0)+1,0);
    const name=word(button,32);
    const text=asm.cloneInto(word(button,24),asm.getParent(name,0),0,0);
    const label=asm.transform(text,0);
    withVector(out=>{
      for (const [get,set] of [
        [asm.anchorsMin,asm.setAnchorsMin],[asm.anchorsMax,asm.setAnchorsMax],
        [asm.pivot,asm.setPivot],[asm.anchored,asm.setAnchored],[asm.sizeDelta,asm.setSizeDelta]
      ]) {
        get(out,name,0);
        set(label,out,0);
      }
      const rgba=engine.HEAPF32;
      asm.rect(out,name,0);
      asm.fontSize(text,Math.max(10,Math.round(rgba[out/4+3]*.77)),0);
      rgba.set([.22,.18,.08,1],out/4);
      asm.graphicColor(text,out,0);
      const image=word(button,48);
      const type=asm.typeOf(word(button,72),0);
      const artwork=asm.components(asm.gameObject(image,0),type,1,1,1,0,0,0);
      rgba.set([1,.74,.24,1],out/4);
      for (const graphic of list(artwork)) if (graphic) asm.graphicColor(graphic,out,0);
    });
    const title='GOD ARROW';
    const string=asm.cloneString(title.length,0);
    for (let i=0;i<title.length;i++) engine.HEAPU16[(string+12)/2+i]=title.charCodeAt(i);
    asm.setText(text,string,0);
    asm.alignText(text,3,0);
    asm.overflowText(text,1,0);
    asm.raycastTarget(text,0,0);
    asm.setActive(asm.gameObject(name,0),0,0);
    asm.setActive(asm.gameObject(text,0),1,0);
    const stats=word(button,52);
    if (stats) asm.setActive(asm.gameObject(stats,0),0,0);
    // These are the cloned row's own colors. Stock rows keep their palette.
    engine.HEAPF32.set([.99,.73,.24,1],(button+76)/4);
    engine.HEAPF32.set([.91,.77,.45,1],(button+92)/4);
    asm.initButton(button,2147483647,0);
    asm.unselectArrowButton(button,0);
    return {button,content,visible:false,highlighted:false};
  }

  function removeGodRow(menu) {
    const row=menu.row;
    if (!row || !word(row.button,8)) return;
    const {asm}=engine;
    if (row.previous && word(row.previous,8)) asm.selectArrowButton(row.previous,0);
    asm.destroy(asm.gameObject(row.button,0),0);
  }

  function updatePicker(seat) {
    const menu = pickers.get(seat);
    if (!menu) return;
    syncGodRow(seat,menu);
    const target=menuSeat(seat,menu);
    const enabled = active(target,'arrows');
    if (enabled === menu.enabled) return;
    menu.enabled = enabled;
    for (const button of list(word(menu.listView,16))) {
      if (!button || !word(button,8)) continue;
      const prefab = word(button,20);
      if (!prefab || word(prefab,20) <= menu.score) continue;
      const {asm,HEAPU8}=engine;
      const ad=word(button,40);
      const gameObject=ad && asm.gameObject(ad,0);
      const isAd=byte(button,140);
      if (isAd && gameObject) {
        if (enabled) {
          if (asm.activeSelf(gameObject,0)) menu.availableAds.add(button);
          asm.setActive(gameObject,0,0);
        } else if (menu.availableAds.delete(button)) {
          asm.setActive(gameObject,1,0);
        }
      }
      // Keep existing ad-button listeners intact. Hiding their badge makes the
      // native listener choose the arrow immediately during an owner grant.
      if (enabled && isAd) HEAPU8[button+140]=0;
      try { asm.initButton(button,enabled ? 2147483647 : menu.score,0); }
      finally { HEAPU8[button+140]=isAd; }
    }
  }

  // Solo has three native loadout slots. Equip God Arrow in the current one
  // without writing its temporary default-arrow backing ID to PlayerPrefs.
  function selectedGodSlot() {
    return soloGodSlot && word(soloGodSlot.slots,36)===soloGodSlot.index;
  }

  function chooseSlot(slots,index) {
    engine.asm.setToggle(word(word(slots,24),16+index*4),1,0);
  }

  function equipGodSlot(menu) {
    const slots=word(menu.picker,20);
    if (!slots || !word(slots,32)) return false;
    syncSlotCapacity();
    if (soloSlots?.slots===slots && soloSlots.count===1) {
      if (soloGodSlot && !selectedGodSlot()) chooseSlot(slots,1);
      return Boolean(soloGodSlot);
    }
    return setGodSlot(slots,word(slots,36));
  }

  function setGodSlot(slots,index) {
    const image=word(word(slots,28),16+index*4);
    if (index>=word(slots,44) || !image || !word(image,8)) return false;
    if (soloGodSlot?.slots===slots && soloGodSlot.index===index) return true;
    releaseGodSlot(true);
    const {asm,HEAPF32:f}=engine;
    const original=word(word(slots,32),16+index*4);
    const color=withVector(out=>{
      asm.imageColor(out,image,0);
      const color=f.slice(out/4,out/4+4);
      f.set([1,.74,.24,1],out/4);
      asm.graphicColor(image,out,0);
      return color;
    });
    soloGodSlot={slots,index,image,original,color};
    if (selectedGodSlot()) asm.equipCurrentSlot(slots,0,0,0);
    else asm.equipSlot(slots,0,index,0,0);
    return true;
  }

  function releaseGodSlot(restoreArrow) {
    if (!soloGodSlot) return;
    const wasSelected=selectedGodSlot();
    const {slots,index,image,original,color}=soloGodSlot;
    soloGodSlot=undefined;
    if (!word(image,8)) return;
    const {asm,HEAPF32:f}=engine;
    if (restoreArrow) {
      if (wasSelected) asm.equipCurrentSlot(slots,original,0,0);
      else asm.equipSlot(slots,original,index,0,0);
    }
    withVector(out=>{
      f.set(color,out/4);
      asm.graphicColor(image,out,0);
    });
  }

  function syncSlotCapacity() {
    if (!soloSlots || soloSlots.count!==1) return;
    const {slots}=soloSlots;
    const enabled=active(0,'god');
    if (enabled===soloSlots.expanded || !word(slots,8)) return;
    const {asm,HEAPU32}=engine;
    if (!enabled && word(slots,36)===1) chooseSlot(slots,0);
    if (!enabled) releaseGodSlot(true);
    soloSlots.expanded=enabled;
    HEAPU32[(slots+44)/4]=enabled ? 2 : 1;
    for (const offset of [24,28]) {
      const items=word(slots,offset);
      for (const index of [0,1]) {
        const item=word(items,16+index*4);
        asm.setActive(asm.gameObject(item,0),Number(enabled),0);
      }
    }
    const swipe=word(slots,16);
    if (swipe) asm.setActive(asm.gameObject(swipe,0),Number(enabled),0);
    if (enabled) setGodSlot(slots,1);
  }

  on(31,(m,slots,count)=>{
    engine=m;
    if (soloGodSlot?.slots===slots) releaseGodSlot(false);
    soloSlots={slots,count,expanded:true};
  });
  on(32,()=>syncSlotCapacity());

  function pickRegularSolo(picker) {
    const slots=word(picker,20);
    if (soloGodSlot?.slots===slots && selectedGodSlot()) {
      if (soloSlots?.slots===slots && soloSlots.count===1) chooseSlot(slots,0);
      else releaseGodSlot(false);
    }
    selected[0]=false;
    for (const [actor,seat] of players) if (seat===0) regularArrows.delete(actor);
  }
  function clearGodSelection(seat) {
    selected[seat]=false;
    for (const [actor,player] of players) if (player===seat) regularArrows.delete(actor);
    for (const [index,menu] of pickers) {
      if (menuSeat(index,menu)!==seat || !menu.row) continue;
      // The native handler applies its own highlight after this callback.
      menu.row.previous=0;
      syncGodRow(index,menu);
    }
  }

  // Unity subscribes click handlers only for buttons unlocked at menu creation.
  // Send clicks on the additional, temporarily available buttons to the same
  // picker. Keep its real score so borrowed selections are not saved.
  function pick(m,control) {
    for (const [seat,menu] of pickers) {
      const target=menuSeat(seat,menu);
      if (menu.row && word(menu.row.button,16)===control) {
        if (active(target,'god')) {
          selected[target]=mode!=='single' || !equipGodSlot(menu);
          syncGodRow(seat,menu);
        }
        return;
      }
      const button=list(word(menu.listView,16)).find(b=>b && word(b,16)===control);
      if (!button || !byte(button,152)) continue;
      if (mode==='single') pickRegularSolo(menu.picker);
      else if (selected[target]) clearGodSelection(target);
      if (!menu.enabled || word(word(button,20),20)<=menu.score || byte(button,140)) return;
      const choose=mode==='coop' ? m.asm.coopPick : mode==='pvp' ? m.asm.pvpPick : m.asm.soloPick;
      choose(menu.picker,button,0);
      return;
    }
  }
  on(12,(m,control,event)=>{if (engine && !word(event,268)) pick(m,control);});
  on(13,pick);

  function update(m,input,keyboard) {
    engine = m;
    const seat = word(input,32) === 273 ? 1 : 0;
    const actor = word(input,24);
    staminaActor = actor && active(seat,'stamina') ? actor : 0;
    reloadActor = actor && active(seat,'reload') ? actor : 0;
    reloadInput=reloadActor ? input : 0;
    reloadKeyboard=keyboard;
    refillStamina(staminaActor);
    if (!actor) return;
    const bow = word(actor,28);
    players.set(actor,seat);
    if (bow) bows.set(bow,actor);
    if (mode==='single') {
      syncSlotCapacity();
      if (!active(0,'god')) releaseGodSlot(true);
    }
    updatePicker(seat);
    updateAmmo(actor,bow,seat);
    if (!options[seat] || byte(actor,92)) return;
    if (!bow || !active(seat,'reload')) return;
    const magazine = word(bow,28);
    if (byte(bow,36) && magazine && m.HEAP32[(magazine+24)/4]<=0) {
      // Refill before the native shop consumes its last slot and starts a timer.
      const slots=word(magazine,20);
      if (slots && word(slots,12)>0) m.asm.refill(magazine,0);
    }
    if (byte(actor,93)) chargeBow(bow);
  }

  function chargeBow(bow) {
    const string=word(bow,16), middle=word(string,24);
    if (!middle || byte(string,52)) return;
    const {asm,HEAPF32:f}=engine;
    withVector(out=>{
      asm.localPosition(out,middle,0);
      f[out/4]=f[(string+32)/4];
      asm.setLocalPosition(middle,out,0);
    });
    asm.pullString(string,0,0);
  }

  on(1,(m,input)=>update(m,input,true));
  on(2,(m,input)=>update(m,input,false));
  on(14,()=>{
    refillStamina(staminaActor);
    if (alive(reloadActor)) {
      const {asm}=engine;
      const input=reloadInput;
      const held=reloadKeyboard ?
        Boolean(asm.keyHeld(word(input,40),0) || asm.keyHeld(word(input,44),0) ||
          window.archersHold?.(players.get(reloadActor))) : Boolean(window.archersHold?.(0));
      if (!byte(reloadActor,93) && held && !asm.uiBlocksInput(word(input,16),0)) {
        asm.tryNock(reloadActor,0);
      }
      const bow=word(reloadActor,28);
      if (byte(reloadActor,93) && readyToFire(word(bow,40))) {
        chargeBow(bow);
        // Standard arrows fire on the press itself. Only burst inputs have a cooldown float.
        engine.HEAPU8[reloadInput+52]=0;
        asm.fire(reloadActor,0);
        if (byte(bow,36)) engine.HEAPF32[(reloadInput+56)/4]=0;
      }
    }
    staminaActor=reloadActor=reloadInput=0;
  });
  function readyToFire(arrow) {
    if (!arrow || justNocked.has(arrow)) return false;
    const gunFire = 7390;
    return word(word(arrow,0),248)!==gunFire || gunReady.has(arrow);
  }
  function refillStamina(actor) {
    if (!alive(actor)) return;
    const {asm,HEAPF32:f}=engine;
    const missing=f[(actor+136)/4]-f[(actor+140)/4];
    if (missing>0) asm.changeStamina(actor,missing,0,0);
  }


  function withVector(fn,size=32) {
    const stack = engine.stackSave();
    try { return fn(engine.stackAlloc(size)); }
    finally {engine.stackRestore(stack);}
  }

  function updateAmmo(actor,bow,seat) {
    if (!bow || byte(actor,92) || byte(actor,93)) return;
    const loaded=word(actor,32);
    const override=regularArrows.get(actor);
    if (!selected[seat]) {
      if (override && loaded===override.standard) setAmmo(actor,bow,override.original);
      regularArrows.delete(actor);
      return;
    }
    if (!loaded || loaded===override?.standard) return;
    const menu=pickers.get(seat) || pickers.get(0);
    if (!menu) return;
    const button=defaultButton(menu);
    const standard=button && word(button,20);
    if (!standard) return;
    regularArrows.set(actor,{original:loaded,standard});
    if (loaded!==standard) setAmmo(actor,bow,standard);
  }
  function setAmmo(actor,bow,prefab) {
    engine.HEAPU32[(actor+32)/4]=prefab;
    engine.asm.initBow(bow,prefab,0);
  }
  function isGodArrow(actor,arrow) {
    const override=regularArrows.get(actor);
    const seat=players.get(actor);
    if (!active(seat,'god') || word(arrow,16)!==0) return false;
    return (mode==='single' && selectedGodSlot()) || (override && selected[seat]);
  }

  // Use the renderer type already loaded by the native game.
  function sprites(actor,component) {
    return objectSprites(actor,engine.asm.gameObject(component,0));
  }
  function objectSprites(actor,object) {
    const {asm} = engine;
    const head = word(word(actor,16),16);
    const first = word(word(head,56),16);
    if (!first) return [];
    return list(asm.components(object,asm.typeOf(first,0),1,1,1,0,0,0));
  }
  function tintArrow(actor,arrow) {
    if (styles.has(arrow)) return;
    const {asm,HEAPF32:f} = engine;
    const colors = withVector(out => sprites(actor,arrow).filter(sprite=>sprite && word(sprite,8))
      .map(sprite => {
        asm.getColor(out,sprite,0);
        const original=f.slice(out/4,out/4+4);
        f.set([original[0],original[1]*.75,original[2]*.25,original[3]],out/4);
        asm.setColor(sprite,out,0);
        return [sprite,original];
      }));
    styles.set(arrow,{colors});
  }
  function restoreStyle(arrow) {
    const style=styles.get(arrow);
    if (!style) return;
    styles.delete(arrow);
    const {asm,HEAPF32:f} = engine;
    withVector(out => {
      for (const [sprite,color] of style.colors) {
        if (!word(sprite,8)) continue;
        f.set(color,out/4);
        asm.setColor(sprite,out,0);
      }
      for (const [component,scale] of style.scales || []) {
        if (!word(component,8)) continue;
        f.set(scale,out/4);
        asm.setScale(asm.transform(component,0),out,0);
      }
    });
  }

  on(3, (m,bow,arrow) => {
    const actor = bows.get(bow);
    // Let new specialty projectiles run their native initialization before auto-fire.
    if (actor && arrow && word(arrow,16)!==0) justNocked.add(arrow);
    if (actor && isGodArrow(actor,arrow)) tintArrow(actor,arrow);
    else restoreStyle(arrow);
  });
  on(4, (m,actor) => {
    if (!players.has(actor) || !byte(actor,93)) return;
    const bow=word(actor,28);
    const arrow=word(bow,40);
    if (!arrow) return;
    if (active(players.get(actor),'reload')) chargeBow(bow);
    if (isGodArrow(actor,arrow)) {
      tintArrow(actor,arrow);
      flying.set(arrow,{seat:players.get(actor),elapsed:0});
    } else {
      restoreStyle(arrow);
    }
  });
  on(6, (m,arrow) => {
    styles.delete(arrow);
    flying.delete(arrow);
    gunReady.delete(arrow);
    justNocked.delete(arrow);
  });
  on(27, (m,arrow) => gunReady.add(arrow));
  window.retainGodArrow=arrow=>flying.has(arrow);
  window.godArrowBusy=actor=>{
    const seat=players.get(actor);
    if (!active(seat,'god') || !(selected[seat] || (mode==='single' && selectedGodSlot()))) return false;
    for (const flight of flying.values()) if (flight.seat===seat) return true;
    return false;
  };
  on(25,(m,arrow)=>{
    if (activeRains.delete(arrow)) spentRains.add(arrow);
  });
  on(26,(m,rain)=>{
    engine=m;
    const arrow=word(rain,16);
    spentRains.delete(arrow);
    if (arrow) activeRains.add(arrow);
  });
  window.rainSourceDone=iterator=>{
    const arrow=word(word(iterator,16),16);
    if (!arrow || !word(arrow,8)) return true;
    if (spentRains.delete(arrow)) return true;
    activeRains.add(arrow);
    return false;
  };
  on(10, (m,actor) => enemies.add(actor));
  on(11, (m,actor) => {
    if (players.has(actor)) bows.delete(word(actor,28));
    enemies.delete(actor);
    players.delete(actor);
    regularArrows.delete(actor);
  });
  function effectView(camera,out) {
    const {asm,HEAPF32:f}=engine;
    const i=out/4;
    f.set([0,0,0],i);
    asm.project(out+16,camera,out,0);
    const x=f[i+4], y=f[i+5];
    f.set([1,1,0],i);
    asm.project(out+16,camera,out,0);
    return {x,y,scaleX:f[i+4]-x,scaleY:f[i+5]-y};
  }

  function project(component,camera,out) {
    if (!component || !word(component,8)) return null;
    const {asm,HEAPF32:f}=engine;
    const i=out/4;
    asm.position(out,asm.transform(component,0),0);
    asm.project(out+16,camera,out,0);
    return [f[i+4],canvas.height-f[i+5]];
  }

  function spriteMesh(renderer,camera,out) {
    const {asm,HEAPF32:f,HEAPU16}=engine;
    if (!word(renderer,8) || !asm.rendererActive(renderer,0) ||
        !asm.activeInHierarchy(asm.gameObject(renderer,0),0)) return null;
    asm.getColor(out,renderer,0);
    if (f[out/4+3]<=.08) return null;
    const sprite=asm.sprite(renderer,0);
    if (!sprite) return null;
    const vertices=asm.spriteVertices(sprite,0);
    const indices=asm.spriteTriangles(sprite,0);
    if (!vertices || !indices) return null;
    const transform=asm.transform(renderer,0);
    const layer=asm.layerValue(asm.sortingLayer(renderer,0),0);
    const order=asm.sortingOrder(renderer,0);
    asm.position(out,transform,0);
    const z=f[out/4+2];
    const count=word(vertices,12);
    const points=Array.from({length:count},(_,index)=>{
      const offset=(vertices+16+index*8)/4;
      f.set([f[offset],f[offset+1],0],out/4);
      asm.transformPoint(out+16,transform,out,0);
      asm.project(out,camera,out+16,0);
      return [f[out/4],canvas.height-f[out/4+1]];
    });
    const triangles=HEAPU16.slice((indices+16)/2,(indices+16)/2+word(indices,12));
    return {points,triangles,layer,order,z};
  }

  function melt(victim,out) {
    let cut;
    const {asm}=engine;
    const camera=asm.camera(0);
    if (camera && window.meltArcher) {
      const parts=list(word(victim,16));
      const head=project(parts[0],camera,out);
      const pelvis=project(parts[4],camera,out);
      if (head && pelvis) {
        const bow=word(victim,28);
        const helmet=word(victim,68);
        const arrow=byte(victim,93) && word(bow,40);
        const root=asm.transform(victim,0);
        const renderers=new Set(sprites(victim,victim));
        const groupByRenderer=new Map();
        const gear=[];
        const bodyRenderers=new Set(parts.flatMap(part=>list(word(part,56))));
        function group(kind,anchor,items) {
          const members=items.filter(renderer=>renderer && !groupByRenderer.has(renderer));
          const id=gear.length+1;
          gear.push({kind,anchor});
          for (const renderer of members) {
            renderers.add(renderer);
            groupByRenderer.set(renderer,id);
          }
          return id;
        }
        if (arrow && word(arrow,8)) {
          group('weapon',project(word(victim,20),camera,out),sprites(victim,arrow));
        }
        let bowGroup=0;
        if (bow && word(bow,8)) {
          const holder=word(victim,24);
          const transform=asm.transform(bow,0);
          const belongs=asm.isChildOf(transform,root,0);
          const held=belongs && holder && word(holder,8) && asm.behaviourEnabled(holder,0) &&
            word(holder,20)===word(bow,20);
          if (belongs) {
            const grip=asm.getParent(transform,0);
            bowGroup=group('weapon',held ? project(grip,camera,out) : null,sprites(victim,bow));
          }
        }
        if (helmet && word(helmet,8)) {
          const helmetTransform=asm.transform(helmet,0);
          const headTransform=asm.transform(parts[0],0);
          const joint=word(helmet,28);
          const strapped=joint && word(joint,8) && asm.behaviourEnabled(joint,0) &&
            asm.connectedBody(joint,0)===word(parts[0],36);
          const mounted=asm.isChildOf(helmetTransform,headTransform,0);
          if (mounted || strapped || asm.isChildOf(helmetTransform,root,0)) {
            group('armor',mounted || strapped ? head : null,sprites(victim,helmet));
          }
        }
        const shoulder=players.has(victim) && word(victim,96);
        if (shoulder && word(shoulder,8) && asm.activeInHierarchy(shoulder,0)) {
          group('armor',project(parts[11],camera,out),objectSprites(victim,shoulder));
        }
        for (const part of parts) {
          if (!part || !word(part,8) || !byte(part,32) || !asm.isChildOf(asm.transform(part,0),root,0)) continue;
          const armor=sprites(victim,part).filter(renderer=>!bodyRenderers.has(renderer));
          if (armor.length) group('armor',byte(part,104) ? null : project(part,camera,out),armor);
        }
        const meshes=[];
        for (const renderer of renderers) {
          if (!renderer) continue;
          const mesh=spriteMesh(renderer,camera,out);
          if (mesh) meshes.push({...mesh,group:groupByRenderer.get(renderer) || 0});
        }
        const string=bowGroup && word(bow,16);
        const line=[20,24,28].map(offset=>project(word(string,offset),camera,out)).filter(Boolean);
        const view=effectView(camera,out);
        cut=window.meltArcher({head,pelvis,meshes,gear,line,bowGroup,view});
        for (const sprite of renderers) {
          if (sprite && word(sprite,8)) asm.rendererEnabled(sprite,0,0);
        }
        const stringRenderer=word(string,16);
        if (stringRenderer && word(stringRenderer,8)) asm.rendererEnabled(stringRenderer,0,0);
      }
    }
    asm.defeat(victim,0,0);
    return cut;
  }

  function castPlatform(out,x,y,endX,endY) {
    const dx=endX-x, dy=endY-y;
    const distance=Math.hypot(dx,dy);
    if (distance<.001) return null;
    const {asm,HEAPF32:f,HEAPU32:u}=engine;
    const i=out/4;
    f.set([x,y,dx/distance,dy/distance],i+12);
    // Layer 1 is the same platform layer used by the native jump ray.
    asm.cast2D(out,out+48,out+56,distance,2,0);
    if (!u[i+8] || f[i+7]<=0) return null;
    return {x:f[i+2],y:f[i+3],nx:f[i+4],ny:f[i+5],fraction:f[i+7]};
  }

  function alive(actor) {
    return actor && word(actor,8) && !byte(actor,92);
  }
  function playGoldExplosion() {
    const sound=word(word(word(2810568,0),92),0);
    if (!sound || !word(sound,8)) return;
    engine.asm.playExplosion(sound,0);
    engine.asm.playArmorHit(sound,.46,0);
  }

  function moveSplit(transform,flight,out,dt) {
    const [x,y,z]=flight.position;
    if (!flight.looseArrow) {
      const direction=Math.sign(flight.velocity[0]) || 1;
      const length=flight.tail ? Math.hypot(flight.tail.x,flight.tail.y) : .75;
      flight.looseArrow={
        x,y,angle:flight.heading,vx:direction*1.45,vy:2.2,spin:direction*4.2,
        contacts:[[0,0],[-length*.5,0],[-length,0]],inverseInertia:2.3
      };
    }
    const arrow=flight.looseArrow;
    flight.cut.move(arrow,dt,(x,y,endX,endY)=>castPlatform(out,x,y,endX,endY));
    flight.position=[arrow.x,arrow.y,z];
    flight.velocity=[arrow.vx,arrow.vy];
    flight.heading=arrow.angle;
    positionFlight(transform,flight,out,dt,arrow.angle);
  }

  function follow(arrow, flight, out, dt) {
    const {asm,HEAPF32:f}=engine;
    const transform=asm.transform(arrow,0);
    if (flight.cut) {
      const cutDuration=.66;
      const restDuration=.34;
      const wasCutting=flight.cutTime<cutDuration;
      flight.cutTime+=dt;
      if (wasCutting) {
        const time=Math.min(1,flight.cutTime/cutDuration);
        const progress=time*(.78+.22*time);
        const [cutX,cutY]=flight.cut.advance(progress);
        const blend=Math.min(1,time/.30);
        const offset=1-blend*blend*(3-2*blend);
        const [offsetX,offsetY]=flight.cutOffset;
        const x=cutX+offsetX*offset, y=cutY+offsetY*offset;
        const [oldX,oldY,z]=flight.position;
        flight.position=[x,y,z];
        flight.velocity=[(x-oldX)/dt,(y-oldY)/dt];
        positionFlight(transform,flight,out,dt,Math.atan2(Math.min(-.02,y-oldY),x-oldX));
      } else {
        moveSplit(transform,flight,out,dt);
      }
      if (flight.cutTime>=cutDuration+restDuration) {
        flight.cut.explode(flight.position[0],flight.position[1]);
        playGoldExplosion();
        remove(arrow);
      }
      return;
    }
    const targets=mode==='pvp' ? players : enemies;
    const previous=flight.target;
    if (mode==='pvp' && nativeGame && !byte(nativeGame.game,40)) {
      flight.target=undefined;
    } else if (!targets.has(flight.target) || !alive(flight.target)) {
      flight.target=Array.from(targets.keys()).find(p=>players.get(p)!==flight.seat && alive(p));
    }
    if (previous!==flight.target) flight.diving=false;
    const index=out/4;
    if (!flight.position) startFlight(arrow,flight,out);
    flight.elapsed+=dt;
    const [x,y,z]=flight.position;
    let [vx,vy]=flight.velocity;
    const head=flight.target && word(word(flight.target,16),16);
    let headX,headY,headingHint;
    if (head && word(head,8)) {
      asm.position(out,asm.transform(head,0),0);
      headX=f[index];
      headY=f[index+1];
      const dx=headX-x;
      const height=y-headY;
      if (height<0) flight.diving=false;
      if (height>=1.85 && Math.abs(dx)<.58 && vy<3.5) flight.diving=true;
      if (flight.diving) {
        // Ease into a steep descent instead of changing velocity at the apex.
        const speed=Math.min(12,Math.max(8,flight.launchSpeed*.47));
        const sideways=Math.max(-speed*.7,Math.min(speed*.7,dx*9));
        const steer=1-Math.exp(-dt*9);
        vx+=(sideways-vx)*steer;
        vy+=(-speed-vy)*steer;
        headingHint=Math.atan2(-speed,sideways);
      } else {
        const rise=headY+2.35-y;
        const distance=Math.hypot(dx,rise);
        const speed=Math.min(flight.launchSpeed,Math.max(5,distance*7));
        const steer=1-Math.exp(-dt*(flight.elapsed<.13 ? 4 : 10));
        vx+=(dx/Math.max(.1,distance)*speed-vx)*steer;
        vy+=(rise/Math.max(.1,distance)*speed-vy)*steer;
      }
    } else {
      const targetHeading=arenaHeading(flight.position,vx,vy,out);
      if (targetHeading!==undefined) {
        const heading=Math.atan2(vy,vx);
        const correction=targetHeading-heading;
        const error=Math.atan2(Math.sin(correction),Math.cos(correction));
        const turn=3.6*dt;
        const guided=heading+Math.max(-turn,Math.min(turn,error));
        const speed=Math.hypot(vx,vy)+(10-Math.hypot(vx,vy))*Math.min(1,dt*5);
        vx=Math.cos(guided)*speed;
        vy=Math.sin(guided)*speed;
      }
      vy-=gravity*dt;
    }
    const stepX=vx*dt, stepY=vy*dt;
    const stepSquared=stepX*stepX+stepY*stepY;
    if (flight.diving && headX!==undefined && vy<0 && stepSquared>0) {
      const dx=headX-x,dy=headY-y;
      const nearest=Math.max(0,Math.min(1,(dx*stepX+dy*stepY)/stepSquared));
      if (Math.hypot(dx-nearest*stepX,dy-nearest*stepY)<.30) {
        flight.position=[x+nearest*stepX,y+nearest*stepY,z];
        flight.velocity=[vx,vy];
        positionFlight(transform,flight,out,dt,headingHint);
        flight.cut=melt(flight.target,out);
        flight.cutTime=0;
        if (flight.cut) {
          const [cutX,cutY]=flight.cut.advance(0);
          flight.cutOffset=[flight.position[0]-cutX,flight.position[1]-cutY];
        } else remove(arrow);
        return;
      }
    }
    flight.position=[x+stepX,y+stepY,z];
    flight.velocity=[vx,vy];
    positionFlight(transform,flight,out,dt,headingHint);
  }

  function arenaHeading(position,vx,vy,out) {
    const {asm,HEAPF32:f}=engine;
    const camera=asm.camera(0);
    if (!camera) return;
    f.set(position,out/4);
    asm.project(out+16,camera,out,0);
    const x=f[out/4+4]/canvas.width, y=f[out/4+5]/canvas.height;
    const outside=x<.07 || x>.93 || y<.1 || y>.9;
    const leaving=(x<.24 && vx<0) || (x>.76 && vx>0) || (y<.25 && vy<0) || (y>.8 && vy>0);
    if (!outside && !leaving) return;
    asm.position(out,asm.transform(camera,0),0);
    return Math.atan2(f[out/4+1]-position[1],f[out/4]-position[0]);
  }

  function startFlight(arrow,flight,out) {
    const {asm,HEAPF32:f}=engine;
    const index=out/4;
    const transform=asm.transform(arrow,0);
    const body=word(arrow,28);
    let vx=0,vy=0;
    if (body) {
      asm.velocity(out,body,0);
      vx=f[index];
      vy=f[index+1];
      asm.simulate(body,0,0);
    }
    asm.position(out,transform,0);
    flight.position=f.slice(index,index+3);
    const [x,y]=flight.position;
    const tail=word(arrow,24);
    if (tail && word(tail,8)) {
      const tailBody=word(tail,16);
      if (tailBody) asm.simulate(tailBody,0,0);
      const tailTransform=asm.transform(tail,0);
      if (mode==='pvp' && asm.getParent(tailTransform,0)!==transform) asm.setParent(tailTransform,transform,0);
      asm.position(out,tailTransform,0);
      flight.tail={component:tail,x:(f[index]-x)*arrowScale,y:(f[index+1]-y)*arrowScale,z:f[index+2]};
      asm.getAngles(out,tailTransform,0);
      flight.tail.angle=f[index+2];
    }
    if (mode==='pvp') {
      if (asm.getParent(transform,0)) asm.setParent(transform,0,0);
      asm.persistObject(asm.gameObject(arrow,0),0);
      flight.persistent=true;
    }
    flight.direction=flight.tail ? Math.atan2(-flight.tail.y,-flight.tail.x) : 0;
    const launchSpeed=Math.hypot(vx,vy);
    const heading=launchSpeed>.5 ? Math.atan2(vy,vx) : flight.direction;
    const speed=Math.min(37,Math.max(18,launchSpeed));
    flight.launchSpeed=speed;
    flight.heading=heading;
    flight.velocity=[Math.cos(heading)*speed,Math.sin(heading)*speed];
    asm.getAngles(out,transform,0);
    flight.angle=f[index+2];
    const style=styles.get(arrow);
    style.scales=[];
    for (const component of [arrow,flight.tail?.component]) {
      if (!component) continue;
      const partTransform=asm.transform(component,0);
      if (component!==arrow && asm.getParent(partTransform,0)===transform) continue;
      asm.getScale(out,partTransform,0);
      style.scales.push([component,f.slice(index,index+3)]);
      f[index]*=arrowScale;
      f[index+1]*=arrowScale;
      asm.setScale(partTransform,out,0);
    }
  }

  function positionFlight(transform,flight,out,dt,heading=Math.atan2(flight.velocity[1],flight.velocity[0])) {
    const {asm,HEAPF32:f}=engine;
    const index=out/4;
    const [x,y]=flight.position;
    f.set(flight.position,index);
    asm.setPosition(transform,out,0);
    const error=heading-flight.heading;
    const step=Math.atan2(Math.sin(error),Math.cos(error))*Math.min(1,dt*13);
    const maxTurn=dt*5.2;
    flight.heading+=Math.max(-maxTurn,Math.min(maxTurn,step));
    const turn=flight.heading-flight.direction;
    f.set([0,0,flight.angle+turn*radiansToDegrees],index);
    asm.setAngles(transform,out,0);
    const tail=flight.tail;
    if (!tail || !word(tail.component,8)) return;
    const tailTransform=asm.transform(tail.component,0);
    const cos=Math.cos(turn), sin=Math.sin(turn);
    f.set([x+tail.x*cos-tail.y*sin,y+tail.x*sin+tail.y*cos,tail.z],index);
    asm.setPosition(tailTransform,out,0);
    f.set([0,0,tail.angle+turn*radiansToDegrees],index);
    asm.setAngles(tailTransform,out,0);
  }
  function remove(arrow) {
    const flight=flying.get(arrow);
    flying.delete(arrow);
    restoreStyle(arrow);
    if (!word(arrow,8)) return;
    const {asm}=engine;
    asm.removeArrow(arrow,0);
    if (flight?.persistent) asm.destroy(asm.gameObject(arrow,0),0);
  }
  window.updateArchers = () => {
    justNocked.clear();
    updateScore();
    if (flying.size) {
      const dt=Math.min(.06,engine.asm.delta(0));
      if (dt>0) withVector(out => {
        for (const [arrow,flight] of flying) {
          if (!word(arrow,8)) {
            styles.delete(arrow);
            flying.delete(arrow);
          } else follow(arrow,flight,out,dt);
        }
      },64);
    }
    if (window.goldEffectsActive?.()) {
      const camera=engine.asm.camera(0);
      if (camera) withVector(out=>{
        const view=effectView(camera,out);
        window.updateGoldEffects(view,(x,y,endX,endY)=>castPlatform(out,x,y,endX,endY));
      },64);
    }
  };
})();
