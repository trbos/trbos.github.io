(() => {
  'use strict';
  const game=document.getElementById('game');
  const molten=['#ffc744','#ffdf79','#ffed9c','#e79a26','#ffb838'];
  const gravity=20;
  const blood=['#80221d','#a82a23','#ca3b2d'];
  const cuts=new Set();
  const chunks=[],blasts=[];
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
    return {image,original,left,top};
  }

  function makeChunk({left,top,image,view,cutTop,cutBottom},side) {
    const {width,height}=image;
    const chunkImage=makeCanvas(width,height);
    const paint=chunkImage.getContext('2d',{willReadFrequently:true});
    const edge=side<0 ? 0 : width;
    paint.beginPath();
    paint.moveTo(edge,0);
    paint.lineTo(cutTop,0);
    paint.lineTo(cutBottom,height);
    paint.lineTo(edge,height);
    paint.closePath();
    paint.clip();
    paint.drawImage(image,0,0);
    const pixels=paint.getImageData(0,0,width,height).data;
    const points=[];
    let sumX=0,sumY=0;
    for (let y=0;y<height;y++) {
      for (let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        if (pixels[i+3]<100) continue;
        sumX+=x;
        sumY+=y;
        points.push({x,y,color:`rgb(${pixels[i]},${pixels[i+1]},${pixels[i+2]})`});
      }
    }
    if (!points.length) return;
    const cx=sumX/points.length,cy=sumY/points.length;
    const support=[];
    const spacing=Math.max(1,Math.round(width/8));
    for (const point of points) {
      // Pixels are scanned from top to bottom. The last in each strip is
      // a visible point on the piece's underside.
      support[Math.floor(point.x/spacing)]=point;
    }
    const local=({x,y})=>[(x-cx)/view.scaleX,(cy-y)/view.scaleY];
    return {
      image:chunkImage,paint,side,crumbles:0,
      x:(left+cx-view.x)/view.scaleX+side*.11,
      y:(game.height-top-cy-view.y)/view.scaleY+.05,
      width:width/view.scaleX,height:height/view.scaleY,
      centerX:cx/view.scaleX,centerY:cy/view.scaleY,
      vx:side*(2.4+Math.random()*.8),vy:3.5,
      angle:0,spin:-side*(1.8+Math.random()*.8),
      support:support.filter(Boolean).map(local),
      points:Array.from({length:248},()=>{
        const point=points[Math.floor(Math.random()*points.length)];
        const [x,y]=local(point);
        return {x,y,pixelX:point.x,pixelY:point.y,color:point.color};
      })
    };
  }

  function rotated(x,y,angle) {
    const c=Math.cos(angle),s=Math.sin(angle);
    return [x*c-y*s,x*s+y*c];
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

  function advanceCut(cut,progress) {
    const remaining=Math.floor(progress*96);
    for (;cut.emitted<remaining;cut.emitted++) {
      const [x,y]=cutPoint(cut,cut.emitted/96);
      const side=cut.emitted%2===0 ? -1 : 1;
      emit(x,y,side*(.7+Math.random()*4),-Math.random()*2.1,
        .011+Math.random()*.014,blood[cut.emitted%blood.length]);
    }
    cut.progress=progress;
    const [x,y]=cutPoint(cut,progress);
    if (progress===1) {
      cuts.delete(cut);
      const burstY=y+.12;
      blasts.push({x,y:burstY,age:0});
      for (let i=0;i<168;i++) {
        const angle=Math.PI*(Math.random()*1.45-.22);
        const speed=4+Math.random()*15;
        const radius=.017+Math.random()*.042;
        emit(x,burstY,Math.cos(angle)*speed,Math.sin(angle)*speed,radius,molten[i%molten.length]);
      }
      for (const chunk of cut.pieces) {
        shed(chunk,24);
        chunks.push(chunk);
      }
    }
    return [x,y];
  }

  function drawCut(cut,view,screenX,screenY) {
    const {width,height}=cut.image;
    const depth=height*cut.progress;
    context.save();
    context.translate(screenX(cut.x),screenY(cut.y));
    context.scale(view.scaleX/cut.view.scaleX,view.scaleY/cut.view.scaleY);
    if (depth<height) context.drawImage(cut.original,0,depth,width,height-depth,0,depth,width,height-depth);
    const bandSize=Math.max(1,height/48);
    for (const piece of cut.pieces) {
      for (let y=0;y<depth;y+=bandSize) {
        const band=Math.min(bandSize,depth-y);
        const t=Math.min(1,(depth-y-band*.5)/(height*.32));
        const opening=t*t*(3-2*t);
        const offset=piece.side*opening*.11*cut.view.scaleX;
        context.drawImage(piece.image,0,y,width,band,offset,y,width,band);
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

  function fragment(chunk,point) {
    const [x,y]=rotated(point.x,point.y,chunk.angle);
    const vx=chunk.vx*.5+(Math.random()-.5)*6;
    emit(chunk.x+x,chunk.y+y,vx,-.4-Math.random()*1.4,.014+Math.random()*.021,point.color);
  }

  function shed(chunk,count) {
    const {paint,points}=chunk;
    paint.save();
    paint.globalCompositeOperation='destination-out';
    paint.beginPath();
    for (let i=0;i<count && points.length;i++) {
      const point=points.pop();
      fragment(chunk,point);
      paint.moveTo(point.pixelX+1.35,point.pixelY);
      paint.arc(point.pixelX,point.pixelY,1.35,0,2*Math.PI);
    }
    paint.fill();
    paint.restore();
  }

  function moveChunk(chunk,dt,cast) {
    const {x,y,angle,support}=chunk;
    const vy=chunk.vy-gravity*dt;
    const endX=x+chunk.vx*dt,endY=y+vy*dt,endAngle=angle+chunk.spin*dt;
    let fraction=1;
    if (vy<0) {
      for (const [localX,localY] of support) {
        const [startX,startY]=rotated(localX,localY,angle);
        const [nextX,nextY]=rotated(localX,localY,endAngle);
        const hit=cast(x+startX,y+startY,endX+nextX,endY+nextY);
        if (hit && hit.fraction<fraction) fraction=hit.fraction;
      }
    }
    chunk.x=x+(endX-x)*fraction;
    chunk.y=y+(endY-y)*fraction;
    chunk.angle=angle+(endAngle-angle)*fraction;
    chunk.vy=vy;
    return fraction<1;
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
    chunks.length=blasts.length=particles.length=0;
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
    for (let i=chunks.length-1;i>=0;i--) {
      const chunk=chunks[i];
      const hit=dt>0 && moveChunk(chunk,dt,cast);
      if (hit || screenY(chunk.y)>layer.height-view.scaleY*.6) {
        for (const point of chunk.points) fragment(chunk,point);
        chunks.splice(i,1);
        continue;
      }
      chunk.crumbles+=dt*90;
      const count=Math.floor(chunk.crumbles);
      if (count>0) {
        shed(chunk,count);
        chunk.crumbles-=count;
      }
      context.save();
      context.translate(screenX(chunk.x),screenY(chunk.y));
      context.scale(view.scaleX,view.scaleY);
      context.rotate(-chunk.angle);
      context.drawImage(chunk.image,-chunk.centerX,-chunk.centerY,chunk.width,chunk.height);
      context.restore();
    }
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
    if (!cuts.size && !chunks.length && !particles.length && !blasts.length) removeLayer();
  };

  window.meltArcher=shot=>{
    const imprint=goldImprint(shot);
    if (!imprint) return;
    const {head,pelvis,view}=shot;
    const {left,top,image}=imprint;
    const slope=(pelvis[0]-head[0])/Math.max(10,pelvis[1]-head[1]);
    const cutAt=y=>Math.max(image.width*.22,Math.min(image.width*.78,head[0]-left+(top+y-head[1])*slope));
    const cut={
      ...imprint,view,cutTop:cutAt(0),cutBottom:cutAt(image.height),
      x:(left-view.x)/view.scaleX,y:(game.height-top-view.y)/view.scaleY,
      progress:0,emitted:0
    };
    cut.pieces=[-1,1].map(side=>makeChunk(cut,side)).filter(Boolean);
    if (!cut.pieces.length) return;
    cuts.add(cut);
    if (!layer) {
      layer=makeCanvas(game.width,game.height);
      layer.className='gold-melt';
      layer.setAttribute('aria-hidden','true');
      document.body.append(layer);
      context=layer.getContext('2d');
    }
    return {advance:progress=>advanceCut(cut,progress)};
  };
})();
