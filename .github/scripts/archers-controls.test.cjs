const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const dir=path.resolve(__dirname,'../../games/archers');
function read(file){return fs.readFileSync(path.join(dir,file),'utf8');}

test('the native mode selector is available on iPad and desktop',()=>{
  const source=read('Build/crazygames-42.framework.js');
  const get=source.match(/function _GetDeviceType\(\)\{[^}]+\}/)[0];
  for(const userAgent of ['iPad','Macintosh','Android','Windows']){
    let device;
    vm.runInNewContext(get+';_GetDeviceType()',{
      navigator:{userAgent,maxTouchPoints:5},lengthBytesUTF8:s=>s.length,_malloc:()=>1,stringToUTF8:s=>{device=s;}
    });
    assert.equal(device,'desktop');
  }
});
test('the verified build accepts the input adapter and rejects unknown binaries',async()=>{
  const context={window:{},crypto,Blob,WebAssembly,TextEncoder};
  vm.runInNewContext(read('build42.js'),context);
  const bridge=context.window.ArchersBridge;
  const bytes=require('node:zlib').gunzipSync(fs.readFileSync(path.join(dir,'Build/crazygames-42.wasm.gz')));
  const code=Buffer.from(await (await bridge.prepare(bytes)).arrayBuffer());
  assert.ok(WebAssembly.validate(code));
  // The first native spawn instruction must follow the patched guard.
  // A stray zero byte here validates but traps on the first rain arrow.
  const rainSpawn=code.indexOf(Buffer.from('20022a0230210620022a02342107','hex'));
  assert.ok(rainSpawn>=2);
  assert.deepEqual(code.subarray(rainSpawn-2,rainSpawn),Buffer.from([0x0f,0x0b]));
  bytes[100]^=1;
  await assert.rejects(bridge.prepare(bytes),/Unknown Archers build/);
});
test('two simultaneous touches stay independent and cancel releases held input',()=>{
  const events={},listeners={},sent=[];
  const canvas={clientWidth:1000,clientHeight:750,focus(){},setPointerCapture(){},
    addEventListener:(type,fn)=>listeners[type]=fn,dispatchEvent:e=>sent.push([e.type,e.code])};
  vm.runInNewContext(read('touch.js'),{
    window:{},
    document:{getElementById:()=>canvas,addEventListener(){}},addEventListener:(type,fn)=>listeners[type]=fn,
    KeyboardEvent:class{constructor(type,{code}){this.type=type;this.code=code;}},
    ArchersBridge:{on:(id,fn)=>events[id]=fn}
  });
  const memory={HEAPU32:{6:100,8:273},HEAPU8:{276:0}};
  const touch=(type,id,x,y)=>listeners[type]({pointerType:'touch',pointerId:id,clientX:x,clientY:y});
  touch('pointerdown',1,105,450);
  events[1](memory,0);
  touch('pointerdown',1,105,450);
  touch('pointerdown',2,900,440);
  touch('pointermove',2,890,405);
  touch('pointerup',1);
  touch('pointercancel',2);
  assert.deepEqual(sent,[['keydown','KeyA'],['keydown','ArrowRight'],['keydown','ArrowUp'],
    ['keyup','KeyA'],['keyup','ArrowUp'],['keyup','ArrowRight']]);
  memory.HEAPU8[276]=1;
  events[1](memory,0);
  touch('pointerdown',3,135,480);
  events[2]();
  assert.deepEqual(sent.slice(-2),[['keydown','ArrowRight'],['keyup','ArrowRight']]);
});

