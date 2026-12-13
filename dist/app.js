const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const langs={en:'English','zh-CN':'中文',ja:'日本語'}, fields=['title','note','examples'];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID();let db,api={key:'',region:''},source='en',timer,revision=0,dragId=null,lookupRevision=0,lookupRecord=null;
try{db=JSON.parse(localStorage.getItem('lingua-v1'))}catch{}if(!db||!Array.isArray(db.grammar)||!Array.isArray(db.words))db={grammar:[],words:[]};
function toast(text){$('#toast').textContent=text;$('#toast').style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').style.display='none',3500)}
function persist(){try{localStorage.setItem('lingua-v1',JSON.stringify(db));$('#saveState').textContent='已自动保存';return true}catch{$('#saveState').textContent='保存失败，请导出备份';toast('浏览器存储不可用，请导出备份');return false}}
function view(name){if(name==='words')name='grammar';if(name==='settings'&&!translatorAccess.owner)return;document.body.classList.toggle('grammar-workspace',name==='grammar');$$('.view').forEach(el=>el.hidden=el.id!==name);$$('nav button').forEach(el=>el.classList.toggle('active',el.dataset.view===name));if(name==='grammar')renderGrammar();if(name==='words')renderWords();if(name==='dictation')refreshDictationProgress()}
$$('[data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view));
let translatorAccess = { owner: false, configured: false, shared: false };
const apiSettingsLinks = $$('[data-view="settings"]');
apiSettingsLinks.forEach(button => {
  button.hidden = true;
  button.textContent = '翻译管理';
});
$('#settings').hidden = true;

const sharingPanel = document.createElement('section');
sharingPanel.className = 'settings-card';
sharingPanel.innerHTML = '<h2>翻译共享</h2><p id="sharingState" role="status"></p><button type="button" class="primary" id="sharingToggle" disabled>开启访客翻译</button>';
$('#apiForm').before(sharingPanel);

function showTranslatorAccess() {
  apiSettingsLinks.forEach(button => button.hidden = !translatorAccess.owner);
  $('#apiForm').hidden = translatorAccess.configured;
  $('#sharingToggle').disabled = !translatorAccess.owner || !translatorAccess.configured;
  $('#sharingToggle').textContent = translatorAccess.shared ? '关闭访客翻译' : '开启访客翻译';
  $('#sharingState').textContent = !translatorAccess.configured
    ? '先在 Azure 的生产环境变量中设置 LINGUA_TRANSLATOR_KEY 和区域（如资源要求），即可开启共享。'
    : translatorAccess.shared
      ? '已开放。访客无需登录，每天共用 20,000 字符。'
      : '仅你可以使用翻译。';
}

async function translatorRequest(path, options) {
  const response = await fetch('/api/' + path, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.error || '翻译服务暂不可用');
  return data;
}

$('#sharingToggle').onclick = async () => {
  $('#sharingToggle').disabled = true;
  try {
    translatorAccess = await translatorRequest('translator-access', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shared: !translatorAccess.shared })
    });
  } catch (error) {
    toast(error.message);
  } finally {
    showTranslatorAccess();
  }
};

const translatorReady = translatorRequest('translator-access')
  .then(access => {
    translatorAccess = access;
    if (access.owner && !access.configured) {
      try{api=JSON.parse(sessionStorage.getItem('lingua-api')||localStorage.getItem('lingua-api')||'null')||api;$('#rememberKey').checked=!!localStorage.getItem('lingua-api')}catch{}
      $('#apiKey').value=api.key||'';$('#apiRegion').value=api.region||'';
      apiBadge();
    }
    showTranslatorAccess();
  })
  .catch(() => {});

function apiBadge(){$('#apiBadge').textContent=api.key?'Microsoft · 已配置':'配置翻译 API'}apiBadge();
function formConfig(){return {key:$('#apiKey').value.trim(),region:$('#apiRegion').value.trim()}}
$('#apiForm').onsubmit=e=>{e.preventDefault();api=formConfig();try{sessionStorage.removeItem('lingua-api');localStorage.removeItem('lingua-api');($('#rememberKey').checked?localStorage:sessionStorage).setItem('lingua-api',JSON.stringify(api));$('#apiStatus').textContent='配置已保存。';apiBadge();toast('API 配置已保存');schedule()}catch{$('#apiStatus').textContent='配置仅在本次页面打开期间有效，浏览器禁止保存。';apiBadge()}};
$('#clearKey').onclick=()=>{api={key:'',region:''};try{sessionStorage.removeItem('lingua-api');localStorage.removeItem('lingua-api')}catch{}$('#apiKey').value='';$('#apiRegion').value='';$('#rememberKey').checked=false;$('#apiStatus').textContent='密钥已清除';apiBadge();revision++;clearTimeout(timer)};
const msLang=l=>l==='zh-CN'?'zh-Hans':l;
async function microsoft(path,text,params={},config=api){
  await translatorReady;
  if(config===api && translatorAccess.configured) {
    return translatorRequest('translate-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: path, input: text, source: params.from, target: params.to })
    });
  }
  if(!translatorAccess.owner)throw Error('翻译共享目前已关闭');
if(!config.key)throw Error('请先在 API 设置填写微软 Translator 密钥');const query=new URLSearchParams({'api-version':'3.0',...params});const headers={'Content-Type':'application/json','Ocp-Apim-Subscription-Key':config.key};if(config.region)headers['Ocp-Apim-Subscription-Region']=config.region;let response;try{response=await fetch('https://api.cognitive.microsofttranslator.com/'+path+'?'+query,{method:'POST',headers,body:JSON.stringify([{Text:text}]),signal:AbortSignal.timeout(20000)})}catch{throw Error('网络连接失败或超时，请检查网络后重试')}const data=await response.json();if(!response.ok){const msg=response.status===401||response.status===403?'密钥或区域不正确，或资源无权访问':response.status===429?'请求过快或额度已用完，请检查 Azure 资源':'微软 API 请求失败（'+response.status+'）';throw Error(msg)}return data}
async function translate(text,from,to,config=api){if(from===to)return text;const data=await microsoft('translate',text,{from:msLang(from),to:msLang(to)},config);const result=data?.[0]?.translations?.[0]?.text;if(typeof result!=='string')throw Error('微软 API 返回格式无效');return result}
$('#testApi').onclick=async()=>{const button=$('#testApi');button.disabled=true;$('#apiStatus').textContent='正在测试…';try{const result=await translate('Hello','en','zh-CN',formConfig());$('#apiStatus').textContent='连接成功：Hello → '+result+'。请保存配置。'}catch(e){$('#apiStatus').textContent=e.message}finally{button.disabled=false}};
function updateTargets(){$('#input').lang=source;$$('[data-target]').forEach(el=>el.hidden=el.dataset.target===source)}
$$('[name="source"]').forEach(box=>box.onchange=()=>{source=box.value;$$('[name="source"]').forEach(el=>el.checked=el.value===source);updateTargets();schedule()});
let completedTranslation = null;
function schedule(){revision++;clearTimeout(timer);$('#count').textContent=$('#input').value.length+' / 5000';timer=setTimeout(runTranslation,700)}
async function runTranslation(){await translatorReady;const version=++revision,text=$('#input').value.trim(),from=source;completedTranslation=null;updateTargets();if(!text){Object.keys(langs).forEach(k=>$('#out-'+k).textContent='译文将在这里呈现');$('#status').textContent='等待输入';return}if(!translatorAccess.configured&&(!translatorAccess.owner||!api.key)){
  const message=translatorAccess.owner?'请先配置翻译服务':'翻译共享目前已关闭';
  $('#status').textContent=message;
  Object.keys(langs).filter(k=>k!==from).forEach(k=>$('#out-'+k).textContent=message);
  return;
}$('#status').textContent='正在翻译…';const targets=Object.keys(langs).filter(k=>k!==from);targets.forEach(k=>$('#out-'+k).textContent='翻译中…');const results=await Promise.allSettled(targets.map(async k=>{const value=await translate(text,from,k);if(version===revision)$('#out-'+k).textContent=value}));if(version!==revision)return;results.forEach((r,i)=>{if(r.status==='rejected')$('#out-'+targets[i]).textContent=r.reason.message});const failed=results.some(r=>r.status==='rejected');
  if(!failed){
    const texts=Object.fromEntries(Object.keys(langs).map(lang=>[lang,lang===from?text:$('#out-'+lang).textContent]));
    if(Object.values(texts).every(value=>value.trim()))completedTranslation={version,text,from,texts};
  }
  $('#status').textContent=failed?'翻译失败 · 可点击重新翻译':'翻译完成'}
