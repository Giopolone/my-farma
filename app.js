const SLOT_DEFS=[
 {id:"breakfast",name:"Mattina – Colazione",time:"08:00"},
 {id:"lunch",name:"Pranzo",time:"13:00"},
 {id:"afterLunch",name:"Dopo pranzo",time:"14:00"},
 {id:"dinner",name:"Cena",time:"20:00"},
 {id:"afterDinner",name:"Dopo cena",time:"21:00"},
 {id:"bedtime",name:"Prima di andare a letto",time:"23:00"}
];
const STORE="myfarma_local_v1";
const SUPABASE_URL="https://wvyptudgjymwkhngepof.supabase.co";
const SUPABASE_PUBLISHABLE_KEY="sb_publishable_l97ZGUJ6wVylZ9a5qfmX5A_t1opXHXN";
let supabaseClient=null, authUser=null;
const today=()=>new Date().toISOString().slice(0,10);
const defaultState=()=>({meds:[],logs:[],settings:{times:Object.fromEntries(SLOT_DEFS.map(s=>[s.id,s.time])),sound:true,stockAlerts:true,displayName:""}});
let state=loadState(), agendaDate=today(), agendaMode="all", selectedSlot=SLOT_DEFS[0].id, notified=new Set(), toastTimer;
function loadState(){try{return {...defaultState(),...JSON.parse(localStorage.getItem(STORE)||"{}")}}catch{return defaultState()}}
function save(){
 localStorage.setItem(STORE,JSON.stringify(state));
 render();
 localStorage.setItem(CLOUD_DIRTY_KEY,"1");
 cloudDirty=true;
 if(authUser){
  const meta=readCloudMeta();
  if(meta?.userId===authUser.id&&meta.updatedAt){
   cloudDirty=true;
   scheduleCloudPush();
  }else{
   cloudMessage("Modifiche salvate su questo dispositivo. Per collegarlo ai dati cloud usa prima Carica dati locali oppure Scarica dati da Supabase.");
  }
 }
}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function fmtDate(d){return new Date(d+"T12:00:00").toLocaleDateString("it-IT",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}
function addMonths(date,months){const d=new Date(date+"T12:00:00");const day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+Number(months));const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,last));return d.toISOString().slice(0,10)}
function planExpiry(m){return m.plan?.enabled&&m.plan.start?addMonths(m.plan.start,m.plan.duration||6):""}
function slotTime(id){return state.settings.times[id]||SLOT_DEFS.find(s=>s.id===id).time}
function logKey(date,slot,medId){return `${date}|${slot}|${medId}`}
function getLog(date,slot,medId){return state.logs.find(x=>x.key===logKey(date,slot,medId))}
function planned(date){return state.meds.filter(m=>m.active!==false).flatMap(m=>Object.entries(m.doses||{}).filter(([slot,q])=>Number(q)>0).map(([slot,q])=>({med:m,slot,qty:Number(q),log:getLog(date,slot,m.id)}))).sort((a,b)=>slotTime(a.slot).localeCompare(slotTime(b.slot)))}
function fmtQty(n){return Number(n).toLocaleString("it-IT",{maximumFractionDigits:2})}
function stockDays(m){const daily=Object.values(m.doses||{}).reduce((a,b)=>a+Number(b||0),0);return daily>0?Number(m.stock||0)/daily:Infinity}
function lowStock(m){return stockDays(m)<=7}
function showToast(msg){const el=document.getElementById("toast");el.textContent=msg;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2600)}
function cloudMessage(message){const el=document.getElementById("cloudStatus");if(el)el.textContent=message}
function renderCloudAuth(){
 const credentials=document.getElementById("cloudCredentials");
 const signOut=document.getElementById("cloudSignOutBtn");
 if(!credentials||!signOut)return;
 credentials.classList.toggle("hidden",!!authUser);
 signOut.classList.toggle("hidden",!authUser);
 const uploadBtn=document.getElementById("cloudUploadBtn");
 const downloadBtn=document.getElementById("cloudDownloadBtn");
 if(uploadBtn)uploadBtn.classList.toggle("hidden",!authUser);
 if(downloadBtn)downloadBtn.classList.toggle("hidden",!authUser);
 cloudMessage(authUser
  ?"Accesso effettuato: "+authUser.email+". "+(readCloudMeta()?.userId===authUser.id?"Dispositivo collegato alla sincronizzazione cloud.":"Questo dispositivo non è ancora collegato ai dati cloud: scegli Carica dati locali o Scarica dati da Supabase.")
  :"Nessun account collegato. Puoi accedere o crearne uno. I dati dei farmaci resteranno locali in questa fase.");
}
const CLOUD_META_KEY="myfarma_cloud_meta_v1";
const CLOUD_DIRTY_KEY="myfarma_cloud_dirty_v1";
let cloudDirty=localStorage.getItem(CLOUD_DIRTY_KEY)==="1",cloudSyncBusy=false,cloudSyncTimer=null,cloudPollTimer=null;
function readCloudMeta(){try{return JSON.parse(localStorage.getItem(CLOUD_META_KEY)||"null")}catch{return null}}
function writeCloudMeta(updatedAt){localStorage.setItem(CLOUD_META_KEY,JSON.stringify({userId:authUser.id,updatedAt}));cloudDirty=false;localStorage.removeItem(CLOUD_DIRTY_KEY)}
function scheduleCloudPush(){
 if(cloudSyncTimer)clearTimeout(cloudSyncTimer);
 cloudSyncTimer=setTimeout(()=>pushCloudChanges(),1200);
}
async function pushCloudChanges(){
 if(!authUser||!supabaseClient||cloudSyncBusy)return;
 const meta=readCloudMeta();
 if(!meta||meta.userId!==authUser.id||!meta.updatedAt)return;
 cloudSyncBusy=true;
 const snapshot=JSON.stringify(state);
 try{
  const {data:current,error:readError}=await supabaseClient.from("user_data").select("updated_at").eq("user_id",authUser.id).maybeSingle();
  if(readError)throw readError;
  if(!current)throw new Error("La riga cloud non esiste più. Usa Scarica o Carica dati locali per riallineare il dispositivo.");
  if(current.updated_at!==meta.updatedAt)throw new Error("Conflitto: Supabase contiene modifiche più recenti provenienti da un altro dispositivo. Non ho sovrascritto nulla. Prima scarica i dati aggiornati.");
  const updatedAt=new Date().toISOString();
  const {data,error}=await supabaseClient.from("user_data").update({payload:JSON.parse(snapshot),updated_at:updatedAt}).eq("user_id",authUser.id).eq("updated_at",meta.updatedAt).select("updated_at").maybeSingle();
  if(error)throw error;
  if(!data)throw new Error("Conflitto durante il salvataggio: un altro dispositivo ha aggiornato i dati. Nessuna modifica cloud è stata sovrascritta.");
  writeCloudMeta(data.updated_at||updatedAt);
  cloudMessage("Sincronizzazione completata. Questo dispositivo è aggiornato con Supabase.");
  if(JSON.stringify(state)!==snapshot){cloudDirty=true;localStorage.setItem(CLOUD_DIRTY_KEY,"1");scheduleCloudPush()}
 }catch(error){
  cloudDirty=true;
  cloudMessage("Sincronizzazione sospesa: "+error.message);
 }finally{cloudSyncBusy=false}
}
async function checkCloudForUpdates(){
 if(!authUser||!supabaseClient||cloudSyncBusy)return;
 const meta=readCloudMeta();
 if(!meta||meta.userId!==authUser.id||!meta.updatedAt)return;
 try{
  const {data:row,error}=await supabaseClient.from("user_data").select("payload,updated_at").eq("user_id",authUser.id).maybeSingle();
  if(error)throw error;
  if(!row){cloudMessage("I dati cloud non sono disponibili. Nessuna modifica locale è stata eliminata.");return}
  if(row.updated_at===meta.updatedAt)return;
  if(cloudDirty||localStorage.getItem(CLOUD_DIRTY_KEY)==="1"){cloudMessage("Conflitto: ci sono modifiche locali non sincronizzate e Supabase è stato aggiornato da un altro dispositivo. Non è stato sovrascritto nulla.");return}
  const incoming=row.payload;
  if(!incoming||typeof incoming!=="object"||!Array.isArray(incoming.meds)||!Array.isArray(incoming.logs))throw new Error("I dati cloud non hanno una struttura valida.");
  const defaults=defaultState();
  const next={...defaults,...incoming,settings:{...defaults.settings,...(incoming.settings||{}),times:{...defaults.settings.times,...(incoming.settings?.times||{})}}};
  state=next;
  localStorage.setItem(STORE,JSON.stringify(state));
  writeCloudMeta(row.updated_at);
  render();
  cloudMessage("Aggiornamento ricevuto da un altro dispositivo.");
 }catch(error){cloudMessage("Controllo aggiornamenti non riuscito: "+error.message)}
}
function startCloudPolling(){
 if(cloudPollTimer)clearInterval(cloudPollTimer);
 if(authUser)cloudPollTimer=setInterval(checkCloudForUpdates,30000);
}
function initCloudAuth(){
 const signIn=document.getElementById("cloudSignInBtn");
 const signUp=document.getElementById("cloudSignUpBtn");
 const signOut=document.getElementById("cloudSignOutBtn");
 if(!window.supabase?.createClient){cloudMessage("Libreria di accesso non disponibile. Controlla la connessione Internet e ricarica la pagina.");return}
 try{
  supabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
  supabaseClient.auth.getSession().then(({data,error})=>{
   if(error){cloudMessage("Errore nel controllo dell'account: "+error.message);return}
   authUser=data.session?.user||null;renderCloudAuth();startCloudPolling();
   if(authUser)setTimeout(checkCloudForUpdates,500);
  });
  supabaseClient.auth.onAuthStateChange((_event,session)=>{
   const previousId=authUser?.id||null;
   authUser=session?.user||null;
   if(previousId!==authUser?.id){cloudDirty=false;if(cloudPollTimer)clearInterval(cloudPollTimer);startCloudPolling()}
   renderCloudAuth();
   if(authUser)setTimeout(checkCloudForUpdates,500);
  });
 }catch(error){cloudMessage("Inizializzazione accesso non riuscita: "+error.message);return}
 if(signIn)signIn.onclick=async()=>{
  const email=document.getElementById("cloudEmail").value.trim();
  const password=document.getElementById("cloudPassword").value;
  if(!email||!password)return cloudMessage("Inserisci email e password.");
  signIn.disabled=true;
  const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
  signIn.disabled=false;
  if(error)return cloudMessage("Accesso non riuscito: "+error.message);
  authUser=data.user||data.session?.user||null;renderCloudAuth();
 };
 if(signUp)signUp.onclick=async()=>{
  const email=document.getElementById("cloudEmail").value.trim();
  const password=document.getElementById("cloudPassword").value;
  if(!email||!password)return cloudMessage("Inserisci email e password.");
  if(password.length<6)return cloudMessage("La password deve contenere almeno 6 caratteri.");
  signUp.disabled=true;
  const {data,error}=await supabaseClient.auth.signUp({
   email,password,
   options:{emailRedirectTo:window.location.origin+window.location.pathname}
  });
  signUp.disabled=false;
  if(error)return cloudMessage("Creazione account non riuscita: "+error.message);
  authUser=data.session?.user||null;
  renderCloudAuth();
  if(!data.session)cloudMessage("Account creato. Controlla la casella email e conferma l'indirizzo prima di accedere.");
 };
 const uploadBtn=document.getElementById("cloudUploadBtn");
 if(uploadBtn)uploadBtn.onclick=async()=>{
  if(!authUser||!supabaseClient)return cloudMessage("Accedi prima di caricare i dati.");
  if(!state.meds.length)return cloudMessage("Prima importa il backup JSON in questa app; non ci sono farmaci locali da caricare.");
  uploadBtn.disabled=true;
  cloudMessage("Controllo che lo spazio cloud sia vuoto…");
  try{
   const {data:existing,error:readError}=await supabaseClient.from("user_data").select("user_id,updated_at").eq("user_id",authUser.id).maybeSingle();
   if(readError)throw readError;
   if(existing)throw new Error("Esistono già dati su Supabase (ultimo aggiornamento: "+existing.updated_at+"). Per sicurezza non li sovrascrivo.");
   const payload={...state};
   const uploadedAt=new Date().toISOString();
   const {data:inserted,error:insertError}=await supabaseClient.from("user_data").insert({user_id:authUser.id,payload,updated_at:uploadedAt}).select("updated_at").single();
   if(insertError)throw insertError;
   writeCloudMeta(inserted?.updated_at||uploadedAt);
   cloudDirty=false;
   cloudMessage("Caricamento iniziale completato. Da ora questo dispositivo è collegato alla sincronizzazione cloud.");
  }catch(error){cloudMessage("Caricamento non eseguito: "+error.message)}
  finally{uploadBtn.disabled=false}
 };
 const downloadBtn=document.getElementById("cloudDownloadBtn");
 if(downloadBtn)downloadBtn.onclick=async()=>{
  if(!authUser||!supabaseClient)return cloudMessage("Accedi prima di scaricare i dati.");
  downloadBtn.disabled=true;
  cloudMessage("Controllo la presenza di dati su Supabase…");
  try{
   const {data:row,error}=await supabaseClient.from("user_data").select("payload,updated_at").eq("user_id",authUser.id).maybeSingle();
   if(error)throw error;
   if(!row){cloudMessage("Non ci sono ancora dati su Supabase. I dati locali non sono stati modificati.");return}
   const incoming=row.payload;
   if(!incoming||typeof incoming!=="object"||!Array.isArray(incoming.meds)||!Array.isArray(incoming.logs))throw new Error("I dati presenti nel cloud non hanno una struttura valida.");
   const ids=new Set();
   for(const med of incoming.meds){
    if(!med||typeof med.id!=="string"||!med.id.trim()||typeof med.name!=="string"||!med.name.trim())throw new Error("Il cloud contiene un farmaco con dati non validi.");
    if(ids.has(med.id))throw new Error("Il cloud contiene ID di farmaci duplicati.");
    ids.add(med.id);
   }
   if(!confirm("Il cloud contiene "+incoming.meds.length+" farmaci e "+incoming.logs.length+" registrazioni (aggiornati il "+new Date(row.updated_at).toLocaleString("it-IT")+").\n\nScaricandoli, sostituirai tutti i dati locali di questo dispositivo.\n\nVuoi procedere?"))return;
   const defaults=defaultState();
   const next={...defaults,...incoming,settings:{...defaults.settings,...(incoming.settings||{}),times:{...defaults.settings.times,...(incoming.settings?.times||{})}}};
   const previous=state,previousRaw=localStorage.getItem(STORE);
   try{
    state=next;
    localStorage.setItem(STORE,JSON.stringify(state));
    writeCloudMeta(row.updated_at);
    cloudDirty=false;
    render();
    cloudMessage("Dati scaricati da Supabase. Questo dispositivo è ora collegato alla sincronizzazione.");
   }
   catch(saveError){state=previous;if(previousRaw===null)localStorage.removeItem(STORE);else localStorage.setItem(STORE,previousRaw);try{render()}catch{}throw saveError}
  }catch(error){cloudMessage("Download non eseguito: "+error.message)}
  finally{downloadBtn.disabled=false}
 };
 if(signOut)signOut.onclick=async()=>{
  if(!supabaseClient)return;
  signOut.disabled=true;
  const {error}=await supabaseClient.auth.signOut();
  signOut.disabled=false;
  if(error)return cloudMessage("Uscita non riuscita: "+error.message);
  authUser=null;renderCloudAuth();
 };
 renderCloudAuth();
}


