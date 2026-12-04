import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=fs.readFileSync(path.join(root,'src/app.js'),'utf8');
const examples=JSON.parse(fs.readFileSync(path.join(root,'data/examples.json'),'utf8'));
// Compile complete function declarations from the real application, including
// regex literals and template strings. Never maintain a second implementation.
function declaration(name){
  const start=source.indexOf(`function ${name}(`);
  assert.notEqual(start,-1,`Missing function: ${name}`);
  for(let end=source.indexOf('}',start);end!==-1;end=source.indexOf('}',end+1)){
    const candidate=source.slice(start,end+1);
    try{new vm.Script(`(${candidate})`);return candidate;}catch{}
  }
  throw new Error(`Incomplete function: ${name}`);
}
const context=vm.createContext({baked:structuredClone(examples),PLATFORM:{codex:'Codex'},clone:structuredClone,uid:randomUUID,readValues:Object.create(null)});
vm.runInContext(source.match(/^const esc =.*$/m)[0],context);
for(const name of ['uniqueTags','tagsArray','migrateRecordMetadata','normalize','variables','substitute','compileSearch','searchMatches','mergeRecordKey','repairMergeIds','validateMergeArchive','mergeArchives','markdown','compareSequence','alignCompareLines','compareTextRows','matchCompareSteps'])vm.runInContext(declaration(name),context);
const plain=value=>JSON.parse(JSON.stringify(value));
const archive=()=>structuredClone(examples);

test('variables normalize whitespace, deduplicate, and keep unfilled placeholders',()=>{
  assert.deepEqual(plain(context.variables('{{ 名称 }} / {{名称}} / {{正文}}')),['名称','正文']);
  context.readValues['名称']='词匣';
  assert.equal(context.substitute('{{ 名称 }}：{{正文}}'),'词匣：{{正文}}');
  assert.equal(context.substitute('{{未知}}'),'{{未知}}');
});
test('boolean search honors NOT, AND, OR and quoted phrases',()=>{
  const q=context.compileSearch('(会议 OR 通知) NOT 归档');
  assert.equal(q.error,'');assert.equal(context.searchMatches(q.ast,'会议纪要'),true);assert.equal(context.searchMatches(q.ast,'通知 归档'),false);
  assert.equal(context.searchMatches(context.compileSearch('a OR b AND c').ast,'a'),true);
  assert.equal(context.searchMatches(context.compileSearch('"活动通知"').ast,'活动通知模板'),true);
});
test('malformed and excessive search expressions return useful errors',()=>{
  for(const q of ['会议 AND','(会议','"会议','()','会议 )','x'.repeat(4097)])assert.ok(context.compileSearch(q).error,q);
});
test('normalization refuses future schemas and duplicate IDs without mutating input',()=>{
  const data=archive(),before=JSON.stringify(data);context.normalize(data);assert.equal(JSON.stringify(data),before);
  assert.throws(()=>context.normalize({...data,schemaVersion:99}),/较新版本/);
  data.items[1].id=data.items[0].id;assert.throws(()=>context.normalize(data),/ID 重复/);
});
test('normalization retains a portable library identity',()=>{
  const previous=context.baked.libraryId;
  context.baked.libraryId='portable-test-library';
  assert.equal(context.normalize(archive()).libraryId,'portable-test-library');
  context.baked.libraryId=previous;
  assert.match(source,/baked\.libraryId=raw\.libraryId;\s*data=normalize\(raw\)/);
});
test('legacy metadata is migrated into notes and retained as readable text',()=>{
  const data=archive();data.items[0].rationale='为什么这样写';data.items[0].status='ready';
  const next=context.normalize(data);assert.match(next.items[0].notes,/为什么这样写/);assert.match(next.items[0].notes,/可用/);assert.equal(next.items[0].rationale,undefined);
});
test('merge deduplicates only identical content, keeping latest counters',()=>{
  const current=archive(),incoming=archive();incoming.items[0].usageCount=12;incoming.items[0].updatedAt+=1000;
  const result=context.mergeArchives(current,[incoming]);assert.equal(result.next.items.length,current.items.length);assert.equal(result.next.items[0].usageCount,12);
  assert.equal(result.removed,current.items.length+current.workflows.length);
});
test('merge preserves different text and repairs colliding card and step IDs',()=>{
  const current=archive(),incoming=archive();incoming.items[0].content+='\n新增约束';incoming.workflows[0].steps[0].content+='\n新增要求';
  const before=JSON.stringify(current),result=context.mergeArchives(current,[incoming]);
  assert.equal(result.next.items.length,current.items.length+1);assert.equal(result.next.workflows.length,current.workflows.length+1);assert.ok(result.remapped>=3);
  const ids=[...result.next.items,...result.next.workflows.flatMap(w=>[w,...w.steps])].map(x=>x.id);assert.equal(new Set(ids).size,ids.length);assert.equal(JSON.stringify(current),before);
});
test('invalid merge is atomic and does not modify current or valid imports',()=>{
  const current=archive(),valid=archive(),bad=archive();bad.items[0].content=123;
  const before=JSON.stringify([current,valid,bad]);assert.throws(()=>context.mergeArchives(current,[valid,bad]));assert.equal(JSON.stringify([current,valid,bad]),before);
});
test('markdown escapes scripts, HTML and event attributes',()=>{
  const html=context.markdown('<img src=x onerror=alert(1)>\n<script>alert(1)</script>\n\n**重点** {{输入}}');
  assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));assert.match(html,/&lt;script&gt;/);assert.match(html,/<strong>重点<\/strong>/);
});
test('diff escapes untrusted text and identifies changed lines',()=>{
  const diff=context.compareTextRows('原文\n<script>x</script>','新文\n<script>y</script>');
  assert.ok(diff.rows.some(x=>x.changed));assert.ok(diff.rows.every(x=>!x.left.includes('<script>')&&!x.right.includes('<script>')));
});
test('workflow step comparison keeps identity across reordering',()=>{
  const steps=archive().workflows[0].steps;
  const rows=plain(context.matchCompareSteps(steps,[steps[1],steps[0]]));
  assert.equal(rows.length,2);assert.ok(rows.some(row=>row.moved));
  assert.ok(rows.every(row=>steps[row.left].id===[steps[1],steps[0]][row.right].id));
});