const sourceInput = $('#input');
sourceInput.spellcheck = true;
const cleanupLabel = document.createElement('label');
cleanupLabel.style.cssText = 'display:inline-flex;align-items:center;gap:5px;font-size:12px;color:#476578';
const cleanupEnabled = document.createElement('input');
cleanupEnabled.type = 'checkbox';
cleanupEnabled.checked = true;
cleanupLabel.append(cleanupEnabled, ' 自动整理原文格式');
$('#retry').before(cleanupLabel);

sourceInput.addEventListener('blur', () => {
  if (!cleanupEnabled.checked) return;
  let cleaned = sourceInput.value.split('\n').map(line => line.trim().replace(/ {2,}/g, ' ')).join('\n').trim();
  if (source === 'en') cleaned = cleaned.replace(/ +([,.;!?])/g, '$1');
  else cleaned = cleaned.replace(/ +([，。！？；、])/g, '$1');
  if (cleaned === sourceInput.value) return;
  sourceInput.value = cleaned;
  schedule();
});
$('#input').oninput=schedule;$('#retry').onclick=()=>{clearTimeout(timer);runTranslation()};$('#clear').onclick=()=>{$('#input').value='';schedule()};
$('#readInput').onclick=()=>speak($('#input').value,source);$$('[data-speak]').forEach(b=>b.onclick=()=>speak($('#out-'+b.dataset.speak).textContent,b.dataset.speak));
$('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(Object.keys(langs).filter(k=>k!==source).map(k=>langs[k]+'\n'+$('#out-'+k).textContent).join('\n\n'));toast('已复制两种译文')}catch{toast('请选中文字手动复制')}};
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const recognition = Recognition ? new Recognition() : null;
const mic = $('#mic');
let listening = false, recognitionActive = false;
function setListening(active) {
  listening = active;
  mic.classList.toggle('listening', active);
  mic.textContent = active ? '⏸ 暂停语音输入' : '♩ 语音输入';
}
function startRecognition() {
  try {
    recognition.lang = {en:'en-US',ja:'ja-JP','zh-CN':'zh-CN'}[source];
    recognition.start();
    recognitionActive = true;
    setListening(true);
  } catch {
    setListening(false);
    toast('语音识别尚未就绪，请稍后再试');
  }
}
if (recognition) {
  recognition.continuous = true;
  recognition.onresult = event => {
    const chunks = [];
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (event.results[i].isFinal) chunks.push(event.results[i][0].transcript);
    }
    if (chunks.length) {
      $('#input').value = [$('#input').value, ...chunks].join(' ').trim().slice(0,5000);
      schedule();
    }
  };
  recognition.onend = () => {
    recognitionActive = false;
    if (listening) startRecognition();
    else mic.disabled = false;
  };
  recognition.onerror = event => {
    if (event.error === 'no-speech' || (event.error === 'aborted' && !listening)) return;
    setListening(false);
    toast(event.error === 'not-allowed' ? '请允许麦克风访问后重试' : '语音识别失败：' + event.error);
  };
}
mic.onclick = () => {
  if (!recognition) return toast('当前浏览器不支持语音输入');
  if (!recognitionActive) {
    startRecognition();
    return;
  }
  setListening(false);
  mic.disabled = true;
  recognition.stop();
};
function localLanguage(text){if(!text.trim())return '—';const ja=/[\u3040-\u30ff]/.test(text),zh=/[\u3400-\u9fff]/.test(text),en=/[A-Za-z]{2}/.test(text);return [ja?'日语':zh?'中文（初步）':'',en?'英语':''].filter(Boolean).join(' / ')||'未识别'}

