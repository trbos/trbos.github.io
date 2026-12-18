// Small adapter for the published WebGL build. The player verifies the download
// before this runs. Keep its original Wasm and the player's saves untouched.
(() => {
  'use strict';
  const slot = 85465;
  const events = new Map();
  let engine;
  function leb(n) {
    const bytes = [];
    do { bytes.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n);
    return bytes;
  }

  async function prepare(buffer) {
    const bytes = new Uint8Array(buffer);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      b => b.toString(16).padStart(2, '0')).join('');
    if (hash !== '385197d83e01941d5ecd45a0985ca2607e65640359e6d6c21367de5e0d54f2c4') {
      throw Error('Unknown Archers build');
    }
    // Reserve table entries for the game callbacks.
    // Inserting calls at method boundaries keeps all existing indices stable.
    const changes = [[0xf8f3, 6, [...leb(slot+2),...leb(slot+2)]]];
    let growth = 0;
    function listen(offset, length, locals, kind, arg) {
      const size = leb(length);
      const body = offset + size.length;
      const call = [0x41,kind,0x20,0, ...(arg === undefined ? [0x41,0] : [0x20,arg]),
        0x41,...leb(slot),0x11,2,0];
      if (kind===31) {
        // Wire the native second slot even on a fresh save. The adapter can
        // then expose it for a grant without reinitializing the HUD.
        call.push(0x20,1,0x41,2,0x20,1,0x41,2,0x4e,0x1b,0x21,1);
      }
      let extra = call.length;
      if (kind===31) {
        const after=[0x41,32,0x20,0,0x41,0,0x41,...leb(slot),0x11,2,0];
        changes.push([body+length-1,0,after]);
        extra+=after.length;
      }
      // Restore granted stamina after the current input has been processed,
      // before Unity renders its meter. The four updates end in a single exit.
      if (kind===1 || kind===2) {
        const after = [0x41,14,0x41,0,0x41,0,0x41,...leb(slot),0x11,2,0];
        changes.push([body+length-1,0,after]);
        extra += after.length;
      }
      const next = leb(length + extra);
      changes.push([offset, size.length, next], [body+locals, 0, call]);
      growth += extra + next.length - size.length;
    }
    // KeyboardInput.Update and KeyboardBurstInput.Update
    listen(17258231,314,3,1);
    listen(17258845,376,5,1);
    // ClickInput.Update and ClickBurstInput.Update
    listen(17259424,370,5,2);
    listen(17260121,371,7,2);
    // Bow.SetArrow, Stickman.Fire,
    // Arrow.OnDestroy, ArrowPick.Init, ArrowPickPvE.Init and ArrowPickPvP.Init.
    listen(10768932,294,3,3,1);
    listen(943347,65,1,4);
    listen(17254731,173,1,6);
    listen(10782876,829,3,7,1);
    listen(17273945,1817,3,8,1);
    listen(17272879,111,1,9,1);

    // BotStickman.Update and Stickman.OnDestroy.
    listen(17337969,112,3,10);
    listen(17329690,58,1,11);

    // Unity Button.OnPointerClick / OnSubmit for temporary borrowed arrows.
    listen(11751804,119,1,12,1);
    listen(11751547,255,1,13);

    listen(17297394,788,3,20);
    listen(17291593,1723,3,21);
    listen(17287915,958,3,22);
    listen(2525421,4654,5,23);
    listen(3460116,290,3,25);
    listen(17256802,67,1,26);

    // GunArrow.Start initializes the muzzle and the normal on-impact sequence.
    listen(17226524,324,3,27);

    // ArrowSlots.Init exposes the native HUD when the rule grants a slot.
    listen(10797625,895,3,31,1);

    // Track the native Settings GameObject for the lifetime of its scene.
    listen(5778427,395,5,33);
    listen(17343110,12,1,34);

    // Limit keyboard and swipe switching to the currently enabled native slots.
    const slotCount=[0x20,0,0x28,2,44];
    const eligible=index=>[...slotCount,0x41,index,0x4e,0x71];
    const lastSlot=[...slotCount,0x41,1,0x6b];
    changes.push(
      [17271959,1,leb(123+2*eligible(2).length)],
      [17271992,0,eligible(2)],[17272012,0,eligible(3)],
      [17271636,1,leb(63+2*(lastSlot.length-2))],
      [17271655,2,lastSlot],[17271659,2,lastSlot]
    );
    growth+=2*eligible(2).length+1+2*(lastSlot.length-2);

    // Remove the seven-second Arrow.Fire expiry. The native arena still cleans
    // up its own projectiles when they leave the world or the round ends.
    changes.push([1023178,29,new Uint8Array(29).fill(0x01)]);

    // Stop a repeat nock before it spends stamina or consumes ammunition.
    // The typed bridge uses a negative argument for a player, positive for rain.
    const nockGuard=[0x41,0,0x20,0,0x6b,0x41,...leb(slot+1),0x11,7,0,0x04,0x40,0x41,0,0x0f,0x0b];
    changes.push([2532096,2,leb(436+nockGuard.length)],[2532103,0,nockGuard]);
    growth+=nockGuard.length;

    // End a finished storm (1), or reuse its normal wait when emissions
    // are busy (2). Replace the entire original branch, including its depth.
    const rainGuard=[
      0x20,0,0x41,...leb(slot+1),0x11,7,0,0x22,4,
      0x41,1,0x46,0x0d,0,
      0x20,4,0x41,2,0x46,0x04,0x40,
      0x20,0,0x41,2,0x36,2,8,
      0x20,0,0x20,0,0x28,2,20,0x36,2,12,
      0x20,1,0x41,0xe0,0,0x6a,0x24,0,0x41,1,0x0f,0x0b
    ];
    const rainCountCheckBytes=10;
    const rainDelta=rainGuard.length-rainCountCheckBytes;
    changes.push([17255996,2,leb(804+rainDelta)],[17256410,rainCountCheckBytes,rainGuard]);
    growth+=rainDelta;

    // Expose only the existing Unity methods used by the game adapter.
    const methods = {
      transform:522, gameObject:566, position:631, camera:12369, project:6324,
      child:3001, classType:1336, lossyScale:18589, getFontSize:23511, textWidth:23493,
      initSwitch:49478, transitionSwitch:21362,
      setParent:2179, persistObject:6059, transformPoint:7820,
      rendererActive:12349, activeInHierarchy:1966, sprite:1117,
      partCollider:3912, colliderBounds:9211,
      spriteVertices:4950, spriteTriangles:7815, cast2D:13633,
      playExplosion:21226, playArmorHit:4364,
      typeOf:10850, components:2774, rendererEnabled:2446, initButton:21216,
      activeSelf:7835, setActive:837,
      refill:21144, localPosition:1217, setLocalPosition:1867, changeStamina:49341,
      setPosition:1680, delta:1350, defeat:8658, removeArrow:8617, simulate:2325,
      initBow:21154, getColor:3685, setColor:3286, getScale:1349, setScale:1378,
      getAngles:3688, setAngles:3687, getParent:880, velocity:996,
      soloPick:48846, coopPick:48830, pvpPick:48824,
      cloneInto:18613, destroy:928, moveSibling:18592, siblingIndex:18591,
      layout:9152, cloneString:38204, setText:23524, fontSize:23510,
      equipCurrentSlot:21207, equipSlot:48847, imageColor:13458, setToggle:3868,
      alignText:3870, overflowText:4439, graphicColor:23751, raycastTarget:23749,
      anchorsMin:1965, setAnchorsMin:1964, anchorsMax:2409, setAnchorsMax:1681,
      pivot:1759, setPivot:2408, anchored:911, setAnchored:1218,
      sizeDelta:1421, setSizeDelta:1551, rect:902,
      selectArrowButton:48865, unselectArrowButton:48867, pullString:21150,
      fire:2814, tryNock:6374, keyHeld:2854, uiBlocksInput:6380, runScore:4367, pvpScore:8633
    };
    const exports = [];
    for (const [name, index] of Object.entries(methods)) {
      exports.push(...leb(name.length), ...new TextEncoder().encode(name), 0, ...leb(index));
    }
    changes.push([0xf90e,4,[...leb(0x97e+exports.length),...leb(348+Object.keys(methods).length)]],
      [0x1028e,0,exports]);
    changes.push([0x437e6,4,leb(0x1163446+growth)]);
    const chunks = [];
    let pos = 0;
    for (const [at,remove,insert] of changes.sort((a,b)=>a[0]-b[0])) {
      chunks.push(bytes.subarray(pos,at), new Uint8Array(insert));
      pos = at+remove;
    }
    return new Blob([...chunks, bytes.subarray(pos)],{type:'application/wasm'});
  }

  function attach(module) {
    engine = module;
    // Re-export the JS callback as a typed WebAssembly function for Safari.
    const adapter = new WebAssembly.Module(new Uint8Array([
      0,97,115,109,1,0,0,0,
      1,12,2,96,3,127,127,127,0,96,1,127,1,127,
      2,13,2,1,97,1,98,0,0,1,97,1,99,0,1,
      7,9,2,1,98,0,0,1,99,0,1
    ]));
    const event = (kind, self, arg) => {
      for (const fn of events.get(kind) || []) fn(engine, self, arg);
    };
    const decision=value=>value<0 ? Number(window.godArrowBusy?.(-value)===true) : window.rainAction?.(value) ?? 0;
    const callbacks=new WebAssembly.Instance(adapter,{a:{b:event,c:decision}}).exports;
    module.asm.wh.set(slot,callbacks.b);
    module.asm.wh.set(slot+1,callbacks.c);
  }
  function on(kind, fn) {
    if (!events.has(kind)) events.set(kind, []);
    events.get(kind).push(fn);
  }
  window.ArchersBridge = Object.freeze({prepare, attach, on});
})();
