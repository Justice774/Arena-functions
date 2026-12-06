(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const { ARENA, FIGHTER_HEIGHT, clamp } = options;
    const blocks = () => options.blocks;
    const walls = () => options.walls;
    if (!Array.isArray(options.blocks) || !Array.isArray(options.walls) ||
        !Number.isFinite(ARENA) || !Number.isFinite(FIGHTER_HEIGHT) ||
        typeof clamp !== 'function') {
      throw new TypeError('Arena geometry requires blocks, walls, arena size, fighter height and clamp');
    }

    function groundAt(x,z,r,y) {
      let g=0;
      for(const b of blocks()) if(x+r>b.x0&&x-r<b.x1&&z+r>b.z0&&z-r<b.z1&&b.h<=y+.35) g=Math.max(g,b.h);
      return g;
    }
    function blocked(x,z,y,r=.55) {
      for(const b of blocks()) if(b.h>y+.35&&x+r>b.x0&&x-r<b.x1&&z+r>b.z0&&z-r<b.z1) return true;
      for(const w of walls()){
        const dx=x-w.x,dz=z-w.z,baseY=Number.isFinite(w.baseY)?w.baseY:Math.max(0,w.h-2.6);
        if(Math.abs(dx*w.nx+dz*w.nz)<r+.25&&Math.abs(-dx*w.nz+dz*w.nx)<w.half&&y<w.h&&y+FIGHTER_HEIGHT>baseY) return true;
      }
      return false;
    }
    function sweepMove(x,z,dx,dz,y,r=.55,yEnd=y) {
      if(yEnd===y&&blocked(x,z,y,r)) return {
        x:clamp(x+dx,-ARENA+.6,ARENA-.6),y,z:clamp(z+dz,-ARENA+.6,ARENA-.6)
      };
      const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.2));
      let px=x,pz=z,py=y;
      for(let i=1;i<=steps;i++){
        const ty=y+(yEnd-y)*i/steps;
        const nx=clamp(x+dx*i/steps,-ARENA+.6,ARENA-.6);
        const nz=clamp(z+dz*i/steps,-ARENA+.6,ARENA-.6);
        const beforeX=px,beforeZ=pz;
        if(!blocked(nx,pz,ty,r)) px=nx;
        if(!blocked(px,nz,ty,r)) pz=nz;
        py=ty;
        if(px===beforeX&&pz===beforeZ&&yEnd===y) break;
      }
      return {x:px,y:py,z:pz};
    }
    const solidAt=(x,y,z,_owner)=>blocks().some(b=>x>b.x0&&x<b.x1&&z>b.z0&&z<b.z1&&y<b.h)||
      walls().some(w=>{const baseY=Number.isFinite(w.baseY)?w.baseY:Math.max(0,w.h-2.6);
        return y>=baseY&&y<w.h&&Math.abs((x-w.x)*w.nx+(z-w.z)*w.nz)<.35&&Math.abs(-(x-w.x)*w.nz+(z-w.z)*w.nx)<w.half;
      });
    function sees(a,b) {
      for(let i=1;i<20;i++){const t=i/20;
        if(solidAt(a.x+(b.x-a.x)*t,a.y+1+(b.y-a.y)*t,a.z+(b.z-a.z)*t,a)) return false;}
      return true;
    }
    function wallBlocksSegment(a,b) {
      for(let i=1;i<20;i++){
        const t=i/20,x=a.x+(b.x-a.x)*t,y=a.y+1+(b.y-a.y)*t,z=a.z+(b.z-a.z)*t;
        for(const w of walls()){
          const baseY=Number.isFinite(w.baseY)?w.baseY:Math.max(0,w.h-2.6),dx=x-w.x,dz=z-w.z;
          if(y>=baseY&&y<w.h&&Math.abs(dx*w.nx+dz*w.nz)<.35&&Math.abs(-dx*w.nz+dz*w.nx)<w.half) return true;
        }
      }
      return false;
    }
    function solidBlocksSegment(a,b) {
      if(!a||!b||![a.x,a.y,a.z,b.x,b.y,b.z].every(Number.isFinite)) return true;
      const minX=Math.min(a.x,b.x),maxX=Math.max(a.x,b.x),
            minZ=Math.min(a.z,b.z),maxZ=Math.max(a.z,b.z),
            minY=Math.min(a.y,b.y)+1,maxY=Math.max(a.y,b.y)+1;
      let possible=false;
      for(const block of blocks()){
        if(maxX>block.x0&&minX<block.x1&&maxZ>block.z0&&minZ<block.z1&&minY<block.h){possible=true;break;}
      }
      if(!possible) for(const wall of walls()){
        const baseY=Number.isFinite(wall.baseY)?wall.baseY:Math.max(0,wall.h-2.6);
        const halfX=wall.half*Math.abs(wall.nz)+.35*Math.abs(wall.nx);
        const halfZ=wall.half*Math.abs(wall.nx)+.35*Math.abs(wall.nz);
        if(maxY>=baseY&&minY<wall.h&&maxX>wall.x-halfX&&minX<wall.x+halfX&&
           maxZ>wall.z-halfZ&&minZ<wall.z+halfZ){possible=true;break;}
      }
      if(!possible) return false;
      const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
      const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy,dz)/.25));
      for(let i=1;i<steps;i++){
        const t=i/steps;
        if(solidAt(a.x+dx*t,a.y+dy*t+1,a.z+dz*t)) return true;
      }
      return false;
    }

    return Object.freeze({ groundAt, blocked, sweepMove, solidAt, sees, wallBlocksSegment, solidBlocksSegment });
  }

  return Object.freeze({ create });
});