function removeExample(grammarId,exampleId){const g=db.grammar.find(g=>g.id===grammarId);if(!g)return;g.exampleItems=normalizeExamples(g).filter(e=>e.id!==exampleId);syncExamples(g)}
function normalizeExamples(g){
  if(!Array.isArray(g.exampleItems))g.exampleItems=[{id:uid(),text:String(g.examples||''),translation:'',language:'',detectedText:''}];

  g.exampleItems=g.exampleItems.map(e=>({id:e.id||uid(),text:String(e.text||''),translation:String(e.translation||''),language:String(e.language||''),detectedText:String(e.detectedText||''),note:String(e.note||''),review:e.review}));
  if(g.note && g.exampleItems.length){
    const first=g.exampleItems[0];
    first.note=[g.note,first.note].filter(Boolean).join('\n');
    g.note='';
  }
  return g.exampleItems;
}
function syncExamples(g){g.examples=normalizeExamples(g).map(e=>[e.text,e.translation].filter(Boolean).join('\n')).join('\n\n')}
function speechLanguage(text){return /[\u3040-\u30ff]/.test(text)?'ja':/[\u3400-\u9fff]/.test(text)?'zh-CN':'en'}
function normalizeLanguage(language){return /^zh/.test(language)?'zh-CN':language}
async function detectExample(id,exampleId){
  const g=db.grammar.find(g=>g.id===id),example=g?.exampleItems.find(e=>e.id===exampleId);if(!example)return;
  const text=example.text.trim();example.language=speechLanguage(text);example.detectedText=text;
  if(!(translatorAccess.configured||api.key)||!text)return;
  try{const data=await microsoft('detect',text.slice(0,5000));const current=db.grammar.find(g=>g.id===id)?.exampleItems.find(e=>e.id===exampleId);if(!current||current.text.trim()!==text)return;current.language=normalizeLanguage(data?.[0]?.language||speechLanguage(text));current.detectedText=text;persist()}catch{}
}
function blankExample(){return {id:uid(),text:'',translation:'',language:'',detectedText:''}}
function blankRow(){return {id:uid(),title:'',tag:'',note:'',examples:'',exampleItems:[blankExample()]}}
function focusCell(id,col=0,exampleId){const cells=$$(':is(#grammarList,#sentenceList) [contenteditable]').filter(el=>el.closest('tr').dataset.id===id);const cell=exampleId?cells.find(el=>el.dataset.example===exampleId&&Number(el.dataset.col)===col):cells.find(el=>Number(el.dataset.col)===col);cell?.focus()}
function addRow(focus=true){wordsOnly=false;sentencesOnly=false;updateCollectionButtons();const row=blankRow();db.grammar.push(row);persist();$('#search').value='';renderGrammar();if(focus)focusCell(row.id,0);return row}
function highlightMatch(value, query) {
  if (!query) return esc(value);
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const text = String(value ?? '');
  let html = '', offset = 0;
  for (const match of text.matchAll(pattern)) {
    html += esc(text.slice(offset, match.index)) + '<mark>' + esc(match[0]) + '</mark>';
    offset = match.index + match[0].length;
  }
  return html + esc(text.slice(offset));
}
function editorCell(field,value,col,id,exampleId,placeholder,label,query){return `<div contenteditable="true" role="textbox" aria-label="${esc(label)}" data-field="${field}" data-col="${col}" ${exampleId?`data-example="${esc(exampleId)}"`:''} data-placeholder="${placeholder}" spellcheck="true">${highlightMatch(value,query)}</div>`}
function savedTranslations(example) {
  const text = String(example.text || '').trim();
  const source = langs[normalizeLanguage(example.language || speechLanguage(text))];
  return String(example.translation || '').split('\n').filter(line => {
    const match = line.match(/^(English|中文|日本語)[：:]\s*(.*)$/u);
    return !match || match[1] !== source || match[2].trim() !== text;
  }).join('\n');
}
$('#clearSearch').onclick = () => {
  $('#search').value = '';
  renderGrammar();
  $('#search').focus();
};
function renderGrammar(){
  renderWords();
  const q=$('#search').value.trim().toLowerCase();db.grammar.forEach(syncExamples);
  const gs=db.grammar.filter(g=>[...fields.map(k=>g[k]||''),...g.exampleItems.map(e=>e.note)].join(' ').toLowerCase().includes(q));
  const renderRows = groups => groups.length ? groups.map(g=>{
    const examples=normalizeExamples(g), links=linkedGrammars(g), name=grammarLabel(g);
    const rowCount=Math.max(1,examples.length,links.length), count=rowCount+1;
    const displayExamples=Array.from({length:rowCount},(_,i)=>examples[i]||{empty:true});
    const rows=displayExamples.map((example,i)=>{
      const label = `例句 ${i+1}，${name}`;
      const metadata = i===0 ? `<td rowspan="${count}" class="grammar-meta"><div class="grammar-title-cell"><span class="grammar-grip" draggable="true" title="拖动调整顺序" aria-hidden="true">⠿</span>${editorCell('title',g.title,0,g.id,null,'语法名称','语法名称',q)}</div></td>` : '';
      const content = example.empty ? (!examples.length && i===0 ? '<span class="no-examples">还没有例句</span>' : '') : `<div class="compact-example">
        <span data-example-drag="${esc(example.id)}" title="拖动调整例句顺序" aria-label="拖动调整例句顺序" style="cursor:grab;user-select:none;touch-action:none">⠿</span><span aria-hidden="true">・</span>${editorCell('text',example.text,2,g.id,example.id,'输入例句…',label,q)}
        <button type="button" data-delete-example="${esc(example.id)}" aria-label="删除${esc(label)}">×</button></div>`;
      const audio = example.empty ? '' : `<button type="button" data-pronounce="${esc(example.id)}" data-kind="text" aria-label="朗读${esc(label)}">◖))</button>`;
      return `<tr id="${i===0?'grammar-'+esc(g.id):'example-'+esc(example.id)}" data-id="${esc(g.id)}" data-example-id="${esc(example.id || '')}" class="${i===0?'grammar-start':''}">${metadata}<td class="grammar-note">${example.empty
        ? (!examples.length && i===0 ? editorCell('note',g.note,1,g.id,null,'','语法说明',q) : '')
        : editorCell('note',example.note,1,g.id,example.id,'','语法说明',q)}</td><td class="example-cell">${content}${savedTranslations(example) ? `<details${q && savedTranslations(example).toLowerCase().includes(q) ? ' open' : ''}><summary>查看已保存译文</summary><div style="white-space:pre-wrap;overflow-wrap:anywhere;padding:6px 8px">${highlightMatch(savedTranslations(example),q)}</div></details>` : ''} </td>${grammarLinksCell(links[i])}<td class="pronunciation-cell">${audio}</td></tr>`;
    }).join('');
    return rows+`<tr class="add-example-row" data-id="${esc(g.id)}"><td></td><td><button data-add-example="${esc(g.id)}">＋ 添加例句</button></td><td class="grammar-links"><button type="button" data-link-grammar="${esc(g.id)}">＋ 关联语法</button></td><td></td></tr>`
  }).join(''):`<tr><td colspan="5" class="empty">${q?'没有匹配记录':sentencesOnly?'还没有收藏句子。':'点击「添加语法」开始记录。'}</td></tr>`;
  const grammarGroups = gs.filter(g=>g.tag!=='lingua-sentence-collection');
  const sentenceGroups = gs.filter(g=>g.tag==='lingua-sentence-collection');
  $('#grammarList').innerHTML = renderRows(grammarGroups);
  const showSentences = !wordsOnly && (sentencesOnly || (!!q && sentenceGroups.length > 0));
  $('#sentenceSearchResults').hidden = !showSentences;
  $('#sentenceList').innerHTML = showSentences ? renderRows(sentenceGroups) : '';
  bindGrammarLinks();
  bindItemSorting();
  $$(':is(#grammarList,#sentenceList) [contenteditable]').forEach(cell=>{
    const id=cell.closest('tr').dataset.id;
    cell.oninput=()=>{const g=db.grammar.find(g=>g.id===id);if(cell.dataset.example){const e=g.exampleItems.find(e=>e.id===cell.dataset.example);e[cell.dataset.field]=cell.innerText.replace(/\r/g,'');if(cell.dataset.field==='text'){e.language=speechLanguage(e.text);e.detectedText=e.text.trim()}syncExamples(g)}else g[cell.dataset.field]=cell.innerText.replace(/\r/g,'');persist()};
    cell.onblur=()=>{if(cell.dataset.example&&cell.dataset.field==='text')detectExample(id,cell.dataset.example)};
    cell.onpaste=e=>pasteCells(e,id,Number(cell.dataset.col),cell.dataset.example);
    cell.onkeydown=e=>{if(e.isComposing)return;if(e.key==='Tab'){e.preventDefault();const all=$$(':is(#grammarList,#sentenceList) [contenteditable]'),i=all.indexOf(cell),next=all[i+(e.shiftKey?-1:1)];if(next)next.focus();else if(!e.shiftKey)addRow()}if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(cell.dataset.example){const g=db.grammar.find(g=>g.id===id),i=g.exampleItems.findIndex(e=>e.id===cell.dataset.example);if(!g.exampleItems[i+1]){g.exampleItems.push(blankExample());syncExamples(g);persist();renderGrammar()}focusCell(id,Number(cell.dataset.col),g.exampleItems[i+1].id)}else{const next=cell.closest('tr').querySelector('.example-cell [contenteditable]');next?.focus()}}};
  });
  $$(':is(#grammarList,#sentenceList) [data-add-example]').forEach(button=>button.onclick=()=>{const g=db.grammar.find(g=>g.id===button.dataset.addExample),e=blankExample();g.exampleItems.push(e);syncExamples(g);persist();renderGrammar();focusCell(g.id,2,e.id)});
  $$(':is(#grammarList,#sentenceList) [data-delete-example]').forEach(button=>button.onclick=()=>{const id=button.closest('tr').dataset.id;if(!confirm('删除这条例句及其翻译？'))return;removeExample(id,button.dataset.deleteExample);persist();renderGrammar();toast('例句已删除')});
  $$(':is(#grammarList,#sentenceList) [data-pronounce]').forEach(button=>button.onclick=async()=>{const id=button.closest('tr').dataset.id,g=db.grammar.find(g=>g.id===id),e=g.exampleItems.find(e=>e.id===button.dataset.pronounce),kind=button.dataset.kind,text=e[kind].trim();if(!text){toast(kind==='text'?'请先填写这条例句':'请先填写这条翻译');return}button.disabled=true;try{if(kind==='text'){if(e.detectedText!==text||!e.language)await detectExample(id,e.id);speak(text,e.language||speechLanguage(text))}else speak(text,speechLanguage(text))}finally{button.disabled=false}});
  $$(':is(#grammarList,#sentenceList) .grammar-title-cell .grammar-grip').forEach(handle=>{const id=handle.closest('tr').dataset.id;handle.ondragstart=e=>{dragId=id;e.dataTransfer.setData('text/plain',id);$$(':is(#grammarList,#sentenceList) tr[data-id]').filter(tr=>tr.dataset.id===id).forEach(tr=>tr.classList.add('dragging'))};handle.ondragend=()=>{dragId=null;$$(':is(#grammarList,#sentenceList) .dragging').forEach(tr=>tr.classList.remove('dragging'))}});
  bindGrammarDrops();
}

