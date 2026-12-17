(() => {
  'use strict';
  const game = document.getElementById('game');
  const gold = '#eab537';
  const blood = ['#751616','#a3211c','#c73327'];
  const duration = 1140;
  const melts = [];
  const limbs = [[1,2,3,4],[4,5,6],[4,7,8],[1,9,10],[1,11,12]];
  let layer, context;

  function drawMelt({foot, size, center, particles, start}, now) {
    const elapsed = now-start;
    const x = center*layer.width;
    const floor = (1-foot)*layer.height;
    const scale = size*layer.height;

    context.save();
    context.translate(x,floor);
    context.scale(scale,scale);
    for (const particle of particles) {
      if (!particle.body && elapsed<particle.delay) continue;
      const age=Math.max(0,(elapsed-particle.delay)/1000);
      if (age>=particle.life) continue;
      const y=particle.y+particle.vy*age+3.7*age*age;
      if (y>.24) continue;
      context.globalAlpha=Math.min(1,(particle.life-age)*7,(.24-y)*8);
      context.fillStyle=particle.color;
      context.beginPath();
      context.arc(particle.x+particle.vx*age,y,particle.radius,0,2*Math.PI);
      context.fill();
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

  function scatter(x,y,radius) {
    const angle=Math.random()*2*Math.PI;
    const distance=radius*Math.sqrt(Math.random());
    return [x+Math.cos(angle)*distance,y+Math.sin(angle)*distance];
  }

  function bodyParticles(pose) {
    const dots=Array.from({length:82},()=>scatter(...pose[0],.145));
    const segments=[];
    for (const [i,limb] of limbs.entries()) {
      const radius=i===0 ? .088 : .058;
      for (let j=1;j<limb.length;j++) {
        const from=pose[limb[j-1]], to=pose[limb[j]];
        if (!from || !to) continue;
        const dx=to[0]-from[0], dy=to[1]-from[1];
        const area=Math.hypot(dx,dy)*radius;
        if (area>0) segments.push({from,dx,dy,radius,area});
      }
    }
    const totalArea=segments.reduce((sum,segment)=>sum+segment.area,0);
    for (const {from,dx,dy,radius,area} of segments) {
      const count=Math.round(388*area/totalArea);
      for (let i=0;i<count;i++) {
        const t=(i+Math.random())/count;
        dots.push(scatter(from[0]+dx*t,from[1]+dy*t,radius));
      }
    }
    return dots.map(([x,y])=>({
      body:true,x,y,color:gold,radius:.011+Math.random()*.014,
      delay:35+Math.min(120,-y*105)+Math.random()*150,
      vx:(Math.random()-.5)*.66,vy:Math.random()*.28,
      life:.43+Math.random()*.25
    }));
  }

  window.clearGoldMelts = () => { melts.length = 0; };
  window.meltArcher = (points,impact) => {
    const [x,y] = points[4];
    const [headX,headY] = points[0];
    const size = Math.max(10,Math.hypot(headX-x,headY-y)*2.2);
    const floor = Math.min(...points.filter(Boolean).map(p=>p[1]))-size*.055;
    const normalize = p => p && [(p[0]-x)/size,(floor-p[1])/size];
    const pose = points.map(normalize);
    const origin = normalize(impact) || pose[4];
    const particles = bodyParticles(pose);
    for (let i=0;i<92;i++) {
      const [x,y]=scatter(...origin,.065);
      particles.push({
        x,y,color:blood[i%blood.length],radius:.009+Math.random()*.014,
        delay:Math.random()*105,vx:(Math.random()-.5)*2.45,
        vy:.45-Math.random()*1.7,life:.27+Math.random()*.37
      });
    }
    melts.push({foot:floor/game.height,size:size/game.height,center:x/game.width,particles,start:performance.now()});
    if (layer) return;
    layer = document.createElement('canvas');
    layer.className = 'gold-melt';
    layer.setAttribute('aria-hidden','true');
    document.body.append(layer);
    context = layer.getContext('2d');
    requestAnimationFrame(frame);
  };
})();
