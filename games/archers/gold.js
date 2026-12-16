// Unity supplies the hit pose in drawing-buffer pixels, with Y pointing up.
// Keep only coordinates for the animation. No scene references survive a hit.
(() => {
  'use strict';
  const game = document.getElementById('game');
  const clamp = n => Math.max(0,Math.min(1,n));
  const parts = [[4,5,6],[4,7,8],[1,9,10],[1,11,12],[0,1,2,3,4]];
  const melts = [];
  let layer, ctx;
  let arrows = [];
  // The two supplied sprites face different directions. Rotate around the
  // centre of their visible pixels and scale to the native arrow length.
  const held = new Image(), airborne = new Image();
  held.src='god-arrow.png?v=1';
  airborne.src='god-air.png?v=1';
  function drawArrow({x,y,length,angle,drawn}) {
    const sprite = drawn ? held : airborne;
    if (!sprite.naturalWidth) return;
    ctx.save();
    ctx.translate(x,layer.height-y);
    ctx.rotate(angle-(drawn ? -Math.PI/4 : .73));
    const scale=length/(drawn ? 260 : 515);
    ctx.scale(scale,scale);
    ctx.imageSmoothingQuality='high';
    if (drawn) ctx.drawImage(held,-126,-126);
    else ctx.drawImage(airborne,-291,-286);
    ctx.restore();
  }

  function ellipse(x,y,w,h,fill) {
    ctx.beginPath();
    ctx.ellipse(x,y,w,h,0,0,Math.PI*2);
    ctx.fillStyle=fill;
    ctx.fill();
  }
  function gold(y,height) {
    const g = ctx.createLinearGradient(0,y,0,y+height);
    for (const [stop,color] of [[0,'#fffacf'],[.19,'#ffe67b'],[.46,'#ffba05'],[.8,'#d27a00'],[1,'#ffe555']]) {
      g.addColorStop(stop,color);
    }
    return g;
  }
  function draw({pose,x,y,size,start,drops},now) {
    const time = Math.max(0,(now-start)/1000);
    const melt = clamp((time-.26)/1.12);
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(size,size);
    ctx.globalAlpha=clamp((2.25-time)/.55);
    const spread = Math.sqrt(melt);
    if (spread>0) {
      ellipse(0,.015,.55*spread,.082*spread,'#a05d00');
      ellipse(0,0,.54*spread,.066*spread,gold(-.066,.132));
      ellipse(-.18*spread,-.025,.15*spread,.012,'#fff8ac');
    }
    if (melt<1) {
      const points=pose.map((p,i)=>{
        if (!p) return null;
        const fall = clamp((melt-(i===0?.12:0))*1.14);
        return [p[0]*(1+fall*.45),Math.min(0,p[1]+1.17*fall*fall)];
      });
      ctx.lineCap=ctx.lineJoin='round';
      ctx.shadowColor='#ffbb00';
      ctx.shadowBlur=9;
      for (const [k,chain] of parts.entries()) {
        ctx.beginPath();
        for (const index of chain) if (points[index]) ctx.lineTo(...points[index]);
        const width=k===4?.19:.13;
        ctx.lineWidth=width; ctx.strokeStyle=gold(-1,.99); ctx.stroke();
        ctx.lineWidth=width*.32; ctx.strokeStyle='#ffec87'; ctx.stroke();
      }
      const [hx,hy]=points[0];
      const r=.15*(1-melt**5);
      ellipse(hx,hy,r,r,gold(hy-r,2*r));
      ellipse(hx-r*.29,hy-r*.44,r*.37,r*.19,'#fffce1');
      ctx.shadowBlur=0;
    }
    for (const d of drops) {
      const t=time-d.start;
      if (t<0) continue;
      const dy=d.y+d.vy*t+2.45*t*t;
      if (dy>0) continue;
      const dx=d.x+d.vx*t;
      ellipse(dx,dy,d.r,d.r*(1+2*t),'#ffc82d');
      ellipse(dx,dy-d.r*.55,d.r*.5,d.r*.6,'#fff7b2');
    }
    ctx.restore();
  }
  function frame(now) {
    ctx.clearRect(0,0,layer.width,layer.height);
    for (let i=melts.length-1;i>=0;i--) {
      if (now-melts[i].start>=2250) melts.splice(i,1);
      else draw(melts[i],now);
    }
    for (const arrow of arrows) drawArrow(arrow);
    if (melts.length || arrows.length) requestAnimationFrame(frame);
    else {layer.remove();layer=ctx=null;}
  }
  function ensureLayer() {
    if (!layer) {
      layer=document.createElement('canvas');
      layer.width=game.width;layer.height=game.height;
      layer.style.cssText='position:absolute;inset:0;pointer-events:none';
      layer.setAttribute('aria-hidden','true');
      document.body.append(layer);
      ctx=layer.getContext('2d');
      requestAnimationFrame(frame);
    }
  }
  window.drawGodArrows = items => {
    arrows=items;
    if (items.length) ensureLayer();
  };
  window.meltArcher = points => {
    if (!points[0] || !points[4]) return;
    ensureLayer();
    const x=points[4][0], foot=Math.min(...points.filter(Boolean).map(p=>p[1]));
    const size=Math.max(10,Math.hypot(points[0][0]-x,points[0][1]-points[4][1])*2.35);
    const y=layer.height-foot+size*.10;
    const pose=points.map(p=>p && [(p[0]-x)/size,(foot-p[1])/size-.10]);
    const drops=[];
    for (const p of pose) if (p) for (let i=0;i<4;i++) {
      drops.push({x:p[0],y:p[1],start:.08+Math.random()*.8,vx:(Math.random()-.5)*1.25,
        vy:-Math.random()*.81,r:.013+Math.random()*.026});
    }
    melts.push({pose,x,y,size,drops,start:performance.now()});
  };
})();
