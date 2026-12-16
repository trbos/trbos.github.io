(() => {
  'use strict';
  const game = document.getElementById('game');
  const gold = '#eab537';
  const melts = [];
  const limbs = [[1,2,3,4],[4,5,6],[4,7,8],[1,9,10],[1,11,12]];
  let layer, context, buttons;

  window.renderGodArrowPicker = (mode, grants, selected) => {
    if (!buttons && !grants.some(Boolean)) return;
    if (!buttons) {
      buttons = [0,1].map(seat => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'god-arrow-picker';
        button.addEventListener('click', () => {
          window.toggleGodArrow(seat);
          game.focus({preventScroll:true});
        });
        document.body.append(button);
        return button;
      });
    }
    buttons.forEach((button,seat) => {
      button.hidden = !grants[seat] || (mode==='single' && seat===1);
      button.dataset.seat = seat;
      button.dataset.mode = mode;
      button.textContent = mode==='single' ? 'God Arrow' : 'P'+(seat+1)+' God Arrow';
      button.setAttribute('aria-pressed',String(selected[seat]));
    });
  };

  function drawMelt({pose, foot, size, center, start}, now) {
    const elapsed = now-start;
    const melt = Math.max(0,Math.min(1,(elapsed-160)/610));
    const x = center*layer.width;
    const ground = (1-foot)*layer.height;
    const scale = size*layer.height;
    context.fillStyle = context.strokeStyle = gold;
    if (melt<1) {
      context.save();
      context.translate(x,ground);
      context.scale(scale,scale*(1-melt));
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
  }

  function frame(now) {
    while (melts.length && now-melts[0].start>=770) melts.shift();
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
    melts.push({pose,foot:floor/game.height,size:size/game.height,center:x/game.width,start:performance.now()});
    if (layer) return;
    layer = document.createElement('canvas');
    layer.className = 'gold-melt';
    layer.setAttribute('aria-hidden','true');
    document.body.append(layer);
    context = layer.getContext('2d');
    requestAnimationFrame(frame);
  };
})();
