import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {renderApp} from '../scripts/build.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/^\uFEFF/,'');
test('generated HTML is current, self-contained, with safe embedded examples',()=>{
  const html=read('app.html');assert.equal(html,renderApp());assert.ok(!html.includes('/*__'));
  assert.ok(!/<script[^>]+src=|<link[^>]+rel=["']stylesheet/i.test(html));
  const seed=JSON.parse(html.match(/<script type="application\/json" id="seed">([\s\S]*?)<\/script>/)[1]);
  assert.equal(seed.items.length,6);assert.equal(seed.workflows.length,2);
  assert.ok(!html.includes('window.CHEST_DESKTOP='));
});
test('footer entry points expose the documented dialogs',()=>{
  const html=read('app.html');
  for(const [id,label] of [['clearCopyCounts','Clear ↗'],['openData','Backup ↗'],['quitDesktop','Exit ↗'],['quickBackup','Save ↗']])assert.match(html,new RegExp(`id="${id}"[^>]*>${label}`));
  assert.match(html,/<dialog id="clearDialog"[\s\S]*?id="sharePackage"[\s\S]*?<\/dialog>/);
  assert.match(html,/<dialog id="saveDialog"[\s\S]*?id="exportHtmlButton"[\s\S]*?id="exportZip"[\s\S]*?<\/dialog>/);
  assert.match(html,/<dialog id="dataDialog"[\s\S]*?id="exportJson"[\s\S]*?id="importJson"[\s\S]*?id="mergeData"[\s\S]*?<\/dialog>/);
});
test('type is not scaled down and body uses readable typography',()=>{
  const css=read('src/styles.css')+read('src/compare.css');assert.ok(!/zoom\s*:/.test(css));assert.ok(!/font-family:[^;}]+!important/.test(css));
  assert.match(css,/font:1rem\/1\.75 var\(--sans\)/);assert.match(css,/prefers-reduced-motion/);
});
test('chosen title font and its license survive standalone HTML export',()=>{
  const html=read('app.html');
  const encoded=html.match(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/)?.[1];
  assert.ok(encoded,'The title font must be embedded, not fetched from a server');
  const bytes=fs.readFileSync(path.join(root,'assets/fonts/editorial-serif.woff2'));
  assert.deepEqual(Buffer.from(encoded,'base64'),bytes);
  assert.match(html,/font-family:PromptChestEditorialSerif/);
  assert.match(html,/SIL OPEN FONT LICENSE Version 1\.1/);
  const source=JSON.parse(read('assets/fonts/font-source.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),source.subsetSha256);
  assert.equal(source.originalFamily,'ChillJinshuSong Medium');
});
test('release allowlist excludes private data and includes all required inputs',()=>{
  const files=JSON.parse(read('release-files.json'));assert.equal(new Set(files).size,files.length);
  for(const file of files){assert.ok(!/(^|[/\\])(prompts\.json|backups|\.runtime|\.git)([/\\]|$)/.test(file));assert.ok(!file.includes('..'));assert.ok(fs.existsSync(path.join(root,file)),file);}
  for(const file of ['LICENSE','VERSION','启动词匣.cmd','app.html','data/examples.json'])assert.ok(files.includes(file));
});