function bindGrammarDrops() {
  for (const row of $$(':is(#grammarList,#sentenceList) tr[data-id]')) {
    row.ondragover = event => {
      if (!dragId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    };
    row.ondrop = event => {
      if (!dragId || dragId === row.dataset.id) return;
      event.preventDefault();
      const from = db.grammar.findIndex(item => item.id === dragId);
      const target = db.grammar.findIndex(item => item.id === row.dataset.id);
      if (from < 0 || target < 0) return;
      db.grammar.splice(target, 0, db.grammar.splice(from, 1)[0]);
      dragId = null;
      persist();
      renderGrammar();
    };
  }
}
function bindItemSorting() {
  for (const handle of $$(':is(#grammarList,#sentenceList) [data-example-drag], :is(#grammarList,#sentenceList) [data-link-handle]')) {
    const link = handle.hasAttribute('data-link-handle');
    const selector = link ? '[data-link-order]' : 'tr[data-example-id]:not([data-example-id=""])';
    const source = handle.closest(selector);
    const grammarId = source.closest('tr').dataset.id;
    let pointerId, target;

    function clearTarget() {
      if (target) target.style.outline = '';
      target = null;
    }

    handle.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      pointerId = event.pointerId;
      handle.setPointerCapture(pointerId);
      source.classList.add(link ? 'link-dragging' : 'dragging');
    };
    handle.onpointermove = event => {
      if (event.pointerId !== pointerId) return;
      const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest(selector);
      clearTarget();
      if (!cell || cell === source || cell.closest('tr').dataset.id !== grammarId) return;
      target = cell;
      target.style.outline = '2px solid #76b4dd';
    };
    handle.onpointerup = event => {
      if (event.pointerId !== pointerId) return;
      handle.onpointermove(event);
      const destination = target;
      reset();
      if (!destination) return;
      const grammar = db.grammar.find(item => item.id === grammarId);
      if (link) {
        const cells = $$(':is(#grammarList,#sentenceList) [data-link-order]').filter(cell => cell.closest('tr').dataset.id === grammarId);
        const slots = cells.map(cell => cell.dataset.linkOrder);
        const from = cells.indexOf(source), to = cells.indexOf(destination);
        [slots[from], slots[to]] = [slots[to], slots[from]];
        grammar.linkExamples = Object.fromEntries(slots.flatMap((id, i) =>
          id ? [[id, cells[i].closest('tr').dataset.exampleId || null]] : []
        ));
        const visibleIds = slots.filter(Boolean);
        grammar.linkedIds = [...visibleIds, ...grammar.linkedIds.filter(id => !visibleIds.includes(id))];
      } else {
        const items = grammar.exampleItems;
        const from = items.findIndex(item => item.id === source.dataset.exampleId);
        const to = items.findIndex(item => item.id === destination.dataset.exampleId);
        if (from < 0 || to < 0) return;
        items.splice(to, 0, items.splice(from, 1)[0]);
        syncExamples(grammar);
      }
      persist();
      renderGrammar();
    };
    function reset() {
      pointerId = undefined;
      clearTarget();
      source.classList.remove(link ? 'link-dragging' : 'dragging');
    }
    handle.onlostpointercapture = reset;
  }
}
function parseTSV(text){const rows=[[]];let field='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++}else if(quoted||field==='')quoted=!quoted;else field+=c}else if(!quoted&&(c==='\t'||c==='\n'||c==='\r')){rows.at(-1).push(field);field='';if(c!=='\t'){if(c==='\r'&&text[i+1]==='\n')i++;rows.push([])}}else field+=c}rows.at(-1).push(field);if(rows.length>1&&rows.at(-1).length===1&&rows.at(-1)[0]==='')rows.pop();return rows}
function pasteCells(event,id,col,exampleId){
  event.preventDefault();const text=event.clipboardData.getData('text/plain');
  // A plain sentence stays within the selected cell and keeps normal insertion behavior.
  if((col===1 && !text.includes('\t')) || !/[\t\r\n]/.test(text)){const selection=window.getSelection(),range=selection?.rangeCount?selection.getRangeAt(0):null;if(range){range.deleteContents();const node=document.createTextNode(text.replace(/\r\n?/g,'\n'));range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);event.currentTarget.dispatchEvent(new Event('input',{bubbles:true}))}return}
  const matrix=parseTSV(text).slice(0,1000),start=db.grammar.findIndex(g=>g.id===id),changed=[];
  let current=db.grammar[start];normalizeExamples(current);
  if(col===1&&exampleId){
    const index=current.exampleItems.findIndex(e=>e.id===exampleId);
    matrix.forEach((values,r)=>{
      while(current.exampleItems.length<=index+r)current.exampleItems.push(blankExample());
      current.exampleItems[index+r].note=values[0]||'';
    });
  }else if(col>=2){let index=Math.max(0,current.exampleItems.findIndex(e=>e.id===exampleId));matrix.forEach((values,r)=>{while(current.exampleItems.length<=index+r)current.exampleItems.push(blankExample());const e=current.exampleItems[index+r];if(col===2){e.text=values[0]||'';}else e.translation=values[0]||'';e.language=speechLanguage(e.text);e.detectedText=e.text.trim();changed.push([current.id,e.id])});syncExamples(current)}
  else{let offset=0;matrix.forEach((values,r)=>{const continuation=r>0&&col===0&&values.length>=3&&!values[0].trim();if(r>0&&!continuation){offset++;while(db.grammar.length<=start+offset)db.grammar.push(blankRow());current=db.grammar[start+offset];normalizeExamples(current)}if(continuation||!current.exampleItems.length)current.exampleItems.push(blankExample());const e=continuation?current.exampleItems.at(-1):current.exampleItems[0];values.forEach((value,c)=>{const target=col+c;if(target===0)current.title=value;else if(target===1)e.note=value;else if(target===2)e.text=value;});e.language=speechLanguage(e.text);e.detectedText=e.text.trim();syncExamples(current);changed.push([current.id,e.id])})}
  persist();renderGrammar();focusCell(id,col,exampleId);changed.forEach(args=>detectExample(...args));
}
$('#newGrammar').onclick=()=>addRow();$('#search').oninput=renderGrammar;
const sentenceCollectionTag = 'lingua-sentence-collection';
const defaultSentenceCollection = { title: '句子收藏（默认）' };



const saveSentenceButton = document.createElement('button');
saveSentenceButton.type = 'button';
saveSentenceButton.className = 'primary';
saveSentenceButton.style.cssText = 'font-size:14px;font-weight:600;padding:10px 15px;color:white;background:#216a99;border:1px solid #216a99';
saveSentenceButton.textContent = '收藏';
const translationActions = $('#saveExample').parentElement;
translationActions.style.justifyContent = 'flex-start';
$('#saveExample').replaceWith(saveSentenceButton);
const savedGrammarButton = $('#openSavedGrammar');
const lookupButton = $('#lookupSelection');
translationActions.append(savedGrammarButton, lookupButton);
saveSentenceButton.onclick = () => {
  const snapshot = completedTranslation;
  if (!snapshot || snapshot.version !== revision ||
      snapshot.text !== $('#input').value.trim() || snapshot.from !== source) {
    toast('请等当前句子的三语翻译完成后再收藏');
    return;
  }

  const destinations = db.grammar.filter(row => row.tag !== sentenceCollectionTag);
  chooseGrammar('选择收藏位置', [defaultSentenceCollection, ...destinations], destination => {
    let row = destination;
    let created = false;
    if (destination === defaultSentenceCollection) {
      row = db.grammar.find(item => item.tag === sentenceCollectionTag);
      if (!row) {
        row = blankRow();
        row.title = '句子收藏';
        row.tag = sentenceCollectionTag;
        row.exampleItems = [];
        db.grammar.push(row);
        created = true;
      }
    }

    const previous = row.exampleItems;
    const previousExamples = row.examples;
    const example = blankExample();
    example.text = snapshot.text;
    example.language = snapshot.from;
    example.detectedText = snapshot.text;
    example.translation = Object.entries(langs)
      .filter(([lang]) => lang !== snapshot.from)
      .map(([lang, label]) => label + '：' + snapshot.texts[lang])
      .join('\n');

    const entries = normalizeExamples(row).filter(item => item.text.trim() || item.translation.trim() || item.note?.trim());
    row.exampleItems = [...entries, example];
    syncExamples(row);
    if (!persist()) {
      if (created) db.grammar.splice(db.grammar.indexOf(row), 1);
      else {
        row.exampleItems = previous;
        row.examples = previousExamples;
      }
      return;
    }

    $('#grammarLinkDialog').close();
    savedGrammarButton.hidden = false;
    savedGrammarButton.onclick = () => {
      if (!db.grammar.some(item => item.id === row.id)) {
        savedGrammarButton.hidden = true;
        return toast('这条语法已不存在');
      }
      view('grammar');
      jumpToGrammar(row.id);
    };
    toast('已收藏到「' + grammarLabel(row) + '」');
  }, '保存整句原文和三语译文');
};

const githubLogin = document.createElement('a');
githubLogin.href = '/.auth/login/github';
githubLogin.textContent = '使用 GitHub 登录';
githubLogin.style.cssText = 'font-size:12px;color:#476578;text-underline-offset:3px';
$('.language-options').after(githubLogin);
fetch('/.auth/me', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : null)
  .then(result => {
    const user = result?.clientPrincipal;
    if (user?.identityProvider !== 'github') return;
    githubLogin.textContent = '退出 GitHub';
    githubLogin.href = '/.auth/logout';
  })
  .catch(() => {});

let wordsOnly = false;
let sentencesOnly = false;
function updateCollectionButtons() {
  $('#showWordsOnly').textContent = wordsOnly ? '返回语法' : '只看生词';
  $('#showWordsOnly').setAttribute('aria-pressed',String(wordsOnly));
  $('#showSentencesOnly').textContent = sentencesOnly ? '返回语法' : '只看句子';
  $('#showSentencesOnly').setAttribute('aria-pressed',String(sentencesOnly));
}
$('#showSentencesOnly').onclick = () => {
  sentencesOnly = !sentencesOnly;
  wordsOnly = false;
  updateCollectionButtons();
  renderGrammar();
};
$('#showWordsOnly').onclick = () => {
  wordsOnly = !wordsOnly;
  sentencesOnly = false;
  updateCollectionButtons();
  renderGrammar();
};

