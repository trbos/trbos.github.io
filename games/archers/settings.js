(() => {
  'use strict';
  const labels={god:'God Arrow',stamina:'Infinite Stamina',reload:'No Reload',arrows:'All Arrows'};
  const open=document.createElement('button');
  open.type='button';
  open.className='archers-settings-open';
  open.textContent='Granted Controls';
  open.hidden=true;

  const dialog=document.createElement('dialog');
  dialog.className='archers-settings-dialog';
  dialog.setAttribute('aria-labelledby','archers-settings-title');
  dialog.innerHTML='<h2 id="archers-settings-title">Granted Controls</h2><div class="archers-settings-rows"></div>' +
    '<p role="status"></p><button type="button">Back</button>';
  const rows=dialog.querySelector('.archers-settings-rows');
  const back=dialog.querySelector('button');
  const status=dialog.querySelector('[role="status"]');
  document.body.append(open,dialog);
  let shown=false, snapshot='', nativeSettings, refresh;

  open.addEventListener('click',()=>{status.textContent='';dialog.showModal();});
  back.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  dialog.addEventListener('keyup',event=>event.stopPropagation());

  function visibility() {
    open.hidden=!shown || rows.childElementCount===0;
    if (open.hidden && dialog.open) dialog.close();
  }
  ArchersBridge.on(33,({asm},component)=>{
    nativeSettings={asm,component,object:asm.gameObject(component,0)};
  });
  ArchersBridge.on(34,(m,component)=>{
    if (nativeSettings?.component===component) nativeSettings=undefined;
  });

  function update() {
    const openNow=Boolean(nativeSettings?.asm.activeInHierarchy(nativeSettings.object,0));
    if (openNow===shown) return;
    shown=openNow;
    if (shown) refresh?.();
    visibility();
  }

  function toggle(seat,option,label,value,change) {
    const row=document.createElement('button');
    row.type='button';
    row.className='archers-settings-switch';
    row.setAttribute('role','switch');
    row.setAttribute('aria-checked',String(value));
    row.append(label);
    row.addEventListener('click',()=>change(seat,option,row.getAttribute('aria-checked')!=='true'));
    return row;
  }

  function number(seat,option,label,max,change) {
    const field=document.createElement('div');
    field.className='archers-settings-number';
    const caption=document.createElement('label');
    caption.textContent=label;
    const input=document.createElement('input');
    input.type='number';input.inputMode='numeric';
    input.min=option==='wave'?'1':'0';input.max=String(max);input.required=true;
    caption.append(input);
    const button=document.createElement('button');
    button.type='button';button.textContent='Set';
    button.setAttribute('aria-label','Set '+label);
    field.append(caption,button);
    const apply=()=>{
      if (!input.reportValidity()) return;
      change(seat,option,input.valueAsNumber);
      status.textContent=option==='wave' ? 'Wave queued for the next spawn.' : 'Score queued.';
    };
    button.addEventListener('click',apply);
    input.addEventListener('keydown',event=>{if (event.key==='Enter') apply();});
    return field;
  }

  window.archersSettings={update,sync(mode,seats,change,requestRefresh){
    refresh=requestRefresh;
    seats=Array.isArray(seats)?seats:[];
    // Keep focus and typed numbers when a grant refresh updates a toggle.
    const next=JSON.stringify([mode,seats.map(controls=>Object.keys(controls))]);
    if (next!==snapshot) {
      snapshot=next;
      rows.replaceChildren();
      seats.forEach((controls,seat)=>{
        if (!Object.keys(controls).length) return;
        const group=document.createElement('div');
        if (mode!=='single') {
          const title=document.createElement('h3');
          title.textContent='Player '+(seat+1);
          group.append(title);
        }
        for (const [option,label] of Object.entries(labels)) {
          if (!Object.hasOwn(controls,option)) continue;
          const row=toggle(seat,option,label,controls[option],change);
          row.dataset.control=seat+'-'+option;
          group.append(row);
        }
        if (controls.score) group.append(number(seat,'score',mode==='pvp'?'PvP Score':'Run Score',mode==='pvp'?99:1000000,change));
        if (controls.wave) group.append(number(seat,'wave','Next Wave',100,change));
        rows.append(group);
      });
    }
    for (const row of rows.querySelectorAll('[data-control]')) {
      const [seat,option]=row.dataset.control.split('-');
      row.setAttribute('aria-checked',String(seats[seat][option]));
    }
    visibility();
  }};
})();
