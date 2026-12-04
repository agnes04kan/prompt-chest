'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2);
const PLATFORM = {codex:'Codex',claude:'Claude',chatgpt:'ChatGPT',warrenq:'WarrenQ',gemini:'Gemini',cursor:'Cursor',copilot:'Copilot'};
const cleanDocument=document.documentElement.cloneNode(true);cleanDocument.querySelector('#desktop-bridge')?.remove();
const cleanHtml = '<!DOCTYPE html>\n' + cleanDocument.outerHTML;
const baked = JSON.parse($('#seed').textContent);
const DESKTOP=window.CHEST_DESKTOP;
const KEY = 'prompt-chest.v2:' + baked.libraryId+(DESKTOP?':'+DESKTOP.folder:'');
let diskRevision=0,diskState='loading',diskPending=null,diskWriting=false,diskFailure='';
const PREF_KEY = KEY + ':preferences';
let data, savedRevision = 0, memoryOnly = false, conflict = false, toastTimer;
let view = {type:'prompt',search:'',sort:'used',category:'',subcategory:''};
let sortSearch='';
function groupStateKey(category){return JSON.stringify([view.type,category]);}
function isGroupCollapsed(category){return (data.collapsedGroups||[]).includes(groupStateKey(category));}
function setGroupCollapsed(category,collapsed){
  const next=clone(data),keys=new Set(next.collapsedGroups||[]),key=groupStateKey(category);
  collapsed?keys.add(key):keys.delete(key);next.collapsedGroups=[...keys];
  return commit(next);
}
let edit = null, editBaseline = '', reading = null, readValues = Object.create(null), copiedSteps = new Set();
let lastFocused = new WeakMap();
let tagDraft=null;

