(() => {
  'use strict';
  const game=document.getElementById('game');
  const molten=['#ffc744','#ffdf79','#ffed9c','#e79a26','#ffb838'];
  const gravity=20;
  const blood=['#80221d','#a82a23','#ca3b2d'];
  const bloodCount=320;
  const cutDuration=.66;
  const restDuration=.34;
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

  function sampleHalves(cut,pixels) {
    const {width,height}=cut.image;
    const left=[],right=[];
    for (let y=0;y<height;y++) {
      const seam=cut.seam;
      for (let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        if (pixels[i+3]<100) continue;
        const half=x<seam ? left : right;
        half.push({x,y,color:`rgb(${pixels[i]},${pixels[i+1]},${pixels[i+2]})`});
      }
    }
    return [left,right].flatMap((points,index)=>{
      if (!points.length) return [];
      const side=index===0 ? -1 : 1;
      let totalX=0,totalY=0;
      const upper=[],lower=[];
      for (const point of points) {
        const column=Math.floor(point.x/Math.max(1,width/8));
        [point.x,point.y]=worldOffset(cut,point.x,point.y);
        totalX+=point.x;
        totalY+=point.y;
        upper[column]??=point;
        lower[column]=point;
      }
      const centerX=totalX/points.length,centerY=totalY/points.length;
      const local=point=>[point.x-centerX,point.y-centerY];
      const contacts=[...upper.filter(Boolean),...lower.filter(Boolean)].map(local);
      const samples=Array.from({length:248},()=>{
        const point=points[Math.floor(Math.random()*points.length)];
        return {offset:local(point),color:point.color};
      });
      return [{
        side,centerX,centerY,contacts,samples,
        x:cut.x+centerX,y:cut.y+centerY,vx:0,vy:0,
        angle:0,spin:0,inverseInertia:1.9
      }];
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
      const impulse=-1.42*closing/(1+arm*arm*inertia);
      body.x+=nx*.018;
      body.y+=ny*.018;
      body.vx=(vx+impulse*nx)*.9;
      body.vy=(vy+impulse*ny)*.9;
      body.spin=(spin+impulse*arm*inertia)*.88;
    }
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

  function halfPose(cut,half) {
    const xAxis=rotate(...worldOffset(cut,1,0),half.angle);
    const yAxis=rotate(...worldOffset(cut,0,1),half.angle);
    const [x,y]=rotate(-half.centerX,-half.centerY,half.angle);
    return [...xAxis,...yAxis,half.x+x,half.y+y];
  }

  function averagePose(poses) {
    return poses[0].map((_,i)=>poses.reduce((sum,pose)=>sum+pose[i],0)/poses.length);
  }

  function posePoint([a,b,c,d,x,y],localX,localY) {
    return [a*localX+c*localY+x,b*localX+d*localY+y];
  }

  function cutPoint(cut,progress,pose) {
    return posePoint(pose,cut.seam,cutDepth(cut,progress));
  }

  function splatterHalves(cut) {
    for (const half of cut.halves) {
      for (const {offset,color} of half.samples) {
        const [x,y]=rotate(...offset,half.angle);
        const [vx,vy]=sideVelocity(cut,half.side*(2+Math.random()*9),(Math.random()-.25)*7);
        emit(half.x+x,half.y+y,half.vx+vx-half.spin*y,half.vy+vy+half.spin*x,.014+Math.random()*.025,color);
      }
    }
  }

  function advanceCut(cut,progress) {
    const remaining=Math.floor(progress*bloodCount);
    const pose=averagePose(cut.halves.map(half=>halfPose(cut,half)));
    for (;cut.emitted<remaining;cut.emitted++) {
      const [x,y]=cutPoint(cut,cut.emitted/bloodCount,pose);
      const side=cut.emitted%2===0 ? -1 : 1;
      const [vx,vy]=sideVelocity(cut,side*(.8+Math.random()*6.8),Math.random()*3.2-.3);
      emit(x+(Math.random()-.5)*.08,y+(Math.random()-.5)*.05,vx,vy,
        .010+Math.random()*.015,blood[cut.emitted%blood.length]);
    }
    const change=progress-cut.progress;
    for (const half of cut.halves) {
      const [vx,vy]=sideVelocity(cut,half.side*2.65*change,0);
      half.vx+=vx;
      half.vy+=vy;
      half.spin-=half.side*2.8*change;
    }
    cut.progress=progress;
  }

  function moveCut(cut,dt,cast) {
    const end=cutDuration+restDuration;
    const elapsed=Math.min(end,cut.elapsed+dt);
    const step=elapsed-Math.max(0,cut.elapsed);
    cut.elapsed=elapsed;
    if (step<=0) return;
    const time=Math.min(1,elapsed/cutDuration);
    const progress=time*(.78+.22*time);
    if (progress>cut.progress) advanceCut(cut,progress);
    for (const half of cut.halves) moveSolid(half,step,cast);
    if (elapsed===end) explodeCut(cut);
  }

  function explodeCut(cut) {
    cuts.delete(cut);
    cut.onExplode();
    const pose=averagePose(cut.halves.map(half=>halfPose(cut,half)));
    const [x,y]=cutPoint(cut,1,pose);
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
    const {progress}=cut;
    const image=progress===1 ? cut.image : progress>0 ? fadeToGold(cut) : cut.original;
    const {width,height}=image;
    const depth=cutDepth(cut,progress);
    const poses=cut.halves.map(half=>halfPose(cut,half));
    const joined=averagePose(poses);
    const draw=([a,b,c,d,x,y],left,top,w,h)=>{
      context.save();
      context.transform(a*view.scaleX,-b*view.scaleY,c*view.scaleX,-d*view.scaleY,screenX(x),screenY(y));
      context.beginPath();
      context.rect(left,top,w,h);
      context.clip();
      context.drawImage(image,0,0);
      context.restore();
    };

    // Keep the part ahead of the cut joined, then ease out the last bit of
    // attachment so both rendered halves finish at their actual physics poses.
    if (progress<1) draw(joined,0,depth,width,height-depth);
    if (depth<=0) return;
    const release=Math.max(0,(progress-.88)/.12);
    const blend=release*release*(3-2*release);
    cut.halves.forEach((half,index)=>{
      const pose=poses[index];
      const attached=joined.map((value,i)=>value+(pose[i]-value)*blend);
      const [frontX,frontY]=posePoint(attached,0,depth);
      attached[4]=pose[4];
      attached[5]=pose[5];
      attached[2]=(frontX-pose[4])/depth;
      attached[3]=(frontY-pose[5])/depth;
      const left=half.side<0 ? 0 : cut.seam;
      const right=half.side<0 ? cut.seam : width;
      draw(progress===1 ? pose : attached,left,0,right-left,depth);
    });

    if (progress>0 && progress<1) {
      const [x,y]=cutPoint(cut,progress,joined);
      const [tailX,tailY]=posePoint(joined,cut.seam,depth-Math.min(depth,height*.13));
      context.save();
      context.globalAlpha=Math.sin(Math.PI*progress)*.8;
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
  window.updateGoldEffects=(view,cast,step)=>{
    const now=performance.now();
    const dt=lastFrame===undefined ? 0 : Math.min(.055,Math.max(0,(now-lastFrame)/1000));
    lastFrame=now;
    if (layer.width!==game.width) layer.width=game.width;
    if (layer.height!==game.height) layer.height=game.height;
    const screenX=x=>view.x+x*view.scaleX;
    const screenY=y=>layer.height-view.y-y*view.scaleY;
    context.clearRect(0,0,layer.width,layer.height);
    for (const cut of cuts) {
      if (step>0) moveCut(cut,step,cast);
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
    const {impact,direction,view,delay,onExplode}=shot;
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
    const cut={
      ...imprint,view,angle,origin,spreadRadius,seam,start,
      x:(screenX-view.x)/view.scaleX,y:(game.height-screenY-view.y)/view.scaleY,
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
