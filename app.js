/* ===== CONFIG ===== */
const APP_PASSCODE = "2580";
const SB_URL = "https://htnihntwdkknbaokzoir.supabase.co";
const SB_KEY = "sb_publishable_AwKQTQtAZoDhyuNWq_foDQ_EXeNC5BS";
let db = null;
try { if (window.supabase) db = window.supabase.createClient(SB_URL, SB_KEY); } catch(e){}

/* ===== DEFAULTS ===== */
const defaultEmps = [
  {id:'emp-1',name:'Sorin (Operations Supervisor)',role:'Manager',station:'All',is_manager:true,color:'#0d6868',initials:'SC'}
];
const defaultChecks = [
  {id:'cl-opening',title:'Opening Prep — Kitchen & FOH',time:'9:00 AM',frequency:'daily',weeklyDay:1,items:[
    {id:'c1',text:'Check walk-in fridge & freezer temps',done:false,doneBy:null,doneAt:null},
    {id:'c2',text:'Sanitize front counter & espresso bar',done:false,doneBy:null,doneAt:null},
    {id:'c3',text:'Bake fresh focaccia & prep bread baskets',done:false,doneBy:null,doneAt:null}
  ]},
  {id:'cl-service',title:'Dinner Service Readiness',time:'4:30 PM',frequency:'daily',weeklyDay:1,items:[
    {id:'c4',text:'Line check: sauces, garnishes & protein counts',done:false,doneBy:null,doneAt:null},
    {id:'c5',text:'Confirm reservation sheet & VIP notes',done:false,doneBy:null,doneAt:null},
    {id:'c6',text:'Pre-batch house cocktails & sangria',done:false,doneBy:null,doneAt:null}
  ]}
];
const DAY_SHORT = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const DAY_FULL = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const avatarColors = ['#0d6868','#b45309','#4338ca','#be123c','#334155','#047857'];
const DEFAULT_PRESETS = [
  "86 — Out of stock!",
  "Order ready at the pass!",
  "Order fired 🔥",
  "Walk-in fridge & freezer temps OK ❄️",
  "Low stock — needs reorder 📦",
  "Running 10 min late ⏰",
  "Need help please 🙋",
  "Shift / task completed ✅"
];

/* ===== STATE ===== */
const state = {
  teamName:'Kestia Team',
  teamSubtitle:'Daily Service & Prep',
  actingUserId:'emp-1',
  activeTab:'dashboard',
  activeChat:'kitchen',
  tasksFilter:'all',
  expandedEv:null,
  highlightId:null,
  completedLog:[],
  employees:JSON.parse(JSON.stringify(defaultEmps)),
  tasks:[],
  issues:[],
  events:[],
  specials:[],
  shifts:[],
  announcements:[],
  checklists:[],
  channels:[{id:'kitchen',name:'#kitchen'},{id:'foh',name:'#front-of-house'},{id:'handover',name:'#shift-handover'}],
  messages:{kitchen:[],foh:[],handover:[]},
  sheetTab:'Waiters - Available Today',
  sheetMatrix:[],
  sheetSearch:'',
  sheetLoadedAt:null,
  sheetLoading:false
};

let editingCL = null, editingEv = null, audioCtx = null, lastNotifiedTs = 0, cleanupBusy = false, pollTimer = null, settingsWriteSeq = 0, settingsSaving = false;

/* ===== HELPERS ===== */
const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const nowT = () => new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s||''));
const getEmp = (id) => state.employees.find(e=>e.id===id) || state.employees[0] || defaultEmps[0];
const initials = (n) => { const p=String(n||'').trim().split(/\s+/); return p.length<2 ? (p[0]||'?').slice(0,2).toUpperCase() : (p[0][0]+p[p.length-1][0]).toUpperCase(); };
const isMgr = () => { const me=getEmp(state.actingUserId); return !!(me && (me.is_manager || /manager|supervisor/i.test(me.role||''))); };
const setSyncWarn = (msg) => { const el=document.getElementById('sync'); if(el) el.textContent = msg; };
const parseList = (v) => Array.isArray(v) ? v : (typeof v==='string' ? (()=>{try{return JSON.parse(v)||[];}catch(e){return [];}})() : []);

function fmtAnnTime(dStr){
  if(!dStr) return '';
  const d=new Date(dStr); if(isNaN(d.getTime())) return '';
  const clock=d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  return d.toDateString()===new Date().toDateString() ? 'Today '+clock : d.toLocaleDateString([], {month:'short',day:'numeric'})+' '+clock;
}
function fmtIssueTime(iss){
  const d=iss&&iss.created_at?new Date(iss.created_at):null;
  if(!d||isNaN(d.getTime())) return iss&&iss.time?iss.time:'';
  const diff=Math.max(0,Math.floor((Date.now()-d.getTime())/1000));
  const clock=d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  const day=d.toLocaleDateString([], {month:'short',day:'numeric'});
  const sameDay=d.toDateString()===new Date().toDateString();
  const rel=diff<60?'Just now':diff<3600?Math.floor(diff/60)+'m ago':(diff<86400&&sameDay)?Math.floor(diff/3600)+'h ago':day;
  return sameDay ? rel+' · '+clock : day+' · '+clock;
}

/* ===== LOCAL STORAGE ===== */
function saveLocal(){
  try{ localStorage.setItem('kestia_clean', JSON.stringify({
    teamName:state.teamName, teamSubtitle:state.teamSubtitle, actingUserId:state.actingUserId,
    employees:state.employees, tasks:state.tasks, issues:state.issues, events:state.events,
    specials:state.specials, shifts:state.shifts, announcements:state.announcements,
    checklists:state.checklists, completedLog:state.completedLog, messages:state.messages
  })); }catch(e){}
}
function loadLocal(){
  try{
    const raw=localStorage.getItem('kestia_clean'); if(!raw) return;
    const d=JSON.parse(raw);
    if(d.teamName) state.teamName=d.teamName;
    if(d.teamSubtitle) state.teamSubtitle=d.teamSubtitle;
    if(d.actingUserId) state.actingUserId=d.actingUserId;
    if(d.employees?.length) state.employees=d.employees;
    if(Array.isArray(d.tasks)) state.tasks=d.tasks.filter(t=>t && !/^t-[1-6]$/.test(String(t.id||'')));
    if(Array.isArray(d.issues)) state.issues=d.issues;
    if(Array.isArray(d.events)) state.events=d.events;
    if(Array.isArray(d.specials)) state.specials=d.specials;
    if(Array.isArray(d.shifts)) state.shifts=d.shifts;
    if(Array.isArray(d.announcements)) state.announcements=d.announcements;
    if(Array.isArray(d.checklists)) state.checklists=d.checklists;
    if(Array.isArray(d.completedLog)) state.completedLog=d.completedLog;
    if(d.messages) state.messages=d.messages;
  }catch(e){}
}

/* ===== AUDIO / UNREAD ===== */
function initAudio(){ try{ if(!audioCtx){ const AC=window.AudioContext||window.webkitAudioContext; if(AC) audioCtx=new AC(); } if(audioCtx&&audioCtx.state==='suspended') audioCtx.resume().catch(()=>{}); }catch(e){} }
document.addEventListener('touchstart', initAudio, {passive:true});
document.addEventListener('click', initAudio, {passive:true});
function toggleSound(){ localStorage.setItem('kestia_sound', localStorage.getItem('kestia_sound')==='0'?'1':'0'); initAudio(); updateSoundBtn(); }
function updateSoundBtn(){ const b=document.getElementById('sound-btn'); if(b) b.textContent = localStorage.getItem('kestia_sound')==='0'?'🔕 Off':'🔔 On'; }
function playChime(){
  if(localStorage.getItem('kestia_sound')==='0') return;
  try{ initAudio(); if(audioCtx){ if(audioCtx.state==='suspended') audioCtx.resume().catch(()=>{}); const now=audioCtx.currentTime; [880,1174].forEach((f,i)=>{ const o=audioCtx.createOscillator(), g=audioCtx.createGain(); o.type='sine'; o.frequency.value=f; g.gain.setValueAtTime(0.0001,now+i*0.14); g.gain.exponentialRampToValueAtTime(0.18,now+i*0.14+0.02); g.gain.exponentialRampToValueAtTime(0.0001,now+i*0.14+0.13); o.connect(g); g.connect(audioCtx.destination); o.start(now+i*0.14); o.stop(now+i*0.14+0.15); }); } }catch(e){}
  if(navigator.vibrate) try{ navigator.vibrate([120,60,120]); }catch(e){}
}
const loadLastRead = () => { try{ return JSON.parse(localStorage.getItem('kestia_lastread')||'{}'); }catch(e){ return {}; } };
const saveLastRead = (o) => { try{ localStorage.setItem('kestia_lastread', JSON.stringify(o)); }catch(e){} };
function ensureLastRead(empId){ const lr=loadLastRead(); if(!lr[empId]){ lr[empId]={}; state.channels.forEach(c=>lr[empId][c.id]=Date.now()); saveLastRead(lr); } }
function markChannelRead(empId,ch){ const lr=loadLastRead(); lr[empId]=lr[empId]||{}; lr[empId][ch]=Date.now(); saveLastRead(lr); }
function unreadCount(empId,ch){ const me=getEmp(empId), last=(loadLastRead()[empId]||{})[ch]||0; return (state.messages[ch]||[]).filter(m=>m.sender!==me.name && (Date.parse(m.created_at||0)||0)>last).length; }
function updateBadges(){
  const tot=state.channels.reduce((s,c)=>s+unreadCount(state.actingUserId,c.id),0);
  const b=document.getElementById('chat-badge'); if(b){ if(tot>0){ b.textContent=tot; b.style.display='inline-block'; } else b.style.display='none'; }
  const n=unreadAnnouncements().length, ab=document.getElementById('ann-hdr-badge');
  if(ab){ if(n>0){ ab.textContent=n; ab.style.display='inline-block'; } else ab.style.display='none'; }
}

/* ===== CLOUD SYNC ===== */
async function syncSettingsToCloud(){
  if(!db) return;
  const mySeq = ++settingsWriteSeq;
  settingsSaving = true;
  try{
    const r = await db.from('app_settings').upsert({ id:'main', team_name:state.teamName, team_subtitle:state.teamSubtitle, today_checklists:state.checklists, completed_log:state.completedLog });
    if(r.error) setSyncWarn('Settings error: '+r.error.message);
  }catch(e){
    setSyncWarn('Settings error: '+(e&&e.message?e.message:e));
  }finally{
    if(mySeq === settingsWriteSeq) settingsSaving = false;
  }
}
async function pushUnsyncedLocalTasks(){
  if(!db) return;
  const localOnly=state.tasks.filter(t=>t && t.id && !isUuid(t.id));
  for(const t of localOnly){
    const row={ title:t.title, station:t.station||'Kitchen', status:t.status||'unassigned', assignee_id:t.assignee_id||null, assigned_by:t.assigned_by||null, assigned_at:t.assigned_at||null, confirmed_at:t.confirmed_at||null, completed_at:t.completed_at||null, completed_by:t.completed_by||null, due_label:t.due_label||'Today', overdue:!!t.overdue, created_by_id:t.created_by_id||null, created_by:t.created_by||null };
    await db.from('tasks').insert(row);
  }
}
async function syncCloud(){
  if(!db){ setSyncWarn('📱 Local mode'); return; }
  try{
    const seqBefore = settingsWriteSeq;
    setSyncWarn('☁️ Syncing...');
    await pushUnsyncedLocalTasks();
    const [tRes,iRes,mRes,eRes,evRes,sRes,spRes,shRes,anRes] = await Promise.all([
      db.from('tasks').select('*').order('created_at',{ascending:false}),
      db.from('issues').select('*').order('created_at',{ascending:false}),
      db.from('messages').select('*').order('created_at',{ascending:true}),
      db.from('employees').select('*'),
      db.from('events').select('*').order('created_at',{ascending:true}),
      db.from('app_settings').select('*').eq('id','main').maybeSingle(),
      db.from('specials').select('*').order('created_at',{ascending:false}),
      db.from('shifts').select('*'),
      db.from('announcements').select('*').order('created_at',{ascending:false})
    ]);
    const firstErr = tRes.error || eRes.error || sRes.error;
    setSyncWarn(firstErr ? ('⚠️ '+(firstErr.message||'Sync error')) : '☁️ Connected · Live sync active');
    if(!tRes.error) state.tasks = (tRes.data||[]).filter(t=>t && !/^t-[1-6]$/.test(String(t.id||'')));
    if(!iRes.error) state.issues = iRes.data||[];
    if(!evRes.error) state.events = evRes.data||[];
    if(!spRes.error && Array.isArray(spRes.data)) state.specials = spRes.data;
    if(!shRes.error && Array.isArray(shRes.data)) state.shifts = shRes.data;
    if(!anRes.error && Array.isArray(anRes.data)) state.announcements = anRes.data;
    if(!eRes.error && eRes.data?.length) state.employees = eRes.data;
    let settingsSyncedFromCloud = false;
    if(!sRes.error && sRes.data && !settingsSaving && settingsWriteSeq === seqBefore){
      state.teamName = sRes.data.team_name || state.teamName;
      state.teamSubtitle = sRes.data.team_subtitle || state.teamSubtitle;
      if(Array.isArray(sRes.data.today_checklists)) state.checklists = sRes.data.today_checklists;
      if(Array.isArray(sRes.data.completed_log)) state.completedLog = sRes.data.completed_log;
      settingsSyncedFromCloud = true;
    }
    if(!mRes.error && Array.isArray(mRes.data)){
      state.messages={kitchen:[],foh:[],handover:[]};
      const me=getEmp(state.actingUserId); let maxOtherTs=0;
      mRes.data.forEach(m=>{
        if(!state.messages[m.channel]) state.messages[m.channel]=[];
        state.messages[m.channel].push({id:m.id,sender:m.sender,role:m.role,time:m.time,text:m.text,photo_url:m.photo_url||null,photo_path:m.photo_path||null,created_at:m.created_at||null});
        if(m.sender!==me.name){ const ts=Date.parse(m.created_at||0)||0; if(ts>maxOtherTs) maxOtherTs=ts; }
      });
      if(lastNotifiedTs===0) lastNotifiedTs=maxOtherTs;
      else if(maxOtherTs>lastNotifiedTs){ lastNotifiedTs=maxOtherTs; playChime(); }
    }
    if(settingsSyncedFromCloud) checkAutoResetChecklists();
    if(typeof syncShopping==='function') syncShopping();
    saveLocal(); render(); cleanupOldPhotos();
  }catch(err){ setSyncWarn('⚠️ '+(err.message||'Cloud error')); }
}

/* ===== LOCK SCREEN ===== */
function isUnlocked(){ try{ return localStorage.getItem('kestia_unlocked')===APP_PASSCODE; }catch(e){ return false; } }
function unlockApp(ev){
  ev.preventDefault();
  const v=document.getElementById('lock-pin').value.trim();
  if(v===APP_PASSCODE){ localStorage.setItem('kestia_unlocked',APP_PASSCODE); document.getElementById('lock-screen').classList.add('hidden'); document.getElementById('lock-err').textContent=''; startApp(); }
  else { document.getElementById('lock-err').textContent='Wrong passcode.'; document.getElementById('lock-pin').value=''; }
}
function lockApp(){ localStorage.removeItem('kestia_unlocked'); document.getElementById('lock-screen').classList.remove('hidden'); }