const VAPID_PUBLIC_KEY="BBetaqTjK6VPTIUraX_I891-gwxNYN3_7U1shqEuzWOCbBhwMXEeDUMjSJodBNajwyZFpfolkLIxTq7RGyq12L4";
function urlBase64ToUint8Array(base64String){
 const padding="=".repeat((4-base64String.length%4)%4);
 const base64=(base64String+padding).replace(/-/g,"+").replace(/_/g,"/");
 const raw=atob(base64);
 return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));
}
async function enablePushNotifications(){
 if(!supabaseClient||!authUser){showToast("Accedi prima al tuo account My Farma.");return}
 if(!("serviceWorker"in navigator)||!("PushManager"in window)){showToast("Questo browser non supporta le notifiche push.");return}
 if(!("Notification"in window)){showToast("Questo browser non supporta le notifiche.");return}
 try{
  const permission=await Notification.requestPermission();
  if(permission!=="granted"){showToast("Permesso notifiche non concesso.");return}
  const registration=await navigator.serviceWorker.ready;
  let subscription=await registration.pushManager.getSubscription();
  if(!subscription){
   subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlBase64ToUint8Array(VAPID_PUBLIC_KEY)});
  }
  const subscriptionJson=subscription.toJSON();
  const {error}=await supabaseClient.from("push_subscriptions").upsert({user_id:authUser.id,subscription:subscriptionJson},{onConflict:"user_id,subscription"});
  if(error)throw error;
  showToast("Questo dispositivo è registrato per le notifiche push.");
  const testButton=document.getElementById("testPushBtn");
  if(testButton)testButton.disabled=false;
 }catch(error){
  console.error("Registrazione push non riuscita:",error);
  showToast("Registrazione notifiche non riuscita: "+(error.message||"errore"));
 }
}
async function sendPushTest(){
 if(!supabaseClient||!authUser){showToast("Accedi prima al tuo account My Farma.");return}
 const button=document.getElementById("testPushBtn");
 if(button)button.disabled=true;
 try{
  const {data,error}=await supabaseClient.functions.invoke("send-push",{body:{}});
  if(error)throw error;
  if(!data?.success)throw new Error(data?.message||data?.error||"Invio non riuscito.");
  showToast("Notifica di prova inviata. Controlla il dispositivo.");
 }catch(error){
  console.error("Test push non riuscito:",error);
  showToast("Test push non riuscito: "+(error.message||"errore"));
 }finally{if(button)button.disabled=false}
}