function gameFixture(mode) {
  const callbacks={}, hits=[], positions=[], world=new Map(), velocity=new Map(), rows=[], charged=[], fired=[], held=new Set(), port1={postMessage(){}};
  let now=0;
  const context={URL,performance:{now:()=>now},document:{baseURI:'https://trbos.github.io/games/archers/',getElementById:()=>({width:100,height:100})},parent:{postMessage(){}},
    MessageChannel:class{constructor(){this.port1=port1;this.port2={};}},
    ArchersBridge:{on:(n,fn)=>callbacks[n]=fn},
    clearGoldMelts(){},archersHold:seat=>held.has(seat)};
  context.window=context;
  vm.runInNewContext(read('powers.js'),context);
  const buffer=new ArrayBuffer(16384),u=new Uint32Array(buffer),f=new Float32Array(buffer),b=new Uint8Array(buffer);
  const put=(ptr,offset,value)=>{u[(ptr+offset)/4]=value;};
  const m={HEAPU32:u,HEAPF32:f,HEAPU8:b,HEAP32:new Int32Array(buffer),HEAPU16:new Uint16Array(buffer),
    stackSave:()=>0,stackRestore(){},stackAlloc:()=>12000,asm:{
      transform:ptr=>ptr,camera:()=>1,
      velocity:(out,p)=>f.set(velocity.get(p) || [0,0],out/4),
      partCollider:ptr=>ptr,
      colliderBounds:(out,p)=>f.set([...world.get(p),.25,.3,0],out/4),
      cast2D:out=>u.fill(0,out/4,out/4+9),
      position:(out,p)=>f.set(world.get(p) || [0,0,0],out/4),
      project:(out,c,p)=>{f[out/4]=f[p/4]+75;f[out/4+1]=f[p/4+1]+50;},
      defeat:target=>{hits.push(target);b[target+92]=1;},changeStamina:(p,d)=>{f[(p+140)/4]+=d;},
      delta:()=>.04,removeArrow(){},setPosition:(p,out)=>positions.push(Array.from(f.slice(out/4,out/4+2))),simulate(){},initBow(){},getAngles(){},setAngles(){},getScale(){},setScale(){},
      getParent:()=>716,setParent(){},persistObject(){},destroy(){},siblingIndex:()=>0,moveSibling(){},cloneString:()=>720,
      cloneInto:ptr=>ptr===256 ? 768 : 880,anchorsMin(){},setAnchorsMin(){},
      anchorsMax(){},setAnchorsMax(){},pivot(){},setPivot(){},anchored(){},
      setAnchored(){},sizeDelta(){},setSizeDelta(){},rect(){},fontSize(){},graphicColor(){},
      gameObject:p=>p,typeOf(){},components(){},setText(){},alignText(){},overflowText(){},
      raycastTarget(){},setActive:(ptr,state)=>{if(ptr===768)rows.push(state);},initButton(){},
      unselectArrowButton(){},selectArrowButton(){},layout(){},
      localPosition(){},setLocalPosition:(middle,out)=>{f[middle/4]=f[out/4];},
      pullString:(string)=>{b[string+52]=1;charged.push(string);},
      keyHeld:()=>0,uiBlocksInput:()=>0,tryNock:actor=>{b[actor+93]=1;},fire:actor=>{fired.push(actor);b[actor+93]=0;}
    }};
  // Native arrow menu with the default prefab as its first item.
  put(64,16,128);put(128,16,192);put(128,24,0);
  put(192,12,1);put(192,16,256);put(256,8,1);put(256,20,320);put(256,24,400);put(256,32,415);
  put(768,8,1);put(768,16,960);put(768,24,400);put(768,32,415);
  if(mode==='pvp'){callbacks[9](m,64);callbacks[7](m,64,0);}
  else {put(64,36,448);b[448+60]=1;callbacks[8](m,64,0);}
  const actors=[1024,2048,3072,5120];
  for(const [i,actor] of actors.entries()){
    put(actor,8,1);put(actor,16,actor+300);put(actor+300,12,2);put(actor+300,16,actor+500);put(actor+500,8,1);
    world.set(actor+500,[11-i*2,1,0]);
    put(actor+300,20,actor+520);put(actor+520,8,1);
    world.set(actor+520,[11-i*2,0,0]);
    put(actor,32,384);put(actor,28,actor+600);put(actor+600,40,actor+700);put(actor+700,8,1);
    put(actor+700,28,actor+740);
    put(actor+600,16,actor+200);
    put(actor+200,24,actor+96);
    f[(actor+200+32)/4]=-1.25;
    put(actor+800,24,actor);put(actor+800,32,i?273:119);
    f[(actor+136)/4]=100;f[(actor+140)/4]=50;
  }
  const tick=()=>{for(const actor of actors.slice(0,2)){callbacks[1](m,actor+800);callbacks[14](m);}};
  const shoot=actor=>{b[actor+93]=1;callbacks[4](m,actor);b[actor+93]=0;};
  const nock=actor=>{
    callbacks[1](m,actor+800);
    b[actor+93]=1;
    callbacks[14](m);
  };
  put(928,16,968);put(968,16,1000);put(1000,8,1);
  const fitGun=actor=>{
    const arrow=actor+700;
    put(arrow,16,21);put(arrow,0,4100);put(4100,248,7390);
    callbacks[3](m,actor+600,arrow);
  };
  const launch=(actor,position=[0,1.8,0],speed=[18,0],arrow=actor+700)=>{
    put(arrow,8,1);
    put(arrow,28,arrow+40);
    put(actor+600,40,arrow);
    world.set(arrow,position);
    velocity.set(arrow+40,speed);
    shoot(actor);
  };
  const moveActor=(actor,x,y)=>{
    world.set(actor+500,[x,y,0]);
    world.set(actor+520,[x,y-1,0]);
  };
  return {launch,moveActor,fitGun,startGun:actor=>callbacks[27](m,actor+700),grant:data=>port1.onmessage({data}),equip:()=>callbacks[13](m,960),tick,shoot,
    bot:(actor=actors[2])=>callbacks[10](m,actor),hold:(seat,on)=>on?held.add(seat):held.delete(seat),nock,draw:actor=>f[(actor+96)/4],
    frame:context.updateArchers,hits,rows,positions,fired,retains:context.retainGodArrow,rainAction:()=>context.rainAction(928),advance:ms=>{now+=ms;},endRain:()=>callbacks[25](m,1000),ammo:actor=>u[(actor+32)/4],
    stamina:actor=>f[(actor+140)/4],actors,engine:m,
    effectFrame(draw){
      context.goldEffectsActive=()=>true;
      context.updateGoldEffects=draw;
      context.updateArchers();
    }};

}
test('a grant exposes a separate God Arrow choice, and revoking restores the original ammo',()=>{
  const game=gameFixture('pvp'),[first,second]=game.actors;
  game.grant([{}, {god:true,stamina:true}]);game.tick();
  assert.deepEqual(game.rows,[1]);
  assert.equal(game.stamina(first),50);assert.equal(game.stamina(second),100);
  game.shoot(first);game.shoot(second);game.frame();game.frame();
  assert.deepEqual(game.hits,[]);
  game.equip();game.tick();
  assert.equal(game.ammo(first),384);assert.equal(game.ammo(second),320);
  game.launch(second);
  game.frame();
  assert.deepEqual(game.hits,[]);
  assert.ok(game.positions[0][0]>0 && game.positions[0][0]<2);
  for(let i=0;i<35;i++)game.frame();
  assert.deepEqual(game.hits,[first]);
  const [tipX,tipY]=game.positions.at(-1);
  assert.ok(Math.abs(tipX-25.92)<.001 && Math.abs(tipY+3.384)<.001);
  assert.equal(game.retains(second+700),true);
  game.grant([]);game.tick();
  assert.deepEqual(game.rows,[1,0]);
  assert.equal(game.ammo(second),384);
  game.shoot(second);game.frame();game.frame();
  assert.deepEqual(game.hits,[first]);
});
test('a co-op shot ignores the other player and hits a bot along its launch path',()=>{
  const game=gameFixture('coop'),[first,second,bot]=game.actors;
  game.grant([{god:true},{}]);game.tick();game.equip();game.tick();
  game.moveActor(second,3,1.8);
  game.moveActor(bot,7,1.4);game.bot();
  game.launch(first);
  for(let i=0;i<20;i++)game.frame();
  assert.deepEqual(game.hits,[bot]);
  assert.equal(game.retains(first+700),true);
});

