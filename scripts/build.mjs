import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
export function renderApp(){
  const examples=JSON.parse(read('data/examples.json'));
  if(examples.schemaVersion!==2||!Array.isArray(examples.items)||!Array.isArray(examples.workflows))throw new Error('Invalid examples');
  const font=fs.readFileSync(path.join(root,'assets/fonts/editorial-serif.woff2')).toString('base64');
  const fontLicense=read('assets/fonts/OFL-ChillJinshuSong.txt');
  const face=`/* Display font derived from ChillJinshuSong Medium 1.700.\n${fontLicense}\n*/\n@font-face{font-family:PromptChestEditorialSerif;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:500;font-style:normal;font-display:swap}`;
  const styles=read('src/styles.css').replace('/*__TITLE_FONT__*/',()=>face)+'\n'+read('src/compare.css');
  const parts={STYLES:styles,SEED:JSON.stringify(examples).replace(/</g,'\\u003c'),SCRIPT:read('src/app.js').replace(/^'use strict';\s*/,''),VERSION:read('VERSION').trim()};
  let html=read('src/app.template.html');
  for(const [key,value] of Object.entries(parts))html=html.replaceAll(`/*__${key}__*/`,()=>value);
  if(/\/\*__[A-Z]+__\*\//.test(html))throw new Error('Unresolved build marker');
  return html;
}
if(path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
if(process.argv.includes('--check')){
  if(read('app.html')!==renderApp())throw new Error('app.html is stale. Run node scripts/build.mjs');
  console.log('Generated app.html matches source.');
}else{
  fs.writeFileSync(path.join(root,'app.html'),renderApp(),'utf8');
  console.log('Built self-contained app.html. No runtime dependencies.');
}
}