function empty(msg){return `<div class="empty-state">${msg}</div>`}
function statusHtml(log){if(!log)return '<span class="status pending">Da gestire</span>';if(log.status==="taken")return '<span class="status taken">Assunto</span>';if(log.status==="deferred")return `<span class="status deferred">Rimandato${log.newTime?" · "+esc(log.newTime):""}</span>`;return '<span class="status missed">Non assunto</span>'}
function renderAgendaItems(items){if(!items.length)return empty("Nessuna somministrazione programmata in questa vista.");return items.map(item=>{const {med,slot,qty,log}=item;return `<div class="dose-row"><div class="dose-info"><strong>${esc(med.name)}</strong><small>${fmtQty(qty)} ${esc(med.unit||"unità")}${med.ingredient?" · "+esc(med.ingredient):""}</small></div><div class="dose-actions">${statusHtml(log)}${!log||log.status==="deferred"?`<button class="mini-btn take" data-action="taken" data-med="${med.id}" data-slot="${slot}" data-date="${agendaDate}">Assunto</button><button class="mini-btn defer" data-action="defer" data-med="${med.id}" data-slot="${slot}" data-date="${agendaDate}">Rimanda</button><button class="mini-btn" data-action="missed" data-med="${med.id}" data-slot="${slot}" data-date="${agendaDate}">Non assunto</button>`:""}</div></div>`}).join("")}
function renderSlots(target,items){const grouped=SLOT_DEFS.map(s=>({slot:s,items:items.filter(i=>i.slot===s.id)})).filter(g=>g.items.length);target.innerHTML=grouped.length?grouped.map(g=>`<article class="slot-card"><div class="slot-title"><strong>${g.slot.name}</strong><span class="slot-time">${slotTime(g.slot.id)}</span></div>${renderAgendaItems(g.items)}</article>`).join(""):empty("Nessun farmaco programmato. Puoi aggiungere il primo dalla sezione Farmaci.")}
function renderHome(){const items=planned(today());const taken=items.filter(x=>x.log?.status==="taken").length;const handled=items.filter(x=>x.log&&x.log.status!=="deferred").length;document.getElementById("takenCount").textContent=taken;document.getElementById("pendingCount").textContent=items.length-handled;document.getElementById("totalCount").textContent=items.length;document.getElementById("lowStockCount").textContent=state.meds.filter(m=>m.active!==false&&lowStock(m)).length;renderSlots(document.getElementById("homeAgenda"),items);const lows=state.meds.filter(m=>m.active!==false&&lowStock(m));document.getElementById("stockPreview").innerHTML=lows.length?lows.map(m=>`<div class="slot-card"><div class="stock-line"><div><strong>${esc(m.name)}</strong><br><small>${fmtQty(m.stock||0)} ${esc(m.unit||"unità")} · ${Number.isFinite(stockDays(m))?Math.max(0,Math.floor(stockDays(m)))+" giorni stimati":"consumo non definito"}</small></div><span class="status deferred">Scorta bassa</span></div></div>`).join(""):empty("Nessuna scorta in esaurimento prevista.");const plans=state.meds.filter(m=>m.active!==false&&m.plan?.enabled&&planExpiry(m)).map(m=>{const expiry=planExpiry(m);const days=Math.round((new Date(expiry+"T12:00:00")-new Date(today()+"T12:00:00"))/86400000);const label=days<0?"Scaduto da "+Math.abs(days)+" giorni":days===0?"Scade oggi":"Scade tra "+days+" giorni";const cls=days<0?"missed":days<=30?"deferred":"taken";return {m,expiry,days,label,cls}}).sort((a,b)=>a.days-b.days);document.getElementById("planPreview").innerHTML=plans.length?plans.map(p=>`<div class="slot-card"><div class="stock-line"><div><strong>${esc(p.m.name)}</strong><br><small>Scadenza: ${fmtDate(p.expiry)} · ${p.label}</small></div><span class="status ${p.cls}">${p.days<0?"Scaduto":p.days<=30?"In scadenza":"Attivo"}</span></div></div>`).join(""):empty("Nessun piano terapeutico attivo.")}
function renderAgenda(){document.getElementById("agendaDate").value=agendaDate;const picker=document.getElementById("slotPicker");picker.classList.toggle("hidden",agendaMode!=="single");picker.innerHTML=SLOT_DEFS.map(s=>`<button data-slotpick="${s.id}" class="${s.id===selectedSlot?"selected":""}">${s.name}</button>`).join("");const items=planned(agendaDate).filter(x=>agendaMode==="all"||x.slot===selectedSlot);renderSlots(document.getElementById("agendaContent"),items)}
function renderMeds(){const el=document.getElementById("medList");el.innerHTML=state.meds.length?state.meds.map(m=>{const days=stockDays(m),daily=Object.values(m.doses||{}).reduce((a,b)=>a+Number(b||0),0),pct=m.initialStock>0?Math.max(0,Math.min(100,(m.stock/m.initialStock)*100)):0;return `<article class="med-card"><div class="med-card-head"><div><h3>${esc(m.name)}</h3><div class="med-meta">${esc(m.ingredient||"Principio attivo non indicato")}${m.formType?" · "+esc(m.formType):""}</div></div>${m.active===false?'<span class="status missed">Sospeso</span>':lowStock(m)?'<span class="status deferred">Scorta bassa</span>':'<span class="status taken">Attivo</span>'}</div><div class="med-facts"><span>Disponibilità: <b>${fmtQty(m.stock||0)} ${esc(m.unit||"unità")}</b></span><span>Consumo: <b>${fmtQty(daily)} ${esc(m.unit||"unità")}/giorno</b></span><span>Autonomia: <b>${Number.isFinite(days)?Math.floor(days)+" giorni":"—"}</b></span></div><div class="stock-meter"><span class="${lowStock(m)?"low":""}" style="width:${pct}%"></span></div>${m.notes?`<small class="med-meta">${esc(m.notes)}</small>`:""}${m.plan?.enabled?`<p class="med-meta">Piano terapeutico: ${m.plan.duration} mesi · scadenza ${fmtDate(planExpiry(m))}</p>`:""}<div class="med-actions"><button class="mini-btn" data-medaction="load" data-id="${m.id}">＋ Registra carico</button><button class="mini-btn" data-medaction="edit" data-id="${m.id}">Modifica</button><button class="mini-btn" data-medaction="toggle" data-id="${m.id}">${m.active===false?"Riattiva":"Sospendi"}</button></div></article>`}).join(""):empty("Non hai ancora inserito farmaci. Seleziona “Nuovo farmaco” per iniziare.")}
function renderHistory(){
 const el=document.getElementById("historyList");
 const logs=state.logs.filter(l=>l.status!=="load").sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time));
 el.innerHTML=logs.length?logs.map(l=>{const m=state.meds.find(x=>x.id===l.medId);const sl=SLOT_DEFS.find(x=>x.id===l.slot);return `<article class="history-item"><div><strong>${esc(m?.name||"Farmaco archiviato")}</strong><small>${fmtDate(l.date)} · ${sl?.name||l.slot} · ${l.time||""}</small></div><div>${statusHtml(l)}${l.status==="taken"?` <small>−${fmtQty(l.qty)} ${esc(m?.unit||"unità")}</small>`:""}</div></article>`}).join(""):empty("Nessuna somministrazione registrata.");
 const loads=state.logs.filter(l=>l.status==="load").sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time));
 const loadEl=document.getElementById("loadHistoryList");
 if(loadEl)loadEl.innerHTML=loads.length?loads.map(l=>{const m=state.meds.find(x=>x.id===l.medId);return `<article class="history-item"><div><strong>${esc(m?.name||"Farmaco archiviato")}</strong><small>${fmtDate(l.date)} · ${l.time||""}${l.expiry?" · Scadenza confezione: "+fmtDate(l.expiry):""}</small></div><div><span class="status taken">+${fmtQty(l.qty)} ${esc(m?.unit||"unità")}</span></div></article>`}).join(""):empty("Nessun carico registrato.");
}
function renderSettings(){document.getElementById("timeSettings").innerHTML=SLOT_DEFS.map(s=>`<div class="time-row"><label for="time-${s.id}">${s.name}</label><input type="time" id="time-${s.id}" data-time="${s.id}" value="${slotTime(s.id)}"></div>`).join("");document.getElementById("soundEnabled").checked=state.settings.sound!==false;document.getElementById("stockAlerts").checked=state.settings.stockAlerts!==false;document.getElementById("displayName").value=state.settings.displayName||""}
function render(){document.getElementById("todayLabel").textContent=fmtDate(today());renderHome();renderAgenda();renderMeds();renderHistory();renderSettings()}
function switchView(view){document.querySelectorAll(".view").forEach(x=>x.classList.toggle("active",x.id==="view-"+view));document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.view===view));window.scrollTo({top:0,behavior:"smooth"})}
function updatePlanPreview(){const enabled=document.getElementById("medPlanEnabled").checked;const start=document.getElementById("medPlanStart").value;const duration=document.getElementById("medPlanDuration").value;const preview=document.getElementById("planExpiryPreview");if(preview)preview.textContent=enabled&&start?"Scadenza calcolata: "+fmtDate(addMonths(start,duration)):""}
function openMed(m){document.getElementById("medForm").reset();document.getElementById("medId").value=m?.id||"";document.getElementById("medDialogTitle").textContent=m?"Modifica farmaco":"Nuovo farmaco";document.getElementById("medName").value=m?.name||"";document.getElementById("medIngredient").value=m?.ingredient||"";document.getElementById("medFormType").value=m?.formType||"";document.getElementById("medUnit").value=m?.unit||"compresse";document.getElementById("medStock").value=m?m.stock:0;document.getElementById("medNotes").value=m?.notes||"";document.getElementById("doseFields").innerHTML=SLOT_DEFS.map(s=>`<div class="dose-field"><label for="dose-${s.id}">${s.name}</label><input id="dose-${s.id}" type="number" min="0" step="0.1" value="${m?.doses?.[s.id]||""}" placeholder="0"></div>`).join("");const plan=m?.plan||{};document.getElementById("medPlanEnabled").checked=plan.enabled===true;document.getElementById("medPlanDuration").value=String(plan.duration||6);document.getElementById("medPlanStart").value=plan.start||today();document.getElementById("planDetails").classList.toggle("hidden",!plan.enabled);updatePlanPreview();document.getElementById("medDialog").showModal()}
function record(item,status,newTime){const existing=getLog(item.date||agendaDate,item.slot,item.med.id);if(existing?.status==="taken")return showToast("Questa assunzione è già stata registrata.");const date=item.date||agendaDate;const entry={key:logKey(date,item.slot,item.med.id),date,slot:item.slot,medId:item.med.id,qty:item.qty,status,time:new Date().toLocaleTimeString("it-IT",{hour:"2-digit",minute:"2-digit"}),newTime:newTime||""};if(existing){Object.assign(existing,entry)}else state.logs.push(entry);if(status==="taken"){const m=state.meds.find(x=>x.id===item.med.id);m.stock=Math.max(0,Number(m.stock||0)-item.qty)}save();showToast(status==="taken"?"Assunzione registrata e scorta aggiornata.":status==="deferred"?"Assunzione rimandata.":"Mancata assunzione registrata.")}
function openStock(m){document.getElementById("stockMedId").value=m.id;document.getElementById("stockMedName").textContent=m.name;document.getElementById("stockAmount").value="";document.getElementById("stockDate").value=today();document.getElementById("stockExpiry").value="";document.getElementById("stockDialog").showModal()}
function init(){initCloudAuth();document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>switchView(b.dataset.view)));document.querySelectorAll("[data-goto]").forEach(b=>b.addEventListener("click",()=>switchView(b.dataset.goto)));document.getElementById("quickAdd").onclick=()=>openMed();document.getElementById("addMedBtn").onclick=()=>openMed();document.getElementById("closeMedDialog").onclick=()=>document.getElementById("medDialog").close();document.getElementById("cancelMed").onclick=()=>document.getElementById("medDialog").close();document.getElementById("medPlanEnabled").onchange=e=>{document.getElementById("planDetails").classList.toggle("hidden",!e.target.checked);updatePlanPreview()};document.getElementById("medPlanDuration").onchange=updatePlanPreview;document.getElementById("medPlanStart").onchange=updatePlanPreview;document.getElementById("medForm").onsubmit=e=>{e.preventDefault();const id=document.getElementById("medId").value||crypto.randomUUID();const old=state.meds.find(m=>m.id===id);const doses=Object.fromEntries(SLOT_DEFS.map(s=>[s.id,Number(document.getElementById("dose-"+s.id).value||0)]));const initial=Number(document.getElementById("medStock").value||0);const med={id,name:document.getElementById("medName").value.trim(),ingredient:document.getElementById("medIngredient").value.trim(),formType:document.getElementById("medFormType").value.trim(),unit:document.getElementById("medUnit").value.trim()||"unità",stock:old?old.stock:initial,initialStock:old?Math.max(old.initialStock||0,initial):initial,notes:document.getElementById("medNotes").value.trim(),doses,plan:{enabled:document.getElementById("medPlanEnabled").checked,duration:Number(document.getElementById("medPlanDuration").value||6),start:document.getElementById("medPlanStart").value||today()},active:old?.active!==false};if(old)Object.assign(old,med);else state.meds.push(med);document.getElementById("medDialog").close();save();showToast("Farmaco salvato.")};
document.getElementById("medList").addEventListener("click",e=>{const b=e.target.closest("[data-medaction]");if(!b)return;const m=state.meds.find(x=>x.id===b.dataset.id);if(!m)return;if(b.dataset.medaction==="load")openStock(m);if(b.dataset.medaction==="edit")openMed(m);if(b.dataset.medaction==="toggle"){m.active=m.active===false;save();showToast(m.active?"Farmaco riattivato.":"Farmaco sospeso.")}});
document.getElementById("closeStockDialog").onclick=()=>document.getElementById("stockDialog").close();document.getElementById("cancelStock").onclick=()=>document.getElementById("stockDialog").close();document.getElementById("stockForm").onsubmit=e=>{e.preventDefault();const m=state.meds.find(x=>x.id===document.getElementById("stockMedId").value);const amount=Number(document.getElementById("stockAmount").value);if(!m||amount<=0)return;const date=document.getElementById("stockDate").value||today();m.stock=Number(m.stock||0)+amount;m.initialStock=Math.max(m.initialStock||0,m.stock);state.logs.push({key:"load|"+crypto.randomUUID(),date,slot:"carico",medId:m.id,qty:amount,status:"load",time:new Date().toLocaleTimeString("it-IT",{hour:"2-digit",minute:"2-digit"}),expiry:document.getElementById("stockExpiry").value});document.getElementById("stockDialog").close();save();showToast("Carico registrato.")};
document.body.addEventListener("click",e=>{const b=e.target.closest("[data-action]");if(!b)return;const m=state.meds.find(x=>x.id===b.dataset.med);if(!m)return;const item={med:m,slot:b.dataset.slot,qty:Number(m.doses[b.dataset.slot]||0),date:b.dataset.date};if(b.dataset.action==="taken")record(item,"taken");if(b.dataset.action==="missed")record(item,"missed");if(b.dataset.action==="defer"){const t=prompt("A quale nuovo orario vuoi rimandare l'assunzione? (es. 15:30)");if(t===null)return;if(!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(t.trim()))return showToast("Inserisci un orario valido nel formato HH:MM.");record(item,"deferred",t.trim())}});
document.getElementById("agendaDate").onchange=e=>{agendaDate=e.target.value||today();renderAgenda()};document.getElementById("allSlotsBtn").onclick=()=>{agendaMode="all";document.getElementById("allSlotsBtn").classList.add("selected");document.getElementById("singleSlotBtn").classList.remove("selected");renderAgenda()};document.getElementById("singleSlotBtn").onclick=()=>{agendaMode="single";document.getElementById("singleSlotBtn").classList.add("selected");document.getElementById("allSlotsBtn").classList.remove("selected");renderAgenda()};document.getElementById("slotPicker").addEventListener("click",e=>{const b=e.target.closest("[data-slotpick]");if(b){selectedSlot=b.dataset.slotpick;renderAgenda()}});
document.getElementById("timeSettings").addEventListener("change",e=>{if(e.target.dataset.time){state.settings.times[e.target.dataset.time]=e.target.value;save();showToast("Orario aggiornato.")}});document.getElementById("soundEnabled").onchange=e=>{state.settings.sound=e.target.checked;save()};document.getElementById("stockAlerts").onchange=e=>{state.settings.stockAlerts=e.target.checked;save()};document.getElementById("displayName").onchange=e=>{state.settings.displayName=e.target.value;save()};
document.getElementById("enableNotifications").onclick=async()=>{if(!("Notification"in window))return showToast("Questo browser non supporta le notifiche.");const p=await Notification.requestPermission();showToast(p==="granted"?"Notifiche autorizzate.":"Autorizzazione alle notifiche non concessa.")};
document.getElementById("enablePushBtn").onclick=enablePushNotifications;
document.getElementById("testPushBtn").onclick=sendPushTest;
document.getElementById("exportData").onclick=()=>{try{const backupData={...state,backupVersion:1,backupCreatedAt:new Date().toISOString()};const blob=new Blob([JSON.stringify(backupData,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="my-farma-backup-"+today()+".json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);showToast("Backup esportato.")}catch(err){showToast("Errore durante l'esportazione del backup.")}};
document.getElementById("importData").onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>20*1024*1024)throw Error("Il file supera il limite di 20 MB.");const data=JSON.parse(await f.text());if(!data||typeof data!=="object"||Array.isArray(data))throw Error("Struttura del file non valida.");if(!Array.isArray(data.meds)||!Array.isArray(data.logs))throw Error("Elenchi di farmaci o registrazioni non validi.");if(data.settings!==undefined&&(!data.settings||typeof data.settings!=="object"||Array.isArray(data.settings)))throw Error("Impostazioni non valide.");if(data.settings?.times!==undefined&&(!data.settings.times||typeof data.settings.times!=="object"||Array.isArray(data.settings.times)))throw Error("Orari non validi.");const ids=new Set();for(const m of data.meds){if(!m||typeof m!=="object"||typeof m.id!=="string"||!m.id.trim()||typeof m.name!=="string"||!m.name.trim())throw Error("Un farmaco non contiene ID o nome validi.");if(ids.has(m.id))throw Error("Sono presenti ID di farmaci duplicati.");ids.add(m.id)}const allowed=["taken","deferred","missed","load"];for(const l of data.logs){if(!l||typeof l!=="object"||typeof l.medId!=="string"||!l.medId.trim()||!allowed.includes(l.status))throw Error("Una registrazione non è valida.");if(l.status!=="load"&&(!SLOT_DEFS.some(s=>s.id===l.slot)||typeof l.key!=="string"||!l.key.trim()))throw Error("Una registrazione contiene una fascia o una chiave non valida.")}const countMeds=data.meds.length,countLogs=data.logs.length;if(!confirm("Il backup contiene "+countMeds+" farmaci e "+countLogs+" registrazioni.\n\nSe confermi, sostituirà tutti i dati attualmente presenti in questa app.\n\nVuoi procedere?"))return;const previousState=state;const previousRaw=localStorage.getItem(STORE);const defaults=defaultState();delete data.backupVersion;delete data.backupCreatedAt;const nextState={...defaults,...data,settings:{...defaults.settings,...(data.settings||{}),times:{...defaults.settings.times,...(data.settings?.times||{})}}};try{state=nextState;save();showToast("Backup importato correttamente.")}catch(err){state=previousState;if(previousRaw===null)localStorage.removeItem(STORE);else localStorage.setItem(STORE,previousRaw);try{render()}catch{}throw Error("Importazione non completata. I dati precedenti sono stati ripristinati.")}}catch(err){showToast(err.message||"File di backup non valido.")}finally{e.target.value=""}};
document.getElementById("clearData").onclick=()=>{if(confirm("Vuoi cancellare definitivamente tutti i dati salvati in questo browser? Esporta prima un backup se vuoi conservarli.")){state=defaultState();save();showToast("Dati locali cancellati.")}};
document.getElementById("profileBtn").onclick=()=>switchView("settings");
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
render();setInterval(checkReminders,30000)}
function checkReminders(){
 if("Notification"in window&&Notification.permission==="granted"){
  const now=new Date(),date=today(),hhmm=now.toTimeString().slice(0,5);
  planned(date).forEach(item=>{const scheduled=item.log?.status==="deferred"?item.log.newTime:slotTime(item.slot);const k=date+"|"+item.slot+"|"+item.med.id;const notificationKey=k+"|"+scheduled;if((!item.log||item.log.status==="deferred")&&scheduled&&scheduled<=hhmm&&!notified.has(notificationKey)){notified.add(notificationKey);new Notification("My Farma · "+item.med.name,{body:"Somministrazione prevista: "+item.qty+" "+item.med.unit+". Apri l'app per registrare l'esito.",tag:k});if(state.settings.sound)beep()}});
  state.meds.filter(m=>m.active!==false&&m.plan?.enabled).forEach(m=>{const expiry=planExpiry(m);if(!expiry)return;const days=Math.round((new Date(expiry+"T12:00:00")-new Date(date+"T12:00:00"))/86400000);let label="";if(days===30)label="Il piano terapeutico scade tra 30 giorni ("+fmtDate(expiry)+").";else if(days===7)label="Il piano terapeutico scade tra 7 giorni ("+fmtDate(expiry)+").";else if(days===0)label="Il piano terapeutico scade oggi.";if(label){const k="plan|"+m.id+"|"+expiry+"|"+days;if(!notified.has(k)){notified.add(k);new Notification("My Farma · Piano terapeutico · "+m.name,{body:label,tag:k});if(state.settings.sound)beep()}}});
 }
}
function beep(){try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;const c=new C(),o=c.createOscillator(),g=c.createGain();o.connect(g);g.connect(c.destination);o.frequency.value=740;g.gain.value=.07;o.start();o.stop(c.currentTime+.18)}catch{}}
init();
