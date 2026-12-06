(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaWorld = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function createBlocks(arenaSize) {
    if (!Number.isFinite(arenaSize) || arenaSize < 8 || arenaSize > 100) {
      throw new RangeError('Arena size must be between 8 and 100');
    }
    const blocks = [];
    function add(x,z,width,depth,height,color=0x39447a) {
      blocks.push({
        x0:x-width/2, x1:x+width/2,
        z0:z-depth/2, z1:z+depth/2,
        h:height, color
      });
    }
    add(0,0,9,9,1.2);
    add(0,0,5,5,2.4);
    for(const side of [-1,1]) {
      add(13*side,13*side,6,6,1.4);
      add(13*side,-13*side,6,6,2.6);
      add(13*side,-7.8*side,3,3,1.3);
      add(11*side,0,1.5,7,3.2,0x52408a);
      add(0,13*side,7,1.5,3.2,0x52408a);
    }
    for(const side of [-1,1]) {
      add(0,(arenaSize+.5)*side,arenaSize*2+2,1,1.8,0x2a3260);
      add((arenaSize+.5)*side,0,1,arenaSize*2,1.8,0x2a3260);
    }
    return blocks;
  }

  return Object.freeze({ createBlocks });
});
