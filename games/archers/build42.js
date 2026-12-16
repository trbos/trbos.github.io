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
      const next = leb(length + call.length);
      changes.push([offset, size.length, next], [body+locals, 0, call]);
      growth += call.length + next.length - size.length;
    }
    // KeyboardInput.Update and KeyboardBurstInput.Update
    listen(17258231,314,3,1);
    listen(17258845,376,5,1);
    // ClickInput.Update and ClickBurstInput.Update
    listen(17259424,370,5,2);
    listen(17260121,371,7,2);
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
