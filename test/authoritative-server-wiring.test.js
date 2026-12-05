'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

test('server exposes isolated v2 endpoint without removing legacy relay', () => {
  assert.match(server, /\['\/ws', '\/ws\/v2'\]/);
  assert.match(server, /safePathname\(req\.url\) === '\/ws\/v2'/);
  assert.match(server, /authoritativeTransport\.handle\(ws\)/);
  assert.match(server, /performance\.now\(\)/);
  assert.match(server, /authoritativeTransport\.advance\(elapsedSeconds, Date\.now\(\)\)/);
  assert.match(server, /msg\.type === 'presence'/);
});
