(() => {
  'use strict';
  const canvas=document.getElementById('game');
  const labels={reload:'No Reload',stamina:'Infinite Stamina',arrows:'All Weapons',god:'God Arrow'};
  const controls=document.createElement('div');
  controls.className='archers-settings-controls';
  controls.hidden=true;
  const status=document.createElement('p');
  status.className='archers-settings-status';
  status.setAttribute('role','status');
  document.body.append(controls,status);
  controls.addEventListener('keydown',event=>event.stopPropagation());
  controls.addEventListener('keyup',event=>event.stopPropagation());

  let native, showed=false, mode, seats=[], change, refresh, shape, dirty=true, geometry='';
  let rows=[];
  const word=(p,offset=0)=>native.m.HEAPU32[(p+offset)/4];
  const vector=(fn)=>{
    const stack=native.m.stackSave();
    try {return fn(native.m.stackAlloc(32),native.m.HEAPF32);}
    finally {native.m.stackRestore(stack);}
  };
  const read=(fn,object,count=2)=>vector((out,f)=>{
    fn(out,object,0);
    return Array.from(f.subarray(out/4,out/4+count));
  });
  const write=(fn,object,values)=>vector((out,f)=>{
    f.set(values,out/4);
    fn(object,out,0);
  });

  function clearRows() {
    rows=[];
    controls.replaceChildren();
    controls.hidden=true;
    geometry='';
  }
  ArchersBridge.on(33,(m,component)=>{
    clearRows();
    native={m,asm:m.asm,component,object:m.asm.gameObject(component,0)};
    showed=false;
    dirty=true;
  });
  ArchersBridge.on(34,(m,component)=>{
    if (native?.component!==component) return;
    native=undefined;
    showed=false;
    clearRows();
  });

  function nativeText(transform) {
    const {asm,m}=native;
    const transformClass=word(transform);
    const componentClass=word(word(transformClass,44),44);
    const found=asm.components(asm.gameObject(transform,0),asm.classType(componentClass+16),1,0,1,0,0,0);
    const decoder=new TextDecoder();
    for (let index=0;index<word(found,12);index++) {
      const component=word(found,16+index*4);
      let klass=word(component);
      for (;klass;klass=word(klass,44)) {
        const start=word(klass,8);
        const type=decoder.decode(m.HEAPU8.subarray(start,m.HEAPU8.indexOf(0,start)));
        if (type==='Text') return component;
      }
    }
    return 0;
  }

  function text(component,value) {
    const {asm,m}=native;
    const upper=value.toUpperCase();
    const string=asm.cloneString(upper.length,0);
    for (let i=0;i<upper.length;i++) m.HEAPU16[(string+12)/2+i]=upper.charCodeAt(i);
    asm.setText(component,string,0);
  }

  function place(element,x,y,width,height) {
    Object.assign(element.style,{
      left:x+'px',top:y+'px',width:width+'px',height:height+'px'
    });
  }

  function switchRow(seat,option,source,parent,x,y) {
    const {asm,m}=native;
    const clone=asm.cloneInto(source,parent,0,0);
    const transform=asm.transform(clone,0);
    write(asm.setAnchored,transform,[x,y]);
    m.HEAPF32[(clone+56)/4]=m.HEAPF32[(source+56)/4];

    const label=asm.child(transform,1,0);
    const component=nativeText(label);
    const button=document.createElement('button');
    button.type='button';
    button.className='archers-settings-hitbox';
    button.setAttribute('role','switch');
    button.setAttribute('aria-label',mode==='single' ? labels[option] : 'Player '+(seat+1)+' '+labels[option]);
    if (component) {
      const labelSize=read(asm.sizeDelta,label);
      const width=222;
      write(asm.setSizeDelta,label,[width,labelSize[1]]);
      asm.overflowText(component,1,0);
      text(component,labels[option]);
      const naturalWidth=asm.textWidth(component,0);
      if (naturalWidth>width) asm.fontSize(component,Math.floor(asm.getFontSize(component,0)*width/naturalWidth),0);
    } else {
      button.classList.add('archers-settings-label-fallback');
      button.textContent=labels[option];
      asm.setActive(asm.gameObject(label,0),0,0);
    }

    const row={seat,option,clone,transform,element:button};
    setValue(row,seats[seat][option]);
    button.addEventListener('click',()=>{
      const value=!row.value;
      asm.transitionSwitch(clone,0);
      row.value=value;
      button.setAttribute('aria-checked',String(value));
      change(seat,option,value);
    });
    controls.append(button);
    return row;
  }

  function setValue(row,value) {
    if (!row.clone || row.value===value) return;
    row.value=value;
    native.asm.initSwitch(row.clone,Number(value),0);
    row.element.setAttribute('aria-checked',String(value));
  }

  function numberRow(seat,option,x,y) {
    const score=option==='score';
    const labelText=score ? mode==='pvp'?'PvP Score':'Run Score' : 'Next Wave';
    const field=document.createElement('div');
    field.className='archers-settings-number';
    const caption=document.createElement('label');
    caption.textContent=labelText;
    const input=document.createElement('input');
    input.type='number';input.inputMode='numeric';
    input.setAttribute('aria-label',mode==='single' ? labelText : 'Player '+(seat+1)+' '+labelText);
    input.min=score?'0':'1';input.max=score ? mode==='pvp'?'99':'1000000' : '100';
    input.required=true;
    caption.append(input);
    const button=document.createElement('button');
    button.type='button';button.textContent='Set';
    button.setAttribute('aria-label','Set '+input.getAttribute('aria-label'));
    field.append(caption,button);
    const apply=()=>{
      if (!input.reportValidity()) return;
      change(seat,option,input.valueAsNumber);
      status.textContent=score ? 'Score queued.' : 'Wave queued for the next spawn.';
    };
    button.addEventListener('click',apply);
    input.addEventListener('keydown',event=>{if (event.key==='Enter') apply();});
    controls.append(field);
    return {x,y,element:field};
  }

  function layout() {
    const {asm,component}=native;
    const root=asm.transform(component,0);
    const first=word(component,16);
    const firstTransform=asm.transform(first,0);
    const parent=asm.getParent(firstTransform,0);
    native.root=root;
    native.template=firstTransform;
    native.layout ||= {
      size:read(asm.sizeDelta,root),
      center:read(asm.anchored,parent),
      bars:[2,3].map(index=>{
        const bar=asm.child(root,index,0);
        return [bar,read(asm.sizeDelta,bar)];
      }),
      scale:read(asm.getScale,root,3)
    };
    for (const row of rows) {
      if (!row.clone) continue;
      const object=asm.gameObject(row.clone,0);
      asm.setActive(object,0,0);
      asm.destroy(object,0);
    }
    clearRows();
    const twoPlayers=mode==='coop' || mode==='pvp';
    const choices=Array.from({length:twoPlayers?2:1},(_,seat)=>
      [...Object.keys(labels),'score','wave'].filter(option=>Object.hasOwn(seats[seat] || {},option)));
    const count=twoPlayers ? Math.max(0,...choices.map(group=>group.length)) : Math.ceil((choices[0]?.length||0)/2);
    const header=twoPlayers && count>0 ? 42 : 0;
    const extra=count*76+header;
    const {size,center,bars,scale}=native.layout;
    write(asm.setSizeDelta,root,[size[0],size[1]+extra]);
    write(asm.setAnchored,parent,[center[0],center[1]+extra/2]);
    for (const [bar,original] of bars) write(asm.setSizeDelta,bar,[original[0],original[1]+extra]);
    native.extra=extra;
    const x=[-85,215];
    choices.forEach((group,seat)=>{
      if (header) {
        const title=document.createElement('span');
        title.className='archers-settings-seat';
        title.textContent='Player '+(seat+1);
        controls.append(title);
        rows.push({x:x[seat],y:-143,element:title});
        if (!group.length) {
          const empty=document.createElement('span');
          empty.className='archers-settings-empty';
          empty.textContent='No player switches';
          controls.append(empty);
          rows.push({x:x[seat],y:-156-header,element:empty});
        }
      }
      group.forEach((option,index)=>{
        const column=twoPlayers ? seat : index%2;
        const line=twoPlayers ? index : Math.floor(index/2);
        const y=-156-header-line*76;
        rows.push(option==='score'||option==='wave'
          ? numberRow(seat,option,x[column],y)
          : switchRow(seat,option,first,parent,x[column],y));
      });
    });
    controls.hidden=!rows.length;
    if (!extra) write(asm.setScale,root,scale);
    dirty=false;
  }

  function align() {
    const next=[canvas.width,canvas.height,canvas.clientWidth,canvas.clientHeight].join('/');
    if (geometry===next) return;
    geometry=next;
    const {asm,root,template,extra,layout:{size,scale}}=native;
    const [, , parentWidth,parentHeight]=read(asm.rect,asm.getParent(root,0),4);
    const fit=Math.min(1,(parentWidth-16)/size[0],(parentHeight-16)/(size[1]+extra+235));
    write(asm.setScale,root,scale.map(value=>value*fit));
    const fx=canvas.clientWidth/canvas.width;
    const fy=canvas.clientHeight/canvas.height;
    const [sx,sy]=read(asm.lossyScale,template,3);
    const [tx,ty]=read(asm.position,template,3);
    for (const {transform,element,x,y} of rows) {
      const [cx,cy]=transform ? read(asm.position,transform,3) : [tx+(x+85)*sx,ty+(y-80)*sy];
      const width=transform?293:278;
      place(element,(cx-223*sx)*fx,(canvas.height-cy-30*sy)*fy,width*sx*fx,60*sy*fy);
    }
  }

  window.archersSettings={update(){
    const open=Boolean(native?.asm.activeInHierarchy(native.object,0));
    if (open!==showed) {
      showed=open;
      if (open) refresh?.();
      else {
        controls.hidden=true;
        status.textContent='';
      }
    }
    if (!open) return;
    if (dirty) layout();
    controls.hidden=!rows.length;
    if (rows.length) align();
  },sync(nextMode,nextSeats,onChange,onRefresh){
    mode=nextMode;
    seats=Array.isArray(nextSeats)?nextSeats:[];
    change=onChange;
    refresh=onRefresh;
    const next=JSON.stringify([mode,seats.map(controls=>Object.keys(controls))]);
    if (next!==shape) {
      shape=next;
      dirty=true;
    } else {
      for (const row of rows) if (row.clone) setValue(row,seats[row.seat][row.option]);
    }
  }};
})();