/* ===== CHECKLIST AUTO-RESET ===== */
function getServiceDayStart(d){ const x=new Date(d.getTime()); if(x.getHours()<4) x.setDate(x.getDate()-1); x.setHours(4,0,0,0); return x; }
function checkAutoResetChecklists(){
  if(!state.checklists?.length) return;
  const now=new Date(), todayStart=getServiceDayStart(now); let changed=false;
  state.checklists.forEach(cl=>{
    // Only reset checklists explicitly configured for daily or weekly auto-reset
    const freq=cl.frequency||'manual';
    if(freq!=='daily' && freq!=='weekly') return;
    const last=cl.lastResetAt?new Date(cl.lastResetAt):null;
    if(!last){ cl.lastResetAt=todayStart.toISOString(); cl.lastResetReason='Initialized'; changed=true; return; }
    let should=false;
    if(freq==='daily' && last.getTime()<todayStart.getTime()) should=true;
    if(freq==='weekly'){ const wd=typeof cl.weeklyDay==='number'?cl.weeklyDay:1; if(todayStart.getDay()===wd && last.getTime()<todayStart.getTime()) should=true; }
    if(should){
      (cl.items||[]).forEach(it=>{ it.done=false; it.doneBy=null; it.doneAt=null; });
      cl.lastResetAt=now.toISOString(); cl.lastResetReason=freq==='daily'?'Auto daily 4:00 AM':('Auto weekly '+DAY_FULL[typeof cl.weeklyDay==='number'?cl.weeklyDay:1]+' 4:00 AM');
      cl.lastCompletedAt=null; cl.lastCompletedBy=null; changed=true;
    }
  });
  if(changed){ saveLocal(); syncSettingsToCloud(); render(); }
}

/* ===== GOOGLE SHEETS ===== */
const SHEET_ID = "1e5VcDTrpWXfeuGF0u7-ltDJAS6G8YN873jkM9_i-IUQ";
const SHEET_EDIT_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`;
const SHEET_TABS = [
  { id:"Waiters - Available Today", label:"Waiters - Available Today" },
  { id:"Kitchen daily stock", label:"Kitchen daily stock" },
  { id:"Kitchen Update Stock", label:"Kitchen Update Stock" }
];
const cellVal = (c) => !c ? '' : (c.f!=null ? String(c.f).trim() : (c.v!=null ? String(c.v).trim() : ''));
async function fetchTabMatrix(tab){
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tab)}&headers=0&_=${Date.now()}`;
  const res = await fetch(url); if(!res.ok) throw new Error('Sheet HTTP '+res.status);
  const txt = await res.text(); const s=txt.indexOf('{'), e=txt.lastIndexOf('}');
  const json = JSON.parse(txt.slice(s,e+1));
  if(json.status==='error') throw new Error('Tab not found: '+tab);
  let rows = (json.table.rows||[]).map(r=>{ const a=(r.c||[]).map(cellVal); while(a.length&&a[a.length-1]==='') a.pop(); return a; }).filter(a=>a.length);
  rows = rows.filter((arr,idx)=>{ const j=arr.join(' ').toUpperCase(); if(idx<3&&arr.length===1&&(j.startsWith('KESTIA |')||j.includes('KITCHEN DAILY STOCK')||j.startsWith('WAITERS')||j.includes('AVAILABLE TODAY'))) return false; if(idx===0&&/^(DISH|ITEM|PRODUCT|NAME|AVAILABLE|QTY|QUANTITY)\b/i.test(arr[0])&&arr.length>=2) return false; return true; });
  state.sheetMatrix = rows;
}
async function refreshSheet(silent){
  if(state.sheetLoading) return; state.sheetLoading=true;
  try{ if(!silent) setSyncWarn('Loading '+state.sheetTab+'...'); if(window.SHEET_MODAL_OPEN) openSheetModal(); await fetchTabMatrix(state.sheetTab); state.sheetLoadedAt=new Date().toISOString(); if(!silent) setSyncWarn('☁️ Connected · Live sync active'); }
  catch(err){ setSyncWarn('Sheet error: '+(err.message||err)); }
  state.sheetLoading=false; if(window.SHEET_MODAL_OPEN) openSheetModal(); render();
}
function selectSheetTab(tab){ state.sheetTab=tab; state.sheetMatrix=[]; state.sheetSearch=''; refreshSheet(false); }
function badgeClassFor(val){
  const v=String(val||'').trim().toUpperCase(); if(!v) return 'stock-neutral';
  if(['0','NO','OUT','86','LOW','NONE','FALSE','SOLD OUT'].includes(v)) return 'stock-out';
  if(/^\d+/.test(v)){ const n=parseFloat(v); return n<=0?'stock-out':n<=3?'stock-low':'stock-ok'; }
  if(['YES','AVAILABLE','OK','TRUE','IN STOCK'].includes(v)) return 'stock-ok';
  return 'stock-neutral';
}
function renderStockRows(){
  const q=(state.sheetSearch||'').trim().toLowerCase(), rows=state.sheetMatrix||[];
  const list=q?rows.filter(a=>a.join(' ').toLowerCase().includes(q)):rows;
  if(!list.length) return '<div style="text-align:center;color:#6b7280;font-size:13px;padding:18px">No items found.</div>';
  return list.map(arr=>{
    const name=arr[0]||'', isTotal=/^TOTAL/i.test(name);
    let vals=''; for(let i=1;i<arr.length;i++){ if(arr[i]===''||arr[i]==null) continue; vals+=`<span class="stock-badge ${badgeClassFor(arr[i])}">${esc(arr[i])}</span>`; }
    return `<div class="stock-row${isTotal?' total-row':''}"><div class="stock-name">${esc(name)}</div><div class="stock-vals">${vals}</div></div>`;
  }).join('');
}
function filterStockList(){ state.sheetSearch=document.getElementById('stock-search-inp')?.value||''; const b=document.getElementById('stock-list-box'); if(b) b.innerHTML=renderStockRows(); }
function openSheetModal(){
  window.SHEET_MODAL_OPEN=true; const rows=state.sheetMatrix||[];
  let h='<div><div class="pills">'+SHEET_TABS.map(t=>`<button type="button" class="pill${state.sheetTab===t.id?' active':''}" onclick="selectSheetTab('${esc(t.id)}')">${esc(t.label)}</button>`).join('')+'</div>';
  h+='<div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap"><button type="button" class="btn btn-light" style="padding:7px 10px;font-size:12px" onclick="refreshSheet()">'+(state.sheetLoading?'↻ Loading...':'↻ Refresh')+'</button><a href="'+SHEET_EDIT_URL+'" target="_blank" rel="noopener" class="btn btn-teal" style="padding:7px 10px;font-size:12px">↗ Open in Sheets (Edit)</a></div>';
  if(!rows.length) h+='<div class="card" style="text-align:center;color:#6b7280;font-size:13px">Tap Refresh to load '+esc(state.sheetTab)+'</div>';
  else h+=`<div style="display:flex;justify-content:space-between;margin-bottom:6px"><span class="b b-prog">${rows.length} items · ${esc(state.sheetTab)}</span></div><input id="stock-search-inp" class="stock-search" placeholder="Search..." value="${esc(state.sheetSearch)}" oninput="filterStockList()"><div id="stock-list-box" class="stock-compact-wrap">${renderStockRows()}</div>`;
  h+='</div>'; showModal('📊 Stock & Waiters Board', h);
}

/* ===== PHOTOS ===== */
function compressImage(file,maxDim,quality){
  return new Promise((res,rej)=>{
    const img=new Image(), url=URL.createObjectURL(file);
    img.onload=()=>{ URL.revokeObjectURL(url); let w=img.width,h=img.height; if(w>maxDim||h>maxDim){ const s=maxDim/Math.max(w,h); w=Math.round(w*s); h=Math.round(h*s); } const c=document.createElement('canvas'); c.width=w; c.height=h; c.getContext('2d').drawImage(img,0,0,w,h); c.toBlob(b=>b?res(b):rej(new Error('Compression failed')),'image/jpeg',quality); };
    img.onerror=()=>rej(new Error('Could not read image')); img.src=url;
  });
}
async function handlePhotoSelect(ev){
  const file=ev.target.files?.[0]; ev.target.value=''; if(!file||!db) return;
  const btn=document.getElementById('photo-btn'), me=getEmp(state.actingUserId), caption=(document.getElementById('chat-inp')?.value||'').trim();
  try{
    btn.disabled=true; btn.textContent='…';
    const blob=await compressImage(file,900,0.72), path=`${state.activeChat}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.jpg`;
    const up=await db.storage.from('handover-photos').upload(path,blob,{contentType:'image/jpeg'}); if(up.error) throw up.error;
    const url=db.storage.from('handover-photos').getPublicUrl(path).data.publicUrl;
    const ins=await db.from('messages').insert({channel:state.activeChat,sender:me.name,role:me.role,time:nowT(),text:caption||'📷 Photo',photo_url:url,photo_path:path}).select().single();
    if(ins.error) throw ins.error; document.getElementById('chat-inp').value=''; await syncCloud();
  }catch(err){ alert('Photo upload failed: '+(err.message||err)); }
  finally{ btn.disabled=false; btn.textContent='📷'; }
}
async function cleanupOldPhotos(){
  if(!db||cleanupBusy) return; cleanupBusy=true;
  try{
    const cutoff=Date.now()-48*3600*1000, paths=[], ids=[];
    state.channels.forEach(c=>(state.messages[c.id]||[]).forEach(m=>{ if(m.photo_path){ const ts=Date.parse(m.created_at||0)||0; if(ts&&ts<cutoff){ paths.push(m.photo_path); if(isUuid(m.id)) ids.push(m.id); } } }));
    if(!paths.length) return;
    await db.storage.from('handover-photos').remove(paths).catch(()=>{});
    if(ids.length) await db.from('messages').delete().in('id',ids).catch(()=>{});
    state.channels.forEach(c=>{ state.messages[c.id]=(state.messages[c.id]||[]).filter(m=>!m.photo_path||((Date.parse(m.created_at||0)||0)>=cutoff)); });
    saveLocal(); render();
  }catch(e){} finally{ cleanupBusy=false; }
}

/* ===== RENDER ===== */
function render(){
  document.getElementById('h-name').textContent = state.teamName;
  document.getElementById('h-sub').textContent = state.teamSubtitle;
  document.getElementById('chat-sub').textContent = state.teamName;
  const sel=document.getElementById('role-sel');
  if(sel){
    sel.innerHTML = state.employees.map(e=>`<option value="${e.id}"${e.id===state.actingUserId?' selected':''}>${e.is_manager?'👑 ':'👤 '}${esc(e.name)} (${esc(e.role)})</option>`).join('');
    sel.value = state.actingUserId;
  }
  const navActive = state.activeTab==='events' ? 'team' : state.activeTab;
  ['dashboard','tasks','shopping','issues','team'].forEach(t=>{ const b=document.getElementById('nav-'+t); if(b) b.className='nav-btn'+(navActive===t?' active':''); });
  const sb=document.getElementById('shop-nav-badge');
  if(sb && typeof getShoppingBadgeCount==='function'){ const sc=getShoppingBadgeCount(); if(sc>0){ sb.textContent=sc; sb.style.display='inline-flex'; } else sb.style.display='none'; }
  const main=document.getElementById('main');
  if(state.activeTab==='dashboard') main.innerHTML=viewDash();
  else if(state.activeTab==='tasks') main.innerHTML=viewTasks();
  else if(state.activeTab==='shopping') main.innerHTML=(typeof viewShopping==='function'?viewShopping():'');
  else if(state.activeTab==='issues') main.innerHTML=viewIssues();
  else if(state.activeTab==='events') main.innerHTML=viewEvents();
  else if(state.activeTab==='team') main.innerHTML=viewTeam();
  if(document.getElementById('chat-ov').classList.contains('show')) renderChat();
  updateBadges();
}

function metrics(){
  const open=state.tasks.filter(t=>t.status!=='done').length, over=state.tasks.filter(t=>t.status!=='done'&&t.overdue).length;
  const prog=state.tasks.filter(t=>t.status==='in_progress').length, unass=state.tasks.filter(t=>t.status==='unassigned').length;
  const need=state.tasks.filter(t=>t.status==='assigned').length;
  const oi=state.issues.filter(i=>!i.resolved), urg=oi.filter(i=>i.urgent).length;
  return {open,over,prog,unass,need,done:state.completedLog.length,urg,totIss:oi.length};
}
function evProg(ev){ const cl=ev.checklist||[], d=cl.filter(i=>i.done).length; return {done:d,total:cl.length,pct:cl.length?Math.round(d/cl.length*100):0}; }

