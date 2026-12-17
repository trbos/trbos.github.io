(() => {
  'use strict';
  const game=document.getElementById('game');
  const molten=['#ffc744','#ffdf79','#ffed9c','#e79a26','#ffb838'];
  const gravity=20;
  const blood=['#80221d','#a82a23','#ca3b2d'];
  const bloodCount=320;
  const cuts=new Set();
  const blasts=[], looseGear=[];
  const materials={
    armor:{rebound:.23,damping:.76,spin:2.1,inverseInertia:.85},
    weapon:{rebound:.68,damping:.93,spin:5.4,inverseInertia:2.5}
  };
  let particles=[];
  let layer, context, lastFrame;

  function makeCanvas(width,height) {
    const canvas=document.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    return canvas;
  }

  function drawMesh(paint,{points,triangles}) {
    paint.beginPath();
    for (let i=0;i<triangles.length;i+=3) {
      paint.moveTo(...points[triangles[i]]);
      paint.lineTo(...points[triangles[i+1]]);
      paint.lineTo(...points[triangles[i+2]]);
      paint.closePath();
    }
    paint.fill();
  }

  function ownerColor(id) {
    return `rgb(${(id%8)*32+16},${Math.floor(id/8)*32+16},0)`;
  }

  function goldImprint({meshes,gear=[],line,bowGroup,view}) {
    const points=meshes.flatMap(mesh=>mesh.points).concat(line);
    if (!points.length) return null;
    const left=Math.max(0,Math.floor(Math.min(...points.map(p=>p[0])))-2);
    const top=Math.max(0,Math.floor(Math.min(...points.map(p=>p[1])))-2);
    const right=Math.min(game.width,Math.ceil(Math.max(...points.map(p=>p[0])))+2);
    const bottom=Math.min(game.height,Math.ceil(Math.max(...points.map(p=>p[1])))+2);
    if (right<=left || bottom<=top) return null;
    const width=right-left,height=bottom-top;
    const image=makeCanvas(width,height);
    const paint=image.getContext('2d',{willReadFrequently:true});
    paint.drawImage(game,left,top,width,height,0,0,width,height);
    const frame=paint.getImageData(0,0,width,height).data;
    paint.clearRect(0,0,width,height);
    paint.translate(-left,-top);
    // Assign visible pixels to the foremost native sprite so overlapping
    // equipment keeps its own material instead of inheriting the gold tint.
    meshes.sort((a,b)=>(a.layer-b.layer)||(a.order-b.order)||(b.z-a.z));
    for (const mesh of meshes) {
      paint.fillStyle=ownerColor(mesh.group || 0);
      drawMesh(paint,mesh);
    }
    if (line.length>1 && bowGroup) {
      paint.strokeStyle=ownerColor(bowGroup);
      paint.lineWidth=Math.max(1,view.scaleX*.028);
      paint.beginPath();
      paint.moveTo(...line[0]);
      for (const point of line.slice(1)) paint.lineTo(...point);
      paint.stroke();
    }

    const mask=paint.getImageData(0,0,width,height);
    const pixels=mask.data;
    function surface() {
      const canvas=makeCanvas(width,height);
      const painter=canvas.getContext('2d');
      return {canvas,painter,colors:painter.createImageData(width,height)};
    }
    const original=surface();
    const body=surface();
    body.painter.save();
    body.painter.translate(-left,-top);
    body.painter.fillStyle=molten[0];
    for (const mesh of meshes) if (!mesh.group) drawMesh(body.painter,mesh);
    body.painter.restore();
    const underneath=body.painter.getImageData(0,0,width,height).data;
    const gearSurfaces=gear.map(info=>({...info,...surface()}));
    let colored=0;
    for (let i=0;i<pixels.length;i+=4) {
      if (pixels[i+3] && frame[i+3] && Math.max(frame[i],frame[i+1],frame[i+2])>72) colored++;
    }
    const captured=colored>10;
    for (let i=0;i<pixels.length;i+=4) {
      if (!pixels[i+3]) continue;
      const r=frame[i],g=frame[i+1],b=frame[i+2];
      if (captured && Math.max(r,g,b)-Math.min(r,g,b)<5 && Math.abs(r-61)<=3) {
        pixels[i+3]=0;
        continue;
      }
      const id=Math.floor(pixels[i]/32)+8*Math.floor(pixels[i+1]/32);
      const item=gearSurfaces[id-1];
      const color=captured ? [r,g,b,pixels[i+3]] : [224,224,224,pixels[i+3]];
      original.colors.data.set(color,i);
      if (item) {
        item.colors.data.set(color,i);
        pixels.set(color,i);
        if (underneath[i+3]) body.colors.data.set(underneath.subarray(i,i+4),i);
      } else {
        const light=captured ? .54+(r*.3+g*.6+b*.1)/470 : 1;
        const gold=[Math.min(255,254*light),196*light,62*light,pixels[i+3]];
        pixels.set(gold,i);
        body.colors.data.set(gold,i);
      }
    }
    paint.putImageData(mask,0,0);
    for (const item of [original,body,...gearSurfaces]) item.painter.putImageData(item.colors,0,0);
    return {image,original:original.canvas,body:body.canvas,left,top,bodyPixels:body.colors.data,
      gear:gearSurfaces.map(({kind,anchor,canvas,colors})=>({kind,anchor,image:canvas,pixels:colors.data}))};
  }

  function pointsBySide(cut,pixels,carryColor) {
    const {width,height}=cut.image;
    const points=[[],[]];
    for (let y=0;y<height;y++) {
      const seam=cut.cutTop+(cut.cutBottom-cut.cutTop)*y/height;
      for (let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        if (pixels[i+3]<100) continue;
        const point={x,y};
        if (carryColor) point.color=`rgb(${pixels[i]},${pixels[i+1]},${pixels[i+2]})`;
        points[x<seam ? 0 : 1].push(point);
      }
    }
    return points;
  }

  function buildHalf(cut,points,side) {
    const {width,height}=cut.image;
    const {scaleX,scaleY}=cut.view;
    const gap=side*splitGap(cut,1);
    let totalX=0,totalY=0;
    const upper=[],lower=[];
    for (const point of points) {
      point.x=(point.x+gap*(1-point.y/height))/scaleX;
      point.y=-point.y/scaleY;
      totalX+=point.x;
      totalY+=point.y;
      const column=Math.floor((point.x*scaleX+Math.abs(gap))/Math.max(1,width/8));
      upper[column]??=point;
      lower[column]=point;
    }
    const centerX=totalX/points.length,centerY=totalY/points.length;
    const local=point=>[point.x-centerX,point.y-centerY];
    const contacts=[...upper.filter(Boolean),...lower.filter(Boolean)].map(local);
    return {
      side,centerX,centerY,contacts,
      x:cut.x+centerX,y:cut.y+centerY,vx:side*2.65,vy:1.05,
      angle:0,spin:-side*2.8,inverseInertia:1.9
    };
  }

  function preparePieces(cut,bodyPixels,gear) {
    cut.halves=pointsBySide(cut,bodyPixels,true).flatMap((points,index)=>{
      if (!points.length) return [];
      const half=buildHalf(cut,points,index===0 ? -1 : 1);
      half.samples=Array.from({length:248},()=>{
        const point=points[Math.floor(Math.random()*points.length)];
        return {offset:[point.x-half.centerX,point.y-half.centerY],color:point.color};
      });
      return [half];
    });
    cut.gearPieces=gear.flatMap(({kind,anchor,image,pixels})=>{
      let heldSide=0;
      if (anchor) {
        const y=Math.max(0,Math.min(1,(anchor[1]-cut.top)/cut.image.height));
        const seam=cut.left+cut.cutTop+(cut.cutBottom-cut.cutTop)*y;
        heldSide=anchor[0]<seam ? -1 : 1;
      }
      return pointsBySide(cut,pixels,false).flatMap((points,index)=>{
        if (!points.length) return [];
        const side=index===0 ? -1 : 1;
        const item=buildHalf(cut,points,side);
        const material=materials[kind];
        const held=side===heldSide && cut.halves.find(half=>half.side===side);
        return [{
          ...item,...material,image,kind,held,spin:-side*material.spin,
          vx:side*(kind==='armor' ? 1.4 : 3.4),
          vy:kind==='armor' ? .45 : 1.85
        }];
      });
    });
  }

  function rotate(x,y,angle) {
    const cos=Math.cos(angle),sin=Math.sin(angle);
    return [x*cos-y*sin,x*sin+y*cos];
  }

  function moveSolid(body,dt,cast) {
    const {x,y,angle,vx,spin}=body;
    const vy=body.vy-gravity*dt;
    const dx=vx*dt,dy=vy*dt,turn=spin*dt;
    let impact,lever;
    for (const [localX,localY] of body.contacts) {
      const [startX,startY]=rotate(localX,localY,angle);
      const [endX,endY]=rotate(localX,localY,angle+turn);
      const hit=cast(x+startX,y+startY,x+dx+endX,y+dy+endY);
      if (hit && (!impact || hit.fraction<impact.fraction)) {
        impact=hit;
        lever=rotate(localX,localY,angle+turn*hit.fraction);
      }
    }
    const fraction=impact?.fraction ?? 1;
    body.x+=dx*fraction;
    body.y+=dy*fraction;
    body.angle+=turn*fraction;
    body.vy=vy;
    if (impact) {
      const {nx,ny}=impact;
      const arm=lever[0]*ny-lever[1]*nx;
      const inertia=body.inverseInertia;
      const closing=Math.min(0,vx*nx+vy*ny+spin*arm);
      const rebound=body.rebound ?? .42;
      const drag=body.damping ?? .9;
      const impulse=-(1+rebound)*closing/(1+arm*arm*inertia);
      body.x+=nx*.018;
      body.y+=ny*.018;
      body.vx=(vx+impulse*nx)*drag;
      body.vy=(vy+impulse*ny)*drag;
      body.spin=(spin+impulse*arm*inertia)*.88;
    }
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

  function splitGap(cut,progress=cut.progress) {
    return .18*cut.view.scaleX*progress**1.7;
  }

  function splatterHalves(cut) {
    for (const half of cut.halves) {
      for (const {offset,color} of half.samples) {
        const [x,y]=rotate(...offset,half.angle);
        const vx=half.vx+half.side*(2+Math.random()*9)-half.spin*y;
        const vy=half.vy+(Math.random()-.25)*7+half.spin*x;
        emit(half.x+x,half.y+y,vx,vy,.014+Math.random()*.025,color);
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

  function explodeCut(cut,x,y) {
    cuts.delete(cut);
    const burstY=y+.12;
    blasts.push({x,y:burstY,age:0});
    for (let i=0;i<168;i++) {
      const angle=Math.PI*(Math.random()*1.45-.22);
      const speed=4+Math.random()*15;
      const radius=.017+Math.random()*.042;
      emit(x,burstY,Math.cos(angle)*speed,Math.sin(angle)*speed,radius,molten[i%molten.length]);
    }
    splatterHalves(cut);
    for (const item of cut.gearPieces) {
      if (item.held) {
        const half=item.held;
        const [offsetX,offsetY]=rotate(item.centerX-half.centerX,item.centerY-half.centerY,half.angle);
        item.x=half.x+offsetX;
        item.y=half.y+offsetY;
        item.angle=half.angle;
        item.vx+=half.vx-half.spin*offsetY;
        item.vy+=half.vy+half.spin*offsetX;
        item.held=null;
      }
      looseGear.push({cut,item});
    }
  }

  function fadeToGold(cut) {
    const {width,height}=cut.image;
    const {tint,blend}=cut;
    // A narrow circular front grows out of the head impact as the blade descends.
    const radius=cut.spreadRadius*cut.progress;
    const edge=Math.max(1,height*.045);
    const inner=Math.max(0,radius-edge);
    tint.clearRect(0,0,width,height);
    tint.drawImage(cut.image,0,0);
    const [x,y]=cut.origin;
    const fade=tint.createRadialGradient(x,y,inner,x,y,Math.max(.01,radius));
    fade.addColorStop(0,'#000');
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

  function drawHalf(cut,side,depth,image) {
    const edge=side<0 ? 0 : cut.image.width;
    const seam=cut.cutTop+(cut.cutBottom-cut.cutTop)*cut.progress;
    const shift=side*splitGap(cut);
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
    context.drawImage(image,0,0);
  }

  function drawSolid(cut,solid,image,view,screenX,screenY) {
    context.save();
    context.translate(screenX(solid.x),screenY(solid.y));
    context.scale(view.scaleX,view.scaleY);
    context.rotate(-solid.angle);
    context.scale(1/cut.view.scaleX,1/cut.view.scaleY);
    context.translate(-solid.centerX*cut.view.scaleX,solid.centerY*cut.view.scaleY);
    drawHalf(cut,solid.side,cut.image.height,image);
    context.restore();
  }

  function drawCut(cut,view,screenX,screenY) {
    const {width,height}=cut.image;
    const depth=height*cut.progress;
    if (cut.progress===1) {
      for (const half of cut.halves) drawSolid(cut,half,cut.body,view,screenX,screenY);
      for (const item of cut.gearPieces) drawSolid(cut,item.held || item,item.image,view,screenX,screenY);
      return;
    }
    context.save();
    context.translate(screenX(cut.x),screenY(cut.y));
    context.scale(view.scaleX/cut.view.scaleX,view.scaleY/cut.view.scaleY);
    const splitImage=depth>0 ? fadeToGold(cut) : cut.original;
    context.drawImage(splitImage,0,depth,width,height-depth,0,depth,width,height-depth);
    if (depth>0) {
      for (const {side} of cut.halves) {
        context.save();
        drawHalf(cut,side,depth,splitImage);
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
    looseGear.length=blasts.length=particles.length=0;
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
    for (let i=looseGear.length-1;i>=0;i--) {
      const {cut,item}=looseGear[i];
      if (dt>0) moveSolid(item,dt,cast);
      if (screenY(item.y)>layer.height+cut.image.height) looseGear.splice(i,1);
      else drawSolid(cut,item,item.image,view,screenX,screenY);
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
    if (!cuts.size && !looseGear.length && !particles.length && !blasts.length) removeLayer();
  };

  window.meltArcher=shot=>{
    const capture=goldImprint(shot);
    if (!capture) return;
    const {bodyPixels,gear,...imprint}=capture;
    const {head,pelvis,view}=shot;
    const {left,top,image}=imprint;
    const slope=(pelvis[0]-head[0])/Math.max(10,pelvis[1]-head[1]);
    const cutAt=y=>Math.max(image.width*.22,Math.min(image.width*.78,head[0]-left+(top+y-head[1])*slope));
    const origin=[head[0]-left,head[1]-top];
    const spreadRadius=Math.hypot(Math.max(origin[0],image.width-origin[0]),Math.max(origin[1],image.height-origin[1]));
    const cut={
      ...imprint,view,origin,spreadRadius,cutTop:cutAt(0),cutBottom:cutAt(image.height),
      x:(left-view.x)/view.scaleX,y:(game.height-top-view.y)/view.scaleY,
      progress:0,emitted:0,
      tint:makeCanvas(image.width,image.height).getContext('2d'),
      blend:makeCanvas(image.width,image.height).getContext('2d')
    };
    preparePieces(cut,bodyPixels,gear);
    if (!cut.halves.length) return;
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
      move:(arrow,dt,cast)=>{
        for (const half of cut.halves) moveSolid(half,dt,cast);
        for (const piece of cut.gearPieces) if (!piece.held) moveSolid(piece,dt,cast);
        moveSolid(arrow,dt,cast);
      },
      explode:(x,y)=>explodeCut(cut,x,y)
    };
  };
})();
