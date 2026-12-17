(() => {
  'use strict';
  const canvas = document.getElementById('game');
  const keys = [
    {pull:['KeyA','a',65],up:['KeyW','w',87],down:['KeyS','s',83],jump:['ShiftLeft','Shift',16,1]},
    {pull:['ArrowRight','ArrowRight',39],up:['ArrowUp','ArrowUp',38],down:['ArrowDown','ArrowDown',40],jump:['ShiftRight','Shift',16,2]}
  ];
  const fingers = new Map();
  let layout = 'single', soloPointer;
  window.archersHold=seat=>layout==='single' ? seat===0 && soloPointer!==undefined :
    Array.from(fingers.values()).some(f=>f.player===seat && f.action==='pull');
  function key(player, action, pressed) {
    const [code, value, keyCode, location=0] = keys[player][action];
    canvas.dispatchEvent(new KeyboardEvent(pressed ? 'keydown' : 'keyup',{
      code,key:value,keyCode,which:keyCode,location,bubbles:true,cancelable:true
    }));
  }
  function release(id) {
    const finger = fingers.get(id);
    if (!finger) return;
    fingers.delete(id);
    if (finger.aim) key(finger.player,finger.aim,false);
    key(finger.player,finger.action,false);
  }
  function reset() {
    soloPointer=undefined;
    for (const id of fingers.keys()) release(id);
  }
  function select(next) {
    if (layout !== next) {reset(); layout = next;}
  }
  // Read the actual active input scheme, including mode switches and rematches.
  // Player two uses arrow keys. Their side distinguishes co-op from PvP.
  ArchersBridge.on(1, (m,input) => {
    if (m.HEAPU32[(input+32)/4] !== 273) return;
    const player = m.HEAPU32[(input+24)/4];
    if (player) select(m.HEAPU8[player+176] ? 'coop' : 'pvp');
  });
  ArchersBridge.on(2, () => select('single'));

  canvas.addEventListener('pointerdown', event => {
    const x = event.clientX / canvas.clientWidth, y = event.clientY / canvas.clientHeight;
    if(layout==='single'){
      if (event.button===0 && x<.34 && y>.085 && y<.67) soloPointer=event.pointerId;
      return;
    }
    if (event.pointerType !== 'touch') return;
    // Leave the native menu, inventory, pause and dialog hit areas alone.
    const coop = layout === 'coop';
    if (y < .13 || y > .89 || (coop ? x > .29 : x > .222 && x < .778)) return;
    const player = Number(coop ? y >= .503 : x >= .5);
    const jump = coop ? Math.abs(x-.08)<.065 && Math.abs(y-(player ? .674 : .393))<.03 :
      Math.abs(x-(player ? .889 : .111))<.074 && Math.abs(y-.725)<.04;
    const action = jump ? 'jump' : 'pull';
    if ([...fingers.values()].some(f => f.player === player && f.action === action)) return;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, {player,action,y:event.clientY,aim:null});
    key(player,action,true);
  });
  canvas.addEventListener('pointermove', event => {
    const f = fingers.get(event.pointerId);
    if (!f || f.action !== 'pull') return;
    const dy = event.clientY-f.y;
    const aim = Math.abs(dy)<10 ? null : dy<0 ? 'up' : 'down';
    if (aim === f.aim) return;
    if (f.aim) key(f.player,f.aim,false);
    if (aim) key(f.player,aim,true);
    f.aim = aim;
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    addEventListener(type,event=>{
      if (event.pointerId===soloPointer) soloPointer=undefined;
      release(event.pointerId);
    },true);
  }
  addEventListener('blur',reset);
  document.addEventListener('visibilitychange',reset);
})();
