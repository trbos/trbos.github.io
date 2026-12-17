(() => {
  'use strict';
  const game=document.getElementById('game');
  const molten=['#ffc744','#ffdf79','#ffed9c','#e79a26','#ffb838'];
  const gravity=20;
  const blood=['#80221d','#a82a23','#ca3b2d'];
  const bloodCount=320;
  const cuts=new Set();
  const blasts=[];
  let particles=[];
  let layer, context, lastFrame;

  function makeCanvas(width,height) {
    const canvas=document.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    return canvas;
  }

  function goldImprint({meshes,line,view}) {
    const points=meshes.flatMap(mesh=>mesh.points).concat(line);
    if (!points.length) return null;
    const left=Math.max(0,Math.floor(Math.min(...points.map(p=>p[0])))-2);
    const top=Math.max(0,Math.floor(Math.min(...points.map(p=>p[1])))-2);
    const right=Math.min(game.width,Math.ceil(Math.max(...points.map(p=>p[0])))+2);
    const bottom=Math.min(game.height,Math.ceil(Math.max(...points.map(p=>p[1])))+2);
    if (right<=left || bottom<=top) return null;
    const image=makeCanvas(right-left,bottom-top);
    const paint=image.getContext('2d',{willReadFrequently:true});
    paint.drawImage(game,left,top,image.width,image.height,0,0,image.width,image.height);
    const frame=paint.getImageData(0,0,image.width,image.height).data;
    paint.clearRect(0,0,image.width,image.height);
    paint.translate(-left,-top);
    paint.fillStyle=molten[0];
    for (const {points,triangles} of meshes) {
      paint.beginPath();
      for (let i=0;i<triangles.length;i+=3) {
        paint.moveTo(...points[triangles[i]]);
        paint.lineTo(...points[triangles[i+1]]);
        paint.lineTo(...points[triangles[i+2]]);
        paint.closePath();
      }
      paint.fill();
    }
    if (line.length>1) {
      paint.strokeStyle=molten[0];
      paint.lineWidth=Math.max(1,view.scaleX*.028);
      paint.beginPath();
      paint.moveTo(...line[0]);
      for (const point of line.slice(1)) paint.lineTo(...point);
      paint.stroke();
    }

    const mask=paint.getImageData(0,0,image.width,image.height);
    const pixels=mask.data;
    const original=makeCanvas(image.width,image.height);
    const originalPaint=original.getContext('2d');
    const originalMask=originalPaint.createImageData(image.width,image.height);
    const uncut=originalMask.data;
    let colored=0;
    for (let i=0;i<pixels.length;i+=4) {
      if (pixels[i+3] && frame[i+3] && Math.max(frame[i],frame[i+1],frame[i+2])>72) colored++;
    }
    // The native meshes give the silhouette. The framebuffer preserves
    // details in equipped gear and trims empty mesh pixels.
    const captured=colored>10;
    for (let i=0;i<pixels.length;i+=4) {
      if (!pixels[i+3]) continue;
      const r=frame[i],g=frame[i+1],b=frame[i+2];
      if (captured && Math.max(r,g,b)-Math.min(r,g,b)<5 && Math.abs(r-61)<=3) {
        pixels[i+3]=0;
        continue;
      }
      uncut[i]=captured ? r : 224;
      uncut[i+1]=captured ? g : 224;
      uncut[i+2]=captured ? b : 224;
      uncut[i+3]=pixels[i+3];
      if (captured) {
        const light=.54+(r*.3+g*.6+b*.1)/470;
        pixels[i]=Math.min(255,254*light);
        pixels[i+1]=196*light;
        pixels[i+2]=62*light;
      }
    }
    originalPaint.putImageData(originalMask,0,0);
    paint.putImageData(mask,0,0);
    return {image,original,left,top,pixels};
  }

  function sampleHalves(cut,pixels) {
    const {width,height}=cut.image;
    const left=[],right=[];
    for (let y=0;y<height;y++) {
      const seam=cut.cutTop+(cut.cutBottom-cut.cutTop)*y/height;
      for (let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        if (pixels[i+3]<100) continue;
        const half=x<seam ? left : right;
        half.push({x,y,color:`rgb(${pixels[i]},${pixels[i+1]},${pixels[i+2]})`});
      }
    }
    return [-1,1].map((side,index)=>{
      const points=index===0 ? left : right;
      const samples=points.length ? Array.from({length:248},()=>points[Math.floor(Math.random()*points.length)]) : [];
      return {side,samples};
    });
  }

  function emit(x,y,vx,vy,radius,color) {
    particles.push({
      x,y,vx,vy,radius,color,drift:Math.sign(vx || 1)*(1.2+Math.random()*1.6)
    });
  }

  function cutPoint(cut,progress) {
    return [
      cut.x+(cut.cutTop+(cut.cutBottom-cut.cutTop)*progress)/cut.view.scaleX,
      cut.y-cut.image.height*progress/cut.view.scaleY
    ];
  }

  function splitGap(cut) {
    return .18*cut.view.scaleX*cut.progress**1.7;
  }

  function splatterHalves(cut) {
    const gap=splitGap(cut);
    const {height}=cut.image;
    for (const {side,samples} of cut.halves) {
      for (const point of samples) {
        const offset=side*gap*(1-point.y/height);
        const x=cut.x+(point.x+offset)/cut.view.scaleX;
        const y=cut.y-point.y/cut.view.scaleY;
        const vx=side*(2+Math.random()*9);
        const vy=(Math.random()-.25)*7;
        emit(x,y,vx,vy,.014+Math.random()*.025,point.color);
      }
    }
  }

  function advanceCut(cut,progress) {
    const remaining=Math.floor(progress*bloodCount);
    for (;cut.emitted<remaining;cut.emitted++) {
      const [x,y]=cutPoint(cut,cut.emitted/bloodCount);
      const side=cut.emitted%2===0 ? -1 : 1;
      emit(x+(Math.random()-.5)*.08,y+(Math.random()-.5)*.05,
        side*(.8+Math.random()*6.8),.3-Math.random()*3.2,
        .010+Math.random()*.015,blood[cut.emitted%blood.length]);
    }
    cut.progress=progress;
    return cutPoint(cut,progress);
  }

  function explodeCut(cut) {
    cuts.delete(cut);
    const [x,y]=cutPoint(cut,1);
    const burstY=y+.12;
    blasts.push({x,y:burstY,age:0});
    for (let i=0;i<168;i++) {
      const angle=Math.PI*(Math.random()*1.45-.22);
      const speed=4+Math.random()*15;
      const radius=.017+Math.random()*.042;
      emit(x,burstY,Math.cos(angle)*speed,Math.sin(angle)*speed,radius,molten[i%molten.length]);
    }
    splatterHalves(cut);
  }

  function fadeToGold(cut,depth) {
    const {width,height}=cut.image;
    const {tint,blend}=cut;
    // The gold trails the blade, with the last tint completing at the feet.
    const span=height*.28*Math.min(1,(1-cut.progress)/.18);
    tint.clearRect(0,0,width,height);
    tint.drawImage(cut.image,0,0);
    const fade=tint.createLinearGradient(0,depth-span,0,depth);
    fade.addColorStop(0,'#000');
    fade.addColorStop(.45,'#000a');
    fade.addColorStop(1,'#0000');
    tint.globalCompositeOperation='destination-in';
    tint.fillStyle=fade;
    tint.fillRect(0,0,width,height);
    tint.globalCompositeOperation='source-over';

    blend.clearRect(0,0,width,height);
    blend.drawImage(cut.original,0,0);
    blend.globalCompositeOperation='source-atop';
    blend.drawImage(tint.canvas,0,0);
    blend.globalCompositeOperation='source-over';
    return blend.canvas;
  }

  function drawCut(cut,view,screenX,screenY) {
    const {width,height}=cut.image;
    const depth=height*cut.progress;
    context.save();
    context.translate(screenX(cut.x),screenY(cut.y));
    context.scale(view.scaleX/cut.view.scaleX,view.scaleY/cut.view.scaleY);
    if (depth<height) context.drawImage(cut.original,0,depth,width,height-depth,0,depth,width,height-depth);
    if (depth>0) {
      const seam=cut.cutTop+(cut.cutBottom-cut.cutTop)*cut.progress;
      const gap=splitGap(cut);
      const splitImage=cut.progress<1 ? fadeToGold(cut,depth) : cut.image;
      for (const {side} of cut.halves) {
        const edge=side<0 ? 0 : width;
        const shift=side*gap;
        context.save();
        // A single subpixel clip keeps each edge straight. The shear opens
        // the gold above the cut while staying pinned to the blade.
        context.transform(1,0,-shift/depth,1,shift,0);
        context.beginPath();
        context.moveTo(edge,0);
        context.lineTo(cut.cutTop,0);
        context.lineTo(seam,depth);
        context.lineTo(edge,depth);
        context.closePath();
        context.clip();
        context.drawImage(splitImage,0,0);
        context.restore();
      }
    }
    context.restore();
  }

  function drawBlasts(dt,view,screenX,screenY) {
    for (let i=blasts.length-1;i>=0;i--) {
      const blast=blasts[i];
      blast.age+=dt;
      if (blast.age>.30) {
        blasts.splice(i,1);
        continue;
      }
      const progress=blast.age/.30;
      const x=screenX(blast.x), y=screenY(blast.y);
      const radius=view.scaleX*(.18+Math.sqrt(progress)*1.6);
      context.save();
      context.globalAlpha=(1-progress)**2;
      const flash=context.createRadialGradient(x,y,0,x,y,radius);
      flash.addColorStop(0,'#fff2ba');
      flash.addColorStop(.22,'#ffc453b0');
      flash.addColorStop(1,'#ff9e1300');
      context.fillStyle=flash;
      context.beginPath();
      context.arc(x,y,radius,0,2*Math.PI);
      context.fill();
      context.strokeStyle='#ffe49a';
      context.lineWidth=Math.max(1,view.scaleX*.052*(1-progress));
      context.beginPath();
      context.arc(x,y,radius*.83,0,2*Math.PI);
      context.stroke();
      context.restore();
    }
  }

  function moveParticle(particle,dt,cast) {
    let {x,y,vx,vy,radius,drift}=particle;
    vy-=gravity*dt;
    const endX=x+vx*dt,endY=y+vy*dt;
    const hit=cast(x,y,endX,endY);
    if (hit) {
      const {nx,ny}=hit;
      const normal=vx*nx+vy*ny;
      vx=(vx-1.4*normal*nx)*.79;
      vy=(vy-1.4*normal*ny)*.79;
      if (ny>.45 && Math.abs(vx)<Math.abs(drift)) vx=drift;
      x=hit.x+nx*(radius+.015);
      y=hit.y+ny*(radius+.015);
    } else {
      x=endX;
      y=endY;
    }
    Object.assign(particle,{x,y,vx,vy});
  }

  function removeLayer() {
    layer?.remove();
    layer=context=lastFrame=undefined;
  }

  window.clearGoldMelts=()=>{
    cuts.clear();
    blasts.length=particles.length=0;
    removeLayer();
  };
  window.goldEffectsActive=()=>Boolean(layer);
  window.updateGoldEffects=(view,cast,now=performance.now())=>{
    const dt=lastFrame===undefined ? 0 : Math.min(.055,Math.max(0,(now-lastFrame)/1000));
    lastFrame=now;
    if (layer.width!==game.width) layer.width=game.width;
    if (layer.height!==game.height) layer.height=game.height;
    const screenX=x=>view.x+x*view.scaleX;
    const screenY=y=>layer.height-view.y-y*view.scaleY;
    context.clearRect(0,0,layer.width,layer.height);
    for (const cut of cuts) drawCut(cut,view,screenX,screenY);
    particles=particles.filter(particle=>{
      if (dt>0) moveParticle(particle,dt,cast);
      const y=screenY(particle.y);
      const radius=particle.radius*view.scaleY;
      if (y-radius>layer.height && particle.vy<=0) return false;
      context.fillStyle=particle.color;
      context.beginPath();
      context.arc(screenX(particle.x),y,radius,0,2*Math.PI);
      context.fill();
      return true;
    });
    drawBlasts(dt,view,screenX,screenY);
    if (!cuts.size && !particles.length && !blasts.length) removeLayer();
  };

  window.meltArcher=shot=>{
    const capture=goldImprint(shot);
    if (!capture) return;
    const {pixels,...imprint}=capture;
    const {head,pelvis,view}=shot;
    const {left,top,image}=imprint;
    const slope=(pelvis[0]-head[0])/Math.max(10,pelvis[1]-head[1]);
    const cutAt=y=>Math.max(image.width*.22,Math.min(image.width*.78,head[0]-left+(top+y-head[1])*slope));
    const cut={
      ...imprint,view,cutTop:cutAt(0),cutBottom:cutAt(image.height),
      x:(left-view.x)/view.scaleX,y:(game.height-top-view.y)/view.scaleY,
      progress:0,emitted:0,
      tint:makeCanvas(image.width,image.height).getContext('2d'),
      blend:makeCanvas(image.width,image.height).getContext('2d')
    };
    cut.halves=sampleHalves(cut,pixels);
    if (cut.halves.every(half=>!half.samples.length)) return;
    cuts.add(cut);
    if (!layer) {
      layer=makeCanvas(game.width,game.height);
      layer.className='gold-melt';
      layer.setAttribute('aria-hidden','true');
      document.body.append(layer);
      context=layer.getContext('2d');
    }
    return {
      advance:progress=>advanceCut(cut,progress),
      explode:()=>explodeCut(cut)
    };
  };
})();