/* --- DASHBOARD --- */
function activeSpecials(){
  const d=new Date(); if(d.getHours()<4) d.setDate(d.getDate()-1); d.setHours(4,0,0,0);
  return (state.specials||[]).filter(s=>s&&s.active!==false&&(s.created_at?new Date(s.created_at).getTime():Date.now())>=d.getTime());
}
function renderSpecialsCard(){
  const list=activeSpecials();
  let h=`<div class="sp-card"><div class="sp-hdr"><span class="sp-title">✨ Daily Specials</span><div style="display:flex;gap:6px;flex-wrap:wrap">`;
  if(list.length) h+=`<button class="btn btn-light" style="padding:5px 9px;font-size:11px" onclick="shareSpecialsWA()">📲 Share</button><button class="btn btn-gray" style="padding:5px 9px;font-size:11px" onclick="clearTodaySpecials()">Clear All</button>`;
  h+=`<button class="btn btn-teal" style="padding:5px 10px;font-size:11px" onclick="openSpecialModal()">+ Add Special</button></div></div>`;
  if(!list.length) h+=`<div style="font-size:12px;color:#9ca3af">No specials added for today yet.</div>`;
  else list.forEach(sp=>{
    h+=`<div class="sp-item"><div><span class="sp-dish">${esc(sp.dish_name)}</span>${sp.price?`<span class="sp-price">${esc(sp.price)}</span>`:''}</div>${sp.note?`<div class="sp-note">${esc(sp.note)}</div>`:''}<div class="sp-meta">Added by ${esc(sp.created_by||'Team')} · ${esc(fmtAnnTime(sp.created_at))}</div><div class="sp-acts"><button class="btn btn-green" style="padding:5px 9px;font-size:11px" onclick="markSpecialSoldOut('${sp.id}')">86 Sold Out</button><button class="btn btn-gray" style="padding:5px 9px;font-size:11px" onclick="openSpecialModal('${sp.id}')">✎ Edit</button><button class="btn btn-light" style="padding:5px 9px;font-size:11px" onclick="shareOneSpecialWA('${sp.id}')">📲 Share</button><button class="btn btn-red" style="padding:5px 9px;font-size:11px" onclick="deleteSpecial('${sp.id}')">Delete</button></div></div>`;
  });
  return h+`</div>`;
}
function renderChecklistsSection(){
  let h=`<div class="sec"><span class="sec-t">Checklists</span><button class="link" onclick="openNewChecklist()">+ New Checklist</button></div>`;
  if(!(state.checklists||[]).length){
    return h+`<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No checklists yet. Tap <b>+ New Checklist</b> to create one.</div>`;
  }
  (state.checklists||[]).forEach(cl=>{
    const items=cl.items||[], dc=items.filter(i=>i.done).length, freq=cl.frequency||'manual', wd=typeof cl.weeklyDay==='number'?cl.weeklyDay:1;
    const sched=freq==='daily'?'<span class="b b-prog" style="margin-top:0">🔄 Daily 4AM</span>':freq==='weekly'?`<span class="b b-prog" style="margin-top:0">🔄 Weekly ${DAY_SHORT[wd]} 4AM</span>`:'<span class="b b-time" style="margin-top:0">Manual</span>';
    const allDone=items.length>0&&dc===items.length;
    const audit=allDone&&cl.lastCompletedAt?`<div class="done-meta">✓ Completed ${esc(fmtAnnTime(cl.lastCompletedAt))} by ${esc(cl.lastCompletedBy||'Team')}</div>`:(cl.lastResetAt?`<div class="audit">Last reset: ${esc(fmtAnnTime(cl.lastResetAt))} (${esc(cl.lastResetReason||'Manual')})</div>`:'');
    const timePrefix=cl.time?`${esc(cl.time)} · `:'';
    h+=`<div class="card"><div class="row" style="align-items:flex-start;margin-bottom:6px"><div style="flex:1;min-width:0"><div style="font-weight:700;font-size:14px">${esc(cl.title)}</div><div class="muted" style="margin-top:2px">${timePrefix}${dc}/${items.length} done ${sched}</div>${audit}</div><div style="display:flex;gap:4px;flex-shrink:0"><button class="edit-btn" onclick="resetChecklistNow('${cl.id}')">↺ Reset</button><button class="edit-btn" onclick="openEditChecklist('${cl.id}')">✎ Edit</button></div></div>`;
    items.forEach(it=>{
      h+=`<div class="cl-item"><div class="chk${it.done?' done':''}" onclick="toggleCheck('${cl.id}','${it.id}')">${it.done?'✓':''}</div><div style="flex:1" onclick="toggleCheck('${cl.id}','${it.id}')"><div class="cl-txt${it.done?' done':''}">${esc(it.text)}</div>${it.done&&it.doneBy?`<div class="done-meta">Done at ${esc(it.doneAt)} by ${esc(it.doneBy)}</div>`:''}</div></div>`;
    });
    h+=`<form style="display:flex;gap:6px;margin-top:8px" onsubmit="addCheckItem(event,'${cl.id}')"><input id="chk-inp-${cl.id}" class="inp" style="margin:0;padding:7px 10px;font-size:12px" placeholder="Add item..."><button class="btn btn-teal" style="padding:7px 11px" type="submit">+ Add</button></form></div>`;
  });
  return h;
}
function viewDash(){
  const m=metrics(), ev=state.events[0], p=ev?evProg(ev):{pct:0}, unread=unreadAnnouncements();
  let h=`<h1>Dashboard</h1><div class="sub">Today</div>`;
  if(unread.length) h+=`<div class="ann-banner" onclick="openAnnouncementsModal()"><div class="ann-banner-txt">📢 ${unread.length} unread announcement${unread.length>1?'s':''}<br><span style="font-weight:500">Latest: ${esc(unread[0].title)}</span></div><button class="btn btn-teal" style="padding:6px 10px;font-size:11px">Read</button></div>`;
  h+=renderSpecialsCard();
  if(typeof renderDashboardShoppingCard==='function') h+=renderDashboardShoppingCard();
  h+=`<div class="g2"><div class="card" style="margin:0" onclick="state.tasksFilter='open';switchTab('tasks')"><div class="num teal-t">${m.open}</div><div class="lbl-big">Open tasks</div><div class="lbl-sm">${m.prog} in progress · ${m.unass} unassigned</div></div><div class="card alert" style="margin:0" onclick="state.tasksFilter='overdue';switchTab('tasks')"><div class="num red-t">${m.over}</div><div class="lbl-big">Overdue tasks</div></div><div class="card" style="margin:0" onclick="state.tasksFilter='done';switchTab('tasks')"><div class="num green-t">${m.done}</div><div class="lbl-big">Completed today</div></div><div class="card alert" style="margin:0" onclick="switchTab('issues')"><div class="num red-t">${m.urg}</div><div class="lbl-big">Urgent issues</div><div class="lbl-sm">${m.totIss} open total</div></div></div>`;
  h+=`<div class="sec"><span class="sec-t">Task Confirmation Status</span><button class="link" onclick="switchTab('tasks')">Open tasks →</button></div><div class="g3"><div class="st-box" onclick="state.tasksFilter='unassigned';switchTab('tasks')"><div class="n">${m.unass}</div><div class="t">Unassigned</div></div><div class="st-box purple" onclick="state.tasksFilter='assigned';switchTab('tasks')"><div class="n indigo-t">${m.need}</div><div class="t">Needs Confirm</div></div><div class="st-box teal" onclick="state.tasksFilter='in_progress';switchTab('tasks')"><div class="n teal-t">${m.prog}</div><div class="t">In Progress</div></div></div>`;
  h+=`<div class="sec"><span class="sec-t">Event Readiness</span><button class="link" onclick="switchTab('events')">View all</button></div>`;
  h+=ev?`<div class="card" onclick="expandEv('${ev.id}')"><div class="row"><div><div style="font-weight:700">${esc(ev.title)}</div><div class="muted">${esc(ev.date||'')}${ev.guests?' · '+ev.guests+' guests':''}</div></div><div style="font-weight:700">${p.pct}%</div></div><div class="bar"><div class="fill" style="width:${p.pct}%"></div></div></div>`:`<div class="card row"><div><div style="font-weight:700;font-size:13px">No upcoming events</div></div><button class="btn btn-teal" onclick="openNewEvent()">+ Create</button></div>`;
  h+=renderChecklistsSection();
  return h;
}

/* --- TASKS --- */
function isTaskCreator(t, me){
  if(!t||!me) return false;
  if(t.created_by_id) return String(t.created_by_id)===String(me.id);
  if(t.created_by) return String(t.created_by)===String(me.name);
  if(t.assigned_by==='Self-assigned') return String(t.assignee_id||'')===String(me.id);
  if(t.assigned_by) return String(t.assigned_by)===String(me.name);
  return false;
}
function isIssueCreator(iss, me){
  if(!iss||!me) return false;
  if(iss.reporter_id) return String(iss.reporter_id)===String(me.id);
  return String(iss.reporter||'')===String(me.name);
}

function viewTasks(){
  const me=getEmp(state.actingUserId);
  const doneCount=state.tasks.filter(t=>t.status==='done').length;
  let list=state.tasks.filter(t=>{
    if(state.tasksFilter==='all') return true;
    if(state.tasksFilter==='open') return t.status!=='done';
    if(state.tasksFilter==='overdue') return t.overdue&&t.status!=='done';
    return t.status===state.tasksFilter;
  });
  if(state.highlightId) list=list.slice().sort((a,b)=>(String(b.id)===String(state.highlightId)?1:0)-(String(a.id)===String(state.highlightId)?1:0));
  let h=`<div class="row" style="margin-bottom:12px"><h1 style="font-size:22px">Tasks</h1><button class="btn btn-teal" onclick="openNewTask()">+ New Task</button></div><div class="pills">`;
  [['all','All'],['open','Open'],['unassigned','Unassigned'],['assigned','Needs Confirm'],['in_progress','In Progress'],['done','Done'],['overdue','Overdue']].forEach(p=>h+=`<button class="pill${state.tasksFilter===p[0]?' active':''}" onclick="state.tasksFilter='${p[0]}';state.highlightId=null;render()">${p[1]}</button>`);
  h+='</div>';
  if(doneCount>0 && (state.tasksFilter==='done'||state.tasksFilter==='all')){
    h+=`<div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button class="btn btn-red" style="padding:7px 11px;font-size:11.5px" onclick="deleteAllDoneTasks()">🗑️ Delete All Done (${doneCount})</button></div>`;
  }
  if(!list.length) h+='<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No tasks in this view.</div>';
  list.forEach(t=>{
    const asg=t.assignee_id?getEmp(t.assignee_id):null, mine=t.assignee_id===me.id, mgr=isMgr(), creator=isTaskCreator(t,me), qas=parseList(t.comments), waiting=qas.length&&qas[qas.length-1].sender!==(t.assigned_by||'');
    const badge=t.status==='unassigned'?'<span class="b b-open">Open · Unassigned</span>':t.status==='assigned'?'<span class="b b-ass">Assigned · Awaiting Confirm</span>':t.status==='in_progress'?'<span class="b b-prog">In Progress · Confirmed</span>':'<span class="b b-done">Done ✓</span>';
    const audit=t.status==='unassigned'?'Waiting for someone to self-assign or manager to assign':t.status==='assigned'?`Assigned by ${esc(t.assigned_by)} at ${esc(t.assigned_at)} → waiting for ${asg?esc(asg.name):''}`:t.status==='in_progress'?`Confirmed by ${asg?esc(asg.name):''} at ${esc(t.confirmed_at)} (${esc(t.assigned_by)})`:`Completed at ${esc(t.completed_at)} by ${esc(t.completed_by)}`;
    h+=`<div id="hl-${esc(t.id)}" class="tcard${t.overdue&&t.status!=='done'?' over':''}${String(t.id)===String(state.highlightId)?' deep-highlight':''}"><div class="ttitle${t.status==='done'?' done':''}">${esc(t.title)}</div><div>${badge}<span class="b b-st">${esc(t.station)}</span><span class="b ${t.overdue&&t.status!=='done'?'b-over':'b-time'}">${t.status==='done'?'Completed':esc(t.due_label||'')}</span>${qas.length?`<span class="b ${waiting?'qa-wait':'b-time'}">💬 ${qas.length} Q&A${waiting?' · waiting reply':''}</span>`:''}</div><div class="arow">${asg?`<span class="av" style="background:${asg.color}">${esc(asg.initials)}</span><b>${esc(asg.name)}</b>`:'<i style="color:#9ca3af">No assignee yet</i>'}</div><div class="audit">${audit}${t.created_by?' · Created by '+esc(t.created_by):''}</div>`;
    if(t.resolution) h+=`<div class="task-note-box task-res-box"><div class="task-note-lbl">📝 Resolution / Findings</div>${esc(t.resolution)}</div>`;
    if(t.manager_feedback) h+=`<div class="task-note-box task-fb-box"><div class="task-note-lbl">💬 Manager Feedback</div>${esc(t.manager_feedback)}</div>`;
    if(qas.length) h+=`<div class="qa-thread"><div class="qa-thread-title">💬 Task Q&A / Clarifications</div>${qas.map(c=>`<div class="qa-msg"><div class="qa-meta"><b>${esc(c.sender)}</b> · ${esc(c.time)}</div><div class="qa-text">${esc(c.text)}</div></div>`).join('')}</div>`;
    h+='<div class="acts">';
    if(t.status==='unassigned') h+=`<button class="btn btn-teal" onclick="selfAssign('${t.id}')">Self-assign & Confirm</button>${mgr?`<button class="btn btn-ind" onclick="openAssignModal('${t.id}')">Assign to Employee</button>`:''}`;
    if(t.status==='assigned'){ if(mine||mgr) h+=`<button class="btn btn-teal" onclick="confirmTask('${t.id}')">✓ Confirm I will do this</button>`; if(mgr) h+=`<button class="btn btn-gray" onclick="openAssignModal('${t.id}')">Reassign</button>`; }
    if(t.status==='in_progress'&&(mine||mgr)) h+=`<button class="btn btn-green" onclick="openCompleteTaskModal('${t.id}')">Mark as Done ✓</button>`;
    if(t.status==='done') h+=`<button class="btn btn-light" onclick="openResolutionModal('${t.id}')">${t.resolution?'✎ Resolution':'+ Add Resolution'}</button><button class="btn btn-ind" onclick="openFeedbackModal('${t.id}')">${t.manager_feedback?'✎ Feedback':'💬 Feedback'}</button><button class="btn btn-gray" onclick="reopenTask('${t.id}')">Reopen</button><button class="btn btn-red" onclick="deleteTask('${t.id}')">Delete</button>`;
    h+=`<button class="btn btn-ind" onclick="openTaskQAModal('${t.id}')">${qas.length?'💬 Reply / Q&A':'❓ Ask / Clarify'}</button><button class="btn btn-light" onclick="shareTask('${t.id}')">📲 Share</button>`;
    if(t.status!=='done' && creator) h+=`<button class="btn btn-gray" onclick="openEditTaskModal('${t.id}')">✎ Edit</button><button class="btn btn-red" onclick="deleteTask('${t.id}')">Delete</button>`;
    h+='</div></div>';
  });
  return h;
}

/* --- ISSUES --- */
function viewIssues(){
  const me=getEmp(state.actingUserId), m=metrics();
  let list=(state.issues||[]).slice().sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
  if(state.highlightId) list=list.slice().sort((a,b)=>(String(b.id)===String(state.highlightId)?1:0)-(String(a.id)===String(state.highlightId)?1:0));
  let h=`<div class="row" style="margin-bottom:14px"><div><h1 style="font-size:22px">Issues</h1><div class="muted">${m.urg} urgent · ${m.totIss} open total</div></div><button class="btn btn-teal" onclick="openNewIssue()">+ Report Issue</button></div>`;
  if(!list.length) h+='<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No issues reported.</div>';
  list.forEach(iss=>{
    const creator=isIssueCreator(iss,me), qas=parseList(iss.comments), waiting=qas.length&&qas[qas.length-1].sender!==(iss.reporter||'');
    h+=`<div id="hl-${esc(iss.id)}" class="card ${iss.resolved?'':(iss.urgent?'alert':'')}${String(iss.id)===String(state.highlightId)?' deep-highlight':''}" style="${iss.resolved?'opacity:.85':''}"><div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-bottom:5px"><span class="b ${iss.resolved?'b-done':(iss.urgent?'b-urg':'b-norm')}" style="margin-top:0">${iss.resolved?'Resolved':(iss.urgent?'Urgent':'Normal')}</span><span class="muted">${esc(iss.category||'')}</span>${qas.length?`<span class="b ${waiting?'iss-wait':'b-time'}" style="margin-top:0">💬 ${qas.length} Q&A</span>`:''}</div><div style="font-weight:700;font-size:14px;${iss.resolved?'text-decoration:line-through;color:#6b7280':''}">${esc(iss.title)}</div><div class="muted" style="margin-top:4px">Reported by ${esc(iss.reporter||'Team')} · ${esc(fmtIssueTime(iss))}${iss.resolved&&iss.resolved_at?' · Resolved '+esc(iss.resolved_at):''}</div>`;
    if(iss.resolution) h+=`<div class="iss-res-box"><div style="font-size:10px;font-weight:800;text-transform:uppercase;opacity:.8">📝 Fix Note</div>${esc(iss.resolution)}</div>`;
    if(qas.length) h+=`<div class="iss-qa-thread"><div class="iss-qa-title">💬 Issue Q&A</div>${qas.map(c=>`<div class="iss-qa-msg"><div class="iss-qa-meta"><b>${esc(c.sender)}</b> · ${esc(c.time)}</div><div class="iss-qa-text">${esc(c.text)}</div></div>`).join('')}</div>`;
    h+='<div class="acts">';
    if(!iss.resolved) h+=`<button class="btn btn-teal" onclick="openIssueResolveModal('${iss.id}')">Resolve</button>`;
    else h+=`<button class="btn btn-gray" onclick="toggleIssue('${iss.id}',true)">Reopen</button><button class="btn btn-light" onclick="openIssueFixNoteModal('${iss.id}')">✎ Fix Note</button>`;
    h+=`<button class="btn btn-ind" onclick="openIssueQAModal('${iss.id}')">${qas.length?'💬 Reply / Q&A':'❓ Ask / Clarify'}</button><button class="btn btn-light" onclick="shareIssue('${iss.id}')">📲 Share</button>`;
    if(!iss.resolved && creator) h+=`<button class="btn btn-gray" onclick="openEditIssueModal('${iss.id}')">✎ Edit</button><button class="btn btn-red" onclick="deleteIssue('${iss.id}')">Delete</button>`;
    else if(iss.resolved && creator) h+=`<button class="btn btn-gray" onclick="deleteIssue('${iss.id}')">Delete</button>`;
    h+='</div></div>';
  });
  return h;
}