test('several God Arrows can stay in flight and pierce at full speed',()=>{
  const game=gameFixture('coop'),[first,,near,far]=game.actors;
  game.grant([{god:true},{}]);game.tick();game.equip();game.tick();
  game.moveActor(near,3,1.8);game.bot(near);
  game.moveActor(far,6,1.8);game.bot(far);
  const secondArrow=7680;
  game.launch(first,[0,1.8,0],[180,0]);
  game.launch(first,[0,5,0],[12,0],secondArrow);
  game.frame();
  assert.deepEqual(game.hits,[near,far]);
  assert.ok(Math.abs(game.positions[0][0]-7.2)<.001);
  assert.ok(Math.abs(game.positions[1][0]-.48)<.001);
  assert.equal(game.retains(first+700),true);
  assert.equal(game.retains(secondArrow),true);
});

test('God Arrow follows gravity without steering toward an off-path enemy',()=>{
  const game=gameFixture('coop'),[first,,bot]=game.actors;
  game.grant([{god:true},{}]);game.tick();game.equip();game.tick();
  game.moveActor(bot,7,5);game.bot();
  game.launch(first,[0,1.8,0],[18,0]);
  for(let i=0;i<20;i++)game.frame();
  const [x,y]=game.positions.at(-1);
  assert.ok(Math.abs(x-14.4)<.001 && Math.abs(y-.2)<.001);
  for(let i=0;i<160;i++)game.frame();
  assert.equal(game.retains(first+700),false);
  assert.deepEqual(game.hits,[]);
});