function wordEditor(value, wordId, field, label, query, index) {
  return `<div contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="${label}"
    data-edit-word="${esc(wordId)}" data-word-field="${field}" ${index === undefined ? '' : `data-example-index="${index}"` }>${highlightMatch(value,query)}</div>`;
}

function renderWords() {
  const query = $('#search').value.trim().toLowerCase();
  $('#clearSearch').hidden = !$('#search').value;
  for (const word of db.words) {
    if (Array.isArray(word.examples)) word.examples.forEach((example,index) => {
      if (typeof example.note !== 'string') example.note = index === 0 ? String(word.meaning || '') : '';
    });
  }
  const words = !sentencesOnly && (wordsOnly || query) ? db.words.filter(word => [word.text, word.examples?.length ? '' : word.meaning,
    ...(Array.isArray(word.examples) ? word.examples.map(example => [example.text,example.note].join(' ')) : [])
  ].join(' ').toLowerCase().includes(query)) : [];
  $('#grammarTable').hidden = wordsOnly || sentencesOnly;
  $('#wordSearchResults').hidden = sentencesOnly || (!wordsOnly && !words.length);
  $('#wordList').innerHTML = words.length ? words.map(word => {
    const examples = Array.isArray(word.examples) ? word.examples : [];
    const displayed = examples.length ? examples : [null];
    const count = displayed.length + 1;
    const rows = displayed.map((example,index) => `<tr>
      ${index === 0 ? `<td rowspan="${count}" class="word-title">
        ${wordEditor(word.text,word.id,'text','编辑生词',query)}
        <button type="button" data-word-audio="${esc(word.id)}" aria-label="朗读单词">◖))</button>
        <button type="button" data-word-delete="${esc(word.id)}">移除生词</button></td>` : ''}
      <td>${example ? wordEditor(example.note,word.id,'note','编辑说明',query,index)
        : wordEditor(word.meaning,word.id,'meaning','编辑说明',query)}</td>
      <td class="word-example-cell">${example ? `<div class="word-example-line"><span aria-hidden="true">・</span>
        ${wordEditor(example.text,word.id,'example','编辑例句',query,index)}
        <button type="button" data-word-example-delete="${esc(word.id)}" data-example-index="${index}" aria-label="删除例句">×</button></div>` : ''}</td>
      <td>${example ? `<button type="button" data-word-example-audio="${esc(word.id)}" data-example-index="${index}" aria-label="朗读例句">◖))</button>` : ''}</td></tr>`).join('');
    return rows + `<tr><td></td><td><button type="button" data-word-add-example="${esc(word.id)}">＋ 添加例句</button></td><td></td></tr>`;
  }).join('') : `<tr><td colspan="4" class="empty">${query ? '没有匹配记录' : '还没有收藏单词。'}</td></tr>`;

  for (const cell of $$('#wordList [data-edit-word]')) cell.oninput = () => {
    const word = db.words.find(item => item.id === cell.dataset.editWord);
    if (!word) return;
    const field = cell.dataset.wordField;
    const target = (field === 'example' || field === 'note') ? word.examples[Number(cell.dataset.exampleIndex)] : word;
    const key = field === 'meaning' ? 'meaning' : field === 'note' ? 'note' : 'text';
    const previous = target[key], previousLanguage = target.lang;
    target[key] = cell.innerText.replace(/\r/g, '');
    if (key === 'text') target.lang = speechLanguage(target.text);
    if (!persist()) {
      target[key] = previous;
      target.lang = previousLanguage;
      cell.textContent = previous;
    }
  };
  for (const button of $$('#wordList [data-word-audio]')) button.onclick = () => {
    const word = db.words.find(item => item.id === button.dataset.wordAudio);
    if (word) speak(word.text, word.lang || speechLanguage(word.text));
  };
  for (const button of $$('#wordList [data-word-example-audio]')) button.onclick = () => {
    const word = db.words.find(item => item.id === button.dataset.wordExampleAudio);
    const example = word?.examples?.[Number(button.dataset.exampleIndex)];
    if (example) speak(example.text, example.lang || speechLanguage(example.text));
  };
  for (const button of $$('#wordList [data-word-add-example]')) button.onclick = () => {
    const word = db.words.find(item => item.id === button.dataset.wordAddExample);
    const previous = word.examples;
    word.examples = [...(Array.isArray(previous) ? previous : []), {text:'',lang:'',note: previous?.length ? '' : String(word.meaning || '')}];
    if (!persist()) {word.examples=previous;return;}
    renderWords();
    const editors = $$('#wordList [data-edit-word]').filter(cell =>
      cell.dataset.editWord === word.id && cell.dataset.wordField === 'example');
    editors.at(-1)?.focus();
  };
  for (const button of $$('#wordList [data-word-example-delete]')) button.onclick = () => {
    if (!confirm('删除这条例句？')) return;
    const word = db.words.find(item => item.id === button.dataset.wordExampleDelete);
    const previous = word.examples;
    word.examples = previous.filter((_,index) => index !== Number(button.dataset.exampleIndex));
    if (!persist()) word.examples = previous;
    renderWords();
  };
  for (const button of $$('#wordList [data-word-delete]')) button.onclick = () => {
    if (!confirm('移除这个生词及其全部例句？')) return;
    const previous = db.words;
    db.words = previous.filter(word => word.id !== button.dataset.wordDelete);
    if (!persist()) db.words = previous;
    renderWords();
  };
}
async function lookup(selection) {
  const {text, lang, original, originalLanguage} = selection;
  const version = ++lookupRevision;
  lookupRecord = null;
  $('#saveWord').disabled = true;
  $('#lookupWord').textContent = text;
  $('#lookupResult').textContent = '查询中…';
  if (!$('#lookup').open) $('#lookup').showModal();
  try {
    const meaning = await translate(text,lang,lang==='zh-CN'?'en':'zh-CN');
    if (version !== lookupRevision) return;
    lookupRecord = {id:uid(),text,meaning,lang,examples:original ? [{text:original,lang:originalLanguage}] : []};
    $('#lookupResult').textContent = meaning;
    $('#saveWord').disabled = false;
  } catch (error) {
    if (version === lookupRevision) $('#lookupResult').textContent = error.message;
  }
}
let selectedLookup = null;
function captureLookupSelection() {
  if ($('#translate').hidden || $('#lookup').open) return;
  const input = $('#input'), selection = window.getSelection();
  let text, lang = source, output = null;
  if (document.activeElement === input) {
    text = input.value.slice(input.selectionStart, input.selectionEnd);
  } else if (selection?.rangeCount) {
    const node = selection.anchorNode;
    output = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.translation .output');
    if (output?.contains(selection.focusNode) && !output.closest('[hidden]')) {
      text = selection.toString();
      lang = output.id.slice(4);
    }
  }
  text = text?.trim();
  if (!text || text.length > 100) return;
  selectedLookup = {text,lang,original:input.value.trim(),originalLanguage:source,output,outputText:output?.textContent};
  lookupButton.textContent = '查词：' + text;
  lookupButton.disabled = false;
}
document.addEventListener('selectionchange', captureLookupSelection);
$('#input').addEventListener('select', captureLookupSelection);
lookupButton.onclick = () => {
  const selected = selectedLookup;
  if (!selected || selected.original !== $('#input').value.trim() || selected.originalLanguage !== source ||
      (selected.output && selected.outputText !== selected.output.textContent)) {
    lookupButton.disabled = true;
    lookupButton.textContent = '查词';
    return toast('请重新选中文字');
  }
  lookup(selected);
};
$('#closeLookup').onclick = () => $('#lookup').close();
$('#lookup').addEventListener('close', () => { lookupRevision++; lookupRecord = null; });
$('#saveWord').onclick = () => {
  if (!lookupRecord) return;
  const previous = db.words;
  const existing = previous.find(word => word.text === lookupRecord.text && word.lang === lookupRecord.lang);
  if (existing) {
    const examples = Array.isArray(existing.examples) ? existing.examples : [];
    const additions = lookupRecord.examples.filter(example =>
      !examples.some(saved => saved.text === example.text && saved.lang === example.lang));
    db.words = previous.map(word => word === existing ? {...word,examples:[...examples,...additions]} : word);
  } else {
    db.words = [lookupRecord,...previous];
  }
  if (!persist()) {
    db.words = previous;
    return;
  }
  renderWords();
  $('#lookup').close();
  toast('已加入生词收藏');
};
$('#export').onclick=()=>{const blob=new Blob([JSON.stringify(db,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='lingua-backup-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};$('#import').onclick = () => $('#importFile').click();
$('#importFile').onchange = async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;

  let restored;
  try {
    if (file.size > 5000000) throw Error();
    const value = JSON.parse(await file.text());
    if (!Array.isArray(value.grammar) || !Array.isArray(value.words) ||
        value.grammar.some(item => typeof item?.title !== 'string') ||
        value.words.some(word => typeof word?.text !== 'string' || typeof word.meaning !== 'string')) throw Error();

    const linkMap = new Map();
    const grammar = value.grammar.map(item => {
      const id = uid();
      linkMap.set(item.id, id);
      return { ...item, id };
    });
    for (const item of grammar) {
      const exampleMap = new Map();
      if (Array.isArray(item.exampleItems)) {
        item.exampleItems = item.exampleItems.map(example => {
          if (!example || typeof example !== 'object') throw Error();
          const id = uid();
          exampleMap.set(example.id, id);
          return { ...example, id };
        });
      }
      item.linkedIds = Array.isArray(item.linkedIds)
        ? item.linkedIds.map(id => linkMap.get(id)).filter(Boolean) : [];
      item.linkExamples = Object.fromEntries(Object.entries(item.linkExamples || {})
        .filter(([id]) => linkMap.has(id))
        .map(([id, exampleId]) => [linkMap.get(id), exampleMap.get(exampleId) || null]));
      syncExamples(item);
    }
    restored = { grammar, words: value.words.map(word => ({ ...word, id: uid() })) };
  } catch {
    toast('文件无效，请选择语间导出的 JSON 备份');
    return;
  } finally {
    input.value = '';
  }

  if (!confirm(`用备份中的 ${restored.grammar.length} 条语法和 ${restored.words.length} 条生词覆盖本地记录？当前本地的 ${db.grammar.length} 条语法和 ${db.words.length} 条生词将被替换。`)) return;
  const previous = db;
  db = restored;
  if (!persist()) {
    db = previous;
    return;
  }
  $('#search').value = '';
  renderGrammar();
  renderWords();
  toast('已用备份覆盖本地记录');
};
function linkedGrammars(grammar){
  const byId=new Map(db.grammar.map(item=>[item.id,item]));
  const slots = Array(grammar.exampleItems.length).fill(null);
  const rowByExample = new Map(grammar.exampleItems.map((example, index) => [example.id, index]));
  const unplaced = [], overflow = [];
  for (const id of new Set(grammar.linkedIds || [])) {
    const item = byId.get(id);
    if (!item) continue;
    const anchor = grammar.linkExamples?.[id];
    const row = rowByExample.get(anchor);
    if (row !== undefined && !slots[row]) slots[row] = item;
    else if (anchor !== undefined) overflow.push(item);
    else unplaced.push(item);
  }
  for (const item of unplaced) {
    const empty = slots.indexOf(null);
    if (empty === -1) slots.push(item);
    else slots[empty] = item;
  }
  return slots.concat(overflow);
}
function grammarLinksCell(item){
  if(!item)return '<td class="grammar-links" data-link-order=""></td>';
  const id=esc(item.id), label=esc(grammarLabel(item));
  return `<td class="grammar-links" data-link-order="${id}"><div class="grammar-link-item">
    <span class="grammar-grip" data-link-handle style="touch-action:none" title="拖动调整关联语法顺序" aria-hidden="true">⠿</span>
    <a draggable="false" href="#grammar-${id}" data-jump-grammar="${id}">${label}</a>
    <button type="button" data-unlink-grammar="${id}" aria-label="解除关联 ${label}">×</button>
  </div></td>`;
}
function grammarLabel(item){return item.title.trim()||'未命名语法'}
function setGrammarLink(a,b,linked){
  if(!a||!b||a===b)return;
  for(const [item,other] of [[a,b],[b,a]]){
    const ids=new Set(item.linkedIds||[]);
    if(linked)ids.add(other.id);else {
      ids.delete(other.id);
      if(item.linkExamples)delete item.linkExamples[other.id];
    }
    item.linkedIds=[...ids];
  }
}
function jumpToGrammar(id){
  wordsOnly=false;
  sentencesOnly=db.grammar.find(item=>item.id===id)?.tag==='lingua-sentence-collection';
  updateCollectionButtons();
  $('#search').value='';
  renderGrammar();
  const row=$$(':is(#grammarList,#sentenceList) .grammar-start').find(item=>item.dataset.id===id);
  if(!row)return;
  row.classList.add('grammar-highlight');
  row.scrollIntoView({block:'center',inline:'nearest'});
  row.querySelector('[data-field="title"]').focus({preventScroll:true});
  setTimeout(()=>row.classList.remove('grammar-highlight'),1800);
}
function chooseGrammar(title, candidates, onSelect, help=''){
  const dialog=$('#grammarLinkDialog');
  const search=$('#grammarLinkSearch');
  const results=$('#grammarLinkResults');
  $('#grammarLinkTitle').textContent=title;
  $('#grammarPickerHelp').textContent=help;
  function showMatches(){
    const query=search.value.trim().toLowerCase();
    results.replaceChildren();
    for(const item of candidates){
      if(!grammarLabel(item).toLowerCase().includes(query))continue;
      const option=document.createElement('button');
      option.type='button';
      option.textContent=grammarLabel(item);
      const example=item.exampleItems?.find(entry=>entry.text.trim());
      if(example){
        const detail=document.createElement('small');
        detail.textContent=example.text.trim().slice(0,100);
        option.append(detail);
      }
      option.onclick=()=>onSelect(item);
      results.append(option);
    }
    if(!results.childElementCount)results.textContent='没有匹配的语法。';
  }
  search.value='';
  search.oninput=showMatches;
  showMatches();
  if(!dialog.open)dialog.showModal();
  search.focus();
}
function bindGrammarLinks(){
  for(const button of $$('[data-link-grammar]'))button.onclick=()=>{
    const source=db.grammar.find(item=>item.id===button.dataset.linkGrammar);
    const candidates=db.grammar.filter(item=>item!==source&&!(source.linkedIds||[]).includes(item.id));
    chooseGrammar('关联语法',candidates,target=>{
      setGrammarLink(source,target,true);
      persist();
      $('#grammarLinkDialog').close();
      jumpToGrammar(target.id);
    });
  };
  for(const link of $$('[data-jump-grammar]'))link.onclick=event=>{event.preventDefault();jumpToGrammar(link.dataset.jumpGrammar)};
  for(const button of $$('[data-unlink-grammar]'))button.onclick=()=>{
    const source=db.grammar.find(item=>item.id===button.closest('tr').dataset.id);
    const target=db.grammar.find(item=>item.id===button.dataset.unlinkGrammar);
    setGrammarLink(source,target,false);persist();renderGrammar();
  };
}
$('#closeGrammarLink').onclick=()=>$('#grammarLinkDialog').close();

updateTargets();renderGrammar();renderWords();

let voiceSettings={en:'auto:en-US','zh-CN':'auto:zh-CN',ja:'auto:ja-JP',rate:1,pitch:1};
try{const saved=JSON.parse(localStorage.getItem('lingua-voices'));if(saved&&typeof saved==='object')voiceSettings={...voiceSettings,...saved}}catch{}
voiceSettings.rate=Math.min(1.5,Math.max(.5,Number(voiceSettings.rate)||1));voiceSettings.pitch=Math.min(1.5,Math.max(.5,Number(voiceSettings.pitch)||1));
const defaultAccents={en:[['en-US','美式英语'],['en-GB','英式英语'],['en-AU','澳式英语']],'zh-CN':[['zh-CN','普通话'],['zh-TW','台湾国语'],['zh-HK','香港中文']],ja:[['ja-JP','日语']]};
function availableVoices(){return window.speechSynthesis?.getVoices()||[]}
function saveVoiceSettings(){try{localStorage.setItem('lingua-voices',JSON.stringify(voiceSettings));$('#voiceStatus').textContent='发音偏好已保存，适用于翻译与所有例句。'}catch{$('#voiceStatus').textContent='偏好仅在当前页面有效，浏览器禁止保存。'}}
function refreshVoices(){const voices=availableVoices();Object.keys(langs).forEach(lang=>{const select=$('[data-voice-select="'+lang+'"]');if(!select)return;const matches=voices.filter(v=>v.lang.toLowerCase().startsWith(lang==='zh-CN'?'zh':lang));const options=defaultAccents[lang].map(([code,name])=>`<option value="auto:${code}">自动匹配 · ${name}</option>`).join('');select.innerHTML=options+(matches.length?'<optgroup label="当前浏览器可用声音">'+matches.map(v=>`<option value="${esc('voice:'+v.voiceURI)}">${esc(v.name+' · '+v.lang+(v.localService?' · 本机':' · 在线'))}</option>`).join('')+'</optgroup>':'');const desired=voiceSettings[lang];select.value=desired;if(!select.value)select.value=defaultAccents[lang].map(v=>'auto:'+v[0])[0];select.onchange=()=>{voiceSettings[lang]=select.value;saveVoiceSettings()}});$('#voiceCount').textContent=voices.length?'浏览器已提供 '+voices.length+' 个声音，以下按语言列出。':'浏览器暂未提供声音列表。可使用自动匹配，或点击重新加载。'}
function speak(text,lang){if(!window.speechSynthesis){toast('当前浏览器不支持朗读');return}if(!text.trim()){toast('请先输入需要朗读的文字');return}const synth=window.speechSynthesis;lang=normalizeLanguage(lang);const setting=voiceSettings[lang]||('auto:'+lang),voices=availableVoices();let preferred=setting.startsWith('voice:')?voices.find(v=>v.voiceURI===setting.slice(6)):null;const code=setting.startsWith('auto:')?setting.slice(5):preferred?.lang||({en:'en-US',ja:'ja-JP','zh-CN':'zh-CN'}[lang]||lang);if(!preferred)preferred=voices.find(v=>v.lang.toLowerCase()===code.toLowerCase());synth.cancel();const u=new SpeechSynthesisUtterance(text);u.lang=preferred?.lang||code;if(preferred)u.voice=preferred;u.rate=voiceSettings.rate;u.pitch=voiceSettings.pitch;u.onerror=e=>{if(!['interrupted','canceled'].includes(e.error))toast('无法播放这个声音，请到发音设置选择其他声音')};synth.speak(u)}
$$('[data-voice-test]').forEach(b=>b.onclick=()=>{const lang=b.dataset.voiceTest;speak({en:'Small steps lead to big changes.','zh-CN':'每天进步一点点，学习就会有新的收获。',ja:'毎日少しずつ、一緒に勉強しましょう。'}[lang],lang)});
['rate','pitch'].forEach(key=>{const input=$('#voice-'+key),output=$('#voice-'+key+'-value');input.value=voiceSettings[key];output.textContent=Number(input.value).toFixed(1)+(key==='rate'?' 倍':'');input.oninput=()=>{voiceSettings[key]=Number(input.value);output.textContent=Number(input.value).toFixed(1)+(key==='rate'?' 倍':'');saveVoiceSettings()}});
$('#reloadVoices').onclick=refreshVoices;$('#stopVoice').onclick=()=>window.speechSynthesis?.cancel();$('#resetVoices').onclick=()=>{voiceSettings={en:'auto:en-US','zh-CN':'auto:zh-CN',ja:'auto:ja-JP',rate:1,pitch:1};['rate','pitch'].forEach(key=>{$('#voice-'+key).value=1;$('#voice-'+key+'-value').textContent=key==='rate'?'1.0 倍':'1.0'});saveVoiceSettings();refreshVoices()};
window.speechSynthesis?.addEventListener('voiceschanged',refreshVoices);refreshVoices();

function moveGrammarAfter(moving,target){
  if(moving===target||!db.grammar.includes(moving)||!db.grammar.includes(target))return;
  db.grammar.splice(db.grammar.indexOf(moving),1);
  db.grammar.splice(db.grammar.indexOf(target)+1,0,moving);
}
$('#showMoveGrammar').onclick=()=>{
  if(db.grammar.length<2){toast('至少需要两条语法才能调整顺序');return}
  chooseGrammar('选择要移动的语法',db.grammar,moving=>{
    chooseGrammar('选择放在哪条语法下面',db.grammar.filter(item=>item!==moving),target=>{
      moveGrammarAfter(moving,target);
      persist();
      $('#grammarLinkDialog').close();
      jumpToGrammar(moving.id);
      toast('已移到「'+grammarLabel(target)+'」下面');
    },'正在移动「'+grammarLabel(moving)+'」');
  });
};
(() => {
  const exportButton = document.querySelector('#export');
  const saveButton = document.createElement('button');
  const loadButton = document.createElement('button');

  saveButton.type = 'button';
  saveButton.textContent = '保存到云端';
  loadButton.type = 'button';
  loadButton.textContent = '从云端加载';
  const backupKey = 'lingua-before-cloud-load';
  const backupButton = document.createElement('button');
  backupButton.type = 'button';
  backupButton.textContent = '下载加载前备份';
  backupButton.hidden = true;
  exportButton.after(saveButton, loadButton, backupButton);

  try {
    backupButton.hidden = !localStorage.getItem(backupKey);
  } catch {}

  backupButton.onclick = () => {
    try {
      const snapshot = JSON.parse(localStorage.getItem(backupKey));
      if (!snapshot?.data) throw new Error('此浏览器没有加载前备份');
      const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot.data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'lingua-before-cloud-load-' + snapshot.createdAt.slice(0, 10) + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      alert(error.message);
    }
  };

  const versionKey = 'lingua-cloud-version';
  let cloudVersion = null;
  try { cloudVersion = localStorage.getItem(versionKey); } catch {}
  function rememberCloudVersion(version) {
    cloudVersion = version;
    try {
      if (version) localStorage.setItem(versionKey, version);
      else localStorage.removeItem(versionKey);
    } catch {}
  }
  const remoteBackupKey = 'lingua-cloud-before-save';
  const remoteBackupButton = document.createElement('button');
  remoteBackupButton.type = 'button';
  remoteBackupButton.textContent = '下载云端覆盖前备份';
  remoteBackupButton.hidden = true;
  backupButton.after(remoteBackupButton);
  try { remoteBackupButton.hidden = !localStorage.getItem(remoteBackupKey); } catch {}
  remoteBackupButton.onclick = () => {
    try {
      const snapshot = JSON.parse(localStorage.getItem(remoteBackupKey));
      if (!snapshot?.data) throw Error('没有云端覆盖前备份');
      const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot.data,null,2)], {type:'application/json'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'lingua-cloud-before-save-' + snapshot.createdAt.slice(0,10) + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    } catch (error) { alert(error.message); }
  };
  function cloudCount(data) {
    const examples = data.grammar.reduce((sum,item) => sum + (Array.isArray(item.exampleItems)
      ? item.exampleItems.filter(example=>example.text?.trim()).length : Number(Boolean(item.examples?.trim()))),0);
    return data.grammar.length + ' 条语法、' + examples + ' 条例句、' + data.words.length + ' 个生词';
  }

  async function requestCloud(options) {
    const response = await fetch('/api/study-data', options);
    if (response.status === 401 || response.status === 403) {
      throw new Error('请先用有 owner 角色的 GitHub 账号登录');
    }
    if (response.status === 409) {
      throw new Error('保存期间云端出现了更新，本次未保存。本地记录仍在，请再次点击「保存到云端」检查差异。');
    }

    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
      throw new Error(result?.error || `云端请求失败（${response.status}）`);
    }
    return result;
  }

  async function run(action) {
    saveButton.disabled = true;
    loadButton.disabled = true;
    try {
      await action();
    } catch (error) {
      alert(error.message);
    } finally {
      saveButton.disabled = false;
      loadButton.disabled = false;
    }
  }

  saveButton.onclick = () => run(async () => {
    const remote = await requestCloud({cache:'no-store'});
    if (remote.data !== null && (!Array.isArray(remote.data?.grammar) || !Array.isArray(remote.data?.words))) {
      throw Error('云端记录格式不正确，本次未保存');
    }
    const data = JSON.parse(JSON.stringify({grammar:db.grammar,words:db.words}));
    if (remote.data !== null &&
        JSON.stringify([remote.data.grammar,remote.data.words]) === JSON.stringify([data.grammar,data.words])) {
      rememberCloudVersion(remote.version);
      alert('本地和云端记录一致，已同步。');
      return;
    }
    if (remote.data !== null && remote.version !== cloudVersion) {
      if (!confirm('本地：' + cloudCount(data) + '\n云端：' + cloudCount(remote.data) +
        '\n\n云端有不同的记录，或此浏览器尚未确认过云端版本。要用当前本地记录覆盖云端吗？继续前会保留云端覆盖前备份。')) return;
      try {
        localStorage.setItem(remoteBackupKey,JSON.stringify({createdAt:new Date().toISOString(),data:remote.data}));
      } catch {
        throw Error('无法保存云端覆盖前备份，本次未保存。');
      }
      remoteBackupButton.hidden = false;
    }
    const result = await requestCloud({
      method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({data,version:remote.version})
    });
    rememberCloudVersion(result.version);
    alert('已保存到云端');
  });

  loadButton.onclick = () => run(async () => {
    const result = await requestCloud({ cache: 'no-store' });
    if (result.data === null) {
      alert('云端还没有记录。请先在有学习记录的设备上保存。');
      return;
    }

    const { grammar, words } = result.data;
    if (!Array.isArray(grammar) || !Array.isArray(words)) {
      throw new Error('云端记录格式不正确');
    }
    if (JSON.stringify([grammar, words]) === JSON.stringify([db.grammar, db.words])) {
      rememberCloudVersion(result.version);
      alert('本地和云端记录一致。');
      return;
    }
    const count = data => {
      const examples = data.grammar.reduce((sum, item) => sum + (Array.isArray(item.exampleItems)
        ? item.exampleItems.filter(example => example.text?.trim()).length
        : Number(Boolean(item.examples?.trim()))), 0);
      return data.grammar.length + ' 条语法、' + examples + ' 条例句、' + data.words.length + ' 个生词';
    };
    if (!confirm('当前浏览器：' + count(db) + '\n云端：' + count(result.data) +
      '\n\n继续会用云端记录替换本地记录，并保留一份加载前备份。确定加载吗？')) return;

    try {
      localStorage.setItem(backupKey, JSON.stringify({ createdAt: new Date().toISOString(), data: db }));
    } catch {
      throw new Error('无法保存加载前备份，本次没有替换本地记录。请先导出备份。');
    }
    backupButton.hidden = false;

    const previous = db;
    db = { grammar, words };
    if (!persist()) {
      db = previous;
      throw new Error('浏览器保存失败，本地记录已恢复');
    }

    rememberCloudVersion(result.version);
    renderGrammar();
    renderWords();
    alert('已从云端加载');
  });
})();


let dictationPrompt = null;
const reviewIntervals = [1, 3, 7, 14, 30, 60];
const dayMs = 86400000;
const dictationInput = $('#dictationInput');
const dictationStatus = $('#dictationStatus');
const dictationOriginal = $('#dictationOriginal');

function resetDictationAnswer() {
  dictationInput.value = '';
  dictationOriginal.textContent = '';
  dictationOriginal.hidden = true;
  for (const id of ['dictationInput', 'dictationCheck', 'dictationReplay', 'dictationReveal', 'dictationMaster']) {
    $('#' + id).disabled = !dictationPrompt;
  }
  $('#dictationNext').textContent = dictationPrompt ? '下一题' : '抽取并播放';
}

function dictationKey(text, language) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'")
    .trim().replace(/[.!?。！？]+$/u, '').trim();
  return language === 'en' ? normalized.replace(/\s+/g, ' ') : normalized.replace(/\s+/g, '');
}

