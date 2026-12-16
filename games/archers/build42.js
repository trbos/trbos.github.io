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
    // Reserve one table entry for a (kind, instance, argument) callback.
    // Inserting calls at method boundaries keeps all existing indices stable.
    const changes = [[0xf8f3, 6, [...leb(slot+1),...leb(slot+1)]]];
    let growth = 0;
    function listen(offset, length, locals, kind, arg) {
      const size = leb(length);
      const body = offset + size.length;
      const call = [0x41,kind,0x20,0, ...(arg === undefined ? [0x41,0] : [0x20,arg]),
        0x41,...leb(slot),0x11,2,0];
      let extra = call.length;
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

    // Expose only the existing Unity methods used by the game adapter.
    const methods = {
      transform:522, gameObject:566, position:631, camera:12369, project:6324,
      typeOf:10850, components:2774, rendererEnabled:2446, initButton:21216,
      activeSelf:7835, setActive:837,
      refill:21144, localPosition:1217, setLocalPosition:1867, changeStamina:49341,
      setPosition:1680, delta:1350, defeat:8658, removeArrow:8617, simulate:2325,
      initBow:21154, getColor:3685, setColor:3286, getScale:1349, setScale:1378,
      getAngles:3688, setAngles:3687, getParent:880, velocity:996,
      soloPick:48846, coopPick:48830, pvpPick:48824,
      cloneInto:18613, destroy:928, moveSibling:18592, siblingIndex:18591,
      layout:9152, cloneString:38204, setText:23524, fontSize:23510,
      alignText:3870, overflowText:4439, graphicColor:23751, raycastTarget:23749,
      anchorsMin:1965, setAnchorsMin:1964, anchorsMax:2409, setAnchorsMax:1681,
      pivot:1759, setPivot:2408, anchored:911, setAnchored:1218,
      sizeDelta:1421, setSizeDelta:1551, rect:902,
      selectArrowButton:48865, unselectArrowButton:48867, pullString:21150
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
      0,97,115,109,1,0,0,0, 1,7,1,96,3,127,127,127,0,
      2,7,1,1,97,1,98,0,0, 7,5,1,1,98,0,0
    ]));
    const event = (kind, self, arg) => {
      for (const fn of events.get(kind) || []) fn(engine, self, arg);
    };
    module.asm.wh.set(slot, new WebAssembly.Instance(adapter, {a:{b:event}}).exports.b);
  }
  function on(kind, fn) {
    if (!events.has(kind)) events.set(kind, []);
    events.get(kind).push(fn);
  }
  window.ArchersBridge = Object.freeze({prepare, attach, on});
})();
