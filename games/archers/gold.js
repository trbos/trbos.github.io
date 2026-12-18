(() => {
  'use strict';
  const game=document.getElementById('game');
  const molten=['#ffc744','#ffdf79','#ffed9c','#e79a26','#ffb838'];
  const gravity=20;
  const blood=['#80221d','#a82a23','#ca3b2d'];
  const bloodCount=320;
  const openingDuration=.055;
  const restDuration=.34;
  const contactSkin=.018;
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

  function goldImprint({meshes,line,view},angle) {
    const points=meshes.flatMap(mesh=>mesh.points).concat(line);
    if (!points.length) return null;
    const aligned=points.map(([x,y])=>rotate(x,y,-angle));
    const left=Math.floor(Math.min(...aligned.map(p=>p[0])))-2;
    const top=Math.floor(Math.min(...aligned.map(p=>p[1])))-2;
    const right=Math.ceil(Math.max(...aligned.map(p=>p[0])))+2;
    const bottom=Math.ceil(Math.max(...aligned.map(p=>p[1])))+2;
    const limit=Math.hypot(game.width,game.height);
    if (right<=left || bottom<=top || right-left>limit || bottom-top>limit) return null;
    const image=makeCanvas(right-left,bottom-top);
    const paint=image.getContext('2d',{willReadFrequently:true});
    paint.translate(-left,-top);
    paint.rotate(-angle);
    paint.drawImage(game,0,0);
    const frame=paint.getImageData(0,0,image.width,image.height).data;
    paint.save();
    paint.resetTransform();
    paint.clearRect(0,0,image.width,image.height);
    paint.restore();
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

  function outlineContacts(points,pose,cx,cy) {
    // The points arrive in scanline order. Each occupied row contributes the
    // outside edges of its first and last pixels to the rigid silhouette.
    const edges=[];
    for (let start=0;start<points.length;) {
      const {x,y}=points[start];
      let end=start+1;
      while (points[end]?.y===y) end++;
      const right=points[end-1].x+1;
      edges.push([x,y],[right,y],[x,y+1],[right,y+1]);
      start=end;
    }
    edges.sort(([ax,ay],[bx,by])=>ax-bx || ay-by);
    const chain=ordered=>{
      const vertices=[];
      for (const [x,y] of ordered) {
        while (vertices.length>=2) {
          const [ax,ay]=vertices.at(-2),[bx,by]=vertices.at(-1);
          if ((bx-ax)*(y-by)>(by-ay)*(x-bx)) break;
          vertices.pop();
        }
        vertices.push([x,y]);
      }
      vertices.pop();
      return vertices;
    };
    const hull=[...chain(edges),...chain(edges.reverse())].map(([px,py])=>{
      const [x,y]=posePoint(pose,px,py);
      return [x-cx,y-cy];
    });
    const contacts=[];
    hull.forEach(([x,y],index)=>{
      const [endX,endY]=hull[(index+1)%hull.length];
      const dx=endX-x,dy=endY-y;
      const count=Math.max(1,Math.ceil(Math.hypot(dx,dy)/.14));
      for (let i=0;i<count;i++) contacts.push([x+dx*i/count,y+dy*i/count]);
    });
    return contacts;
  }

  function sampleHalves(cut,pixels) {
    const {width,height}=cut.image;
    const left=[],right=[];
    for (let y=0;y<height;y++) {
      for (let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        if (pixels[i+3]<100) continue;
        const half=x<cut.seam ? left : right;
        half.push({x,y,color:`rgb(${pixels[i]},${pixels[i+1]},${pixels[i+2]})`});
      }
    }
    return [left,right].flatMap((points,index)=>{
      if (!points.length) return [];
      const side=index===0 ? -1 : 1;
      let sumX=0,sumY=0;
      for (const {x,y} of points) {
        sumX+=x+.5;
        sumY+=y+.5;
      }
      const offset=halfOffset(cut,side);
      const [cx,cy]=posePoint(cut.pose,sumX/points.length,sumY/points.length);
      const origin=[cx+offset[0],cy+offset[1]];
      const contacts=outlineContacts(points,cut.pose,cx,cy);
      return [{
        side,origin,offset,contacts,
        x:origin[0],y:origin[1],angle:0,vx:0,vy:0,spin:0,
        samples:Array.from({length:248},()=>points[Math.floor(Math.random()*points.length)])
      }];
    });
  }

  function rotate(x,y,angle) {
    const cos=Math.cos(angle),sin=Math.sin(angle);
    return [x*cos-y*sin,x*sin+y*cos];
  }

  function emit(x,y,vx,vy,radius,color) {
    particles.push({
      x,y,vx,vy,radius,color,drift:Math.sign(vx || 1)*(1.2+Math.random()*1.6)
    });
  }

  function worldOffset(cut,x,y) {
    const [screenX,screenY]=rotate(x,y,cut.angle);
    return [screenX/cut.view.scaleX,-screenY/cut.view.scaleY];
  }

  function sideVelocity(cut,across,along) {
    const [x,y]=rotate(across,along,cut.angle);
    return [x,-y];
  }

  function cutDepth(cut,progress) {
    return cut.start+(cut.image.height-cut.start)*progress;
  }

  function halfOffset(cut,side) {
    const [dx,dy]=sideVelocity(cut,side*.21,0);
    // Near-horizontal cuts lift the upper half while the lower half stays put.
    return [dx,Math.max(0,dy)];
  }

  function posePoint([a,b,c,d,x,y],localX,localY) {
    return [a*localX+c*localY+x,b*localX+d*localY+y];
  }

  function cutPoint(cut,progress) {
    return posePoint(cut.pose,cut.seam,cutDepth(cut,progress));
  }

  function halfTransform(half,[a,b,c,d,x,y]) {
    const [ox,oy]=rotate(x-half.origin[0],y-half.origin[1],half.angle);
    return [...rotate(a,b,half.angle),...rotate(c,d,half.angle),half.x+ox,half.y+oy];
  }

  function splatterHalves(cut) {
    for (const half of cut.halves) {
      const pose=cut.pose.slice();
      pose[4]+=half.offset[0];
      pose[5]+=half.offset[1];
      const transform=halfTransform(half,pose);
      for (const {x,y,color} of half.samples) {
        const [worldX,worldY]=posePoint(transform,x,y);
        const [vx,vy]=sideVelocity(cut,half.side*(2+Math.random()*9),(Math.random()-.25)*7);
        emit(worldX,worldY,half.vx+vx-half.spin*(worldY-half.y),
          half.vy+vy+half.spin*(worldX-half.x),.014+Math.random()*.025,color);
      }
    }
  }

  function advanceCut(cut,progress) {
    const remaining=Math.floor(progress*bloodCount);
    for (;cut.emitted<remaining;cut.emitted++) {
      const [x,y]=cutPoint(cut,cut.emitted/bloodCount);
      const side=cut.emitted%2===0 ? -1 : 1;
      const [vx,vy]=sideVelocity(cut,side*(.8+Math.random()*6.8),Math.random()*3.2-.3);
      emit(x+(Math.random()-.5)*.08,y+(Math.random()-.5)*.05,vx,vy,
        .010+Math.random()*.015,blood[cut.emitted%blood.length]);
    }
    cut.progress=progress;
  }

  function cutMotion(direction,fall,distance) {
    const speed=Math.hypot(...direction);
    const acceleration=speed>0 ? fall*direction[1]/speed : 0;
    const exitSpeedSquared=speed*speed+2*acceleration*distance;
    // A grazing arrow near its apex can turn before reaching the far edge.
    // Finish that slice at its impact speed so the effect can still resolve.
    if (exitSpeedSquared<0 || speed<.01) {
      const impactSpeed=Math.max(speed,.01,fall*.1);
      return {speed:impactSpeed,acceleration:0,duration:distance/impactSpeed};
    }
    return {speed,acceleration,duration:2*distance/(speed+Math.sqrt(exitSpeedSquared))};
  }

  function bladeProgress(cut,elapsed) {
    if (elapsed<=0) return 0;
    const {duration,speed,acceleration}=cut.motion;
    return elapsed>=duration ? 1 : (speed+acceleration*elapsed*.5)*elapsed/(cut.image.height-cut.start);
  }

  function openingState(cut,elapsed) {
    if (elapsed>=cut.motion.duration+openingDuration) {
      return {depth:cut.image.height,amount:1,tip:1};
    }
    return {
      depth:cutDepth(cut,bladeProgress(cut,elapsed-openingDuration)),
      amount:Math.min(1,elapsed/openingDuration),
      tip:Math.max(0,Math.min(1,(elapsed-cut.motion.duration)/openingDuration))
    };
  }

  function bounceHalf(half,hit,rx,ry) {
    const {nx,ny}=hit;
    const arm=rx*ny-ry*nx;
    const inverseInertia=1.9;
    const closing=half.vx*nx+half.vy*ny+half.spin*arm;
    if (closing>=0) return;
    const restitution=closing<-.7 ? .32 : 0;
    const impulse=-(1+restitution)*closing/(1+arm*arm*inverseInertia);
    half.vx=(half.vx+impulse*nx)*.9;
    half.vy=(half.vy+impulse*ny)*.9;
    half.spin=(half.spin+impulse*arm*inverseInertia)*.88;
  }

  function separateHalf(half,cast) {
    // The sprite can start with its feet inside a platform. Raycasts that
    // start at those feet won't report the surface, so check out from its centre.
    let contact;
    for (const point of half.contacts) {
      const [rx,ry]=rotate(...point,half.angle);
      const x=half.x+rx,y=half.y+ry;
      const hit=cast(half.x,half.y,x,y);
      if (!hit) continue;
      const depth=contactSkin+(hit.x-x)*hit.nx+(hit.y-y)*hit.ny;
      if (depth>(contact?.depth ?? 0)) contact={hit,depth,rx,ry};
    }
    if (!contact) return;
    const {hit,depth,rx,ry}=contact;
    half.x+=hit.nx*depth;
    half.y+=hit.ny*depth;
    bounceHalf(half,hit,rx,ry);
  }

  function moveHalf(half,dt,cast) {
    const {x,y,angle,vx,spin}=half;
    half.vy-=gravity*dt;
    const dx=vx*dt,dy=half.vy*dt,turn=spin*dt;
    let contact;
    for (const point of half.contacts) {
      const [rx,ry]=rotate(...point,angle);
      const [endX,endY]=rotate(...point,angle+turn);
      const sx=dx+endX-rx,sy=dy+endY-ry;
      const distance=Math.hypot(sx,sy);
      if (distance<.001) continue;
      const backup=contactSkin/distance;
      const hit=cast(x+rx-sx*backup,y+ry-sy*backup,x+rx+sx,y+ry+sy);
      if (!hit || sx*hit.nx+sy*hit.ny>=0) continue;
      const fraction=Math.max(0,hit.fraction*(1+backup)-backup);
      if (fraction<(contact?.fraction ?? 1)) contact={hit,fraction,point};
    }
    const fraction=contact?.fraction ?? 1;
    half.x+=dx*fraction;
    half.y+=dy*fraction;
    half.angle+=turn*fraction;
    if (contact) {
      const {hit,point}=contact;
      half.x+=hit.nx*contactSkin;
      half.y+=hit.ny*contactSkin;
      bounceHalf(half,hit,...rotate(...point,half.angle));
    }
    separateHalf(half,cast);
  }

  function moveCut(cut,dt,cast) {
    const release=cut.motion.duration+openingDuration;
    const end=release+restDuration;
    const previous=cut.elapsed;
    // Draw one fully opened frame at the impact pose before releasing the halves.
    cut.elapsed=Math.min(previous<release ? release : end,previous+dt);
    const progress=bladeProgress(cut,cut.elapsed);
    if (progress>cut.progress) advanceCut(cut,progress);
    if (previous>=release) {
      const time=cut.elapsed-previous;
      const steps=Math.ceil(time/.02);
      for (let step=0;step<steps;step++) {
        for (const half of cut.halves) moveHalf(half,time/steps,cast);
      }
    }
    if (cut.elapsed===end) explodeCut(cut);
  }

  function explodeCut(cut) {
    cuts.delete(cut);
    cut.onExplode();
    let [x,y]=cutPoint(cut,1);
    for (const half of cut.halves) {
      x+=(half.x-half.origin[0])/cut.halves.length;
      y+=(half.y-half.origin[1])/cut.halves.length;
    }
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

  function fadeToGold(cut) {
    const {width,height}=cut.image;
    const {tint,blend}=cut;
    // A narrow circular front grows from the impact as the arrow cuts through.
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

  function drawCut(cut,view,screenX,screenY) {
    const {progress,elapsed,pose}=cut;
    const {width,height}=cut.image;
    const draw=(image,[a,b,c,d,x,y],left,top,w,h)=>{
      if (w<=0 || h<=0) return;
      context.save();
      context.transform(a*view.scaleX,-b*view.scaleY,c*view.scaleX,-d*view.scaleY,screenX(x),screenY(y));
      context.beginPath();
      context.rect(left,top,w,h);
      context.clip();
      context.drawImage(image,0,0);
      context.restore();
    };

    if (progress===0) {
      draw(cut.original,pose,0,0,width,height);
      return;
    }
    const depth=cutDepth(cut,progress);
    draw(cut.original,pose,0,depth,width,height-depth);

    // The leading edge follows the blade. Behind it the cut opens over a
    // few frames, so a shot that crosses in one frame still shows a sweep.
    const {depth:openDepth,amount:opening,tip:atExit}=openingState(cut,elapsed);
    const image=progress===1 ? cut.image : fadeToGold(cut);
    for (const half of cut.halves) {
      const left=half.side<0 ? 0 : cut.seam;
      const right=half.side<0 ? cut.seam : width;
      const [dx,dy]=half.offset;
      const opened=pose.slice();
      opened[4]+=dx*opening;
      opened[5]+=dy*opening;
      draw(image,halfTransform(half,opened),left,0,right-left,openDepth);

      const band=depth-openDepth;
      if (band<=0) continue;
      const rate=(atExit-opening)/band;
      const openingPose=opened.slice();
      openingPose[2]+=dx*rate;
      openingPose[3]+=dy*rate;
      openingPose[4]-=dx*rate*openDepth;
      openingPose[5]-=dy*rate*openDepth;
      draw(image,halfTransform(half,openingPose),left,openDepth,right-left,band);
    }

    if (atExit<1) {
      const [x,y]=cutPoint(cut,progress);
      const [tailX,tailY]=posePoint(pose,cut.seam,depth-Math.min(depth,height*.16));
      context.save();
      context.globalAlpha=(.55+.35*Math.sin(Math.PI*progress))*(1-atExit);
      context.strokeStyle='#ffe49a';
      context.lineWidth=Math.max(1,view.scaleX*.025);
      context.beginPath();
      context.moveTo(screenX(tailX),screenY(tailY));
      context.lineTo(screenX(x),screenY(y));
      context.stroke();
      context.restore();
    }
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
  window.updateGoldEffects=(view,cast,step,castChunks=cast)=>{
    const now=performance.now();
    const dt=lastFrame===undefined ? 0 : Math.min(.055,Math.max(0,(now-lastFrame)/1000));
    lastFrame=now;
    if (layer.width!==game.width) layer.width=game.width;
    if (layer.height!==game.height) layer.height=game.height;
    const screenX=x=>view.x+x*view.scaleX;
    const screenY=y=>layer.height-view.y-y*view.scaleY;
    context.clearRect(0,0,layer.width,layer.height);
    for (const cut of cuts) {
      if (step>0) moveCut(cut,step,castChunks);
      if (cuts.has(cut)) drawCut(cut,view,screenX,screenY);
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
    if (!cuts.size && !particles.length && !blasts.length) removeLayer();
  };

  window.meltArcher=shot=>{
    const {impact,direction,view,gravity,delay,onExplode}=shot;
    const angle=Math.atan2(direction[1],direction[0])-Math.PI/2;
    const capture=goldImprint(shot,angle);
    if (!capture) return;
    const {pixels,...imprint}=capture;
    const {left,top,image}=imprint;
    const [impactX,impactY]=rotate(...impact,-angle);
    const origin=[impactX-left,impactY-top];
    // Keep grazing cuts inside the silhouette while retaining the shot angle.
    const seam=Math.max(image.width*.22,Math.min(image.width*.78,origin[0]));
    const spreadRadius=Math.hypot(Math.max(origin[0],image.width-origin[0]),Math.max(origin[1],image.height-origin[1]));
    const [screenX,screenY]=rotate(left,top,angle);
    const start=Math.max(0,Math.min(image.height-1,origin[1]));
    const pose=[
      ...worldOffset({angle,view},1,0),...worldOffset({angle,view},0,1),
      (screenX-view.x)/view.scaleX,(game.height-screenY-view.y)/view.scaleY
    ];
    const cut={
      ...imprint,pose,angle,origin,spreadRadius,seam,start,
      motion:cutMotion(direction,gravity*view.scaleY,image.height-start),
      progress:0,emitted:0,elapsed:-delay,onExplode,
      tint:makeCanvas(image.width,image.height).getContext('2d'),
      blend:makeCanvas(image.width,image.height).getContext('2d')
    };
    cut.halves=sampleHalves(cut,pixels);
    if (!cut.halves.length) return;
    cuts.add(cut);
    if (!layer) {
      layer=makeCanvas(game.width,game.height);
      layer.className='gold-melt';
      layer.setAttribute('aria-hidden','true');
      document.body.append(layer);
      context=layer.getContext('2d');
    }
    return true;
  };
})();