/* --- EVENTS --- */
function viewEvents(){
  let h=`<h1 style="font-size:22px">Events & Prep</h1><div class="sub">Create events when you have private dinners or bookings</div><button class="btn btn-teal" style="width:100%;padding:11px;margin-bottom:14px" onclick="openNewEvent()">+ New Event</button>`;
  if(!state.events.length) h+='<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No events created yet.</div>';
  state.events.forEach(ev=>{
    const p=evProg(ev), open=state.expandedEv===ev.id;
    h+=`<div class="card"><div class="row" style="align-items:flex-start"><div style="cursor:pointer;flex:1" onclick="expandEv('${ev.id}')"><div style="font-weight:700">${esc(ev.title)}</div><div class="muted">${esc(ev.date||'')}${ev.guests?' · '+ev.guests+' guests':''} · ${p.done}/${p.total}</div></div><div style="text-align:right"><div style="font-weight:800;color:#0d6868">${p.pct}%</div><button class="edit-btn" style="margin-top:4px" onclick="openEditEvent('${ev.id}')">✎ Edit</button></div></div><div class="bar"><div class="fill" style="width:${p.pct}%"></div></div><div style="text-align:right;font-size:11px;color:#0d6868;font-weight:600;margin-top:6px;cursor:pointer" onclick="expandEv('${ev.id}')">${open?'Hide ▲':'Checklist ▼'}</div>`;
    if(open){ h+='<div style="margin-top:8px;padding-top:8px;border-top:1px solid #f3f4f6">'; (ev.checklist||[]).forEach(it=>h+=`<div class="cl-item" onclick="toggleEvItem('${ev.id}','${it.id}')"><div class="chk${it.done?' done':''}">${it.done?'✓':''}</div><div class="cl-txt${it.done?' done':''}">${esc(it.text)}</div></div>`); h+=`<form style="display:flex;gap:6px;margin-top:8px" onsubmit="addEvItem(event,'${ev.id}')"><input id="ev-inp-${ev.id}" class="inp" style="margin:0" required placeholder="Add prep item..."><button class="btn btn-teal" type="submit">+ Add</button></form></div>`; }
    h+='</div>';
  });
  return h;
}

