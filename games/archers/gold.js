(() => {
  'use strict';
  const game = document.getElementById('game');
  const gold = '#eab537';
  const blood = ['#751616','#a3211c','#c73327'];
  const duration = 1070;
  const melts = [];
  const limbs = [[1,2,3,4],[4,5,6],[4,7,8],[1,9,10],[1,11,12]];
  const dripJoints = [0,2,4,6,8,10,12];
  let layer, context;

  function drawMelt({pose, foot, size, center, droplets, start}, now) {
    const elapsed = now-start;
    const phase = Math.max(0,Math.min(1,(elapsed-65)/845));
    const shrink = 1-phase**1.35;
    const x = center*layer.width;
    const floor = (1-foot)*layer.height;
    const scale = size*layer.height;

    context.save();
    context.translate(x,floor);
    context.scale(scale,scale);
    for (const drop of droplets) {
      const age=(elapsed-drop.delay)/1000;
      if (age<0 || age>=drop.life) continue;
      const y=drop.y+drop.vy*age+3.8*age*age;
      if (y>=0) continue;
      context.globalAlpha=Math.min(1,(drop.life-age)*8);
      context.fillStyle=blood[drop.color];
      const radius=drop.radius;
      context.fillRect(drop.x+drop.vx*age,y,radius,radius*.85);
    }
    if (shrink>0) {
      // Pull the taller parts down first and narrow the liquid as it drains.
      const shape=pose.map(p=>p && [p[0]*(1-phase*.38),p[1]*shrink**(1-p[1]*.42)]);
      const thickness=Math.sqrt(shrink);
      context.globalAlpha=Math.min(1,shrink*7);
      context.fillStyle=context.strokeStyle=gold;
      context.lineCap=context.lineJoin='round';
      for (const [i,limb] of limbs.entries()) {
        const points=limb.map(part=>shape[part]);
        if (points.some(p=>!p)) continue;
        context.lineWidth=(i===0 ? .20 : .13)*thickness;
        context.beginPath();
        context.moveTo(...points[0]);
        for (const point of points.slice(1)) context.lineTo(...point);
        context.stroke();
      }
      const [headX,headY]=shape[0];
      context.beginPath();
      context.ellipse(headX,headY,.15*thickness,.16*shrink**.6,0,0,2*Math.PI);
      context.fill();

      // Narrow streams pull downward from the gold silhouette as it loses shape.
      for (const [i,joint] of dripJoints.entries()) {
        const p=shape[joint];
        const flow=Math.sin(Math.PI*Math.max(0,phase-i*.035));
        if (!p || flow<=0) continue;
        const [px,py]=p;
        const tip=Math.min(0,py+flow*(.25+i%3*.04));
        const width=(joint===0 ? .096 : .045)*thickness;
        context.beginPath();
        context.moveTo(px-width,py);
        context.quadraticCurveTo(px-width*.36,tip,px+.009,tip);
        context.quadraticCurveTo(px+width*.55,tip,px+width,py);
        context.closePath();
        context.fill();
      }
    }
    context.restore();
  }

  function frame(now) {
    while (melts.length && now-melts[0].start>=duration) melts.shift();
    if (!melts.length) {
      layer.remove();
      layer = context = null;
      return;
    }
    if (layer.width!==game.width) layer.width=game.width;
    if (layer.height!==game.height) layer.height=game.height;
    context.clearRect(0,0,layer.width,layer.height);
    for (const melt of melts) drawMelt(melt,now);
    requestAnimationFrame(frame);
  }

  window.clearGoldMelts = () => { melts.length = 0; };
  window.meltArcher = (points,impact) => {
    const [x,y] = points[4];
    const [headX,headY] = points[0];
    const size = Math.max(10,Math.hypot(headX-x,headY-y)*2.2);
    const floor = Math.min(...points.filter(Boolean).map(p=>p[1]))-size*.055;
    const normalize = p => p && [(p[0]-x)/size,(floor-p[1])/size];
    const pose = points.map(normalize);
    const joints = pose.filter(Boolean);
    const origin = normalize(impact) || pose[4];
    const droplets = Array.from({length:116},(_,i)=>{
      const [px,py]=i<66 ? origin : joints[i%joints.length];
      return {
        x:px+(Math.random()-.5)*.09,y:py+(Math.random()-.5)*.055,
        vx:(Math.random()-.5)*2.7,vy:.65-Math.random()*2,
        radius:.012+Math.random()*.018,color:i%blood.length,
        delay:i<66 ? Math.random()*85 : 80+Math.random()*350,
        life:.32+Math.random()*.4
      };
    });
    melts.push({pose,foot:floor/game.height,size:size/game.height,center:x/game.width,droplets,start:performance.now()});
    if (layer) return;
    layer = document.createElement('canvas');
    layer.className = 'gold-melt';
    layer.setAttribute('aria-hidden','true');
    document.body.append(layer);
    context = layer.getContext('2d');
    requestAnimationFrame(frame);
  };
})();