function dictationPool() {
  const lang = $('#dictationLanguage').value;
  const pool = new Map();
  for (const grammar of db.grammar) {
    for (const example of normalizeExamples(grammar)) {
      const text = example.text.trim();
      const language = example.detectedText === text && example.language
        ? normalizeLanguage(example.language) : speechLanguage(text);
      if (language !== lang || !/\p{L}/u.test(text)) continue;
      const review = example.review?.text === text ? example.review : null;
      if (!pool.has(text) || (review?.updated || 0) > (pool.get(text).review?.updated || 0)) {
        pool.set(text, { text, lang, grammarId: grammar.id, exampleId: example.id, review });
      }
    }
  }
  return [...pool.values()];
}

function reviewDay(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
}

function refreshDictationProgress(pool = dictationPool()) {
  const now = Date.now();
  const mastered = pool.filter(card => card.review?.stage >= 5).length;
  const due = pool.filter(card => card.review && card.review.due <= now).length;
  const fresh = pool.filter(card => !card.review).length;
  $('#dictationProgress').textContent = `已掌握 ${mastered} / ${pool.length} · 待复习 ${due} · 新句 ${fresh}`;
  $('#dictationCompletion').max = pool.length || 1;
  $('#dictationCompletion').value = mastered;
  const days = Array.from({length:7}, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const count = pool.filter(card => card.review?.successDays?.includes(reviewDay(date))).length;
    return {label:`${date.getMonth()+1}/${date.getDate()}`,count};
  });
  const peak = Math.max(1, ...days.map(day => day.count));
  $('#dictationCurve').innerHTML = days.map(({label,count}) =>
    `<li><span>${label}</span><meter min="0" max="${peak}" value="${count}" aria-label="${label} 完成 ${count} 句"></meter><span>${count}</span></li>`
  ).join('');
}