/* --- TEAM --- */
function getWeekDays(offset=0){
  const now=new Date(); const d=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const day=d.getDay(), diff=day===0?-6:1-day; d.setDate(d.getDate()+diff+(offset*7));
  return Array.from({length:7},(_,i)=>{ const x=new Date(d); x.setDate(d.getDate()+i); return x; });
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const getShiftRow = (empId,ds) => (state.shifts||[]).find(x=>String(x.emp_id)===String(empId)&&x.work_date===ds)||null;
const getShift = (empId,ds) => (getShiftRow(empId,ds)||{}).shift_type||'';
function fmt12(t){
  if(!t||!String(t).includes(':')) return '';
  const [hh,mm]=String(t).split(':').map(n=>parseInt(n,10));
  if(isNaN(hh)||isNaN(mm)) return '';
  const ap=hh>=12?'pm':'am', h12=(hh%12)||12;
  return mm?`${h12}:${String(mm).padStart(2,'0')}${ap}`:`${h12}${ap}`;
}
function shiftLabel(t){ return {lunch:'Lunch',dinner:'Dinner',both:'Double',custom:'Shift',off:'Off',holiday:'Holiday'}[t]||''; }
function shiftDisplay(row){
  if(!row||!row.shift_type) return '';
  if(row.start_time&&row.end_time) return `${fmt12(row.start_time)}–${fmt12(row.end_time)}`;
  return shiftLabel(row.shift_type);
}
function shiftCellHtml(row){
  if(!row||!row.shift_type) return '·';
  if(row.start_time&&row.end_time) return `<span>${esc(fmt12(row.start_time))}</span><span>${esc(fmt12(row.end_time))}</span>`;
  return {lunch:'L',dinner:'D',both:'Dbl',custom:'Shift',off:'Off',holiday:'Hol'}[row.shift_type]||'·';
}
function shiftClass(t){ return {lunch:'rp-lunch',dinner:'rp-dinner',both:'rp-both',custom:'rp-custom',off:'rp-off',holiday:'rp-holiday'}[t]||'rp-none'; }

function viewTeam(){
  const me=getEmp(state.actingUserId), days=getWeekDays(0), todayStr=ymd(new Date());
  let h=`<h1 style="font-size:22px">Team & Log</h1><div class="sub">Events, rota, stock, announcements, staff</div>`;
  h+=`<div class="card"><div class="row"><div><div style="font-weight:800;font-size:14px">📅 Events &amp; Prep</div><div class="muted">${(state.events||[]).length} upcoming private dinner${(state.events||[]).length===1?'':'s'} &amp; bookings</div></div><button class="btn btn-teal" onclick="switchTab('events')">Open Events →</button></div></div>`;
  h+=`<div class="card"><div class="row"><div><div style="font-weight:800;font-size:14px">📊 Stock & Waiters Board</div><div class="muted">Waiters Available Today + Kitchen Stock</div></div><button class="btn btn-teal" onclick="openSheetModal()">Open Stock</button></div></div>`;
  h+=`<div class="card"><div class="row"><div><div style="font-weight:800;font-size:14px">📢 Team Announcements</div><div class="muted">${unreadAnnouncements().length} unread for you</div></div><button class="btn btn-teal" onclick="openAnnouncementsModal()">Open Updates</button></div></div>`;
  h+=`<div class="card"><div class="row" style="margin-bottom:6px"><div><div style="font-weight:800;font-size:14px">🗓️ Weekly Rota & My Shifts</div><div class="muted">${esc(me.name)} · ${days[0].toLocaleDateString([],{month:'short',day:'numeric'})} – ${days[6].toLocaleDateString([],{month:'short',day:'numeric'})}</div></div><button class="btn btn-teal" onclick="openRotaModal()">Open Rota →</button></div><div class="rota-wrap" style="margin-bottom:0">`;
  days.forEach(d=>{ const ds=ymd(d), row=getShiftRow(me.id,ds), tp=row?row.shift_type:''; h+=`<div class="rota-day${ds===todayStr?' today':''}"><div class="rota-dname">${DAY_SHORT[d.getDay()]}</div><div class="rota-dnum">${d.getDate()}</div><span class="rota-pill ${shiftClass(tp)}">${esc(shiftDisplay(row))||'—'}</span></div>`; });
  h+=`</div></div>`;
  h+=`<div class="card row"><div><div class="muted" style="text-transform:uppercase;font-weight:700">Team Name</div><div style="font-weight:800">${esc(state.teamName)}</div></div><button class="btn btn-light" onclick="openTeamName()">Edit</button></div>`;
  h+=`<button class="btn btn-teal" style="width:100%;padding:11px;margin-bottom:12px" onclick="openAddEmp()">+ Add Team Member</button>`;
  h+=`<div class="card"><div style="font-weight:700;font-size:13px;margin-bottom:8px">Employees</div>`;
  state.employees.forEach(emp=>{
    const sel=state.actingUserId===emp.id;
    h+=`<div class="ritem${sel?' sel':''}"><div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;cursor:pointer" onclick="changeUser('${emp.id}')"><span class="av" style="width:32px;height:32px;background:${emp.color}">${esc(emp.initials)}</span><div style="min-width:0"><div style="font-size:12px;font-weight:700">${esc(emp.name)}${sel?' (Active)':''}</div><div class="muted">${esc(emp.role)} · ${esc(emp.station)}</div></div></div><button class="edit-btn" onclick="openEmpModal('${emp.id}')">Edit</button></div>`;
  });
  h+=`</div><div class="card"><div class="row" style="margin-bottom:8px"><div style="font-weight:700;font-size:13px">When Things Were Done</div><span class="b b-done" style="margin-top:0">${state.completedLog.length} today</span></div>`;
  if(!state.completedLog.length) h+='<div class="muted">No tasks marked done yet.</div>';
  else state.completedLog.slice().reverse().forEach(l=>h+=`<div class="log"><div><div style="font-size:12px;font-weight:700">${esc(l.taskTitle)}</div><div style="font-size:11px;color:#166534">Done by ${esc(l.employeeName)}</div></div><span class="b b-done" style="margin-top:0">${esc(l.time)}</span></div>`);
  h+=`<button class="btn btn-gray" style="width:100%;margin-top:10px;padding:10px" onclick="lockApp()">🔒 Lock App</button></div>`;
  return h;
}

/* ===== ANNOUNCEMENTS ===== */
function unreadAnnouncements(){ const me=getEmp(state.actingUserId); return (state.announcements||[]).filter(a=>!parseList(a.acknowledged_by).some(x=>x.emp_id===me.id||x.name===me.name)); }
function openAnnouncementsModal(){
  const me=getEmp(state.actingUserId);
  const list=(state.announcements||[]).slice().sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
  let h=`<div><div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap">${isMgr()?'<button class="btn btn-teal" style="padding:8px 12px;font-size:12px" onclick="openNewAnnouncementModal()">+ New Announcement</button>':''}<button class="btn btn-light" style="padding:8px 12px;font-size:12px" onclick="syncCloud()">↻ Refresh</button></div>`;
  if(!list.length) h+='<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No announcements posted yet.</div>';
  list.forEach(ann=>{
    const acks=parseList(ann.acknowledged_by), acked=acks.some(x=>x.emp_id===me.id||x.name===me.name);
    h+=`<div class="ann-card${!acked?' unread':''}"><span class="ann-cat">${esc(ann.category||'General Update')}</span><div class="ann-title">${esc(ann.title)}</div><div class="ann-body">${esc(ann.body)}</div><div class="ann-meta">Posted by ${esc(ann.created_by||'Manager')} · ${esc(fmtAnnTime(ann.created_at))}</div>`;
    if(!acked) h+=`<button class="btn btn-teal" style="width:100%;margin-top:10px;padding:10px" onclick="acknowledgeAnnouncement('${ann.id}')">✓ Read & Understood</button>`;
    else h+=`<div style="margin-top:10px;padding:8px 10px;border-radius:10px;background:#dcfce7;color:#166534;font-size:12px;font-weight:700">✓ You acknowledged this</div>`;
    if(isMgr()){ h+=`<div class="ann-ack-box"><div style="font-size:11.5px;font-weight:800;margin-bottom:5px">Read: ${acks.length}/${state.employees.length}</div>`; state.employees.forEach(e=>{ const done=acks.some(x=>x.emp_id===e.id||x.name===e.name); h+=`<span class="ann-person ${done?'ann-yes':'ann-no'}">${done?'✓':'⏳'} ${esc(e.name.split(' ')[0])}</span>`; }); h+='</div>'; }
    h+=`<div class="acts"><button class="btn btn-light" onclick="shareAnnouncementWA('${ann.id}')">📲 Share</button>${isMgr()?`<button class="btn btn-gray" onclick="openNewAnnouncementModal('${ann.id}')">✎ Edit</button><button class="btn btn-red" onclick="deleteAnnouncement('${ann.id}')">Delete</button>`:''}</div></div>`;
  });
  showModal('📢 Team Announcements', h+'</div>'); updateBadges();
}

/* ===== MODALS & ACTIONS ===== */
function showModal(title, html){ document.getElementById('modal-title').textContent=title; document.getElementById('modal-body').innerHTML=html; document.getElementById('modal-ov').classList.add('show'); }
function closeModal(){ document.getElementById('modal-ov').classList.remove('show'); window.SHEET_MODAL_OPEN=false; }
function switchTab(tab){ state.activeTab=tab; render(); document.getElementById('main').scrollTop=0; }
function changeUser(id){ state.actingUserId=id; ensureLastRead(id); saveLocal(); render(); if(typeof window.syncPushEmployee==='function') window.syncPushEmployee(id); }

/* Tasks actions */
function selfAssign(id){ const t=state.tasks.find(x=>x.id===id), me=getEmp(state.actingUserId); if(!t) return; const tm=nowT(); Object.assign(t,{assignee_id:me.id,assigned_by:'Self-assigned',assigned_at:tm,confirmed_at:tm,status:'in_progress'}); saveLocal(); render(); if(db&&isUuid(id)) db.from('tasks').update({assignee_id:me.id,assigned_by:'Self-assigned',assigned_at:tm,confirmed_at:tm,status:'in_progress'}).eq('id',id).then(syncCloud); }
function confirmTask(id){ const t=state.tasks.find(x=>x.id===id); if(!t) return; const tm=nowT(); t.confirmed_at=tm; t.status='in_progress'; saveLocal(); render(); if(db&&isUuid(id)) db.from('tasks').update({confirmed_at:tm,status:'in_progress'}).eq('id',id).then(syncCloud); }
function reopenTask(id){ const t=state.tasks.find(x=>x.id===id); if(!t) return; t.status='in_progress'; t.completed_at=null; t.completed_by=null; saveLocal(); render(); if(db&&isUuid(id)) db.from('tasks').update({status:'in_progress',completed_at:null,completed_by:null}).eq('id',id); }
function openAssignModal(id){ const html=state.employees.map(e=>`<button class="ritem" style="width:100%;cursor:pointer" onclick="assignTo('${id}','${e.id}')"><div style="display:flex;align-items:center;gap:8px"><span class="av" style="background:${e.color}">${esc(e.initials)}</span><div style="text-align:left"><div style="font-weight:700;font-size:13px">${esc(e.name)}</div><div class="muted">${esc(e.role)} · ${esc(e.station)}</div></div></div><b style="color:#0d6868;font-size:12px">Assign →</b></button>`).join(''); showModal('Assign Task', html); }
function assignTo(taskId, empId){ const t=state.tasks.find(x=>x.id===taskId), me=getEmp(state.actingUserId); if(!t) return; const tm=nowT(); Object.assign(t,{assignee_id:empId,assigned_by:me.name,assigned_at:tm,confirmed_at:null,status:'assigned'}); saveLocal(); closeModal(); render(); if(db&&isUuid(taskId)) db.from('tasks').update({assignee_id:empId,assigned_by:me.name,assigned_at:tm,confirmed_at:null,status:'assigned'}).eq('id',taskId).then(syncCloud); }
function openNewTask(){ const opts=state.employees.map(e=>`<option value="${e.id}">${esc(e.name)} (${esc(e.role)})</option>`).join(''); showModal('New Task',`<form onsubmit="saveNewTask(event)"><label class="flbl">Task Description *</label><input id="nt-title" class="inp" required placeholder="e.g., Prep tiramisu"><label class="flbl">Station</label><select id="nt-station" class="inp"><option>Kitchen</option><option>FOH</option><option>Bar</option><option>Events</option><option>Maintenance</option></select><label class="flbl">Assign to</label><select id="nt-ass" class="inp"><option value="">Leave unassigned</option>${opts}</select><label class="flbl">Due</label><select id="nt-due" class="inp"><option value="today">Today</option><option value="overdue">Overdue / Immediate</option></select><button class="btn btn-teal" style="width:100%;padding:12px">Save Task</button></form>`); }
async function saveNewTask(ev){ ev.preventDefault(); const me=getEmp(state.actingUserId), title=document.getElementById('nt-title').value.trim(), station=document.getElementById('nt-station').value, ass=document.getElementById('nt-ass').value||null, due=document.getElementById('nt-due').value, tm=nowT(); let status='unassigned',ab=null,at=null,cf=null; if(ass){ if(ass===me.id){status='in_progress';ab='Self-assigned';at=tm;cf=tm;} else {status='assigned';ab=me.name;at=tm;} } const row={title,station,assignee_id:ass,status,assigned_by:ab,assigned_at:at,confirmed_at:cf,due_label:due==='overdue'?'Overdue now':'Today',overdue:due==='overdue',created_by_id:me.id,created_by:me.name}; closeModal(); if(db){ const r=await db.from('tasks').insert(row); if(r.error) setSyncWarn(r.error.message); else await syncCloud(); } else { state.tasks.unshift({id:'t-'+Date.now(),...row}); saveLocal(); render(); } }
function openEditTaskModal(id){
  const t=state.tasks.find(x=>x.id===id), me=getEmp(state.actingUserId);
  if(!t||t.status==='done') return;
  if(!isTaskCreator(t,me)){ alert('Only the person who created this task can edit it.'); return; }
  const stations=['Kitchen','FOH','Bar','Events','Maintenance'];
  const opts=state.employees.map(e=>`<option value="${e.id}"${t.assignee_id===e.id?' selected':''}>${esc(e.name)} (${esc(e.role)})</option>`).join('');
  showModal('✎ Edit Task',`<form onsubmit="saveEditedTask(event,'${t.id}')"><label class="flbl">Task Description *</label><input id="et-title" class="inp" required value="${esc(t.title)}"><label class="flbl">Station</label><select id="et-station" class="inp">${stations.map(s=>`<option${t.station===s?' selected':''}>${s}</option>`).join('')}</select><label class="flbl">Assign to</label><select id="et-ass" class="inp"><option value="">Leave unassigned</option>${opts}</select><label class="flbl">Due</label><select id="et-due" class="inp"><option value="today"${!t.overdue?' selected':''}>Today</option><option value="overdue"${t.overdue?' selected':''}>Overdue / Immediate</option></select><button class="btn btn-teal" style="width:100%;padding:12px">Save Changes</button></form>`);
}
async function saveEditedTask(ev,id){
  ev.preventDefault();
  const t=state.tasks.find(x=>x.id===id), me=getEmp(state.actingUserId);
  if(!t||t.status==='done'||!isTaskCreator(t,me)) return;
  const title=document.getElementById('et-title').value.trim(), station=document.getElementById('et-station').value, ass=document.getElementById('et-ass').value||null, due=document.getElementById('et-due').value, tm=nowT();
  if(!title) return;
  const patch={title,station,assignee_id:ass,due_label:due==='overdue'?'Overdue now':'Today',overdue:due==='overdue'};
  if(ass!==t.assignee_id){
    if(!ass){ patch.status='unassigned'; patch.assigned_by=null; patch.assigned_at=null; patch.confirmed_at=null; }
    else if(ass===me.id){ patch.status='in_progress'; patch.assigned_by='Self-assigned'; patch.assigned_at=tm; patch.confirmed_at=tm; }
    else { patch.status='assigned'; patch.assigned_by=me.name; patch.assigned_at=tm; patch.confirmed_at=null; }
  }
  Object.assign(t,patch); closeModal(); saveLocal(); render();
  if(db&&isUuid(id)){ const r=await db.from('tasks').update(patch).eq('id',id); if(r.error) setSyncWarn(r.error.message); else await syncCloud(); }
}
async function deleteTask(id){
  const t=state.tasks.find(x=>x.id===id), me=getEmp(state.actingUserId);
  if(!t) return;
  if(t.status!=='done' && !isTaskCreator(t,me)){ alert('Only the person who created this task can delete it.'); return; }
  if(!confirm('Delete this task?')) return;
  state.tasks=state.tasks.filter(x=>x.id!==id); saveLocal(); render();
  if(db&&isUuid(id)){ const r=await db.from('tasks').delete().eq('id',id); if(r.error) setSyncWarn(r.error.message); else await syncCloud(); }
}
async function deleteAllDoneTasks(){
  const doneList=state.tasks.filter(t=>t.status==='done');
  if(!doneList.length) return;
  if(!confirm(`Delete all ${doneList.length} completed task${doneList.length>1?'s':''}?`)) return;
  const ids=doneList.map(t=>t.id).filter(isUuid);
  state.tasks=state.tasks.filter(t=>t.status!=='done');
  state.completedLog=[];
  saveLocal(); render(); syncSettingsToCloud();
  if(db&&ids.length){ const r=await db.from('tasks').delete().in('id',ids); if(r.error) setSyncWarn(r.error.message); else await syncCloud(); }
}
function openCompleteTaskModal(id){ const t=state.tasks.find(x=>x.id===id); if(!t) return; showModal('Complete Task',`<form onsubmit="confirmMarkDoneWithNote(event,'${t.id}')"><div class="card" style="margin-bottom:10px;padding:10px 12px"><b>${esc(t.title)}</b></div><label class="flbl">Findings / Resolution (optional)</label><textarea id="done-note-inp" class="inp" rows="4" placeholder="Optional note..."></textarea><button type="submit" class="btn btn-green" style="width:100%;padding:11px;margin-bottom:8px">✓ Save & Mark Done</button><button type="button" class="btn btn-gray" style="width:100%;padding:10px" onclick="confirmMarkDoneWithNote(null,'${t.id}',true)">Quick Done</button></form>`); }
async function confirmMarkDoneWithNote(ev,id,skip){ if(ev) ev.preventDefault(); const t=state.tasks.find(x=>x.id===id); if(!t) return; const note=skip?'':(document.getElementById('done-note-inp')?.value.trim()||''), asg=t.assignee_id?getEmp(t.assignee_id):getEmp(state.actingUserId), tm=nowT(); t.status='done'; t.completed_at='Today at '+tm; t.completed_by=asg.name; if(note) t.resolution=note; state.completedLog.push({taskTitle:t.title,employeeName:asg.name,time:tm}); closeModal(); saveLocal(); render(); syncSettingsToCloud(); if(db&&isUuid(id)){ const patch={status:'done',completed_at:t.completed_at,completed_by:asg.name}; if(note) patch.resolution=note; await db.from('tasks').update(patch).eq('id',id); syncCloud(); } }
function openResolutionModal(id){ const t=state.tasks.find(x=>x.id===id); if(!t) return; showModal('Resolution',`<form onsubmit="saveTaskResolution(event,'${t.id}')"><div class="card" style="margin-bottom:10px;padding:10px 12px"><b>${esc(t.title)}</b></div><label class="flbl">Resolution *</label><textarea id="res-inp" class="inp" rows="4" required>${esc(t.resolution||'')}</textarea><button class="btn btn-teal" style="width:100%;padding:11px">Save</button></form>`); }
async function saveTaskResolution(ev,id){ ev.preventDefault(); const t=state.tasks.find(x=>x.id===id); if(!t) return; const txt=document.getElementById('res-inp').value.trim(); if(!txt) return; t.resolution=txt; closeModal(); saveLocal(); render(); if(db&&isUuid(id)){ await db.from('tasks').update({resolution:txt}).eq('id',id); syncCloud(); } }
function openFeedbackModal(id){ const t=state.tasks.find(x=>x.id===id); if(!t) return; showModal('Manager Feedback',`<form onsubmit="saveTaskFeedback(event,'${t.id}')"><div class="card" style="margin-bottom:10px;padding:10px 12px"><b>${esc(t.title)}</b></div><textarea id="fb-inp" class="inp" rows="3">${esc(t.manager_feedback||'')}</textarea><button class="btn btn-teal" style="width:100%;padding:11px">Save</button></form>`); }
async function saveTaskFeedback(ev,id){ ev.preventDefault(); const t=state.tasks.find(x=>x.id===id), me=getEmp(state.actingUserId); if(!t) return; const txt=document.getElementById('fb-inp').value.trim(), tm=nowT(); t.manager_feedback=txt; t.feedback_by=me.name; t.feedback_at=tm; closeModal(); saveLocal(); render(); if(db&&isUuid(id)){ await db.from('tasks').update({manager_feedback:txt,feedback_by:me.name,feedback_at:tm}).eq('id',id); syncCloud(); } }
function openTaskQAModal(id){ const t=state.tasks.find(x=>x.id===id); if(!t) return; const list=parseList(t.comments); const thread=list.length?`<div class="qa-thread" style="margin-bottom:10px"><div class="qa-thread-title">Q&A (${list.length})</div>${list.map(c=>`<div class="qa-msg"><div class="qa-meta"><b>${esc(c.sender)}</b> · ${esc(c.time)}</div><div class="qa-text">${esc(c.text)}</div></div>`).join('')}</div>`:''; showModal('❓ Task Question',`<div class="card" style="margin-bottom:10px;padding:10px 12px"><b>${esc(t.title)}</b></div>${thread}<form onsubmit="sendTaskQuestion(event,'${t.id}')"><textarea id="qa-inp" class="inp" rows="3" required placeholder="Your question..."></textarea><button type="submit" class="btn btn-teal" style="width:100%;padding:11px">💬 Post Question</button></form>`); }
async function sendTaskQuestion(ev,id){ ev.preventDefault(); const t=state.tasks.find(x=>x.id===id), me=getEmp(state.actingUserId); if(!t) return; const txt=document.getElementById('qa-inp').value.trim(); if(!txt) return; const list=parseList(t.comments); list.push({id:'q-'+Date.now(),sender:me.name,role:me.role,time:nowT(),text:txt,created_at:new Date().toISOString()}); t.comments=list; closeModal(); saveLocal(); render(); if(db&&isUuid(id)){ await db.from('tasks').update({comments:list}).eq('id',id); syncCloud(); } }

/* Issues actions */
function openNewIssue(){ showModal('Report Issue',`<form onsubmit="saveNewIssue(event)"><label class="flbl">Description *</label><input id="ni-title" class="inp" required><label class="flbl">Category</label><select id="ni-cat" class="inp"><option>Equipment</option><option>Inventory</option><option>FOH</option><option>Safety</option></select><label class="flbl">Severity</label><select id="ni-urg" class="inp"><option value="false">Normal</option><option value="true">Urgent</option></select><button class="btn btn-teal" style="width:100%;padding:12px">Submit</button></form>`); }
async function saveNewIssue(ev){ ev.preventDefault(); const me=getEmp(state.actingUserId), title=document.getElementById('ni-title').value.trim(), category=document.getElementById('ni-cat').value, urgent=document.getElementById('ni-urg').value==='true', tm=nowT(); closeModal(); if(db){ await db.from('issues').insert({title,category,reporter:me.name,reporter_id:me.id,time:tm,urgent,resolved:false}); syncCloud(); } }
function openEditIssueModal(id){
  const iss=state.issues.find(x=>x.id===id), me=getEmp(state.actingUserId);
  if(!iss||iss.resolved) return;
  if(!isIssueCreator(iss,me)){ alert('Only the person who reported this issue can edit it.'); return; }
  const cats=['Equipment','Inventory','FOH','Safety'];
  showModal('✎ Edit Issue',`<form onsubmit="saveEditedIssue(event,'${iss.id}')"><label class="flbl">Description *</label><input id="ei-title" class="inp" required value="${esc(iss.title)}"><label class="flbl">Category</label><select id="ei-cat" class="inp">${cats.map(c=>`<option${iss.category===c?' selected':''}>${c}</option>`).join('')}</select><label class="flbl">Severity</label><select id="ei-urg" class="inp"><option value="false"${!iss.urgent?' selected':''}>Normal</option><option value="true"${iss.urgent?' selected':''}>Urgent</option></select><button class="btn btn-teal" style="width:100%;padding:12px">Save Changes</button></form>`);
}
async function saveEditedIssue(ev,id){
  ev.preventDefault();
  const iss=state.issues.find(x=>x.id===id), me=getEmp(state.actingUserId);
  if(!iss||iss.resolved||!isIssueCreator(iss,me)) return;
  const title=document.getElementById('ei-title').value.trim(), category=document.getElementById('ei-cat').value, urgent=document.getElementById('ei-urg').value==='true';
  if(!title) return;
  iss.title=title; iss.category=category; iss.urgent=urgent;
  closeModal(); saveLocal(); render();
  if(db&&isUuid(id)){ const r=await db.from('issues').update({title,category,urgent}).eq('id',id); if(r.error) setSyncWarn(r.error.message); else await syncCloud(); }
}
function openIssueResolveModal(id){ const iss=state.issues.find(x=>x.id===id); if(!iss) return; showModal('Resolve Issue',`<form onsubmit="confirmResolveIssue(event,'${iss.id}')"><div class="card" style="margin-bottom:10px;padding:10px 12px"><b>${esc(iss.title)}</b></div><textarea id="iss-res-inp" class="inp" rows="3" placeholder="Optional fix note..."></textarea><button type="submit" class="btn btn-teal" style="width:100%;padding:11px;margin-bottom:8px">✓ Save & Resolve</button><button type="button" class="btn btn-gray" style="width:100%;padding:10px" onclick="confirmResolveIssue(null,'${iss.id}',true)">Quick Resolve</button></form>`); }
async function confirmResolveIssue(ev,id,skip){ if(ev) ev.preventDefault(); const iss=state.issues.find(x=>x.id===id), me=getEmp(state.actingUserId); if(!iss) return; const note=skip?'':(document.getElementById('iss-res-inp')?.value.trim()||''), tm=nowT(); iss.resolved=true; iss.resolved_at='Today at '+tm; iss.resolved_by=me.name; if(note) iss.resolution=note; closeModal(); saveLocal(); render(); if(db&&isUuid(id)){ const patch={resolved:true,resolved_at:iss.resolved_at,resolved_by:me.name}; if(note) patch.resolution=note; await db.from('issues').update(patch).eq('id',id); syncCloud(); } }
async function toggleIssue(id,cur){ const iss=state.issues.find(x=>x.id===id); if(!iss) return; iss.resolved=!cur; iss.resolved_at=iss.resolved?'Today at '+nowT():null; saveLocal(); render(); if(db&&isUuid(id)){ await db.from('issues').update({resolved:iss.resolved,resolved_at:iss.resolved_at}).eq('id',id); syncCloud(); } }
async function deleteIssue(id){ const iss=state.issues.find(x=>x.id===id), me=getEmp(state.actingUserId); if(!iss) return; if(!isIssueCreator(iss,me)){ alert('Only the person who reported this issue can delete it.'); return; } if(!confirm('Delete this issue?')) return; state.issues=state.issues.filter(x=>x.id!==id); saveLocal(); render(); if(db&&isUuid(id)){ const r=await db.from('issues').delete().eq('id',id); if(r.error) setSyncWarn(r.error.message); else await syncCloud(); } }
function openIssueFixNoteModal(id){ const iss=state.issues.find(x=>x.id===id); if(!iss) return; showModal('Fix Note',`<form onsubmit="saveIssueFixNote(event,'${iss.id}')"><textarea id="iss-fn-inp" class="inp" rows="3" required>${esc(iss.resolution||'')}</textarea><button class="btn btn-teal" style="width:100%;padding:11px">Save</button></form>`); }
async function saveIssueFixNote(ev,id){ ev.preventDefault(); const iss=state.issues.find(x=>x.id===id); if(!iss) return; const txt=document.getElementById('iss-fn-inp').value.trim(); iss.resolution=txt; closeModal(); saveLocal(); render(); if(db&&isUuid(id)){ await db.from('issues').update({resolution:txt}).eq('id',id); syncCloud(); } }
function openIssueQAModal(id){ const iss=state.issues.find(x=>x.id===id); if(!iss) return; const list=parseList(iss.comments); const thread=list.length?`<div class="iss-qa-thread" style="margin-bottom:10px"><div class="iss-qa-title">Q&A (${list.length})</div>${list.map(c=>`<div class="iss-qa-msg"><div class="iss-qa-meta"><b>${esc(c.sender)}</b> · ${esc(c.time)}</div><div class="iss-qa-text">${esc(c.text)}</div></div>`).join('')}</div>`:''; showModal('❓ Issue Question',`<div class="card" style="margin-bottom:10px;padding:10px 12px"><b>${esc(iss.title)}</b></div>${thread}<form onsubmit="sendIssueQuestion(event,'${iss.id}')"><textarea id="iss-qa-inp" class="inp" rows="3" required placeholder="Your question..."></textarea><button type="submit" class="btn btn-teal" style="width:100%;padding:11px">💬 Post Question</button></form>`); }
async function sendIssueQuestion(ev,id){ ev.preventDefault(); const iss=state.issues.find(x=>x.id===id), me=getEmp(state.actingUserId); if(!iss) return; const txt=document.getElementById('iss-qa-inp').value.trim(); if(!txt) return; const list=parseList(iss.comments); list.push({id:'iq-'+Date.now(),sender:me.name,role:me.role,time:nowT(),text:txt,created_at:new Date().toISOString()}); iss.comments=list; closeModal(); saveLocal(); render(); if(db&&isUuid(id)){ await db.from('issues').update({comments:list}).eq('id',id); syncCloud(); } }

/* Specials */
function openSpecialModal(id){ const sp=id?state.specials.find(x=>String(x.id)===String(id)):null; showModal(sp?'Edit Special':'Add Special',`<form onsubmit="saveSpecial(event,${sp?"'"+sp.id+"'":'null'})"><label class="flbl">Dish Name *</label><input id="sp-name" class="inp" required value="${esc(sp?sp.dish_name:'')}"><label class="flbl">Price</label><input id="sp-price" class="inp" value="${esc(sp?(sp.price||''):'')}"><label class="flbl">Note</label><textarea id="sp-note" class="inp" rows="3">${esc(sp?(sp.note||''):'')}</textarea><button class="btn btn-teal" style="width:100%;padding:12px">Save</button></form>`); }
async function saveSpecial(ev,id){ ev.preventDefault(); const me=getEmp(state.actingUserId), dish=document.getElementById('sp-name').value.trim(), price=document.getElementById('sp-price').value.trim(), note=document.getElementById('sp-note').value.trim(); closeModal(); if(db){ if(id) await db.from('specials').update({dish_name:dish,price,note}).eq('id',id); else await db.from('specials').insert({dish_name:dish,price,note,active:true,created_by:me.name}); syncCloud(); } }
async function markSpecialSoldOut(id){ if(db&&isUuid(id)){ await db.from('specials').update({active:false}).eq('id',id); syncCloud(); } }
async function deleteSpecial(id){ if(db&&isUuid(id)){ await db.from('specials').delete().eq('id',id); syncCloud(); } }
async function clearTodaySpecials(){ for(const sp of activeSpecials()) if(db&&isUuid(sp.id)) await db.from('specials').update({active:false}).eq('id',sp.id); syncCloud(); }
function shareOneSpecialWA(id){ const sp=state.specials.find(x=>String(x.id)===String(id)); if(!sp) return; const txt=`✨ *Daily Special — ${state.teamName}*\n*${sp.dish_name}*${sp.price?' — '+sp.price:''}${sp.note?'\n'+sp.note:''}`; window.open('https://wa.me/?text='+encodeURIComponent(txt),'_blank'); }
function shareSpecialsWA(){ const list=activeSpecials(); if(!list.length) return; const txt=`✨ *Today's Specials — ${state.teamName}*\n\n`+list.map(s=>`• *${s.dish_name}*${s.price?' — '+s.price:''}${s.note?'\n  '+s.note:''}`).join('\n'); window.open('https://wa.me/?text='+encodeURIComponent(txt),'_blank'); }

/* Checklists */
function toggleCheck(clId,itemId){ const me=getEmp(state.actingUserId), cl=state.checklists.find(c=>c.id===clId); if(!cl) return; const it=(cl.items||[]).find(i=>i.id===itemId); if(!it) return; it.done=!it.done; it.doneBy=it.done?me.name:null; it.doneAt=it.done?nowT():null; if((cl.items||[]).length&&cl.items.every(i=>i.done)){ cl.lastCompletedAt=new Date().toISOString(); cl.lastCompletedBy=me.name; } saveLocal(); render(); syncSettingsToCloud(); }
function addCheckItem(ev,clId){ ev.preventDefault(); const inp=document.getElementById('chk-inp-'+clId), txt=inp?.value.trim(); if(!txt) return; const cl=state.checklists.find(c=>c.id===clId); if(!cl) return; cl.items=cl.items||[]; cl.items.push({id:'c-'+Date.now(),text:txt,done:false,doneBy:null,doneAt:null}); saveLocal(); syncSettingsToCloud(); render(); }
function resetChecklistNow(clId){ const cl=state.checklists.find(c=>c.id===clId), me=getEmp(state.actingUserId); if(!cl) return; (cl.items||[]).forEach(it=>{it.done=false;it.doneBy=null;it.doneAt=null;}); cl.lastResetAt=new Date().toISOString(); cl.lastResetReason='Manual reset by '+me.name; cl.lastCompletedAt=null; cl.lastCompletedBy=null; saveLocal(); render(); syncSettingsToCloud(); }
function openNewChecklist(){ editingCL={id:'cl-'+Date.now(),title:'',time:'',frequency:'manual',weeklyDay:1,lastResetAt:null,lastResetReason:null,items:[{id:'c-'+Date.now(),text:'',done:false,doneBy:null,doneAt:null}],isNew:true}; renderEditChecklistModal(); }
function openEditChecklist(id){ const cl=state.checklists.find(c=>c.id===id); if(!cl) return; editingCL=JSON.parse(JSON.stringify(cl)); editingCL.frequency=cl.frequency||'manual'; editingCL.weeklyDay=typeof cl.weeklyDay==='number'?cl.weeklyDay:1; editingCL.isNew=false; renderEditChecklistModal(); }
function renderEditChecklistModal(){
  const cl=editingCL, freq=cl.frequency||'manual', wd=typeof cl.weeklyDay==='number'?cl.weeklyDay:1;
  let body=`<div><label class="flbl">Checklist Name</label><input id="ec-title" class="inp" value="${esc(cl.title)}" oninput="editingCL.title=this.value"><label class="flbl">Shift / Label Time (optional, display only)</label><input id="ec-time" class="inp" placeholder="e.g., 9:00 AM or leave blank" value="${esc(cl.time)}" oninput="editingCL.time=this.value"><label class="flbl">Auto-Reset Checkmarks</label><select id="ec-freq" class="inp" onchange="editingCL.frequency=this.value;document.getElementById('ec-wday-wrap').style.display=(this.value==='weekly'?'block':'none')"><option value="manual"${freq==='manual'?' selected':''}>No auto-reset (Manual)</option><option value="daily"${freq==='daily'?' selected':''}>Daily at 4:00 AM</option><option value="weekly"${freq==='weekly'?' selected':''}>Weekly at 4:00 AM</option></select><div id="ec-wday-wrap" style="${freq==='weekly'?'':'display:none'}"><label class="flbl">Day</label><select id="ec-wday" class="inp" onchange="editingCL.weeklyDay=parseInt(this.value,10)">${DAY_FULL.map((d,i)=>`<option value="${i}"${i===wd?' selected':''}>${d}</option>`).join('')}</select></div><label class="flbl">Items</label>`;
  (cl.items||[]).forEach((it,idx)=>{ body+=`<div class="edit-row"><button type="button" class="chk${it.done?' done':''}" onclick="editingCL.items[${idx}].done=!editingCL.items[${idx}].done;renderEditChecklistModal()">${it.done?'✓':''}</button><input type="text" value="${esc(it.text)}" oninput="editingCL.items[${idx}].text=this.value"><button type="button" class="small-del" onclick="editingCL.items.splice(${idx},1);renderEditChecklistModal()">✕</button></div>`; });
  body+=`<button type="button" class="btn btn-light" style="width:100%;margin:8px 0 12px" onclick="editingCL.items.push({id:'c-'+Date.now(),text:'',done:false});renderEditChecklistModal()">+ Add Item</button><button type="button" class="btn btn-teal" style="width:100%;padding:12px;margin-bottom:8px" onclick="saveEditChecklist()">Save Checklist</button>${!cl.isNew?`<button type="button" class="btn btn-red" style="width:100%;padding:10px" onclick="deleteChecklist('${cl.id}')">Delete Checklist</button>`:''}</div>`;
  showModal(cl.isNew?'New Checklist':'Edit Checklist', body);
}
function saveEditChecklist(){ if(!editingCL) return; const title=document.getElementById('ec-title').value.trim(), time=document.getElementById('ec-time').value.trim(), freq=document.getElementById('ec-freq').value||'manual', wdayRaw=parseInt(document.getElementById('ec-wday')?.value??'1',10), wday=isNaN(wdayRaw)?1:wdayRaw; if(!title) return; editingCL.title=title; editingCL.time=time; editingCL.frequency=freq; editingCL.weeklyDay=wday; editingCL.items=(editingCL.items||[]).filter(it=>it.text?.trim()).map(it=>({...it,text:it.text.trim()})); if(editingCL.isNew){ delete editingCL.isNew; state.checklists.push(editingCL); } else { const idx=state.checklists.findIndex(c=>c.id===editingCL.id); if(idx>=0) state.checklists[idx]=editingCL; } editingCL=null; saveLocal(); closeModal(); render(); syncSettingsToCloud(); }
function deleteChecklist(id){ state.checklists=state.checklists.filter(c=>c.id!==id); editingCL=null; saveLocal(); closeModal(); render(); syncSettingsToCloud(); }

/* Events */
function expandEv(id){ state.expandedEv=state.expandedEv===id?null:id; state.activeTab='events'; render(); }
function openNewEvent(){ editingEv={id:'ev-'+Date.now(),title:'',date:'',guests:20,checklist:[{id:'evi-'+Date.now(),text:'',done:false}],isNew:true}; renderEditEventModal(); }
function openEditEvent(id){ const ev=state.events.find(e=>e.id===id); if(!ev) return; editingEv=JSON.parse(JSON.stringify(ev)); editingEv.isNew=false; renderEditEventModal(); }
function renderEditEventModal(){
  const ev=editingEv;
  let body=`<div><label class="flbl">Event Name *</label><input id="eev-title" class="inp" value="${esc(ev.title)}" oninput="editingEv.title=this.value"><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label class="flbl">Date / Time</label><input id="eev-date" class="inp" value="${esc(ev.date||'')}" oninput="editingEv.date=this.value"></div><div><label class="flbl">Guests</label><input id="eev-guests" class="inp" type="number" value="${ev.guests||0}" oninput="editingEv.guests=parseInt(this.value,10)||0"></div></div><label class="flbl">Prep Checklist</label>`;
  (ev.checklist||[]).forEach((it,idx)=>{ body+=`<div class="edit-row"><button type="button" class="chk${it.done?' done':''}" onclick="editingEv.checklist[${idx}].done=!editingEv.checklist[${idx}].done;renderEditEventModal()">${it.done?'✓':''}</button><input type="text" value="${esc(it.text)}" oninput="editingEv.checklist[${idx}].text=this.value"><button type="button" class="small-del" onclick="editingEv.checklist.splice(${idx},1);renderEditEventModal()">✕</button></div>`; });
  body+=`<button type="button" class="btn btn-light" style="width:100%;margin:8px 0 12px" onclick="editingEv.checklist.push({id:'evi-'+Date.now(),text:'',done:false});renderEditEventModal()">+ Add Prep Item</button><button type="button" class="btn btn-teal" style="width:100%;padding:12px;margin-bottom:8px" onclick="saveEditEvent()">Save Event</button>${!ev.isNew?`<button type="button" class="btn btn-red" style="width:100%;padding:10px" onclick="deleteEvent('${ev.id}')">Delete</button>`:''}</div>`;
  showModal(ev.isNew?'Create Event':'Edit Event', body);
}
async function saveEditEvent(){ if(!editingEv) return; const title=document.getElementById('eev-title').value.trim(); if(!title) return; editingEv.title=title; editingEv.date=document.getElementById('eev-date').value.trim(); editingEv.guests=parseInt(document.getElementById('eev-guests').value,10)||0; editingEv.checklist=(editingEv.checklist||[]).filter(it=>it.text?.trim()).map(it=>({...it,text:it.text.trim()})); const payload={...editingEv}; const isNew=!!editingEv.isNew; delete payload.isNew; if(isNew){ editingEv=null; closeModal(); if(db){ await db.from('events').insert(payload); syncCloud(); } } else { editingEv=null; closeModal(); if(db){ await db.from('events').update({title:payload.title,date:payload.date,guests:payload.guests,checklist:payload.checklist}).eq('id',payload.id); syncCloud(); } } }
async function deleteEvent(id){ if(!db||!confirm('Delete event?')) return; await db.from('events').delete().eq('id',id); syncCloud(); }
async function toggleEvItem(evId,itemId){ const ev=state.events.find(e=>e.id===evId); if(!ev) return; const it=(ev.checklist||[]).find(i=>i.id===itemId); if(!it) return; it.done=!it.done; saveLocal(); render(); if(db) db.from('events').update({checklist:ev.checklist}).eq('id',evId); }
async function addEvItem(ev,evId){ ev.preventDefault(); const e=state.events.find(x=>x.id===evId), txt=document.getElementById('ev-inp-'+evId)?.value.trim(); if(!e||!txt) return; e.checklist=e.checklist||[]; e.checklist.push({id:'evi-'+Date.now(),text:txt,done:false}); saveLocal(); render(); if(db) db.from('events').update({checklist:e.checklist}).eq('id',evId); }

/* Team & Rota */
function openEmpModal(id){ const emp=getEmp(id); showModal('Edit Team Member',`<form onsubmit="saveEmp(event,'${emp.id}')"><label class="flbl">Name</label><input id="ee-name" class="inp" required value="${esc(emp.name)}"><label class="flbl">Role</label><input id="ee-role" class="inp" required value="${esc(emp.role)}"><label class="flbl">Station</label><select id="ee-st" class="inp">${['All','Kitchen','FOH','Bar','Events','Maintenance'].map(s=>`<option${emp.station===s?' selected':''}>${s}</option>`).join('')}</select><button class="btn btn-teal" style="width:100%;padding:12px">Save</button></form>`); }
async function saveEmp(ev,id){ ev.preventDefault(); const emp=state.employees.find(x=>x.id===id); if(!emp) return; const oldN=emp.name; emp.name=document.getElementById('ee-name').value.trim(); emp.role=document.getElementById('ee-role').value.trim(); emp.station=document.getElementById('ee-st').value; emp.initials=initials(emp.name); saveLocal(); closeModal(); render(); if(db) await db.from('employees').update({name:emp.name,role:emp.role,station:emp.station,initials:emp.initials}).eq('id',id); }
function openAddEmp(){ showModal('Add Team Member',`<form onsubmit="saveNewEmp(event)"><label class="flbl">Name *</label><input id="ae-name" class="inp" required><label class="flbl">Role *</label><input id="ae-role" class="inp" required><label class="flbl">Station</label><select id="ae-st" class="inp">${['Kitchen','FOH','Bar','Events','Maintenance','All'].map(s=>`<option>${s}</option>`).join('')}</select><button class="btn btn-teal" style="width:100%;padding:12px">Add</button></form>`); }
async function saveNewEmp(ev){ ev.preventDefault(); const name=document.getElementById('ae-name').value.trim(); if(!name) return; const ne={id:'emp-'+Date.now(),name,role:document.getElementById('ae-role').value.trim()||'Staff',station:document.getElementById('ae-st').value,is_manager:false,color:avatarColors[state.employees.length%avatarColors.length],initials:initials(name)}; state.employees.push(ne); ensureLastRead(ne.id); saveLocal(); closeModal(); render(); if(db) await db.from('employees').insert(ne); }
function openTeamName(){ showModal('Edit Team Name',`<form onsubmit="saveTeamName(event)"><label class="flbl">Team Name</label><input id="tn-name" class="inp" required value="${esc(state.teamName)}"><label class="flbl">Subtitle</label><input id="tn-sub" class="inp" value="${esc(state.teamSubtitle)}"><button class="btn btn-teal" style="width:100%;padding:12px">Save</button></form>`); }
function saveTeamName(ev){ ev.preventDefault(); state.teamName=document.getElementById('tn-name').value.trim(); state.teamSubtitle=document.getElementById('tn-sub').value.trim(); saveLocal(); closeModal(); render(); syncSettingsToCloud(); }

function openRotaModal(offset){
  if(typeof offset==='number') state.rotaWeekOffset=offset;
  const off=state.rotaWeekOffset||0, days=getWeekDays(off);
  let h=`<div><div class="row" style="margin-bottom:10px"><button class="btn btn-gray" onclick="openRotaModal(${off-1})">‹ Prev</button><b>${days[0].toLocaleDateString([],{month:'short',day:'numeric'})} – ${days[6].toLocaleDateString([],{month:'short',day:'numeric'})}</b><button class="btn btn-gray" onclick="openRotaModal(${off+1})">Next ›</button></div><div style="display:flex;gap:6px;margin-bottom:10px"><button class="btn btn-light" style="flex:1" onclick="shareRotaWA(${off})">📲 Share Week</button></div><div class="rota-grid-row" style="font-weight:700;font-size:10px;color:#6b7280"><div class="rota-emp-col">Staff</div><div class="rota-cells">${days.map(d=>`<div style="text-align:center">${DAY_SHORT[d.getDay()].slice(0,2)}<br>${d.getDate()}</div>`).join('')}</div></div>`;
  state.employees.forEach(emp=>{ h+=`<div class="rota-grid-row"><div class="rota-emp-col"><div style="font-size:11px;font-weight:700">${esc(emp.name.split(' ')[0])}</div></div><div class="rota-cells">${days.map(d=>{ const ds=ymd(d), row=getShiftRow(emp.id,ds), tp=row?row.shift_type:''; return `<div class="rota-cell ${shiftClass(tp)}" onclick="openShiftPicker('${emp.id}','${ds}')">${shiftCellHtml(row)}</div>`; }).join('')}</div></div>`; });
  h+='</div>'; showModal('Weekly Rota', h);
}
function openShiftPicker(empId,ds){
  if(!isMgr()){ alert('Only Manager can edit rota.'); return; }
  const row=getShiftRow(empId,ds), cur=row?row.shift_type:'', emp=getEmp(empId);
  const st=(row&&row.start_time)||'15:00', en=(row&&row.end_time)||'23:00';
  let h=`<div><div class="muted" style="margin-bottom:10px"><b>${esc(emp.name)}</b> · ${ds}${row?' · Current: <b>'+esc(shiftDisplay(row))+'</b>':''}</div>`;
  h+=`<form class="card" style="padding:12px;margin-bottom:10px;background:#f9fdfd;border-color:#c5e0e0" onsubmit="saveCustomShift(event,'${empId}','${ds}')">`
    +`<div style="font-size:11px;font-weight:800;text-transform:uppercase;color:#0d6868;margin-bottom:8px">⏰ Exact Shift Hours</div>`
    +`<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">`
      +`<div><label class="flbl">From</label><input id="sh-start" type="time" class="inp" style="margin-bottom:8px" required value="${esc(st)}"></div>`
      +`<div><label class="flbl">To</label><input id="sh-end" type="time" class="inp" style="margin-bottom:8px" required value="${esc(en)}"></div>`
    +`</div>`
    +`<button type="submit" class="btn btn-teal" style="width:100%;padding:10px">✓ Save Hours</button>`
    +`</form>`;
  h+=`<div class="flbl" style="margin-bottom:6px">Quick Presets</div>`;
  [
    ['lunch','11:00','16:00','🍽️ Lunch · 11am–4pm','11am–4pm'],
    ['custom','12:00','20:00','☀️ Mid · 12pm–8pm','12pm–8pm'],
    ['dinner','15:00','23:00','🌙 Dinner · 3pm–11pm','3pm–11pm'],
    ['both','11:00','23:00','🔥 Double · 11am–11pm','11am–11pm'],
    ['off','','','💤 Off','Off'],
    ['holiday','','','🏖️ Holiday','Holiday']
  ].forEach(o=>{
    const active = cur===o[0] && (!o[1] || (row&&row.start_time===o[1]&&row.end_time===o[2]));
    h+=`<button class="ritem" style="width:100%;cursor:pointer" onclick="saveShiftPick('${empId}','${ds}','${o[0]}','${o[1]}','${o[2]}')"><span class="rota-pill ${shiftClass(o[0])}">${o[4]}</span><b>${o[3]}${active?' ✓':''}</b></button>`;
  });
  h+=`<button class="btn btn-gray" style="width:100%;margin-top:6px" onclick="saveShiftPick('${empId}','${ds}','clear')">Clear / Not set</button></div>`;
  showModal('Set Shift', h);
}
function saveCustomShift(ev,empId,ds){
  ev.preventDefault();
  const st=document.getElementById('sh-start')?.value||'', en=document.getElementById('sh-end')?.value||'';
  if(!st||!en) return;
  saveShiftPick(empId,ds,'custom',st,en);
}
async function saveShiftPick(empId,ds,type,startTime,endTime){
  const by=getEmp(state.actingUserId).name;
  const st=(type==='off'||type==='holiday'||type==='clear')?null:(startTime||null);
  const en=(type==='off'||type==='holiday'||type==='clear')?null:(endTime||null);
  state.shifts=(state.shifts||[]).filter(x=>!(String(x.emp_id)===String(empId)&&x.work_date===ds));
  if(type!=='clear') state.shifts.push({emp_id:empId,work_date:ds,shift_type:type,start_time:st,end_time:en,updated_by:by});
  saveLocal(); render(); openRotaModal();
  if(db){
    const r = (type==='clear')
      ? await db.from('shifts').delete().eq('emp_id',empId).eq('work_date',ds)
      : await db.from('shifts').upsert({emp_id:empId,work_date:ds,shift_type:type,start_time:st,end_time:en,updated_by:by,updated_at:new Date().toISOString()},{onConflict:'emp_id,work_date'});
    if(r.error){ setSyncWarn('Rota save error: '+r.error.message); }
    else { await syncCloud(); if(document.getElementById('modal-ov').classList.contains('show') && document.getElementById('modal-title')?.textContent==='Weekly Rota') openRotaModal(); }
  }
}
function shareRotaWA(off=0){
  const days=getWeekDays(off);
  const lines=[`🗓️ *${state.teamName} — Weekly Rota*`, `${days[0].toLocaleDateString([],{month:'short',day:'numeric'})} – ${days[6].toLocaleDateString([],{month:'short',day:'numeric'})}`,''];
  days.forEach(d=>{
    const ds=ymd(d), working=[], offList=[], holList=[];
    state.employees.forEach(e=>{
      const row=getShiftRow(e.id,ds), f=e.name.split(' ')[0];
      if(!row||!row.shift_type) return;
      if(row.shift_type==='off') offList.push(f);
      else if(row.shift_type==='holiday') holList.push(f);
      else working.push(`${f}: ${shiftDisplay(row)}`);
    });
    lines.push(`*${DAY_FULL[d.getDay()]} ${d.getDate()}*`);
    if(working.length) working.forEach(w=>lines.push('  • '+w));
    if(offList.length) lines.push('  • Off: '+offList.join(', '));
    if(holList.length) lines.push('  • Holiday: '+holList.join(', '));
    if(!working.length&&!offList.length&&!holList.length) lines.push('  • Not set');
  });
  window.open('https://wa.me/?text='+encodeURIComponent(lines.join('\n')),'_blank');
}

/* Announcements */
function openNewAnnouncementModal(id){ const ann=id?state.announcements.find(x=>String(x.id)===String(id)):null; const cats=['New Menu / Pricing','Procedure','Special Event','Service Standard','General Update']; showModal(ann?'Edit Announcement':'New Announcement',`<form onsubmit="saveAnnouncement(event,${ann?"'"+ann.id+"'":'null'})"><label class="flbl">Category</label><select id="ann-cat-inp" class="inp">${cats.map(c=>`<option${ann&&ann.category===c?' selected':''}>${c}</option>`).join('')}</select><label class="flbl">Title *</label><input id="ann-title-inp" class="inp" required value="${esc(ann?ann.title:'')}"><label class="flbl">Message *</label><textarea id="ann-body-inp" class="inp" rows="5" required>${esc(ann?ann.body:'')}</textarea><button class="btn btn-teal" style="width:100%;padding:12px">${ann?'Save':'Post'}</button></form>`); }
async function saveAnnouncement(ev,id){ ev.preventDefault(); const me=getEmp(state.actingUserId), category=document.getElementById('ann-cat-inp').value, title=document.getElementById('ann-title-inp').value.trim(), body=document.getElementById('ann-body-inp').value.trim(); closeModal(); if(db){ if(id) await db.from('announcements').update({category,title,body}).eq('id',id); else await db.from('announcements').insert({category,title,body,created_by:me.name,acknowledged_by:[]}); syncCloud(); } openAnnouncementsModal(); }
async function acknowledgeAnnouncement(id){ const ann=state.announcements.find(x=>String(x.id)===String(id)), me=getEmp(state.actingUserId); if(!ann) return; const acks=parseList(ann.acknowledged_by); if(!acks.some(x=>x.emp_id===me.id)) acks.push({emp_id:me.id,name:me.name,at:new Date().toISOString()}); ann.acknowledged_by=acks; saveLocal(); render(); updateBadges(); openAnnouncementsModal(); if(db&&isUuid(id)) await db.from('announcements').update({acknowledged_by:acks}).eq('id',id); }
async function deleteAnnouncement(id){ if(!db||!confirm('Delete?')) return; await db.from('announcements').delete().eq('id',id); syncCloud(); openAnnouncementsModal(); }
function shareAnnouncementWA(id){ const a=state.announcements.find(x=>String(x.id)===String(id)); if(!a) return; window.open('https://wa.me/?text='+encodeURIComponent(`📢 *${state.teamName} — ${a.category}*\n*${a.title}*\n\n${a.body}`),'_blank'); }

/* Share Tasks & Issues */
function shareTask(id){ const t=state.tasks.find(x=>String(x.id)===String(id)); if(!t) return; const asg=t.assignee_id?getEmp(t.assignee_id):null, qas=parseList(t.comments); const lines=['📋 *Kestia Team — Task*','*'+t.title+'*','Station: '+(t.station||'-'),asg?'Assigned to: '+asg.name:'Unassigned',t.due_label?'Due: '+t.due_label:'',t.resolution?'\n📝 Resolution: '+t.resolution:'',qas.length?'\n💬 Q&A:\n'+qas.map(c=>'• '+c.sender+': '+c.text).join('\n'):'','','Open in app:',location.origin+location.pathname+'?task='+encodeURIComponent(t.id),'','Passcode: '+APP_PASSCODE].filter(Boolean); window.open('https://wa.me/?text='+encodeURIComponent(lines.join('\n')),'_blank'); }
function shareIssue(id){ const iss=state.issues.find(x=>String(x.id)===String(id)); if(!iss) return; const qas=parseList(iss.comments); const lines=['⚠️ *Kestia Team — Issue*','*'+iss.title+'*','Category: '+(iss.category||'-'),'Reported by: '+(iss.reporter||'-'),iss.resolved?'Status: Resolved':'Status: Open',iss.resolution?'\n📝 Fix Note: '+iss.resolution:'',qas.length?'\n💬 Q&A:\n'+qas.map(c=>'• '+c.sender+': '+c.text).join('\n'):'','','Open in app:',location.origin+location.pathname+'?issue='+encodeURIComponent(iss.id),'','Passcode: '+APP_PASSCODE].filter(Boolean); window.open('https://wa.me/?text='+encodeURIComponent(lines.join('\n')),'_blank'); }

/* Chat & Presets */
let lastChatRenderKey='';
function bindChatPhotoClicks(){
  const box=document.getElementById('chat-msgs');
  if(!box || box.dataset.imgClickBound) return;
  box.dataset.imgClickBound='1';
  box.addEventListener('click', (e)=>{
    const trigger=e.target && e.target.closest ? e.target.closest('.chat-img-btn, img[data-url]') : null;
    if(!trigger || !box.contains(trigger)) return;
    const url=trigger.dataset.url || (trigger.tagName==='IMG' ? trigger.getAttribute('src') : '');
    if(!url) return;
    e.preventDefault();
    e.stopPropagation();
    openImgViewer(url, trigger.dataset.cap || '');
  });
}
function openChat(){ document.getElementById('chat-ov').classList.add('show'); lastChatRenderKey=''; renderChat(true); }
function closeChat(){ if(document.getElementById('img-ov')?.classList.contains('show')) closeImgViewer(); document.getElementById('chat-ov').classList.remove('show'); updateBadges(); }
function loadPresets(){ try{ const r=localStorage.getItem('kestia_quick_presets'); if(r){ const a=JSON.parse(r); if(Array.isArray(a)&&a.length) return a; } }catch(e){} return DEFAULT_PRESETS.slice(); }
function renderPresets(){
  const bar=document.getElementById('preset-bar'); if(!bar) return;
  const arr=loadPresets();
  bar.innerHTML=arr.map((t,i)=>`<button type="button" class="pill" onclick="quickMsg(loadPresets()[${i}])">${esc(t)}</button>`).join('')+`<button type="button" class="pill" style="color:#0d6868;border-color:#0d6868" onclick="editPresets()">✎ Edit</button>`;
}
function editPresets(){ const arr=loadPresets(); showModal('Edit Quick Presets',`<textarea id="qp-txt" class="inp" rows="8">${esc(arr.join('\n'))}</textarea><button class="btn btn-teal" style="width:100%;padding:12px" onclick="const l=document.getElementById('qp-txt').value.split('\n').map(x=>x.trim()).filter(Boolean);localStorage.setItem('kestia_quick_presets',JSON.stringify(l.length?l:DEFAULT_PRESETS));closeModal();renderPresets();">Save Presets</button>`); }
function renderChat(forceScroll){
  const me=getEmp(state.actingUserId); markChannelRead(me.id,state.activeChat);
  document.getElementById('chat-tabs').innerHTML=state.channels.map(c=>{ const uc=unreadCount(me.id,c.id); return `<button class="pill${state.activeChat===c.id?' active':''}" onclick="state.activeChat='${c.id}';lastChatRenderKey='';renderChat(true)">${c.name}${uc>0&&state.activeChat!==c.id?' ('+uc+')':''}</button>`; }).join('');
  const msgs=state.messages[state.activeChat]||[], box=document.getElementById('chat-msgs'), cutoff=Date.now()-48*3600*1000;
  bindChatPhotoClicks();
  const viewerOpen=!!document.getElementById('img-ov')?.classList.contains('show');
  const renderKey=state.activeChat+'|'+me.name+'|'+msgs.length+'|'+(msgs.length?(msgs[msgs.length-1].id||msgs[msgs.length-1].created_at||msgs[msgs.length-1].time)+'|'+(msgs[msgs.length-1].photo_url||''):'');
  if(renderKey!==lastChatRenderKey || forceScroll){
    const prevScroll=box.scrollTop;
    const nearBottom=(box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
    box.innerHTML=msgs.map(m=>{ const mine=m.sender===me.name; let ph=''; if(m.photo_url){ const ts=Date.parse(m.created_at||0)||0; const cap=(m.sender?m.sender+' · ':'')+(m.text&&m.text!=='📷 Photo'?m.text:(m.time||'Photo')); ph=(ts&&ts<cutoff)?'<div style="font-size:11px;opacity:.75;margin-top:4px">📷 Expired (48h)</div>':`<button type="button" class="chat-img-btn" data-url="${esc(m.photo_url)}" data-cap="${esc(cap)}" aria-label="View photo full screen"><img src="${esc(m.photo_url)}" alt="Chat photo" loading="lazy"></button>`; } return `<div style="display:flex;flex-direction:column;${mine?'align-items:flex-end':'align-items:flex-start'}"><div class="mmeta">${esc(m.sender)} (${esc(m.role)}) · ${esc(m.time)}</div><div class="msg${mine?' me':''}">${esc(m.text)}${ph}</div></div>`; }).join('');
    box.scrollTop = (!viewerOpen && (forceScroll || nearBottom)) ? box.scrollHeight : prevScroll;
    lastChatRenderKey=renderKey;
  }
  renderPresets(); updateSoundBtn(); updateBadges();
}
async function sendMsg(ev){ ev.preventDefault(); const inp=document.getElementById('chat-inp'), txt=inp.value.trim(); if(!txt) return; const me=getEmp(state.actingUserId), msg={channel:state.activeChat,sender:me.name,role:me.role,time:nowT(),text:txt}; inp.value=''; if(db){ await db.from('messages').insert(msg); syncCloud(); } else { state.messages[state.activeChat].push({...msg,created_at:new Date().toISOString()}); saveLocal(); renderChat(true); } }
async function quickMsg(txt){ const me=getEmp(state.actingUserId), msg={channel:state.activeChat,sender:me.name,role:me.role,time:nowT(),text:txt}; if(db){ await db.from('messages').insert(msg); syncCloud(); } }

/* ===== FULL-SCREEN CHAT IMAGE VIEWER (Pinch-to-Zoom, Pan, Double-Tap, Swipe-to-Close) ===== */
const imgV = {
  scale: 1, x: 0, y: 0,
  minScale: 1, maxScale: 4.5,
  pinching: false, dragging: false, swipingClose: false,
  startDist: 0, startScale: 1, startMidX: 0, startMidY: 0,
  startX: 0, startY: 0, originX: 0, originY: 0,
  lastTap: 0, lastTapX: 0, lastTapY: 0, lastTouchTime: 0,
  moved: false, savedChatScroll: null, hintTimer: null, bound: false, pushedHistory: false
};

function ensureImgViewerDOM(){
  let ov=document.getElementById('img-ov');
  if(!ov){
    ov=document.createElement('div');
    ov.id='img-ov';
    ov.className='img-ov';
    ov.setAttribute('role','dialog');
    ov.setAttribute('aria-modal','true');
    ov.setAttribute('aria-label','Full screen image viewer');
    ov.innerHTML='<div class="img-bar"><div id="img-caption" class="img-caption"></div><div class="img-bar-acts"><button type="button" class="img-ctrl-btn" id="img-reset-btn" onclick="resetImgZoom()" style="display:none">100%</button><button type="button" class="img-close-btn" id="img-close-btn" onclick="closeImgViewer()" aria-label="Close image">✕</button></div></div><div id="img-stage" class="img-stage"><img id="img-view" class="img-view" alt="Chat photo" draggable="false"></div><div class="img-hint" id="img-hint">Pinch or double-tap to zoom · Swipe down to close</div>';
    document.body.appendChild(ov);
  } else if(ov.parentElement !== document.body){
    // Always keep viewer at document.body root so .app or .csheet never clips or hides it in PWA mode
    document.body.appendChild(ov);
  }
  return ov;
}

function imgClamp(x, y, sc){
  const img=document.getElementById('img-view'), stage=document.getElementById('img-stage');
  if(!img||!stage||sc<=1) return { x: 0, y: 0 };
  const sw=stage.clientWidth||window.innerWidth, sh=stage.clientHeight||window.innerHeight;
  const nw=img.naturalWidth||sw, nh=img.naturalHeight||sh;
  const fit=Math.min(sw/nw, sh/nh);
  const bw=nw*fit, bh=nh*fit;
  const maxX=Math.max(0, (bw*sc - sw)/2);
  const maxY=Math.max(0, (bh*sc - sh)/2);
  return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
}

function imgApplyTransform(smooth){
  const img=document.getElementById('img-view'), ov=document.getElementById('img-ov'), rb=document.getElementById('img-reset-btn');
  if(!img) return;
  img.classList.toggle('smooth', !!smooth);
  img.style.transform=`translate3d(${imgV.x}px, ${imgV.y}px, 0) scale(${imgV.scale})`;
  if(rb) rb.style.display=imgV.scale>1.05?'inline-block':'none';
  if(ov){
    if(imgV.swipingClose){
      const ratio=Math.max(0.25, 1 - Math.abs(imgV.y)/320);
      ov.style.background=`rgba(10,12,14,${(0.96*ratio).toFixed(3)})`;
    } else {
      ov.style.background='';
    }
  }
}

function resetImgZoom(){
  imgV.scale=1; imgV.x=0; imgV.y=0; imgV.swipingClose=false;
  imgApplyTransform(true);
}

function openImgViewer(url, caption){
  if(!url) return;
  const ov=ensureImgViewerDOM();
  const img=document.getElementById('img-view'), cap=document.getElementById('img-caption'), hint=document.getElementById('img-hint'), chatBox=document.getElementById('chat-msgs');
  if(!ov||!img) return;
  if(document.activeElement && typeof document.activeElement.blur==='function') document.activeElement.blur();
  bindImgViewerGestures();
  imgV.savedChatScroll = chatBox ? chatBox.scrollTop : null;
  imgV.scale=1; imgV.x=0; imgV.y=0; imgV.pinching=false; imgV.dragging=false; imgV.swipingClose=false;
  img.src=url;
  if(cap) cap.textContent=caption||'';
  imgApplyTransform(false);
  document.body.classList.add('img-open');
  ov.classList.add('show');
  if(!imgV.pushedHistory){
    try{ history.pushState({ kestiaImgViewer: true }, ''); imgV.pushedHistory=true; }catch(_){}
  }
  if(hint){
    hint.classList.remove('fade');
    clearTimeout(imgV.hintTimer);
    imgV.hintTimer=setTimeout(()=>hint.classList.add('fade'), 2600);
  }
}

function closeImgViewer(fromPopState){
  const ov=document.getElementById('img-ov'), img=document.getElementById('img-view'), chatBox=document.getElementById('chat-msgs');
  if(!ov || !ov.classList.contains('show')) return;
  clearTimeout(imgV.hintTimer);
  ov.classList.remove('show');
  ov.style.background='';
  document.body.classList.remove('img-open');
  imgV.scale=1; imgV.x=0; imgV.y=0; imgV.pinching=false; imgV.dragging=false; imgV.swipingClose=false;
  if(img){ img.classList.remove('smooth'); img.style.transform=''; img.removeAttribute('src'); }
  if(chatBox && imgV.savedChatScroll!==null){
    const target=imgV.savedChatScroll;
    chatBox.scrollTop=target;
    requestAnimationFrame(()=>{ chatBox.scrollTop=target; });
    setTimeout(()=>{ chatBox.scrollTop=target; }, 60);
  }
  if(fromPopState){
    imgV.pushedHistory=false;
  } else if(imgV.pushedHistory){
    imgV.pushedHistory=false;
    try{ if(history.state && history.state.kestiaImgViewer) history.back(); }catch(_){}
  }
}

function bindImgViewerGestures(){
  if(imgV.bound) return;
  const stage=document.getElementById('img-stage');
  if(!stage) return;
  imgV.bound=true;

  window.addEventListener('popstate', ()=>{
    if(document.getElementById('img-ov')?.classList.contains('show')) closeImgViewer(true);
  });

  const dist=(t1,t2)=>Math.hypot(t2.clientX-t1.clientX, t2.clientY-t1.clientY);
  const mid=(t1,t2)=>({ x:(t1.clientX+t2.clientX)/2, y:(t1.clientY+t2.clientY)/2 });

  // Prevent iOS Safari native page pinch-zoom on the viewer
  stage.addEventListener('gesturestart', (e)=>{ e.preventDefault(); }, { passive: false });
  stage.addEventListener('gesturechange', (e)=>{ e.preventDefault(); }, { passive: false });

  stage.addEventListener('touchstart', (e)=>{
    imgV.lastTouchTime=Date.now();
    if(e.touches.length===2){
      e.preventDefault();
      imgV.pinching=true; imgV.dragging=false; imgV.swipingClose=false; imgV.moved=true;
      imgV.startDist=dist(e.touches[0], e.touches[1])||1;
      imgV.startScale=imgV.scale;
      const m=mid(e.touches[0], e.touches[1]);
      imgV.startMidX=m.x; imgV.startMidY=m.y;
      imgV.originX=imgV.x; imgV.originY=imgV.y;
    } else if(e.touches.length===1){
      const t=e.touches[0];
      imgV.pinching=false; imgV.dragging=true; imgV.swipingClose=false; imgV.moved=false;
      imgV.startX=t.clientX; imgV.startY=t.clientY;
      imgV.originX=imgV.x; imgV.originY=imgV.y;
    }
  }, { passive: false });

  stage.addEventListener('touchmove', (e)=>{
    if(imgV.pinching && e.touches.length===2){
      e.preventDefault();
      const d=dist(e.touches[0], e.touches[1]);
      const m=mid(e.touches[0], e.touches[1]);
      const rawScale=imgV.startScale * (d / imgV.startDist);
      const nextScale=Math.max(0.85, Math.min(imgV.maxScale, rawScale));
      const rect=stage.getBoundingClientRect();
      const cx=rect.left + rect.width/2, cy=rect.top + rect.height/2;
      const ratio=nextScale / imgV.startScale;
      const nx=(imgV.originX - (imgV.startMidX - cx)) * ratio + (m.x - cx);
      const ny=(imgV.originY - (imgV.startMidY - cy)) * ratio + (m.y - cy);
      imgV.scale=nextScale;
      if(nextScale>1){
        const c=imgClamp(nx, ny, nextScale);
        imgV.x=c.x; imgV.y=c.y;
      } else {
        imgV.x=0; imgV.y=0;
      }
      imgApplyTransform(false);
    } else if(imgV.dragging && e.touches.length===1){
      const t=e.touches[0];
      const dx=t.clientX - imgV.startX, dy=t.clientY - imgV.startY;
      if(Math.abs(dx)>5 || Math.abs(dy)>5) imgV.moved=true;
      if(imgV.scale > 1.02){
        e.preventDefault();
        const c=imgClamp(imgV.originX + dx, imgV.originY + dy, imgV.scale);
        imgV.x=c.x; imgV.y=c.y;
        imgApplyTransform(false);
      } else if(Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)){
        e.preventDefault();
        imgV.swipingClose=true;
        imgV.x=dx * 0.25;
        imgV.y=dy;
        imgApplyTransform(false);
      }
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e)=>{
    imgV.lastTouchTime=Date.now();
    if(imgV.pinching && e.touches.length < 2){
      imgV.pinching=false;
      if(imgV.scale < 1.05){
        resetImgZoom();
      } else {
        const c=imgClamp(imgV.x, imgV.y, imgV.scale);
        imgV.x=c.x; imgV.y=c.y;
        imgApplyTransform(true);
      }
      if(e.touches.length===1){
        imgV.dragging=true;
        imgV.startX=e.touches[0].clientX; imgV.startY=e.touches[0].clientY;
        imgV.originX=imgV.x; imgV.originY=imgV.y;
      }
      return;
    }

    if(e.touches.length===0){
      if(imgV.swipingClose){
        const dy=Math.abs(imgV.y);
        imgV.dragging=false; imgV.swipingClose=false;
        if(dy > 95){ closeImgViewer(); return; }
        resetImgZoom();
        return;
      }
      imgV.dragging=false;

      // Double-tap to zoom in / out
      if(!imgV.moved && e.changedTouches && e.changedTouches.length===1){
        const now=Date.now();
        const tap=e.changedTouches[0];
        const near=Math.hypot(tap.clientX - imgV.lastTapX, tap.clientY - imgV.lastTapY) < 44;
        if(now - imgV.lastTap < 300 && near){
          imgV.lastTap=0;
          if(imgV.scale > 1.05){
            resetImgZoom();
          } else {
            const rect=stage.getBoundingClientRect();
            const cx=rect.left + rect.width/2, cy=rect.top + rect.height/2;
            const targetScale=2.5;
            const c=imgClamp((cx - tap.clientX)*(targetScale - 1), (cy - tap.clientY)*(targetScale - 1), targetScale);
            imgV.scale=targetScale; imgV.x=c.x; imgV.y=c.y;
            imgApplyTransform(true);
          }
        } else {
          imgV.lastTap=now;
          imgV.lastTapX=tap.clientX;
          imgV.lastTapY=tap.clientY;
        }
      }
    }
  }, { passive: true });

  stage.addEventListener('touchcancel', ()=>{
    imgV.pinching=false; imgV.dragging=false; imgV.swipingClose=false;
    if(imgV.scale < 1.05){ resetImgZoom(); }
    else { const c=imgClamp(imgV.x, imgV.y, imgV.scale); imgV.x=c.x; imgV.y=c.y; imgApplyTransform(true); }
  }, { passive: true });

  // Desktop mouse wheel zoom & drag support
  stage.addEventListener('wheel', (e)=>{
    if(!document.getElementById('img-ov')?.classList.contains('show')) return;
    e.preventDefault();
    const factor=e.deltaY < 0 ? 1.18 : 0.85;
    const next=Math.max(1, Math.min(imgV.maxScale, imgV.scale * factor));
    imgV.scale=next;
    const c=imgClamp(imgV.x, imgV.y, next);
    imgV.x=c.x; imgV.y=c.y;
    imgApplyTransform(false);
  }, { passive: false });

  stage.addEventListener('mousedown', (e)=>{
    if(Date.now() - imgV.lastTouchTime < 500) return;
    if(e.button!==0 || imgV.scale<=1.02) return;
    imgV.dragging=true; imgV.moved=false;
    imgV.startX=e.clientX; imgV.startY=e.clientY;
    imgV.originX=imgV.x; imgV.originY=imgV.y;
  });
  window.addEventListener('mousemove', (e)=>{
    if(!imgV.dragging || !document.getElementById('img-ov')?.classList.contains('show')) return;
    const dx=e.clientX - imgV.startX, dy=e.clientY - imgV.startY;
    if(Math.abs(dx)>3 || Math.abs(dy)>3) imgV.moved=true;
    const c=imgClamp(imgV.originX + dx, imgV.originY + dy, imgV.scale);
    imgV.x=c.x; imgV.y=c.y;
    imgApplyTransform(false);
  });
  window.addEventListener('mouseup', ()=>{ imgV.dragging=false; });

  stage.addEventListener('dblclick', (e)=>{
    if(Date.now() - imgV.lastTouchTime < 500) return;
    if(imgV.scale > 1.05){ resetImgZoom(); return; }
    const rect=stage.getBoundingClientRect();
    const cx=rect.left + rect.width/2, cy=rect.top + rect.height/2;
    const targetScale=2.5;
    const c=imgClamp((cx - e.clientX)*(targetScale - 1), (cy - e.clientY)*(targetScale - 1), targetScale);
    imgV.scale=targetScale; imgV.x=c.x; imgV.y=c.y;
    imgApplyTransform(true);
  });

  window.addEventListener('keydown', (e)=>{
    if(e.key==='Escape' && document.getElementById('img-ov')?.classList.contains('show')) closeImgViewer();
  });
}

/* Deep links & Init */
function applyDeepLink(){
  const p=new URLSearchParams(location.search||'');
  if(p.get('task')){ state.activeTab='tasks'; state.tasksFilter='all'; state.highlightId=p.get('task'); }
  else if(p.get('issue')){ state.activeTab='issues'; state.highlightId=p.get('issue'); }
  else if(p.get('shopping')){ state.activeTab='shopping'; if(typeof applyShoppingDeepLink==='function') applyShoppingDeepLink(p.get('shopping')); }
  else if(p.get('chat')){ state.activeChat=p.get('chat'); setTimeout(()=>{ if(typeof openChat==='function') openChat(); }, 150); }
}
let started=false;
function startApp(){
  if(started) return; started=true;
  loadLocal(); applyDeepLink();
  state.employees.forEach(e=>ensureLastRead(e.id));
  render();
  setSyncWarn('Connecting...');
  syncCloud();
  if(typeof initShoppingRealtime==='function') initShoppingRealtime();
  setTimeout(()=>refreshSheet(true),500);
  if(pollTimer) clearInterval(pollTimer);
  pollTimer=setInterval(()=>{ if(!document.hidden) syncCloud(); },10000);
  setInterval(()=>{ if(!document.hidden) cleanupOldPhotos(); },10*60*1000);
}
if(isUnlocked()){ document.getElementById('lock-screen').classList.add('hidden'); startApp(); }