test('God Arrow can collide while flying upward',()=>{
  const game=gameFixture('coop'),[first,,bot]=game.actors;
  game.grant([{god:true},{}]);game.tick();game.equip();game.tick();
  game.moveActor(bot,7,5);game.bot();
  game.launch(first,[7,0,0],[0,18]);
  for(let i=0;i<12;i++)game.frame();
  assert.deepEqual(game.hits,[bot]);
  assert.ok(game.positions.every(([x])=>x===7));
});

test('the chunk ray hits a raised tower border behind an archer',()=>{
  const game=gameFixture('pvp');
  const {asm,HEAPU32:u,HEAPU16:text,HEAPF32:f}=game.engine;
  const floor=8000,archer=8100,border=8200,tower=8300,hits=13000;
  for (const [object,name] of [[floor,'Ground'],[archer,'Foot'],[border,'Border'],[tower,'Tower.2']]) {
    const str=object+32;
    u[(object+8)/4]=1;
    u[(str+8)/4]=name.length;
    text.set(Array.from(name,c=>c.charCodeAt(0)),(str+12)/2);
  }
  Object.assign(asm,{
    loadMetadata(){},
    newArray:()=>hits,
    objectById:id=>id,
    objectName:object=>object+32,
    objectLayer:object=>object===floor ? 1 : 0,
    getParent:object=>object===border ? tower : 0,
    cast2DAll:(origin,direction,array,length,mask)=>{
      assert.equal(mask,3);
      assert.equal(array,hits);
      const surfaces=[[floor,0,.75],[archer,1.5,.375],[border,1,.5]];
      surfaces.forEach(([collider,y,fraction],n)=>{
        const i=(array+16+n*36)/4;
        f.set([0,y,0,1],i+2);
        f[i+7]=fraction;
        u[i+8]=collider;
      });
      return surfaces.length;
    }
  });
  game.effectFrame((view,cast,step,castChunks)=>{
    assert.equal(cast(0,3,0,-1),null);
    assert.equal(castChunks(0,3,0,-1).y,1);
  });
});

