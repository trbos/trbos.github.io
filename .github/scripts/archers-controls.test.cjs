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
  const context={window:{},crypto,Blob,WebAssembly};
  vm.runInNewContext(read('build42.js'),context);
  const bridge=context.window.ArchersBridge;
  const bytes=require('node:zlib').gunzipSync(fs.readFileSync(path.join(dir,'Build/crazygames-42.wasm.gz')));
  const code=await bridge.prepare(bytes);
  assert.ok(WebAssembly.validate(await code.arrayBuffer()));
  bytes[100]^=1;
  await assert.rejects(bridge.prepare(bytes),/Unknown Archers build/);
});
test('two simultaneous touches stay independent and cancel releases held input',()=>{
  const events={},listeners={},sent=[];
  const canvas={clientWidth:1000,clientHeight:750,focus(){},setPointerCapture(){},
    addEventListener:(type,fn)=>listeners[type]=fn,dispatchEvent:e=>sent.push([e.type,e.code])};
  vm.runInNewContext(read('touch.js'),{
    document:{getElementById:()=>canvas,addEventListener(){}},addEventListener(){},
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
