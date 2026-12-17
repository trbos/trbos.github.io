(() => {
  'use strict';
  const game = document.getElementById('game');
  const gold = '#eab537';
  const melts = [];
  const limbs = [[1,2,3,4],[4,5,6],[4,7,8],[1,9,10],[1,11,12]];
  let layer, context;

  function drawMelt({pose, foot, size, center, flecks, start}, now) {
    const elapsed = now-start;
    const melt = Math.max(0,Math.min(1,(elapsed-100)/730));
    const x = center*layer.width;
    const ground = (1-foot)*layer.height;
    const scale = size*layer.height;
    context.fillStyle = context.strokeStyle = gold;
    if (melt<1) {
      context.save();
      context.translate(x,ground);
      context.scale(scale,scale*(1-melt*.91));
      context.globalAlpha=1-melt*melt;
      context.lineCap = context.lineJoin = 'round';
      for (const [i, limb] of limbs.entries()) {
        const points = limb.map(part=>pose[part]);
        if (points.some(p=>!p)) continue;
        context.lineWidth = i===0 ? .20 : .13;
        context.beginPath();
        context.moveTo(...points[0]);
        for (const point of points.slice(1)) context.lineTo(...point);
        context.stroke();
      }
      context.beginPath();
      context.arc(...pose[0],.145,0,2*Math.PI);
      context.fill();
      context.restore();
    }
    const palette=['#9d5b13','#efad27','#ffd76c'];
    for (const particle of flecks) {
      const age=(elapsed-particle.delay)/1000;
      if (age<0 || age>.78) continue;
      const dx=particle.x+particle.vx*age;
      const dy=Math.min(.025,particle.y+particle.vy*age+3.1*age*age);
      const radius=particle.size*(1-age*.85)*scale;
      context.save();
      context.translate(x+dx*scale,ground+dy*scale);
      context.rotate(particle.spin*age);
      context.globalAlpha=Math.min(1,(.78-age)*6);
      context.fillStyle=palette[particle.color];
      context.fillRect(-radius*.5,-radius*.5,radius,radius*.57);
      context.restore();
    }
  }

  function frame(now) {
    while (melts.length && now-melts[0].start>=1190) melts.shift();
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
  window.meltArcher = points => {
    const [x,y] = points[4];
    const [headX,headY] = points[0];
    const size = Math.max(10,Math.hypot(headX-x,headY-y)*2.2);
    const floor = Math.min(...points.filter(Boolean).map(p=>p[1]))-size*.055;
    const pose = points.map(p=>p && [(p[0]-x)/size,(floor-p[1])/size]);
    const flecks=pose.filter(Boolean).flatMap(([px,py],joint)=>Array.from({length:4},(_,i)=>({
      x:px+(Math.random()-.5)*.1,y:py+(Math.random()-.5)*.06,
      vx:(Math.random()-.5)*1.25,vy:Math.random()*.3-.82,
      delay:75+joint*17+i*28,size:.032+Math.random()*.066,
      spin:(Math.random()-.5)*11,color:(joint+i)%3
    })));
    if (melts.length>=8) melts.shift();
    melts.push({pose,foot:floor/game.height,size:size/game.height,center:x/game.width,flecks,start:performance.now()});
    if (layer) return;
    layer = document.createElement('canvas');
    layer.className = 'gold-melt';
    layer.setAttribute('aria-hidden','true');
    document.body.append(layer);
    context = layer.getContext('2d');
    requestAnimationFrame(frame);
  };
})();
