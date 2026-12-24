import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const files = [
  'manifest.json', 'background.js', 'api.js', 'config.js', 'capture.js',
  'content.js', 'format.js', 'settings.html', 'settings.js', 'settings.css',
  'icons/16.png', 'icons/32.png', 'icons/48.png', 'icons/128.png'
];
const zip = resolve('dist/web_translation.zip');
const staging = resolve('dist/web_translation.' + process.pid + '.zip');
mkdirSync('dist',{recursive:true});
try {
  execFileSync('zip', ['-q','-X',staging,...files], {cwd:'extension'});
  renameSync(staging,zip);
  console.log(zip);
} finally {
  rmSync(staging,{force:true});
}