$('#dictationLanguage').onchange = () => {
  dictationPrompt = null;
  resetDictationAnswer();
  refreshDictationProgress();
  dictationStatus.textContent = '点击「抽取并播放」开始。';
};
$('#dictationNext').onclick = () => {
  const pool = dictationPool();
  const now = Date.now();
  const due = pool.filter(card => card.review && card.review.due <= now);
  const fresh = pool.filter(card => !card.review);
  const choices = due.length ? due : fresh;
  dictationPrompt = choices.length ? choices[Math.floor(Math.random() * choices.length)] : null;
  resetDictationAnswer();
  refreshDictationProgress(pool);
  if (!dictationPrompt) {
    const next = Math.min(...pool.map(card => card.review?.due || Infinity));
    dictationStatus.textContent = pool.length
      ? '当前没有到期的例句。下次复习：' + new Date(next).toLocaleString('zh-CN')
      : '暂无这种语言的例句，请在「我的语法」里添加。';
    return;
  }
  dictationStatus.textContent = '听完后输入原句，再点击「检查答案」。';
  speak(dictationPrompt.text, dictationPrompt.lang);
  dictationInput.focus();
};

function gradeDictation(result) {
  const card = dictationPrompt;
  if (!card || card.graded) return;
  const example = db.grammar.find(grammar => grammar.id === card.grammarId)
    ?.exampleItems?.find(item => item.id === card.exampleId);
  if (!example || example.text.trim() !== card.text) {
    dictationStatus.textContent = '这条例句已修改，请换下一题。';
    return;
  }
  const now = Date.now(), previous = card.review;
  const stage = result === 'again' ? 0 : result === 'mastered'
    ? Math.max(5, previous?.stage || 0) : Math.min(reviewIntervals.length, (previous?.stage || 0) + 1);
  const delay = stage ? reviewIntervals[stage - 1] * dayMs : 10 * 60000;
  const successDays = Array.isArray(previous?.successDays) ? previous.successDays : [];
  const review = {text:card.text, stage, updated:now, due:now + delay,
    successDays:[...new Set([...successDays, ...(stage ? [reviewDay(new Date(now))] : [])])].slice(-7)};
  const oldReview = example.review;
  example.review = review;
  if (!persist()) {
    example.review = oldReview;
    dictationStatus.textContent = '复习进度保存失败，请重试。';
    return;
  }
  card.graded = true;
  $('#dictationCheck').disabled = true;
  $('#dictationMaster').disabled = true;
  refreshDictationProgress();
  const message = result === 'correct' ? '正确！' : result === 'mastered' ? '已标记为掌握。' : '已安排重新练习。';
  dictationStatus.textContent = message + (stage ? ` ${reviewIntervals[stage - 1]} 天后复习。` : ' 10 分钟后复习。');
}

$('#dictationReplay').onclick = () => {
  if (dictationPrompt) speak(dictationPrompt.text, dictationPrompt.lang);
};
$('#dictationForm').onsubmit = event => {
  event.preventDefault();
  if (!dictationPrompt) return;
  const {text, lang} = dictationPrompt;
  const answer = dictationKey(dictationInput.value, lang);
  if (!answer) {
    dictationStatus.textContent = '请先输入你听到的原句。';
    return;
  }
  if (answer === dictationKey(text, lang)) {
    gradeDictation('correct');
    showDictationOriginal();
  } else {
    gradeDictation('again');
    showDictationOriginal();
  }
};
function showDictationOriginal() {
  dictationOriginal.textContent = dictationPrompt.text;
  dictationOriginal.hidden = false;
}
$('#dictationReveal').onclick = () => {
  if (!dictationPrompt) return;
  gradeDictation('again');
  showDictationOriginal();
};
$('#dictationMaster').onclick = () => gradeDictation('mastered');