test('the target stays suspended during the cut, then both halves fall and collide before the burst',()=>{
  const game={width:100,height:100},clips=[],poses=[];
  const canvas=()=>{
    const canvas={remove(){},setAttribute(){}};
    const paint=new Proxy({
      canvas,
      rect:(...bounds)=>clips.push(bounds),
      transform:(...pose)=>poses.push(pose),
      createRadialGradient:()=>({addColorStop(){}}),
      getImageData:(_,__,width,height)=>({data:new Uint8ClampedArray(width*height*4).fill(255)}),
      createImageData:(width,height)=>({data:new Uint8ClampedArray(width*height*4)})
    },{get:(target,key)=>Reflect.has(target,key)?target[key]:()=>{}});
    canvas.getContext=()=>paint;
    return canvas;
  };
  const context={
    document:{getElementById:()=>game,createElement:canvas,body:{append(){}}},
    performance:{now:()=>0}
  };
  context.window=context;
  vm.runInNewContext(read('gold.js'),context);

  let bursts=0;
  const view={x:0,y:0,scaleX:10,scaleY:10};
  const hit=(speed,delay)=>context.meltArcher({
    impact:[50,25],direction:[0,speed],view,gravity:5,delay,onExplode:()=>bursts++,
    line:[],meshes:[{points:[[30,25],[70,25],[70,55],[30,55]],triangles:[0,1,2,0,2,3]}]
  });
  assert.equal(hit(160,.02),true);

  let casts=0;
  const contacts=new Set();
  let floor=4.16;
  const cast=(x,y,endX,endY)=>{
    casts++;
    if (y<=floor || endY>=floor) return null;
    const fraction=(y-floor)/(y-endY);
    const hitX=x+(endX-x)*fraction;
    contacts.add(hitX<5?'left':'right');
    return {fraction,x:hitX,y:floor,nx:0,ny:1};
  };
  context.updateGoldEffects(view,cast,.05);
  assert.equal(bursts,0);
  const [joined,,left,,right]=clips;
  const travel=.03*160+.5*50*.03**2;
  assert.ok(Math.abs(joined[1]-(2+travel))<.00001);
  assert(joined[3]>0,'the sprite ahead of the cut is still joined');
  assert.equal(left[1]+left[3],joined[1]);
  assert.equal(right[1]+right[3],joined[1]);

  const startY=poses[0][5];
  const frame=(step=.05)=>{
    clips.length=poses.length=0;
    context.updateGoldEffects(view,cast,step);
  };
  const assertAbovePlatform=()=>{
    assert.equal(clips.length,2);
    clips.forEach(([left,top,width,height],index)=>{
      const [,b,,d,,y]=poses[index];
      const lowest=y+b*left+d*top+Math.max(0,b*width)+Math.max(0,d*height);
      assert(lowest<=100-floor*view.scaleY+.01,'the solid half stays on the platform surface');
    });
  };

  for(let i=0;i<3;i++) context.updateGoldEffects(view,cast,.05);
  assert(poses.every(pose=>Math.abs(pose[5]-startY)<.00001));
  frame();
  assert.equal(clips.length,4,'the edges are still opening after the arrow clears');
  assert(poses.every(pose=>Math.abs(pose[5]-startY)<.00001),'the halves stay suspended while the seam opens');
  frame();
  assert.equal(clips.length,2,'both halves become fully separate before they start falling');
  assert(poses.every(pose=>Math.abs(pose[5]-startY)<.00001));
  assert.equal(casts,0,'physics starts only after a fully separated frame');
  frame();
  assert(poses.every(pose=>pose[5]>startY),'both halves fall after the cut is complete');
  for(let i=0;i<5;i++) {
    frame();
    assertAbovePlatform();
  }
  assert.deepEqual([...contacts].sort(),['left','right']);
  assert.equal(bursts,0);
  frame();
  assert.equal(bursts,1);

  context.clearGoldMelts();
  assert.equal(hit(3200,0),true);
  function exitEdge() {
    clips.length=poses.length=0;
    context.updateGoldEffects(view,cast,1/60);
    assert.equal(clips.length,4,'a one-frame pass still leaves an opening sweep');
    const [,y,,height]=clips[1];
    const [, , shear, , offset]=poses[1];
    return shear*(y+height)+offset;
  }
  const firstEdge=exitEdge();
  const secondEdge=exitEdge();
  assert(secondEdge<firstEdge,'the left edge opens farther on the next frame');
  assert.equal(bursts,1);

  context.clearGoldMelts();
  // A boot can overlap the floor at impact. The simulated platform ignores
  // outward casts that start inside it, matching the game's terrain raycast.
  floor=4.48;
  contacts.clear();
  assert.equal(hit(3200,0),true);
  frame(.06);
  frame(.06);
  for(let i=0;i<5;i++) {
    frame();
    assertAbovePlatform();
  }
  assert.deepEqual([...contacts].sort(),['left','right']);
});

test('No Reload fires at full draw on each press without waiting for release',()=>{
  const game=gameFixture('pvp'),[first,second]=game.actors;
  game.grant([{}, {reload:true}]);
  game.nock(first);game.nock(second);
  assert.equal(game.draw(first),0);
  assert.equal(game.draw(second),-1.25);
  game.nock(second);assert.deepEqual(game.fired,[second,second]);
  game.hold(1,true);game.tick();game.tick();
  game.hold(1,false);game.tick();
  assert.deepEqual(game.fired,[second,second,second,second]);
});

test('No Reload lets a newly nocked gun initialize before releasing it',()=>{
  const game=gameFixture('pvp'),[first]=game.actors;
  game.grant([{reload:true},{}]);game.tick();
  game.fitGun(first);game.nock(first);
  assert.deepEqual(game.fired,[]);
  game.frame();game.tick();
  assert.deepEqual(game.fired,[]);
  game.startGun(first);game.tick();
  assert.deepEqual(game.fired,[first]);
});

test('Arrow Rain continues beyond its fixed count and ends with the source projectile',()=>{
  const game=gameFixture('pvp');
  for (let i=0;i<100;i++) {
    assert.equal(game.rainAction(),0);
    game.advance(150);
  }
  game.endRain();
  assert.equal(game.rainAction(),1);
});

test('overlapping Arrow Rain emissions wait for the next spawn opportunity',()=>{
  const game=gameFixture('pvp');
  for (let i=0;i<3;i++) assert.equal(game.rainAction(),0);
  assert.equal(game.rainAction(),2);
  game.advance(34);
  assert.equal(game.rainAction(),0);
  assert.equal(game.rainAction(),2);
});
