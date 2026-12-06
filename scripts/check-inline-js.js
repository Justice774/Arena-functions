'use strict';
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('public/index.html', 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=/.test(attrs));

if (scripts.length === 0) throw new Error('No inline scripts found in public/index.html');

for (let i = 0; i < scripts.length; i++) {
  new vm.Script(scripts[i][2], { filename: 'public/index.html:inline-script-' + (i + 1) });
}
console.log('Syntax OK: ' + scripts.length + ' inline scripts in public/index.html');