function uniqueTags(values){
  const found = new Map();
  (values || []).forEach(v => { if(typeof v !== 'string') return; const t = v.normalize('NFKC').trim().replace(/^#+/,'').trim(); if(t && !found.has(t.toLowerCase())) found.set(t.toLowerCase(),t); });
  return [...found.values()];
}
function tagsArray(value){ return Array.isArray(value) ? value : (typeof value === 'string' ? [value] : []); }
function migrateRecordMetadata(record){
  const result={...record},parts=[],labels={draft:'未标记',ready:'可用',todo:'待完善'};
  for(const [key,label] of [['status','原维护状态'],['finalized','原定稿标记'],['finalizedAt','原定稿时间（毫秒时间戳）'],['reason','待完善说明'],['rationale','设计理念'],['description','用途说明'],['clarity','原自评评分'],['clarityBreakdown','原自评明细']]){
    if(!Object.prototype.hasOwnProperty.call(result,key))continue;
    const value=result[key];delete result[key];
    if(value===null||value===undefined||(typeof value==='string'&&!value.trim()))continue;
    let text=typeof value==='string'?value:JSON.stringify(value);
    if(key==='status')text=labels[text]||text;
    parts.push('【'+label+'】\n'+text);
  }
  if(parts.length){const previous=typeof result.notes==='string'?result.notes:result.notes===undefined?'':JSON.stringify(result.notes);result.notes=(previous?previous+'\n\n':'')+parts.join('\n\n');}
  return result;
}
function normalize(raw){
  if(!raw || typeof raw !== 'object' || !Array.isArray(raw.items) || (raw.workflows !== undefined && !Array.isArray(raw.workflows))) throw new Error('需要包含 items 数组和可选的 workflows 数组');
  if(raw.schemaVersion && raw.schemaVersion > 2) throw new Error('这是较新版本的数据，请使用相应版本的词匣打开');
  const legacy = raw.schemaVersion !== 2, result = clone(raw), ids = new Set();
  const normalizeId = id => {const value = typeof id === 'string' && id ? id : uid(); if(ids.has(value)) throw new Error('收藏或步骤的 ID 重复，无法安全导入'); ids.add(value); return value;};
  const base = (x,kind) => {
    if(!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('收藏记录格式不正确');
    x=migrateRecordMetadata(x);
    let tags = tagsArray(x.tags);
    if(legacy) tags = tags.concat(tagsArray(x.platforms).map(p=>PLATFORM[p] || p),kind==='workflow' ? [x.l1,x.l2].filter(Boolean) : []);
    return {...x,id:normalizeId(x.id),tags:uniqueTags(tags),notes:typeof x.notes==='string'?x.notes:'',createdAt:Number(x.createdAt)||Date.now(),updatedAt:Number(x.updatedAt)||Number(x.createdAt)||Date.now(),usageCount:Math.max(0,Number(x.usageCount)||0),lastUsedAt:Number(x.lastUsedAt)||null};
  };
  result.items = raw.items.map(x=>{
    if(typeof x?.content!=='string' || (x.title!==undefined && typeof x.title!=='string')) throw new Error('Entry 的标题或正文格式不正确');
    return {...base(x,'prompt'),title:x.title || x.content.trim().split('\n')[0].slice(0,80) || '未命名 Entry'};
  });
  result.workflows = (raw.workflows || []).map(x=>{
    if(typeof x?.name!=='string' || !Array.isArray(x.steps)) throw new Error('Workflow名称或步骤格式不正确');
    return {...base(x,'workflow'),steps:x.steps.map(s=>{
      if(!s || typeof s.content!=='string' || (s.title!==undefined && typeof s.title!=='string')) throw new Error('Workflow步骤格式不正确');
      return {...s,id:normalizeId(s.id),title:s.title||'',content:s.content};
    })};
  });
  // A shared vocabulary avoids visually identical tags with different casing.
  const vocabulary = new Map();
  [...result.items,...result.workflows].forEach(x=>{x.tags=x.tags.map(t=>{const k=t.toLowerCase();if(!vocabulary.has(k)) vocabulary.set(k,t);return vocabulary.get(k);});});
  result.highlightedTags=uniqueTags(tagsArray(raw.highlightedTags)).map(t=>vocabulary.get(t.toLowerCase())).filter(Boolean);
  result.collapsedGroups=Array.isArray(raw.collapsedGroups)?[...new Set(raw.collapsedGroups.filter(key=>{
    if(typeof key!=='string')return false;
    try{const value=JSON.parse(key);return Array.isArray(value)&&value.length===2&&['prompt','workflow'].includes(value[0])&&typeof value[1]==='string';}catch(e){return false;}
  }))]:[];
  result.schemaVersion=2;
  result.libraryId=baked.libraryId;
  result.savedAt=Number(raw.savedAt)||0;
  return result;
}
function announce(message){$('#notice').hidden=!message;$('#notice').textContent=message;}
function toast(message,error=false,duration=error?6500:2800,raised=false){clearTimeout(toastTimer);$('#toast').hidden=false;$('#toast').className='toast'+(error?' error':'')+(raised?' toast-raised':'');$('#toast').textContent=message;toastTimer=setTimeout(()=>$('#toast').hidden=true,duration);}
function dateLabel(ts){return ts ? new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(ts) : '尚未记录';}
function ago(ts){const days=Math.floor((Date.now()-ts)/86400000);return days<0?'刚刚':days===0?'今天':days===1?'昨天':days<30?days+' 天前':new Date(ts).toLocaleDateString('zh-CN');}
function saveLabel(){
  if(DESKTOP)return diskState==='saved'?'已自动保存到文件':diskState==='saving'?'正在写入文件…':diskState==='error'?'未写入文件 · 请重试或导出 HTML':'正在读取本地存档…';
  if(memoryOnly)return '尚未保存，请立即导出 HTML';
  return data.savedAt>baked.savedAt ? '修改已存于此浏览器 · 请导出 HTML 留档' : '已载入 HTML 内的存档';
}

function updateSaveStatus(){const label=saveLabel();$('#saveStatus').textContent=label;$('.save-meta').classList.toggle('error',DESKTOP?diskState==='error':memoryOnly);if($('#retryDisk'))$('#retryDisk').hidden=!DESKTOP||diskState!=='error';}
function readStored(){const raw=localStorage.getItem(KEY);return raw ? normalize(JSON.parse(raw)) : null;}
function load(){
  const embedded=normalize(baked);data=embedded;
  try{const stored=readStored();if(stored){savedRevision=stored.savedAt;if(stored.savedAt>=embedded.savedAt)data=stored;}}
  catch(e){announce('未能读取浏览器保存的数据，已显示文件内的备份。原存储不会在读取时被覆盖。可先通过 Save 下载 HTML，再通过 Backup 恢复 JSON。');}
  try{const prefs=JSON.parse(localStorage.getItem(PREF_KEY)||'{}');if(['prompt','workflow'].includes(prefs.type))view.type=prefs.type;}
  catch(e){}
  updateSaveStatus();
}
function commit(next){
  if(DESKTOP&&diskState==='loading'){toast('存档尚未读取，请稍候。',true);return false;}
  if(conflict){toast('另一个页面已更新收藏。请先导出当前数据，再重新打开页面。',true);return false;}
  try{const stored=readStored();if(stored && stored.savedAt!==savedRevision && stored.savedAt>data.savedAt){conflict=true;announce('另一个页面更新了收藏。为避免覆盖，请先导出当前数据，再重新打开页面。');return false;}}
  catch(e){}
  next.savedAt=Math.max(Date.now(),data.savedAt+1,savedRevision+1);next.schemaVersion=2;next.libraryId=baked.libraryId;
  data=next;
  try{localStorage.setItem(KEY,JSON.stringify(data));savedRevision=data.savedAt;memoryOnly=false;}
  catch(e){memoryOnly=true;announce('浏览器暂时无法保存。修改仍在当前页面中，请通过 Save 下载 HTML 保留后再关闭。');}
  if(DESKTOP){diskPending=clone(data);diskState='saving';flushDisk();}
  updateSaveStatus();render();return true;
}
function rememberView(){try{localStorage.setItem(PREF_KEY,JSON.stringify({type:view.type,layoutVersion:4}));}catch(e){}}
function entries(){return [...data.items.map(x=>({kind:'prompt',item:x})),...data.workflows.map(x=>({kind:'workflow',item:x}))];}
function lookup(kind,id){return (kind==='prompt'?data.items:data.workflows).find(x=>x.id===id);}
function titleOf(kind,item){return kind==='prompt'?item.title:item.name;}
function plain(text){return String(text||'').replace(/```[\s\S]*?```/g,' [代码] ').replace(/[#>*`_\[\]{}]/g,'').replace(/\s+/g,' ').trim();}
function searchFields(kind,item){return [item.tags||[],[titleOf(kind,item),...(item.steps||[]).map(step=>step.title)],[item.l2],[categoryOf(item)],[item.content,...(item.steps||[]).map(step=>step.content)],[item.notes]].map(values=>values.filter(Boolean).map(value=>String(value).toLocaleLowerCase()));}
function searchable(kind,item){return searchFields(kind,item).flat().join('\n');}
// Parse search text as data; never execute expressions supplied by the user.
function compileSearch(source){
  const tokens=[];let i=0;
  const fail=message=>{throw new Error(message);};
  try{
    if(source.length>4096)fail('搜索内容过长，请缩短到 4096 个字符以内。');
    while(i<source.length){
      if(/\s/.test(source[i])){i++;continue;}
      const ch=source[i],tokenStart=i;
      if('()（）'.includes(ch)){tokens.push({type:'(（'.includes(ch)?'(':')'});i++;}
      else if(ch==='"'){
        i++;let value='',closed=false;
        while(i<source.length){
          if(source[i]==='"'){i++;closed=true;break;}
          if(source[i]==='\\'&&i+1<source.length&&['"','\\'].includes(source[i+1])){value+=source[i+1];i+=2;}
          else value+=source[i++];
        }
        if(!closed)fail('双引号尚未闭合，请补上英文双引号。');
        if(!value.trim())fail('双引号内需要填写检索短语。');
        tokens.push({type:'term',value:value.toLocaleLowerCase(),raw:source.slice(tokenStart,i)});
      }else{
        const start=i;
        while(i<source.length&&!/[\s()（）"]/.test(source[i]))i++;
        const value=source.slice(start,i),upper=value.toUpperCase();
        tokens.push(['AND','OR','NOT'].includes(upper)?{type:upper}:{type:'term',value:value.toLocaleLowerCase(),raw:value});
      }
      if(tokens.length>256)fail('搜索条件过多，请简化表达式。');
    }
    let pos=0;
    const peek=()=>tokens[pos]?.type;
    function unary(depth){
      if(depth>48)fail('括号或 NOT 嵌套过深，请简化表达式。');
      if(peek()==='NOT'){pos++;return {type:'not',child:unary(depth+1)};}
      if(peek()==='('){
        pos++;if(peek()===')')fail('括号内需要填写检索条件。');
        const node=or(depth+1);
        if(peek()!==')')fail('缺少右括号。');
        pos++;return node;
      }
      if(peek()==='term')return tokens[pos++];
      if(!peek())fail('表达式尚未完整，请补充关键词或短语。');
      fail('“'+peek()+'”前缺少关键词或短语。');
    }
    function and(depth){
      let node=unary(depth);
      while(peek()==='AND'||['term','(','NOT'].includes(peek())){
        if(peek()==='AND')pos++;
        node={type:'and',left:node,right:unary(depth)};
      }
      return node;
    }
    function or(depth){
      let node=and(depth);
      while(peek()==='OR'){pos++;node={type:'or',left:node,right:and(depth)};}
      return node;
    }
    const ast=tokens.length?or(0):null;
    if(pos!==tokens.length)fail('多余的右括号，请检查括号是否成对。');
    const positive=new Set();
    function collect(node,negated=false){
      if(!node)return;
      if(node.type==='term'){if(!negated)positive.add(node.value);}
      else if(node.type==='not')collect(node.child,!negated);
      else{collect(node.left,negated);collect(node.right,negated);}
    }
    collect(ast);
    return {ast,words:[...positive],error:''};
  }catch(error){return {ast:null,words:[],error:error.message};}
}
function searchMatches(node,text){
  if(!node)return true;
  if(node.type==='term')return text.includes(node.value);
  if(node.type==='not')return !searchMatches(node.child,text);
  if(node.type==='and')return searchMatches(node.left,text)&&searchMatches(node.right,text);
  return searchMatches(node.left,text)||searchMatches(node.right,text);
}
let searchCacheSource=null,searchCache;
function currentSearch(){if(searchCacheSource!==view.search){searchCacheSource=view.search;searchCache=compileSearch(view.search);}return searchCache;}
function queryWords(){return currentSearch().words;}
function categoryOf(item){return item.l1 || (data.wfL1Order||[]).find(t=>(item.tags||[]).includes(t)) || '';}
function relevance({kind,item},words=queryWords()){
  const fields=searchFields(kind,item),weights=[600,500,400,300,200,100];
  return words.reduce((sum,word)=>sum+Math.max(0,...fields.map((values,index)=>{
    const quality=Math.max(0,...values.map(text=>text===word?3:text.startsWith(word)?2:text.includes(word)?1:0));
    return quality?weights[index]+(quality-1)*10:0;
  })),0);
}
function filtered(){
  const query=currentSearch(),words=query.words;if(query.error)return [];
  return entries().filter(({kind,item})=>{
    if(kind!==view.type)return false;
    if(view.category && (view.category==='__uncategorized' ? !!categoryOf(item) : categoryOf(item)!==view.category))return false;
    if(view.subcategory && item.l2!==view.subcategory)return false;
    return searchMatches(query.ast,searchable(kind,item));
  }).sort((a,b)=>{
    if(view.sort==='relevance'&&words.length){const score=relevance(b)-relevance(a);if(score)return score;}

    const key={relevance:'updatedAt',updated:'updatedAt',created:'createdAt',used:'lastUsedAt',usage:'usageCount'}[view.sort];
    return ((b.item[key]||0)-(a.item[key]||0)) || titleOf(a.kind,a.item).localeCompare(titleOf(b.kind,b.item),'zh-CN');
  });
}

function allTags(){const counts=new Map();entries().forEach(({item})=>item.tags.forEach(t=>counts.set(t,(counts.get(t)||0)+1)));return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'zh-CN'));}
function highlightedSnippet(text,q){const s=plain(text),pos=s.toLocaleLowerCase().indexOf(q);if(pos<0)return esc(s.slice(0,100));const start=Math.max(0,pos-24);return (start?'…':'')+esc(s.slice(start,pos))+'<mark>'+esc(s.slice(pos,pos+q.length))+'</mark>'+esc(s.slice(pos+q.length,pos+q.length+64))+(pos+q.length+64<s.length?'…':'');}
// Read-only comparison keeps all selection, pairing and scroll state outside the archive.
const compareSelection={active:false,kind:null,ids:[]};let comparison=null,compareAlignFrame=0,compareScrollLock=false;
function refreshCompareSelection(){
  const state=compareSelection;
  if(state.active&&state.kind!==view.type){state.kind=view.type;state.ids=[];}
  state.ids=state.ids.filter(id=>lookup(state.kind,id));
  $('#compareToggle').setAttribute('aria-pressed',String(state.active));
  $('#compareSelection').hidden=!state.active;$('#collection').classList.toggle('compare-selecting',state.active);
  $('#compareSelectionStatus').textContent='已选择 '+state.ids.length+'/2';$('#compareStart').disabled=state.ids.length!==2;
  for(const card of $$('#collection .item')){
    const index=state.ids.indexOf(card.dataset.id),selected=state.active&&index>=0;
    card.classList.toggle('compare-selected',selected);card.dataset.compareOrder=selected?'✓ '+(index+1):'';
    if(state.active){card.tabIndex=0;card.setAttribute('aria-label',(selected?'已选择，点击取消：':'选择对比：')+titleOf(card.dataset.kind,lookup(card.dataset.kind,card.dataset.id)));}
    else{card.removeAttribute('tabindex');card.removeAttribute('aria-label');}
  }
}
function toggleCompareMode(active=!compareSelection.active){
  compareSelection.active=active;compareSelection.kind=view.type;compareSelection.ids=[];
  $$('#collection details[open]').forEach(el=>el.open=false);refreshCompareSelection();
}
function selectCompareCard(kind,id){
  if(!compareSelection.active||kind!==compareSelection.kind)return;
  const ids=compareSelection.ids,index=ids.indexOf(id);
  if(index>=0)ids.splice(index,1);else if(ids.length<2)ids.push(id);else{toast('已选择两条记录，请先取消一条。');return;}
  refreshCompareSelection();
}
function compareSequence(a,b,budget=500000){
  let start=0,ae=a.length,be=b.length;const ops=[];
  while(start<ae&&start<be&&a[start]===b[start]){ops.push(['equal',a[start]]);start++;}
  while(ae>start&&be>start&&a[ae-1]===b[be-1]){ae--;be--;}
  const n=ae-start,m=be-start;let coarse=false;
  if(n&&m&&n*m<=budget){
    const table=new Uint32Array((n+1)*(m+1)),width=m+1;
    for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)table[i*width+j]=a[start+i]===b[start+j]?1+table[(i+1)*width+j+1]:Math.max(table[(i+1)*width+j],table[i*width+j+1]);
    let i=0,j=0;while(i<n&&j<m){if(a[start+i]===b[start+j]){ops.push(['equal',a[start+i]]);i++;j++;}else if(table[(i+1)*width+j]>=table[i*width+j+1])ops.push(['remove',a[start+i++]]);else ops.push(['add',b[start+j++]]);}
    while(i<n)ops.push(['remove',a[start+i++]]);while(j<m)ops.push(['add',b[start+j++]]);
  }else{
    coarse=!!(n&&m);for(let i=start;i<ae;i++)ops.push(['remove',a[i]]);for(let j=start;j<be;j++)ops.push(['add',b[j]]);
  }
  for(let i=ae;i<a.length;i++)ops.push(['equal',a[i]]);
  return {ops,coarse};
}
function alignCompareLines(left,right){
  if(!left.length)return right.map(line=>[undefined,line]);
  if(!right.length)return left.map(line=>[line,undefined]);
  if(left.length===1&&right.length===1)return [[left[0],right[0]]];
  if(left.length*right.length>20000)return Array.from({length:Math.max(left.length,right.length)},(_,i)=>[left[i],right[i]]);
  const signature=line=>{
    const chars=Array.from(line.replace(/[\r\n]+$/,'')),sample=chars.length>640?[...chars.slice(0,512),...chars.slice(-128)]:chars;
    const tokens=new Map();for(let i=0;i<sample.length;i++){const token=sample[i]+(sample[i+1]||'');tokens.set(token,(tokens.get(token)||0)+1);}return {tokens,size:sample.length};
  };
  const a=left.map(signature),b=right.map(signature),n=a.length,m=b.length,width=m+1;
  const score=new Float64Array(n*m),table=new Float64Array((n+1)*(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--){
    let common=0;for(const [token,count] of a[i].tokens)common+=Math.min(count,b[j].tokens.get(token)||0);
    const similarity=a[i].size+b[j].size?2*common/(a[i].size+b[j].size):1;
    score[i*m+j]=Math.max(0,similarity-.2);
    table[i*width+j]=Math.max(table[(i+1)*width+j],table[i*width+j+1],score[i*m+j]+table[(i+1)*width+j+1]);
  }
  const rows=[];let i=0,j=0;
  while(i<n&&j<m){
    if(score[i*m+j]>0&&Math.abs(table[i*width+j]-score[i*m+j]-table[(i+1)*width+j+1])<1e-8){rows.push([left[i++],right[j++]]);}
    else if(table[(i+1)*width+j]>=table[i*width+j+1])rows.push([left[i++],undefined]);else rows.push([undefined,right[j++]]);
  }
  while(i<n)rows.push([left[i++],undefined]);while(j<m)rows.push([undefined,right[j++]]);
  return rows;
}
function compareTextRows(left,right){
  const lines=text=>text.match(/[^\n]*\n|[^\n]+$/g)||[];
  const result=compareSequence(lines(left),lines(right)),rows=[];let removed=[],added=[],ln=0,rn=0,coarse=result.coarse,remaining=2000000;
  const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
  const chars=text=>segmenter?[...segmenter.segment(text)].map(x=>x.segment):Array.from(text);
  const visible=text=>esc(text).replace(/\r\n|\n|\r/g,value=>'<span class="diff-eol" title="'+(value==='\r\n'?'CRLF':value==='\n'?'换行':'CR')+'">↵</span>');
  const flush=()=>{
    for(const [l,r] of alignCompareLines(removed,added)){
      let lh='',rh='';
      if(l!==undefined&&r!==undefined){
        const lc=chars(l),rc=chars(r),diff=compareSequence(lc,rc,Math.min(90000,remaining));remaining=Math.max(0,remaining-Math.min(lc.length*rc.length,90000));coarse ||= diff.coarse;
        let kind=null,chunk='';const emit=()=>{if(!chunk)return;const html=kind==='equal'?visible(chunk):'<mark class="diff-'+kind+'">'+visible(chunk)+'</mark>';if(kind!=='add')lh+=html;if(kind!=='remove')rh+=html;};
        for(const [next,text] of diff.ops){if(next!==kind){emit();chunk='';kind=next;}chunk+=text;}emit();
      }else{if(l!==undefined)lh='<mark class="diff-remove">'+visible(l)+'</mark>';if(r!==undefined)rh='<mark class="diff-add">'+visible(r)+'</mark>';}
      rows.push({left:lh,right:rh,ln:l===undefined?'':++ln,rn:r===undefined?'':++rn,changed:true});
    }removed=[];added=[];
  };
  for(const [kind,line] of result.ops){if(kind==='equal'){flush();rows.push({left:visible(line),right:visible(line),ln:++ln,rn:++rn,changed:false});}else(kind==='remove'?removed:added).push(line);}flush();
  return {rows,coarse};
}
function matchCompareSteps(left,right){
  const pairs=new Map(),used=new Set();
  for(const key of [s=>s.id,s=>s.content,s=>s.title]){
    const lm=new Map(),rm=new Map();
    left.forEach((s,i)=>{if(pairs.has(i))return;const value=key(s);if(!value)return;if(!lm.has(value))lm.set(value,[]);lm.get(value).push(i);});
    right.forEach((s,i)=>{if(used.has(i))return;const value=key(s);if(!value)return;if(!rm.has(value))rm.set(value,[]);rm.get(value).push(i);});
    for(const [value,indexes] of lm)if(indexes.length===1&&rm.get(value)?.length===1){pairs.set(indexes[0],rm.get(value)[0]);used.add(rm.get(value)[0]);}
  }
  const sequence=[...pairs.entries()].sort((a,b)=>a[0]-b[0]);
  // Longest increasing subsequence distinguishes reordering from inserted steps.
  const tails=[],tailIndexes=[],previous=[];
  sequence.forEach((pair,i)=>{let lo=0,hi=tails.length;while(lo<hi){const mid=(lo+hi)>>1;if(tails[mid]<pair[1])lo=mid+1;else hi=mid;}previous[i]=lo?tailIndexes[lo-1]:-1;tails[lo]=pair[1];tailIndexes[lo]=i;});
  const stable=new Set();for(let i=tailIndexes.at(-1);i!==undefined&&i>=0;i=previous[i])stable.add(sequence[i][0]);
  const rows=left.map((step,l)=>({left:l,right:pairs.has(l)?pairs.get(l):null,moved:pairs.has(l)&&!stable.has(l)}));
  right.forEach((step,r)=>{if(!used.has(r))rows.push({left:null,right:r,moved:false});});
  return rows;
}
function renderCompareMetadata(){
  const {kind,left,right}=comparison;
  const fields=[['名称',titleOf(kind,left),titleOf(kind,right)],['一级分类',categoryOf(left)||'',categoryOf(right)||''],['二级分类',left.l2||'',right.l2||''],['标签',JSON.stringify(left.tags||[]),JSON.stringify(right.tags||[])],['备注',left.notes||'',right.notes||'']];
  const changes=fields.filter(([,l,r])=>l!==r);
  $('#compareExtra').hidden=!changes.length;$('#compareExtra').open=false;
  $('#compareExtra').innerHTML='<summary>其他差异 · '+changes.length+'</summary>'+changes.map(([label,l,r])=>'<div class="compare-extra-grid"><div>'+esc(label)+'<div class="compare-extra-value changed-left">'+esc(l||'（空）')+'</div></div><div>'+esc(label)+'<div class="compare-extra-value changed-right">'+esc(r||'（空）')+'</div></div></div>').join('');
}
function openComparison(){
  if(compareSelection.ids.length!==2)return;
  const kind=compareSelection.kind,items=compareSelection.ids.map(id=>lookup(kind,id));if(items.some(x=>!x))return;
  const [left,right]=items.map(clone).sort((a,b)=>(Number(a.updatedAt)||0)-(Number(b.updatedAt)||0));
  comparison={kind,left,right,pairs:kind==='workflow'?matchCompareSteps(left.steps,right.steps):[],active:0};
  $('#compareKind').textContent=(kind==='workflow'?'WORKFLOW':'ENTRY')+' · 只读对比';
  for(const [side,item] of [['Left',left],['Right',right]]){
    $('#compare'+side+'Title').textContent=titleOf(kind,item);
    $('#compare'+side+'Date').textContent=(side==='Left'?'左侧':'右侧')+' · 更新于 '+dateLabel(item.updatedAt);
    const select=$('#compare'+side+'Step');select.hidden=kind!=='workflow';
    if(kind==='workflow')select.innerHTML='<option value="">无对应步骤</option>'+item.steps.map((s,i)=>'<option value="'+i+'">'+(i+1)+'. '+esc(s.title||'未命名步骤')+'</option>').join('');
  }
  $('#compareStepNav').hidden=kind!=='workflow';$('#compareSync').checked=true;
  renderCompareMetadata();renderCompareStepNav();showDialog('compareDialog');selectComparePair(0);
}
function renderCompareStepNav(){
  if(comparison.kind!=='workflow')return;
  const {left,right,pairs,active}=comparison;
  $('#compareStepNav').innerHTML=pairs.map((pair,i)=>{
    const l=pair.left===null?null:left.steps[pair.left],r=pair.right===null?null:right.steps[pair.right];
    const status=pair.moved?'顺序改变':l&&r&&(l.content!==r.content||l.title!==r.title)?'内容变化':'相同';
    const pairing=!l?'仅右侧 ↔ '+(pair.right+1):!r?(pair.left+1)+' ↔ 仅左侧':(pair.left+1)+' ↔ '+(pair.right+1)+' · '+status;
    return '<button type="button" data-compare-pair="'+i+'" class="'+(i===active?'active':'')+'" aria-current="'+(i===active?'step':'false')+'">'+esc(l?.title||r?.title||'未命名步骤')+'<small>'+pairing+'</small></button>';
  }).join('')||'<p class="hint">暂无步骤</p>';
}
function selectComparePair(index){
  if(!comparison)return;comparison.active=index;
  if(comparison.kind==='workflow'){
    const pair=comparison.pairs[index]||{left:null,right:null};
    $('#compareLeftStep').value=pair.left===null?'':String(pair.left);$('#compareRightStep').value=pair.right===null?'':String(pair.right);renderCompareStepNav();
  }
  renderCompareContent();
}
function renderCompareContent(){
  if(!comparison)return;const {kind,left,right}=comparison;
  const step=side=>{const value=$('#compare'+side+'Step').value;return value===''?null:comparison[side.toLowerCase()].steps[Number(value)];};
  const ls=kind==='workflow'?step('Left'):null,rs=kind==='workflow'?step('Right'):null;
  const l=kind==='workflow'?(ls?.content||''):left.content,r=kind==='workflow'?(rs?.content||''):right.content;
  const diff=compareTextRows(l,r),rows=diff.rows.length?diff.rows:[{left:'',right:'',ln:'',rn:''}];
  for(const [side,key,num] of [['Left','left','ln'],['Right','right','rn']]){
    $('#compare'+side+'Body').innerHTML=rows.map(row=>'<div class="diff-line'+(row[num]===''?' diff-gap':'')+'"><span class="diff-number" aria-hidden="true">'+row[num]+'</span><pre class="diff-text">'+row[key]+'</pre></div>').join('');
    $('#compare'+side+'Body').scrollTop=0;
  }
  const changes=diff.rows.filter(row=>row.changed).length;
  $('#compareStatus').textContent=(kind==='workflow'&&(!ls||!rs)?'存在未匹配步骤，可在两侧选择对应步骤。 ':kind==='workflow'&&ls.title!==rs.title?'步骤名称不同。 ':'')+(changes?changes+' 行差异':'正文一致')+(diff.coarse?' · 长文本的部分差异按整段标记':'');
  scheduleCompareAlignment();
}
function scheduleCompareAlignment(){
  cancelAnimationFrame(compareAlignFrame);compareAlignFrame=requestAnimationFrame(()=>{
    if(!$('#compareDialog').open)return;
    const left=$$('#compareLeftBody .diff-line'),right=$$('#compareRightBody .diff-line');
    [...left,...right].forEach(row=>row.style.minHeight='');
    const heights=left.map((row,i)=>Math.max(row.getBoundingClientRect().height,right[i]?.getBoundingClientRect().height||0));
    heights.forEach((height,i)=>{left[i].style.minHeight=height+'px';if(right[i])right[i].style.minHeight=height+'px';});
  });
}
function initializeComparison(){
  $('#compareToggle').onclick=()=>toggleCompareMode();$('#compareCancel').onclick=()=>toggleCompareMode(false);$('#compareStart').onclick=openComparison;
  $('#compareStepNav').onclick=e=>{const button=e.target.closest('[data-compare-pair]');if(button)selectComparePair(Number(button.dataset.comparePair));};
  for(const side of ['Left','Right'])$('#compare'+side+'Step').onchange=renderCompareContent;
  for(const [source,target] of [['Left','Right'],['Right','Left']])$('#compare'+source+'Body').addEventListener('scroll',()=>{
    if(!$('#compareSync').checked||compareScrollLock)return;compareScrollLock=true;$('#compare'+target+'Body').scrollTop=$('#compare'+source+'Body').scrollTop;requestAnimationFrame(()=>compareScrollLock=false);
  });
  $('#compareSync').onchange=()=>{if($('#compareSync').checked)$('#compareRightBody').scrollTop=$('#compareLeftBody').scrollTop;};
  let lastWidth=0;new ResizeObserver(entries=>{const width=entries[0].contentRect.width;if(width!==lastWidth){lastWidth=width;scheduleCompareAlignment();}}).observe($('#compareColumns'));
  document.addEventListener('click',e=>{
    if(!compareSelection.active||$$('dialog[open]').length)return;
    const card=e.target.closest('#collection .item');
    if(card){e.preventDefault();e.stopImmediatePropagation();selectCompareCard(card.dataset.kind,card.dataset.id);return;}
    if(!e.target.closest('#compareSelection,#compareToggle'))toggleCompareMode(false);
  },true);
  document.addEventListener('keydown',e=>{
    if(!compareSelection.active||$$('dialog[open]').length)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();toggleCompareMode(false);return;}
    const card=e.target.closest('#collection .item');if(card&&['Enter',' '].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();selectCompareCard(card.dataset.kind,card.dataset.id);}
  },true);
}


function tagHighlighted(name){return (data.highlightedTags||[]).includes(name);}

const CARD_HIGHLIGHT_THRESHOLD=5,CARD_DEEP_HIGHLIGHT_THRESHOLD=10;
let duplicateTitleHighlights=new WeakMap();
function refreshDuplicateTitleHighlights(){
  const groups=new Map();duplicateTitleHighlights=new WeakMap();
  for(const [kind,items] of [['prompt',data.items],['workflow',data.workflows]])for(const item of items){
    const title=titleOf(kind,item).trim();if(!title)continue;
    if(!groups.has(title))groups.set(title,[]);groups.get(title).push(item);
  }
  for(const items of groups.values()){
    if(items.length<2)continue;
    const latest=Math.max(...items.map(item=>Number(item.updatedAt)||0));
    items.forEach(item=>duplicateTitleHighlights.set(item,(Number(item.updatedAt)||0)===latest?'latest':'older'));
  }
}
function cardHighlightMode(item){return ['deep','on','off'].includes(item.highlightMode)?item.highlightMode:'auto';}
function cardHighlightLevel(item){
  const duplicate=duplicateTitleHighlights.get(item);if(duplicate)return duplicate;
  const mode=cardHighlightMode(item);
  if(mode==='deep')return 'deep';if(mode==='on')return 'light';if(mode==='off')return 'none';
  const count=Number(item.usageCount)||0;
  return count>=CARD_DEEP_HIGHLIGHT_THRESHOLD?'deep':count>=CARD_HIGHLIGHT_THRESHOLD?'light':'none';
}
function cardHighlighted(item){return cardHighlightLevel(item)!=='none';}
function cardHighlightControl(item){
  const mode=cardHighlightMode(item),labels={auto:'Auto',deep:'High-frequency',on:'Buzzworthy',off:'Unremarkable'},active=cardHighlighted(item);
  const duplicate=duplicateTitleHighlights.get(item);
  const description=(duplicate?(duplicate==='latest'?'同名卡片：最新更新，浅绿色':'同名卡片：较早更新，浅灰色')+'；优先于手动高亮；':'')+'卡片高亮：'+labels[mode]+'；已复制 '+(Number(item.usageCount)||0)+' 次；自动高亮：满 '+CARD_HIGHLIGHT_THRESHOLD+' 次浅蓝，满 '+CARD_DEEP_HIGHLIGHT_THRESHOLD+' 次浅紫';
  return `<details class="card-highlight-control${active?' is-highlighted':''}${mode!=='auto'?' is-manual':''}"><summary aria-label="${esc(description)}" title="${esc(description)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3z"/></svg></summary><div class="highlight-menu" role="group" aria-label="卡片高亮模式">${Object.entries(labels).map(([value,label])=>`<button type="button" data-highlight-mode="${value}" aria-label="${label}" title="${label}" aria-pressed="${!duplicate&&mode===value}"${value==='auto'?'':` class="highlight-swatch" style="--swatch:${value==='deep'?'#e8e5f3':value==='on'?'#dde9f3':'#ffffff'}"`}>${value==='auto'?'Auto':''}</button>`).join('')}${[['latest','Up-to-date'],['older','Out-of-date']].map(([value,label])=>`<button type="button" class="highlight-swatch duplicate-swatch" data-duplicate-swatch="${value}" aria-label="${label}" title="${label}" aria-pressed="${duplicate===value}"></button>`).join('')}</div></details>`;
}
function setCardHighlight(kind,id,mode){
  if(!['auto','deep','on','off','latest','older'].includes(mode))return;
  const current=lookup(kind,id);if(!current)return;
  refreshDuplicateTitleHighlights();
  const duplicate=duplicateTitleHighlights.get(current);
  if(duplicate){
    if(mode!==duplicate)toast('该记录与其他记录存在重复，不支持手动指定高亮模式，请整合记录后再尝试',true,2700,true);
    return;
  }
  if(mode==='latest'||mode==='older'){toast('该模式不适用',true,2700,true);return;}
  const next=clone(data),item=(kind==='prompt'?next.items:next.workflows).find(x=>x.id===id);if(!item)return;
  if(mode==='auto')delete item.highlightMode;else item.highlightMode=mode;
  if(commit(next)){
    $$('#collection .item').find(el=>el.dataset.id===id&&el.dataset.kind===kind)?.querySelector('.card-highlight-control summary')?.focus({preventScroll:true});
    toast(mode==='auto'?'已恢复自动高亮':mode==='deep'?'已设为浅紫':mode==='on'?'已设为浅蓝':'已设为不高亮',false,2700,true);
  }
}

function card({kind,item}){
  const words=queryWords(), name=titleOf(kind,item);
  const emphasized=item.tags.filter(tagHighlighted),shownTags=[...emphasized,...item.tags.filter(t=>!tagHighlighted(t))].slice(0,Math.max(3,emphasized.length)),hiddenTags=item.tags.filter(t=>!shownTags.includes(t));
  const hits=kind==='workflow'&&words.length?item.steps.map((s,i)=>({s,i})).filter(({s})=>words.some(q=>(s.title+'\n'+s.content).toLocaleLowerCase().includes(q))):[];
  const summary=kind==='prompt'?plain(item.content):item.steps.map(s=>s.title||plain(s.content).slice(0,28)).join(' · ');
  const matches=hits.map(({s,i})=>{const q=words.find(q=>(s.title+' '+s.content).toLocaleLowerCase().includes(q));return `<button class="match" data-action="match" data-step="${i}">第 ${i+1} 步 · ${highlightedSnippet(s.title+' '+s.content,q)}</button>`;}).join('');
  const promptMatch=kind==='prompt'&&words.length?words.find(q=>item.content.toLocaleLowerCase().includes(q)):null;
  return `<article class="item${cardHighlighted(item)?' card-emphasis':''}${cardHighlightLevel(item)==='deep'?' card-emphasis-deep':''}${duplicateTitleHighlights.has(item)?' card-duplicate-'+duplicateTitleHighlights.get(item):''}" data-id="${esc(item.id)}" data-kind="${kind}">
    ${item.l2?`<p class="card-subcategory" aria-label="二级分类">${esc(item.l2)}</p>`:''}
    <div class="card-heading"><button class="title-button" data-action="open"><h2>${esc(name)}</h2></button>${cardHighlightControl(item)}<details class="more"><summary aria-label="${esc(name)}的更多操作">•••</summary><div class="menu"><button class="danger" data-action="delete">删除</button></div></details></div>
    <p class="excerpt">${promptMatch?highlightedSnippet(item.content,promptMatch):esc(summary)}</p>
    ${matches?`<div class="search-matches">${matches}</div>`:''}
    <div class="item-tags">${shownTags.map(t=>`<button class="${tagHighlighted(t)?'tag-emphasis':''}" data-tag="${esc(t)}" title="筛选 ${esc(t)}">${esc(t)}</button>`).join('')}${hiddenTags.length?`<span class="muted" title="${esc(hiddenTags.join('、'))}">+${hiddenTags.length}</span>`:''}</div>
    <div class="item-foot">${kind==='prompt'?'<button class="btn quiet secondary-action" data-action="to-workflow" title="用于新 Workflow">组装</button>':''}<button class="btn quiet secondary-action" data-action="duplicate" title="创建独立副本，保留原文">克隆</button><button class="btn quiet secondary-action" data-action="edit">编辑</button>${kind==='prompt'?'<button class="btn quiet secondary-action" data-action="copy">复制</button>':''}</div>
  </article>`;
}

function render(){
  refreshDuplicateTitleHighlights();
  if(!['prompt','workflow'].includes(view.type))view.type='prompt';
  $$('.tabs button').forEach(b=>{b.classList.toggle('active',b.dataset.type===view.type);b.setAttribute('aria-pressed',String(b.dataset.type===view.type));b.querySelector('.tab-count').textContent=b.dataset.type==='prompt'?data.items.length:data.workflows.length;});
  $('#newPrompt').classList.toggle('primary',view.type!=='workflow');$('#newWorkflow').classList.toggle('primary',view.type==='workflow');
  const sortSearchValue=view.search.trim();
  if(sortSearchValue!==sortSearch){view.sort=sortSearchValue?'relevance':'used';sortSearch=sortSearchValue;}
  if(!['relevance','updated','created','used','usage'].includes(view.sort))view.sort=sortSearchValue?'relevance':'used';
  $('#search').value=view.search;$('#sort').value=view.sort;$('#clearSearch').hidden=!view.search.length;
  const searchError=currentSearch().error;$('#search').setAttribute('aria-invalid',String(!!searchError));$('#searchError').textContent=searchError;$('#searchError').hidden=!searchError;
  renderTags();renderActiveFilters();
  const list=filtered();

  $('#collection').className='collection';
  {
    const groups=new Map();
    list.forEach(e=>{const category=categoryOf(e.item)||'未分类';if(!groups.has(category))groups.set(category,{category,items:[]});groups.get(category).items.push(e);});
    const order=data.wfL1Order||[];
    const sorted=[...groups.values()].sort((a,b)=>{
      const collapseOrder=Number(isGroupCollapsed(a.category))-Number(isGroupCollapsed(b.category));if(collapseOrder)return collapseOrder;
      const countOrder=b.items.length-a.items.length;if(countOrder)return countOrder;
      const latestUpdate=g=>g.items.reduce((latest,{item})=>Math.max(latest,Number(item.updatedAt)||0),0);
      const updateOrder=latestUpdate(b)-latestUpdate(a);if(updateOrder)return updateOrder;
      const index=c=>order.includes(c)?order.indexOf(c):c==='未分类'?1000:999;
      return index(a.category)-index(b.category)||a.category.localeCompare(b.category,'zh-CN');
    });
    $('#collection').innerHTML=sorted.map((g,index)=>{
      const collapsed=isGroupCollapsed(g.category),itemsId='group-items-'+index;
      return `<section class="project-group" data-group-category="${esc(g.category)}"><header class="project-heading"><h2>${esc(g.category)}</h2><span class="group-count" aria-label="本组 ${g.items.length} 项">${g.items.length}</span><div class="group-actions"><button type="button" class="group-action" data-group-action="toggle" aria-expanded="${!collapsed}" aria-controls="${itemsId}" aria-label="${collapsed?'展开':'折叠'}${esc(g.category)}" title="${collapsed?'展开':'折叠'}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button><button type="button" class="group-action" data-group-action="new" aria-label="在${esc(g.category)}下新建 ${view.type==='workflow'?'Workflow':'Entry'}" title="新建 ${view.type==='workflow'?'Workflow':'Entry'}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg></button></div></header><div id="${itemsId}" class="project-items" ${collapsed?'hidden':''}>${g.items.map(card).join('')}</div></section>`;
    }).join('');
  }
  $('#empty').hidden=!!list.length;
  $('#emptyTitle').textContent=searchError?'搜索表达式有误':hasFilters()?'没有匹配的记录':'暂无记录';


  refreshCompareSelection();rememberView();
}
function hasFilters(){return !!(view.search.trim()||view.category||view.subcategory);}
function clearFilters(){view.search='';view.category='';view.subcategory='';render();}
function renderTags(){
  const counts=new Map();entries().filter(e=>e.kind===view.type).forEach(({item})=>item.tags.forEach(t=>counts.set(t,(counts.get(t)||0)+1)));
  const tags=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'zh-CN')),limit=5;
  const shown=tags.slice(0,limit);
  $('#tagFilters').innerHTML=shown.length?shown.map(([t,count])=>`<button class="tag-filter${searchRequiresTag(currentSearch().ast,t)?' active':''}" data-tag="${esc(t)}" aria-pressed="${searchRequiresTag(currentSearch().ast,t)}" aria-label="${esc(t)}，${count} 个 ${view.type==='workflow'?'Workflow':'Entry'}"><span class="tag-label">${esc(t)}</span></button>`).join(''):'<span class="hint">暂无标签</span>';

}

function renderActiveFilters(){const box=$('#activeFilters');box.hidden=!hasFilters();box.innerHTML=(view.category?`<button data-remove="category">${esc(view.category==='__uncategorized'?'未分类':view.category)}${view.subcategory?' / '+esc(view.subcategory):''} ×</button>`:'')+(view.search.trim()?`<button data-remove="search">搜索：${esc(view.search)} ×</button>`:'')+'<button data-remove="all">清除全部</button>';}
function searchRequiresTag(node,tag){
  if(!node)return false;
  if(node.type==='term')return node.value===tag.toLocaleLowerCase();
  if(node.type==='and')return searchRequiresTag(node.left,tag)||searchRequiresTag(node.right,tag);
  if(node.type==='or')return searchRequiresTag(node.left,tag)&&searchRequiresTag(node.right,tag);
  return false;
}
function removeRequiredSearchTag(node,tag){
  if(!searchRequiresTag(node,tag))return node;
  if(node.type==='term')return null;
  const left=removeRequiredSearchTag(node.left,tag),right=removeRequiredSearchTag(node.right,tag);
  if(node.type==='and')return left&&right?{...node,left,right}:left||right;
  // A removed branch means no restriction; TRUE OR anything is unrestricted.
  return left&&right?{...node,left,right}:null;
}
function formatSearchNode(node,parentPriority=0){
  if(!node)return '';
  const priority={term:4,not:3,and:2,or:1}[node.type];
  let text;
  if(node.type==='term')text=node.raw??('"'+node.value.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"');
  else if(node.type==='not')text='NOT '+formatSearchNode(node.child,priority);
  else text=formatSearchNode(node.left,priority)+(node.type==='and'?' AND ':' OR ')+formatSearchNode(node.right,priority);
  return priority<parentPriority?'('+text+')':text;
}
function toggleTagInSearch(tag){
  const query=currentSearch(),existing=view.search.trim();
  if(query.error){$('#search').focus({preventScroll:true});toast('请先修正搜索表达式，再调整标签。');return;}
  if(searchRequiresTag(query.ast,tag)){
    view.search=formatSearchNode(removeRequiredSearchTag(query.ast,tag));
  }else{
    const term='"'+tag.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';
    view.search=existing?(query.ast?.type==='or'?'('+existing+')':existing)+' AND '+term:term;
  }
  render();$('#search').focus({preventScroll:true});
}

let pendingConfirmation=null;
function requestConfirmation(message){
  if(pendingConfirmation)return Promise.resolve(false);
  return new Promise(resolve=>{
    pendingConfirmation=resolve;$('#confirmMessage').textContent=message;
    showDialog('confirmDialog');$('#confirmCancel').focus({preventScroll:true});
  });
}
function finishConfirmation(accepted){
  if(!pendingConfirmation)return;
  const resolve=pendingConfirmation;pendingConfirmation=null;
  const dialog=$('#confirmDialog');dialog.close();
  if(!$$('dialog[open]').length)document.body.style.overflow='';
  const previous=lastFocused.get(dialog);if(previous?.isConnected)previous.focus({preventScroll:true});
  resolve(accepted);
}
function showDialog(id){const d=$('#'+id);if(d.open)return;lastFocused.set(d,document.activeElement);d.showModal();document.body.style.overflow='hidden';}
async function closeDialog(id,force=false){if(id==='confirmDialog'){finishConfirmation(false);return true;}if(id==='editor'&&!force&&isDirty()&&!await requestConfirmation('还有未保存的修改。确定放弃并关闭吗？'))return false;if(id==='tagManager'&&!force&&tagDraftDirty()&&!await requestConfirmation('标签修改尚未保存，确定放弃吗？'))return false;const d=$('#'+id);if(id==='compareDialog'){comparison=null;cancelAnimationFrame(compareAlignFrame);$('#compareLeftBody').replaceChildren();$('#compareRightBody').replaceChildren();}if(id==='reader')closeVariablePanel();d.close();if(id==='tagManager')tagDraft=null;if(id==='editor'){closeCategoryMenu();closeEditorTagMenu();clearEditStepDrag();edit=null;editBaseline='';}if(!$$('dialog[open]').length)document.body.style.overflow='';const previous=lastFocused.get(d);if(previous?.isConnected)previous.focus();return true;}
let categoryPicker=null;
function closeCategoryMenu(){
  if(categoryPicker){categoryPicker.input.setAttribute('aria-expanded','false');categoryPicker.input.removeAttribute('aria-activedescendant');}
  categoryPicker=null;$('#categoryMenu').hidden=true;
}
function positionCategoryMenu(){
  if(!categoryPicker)return;
  const panel=$('#categoryMenu'),input=categoryPicker.input.getBoundingClientRect(),dialog=$('#editor').getBoundingClientRect(),footer=$('#editor .dialog-foot').getBoundingClientRect();
  const below=footer.top-input.bottom-8,above=input.top-dialog.top-8,up=below<150&&above>below;
  panel.style.width=input.width+'px';panel.style.left=(input.left-dialog.left-$('#editor').clientLeft)+'px';
  panel.style.maxHeight=Math.max(60,Math.min(280,up?above:below))+'px';
  panel.style.top=(up?input.top-dialog.top-panel.offsetHeight-4:input.bottom-dialog.top+4)-$('#editor').clientTop+'px';
}
function renderCategoryMenu(){
  if(!categoryPicker)return;
  const picker=categoryPicker,query=picker.query.trim(),needle=query.toLocaleLowerCase();
  const score=value=>{if(!needle)return 0;const text=value.toLocaleLowerCase();return text===needle?3:text.startsWith(needle)?2:text.includes(needle)?1:0;};
  const records=entries().map(({item})=>item),sort=values=>[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  const primary=$('#editCategory').value.trim();let groups;
  if(picker.input.id==='editCategory')groups=[{label:'',values:sort(records.map(item=>categoryOf(item).trim()))}];
  else{
    const local=new Set(records.filter(item=>categoryOf(item).trim()===primary).map(item=>(item.l2||'').trim()).filter(Boolean));
    const all=sort(records.map(item=>(item.l2||'').trim()));
    groups=[{label:primary?'当前一级分类下':'未设一级分类的记录中',values:all.filter(value=>local.has(value))},{label:'其他一级分类下',values:all.filter(value=>!local.has(value))}];
  }
  const selected=picker.input.value.trim();picker.options=[];
  const option=value=>{const index=picker.options.push(value)-1;return `<div role="option" id="category-option-${index}" data-category-option="${index}" aria-selected="${value===selected}" class="${score(value)>0?'category-match':''}"><span>${esc(value)}</span><span class="category-check" aria-hidden="true">${value===selected?'✓':''}</span></div>`;};
  let html=groups.map((group,i)=>{const values=[...group.values].sort((a,b)=>score(b)-score(a)||a.localeCompare(b,'zh-CN'));if(!values.length)return '';return `<div role="group" ${group.label?`aria-labelledby="category-group-${i}"`:''}>${group.label?`<div class="category-group-title" id="category-group-${i}">${esc(group.label)}</div>`:''}${values.map(value=>option(value)).join('')}</div>`;}).join('');

  if(!html)html='<p class="category-empty">暂无分类，输入即可新建</p>';
  $('#categoryMenu').innerHTML='<div class="category-menu-inner">'+html+'</div>';
  picker.active=-1;picker.input.removeAttribute('aria-activedescendant');$('#categoryMenu').scrollTop=0;positionCategoryMenu();
}
function openCategoryMenu(input,query=''){
  closeEditorTagMenu();
  if(categoryPicker?.input!==input)closeCategoryMenu();
  categoryPicker={input,query,options:[],active:-1};input.setAttribute('aria-expanded','true');$('#categoryMenu').setAttribute('aria-label',input.id==='editCategory'?'一级分类':'二级分类');$('#categoryMenu').hidden=false;renderCategoryMenu();
}
function chooseCategory(value){
  if(!categoryPicker)return;const input=categoryPicker.input;input.value=value;closeCategoryMenu();input.dispatchEvent(new Event('change',{bubbles:true}));
}
function moveCategoryOption(direction){
  const picker=categoryPicker;if(!picker?.options.length)return;
  picker.active=picker.active<0?(direction>0?0:picker.options.length-1):(picker.active+direction+picker.options.length)%picker.options.length;
  $$('#categoryMenu [role=option]').forEach((row,index)=>row.classList.toggle('active-option',index===picker.active));
  const row=$('#category-option-'+picker.active);picker.input.setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'});
}
for(const id of ['editCategory','editProject']){
  const input=$('#'+id),toggle=input.parentElement.querySelector('.category-toggle');
  input.addEventListener('focus',()=>{openCategoryMenu(input);input.select();});
  input.addEventListener('click',()=>{if(categoryPicker?.input!==input)openCategoryMenu(input);});
  input.addEventListener('input',()=>openCategoryMenu(input,input.value));
  input.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(categoryPicker?.input!==input)openCategoryMenu(input);moveCategoryOption(e.key==='ArrowDown'?1:-1);}
    else if(e.key==='Enter'){e.preventDefault();if(categoryPicker?.input===input)chooseCategory(categoryPicker.active>=0?categoryPicker.options[categoryPicker.active]:input.value.trim());}
    else if(e.key==='Tab')closeCategoryMenu();
  });
  toggle.addEventListener('pointerdown',e=>e.preventDefault());
  toggle.addEventListener('click',()=>{const wasOpen=categoryPicker?.input===input;input.focus({preventScroll:true});if(wasOpen)closeCategoryMenu();else openCategoryMenu(input);});
}
$('#categoryMenu').addEventListener('pointerdown',e=>{if(e.target.closest('[role=option]'))e.preventDefault();});
$('#categoryMenu').addEventListener('click',e=>{const row=e.target.closest('[data-category-option]');if(row&&categoryPicker)chooseCategory(categoryPicker.options[Number(row.dataset.categoryOption)]);});
document.addEventListener('pointerdown',e=>{if(categoryPicker&&!e.target.closest('.category-combo,#categoryMenu'))closeCategoryMenu();});
document.addEventListener('focusin',e=>{if(categoryPicker&&!e.target.closest('.category-combo,#categoryMenu'))closeCategoryMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&categoryPicker){e.preventDefault();e.stopImmediatePropagation();closeCategoryMenu();}},true);
$('#editor .dialog-body').addEventListener('scroll',()=>{if(!categoryPicker)return;const field=categoryPicker.input.getBoundingClientRect(),body=$('#editor .dialog-body').getBoundingClientRect();if(field.top<body.top||field.bottom>body.bottom)closeCategoryMenu();else positionCategoryMenu();});
window.addEventListener('resize',closeCategoryMenu);

let editorTagOptions=[],editorTagActive=-1;
function closeEditorTagMenu(){
  $('#editorTagMenu').hidden=true;$('#tagEntry').setAttribute('aria-expanded','false');$('#tagEntry').removeAttribute('aria-activedescendant');editorTagActive=-1;
}
function positionEditorTagMenu(){
  if($('#editorTagMenu').hidden)return;
  const panel=$('#editorTagMenu'),field=$('#editTagChips').getBoundingClientRect(),dialog=$('#editor').getBoundingClientRect(),footer=$('#editor .dialog-foot').getBoundingClientRect();
  const below=footer.top-field.bottom-8,above=field.top-dialog.top-8,up=below<150&&above>below;
  panel.style.width=field.width+'px';panel.style.left=(field.left-dialog.left-$('#editor').clientLeft)+'px';panel.style.maxHeight=Math.max(60,Math.min(280,up?above:below))+'px';
  panel.style.top=(up?field.top-dialog.top-panel.offsetHeight-4:field.bottom-dialog.top+4)-$('#editor').clientTop+'px';
}
function renderEditorTagMenu(){
  if(!edit||$('#editorTagMenu').hidden)return;
  const needle=$('#tagEntry').value.trim().toLocaleLowerCase(),score=value=>{const text=value.toLocaleLowerCase();return !needle?0:text===needle?3:text.startsWith(needle)?2:text.includes(needle)?1:0;};
  const counts=new Map(allTags());editorTagOptions=uniqueTags([...counts.keys(),...edit.tags]).sort((a,b)=>score(b)-score(a)||(counts.get(b)||0)-(counts.get(a)||0)||a.localeCompare(b,'zh-CN'));
  $('#editorTagMenu').innerHTML='<div class="tag-menu-inner">'+(editorTagOptions.length?editorTagOptions.map((tag,index)=>`<div role="option" id="editor-tag-option-${index}" data-editor-tag="${index}" aria-selected="${edit.tags.includes(tag)}" class="${score(tag)>0?'tag-match':''}"><span>${esc(tag)}</span><span class="tag-choice-check" aria-hidden="true">✓</span></div>`).join(''):'<p class="tag-menu-empty">输入标签后按 Enter 添加</p>')+'</div>';
  editorTagActive=-1;$('#tagEntry').removeAttribute('aria-activedescendant');$('#editorTagMenu').scrollTop=0;positionEditorTagMenu();
}
function openEditorTagMenu(){
  if(!edit)return;closeCategoryMenu();$('#editorTagMenu').hidden=false;$('#tagEntry').setAttribute('aria-expanded','true');renderEditorTagMenu();
}
function toggleEditorTag(tag){
  if(!edit)return;const index=edit.tags.indexOf(tag);if(index<0)edit.tags.push(tag);else edit.tags.splice(index,1);
  $('#tagEntry').value='';renderEditTags();
}
function moveEditorTagOption(direction){
  if(!editorTagOptions.length)return;editorTagActive=editorTagActive<0?(direction>0?0:editorTagOptions.length-1):(editorTagActive+direction+editorTagOptions.length)%editorTagOptions.length;
  $$('#editorTagMenu [role=option]').forEach((row,index)=>row.classList.toggle('active-option',index===editorTagActive));
  const row=$('#editor-tag-option-'+editorTagActive);$('#tagEntry').setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'});
}
$('#tagEntry').addEventListener('focus',openEditorTagMenu);
$('#tagEntry').addEventListener('input',()=>{if($('#editorTagMenu').hidden)openEditorTagMenu();else renderEditorTagMenu();});
$('#editTagChips').addEventListener('pointerdown',e=>{if(e.target.closest('button'))e.preventDefault();});

$('#editorTagMenu').addEventListener('pointerdown',e=>{if(e.target.closest('[role=option]'))e.preventDefault();});
$('#editorTagMenu').onclick=e=>{const row=e.target.closest('[data-editor-tag]');if(row)toggleEditorTag(editorTagOptions[Number(row.dataset.editorTag)]);};
document.addEventListener('pointerdown',e=>{if(!$('#editorTagMenu').hidden&&!e.target.closest('#editTagChips,#editorTagMenu'))closeEditorTagMenu();});
document.addEventListener('focusin',e=>{if(!$('#editorTagMenu').hidden&&!e.target.closest('#editTagChips,#editorTagMenu'))closeEditorTagMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#editorTagMenu').hidden){e.preventDefault();e.stopImmediatePropagation();closeEditorTagMenu();}},true);
$('#editor .dialog-body').addEventListener('scroll',()=>{if($('#editorTagMenu').hidden)return;const field=$('#editTagChips').getBoundingClientRect(),body=$('#editor .dialog-body').getBoundingClientRect();if(field.top<body.top||field.bottom>body.bottom)closeEditorTagMenu();else positionEditorTagMenu();});
window.addEventListener('resize',closeEditorTagMenu);
const editorTagSizeObserver=new ResizeObserver(()=>{const height=$('#editName').getBoundingClientRect().height;if(height>0)$('#editTagChips').style.setProperty('--editor-name-height',height+'px');positionEditorTagMenu();});
editorTagSizeObserver.observe($('#editName'));editorTagSizeObserver.observe($('#editTagChips'));

function renderEditTags(){const input=$('#tagEntry');$$('#editTagChips .chip').forEach(x=>x.remove());edit.tags.forEach((tag,index)=>{const chip=document.createElement('span');chip.className='chip';chip.innerHTML=`<span class="edit-tag-text" title="${esc(tag)}">${esc(tag)}</span><button type="button" data-edit-tag="${index}" aria-label="移除 ${esc(tag)}">×</button>`;$('#editTagChips').insertBefore(chip,input);});renderEditorTagMenu();}
function addPendingTags(){if(!edit)return;const raw=$('#tagEntry').value;if(!raw.trim())return;const vocabulary=new Map(allTags().map(([t])=>[t.toLowerCase(),t]));edit.tags=uniqueTags(edit.tags.concat(raw.split(/[,，;；\n]+/))).map(t=>vocabulary.get(t.toLowerCase())||t);$('#tagEntry').value='';renderEditTags();}
function editorSnapshot(){if(!edit)return '';return JSON.stringify({kind:edit.kind,id:edit.id,tags:edit.tags,steps:edit.steps,fields:['editName','editCategory','editProject','editContent','editNotes','tagEntry'].map(id=>$('#'+id).value)});}
function isDirty(){return edit && editorSnapshot()!==editBaseline;}
async function openEditor(kind,id=null,prefill=null){
  if($('#editor').open&&!await closeDialog('editor'))return;
  const original=id?lookup(kind,id):null,x=clone(original||prefill||{});
  edit={kind,id,original:x,tags:[...(x.tags||[])],steps:clone(x.steps||[]),activeStep:null};
  $('#editor').classList.toggle('workflow-editor',kind==='workflow');
  const context=(id?'编辑':'新建')+(kind==='prompt'?' Entry':' Workflow');$('#editor').setAttribute('aria-label',context);$('#editorContext').textContent=context;
  closeCategoryMenu();closeEditorTagMenu();$('#editCategory').value=categoryOf(x);$('#editProject').value=x.l2||'';
  $('#editName').value=(kind==='prompt'?x.title:x.name)||'';$('#editContent').value=x.content||'';
  $('#editNotes').value=x.notes||'';
  $('#tagEntry').value='';$('#editError').hidden=true;
  $('#promptFields').hidden=kind!=='prompt';$('#workflowFields').hidden=kind!=='workflow';
  renderEditTags();
  if(kind==='workflow'){if(!edit.steps.length){const s={id:uid(),title:'',content:''};edit.steps.push(s);edit.activeStep=s.id;}renderEditSteps();}
  editBaseline=editorSnapshot();showDialog('editor');$('#editName').focus();
}
function editStepIcon(name){
  const paths={up:'<path d="M6 10V2m-3 3 3-3 3 3"/>',down:'<path d="M6 2v8m-3-3 3 3 3-3"/>',remove:'<path d="m3 3 6 6m0-6-6 6"/>',drag:'<path d="M4 2h.01M8 2h.01M4 6h.01M8 6h.01M4 10h.01M8 10h.01"/>'};
  return '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>';
}
function syncEditStepContent(){
  const step=edit.steps.find(s=>s.id===edit.activeStep),area=$('#stepEditorContent');
  $$('#stepDirectory [data-step-id]').forEach(row=>{const active=row.dataset.stepId===edit.activeStep;row.classList.toggle('active',active);row.querySelector('.step-select').setAttribute('aria-pressed',String(active));});
  area.disabled=!step;area.placeholder=step?'':'添加步骤后编辑正文';
  const changed=area.dataset.stepId!==(step?.id||'');
  if(changed||area.value!==(step?.content||''))area.value=step?.content||'';
  area.dataset.stepId=step?.id||'';area.setAttribute('aria-label',step?'第 '+(edit.steps.indexOf(step)+1)+' 步正文：'+(step.title||'未命名步骤'):'步骤正文');
  if(changed)area.scrollTop=0;
}
function selectEditStep(id){if(!edit.steps.some(step=>step.id===id))return;edit.activeStep=id;syncEditStepContent();}
function renderEditSteps(){
  if(!edit.steps.some(step=>step.id===edit.activeStep))edit.activeStep=edit.steps[0]?.id||null;
  const directory=$('#stepDirectory'),scroll=directory.scrollTop;
  directory.innerHTML=edit.steps.map((step,index)=>`<div class="step-note" draggable="true" data-step-id="${esc(step.id)}"><button type="button" class="step-select" draggable="true" data-step-action="select" aria-label="选择第 ${index+1} 步" aria-controls="stepEditorContent">${index+1}</button><input data-step-field="title" aria-label="第 ${index+1} 步名称" placeholder="未命名步骤" title="${esc(step.title)}" value="${esc(step.title)}"><div class="step-note-actions"><button type="button" data-step-action="up" title="上移" aria-label="上移第 ${index+1} 步" ${index===0?'disabled':''}>${editStepIcon('up')}</button><button type="button" data-step-action="down" title="下移" aria-label="下移第 ${index+1} 步" ${index===edit.steps.length-1?'disabled':''}>${editStepIcon('down')}</button><button type="button" data-step-action="remove" title="删除步骤" aria-label="删除第 ${index+1} 步">${editStepIcon('remove')}</button><button type="button" class="step-drag" draggable="true" title="拖动调整顺序" aria-label="拖动第 ${index+1} 步调整顺序">${editStepIcon('drag')}</button></div></div>`).join('')||'<p class="step-directory-empty">暂无步骤</p>';
  directory.scrollTop=scroll;syncEditStepContent();
}
function focusEditStep(id,selector='input'){
  const row=$$('#stepDirectory [data-step-id]').find(row=>row.dataset.stepId===id);row?.querySelector(selector)?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest'});
}
function moveEditStep(id,targetId,after=false){
  const from=edit.steps.findIndex(step=>step.id===id);if(from<0||id===targetId||!edit.steps.some(step=>step.id===targetId))return;
  const [step]=edit.steps.splice(from,1),to=edit.steps.findIndex(step=>step.id===targetId)+(after?1:0);edit.steps.splice(to,0,step);renderEditSteps();
}
function editFail(message,focus){$('#editError').textContent=message;$('#editError').hidden=false;if(focus)focus.focus();return false;}
function saveEditor(){
  addPendingTags();const name=$('#editName').value.trim(),content=$('#editContent').value,now=Date.now();
  if(edit.kind==='prompt'&&!content.trim())return editFail('请输入 Entry 原文。',$('#editContent'));
  if(edit.kind==='workflow'){
    if(!name)return editFail('请输入Workflow名称。',$('#editName'));
    if(!edit.steps.length)return editFail('Workflow至少需要一个步骤。',$('#addStep'));
    const empty=edit.steps.findIndex(step=>!step.content.trim());if(empty>=0){edit.activeStep=edit.steps[empty].id;renderEditSteps();return editFail(`第 ${empty+1} 步还没有正文，请填写或删除此步骤。`,$('#stepEditorContent'));}
  }
  const record={...clone(edit.original),l1:$('#editCategory').value.trim(),l2:$('#editProject').value.trim(),id:edit.id||uid(),tags:[...edit.tags],notes:$('#editNotes').value,createdAt:edit.original.createdAt||now,updatedAt:now,usageCount:edit.original.usageCount||0,lastUsedAt:edit.original.lastUsedAt||null};
  if(edit.kind==='prompt')Object.assign(record,{title:name||content.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0,80),content});
  else Object.assign(record,{name,steps:clone(edit.steps)});
  const next=clone(data),list=edit.kind==='prompt'?next.items:next.workflows,index=list.findIndex(x=>x.id===record.id);
  if(index>=0)list[index]=record;else list.push(record);
  if(!commit(next))return false;
  closeDialog('editor',true);if($('#reader').open)closeDialog('reader');toast(DESKTOP?'已提交保存':memoryOnly?'收藏保留在当前页面，请立即导出备份。':'收藏已保存',memoryOnly&&!DESKTOP);return true;
}

function markdown(source){
  const inline=text=>esc(text).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\{\{\s*([^{}]+?)\s*\}\}/g,'<mark>{{$1}}</mark>');
  let output=[],code=null,list=null,paragraph=[];
  const flushP=()=>{if(paragraph.length){output.push('<p>'+inline(paragraph.join('\n'))+'</p>');paragraph=[];}};
  const flushList=()=>{if(list){output.push('<'+list.type+'>'+list.lines.map(l=>'<li>'+inline(l)+'</li>').join('')+'</'+list.type+'>');list=null;}};
  for(const line of String(source||'').replace(/\r\n?/g,'\n').split('\n')){
    if(/^\s*```/.test(line)){flushP();flushList();if(code!==null){output.push('<pre><code>'+esc(code.join('\n'))+'</code></pre>');code=null;}else code=[];continue;}
    if(code!==null){code.push(line);continue;}
    const h=line.match(/^(#{1,6})\s+(.*)/),li=line.match(/^\s*(?:([-*+])|\d+[.)])\s+(.*)/);
    if(h){flushP();flushList();const n=Math.min(h[1].length+1,6);output.push('<h'+n+'>'+inline(h[2])+'</h'+n+'>');}
    else if(li){flushP();const type=li[1]?'ul':'ol';if(list&&list.type!==type)flushList();if(!list)list={type,lines:[]};list.lines.push(li[2]);}
    else if(/^>\s?/.test(line)){flushP();flushList();output.push('<blockquote>'+inline(line.replace(/^>\s?/,''))+'</blockquote>');}
    else if(/^\s*---+\s*$/.test(line)){flushP();flushList();output.push('<hr>');}
    else if(!line.trim()){flushP();flushList();}
    else{flushList();paragraph.push(line);}
  }
  flushP();flushList();if(code!==null)output.push('<pre><code>'+esc(code.join('\n'))+'</code></pre>');return output.join('');
}
function variables(text){return [...new Set([...String(text).matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(m=>m[1].trim()))];}
function substitute(text){return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(whole,key)=>readValues[key.trim()] || whole);}
function updateVariableStatus(){
  const fields=$$('#readerVars textarea');
  $('#readerVarsToggle').textContent='填写变量 '+fields.filter(field=>field.value.trim()).length+'/'+fields.length;
}
function closeVariablePanel(restoreFocus=false){
  $('#readerVars').hidden=true;$('#readerVarsToggle').setAttribute('aria-expanded','false');
  if(restoreFocus&&!$('#readerVarsToggle').hidden)$('#readerVarsToggle').focus({preventScroll:true});
}
function openVariablePanel(name=null){
  const fields=$$('#readerVars textarea');if(!fields.length)return;
  $('#reader').style.setProperty('--variable-panel-top',($('#reader>.dialog-head').offsetHeight-1)+'px');
  $('#readerVars').hidden=false;$('#readerVarsToggle').setAttribute('aria-expanded','true');
  const field=fields.find(input=>input.dataset.variable===name)||fields.find(input=>!input.value.trim())||fields[0];
  field.focus({preventScroll:true});$('#readerVars .variable-fields').scrollTop=Math.max(0,field.closest('label').offsetTop-8);
}
function linkReaderVariables(names){
  $$('#readerContent mark').forEach(mark=>{
    const name=variables(mark.textContent)[0];if(!names.includes(name))return;
    mark.dataset.readerVariable=name;mark.tabIndex=0;mark.setAttribute('role','button');mark.setAttribute('aria-label','填写变量：'+name);
  });
}
function openReader(kind,id,stepIndex=null){
  const item=lookup(kind,id);if(!item)return;reading={kind,id};readValues=Object.create(null);copiedSteps.clear();$('#readerCopy').textContent='复制';$('#readerCopy').disabled=false;
  $('#readerKind').textContent=kind==='workflow'?'WORKFLOW':'ENTRY';
  $('#readerTitle').textContent=titleOf(kind,item);
  $('#readerUpdated').textContent='更新于 '+dateLabel(item.updatedAt);
  const vars=variables(kind==='prompt'?item.content:item.steps.map(s=>s.content).join('\n'));
  closeVariablePanel();$('#readerVarsToggle').hidden=!vars.length;
  $('#readerUseHint').hidden=!vars.length&&kind!=='workflow';
  $('#readerUseHint').textContent=kind==='workflow'?'按左侧步骤依次使用；复制当前步骤后，手动粘贴到 AI 工具。步骤之间不会自动传递结果。':'点击「填写变量」或正文中带下划线的占位符。复制时替换，收藏原文保持不变。';
  $('#readerVars').innerHTML='<div class="variable-fields">'+vars.map((v,i)=>`<label for="variable-${i}"><span>${esc(v)}</span><textarea rows="1" data-variable="${esc(v)}" id="variable-${i}"></textarea></label>`).join('')+'</div><p class="variable-hint">仅用于本次复制，留空保留占位符。</p>';updateVariableStatus();
  let body='';
  if(kind==='prompt')body+='<div class="prose">'+markdown(item.content)+'</div>';
  else{
    body+=item.steps.map((s,i)=>{const expanded=stepIndex===null?i===0:i===stepIndex;return `<section class="run-step" data-read-step="${esc(s.id)}"><div class="run-head"><h3 class="run-title">${i+1}. ${esc(s.title||'步骤 '+(i+1))}</h3></div><div class="run-body" id="runbody-${esc(s.id)}" ${expanded?'':'hidden'}><div class="prose">${markdown(s.content)}</div></div></section>`;}).join('');
  }
  if(kind==='workflow'&&item.notes)body+='<details class="extra"><summary>备注</summary><div class="prose">'+markdown(item.notes)+'</div></details>';
  $('#readerContent').innerHTML=body;linkReaderVariables(vars);$('#readerRaw').hidden=kind==='workflow';$('#readerRawDetails').open=false;$('#readerRawText').textContent=kind==='prompt'?item.content:'';$('#readerCopyRow').hidden=false;$('#readerSaveStep').hidden=kind!=='workflow';$('#readerCopyStep').hidden=kind!=='workflow';$('#readerCopy').hidden=kind==='workflow';setupStepNav(kind,item,stepIndex);showDialog('reader');$('#readerScroll').scrollTop=0;
  if(stepIndex!==null){requestAnimationFrame(()=>$('#stepNav [aria-current="step"]')?.focus());}
}
async function copyText(text){
  try{if(!navigator.clipboard?.writeText)throw new Error('fallback');await navigator.clipboard.writeText(text);return true;}
  catch(e){const area=document.createElement('textarea');area.value=text;area.style.cssText='position:fixed;top:0;left:0;width:2px;height:2px;opacity:0;';const focused=document.activeElement;($$('dialog[open]').at(-1)||document.body).appendChild(area);area.focus();area.select();let ok=false;try{ok=document.execCommand('copy');}catch(e){}area.remove();focused?.focus();if(!ok)toast('复制失败，请在详情中手动选择原文复制。',true);return ok;}
}
async function copyRecord(kind,id,text){
  if(!await copyText(text))return false;
  const next=clone(data),item=(kind==='prompt'?next.items:next.workflows).find(x=>x.id===id);
  if(item){item.usageCount=(item.usageCount||0)+1;item.lastUsedAt=Date.now();commit(next);}
  toast(memoryOnly&&!DESKTOP?'已复制；使用记录暂未保存':'已复制到剪贴板',memoryOnly&&!DESKTOP);return true;
}
async function clearCopyCounts(){
  if(!entries().some(({item})=>Number(item.usageCount)>0)){toast('所有复制次数已为 0');return;}
  if(!await requestConfirmation('将所有 Entry 和 Workflow 的复制次数清零？自动高亮会重新计算，手动高亮设置保持不变。'))return;
  const next=clone(data);
  [...next.items,...next.workflows].forEach(item=>{item.usageCount=0;});
  if(commit(next))toast('所有复制次数已清零');
}
function duplicate(kind,id){const x=clone(lookup(kind,id));if(!x)return;delete x.id;delete x.createdAt;delete x.updatedAt;x.usageCount=0;x.lastUsedAt=null;delete x.highlightMode;if(kind==='prompt')x.title+='（副本）';else{x.name+='（副本）';x.steps.forEach(s=>s.id=uid());}openEditor(kind,null,x);}
async function deleteRecord(kind,id){const x=lookup(kind,id);if(!x||!await requestConfirmation('删除“'+titleOf(kind,x)+'”？此操作会移除此收藏。'))return;const next=clone(data);if(kind==='prompt')next.items=next.items.filter(x=>x.id!==id);else next.workflows=next.workflows.filter(x=>x.id!==id);if(commit(next))toast('收藏已删除');}
function renderPicker(){
  const source=$('#pickerSearch').value.trim(),query=compileSearch(source),input=$('#pickerSearch');
  $('#pickerClear').hidden=!input.value.length;input.setAttribute('aria-invalid',String(!!query.error));
  if(query.error){$('#pickerList').innerHTML='<p class="picker-search-error" role="status">'+esc(query.error)+'</p>';return;}
  const list=data.items.filter(item=>searchMatches(query.ast,searchable('prompt',item))).sort((a,b)=>{
    if(query.words.length){const score=relevance({kind:'prompt',item:b},query.words)-relevance({kind:'prompt',item:a},query.words);if(score)return score;}
    else if(!source){const recent=(b.lastUsedAt||0)-(a.lastUsedAt||0);if(recent)return recent;}
    return (b.updatedAt||0)-(a.updatedAt||0)||a.title.localeCompare(b.title,'zh-CN');
  });
  $('#pickerList').innerHTML=list.length?list.map(item=>`<button class="picker-item" data-pick="${esc(item.id)}"><b>${esc(item.title)}</b><small>${esc(plain(item.content).slice(0,100))}</small></button>`).join(''):'<p class="hint" role="status">没有匹配的 Entry</p>';
}

function tagDraftDirty(){return !!tagDraft&&tagDraft.some(t=>t.removed||t.name!==t.original||t.highlighted!==t.originalHighlighted);}
function updateTagDraftState(){
  $('#saveTags').disabled=!tagDraftDirty();
  const removed=tagDraft?tagDraft.filter(t=>t.removed).length:0;
  $('#tagDraftHint').textContent=removed?'将移除 '+removed+' 个标签，保留收藏':'同名标签会合并';
}
function openTagManager(){
  tagDraft=allTags().map(([name,count])=>({original:name,name,count,removed:false,highlighted:tagHighlighted(name),originalHighlighted:tagHighlighted(name)}));
  $('#tagSearch').value='';$('#tagManagerError').hidden=true;renderTagManager();showDialog('tagManager');
}
function renderTagManager(){
  if(!tagDraft)return;
  const q=$('#tagSearch').value.trim().toLocaleLowerCase();
  const shown=tagDraft.map((tag,index)=>({tag,index})).filter(({tag})=>!tag.removed&&(!q||tag.name.toLocaleLowerCase().includes(q)||tag.original.toLocaleLowerCase().includes(q)));
  $('#tagManagerList').innerHTML=shown.length?shown.map(({tag,index})=>`<div class="tag-edit-item${tag.highlighted?' tag-emphasis':''}" data-tag-index="${index}"><div class="tag-name-line"><input data-tag-name="${index}" aria-label="标签 ${esc(tag.original)} 的名称" value="${esc(tag.name)}" autocomplete="off"></div><span class="tag-usage" title="关联的 Entry 与 Workflow 总数" aria-label="关联 ${tag.count} 条收藏">${tag.count}</span><button class="tag-highlight" data-highlight-draft="${index}" aria-pressed="${tag.highlighted}" title="${tag.highlighted?'取消高亮':'高亮标签'}" aria-label="${tag.highlighted?'取消高亮':'高亮'} ${esc(tag.name||tag.original)}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3z"/></svg></button><button class="tag-remove" data-remove-draft="${index}" title="移除标签" aria-label="移除标签 ${esc(tag.name||tag.original)}">×</button></div>`).join(''):'<p class="hint tag-empty">'+(q?'没有匹配的标签':'暂无标签')+'</p>';
  updateTagDraftState();
}
function saveTagEdits(){
  if(!tagDraft||!tagDraftDirty())return;
  $('#tagManagerError').hidden=true;
  const renamed=tagDraft.map(t=>({...t,name:uniqueTags([t.name])[0]||''}));
  const invalid=renamed.findIndex(t=>!t.removed&&!t.name);
  if(invalid>=0){$('#tagSearch').value='';renderTagManager();$('#tagManagerError').hidden=false;$('#tagManagerError').textContent='标签名称不能为空；移除标签请点右上角 ×。';$('[data-tag-name="'+invalid+'"]').focus();return;}
  // Map every original name once: simultaneous edits cannot cascade into one another.
  const canonical=new Map();
  [...renamed.filter(t=>t.name===t.original),...renamed.filter(t=>t.name!==t.original)].forEach(t=>{if(!t.removed&&!canonical.has(t.name.toLocaleLowerCase()))canonical.set(t.name.toLocaleLowerCase(),t.name);});
  const mapping=new Map(renamed.map(t=>[t.original,t.removed?null:canonical.get(t.name.toLocaleLowerCase())]));
  const transform=tags=>uniqueTags(tags.flatMap(t=>mapping.has(t)?(mapping.get(t)?[mapping.get(t)]:[]):[t]));
  const next=clone(data);
  next.highlightedTags=uniqueTags(renamed.filter(t=>!t.removed&&t.highlighted).map(t=>mapping.get(t.original)));
  let changed=JSON.stringify(next.highlightedTags)!==JSON.stringify(data.highlightedTags||[]);
  [...next.items,...next.workflows].forEach(item=>{const tags=transform(item.tags);if(JSON.stringify(tags)!==JSON.stringify(item.tags)){item.tags=tags;item.updatedAt=Date.now();changed=true;}});
  if(!changed){closeDialog('tagManager',true);return;}
  if(!commit(next))return;
  closeDialog('tagManager',true);toast(typeof DESKTOP!=='undefined'&&DESKTOP?'已提交标签修改':'标签修改已保存');
}

function stamp(){const d=new Date(),pad=n=>String(n).padStart(2,'0');return d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'-'+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds());}
function download(name,text,mime){const url=URL.createObjectURL(text instanceof Blob?text:new Blob([text],{type:mime+';charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}
function exportHtml(){const snapshot=clone(data);snapshot.savedAt=Math.max(Date.now(),data.savedAt);const json=JSON.stringify(snapshot).replace(/</g,'\\u003c');const html=cleanHtml.replace(/(<script\b[^>]*\bid="seed"[^>]*>)[\s\S]*?(<\/script>)/,()=>'<script type="application/json" id="seed">'+json+'<\/script>');download('词匣-备份-'+stamp()+'.html',html,'text/html');toast('已发起 HTML 备份下载，请在下载目录中确认文件。');}
function exportBlankHtml(){
  const snapshot={schemaVersion:2,libraryId:'chest-'+uid(),savedAt:Date.now(),items:[],workflows:[],highlightedTags:[],wfL1Order:[],wfL2Order:{},collapsedGroups:[]};
  const json=JSON.stringify(snapshot).replace(/</g,'\\u003c');
  const html=cleanHtml.replace(/(<script\b[^>]*\bid="seed"[^>]*>)[\s\S]*?(<\/script>)/,()=>'<script type="application/json" id="seed">'+json+'<\/script>');
  download('词匣-空白模版-'+stamp()+'.html',html,'text/html');
  toast('已发起空白模版下载，当前收藏保持不变。');
}
async function exportZip(shared=false){
  shared=shared===true;
  if(typeof DESKTOP==='undefined'||!DESKTOP){toast('请从便携版启动后下载 ZIP；独立 HTML 无法读取程序文件夹。',true);return;}
  if(!shared&&(isDirty()||tagDraftDirty())){toast('请先保存或取消正在编辑的内容。',true);return;}
  const button=$(shared?'#sharePackage':'#exportZip');button.disabled=true;button.textContent='打包中…';
  try{
    if(!shared){
      if(conflict)throw new Error('存档已在其他窗口更新，请刷新后再下载 ZIP。');
      if(diskPending&&!diskWriting)await flushDisk();
      const deadline=Date.now()+15000;
      while(diskWriting&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,80));
      if(diskWriting||diskPending||diskState!=='saved')throw new Error('还有内容未写入文件，请完成保存后再下载 ZIP。');
    }
    const headers={'X-Chest-Token':DESKTOP.token};if(!shared)headers['X-Chest-Revision']=String(diskRevision);
    const response=await fetch(shared?'/api/share-zip':'/api/zip',{headers});
    if(response.status===404)throw new Error('服务需要更新：请点击 Exit 退出，再双击“启动词匣.cmd”后重试。');
    if(response.status===409)throw new Error('存档已更新，请刷新页面后再下载 ZIP。');
    if(!response.ok){let message='ZIP 打包失败，请重试。';try{message=(await response.json()).error||message;}catch(e){}throw new Error(message);}
    download((shared?'词匣-分享示例-':'词匣-便携版-')+stamp()+'.zip',await response.blob(),'application/zip');
    if(!shared)recordHistory('ZIP');
    toast(shared?'已发起分享包下载，仅包含程序和示例；解压后运行启动脚本即可。':'已发起 ZIP 下载；请完整解压后再运行启动脚本。');
  }catch(error){toast(error.message,true);}
  finally{button.disabled=false;button.textContent=shared?'分享给其他人':'下载 ZIP';}
}
function refreshShareButton(){
  const portable=typeof DESKTOP!=='undefined'&&!!DESKTOP;$('#sharePackage').disabled=!portable;
  $('#sharePackage').title=portable?'下载仅含程序和示例的 ZIP，不包含当前存档和历史备份；首次启动自动载入示例':'请从便携版启动后分享；独立 HTML 无法读取程序文件夹';
}
function exportJson(){download('词匣-数据-'+stamp()+'.json',JSON.stringify(data,null,2),'application/json');toast('已发起 JSON 备份下载。');}
function recordHistory(type){
  const key=type==='ZIP'?':lastZipDownload':type==='MERGE'?':lastMerge':null;if(!key)return;
  try{localStorage.setItem(KEY+key,String(Date.now()));}catch(e){}
  refreshDataDialog();
}
function refreshSaveDialog(){
  try{
    let time=Number(localStorage.getItem(KEY+':lastZipDownload'));
    if(!Number.isFinite(time)||time<=0){
      const previous=JSON.parse(localStorage.getItem(KEY+':lastDownload')||'null');
      time=previous?.type==='ZIP'&&Number.isFinite(previous.time)?previous.time:0;
    }
    $('#lastDownload').textContent='最近下载 ZIP：'+(time>0?dateLabel(time):'尚未记录');
  }catch(e){$('#lastDownload').textContent='最近下载 ZIP：暂不可读取';}
  const portable=typeof DESKTOP!=='undefined'&&!!DESKTOP;$('#exportZip').disabled=!portable;$('#exportZip').title=portable?'下载程序、当前存档及历史备份；解压后可独立启动':'请从便携版启动后下载；独立 HTML 无法读取程序文件夹';
}
function refreshDataDialog(){
  refreshSaveDialog();updateSaveStatus();
  try{const t=Number(localStorage.getItem(KEY+':lastMerge'));$('#lastBackup').textContent='最近合并：'+(Number.isFinite(t)&&t>0?dateLabel(t):'尚未记录');}
  catch(e){$('#lastBackup').textContent='最近合并：暂不可读取';}
}


// Ignore card lifecycle counters/timestamps; object key order is immaterial.
function mergeRecordKey(record){
  const stable=value=>{
    if(value===null||typeof value!=='object')return JSON.stringify(value);
    if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
    return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
  };
  return '{'+Object.keys(record).filter(key=>!['updatedAt','createdAt','usageCount'].includes(key)).sort().map(key=>JSON.stringify(key)+':'+stable(record[key])).join(',')+'}';
}
function repairMergeIds(archive){
  const nodes=[...archive.items,...(archive.workflows||[]).flatMap(record=>[record,...(Array.isArray(record?.steps)?record.steps:[])])].filter(record=>record&&typeof record==='object'&&!Array.isArray(record));
  const reserved=new Set(nodes.map(record=>record.id).filter(id=>typeof id==='string'&&id)),seen=new Set();let changed=0;
  for(const record of nodes){
    if(typeof record.id!=='string'||!record.id)continue;
    if(seen.has(record.id)){let id;do{id=uid();}while(reserved.has(id));record.id=id;reserved.add(id);changed++;}
    seen.add(record.id);
  }
  return changed;
}
function validateMergeArchive(raw){
  if(!raw||typeof raw!=='object'||!Array.isArray(raw.items)||(raw.workflows!==undefined&&!Array.isArray(raw.workflows)))throw new Error('需要包含 items 数组和可选的 workflows 数组');
  // Duplicate IDs are allowed here: differing versions must survive the merge.
  const validation=clone(raw);repairMergeIds(validation);normalize(validation);
}
function mergeArchives(current,imports){
  const sources=[current,...imports],next=clone(current);let total=0,removed=0;
  sources.forEach(validateMergeArchive);
  for(const field of ['items','workflows']){
    const distinct=new Map();
    for(const source of sources)for(const record of source[field]||[]){
      total++;const key=mergeRecordKey(record),previous=distinct.get(key);
      if(!previous)distinct.set(key,clone(record));
      else{removed++;if((Number(record.updatedAt)||0)>(Number(previous.updatedAt)||0))distinct.set(key,clone(record));}
    }
    next[field]=[...distinct.values()];
  }
  // Preserve current preferences and include imported tag/group metadata.
  for(const field of ['highlightedTags','collapsedGroups','wfL1Order']){
    next[field]=[...new Set(sources.flatMap(source=>Array.isArray(source[field])?source[field]:[]).filter(value=>typeof value==='string'))];
  }
  const orders=new Map();
  for(const source of sources)if(source.wfL2Order&&typeof source.wfL2Order==='object'&&!Array.isArray(source.wfL2Order)){
    for(const [category,values] of Object.entries(source.wfL2Order))if(Array.isArray(values))orders.set(category,[...new Set([...(orders.get(category)||[]),...values.filter(value=>typeof value==='string')])]);
  }
  next.wfL2Order=Object.fromEntries(orders);
  const remapped=repairMergeIds(next);
  return {next:normalize(next),total,removed,remapped};
}
let mergingData=false;
async function mergeDataFiles(files){
  if(!files?.length||mergingData)return false;
  if(isDirty()||tagDraftDirty()){toast('请先保存或取消正在编辑的内容。',true);return false;}
  const portable=typeof DESKTOP!=='undefined'&&!!DESKTOP;
  if(conflict||(portable&&diskState==='loading')){toast('请等待存档读取完成；如有其他窗口更新，请刷新后再合并。',true);return false;}
  mergingData=true;const button=$('#mergeData');button.disabled=true;button.textContent='合并中…';
  try{
    const imports=[];
    for(const file of files){
      try{const raw=JSON.parse((await file.text()).replace(/^\uFEFF/,''));validateMergeArchive(raw);imports.push(raw);}
      catch(error){throw new Error(file.name+'：'+error.message);}
    }
    if(conflict)throw new Error('其他窗口已更新存档，请刷新后重新合并。');
    // Use the current data after file reading, so intervening local changes are included.
    const {next,removed}=mergeArchives(data,imports);
    try{localStorage.setItem(KEY+':beforeMerge',JSON.stringify(data));}
    catch(error){if(!portable)throw new Error('无法保存合并前的恢复副本，请先导出 JSON 并释放浏览器存储空间。');}
    if(!commit(next))return false;
    recordHistory('MERGE');clearFilters();
    toast('合并完成：'+next.items.length+' 条 Entry、'+next.workflows.length+' 条 Workflow，去重 '+removed+' 条。'+(memoryOnly?'请立即下载备份保存。':''),memoryOnly);
    return true;
  }catch(error){toast('合并失败，原数据未变。'+error.message,true);return false;}
  finally{mergingData=false;button.disabled=false;button.textContent='合并 DATA';}
}

async function importFile(file){
  try{const raw=JSON.parse(await file.text()),next=normalize(raw);const steps=next.workflows.reduce((n,w)=>n+w.steps.length,0);if(!await requestConfirmation(`导入后将替换当前 ${data.items.length} 条 Entry 和 ${data.workflows.length} 个Workflow。\n\n新数据：${next.items.length} 条 Entry、${next.workflows.length} 个Workflow，共 ${steps} 个步骤。\n\n确定导入吗？`))return false;
    if(conflict){toast('另一个页面已更新收藏，请重新打开后再导入。',true);return false;}
    try{localStorage.setItem(KEY+':beforeImport',JSON.stringify(data));}catch(e){if(!await requestConfirmation('无法保存导入前的恢复副本。建议先取消并导出备份，仍要继续导入吗？'))return false;}
    if(!commit(next))return false;clearFilters();refreshDataDialog();toast(memoryOnly?'已导入本页，请立即导出备份':'导入成功',memoryOnly);return true;
  }catch(e){toast('导入失败：'+e.message,true);return false;}
}


// Deliberate hover opens; a short grace period lets the pointer return to the palette.
let paletteOpenTimer=0,palettePending=null;
const paletteCloseTimers=new WeakMap();
function cancelPaletteOpen(){clearTimeout(paletteOpenTimer);paletteOpenTimer=0;palettePending=null;}
function cancelPaletteClose(control){clearTimeout(paletteCloseTimers.get(control));paletteCloseTimers.delete(control);}
function schedulePaletteClose(control){
  if(!control.dataset.hoverOpened)return;
  cancelPaletteClose(control);
  paletteCloseTimers.set(control,setTimeout(()=>{
    paletteCloseTimers.delete(control);
    if(!control.isConnected||control.matches(':hover')||control.contains(document.activeElement))return;
    delete control.dataset.hoverOpened;control.open=false;
  },300));
}
$('#collection').addEventListener('pointerover',e=>{
  if(e.pointerType==='touch'||compareSelection.active)return;
  const control=e.target.closest('.card-highlight-control');
  if(!control||control.contains(e.relatedTarget))return;
  cancelPaletteClose(control);cancelPaletteOpen();
  if(control.open)return;
  palettePending=control;
  paletteOpenTimer=setTimeout(()=>{
    paletteOpenTimer=0;palettePending=null;
    if(!control.isConnected||control.open||!control.matches(':hover')||compareSelection.active)return;
    control.dataset.hoverOpened='true';control.open=true;
  },200);
});
$('#collection').addEventListener('pointerout',e=>{
  const control=e.target.closest('.card-highlight-control');
  if(!control||control.contains(e.relatedTarget))return;
  if(palettePending===control)cancelPaletteOpen();
  schedulePaletteClose(control);
});
$('#collection').addEventListener('focusout',e=>{
  const control=e.target.closest('.card-highlight-control');
  if(control&&!control.contains(e.relatedTarget))schedulePaletteClose(control);
});
$('#collection').addEventListener('toggle',e=>{
  const control=e.target;
  if(control.matches('.card-highlight-control')&&!control.open){cancelPaletteClose(control);delete control.dataset.hoverOpened;}
},true);
// Explicit clicks and Escape win over any queued hover opening.
document.addEventListener('click',cancelPaletteOpen,true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')cancelPaletteOpen();},true);

initializeComparison();
document.addEventListener('click',e=>{
  const groupButton=e.target.closest('[data-group-action]');
  if(groupButton){
    const category=groupButton.closest('.project-group').dataset.groupCategory;
    if(groupButton.dataset.groupAction==='toggle'){
      if(setGroupCollapsed(category,!isGroupCollapsed(category))){
        $$('#collection .project-group').find(g=>g.dataset.groupCategory===category)?.querySelector('[data-group-action=toggle]')?.focus({preventScroll:true});
      }
    }else{
      if(isGroupCollapsed(category)&&!setGroupCollapsed(category,false))return;
      openEditor(view.type,null,{l1:category==='未分类'?'':category});
    }
    return;
  }

  const close=e.target.closest('[data-close]');if(close){closeDialog(close.dataset.close);return;}
  const newButton=e.target.closest('[data-new]');if(newButton){$('.mobile-new').open=false;openEditor(newButton.dataset.new);return;}
  const tab=e.target.closest('[data-type]');if(tab){view.type=tab.dataset.type;view.category='';view.subcategory='';render();return;}
  const tag=e.target.closest('[data-tag]');if(tag){toggleTagInSearch(tag.dataset.tag);return;}
  const remove=e.target.closest('[data-remove]');if(remove){if(remove.dataset.remove==='all')clearFilters();else{view[remove.dataset.remove]='';if(remove.dataset.remove==='category')view.subcategory='';render();}return;}
  const highlight=e.target.closest('[data-highlight-mode],[data-duplicate-swatch]');if(highlight){const card=highlight.closest('.item');setCardHighlight(card.dataset.kind,card.dataset.id,highlight.dataset.highlightMode||highlight.dataset.duplicateSwatch);return;}
  const action=e.target.closest('[data-action]');if(action){const card=action.closest('.item'),{kind,id}=card.dataset,item=lookup(kind,id);card.querySelector('.more')?.removeAttribute('open');switch(action.dataset.action){
    case 'open':openReader(kind,id);break;case 'match':openReader(kind,id,Number(action.dataset.step));break;
    case 'copy':if(variables(item.content).length){openReader(kind,id);openVariablePanel();toast('可先填写变量，再复制全文。');}else copyRecord(kind,id,item.content);break;
    case 'edit':openEditor(kind,id);break;case 'duplicate':duplicate(kind,id);break;case 'delete':deleteRecord(kind,id);break;
    case 'to-workflow':openEditor('workflow',null,{name:item.title+' · Workflow',tags:[...item.tags],steps:[{id:uid(),title:item.title,content:item.content}]});break;
  }return;}
  $$('.more[open],.card-highlight-control[open]').forEach(d=>{if(!d.contains(e.target))d.open=false;});
  const surface=e.target.closest('#collection .item');
  if(surface&&!e.defaultPrevented&&!e.target.closest('button,a,input,textarea,select,summary,details,[contenteditable]')){
    const selection=window.getSelection();
    if(selection&&!selection.isCollapsed&&(surface.contains(selection.anchorNode)||surface.contains(selection.focusNode)))return;
    openReader(surface.dataset.kind,surface.dataset.id);
  }
});
$$('dialog').forEach(d=>{d.addEventListener('cancel',e=>{e.preventDefault();closeDialog(d.id);});d.addEventListener('click',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog(d.id);});});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#readerVars').hidden){e.preventDefault();e.stopImmediatePropagation();closeVariablePanel(true);} },true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')$$('.card-highlight-control[open]').forEach(d=>d.open=false);});
$('#newPrompt').onclick=()=>openEditor('prompt');$('#newWorkflow').onclick=()=>openEditor('workflow');
$('#clearSearch').onclick=e=>{e.preventDefault();view.sort='used';clearFilters();$('#search').focus({preventScroll:true});};
$('#search').oninput=e=>{view.search=e.target.value;render();};$('#sort').onchange=e=>{view.sort=e.target.value;render();};


$('#editorForm').onsubmit=e=>{e.preventDefault();saveEditor();};
$('#tagEntry').onkeydown=e=>{
  if(e.isComposing||e.keyCode===229)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if($('#editorTagMenu').hidden)openEditorTagMenu();moveEditorTagOption(e.key==='ArrowDown'?1:-1);}
  else if(e.key==='Enter'){e.preventDefault();if(!$('#editorTagMenu').hidden&&editorTagActive>=0)toggleEditorTag(editorTagOptions[editorTagActive]);else{addPendingTags();openEditorTagMenu();}}
  else if([',','，',';','；'].includes(e.key)){e.preventDefault();addPendingTags();openEditorTagMenu();}
  else if(e.key==='Tab')closeEditorTagMenu();
};
$('#editTagChips').onclick=e=>{
  const button=e.target.closest('[data-edit-tag]');
  if(button){edit.tags.splice(Number(button.dataset.editTag),1);renderEditTags();return;}

  $('#tagEntry').focus({preventScroll:true});if($('#editorTagMenu').hidden)openEditorTagMenu();
};

$('#addStep').onclick=()=>{const step={id:uid(),title:'',content:''};edit.steps.push(step);edit.activeStep=step.id;renderEditSteps();focusEditStep(step.id);};
$('#editSteps').oninput=e=>{
  if(!edit)return;const field=e.target.dataset.stepField;if(!field)return;
  const id=field==='content'?e.target.dataset.stepId:e.target.closest('[data-step-id]').dataset.stepId,step=edit.steps.find(step=>step.id===id);if(!step)return;step[field]=e.target.value;
  if(field==='title'){e.target.title=e.target.value;syncEditStepContent();}
};
$('#editSteps').addEventListener('focusin',e=>{if(e.target.matches('input[data-step-field="title"]'))selectEditStep(e.target.closest('[data-step-id]').dataset.stepId);});
$('#editSteps').onkeydown=e=>{if(e.target.matches('input[data-step-field="title"]')&&e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$('#stepEditorContent').focus();}};
$('#editSteps').onclick=async e=>{
  if(e.target.closest('input,textarea,.step-drag'))return;
  const row=e.target.closest('#stepDirectory [data-step-id]');if(!row)return;
  const session=edit,id=row.dataset.stepId,index=edit.steps.findIndex(step=>step.id===id),button=e.target.closest('[data-step-action]'),action=button?.dataset.stepAction||'select';if(index<0||button?.disabled)return;
  if(action==='select'){selectEditStep(id);return;}
  if(action==='remove'){
    const step=edit.steps[index];if((step.title||step.content)&&!await requestConfirmation('删除第 '+(index+1)+' 步？关闭整个编辑窗口而不保存可放弃此修改。'))return;
    if(edit!==session)return;const current=edit.steps.findIndex(step=>step.id===id);if(current<0)return;edit.steps.splice(current,1);
    if(edit.activeStep===id)edit.activeStep=edit.steps[Math.min(current,edit.steps.length-1)]?.id||null;
  }else{const to=index+(action==='up'?-1:1);if(to<0||to>=edit.steps.length)return;[edit.steps[index],edit.steps[to]]=[edit.steps[to],edit.steps[index]];}
  renderEditSteps();focusEditStep(action==='remove'?edit.activeStep:id,'.step-select');
};
let editStepDrag=null,editStepDragOrigin=null;
$('#stepDirectory').addEventListener('pointerdown',e=>{
  const row=e.target.closest('[data-step-id]');
  const allowed=row&&e.button===0&&!e.target.closest('input,textarea,[contenteditable],button:not(.step-drag):not(.step-select)');
  editStepDragOrigin=allowed?row.dataset.stepId:null;
  if(row){row.draggable=!!allowed;row.style.webkitUserDrag=allowed?'element':'none';}
});
$('#stepDirectory').addEventListener('pointerup',()=>{if(!editStepDrag)$$('#stepDirectory .step-note').forEach(row=>{row.draggable=true;row.style.webkitUserDrag='element';});});
function clearEditStepDrag(){editStepDrag=null;editStepDragOrigin=null;$$('#stepDirectory .step-note').forEach(row=>{row.draggable=true;row.style.webkitUserDrag='element';row.classList.remove('dragging','drop-before','drop-after');});}
$('#stepDirectory').addEventListener('dragstart',e=>{
  const row=e.target.closest('[data-step-id]');if(!row||row.dataset.stepId!==editStepDragOrigin){e.preventDefault();return;}
  editStepDrag={session:edit,id:row.dataset.stepId};e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',row.dataset.stepId);e.dataTransfer.setDragImage(row,20,20);row.classList.add('dragging');
});
$('#stepDirectory').addEventListener('dragover',e=>{
  if(!editStepDrag||editStepDrag.session!==edit)return;e.preventDefault();e.dataTransfer.dropEffect='move';
  $$('#stepDirectory .step-note').forEach(row=>row.classList.remove('drop-before','drop-after'));
  const row=e.target.closest('[data-step-id]');if(row&&row.dataset.stepId!==editStepDrag.id){const rect=row.getBoundingClientRect();row.classList.add(e.clientY>rect.top+rect.height/2?'drop-after':'drop-before');}
  const directory=$('#stepDirectory'),rect=directory.getBoundingClientRect();if(e.clientY<rect.top+26)directory.scrollTop-=12;else if(e.clientY>rect.bottom-26)directory.scrollTop+=12;
});
$('#stepDirectory').addEventListener('drop',e=>{
  if(!editStepDrag||editStepDrag.session!==edit)return;e.preventDefault();
  const {id}=editStepDrag,row=e.target.closest('[data-step-id]');
  if(row){const rect=row.getBoundingClientRect();moveEditStep(id,row.dataset.stepId,e.clientY>rect.top+rect.height/2);}
  else if(edit.steps.length)moveEditStep(id,edit.steps.at(-1).id,true);
  clearEditStepDrag();focusEditStep(id,'.step-select');
});
$('#stepDirectory').addEventListener('dragend',clearEditStepDrag);
$('#stepDirectory').addEventListener('dragleave',e=>{if(!$('#stepDirectory').contains(e.relatedTarget))$$('#stepDirectory .step-note').forEach(row=>row.classList.remove('drop-before','drop-after'));});
$('#pickPrompt').onclick=()=>{$('#pickerSearch').value='';renderPicker();showDialog('picker');$('#pickerSearch').focus();};$('#pickerSearch').oninput=renderPicker;$('#pickerClear').onclick=()=>{$('#pickerSearch').value='';renderPicker();$('#pickerSearch').focus();};
$('#pickerList').onclick=e=>{const b=e.target.closest('[data-pick]');if(!b)return;const x=lookup('prompt',b.dataset.pick),s={id:uid(),title:x.title,content:x.content};if(edit.steps.length===1&&!edit.steps[0].content&&!edit.steps[0].title)edit.steps=[];edit.steps.push(s);edit.activeStep=s.id;renderEditSteps();closeDialog('picker');toast('已添加独立副本，原 Entry 不受修改影响。');};
function setTheme(theme,persist=false){
  const dark=theme==='dark';document.documentElement.dataset.theme=dark?'dark':'light';
  const button=$('#themeToggle'),label=dark?'切换浅色模式':'切换深色模式';button.setAttribute('aria-pressed',String(dark));button.setAttribute('aria-label',label);button.title=label;
  if(persist)try{localStorage.setItem('prompt-chest-theme',dark?'dark':'light');}catch(error){}
}
$('#themeToggle').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark',true);
window.addEventListener('storage',event=>{if(event.key==='prompt-chest-theme')setTheme(event.newValue==='dark'?'dark':'light');});
setTheme(document.documentElement.dataset.theme);

$('#readerVarsToggle').onclick=()=>$('#readerVars').hidden?openVariablePanel():closeVariablePanel(true);
document.addEventListener('pointerdown',e=>{if(!$('#readerVars').hidden&&!e.target.closest('#readerVars,#readerVarsToggle,[data-reader-variable]'))closeVariablePanel();});
window.addEventListener('resize',()=>{if(!$('#readerVars').hidden)$('#reader').style.setProperty('--variable-panel-top',($('#reader>.dialog-head').offsetHeight-1)+'px');});
$('#readerContent').addEventListener('click',e=>{const target=e.target.closest('[data-reader-variable]');if(target)openVariablePanel(target.dataset.readerVariable);});
$('#readerContent').addEventListener('keydown',e=>{const target=e.target.closest('[data-reader-variable]');if(target&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openVariablePanel(target.dataset.readerVariable);}});
$('#readerVars').oninput=e=>{
  if(e.target.dataset.variable===undefined)return;
  readValues[e.target.dataset.variable]=e.target.value;
  e.target.style.height='auto';e.target.style.height=Math.min(280,Math.max(84,e.target.scrollHeight+8))+'px';
  updateVariableStatus();copiedSteps.clear();$('#readerCopy').textContent='复制';$('#readerCopyStep').textContent='复制';
};
$('#readerCopy').onclick=async()=>{const b=$('#readerCopy'),session=reading,{kind,id}=session;b.disabled=true;try{if(await copyRecord(kind,id,substitute(lookup(kind,id).content))){if(reading===session)b.textContent='已复制';}}finally{if(reading===session)b.disabled=false;}};
$('#readerClone').onclick=()=>{const {kind,id}=reading;closeDialog('reader');duplicate(kind,id);};
$('#readerEdit').onclick=()=>{const {kind,id}=reading;closeDialog('reader');openEditor(kind,id);};
$('#readerCopyRow').onclick=async e=>{
  const b=e.target.closest('[data-copy-step]');if(b){const {kind,id}=reading,s=lookup(kind,id).steps.find(x=>x.id===b.dataset.copyStep);b.disabled=true;try{if(await copyRecord(kind,id,substitute(s.content))){if(b.dataset.copyStep===s.id)b.textContent='已复制';copiedSteps.add(s.id);}}finally{b.disabled=false;}return;}
  const save=e.target.closest('[data-save-step]');if(save){const wf=lookup(reading.kind,reading.id),s=wf.steps.find(x=>x.id===save.dataset.saveStep);openEditor('prompt',null,{title:s.title||wf.name+' · 步骤',content:s.content,tags:[...wf.tags]});}
};
$('#manageTags').onclick=openTagManager;$('#tagSearch').oninput=renderTagManager;
$('#tagManagerList').oninput=e=>{
  const index=e.target.dataset.tagName;if(index===undefined||!tagDraft)return;
  tagDraft[Number(index)].name=e.target.value;$('#tagManagerError').hidden=true;
  const remove=e.target.closest('.tag-edit-item').querySelector('.tag-remove');remove.setAttribute('aria-label','移除标签 '+(e.target.value||tagDraft[Number(index)].original));updateTagDraftState();
};
$('#tagManagerList').onclick=e=>{
  const highlight=e.target.closest('[data-highlight-draft]');
  if(highlight&&tagDraft){
    const index=Number(highlight.dataset.highlightDraft),tag=tagDraft[index];tag.highlighted=!tag.highlighted;
    highlight.closest('.tag-edit-item').classList.toggle('tag-emphasis',tag.highlighted);
    highlight.setAttribute('aria-pressed',String(tag.highlighted));
    highlight.title=tag.highlighted?'取消高亮':'高亮标签';highlight.setAttribute('aria-label',(tag.highlighted?'取消高亮':'高亮')+' '+(tag.name||tag.original));
    updateTagDraftState();return;
  }
  const button=e.target.closest('[data-remove-draft]');if(!button||!tagDraft)return;
  const index=Number(button.dataset.removeDraft);tagDraft[index].removed=true;renderTagManager();
  const inputs=$$('#tagManagerList input');(inputs.find(i=>Number(i.dataset.tagName)>index)||inputs.at(-1)||$('#saveTags')).focus();
};
$('#saveTags').onclick=saveTagEdits;$('#cancelTags').onclick=()=>closeDialog('tagManager',true);
$('#clearCopyCounts').onclick=()=>{refreshShareButton();showDialog('clearDialog');};
$('#sharePackage').onclick=()=>exportZip(true);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&$('#confirmDialog').open){e.preventDefault();e.stopImmediatePropagation();finishConfirmation(false);}
},true);
$('#confirmCancel').onclick=()=>finishConfirmation(false);
$('#confirmAccept').onclick=()=>finishConfirmation(true);
$('#clearUsageTraces').onclick=clearCopyCounts;
$('#exportBlankHtml').onclick=exportBlankHtml;
$('#openData').onclick=()=>{refreshDataDialog();showDialog('dataDialog');};$('#quickBackup').onclick=()=>{refreshSaveDialog();showDialog('saveDialog');};$('#exportHtmlButton').onclick=exportHtml;$('#exportJson').onclick=exportJson;$('#exportZip').onclick=()=>exportZip();
$('#mergeData').onclick=()=>$('#mergeFiles').click();$('#mergeFiles').onchange=async e=>{const files=[...e.target.files];e.target.value='';await mergeDataFiles(files);};
$('#importJson').onclick=()=>$('#importFile').click();$('#importFile').onchange=async e=>{if(e.target.files[0])await importFile(e.target.files[0]);e.target.value='';};
document.addEventListener('keydown',e=>{
  if($('#confirmDialog').open){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s')e.preventDefault();return;}
  if(e.isComposing)return;const typing=e.target.matches('input,textarea,select,[contenteditable]');
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if($('#editor').open)saveEditor();else if($('#tagManager').open)saveTagEdits();else exportHtml();return;}
  if(typing||$$('dialog[open]').length||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='/'){e.preventDefault();$('#search').focus();}else if(e.key.toLowerCase()==='n'){e.preventDefault();openEditor(view.type==='workflow'?'workflow':'prompt');}
});
window.addEventListener('beforeunload',e=>{if(isDirty()||tagDraftDirty()||memoryOnly||(DESKTOP&&(diskWriting||diskPending||diskState==='error'))){e.preventDefault();e.returnValue='';}});
matchMedia('(max-width:640px)').addEventListener('change',renderTags);
window.addEventListener('storage',e=>{if(e.key!==KEY||!e.newValue)return;try{if(DESKTOP){conflict=true;announce('另一个窗口有修改。请先保留本页未保存的内容，然后重新打开以读取文件。');return;}const newer=normalize(JSON.parse(e.newValue));if(newer.savedAt<=data.savedAt)return;if(isDirty()||memoryOnly||$$('dialog[open]').length){conflict=true;announce('另一个页面更新了收藏。请先保留本页正在编辑的内容，再重新打开，避免覆盖较新的数据。');}else{data=newer;savedRevision=newer.savedAt;updateSaveStatus();render();toast('已同步另一个页面的更新');}}catch(err){}});
function selectReadStep(index){
  const steps=$$('.run-step');
  steps.forEach((s,i)=>{s.hidden=i!==index;const b=s.querySelector('.run-body');b.hidden=false;});
  $$('#stepNav button').forEach((b,i)=>{b.classList.toggle('active',i===index);b.setAttribute('aria-current',i===index?'step':'false');});
  const active=steps[index];
  if(active){const id=active.dataset.readStep;$('#readerSaveStep').dataset.saveStep=id;$('#readerCopyStep').dataset.copyStep=id;$('#readerCopyStep').textContent=copiedSteps.has(id)?'已复制':'复制';}
  $('#readerScroll').scrollTop=0;
}
function setupStepNav(kind,item,stepIndex){
  $('#stepNav').hidden=kind!=='workflow';$('#reader').classList.toggle('workflow-reader',kind==='workflow');
  $('#stepNav').innerHTML=kind==='workflow'?'<p class="step-nav-label">步骤</p>'+item.steps.map((s,i)=>`<button data-read-index="${i}"><span>${String(i+1).padStart(2,'0')}</span>${esc(s.title||'步骤 '+(i+1))}</button>`).join(''):'';
  if(kind==='workflow')selectReadStep(stepIndex===null?0:stepIndex);
}
$('#stepNav').onclick=e=>{const b=e.target.closest('[data-read-index]');if(b)selectReadStep(Number(b.dataset.readIndex));};
$('.brand').onclick=e=>{e.preventDefault();clearFilters();};
async function flushDisk(){
  if(!DESKTOP||diskWriting||!diskPending||conflict)return;
  diskWriting=true;diskState='saving';updateSaveStatus();
  while(diskPending&&!conflict){
    const snapshot=diskPending;diskPending=null;
    try{
      const response=await fetch('/api/save',{method:'POST',headers:{'Content-Type':'application/json','X-Chest-Token':DESKTOP.token},body:JSON.stringify({baseRevision:diskRevision,json:JSON.stringify(snapshot)})});
      const result=await response.json();
      if(!response.ok){if(response.status===409)conflict=true;throw new Error(result.error||'无法写入存档');}
      diskRevision=result.savedAt;memoryOnly=false;diskState=diskPending?'saving':'saved';diskFailure='';announce('');
    }catch(error){diskPending=diskPending||snapshot;diskState='error';diskFailure=error.message;announce(conflict?'存档已被另一个窗口更新。本页修改尚未写入，请先导出 HTML 保留，再重新打开。':'自动保存失败，本页内容仍保留。请重试保存，或导出 HTML 留档。');break;}
  }
  diskWriting=false;updateSaveStatus();
}
$('#retryDisk').onclick=()=>{if(conflict){toast('请先导出 HTML 保留本页内容，再重新打开。',true);return;}flushDisk();};
$('#quitDesktop').onclick=async()=>{
  if(isDirty()||tagDraftDirty()){toast('请先保存或取消正在编辑的内容。',true);return;}
  if(diskPending&&!conflict)await flushDisk();
  if(diskWriting||diskPending||diskState!=='saved'){toast('还有内容未写入文件，请先完成保存。',true);return;}
  if(!await requestConfirmation('退出词匣？其他打开的词匣窗口也会断开本地服务。'))return;
  try{const response=await fetch('/api/shutdown',{method:'POST',headers:{'X-Chest-Token':DESKTOP.token}});if(!response.ok)throw new Error('退出失败');document.body.innerHTML='<main style="max-width:600px;margin:15vh auto;padding:24px"><h1>词匣已退出</h1><p>收藏已保存在 data/prompts.json。下次双击“启动词匣”即可继续。</p><p>现在可以关闭此窗口。</p></main>';}catch(e){toast('未能退出，请稍后重试。',true);}
};
async function boot(){
  if(!DESKTOP){load();render();return;}
  $('#quitDesktop').hidden=false;
  try{
    const response=await fetch('/api/data',{headers:{'X-Chest-Token':DESKTOP.token}});
    if(!response.ok)throw new Error('无法读取文件');
    const raw=await response.json();
    if(typeof raw.libraryId!=='string'||!raw.libraryId.trim())throw new Error('本地词库缺少标识');
    // A portable folder owns its identity. Keep it when normalizing and saving;
    // the embedded demonstration archive has a different identity.
    baked.libraryId=raw.libraryId;
    data=normalize(raw);diskRevision=data.savedAt;savedRevision=data.savedAt;
    try{localStorage.setItem(KEY,JSON.stringify(data));}catch(e){}
    try{const prefs=JSON.parse(localStorage.getItem(PREF_KEY)||'{}');if(['prompt','workflow'].includes(prefs.type))view.type=prefs.type;}catch(e){}
    diskState='saved';updateSaveStatus();render();
  }catch(e){diskState='error';$('#saveStatus').textContent='未能读取本地存档';$('.save-meta').classList.add('error');announce('本地存档读取失败，请退出后重试。原文件不会被覆盖。');$$('button').forEach(b=>b.disabled=true);}
}
// The guide preference is local to this library; it never changes the archive.
try{$('#quickGuide').open=localStorage.getItem(KEY+':guide')!=='closed';}catch(error){}
$('#quickGuide').addEventListener('toggle',()=>{try{localStorage.setItem(KEY+':guide',$('#quickGuide').open?'open':'closed');}catch(error){}});
$('#helpGuide').onclick=()=>{const guide=$('#quickGuide');guide.open=true;guide.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});guide.querySelector('summary').focus({preventScroll:true});};
$('#guideTry').onclick=()=>{const example=data.items.find(item=>item.id==='c015c7f1-43f6-4f47-9549-9b01a48e3be0')||data.items[0];if(example)openReader('prompt',example.id);else openEditor('prompt');};
$('#guideCreate').onclick=()=>openEditor('prompt');
if(DESKTOP)$('#guideStorage').textContent='便携版：点击编辑页「保存」后写入 data/prompts.json。页面底部可查看保存状态；退出请使用 Exit。';
boot();

function syncFooterSearchLayout(){
  const content=$('#collection'),footer=$('.savebar');if(!content||!footer)return;
  const left=content.getBoundingClientRect().left+'px',height=footer.getBoundingClientRect().height+'px';
  if(footer.style.getPropertyValue('--footer-search-left')!==left)footer.style.setProperty('--footer-search-left',left);
  if(document.documentElement.style.getPropertyValue('--footer-height')!==height)document.documentElement.style.setProperty('--footer-height',height);
}
const readerLayoutObserver=new ResizeObserver(()=>{
  const scroll=$('#readerScroll');
  $('#reader').style.setProperty('--reader-scrollbar',Math.max(0,scroll.offsetWidth-scroll.clientWidth)+'px');
});
readerLayoutObserver.observe($('#readerScroll'));
const footerLayoutObserver=new ResizeObserver(syncFooterSearchLayout);
footerLayoutObserver.observe($('#main'));footerLayoutObserver.observe($('.savebar'));
window.addEventListener('resize',syncFooterSearchLayout);
syncFooterSearchLayout();
