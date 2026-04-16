import { useState, useMemo, useEffect, useCallback } from "react";

// ─── Constants ────────────────────────────────────────────────────────────────
const PRESET_TAGS = ["🍕 Їжа","🚗 Транспорт","🏠 Житло","💊 Здоров'я","👗 Одяг","🎬 Розваги","📚 Освіта","✈️ Подорожі","💼 Робота","🛒 Продукти"];
const TAG_COLORS  = {"🍕 Їжа":"#FF6B6B","🚗 Транспорт":"#4ECDC4","🏠 Житло":"#45B7D1","💊 Здоров'я":"#96CEB4","👗 Одяг":"#FFEAA7","🎬 Розваги":"#DDA0DD","📚 Освіта":"#98D8C8","✈️ Подорожі":"#FFB347","💼 Робота":"#87CEEB","🛒 Продукти":"#F0E68C"};
const CUSTOM_COLORS = ["#C8C8FF","#FFB3C6","#B3FFD1","#FFE0B3","#B3E0FF","#F0B3FF","#FFFBB3","#B3FFF0","#FFD1B3","#D1B3FF"];
const LS_EXP   = "expenses_v2";
const LS_SB    = "supabase_cfg";
const LS_TAGS  = "custom_tags_v1";
const LS_RATES = "usd_rates_cache";

// ─── Helpers ──────────────────────────────────────────────────────────────────
function uid() { return typeof crypto!=="undefined"&&crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)+Date.now(); }
function emptyForm() { return {amount:"",description:"",tags:[],date:new Date().toISOString().slice(0,10)}; }
function fmtDate(iso) { return new Date(iso).toLocaleDateString("uk-UA",{day:"2-digit",month:"short",year:"numeric"}); }
function fmtUSD(n) { return n==null?"—":"$"+n.toFixed(2); }

// ─── PrivatBank exchange rate ─────────────────────────────────────────────────
// Cache: {[date]: saleRate}  (date = "YYYY-MM-DD")
function getRateCache() { try { return JSON.parse(localStorage.getItem(LS_RATES))||{}; } catch { return {}; } }
function setRateCache(cache) { localStorage.setItem(LS_RATES, JSON.stringify(cache)); }

async function fetchUsdRate(isoDate) {
  // isoDate = "YYYY-MM-DD"
  const cache = getRateCache();
  if (cache[isoDate] != null) return cache[isoDate];

  // PrivatBank expects DD.MM.YYYY
  const [y,m,d] = isoDate.split("-");
  const pbDate = `${d}.${m}.${y}`;
  try {
    const r = await fetch(`https://api.privatbank.ua/p24api/exchange_rates?date=${pbDate}`);
    if (!r.ok) return null;
    const data = await r.json();
    const usd = (data.exchangeRate||[]).find(x=>x.currency==="USD");
    const rate = usd?.saleRate ?? null;
    if (rate) { cache[isoDate]=rate; setRateCache(cache); }
    return rate;
  } catch { return null; }
}

function getTagColor(label, customTags=[]) {
  if (TAG_COLORS[label]) return TAG_COLORS[label];
  const ct = customTags.find(t => t.label === label);
  return ct ? ct.color : "#C8C8FF";
}

// ─── Supabase REST ────────────────────────────────────────────────────────────
function makeSupabase(url, key) {
  const root = url.replace(/\/$/,"") + "/rest/v1";
  const h  = {"Content-Type":"application/json",apikey:key,Authorization:`Bearer ${key}`,Prefer:"return=representation"};
  const hm = {...h, Prefer:"return=minimal"};

  function ep(table) { return `${root}/${table}`; }

  async function req(url, opts={}) {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(await r.text());
    return r;
  }

  return {
    // expenses
    async getAll()        { return (await req(`${ep("expenses")}?select=*&order=date.desc`,{headers:h})).json(); },
    async insert(row)     { return ((await req(ep("expenses"),{method:"POST",headers:h,body:JSON.stringify(row)})).json()).then(d=>d[0]); },
    async update(id,row)  { return ((await req(`${ep("expenses")}?id=eq.${id}`,{method:"PATCH",headers:h,body:JSON.stringify(row)})).json()).then(d=>d[0]); },
    async remove(id)      { await req(`${ep("expenses")}?id=eq.${id}`,{method:"DELETE",headers:hm}); },

    // custom_tags
    async getTags()            { return (await req(`${ep("custom_tags")}?select=*&order=created_at.asc`,{headers:h})).json(); },
    async insertTag(tag)       { return ((await req(ep("custom_tags"),{method:"POST",headers:h,body:JSON.stringify(tag)})).json()).then(d=>d[0]); },
    async updateTag(id,patch)  { await req(`${ep("custom_tags")}?id=eq.${id}`,{method:"PATCH",headers:hm,body:JSON.stringify(patch)}); },
    async removeTag(id)        { await req(`${ep("custom_tags")}?id=eq.${id}`,{method:"DELETE",headers:hm}); },
  };
}

// ─── Small UI components ──────────────────────────────────────────────────────
function Tag({label, customTags, onRemove}) {
  const c = getTagColor(label, customTags);
  return (
      <span style={{fontSize:10,padding:"2px 8px",borderRadius:20,border:`1px solid ${c}55`,background:`${c}22`,color:c,fontWeight:600,letterSpacing:.3,display:"inline-flex",alignItems:"center",gap:4}}>
      {label}
        {onRemove && <span onClick={onRemove} style={{cursor:"pointer",opacity:.7,lineHeight:1}}>×</span>}
    </span>
  );
}

function Field({label, children}) {
  return (
      <div style={{marginBottom:18}}>
        <label style={{display:"block",fontSize:10,letterSpacing:2,color:"#555",marginBottom:7,fontWeight:700}}>{label}</label>
        {children}
      </div>
  );
}

function Section({title, children}) {
  return (
      <div style={{marginBottom:26}}>
        <div style={{fontSize:10,letterSpacing:3,color:"#444",fontWeight:700,marginBottom:12,paddingBottom:8,borderBottom:"1px solid #1a1a1a"}}>{title}</div>
        {children}
      </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function App() {
  // Expenses
  const [expenses, setExpenses] = useState(() => { try { return JSON.parse(localStorage.getItem(LS_EXP))||[]; } catch { return []; } });

  // Custom tags: [{id, label, color}]
  const [customTags, setCustomTags] = useState(() => { try { return JSON.parse(localStorage.getItem(LS_TAGS))||[]; } catch { return []; } });

  // Supabase config
  const [cfg, setCfg]     = useState(() => { try { return JSON.parse(localStorage.getItem(LS_SB))||{url:"",key:""}; } catch { return {url:"",key:""}; } });
  const [draft, setDraft] = useState(cfg);
  const [syncSt, setSyncSt]   = useState("idle");
  const [syncErr, setSyncErr] = useState("");

  // UI state
  const [view, setView]           = useState("list");
  const [form, setForm]           = useState(emptyForm());
  const [editId, setEditId]       = useState(null);
  const [newTagInput, setNewTagInput] = useState("");
  const [filterTag, setFilterTag] = useState("all");
  const [search, setSearch]       = useState("");
  const [toast, setToast]         = useState(null);

  // Tag editing state (settings panel)
  const [editingTagId, setEditingTagId] = useState(null);
  const [editingTagVal, setEditingTagVal] = useState("");

  // ── Supabase client ───────────────────────────────────────────────────────────
  const client = useMemo(() => cfg.url&&cfg.key ? makeSupabase(cfg.url,cfg.key) : null, [cfg]);

  // ── Toast ─────────────────────────────────────────────────────────────────────
  function showToast(msg, type="ok") { setToast({msg,type}); setTimeout(()=>setToast(null),2800); }

  // ── Supabase sync ─────────────────────────────────────────────────────────────
  const syncDown = useCallback(async () => {
    if(!client) return;
    setSyncSt("syncing");
    try {
      const [rows, tagRows] = await Promise.all([client.getAll(), client.getTags()]);
      setExpenses(rows.map(r=>({id:r.id,amount:r.amount,description:r.description,tags:r.tags||[],date:r.date,usdRate:r.usd_rate??r.usdRate??null,amountUsd:r.amount_usd??r.amountUsd??null})));
      setCustomTags(tagRows.map(r=>({id:r.id,label:r.label,color:r.color})));
      setSyncSt("ok"); setSyncErr("");
    } catch(e) { setSyncSt("error"); setSyncErr(e.message); }
  }, [client]);

  // ── Persist ──────────────────────────────────────────────────────────────────
  useEffect(() => { localStorage.setItem(LS_EXP, JSON.stringify(expenses)); }, [expenses]);
  useEffect(() => { localStorage.setItem(LS_TAGS, JSON.stringify(customTags)); }, [customTags]);
  useEffect(() => { if(client) syncDown(); }, [client, syncDown]);

  // ── Custom tags CRUD ──────────────────────────────────────────────────────────
  async function addCustomTag() {
    const label = newTagInput.trim();
    if (!label) return;
    const allLabels = [...PRESET_TAGS, ...customTags.map(t=>t.label)];
    if (allLabels.includes(label)) { showToast("Такий тег вже є","err"); return; }
    const color = CUSTOM_COLORS[customTags.length % CUSTOM_COLORS.length];
    const newTag = { id: uid(), label, color };
    setCustomTags(prev => [...prev, newTag]);
    setForm(f => ({ ...f, tags: [...f.tags, label] }));
    setNewTagInput("");
    if (client) { try { await client.insertTag(newTag); } catch(e) { setSyncSt("error"); setSyncErr(e.message); } }
    showToast(`Тег "${label}" збережено ✓`);
  }

  function startEditTag(tag) {
    setEditingTagId(tag.id);
    setEditingTagVal(tag.label);
  }

  async function saveEditTag(id) {
    const newLabel = editingTagVal.trim();
    if (!newLabel) return;
    const old = customTags.find(t=>t.id===id);
    if (!old) return;
    const oldLabel = old.label;
    setCustomTags(prev => prev.map(t => t.id===id ? {...t, label:newLabel} : t));
    setExpenses(prev => prev.map(e => ({...e, tags: e.tags.map(t => t===oldLabel ? newLabel : t)})));
    setForm(f => ({...f, tags: f.tags.map(t => t===oldLabel ? newLabel : t)}));
    setEditingTagId(null); setEditingTagVal("");
    if (client) { try { await client.updateTag(id, {label:newLabel}); } catch(e) { setSyncSt("error"); setSyncErr(e.message); } }
    showToast("Тег перейменовано ✓");
  }

  async function deleteCustomTag(id) {
    const tag = customTags.find(t=>t.id===id);
    if (!tag) return;
    setCustomTags(prev => prev.filter(t=>t.id!==id));
    setForm(f => ({...f, tags: f.tags.filter(t=>t!==tag.label)}));
    if (client) { try { await client.removeTag(id); } catch(e) { setSyncSt("error"); setSyncErr(e.message); } }
    showToast(`Тег "${tag.label}" видалено`);
  }

  async function changeTagColor(id, color) {
    setCustomTags(prev => prev.map(t => t.id===id ? {...t, color} : t));
    if (client) { try { await client.updateTag(id, {color}); } catch(e) { setSyncSt("error"); setSyncErr(e.message); } }
  }

  // ── Form tag toggle ───────────────────────────────────────────────────────────
  function toggleTag(label) {
    setForm(f => ({
      ...f,
      tags: f.tags.includes(label) ? f.tags.filter(t=>t!==label) : [...f.tags, label]
    }));
  }

  // ── Expenses CRUD ─────────────────────────────────────────────────────────────
  async function saveExpense() {
    if (!form.amount||isNaN(form.amount)||Number(form.amount)<=0) { showToast("Введіть коректну суму","err"); return; }
    if (!form.description.trim()) { showToast("Додайте опис","err"); return; }

    const amount = Number(form.amount);
    showToast("Завантажую курс…","ok");
    const usdRate  = await fetchUsdRate(form.date);   // UAH per 1 USD
    const amountUsd = usdRate ? +(amount * usdRate).toFixed(2) : null;
    const payload = {...form, amount, usdRate, amountUsd};
    const dbPayload = {amount:payload.amount, description:payload.description, tags:payload.tags, date:payload.date, usd_rate:usdRate, amount_usd:amountUsd};

    if (editId!==null) {
      setExpenses(p=>p.map(e=>e.id===editId?{...payload,id:editId}:e));
      if(client){setSyncSt("syncing");try{await client.update(editId,dbPayload);setSyncSt("ok");}catch(e){setSyncSt("error");setSyncErr(e.message);}}
      showToast("Оновлено ✓"); setEditId(null);
    } else {
      const row={...payload,id:uid()};
      setExpenses(p=>[row,...p]);
      if(client){setSyncSt("syncing");try{await client.insert({...dbPayload,id:row.id});setSyncSt("ok");}catch(e){setSyncSt("error");setSyncErr(e.message);}}
      showToast("Додано ✓");
    }
    setForm(emptyForm()); setView("list");
  }

  async function deleteExpense(id) {
    setExpenses(p=>p.filter(e=>e.id!==id));
    if(client){setSyncSt("syncing");try{await client.remove(id);setSyncSt("ok");}catch(e){setSyncSt("error");setSyncErr(e.message);}}
    showToast("Видалено");
  }

  // ── Supabase settings ─────────────────────────────────────────────────────────
  async function testConn() {
    if(!draft.url||!draft.key){showToast("Заповніть URL та ключ","err");return;}
    setSyncSt("syncing");
    try {
      const cl = makeSupabase(draft.url,draft.key);
      await Promise.all([cl.getAll(), cl.getTags()]);
      setSyncSt("ok"); setSyncErr(""); showToast("З'єднання успішне ✓");
    }
    catch(e) { setSyncSt("error"); setSyncErr(e.message); showToast("Помилка з'єднання","err"); }
  }
  function saveCfg() {
    const c={url:draft.url.trim(),key:draft.key.trim()};
    setCfg(c); localStorage.setItem(LS_SB,JSON.stringify(c)); showToast("Налаштування збережено");
  }

  // ── CSV export ────────────────────────────────────────────────────────────────
  function exportCSV() {
    const rows=[["Дата","Опис","Сума (₴)","Курс USD","Сума (USD)","Теги"]];
    filtered.forEach(e=>rows.push([e.date,`"${e.description}"`,e.amount,e.usdRate??"",(e.amountUsd??""),e.tags.join(";")]));
    const blob=new Blob(["\uFEFF"+rows.map(r=>r.join(",")).join("\n")],{type:"text/csv;charset=utf-8;"});
    const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="витрати.csv"; a.click();
    showToast("CSV експортовано ✓");
  }

  // ── Derived data ──────────────────────────────────────────────────────────────
  const filtered = useMemo(()=>expenses
          .filter(e=>filterTag==="all"||e.tags.includes(filterTag))
          .filter(e=>e.description.toLowerCase().includes(search.toLowerCase()))
          .sort((a,b)=>new Date(b.date)-new Date(a.date))
      ,[expenses,filterTag,search]);

  const totalAll      = expenses.reduce((s,e)=>s+e.amount,0);
  const totalFiltered = filtered.reduce((s,e)=>s+e.amount,0);
  const totalUsd      = expenses.filter(e=>e.amountUsd!=null).reduce((s,e)=>s+(e.amountUsd||0),0);
  const totalUsdFiltered = filtered.filter(e=>e.amountUsd!=null).reduce((s,e)=>s+(e.amountUsd||0),0);

  const byTag = useMemo(()=>{
    const m={}; expenses.forEach(e=>e.tags.forEach(t=>{m[t]=(m[t]||0)+e.amount;}));
    return Object.entries(m).sort((a,b)=>b[1]-a[1]);
  },[expenses]);

  const byMonth = useMemo(()=>{
    const m={}; expenses.forEach(e=>{const mo=e.date.slice(0,7);m[mo]=(m[mo]||0)+e.amount;});
    return Object.entries(m).sort().reverse();
  },[expenses]);

  const allUsedTags = useMemo(()=>{
    const s=new Set(); expenses.forEach(e=>e.tags.forEach(t=>s.add(t))); return [...s];
  },[expenses]);

  // All available tags for the form (presets + saved custom)
  const allFormTags = [...PRESET_TAGS, ...customTags.map(t=>t.label)];

  const dotColor = {idle:"#444",syncing:"#E8FF3D",ok:"#4ECDC4",error:"#FF6B6B"}[syncSt];
  const dotLabel = {idle:"Хмара не підключена",syncing:"Синхронізація...",ok:"Синхронізовано ✓",error:"Помилка синхронізації"}[syncSt];

  function goTo(v) {
    setView(v);
    if (v==="add" && editId===null) setForm(emptyForm());
    if (v!=="add") setEditId(null);
  }

  // ── Render ────────────────────────────────────────────────────────────────────
  return (
      <div style={S.root}>
        <style>{css}</style>

        {/* Header */}
        <div style={S.header}>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <div style={S.mark}>₴</div>
            <span style={S.logoTxt}>ТРЕКЕР</span>
          </div>
          <div style={{textAlign:"right"}}>
            <div style={S.bigAmt}>{totalAll.toLocaleString("uk-UA")} ₴</div>
            <div style={{fontSize:11,color:"#555",fontFamily:"'JetBrains Mono',monospace",marginBottom:2}}>{fmtUSD(totalUsd>0?+totalUsd.toFixed(2):null)}</div>
            <div style={{display:"flex",alignItems:"center",gap:5,justifyContent:"flex-end",marginTop:2}}>
              <div style={{width:6,height:6,borderRadius:"50%",background:dotColor,flexShrink:0,...(syncSt==="syncing"?{animation:"spin 1s linear infinite"}:{})}}/>
              <span style={{fontSize:10,color:"#444",letterSpacing:.5}}>{dotLabel}</span>
              {syncSt==="ok"&&<button onClick={syncDown} style={{fontSize:10,color:"#4ECDC4",cursor:"pointer",marginLeft:2}}>↻</button>}
            </div>
          </div>
        </div>

        {/* Nav */}
        <div style={S.nav}>
          {[["list","Витрати"],["add","＋ Додати"],["report","Звіт"],["settings","⚙"]].map(([v,l])=>(
              <button key={v} onClick={()=>goTo(v)} style={{...S.nb,...(view===v?S.nba:{})}}>{l}</button>
          ))}
        </div>

        {syncSt==="error"&&(
            <div style={S.errBar}>⚠ {syncErr.slice(0,90)} — <button onClick={()=>setView("settings")} style={{color:"#E8FF3D",textDecoration:"underline",cursor:"pointer",fontSize:11}}>Налаштування</button></div>
        )}

        <div style={S.content}>

          {/* ════ LIST ════ */}
          {view==="list"&&(
              <div style={{animation:"fadeIn .2s"}}>
                <div style={{display:"flex",gap:8,marginBottom:14,flexWrap:"wrap"}}>
                  <input placeholder="🔍 Пошук..." value={search} onChange={e=>setSearch(e.target.value)} style={{...S.inp,flex:1,minWidth:130}}/>
                  <select value={filterTag} onChange={e=>setFilterTag(e.target.value)} style={S.sel}>
                    <option value="all">Всі теги</option>
                    {allUsedTags.map(t=><option key={t} value={t}>{t}</option>)}
                  </select>
                  <button onClick={exportCSV} className="act" style={S.csvBtn}>↓ CSV</button>
                </div>

                {filtered.length===0
                    ? <div style={S.empty}>Витрат не знайдено</div>
                    : <>
                      <div style={{fontSize:11,color:"#444",letterSpacing:1,marginBottom:12}}>{filtered.length} записів · {totalFiltered.toLocaleString("uk-UA")} ₴ · {fmtUSD(totalUsdFiltered>0?+totalUsdFiltered.toFixed(2):null)}</div>
                      {filtered.map(e=>(
                          <div key={e.id} className="erow" style={S.row}>
                            <div style={{flex:1,minWidth:0}}>
                              <div style={{fontSize:14,fontWeight:600,marginBottom:5,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{e.description}</div>
                              <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:5}}>
                                <span style={{fontSize:11,color:"#444",fontFamily:"'JetBrains Mono',monospace"}}>{fmtDate(e.date)}</span>
                                {e.tags.map(t=><Tag key={t} label={t} customTags={customTags}/>)}
                              </div>
                            </div>
                            <div style={{textAlign:"right",flexShrink:0}}>
                              <div style={{fontSize:15,fontWeight:700,fontFamily:"'JetBrains Mono',monospace",color:"#E8FF3D",marginBottom:2}}>{e.amount.toLocaleString("uk-UA")} ₴</div>
                              <div style={{fontSize:11,color:"#555",fontFamily:"'JetBrains Mono',monospace",marginBottom:5}}>{fmtUSD(e.amountUsd)}</div>
                              <div style={{display:"flex",gap:4,justifyContent:"flex-end"}}>
                                <button onClick={()=>{setForm({...e,amount:String(e.amount)});setEditId(e.id);setView("add");}} className="act" style={{fontSize:13,opacity:.5}}>✏️</button>
                                <button onClick={()=>deleteExpense(e.id)} className="act" style={{fontSize:13,opacity:.5}}>🗑</button>
                              </div>
                            </div>
                          </div>
                      ))}
                    </>
                }
              </div>
          )}

          {/* ════ ADD / EDIT ════ */}
          {view==="add"&&(
              <div style={{animation:"slideIn .25s ease",maxWidth:520}}>
                <div style={{fontSize:20,fontWeight:800,letterSpacing:1,marginBottom:24,color:"#E8FF3D"}}>{editId!==null?"Редагування":"Нова витрата"}</div>

                <Field label="Сума (₴)">
                  <input type="number" placeholder="0.00" value={form.amount} onChange={e=>setForm(f=>({...f,amount:e.target.value}))} style={{...S.inp,color:"#E8FF3D",fontSize:22,fontWeight:700,fontFamily:"'JetBrains Mono',monospace"}}/>
                  <div style={{fontSize:10,color:"#444",marginTop:5,letterSpacing:.3}}>Курс USD · ПриватБанк буде завантажено автоматично для вибраної дати</div>
                </Field>

                <Field label="Опис">
                  <input placeholder="На що витратили?" value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))} style={S.inp}/>
                </Field>

                <Field label="Дата">
                  <input type="date" value={form.date} onChange={e=>setForm(f=>({...f,date:e.target.value}))} style={S.inp}/>
                </Field>

                <Field label="Теги">
                  {/* All tags (presets + custom) as toggleable pills */}
                  <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:12}}>
                    {allFormTags.map(label=>{
                      const c = getTagColor(label, customTags);
                      const active = form.tags.includes(label);
                      return (
                          <button key={label} onClick={()=>toggleTag(label)} style={{
                            padding:"5px 11px",borderRadius:20,border:"1px solid",fontSize:11,
                            fontFamily:"'Syne',sans-serif",fontWeight:600,cursor:"pointer",transition:"all .15s",
                            ...(active?{background:c+"33",borderColor:c,color:c}:{background:"#141414",borderColor:"#2a2a2a",color:"#555"})
                          }}>{label}</button>
                      );
                    })}
                  </div>

                  {/* Create new custom tag inline */}
                  <div style={{display:"flex",gap:8,alignItems:"center"}}>
                    <input
                        placeholder="Новий тег..."
                        value={newTagInput}
                        onChange={e=>setNewTagInput(e.target.value)}
                        onKeyDown={e=>e.key==="Enter"&&addCustomTag()}
                        style={{...S.inp,flex:1,fontSize:13}}
                    />
                    <button onClick={addCustomTag} style={S.addTagBtn}>＋ Зберегти</button>
                  </div>
                  <div style={{fontSize:10,color:"#444",marginTop:6,letterSpacing:.3}}>Нові теги зберігаються і доступні у всіх витратах · Керування у ⚙</div>

                  {/* Selected tags preview */}
                  {form.tags.length>0&&(
                      <div style={{display:"flex",flexWrap:"wrap",gap:5,marginTop:10}}>
                        {form.tags.map(t=><Tag key={t} label={t} customTags={customTags} onRemove={()=>toggleTag(t)}/>)}
                      </div>
                  )}
                </Field>

                <button onClick={saveExpense} style={S.saveBtn}>{editId!==null?"Зберегти зміни":"Додати витрату"}</button>
                {editId!==null&&(
                    <button onClick={()=>{setEditId(null);setForm(emptyForm());setView("list");}}
                            style={{...S.saveBtn,background:"transparent",border:"1px solid #2a2a2a",color:"#555",marginTop:8}}>
                      Скасувати
                    </button>
                )}
              </div>
          )}

          {/* ════ REPORT ════ */}
          {view==="report"&&(
              <div style={{animation:"fadeIn .2s"}}>
                <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10,marginBottom:26}}>
                  {[
                    ["Всього ₴", totalAll.toLocaleString("uk-UA")+" ₴"],
                    ["Всього USD", fmtUSD(totalUsd>0?+totalUsd.toFixed(2):null)],
                    ["Середня", expenses.length?Math.round(totalAll/expenses.length).toLocaleString("uk-UA")+" ₴":"—"],
                  ].map(([l,v])=>(
                      <div key={l} style={{background:"#141414",borderRadius:10,padding:"14px 12px",border:"1px solid #1e1e1e"}}>
                        <div style={{fontSize:10,color:"#444",letterSpacing:2,marginBottom:5,fontWeight:700}}>{l}</div>
                        <div style={{fontSize:17,fontWeight:700,fontFamily:"'JetBrains Mono',monospace",color:"#E8FF3D"}}>{v}</div>
                      </div>
                  ))}
                </div>

                <Section title="По тегах">
                  {byTag.length===0?<div style={S.empty}>Немає даних</div>:byTag.map(([tag,amt])=>{
                    const pct=Math.round((amt/totalAll)*100);
                    const c=getTagColor(tag,customTags);
                    return (
                        <div key={tag} style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
                          <div style={{minWidth:145,display:"flex",alignItems:"center",gap:7}}>
                            <Tag label={tag} customTags={customTags}/>
                            <span style={{fontSize:11,color:"#444",fontFamily:"'JetBrains Mono',monospace"}}>{pct}%</span>
                          </div>
                          <div style={{flex:1,height:4,background:"#1e1e1e",borderRadius:4,overflow:"hidden"}}>
                            <div style={{height:"100%",borderRadius:4,width:`${pct}%`,background:c,transition:"width .4s"}}/>
                          </div>
                          <span style={{fontSize:12,fontFamily:"'JetBrains Mono',monospace",color:"#888",minWidth:75,textAlign:"right"}}>{amt.toLocaleString("uk-UA")} ₴</span>
                        </div>
                    );
                  })}
                </Section>

                <Section title="По місяцях">
                  {byMonth.map(([m,amt])=>(
                      <div key={m} style={{display:"flex",justifyContent:"space-between",marginBottom:10}}>
                        <span style={{fontSize:13,fontFamily:"'JetBrains Mono',monospace",color:"#888"}}>{m}</span>
                        <span style={{fontSize:13,fontFamily:"'JetBrains Mono',monospace",color:"#f0f0f0"}}>{amt.toLocaleString("uk-UA")} ₴</span>
                      </div>
                  ))}
                </Section>

                <button onClick={exportCSV} style={{...S.saveBtn,background:"#141414",border:"1px solid #2a2a2a",color:"#E8FF3D"}}>↓ Експорт CSV</button>
              </div>
          )}

          {/* ════ SETTINGS ════ */}
          {view==="settings"&&(
              <div style={{animation:"fadeIn .2s",maxWidth:500}}>

                {/* ── Custom Tags Manager ── */}
                <div style={{fontSize:17,fontWeight:800,letterSpacing:1,marginBottom:18,color:"#E8FF3D"}}>Мої теги</div>

                {customTags.length===0
                    ? <div style={{fontSize:13,color:"#444",marginBottom:20}}>Поки немає власних тегів. Додайте їх у формі витрати.</div>
                    : (
                        <div style={{marginBottom:24}}>
                          {customTags.map(tag=>(
                              <div key={tag.id} style={{display:"flex",alignItems:"center",gap:8,padding:"10px 12px",background:"#141414",borderRadius:10,marginBottom:6,border:"1px solid #1e1e1e"}}>

                                {/* Color picker dot */}
                                <div style={{position:"relative",flexShrink:0}}>
                                  <div style={{width:14,height:14,borderRadius:"50%",background:tag.color,cursor:"pointer",border:"2px solid #333"}}
                                       onClick={()=>{}} title="Колір"/>
                                  <select
                                      value={tag.color}
                                      onChange={e=>changeTagColor(tag.id,e.target.value)}
                                      style={{position:"absolute",inset:0,opacity:0,cursor:"pointer",width:"100%",height:"100%"}}>
                                    {CUSTOM_COLORS.map(c=><option key={c} value={c}>{c}</option>)}
                                  </select>
                                </div>

                                {/* Label / inline editor */}
                                {editingTagId===tag.id
                                    ? (
                                        <input
                                            autoFocus
                                            value={editingTagVal}
                                            onChange={e=>setEditingTagVal(e.target.value)}
                                            onKeyDown={e=>{ if(e.key==="Enter") saveEditTag(tag.id); if(e.key==="Escape"){setEditingTagId(null);} }}
                                            style={{...S.inp,flex:1,fontSize:13,padding:"5px 10px"}}
                                        />
                                    ) : (
                                        <span style={{flex:1,fontSize:13,color:tag.color,fontWeight:600}}>{tag.label}</span>
                                    )
                                }

                                {/* Actions */}
                                {editingTagId===tag.id
                                    ? <>
                                      <button onClick={()=>saveEditTag(tag.id)} style={{...S.iconAction,color:"#4ECDC4"}}>✓</button>
                                      <button onClick={()=>setEditingTagId(null)} style={{...S.iconAction,color:"#666"}}>✕</button>
                                    </>
                                    : <>
                                      <button onClick={()=>startEditTag(tag)} className="act" style={{...S.iconAction,color:"#888"}} title="Перейменувати">✏️</button>
                                      <button onClick={()=>deleteCustomTag(tag.id)} className="act" style={{...S.iconAction,color:"#FF6B6B66"}} title="Видалити">🗑</button>
                                    </>
                                }
                              </div>
                          ))}
                          <div style={{fontSize:10,color:"#444",letterSpacing:.3,marginTop:8}}>Натисніть на кольоровий круг, щоб змінити колір · ✏️ щоб перейменувати</div>
                        </div>
                    )
                }

                <div style={{height:1,background:"#1a1a1a",marginBottom:24}}/>

                {/* ── Supabase ── */}
                <div style={{fontSize:17,fontWeight:800,letterSpacing:1,marginBottom:6,color:"#E8FF3D"}}>Supabase</div>
                <p style={{fontSize:13,color:"#555",marginBottom:20,lineHeight:1.7}}>Синхронізація між всіма пристроями. Безкоштовний план достатній.</p>

                <div style={{background:"#0d1a0d",border:"1px solid #1a3a1a",borderRadius:10,padding:16,marginBottom:20}}>
                  <div style={{fontSize:10,letterSpacing:2,color:"#4ECDC4",fontWeight:700,marginBottom:10}}>ЯК ПІДКЛЮЧИТИ</div>
                  <ol style={{paddingLeft:18,color:"#888",fontSize:12,lineHeight:2.1}}>
                    <li>Зареєструйтесь на <a href="https://supabase.com" target="_blank" rel="noreferrer" style={{color:"#4ECDC4"}}>supabase.com</a></li>
                    <li>Створіть новий проєкт</li>
                    <li>Відкрийте <b style={{color:"#ccc"}}>SQL Editor</b> і виконайте SQL нижче</li>
                    <li>Скопіюйте <b style={{color:"#ccc"}}>Project URL</b> та <b style={{color:"#ccc"}}>anon key</b> з Settings → API</li>
                  </ol>
                  <div style={{marginTop:12,background:"#070f07",borderRadius:8,padding:12,fontFamily:"'JetBrains Mono',monospace",fontSize:11,color:"#96CEB4",lineHeight:1.9,whiteSpace:"pre-wrap"}}>
                    {`create table expenses (
                                              id text primary key,
                                              amount numeric not null,
                                              description text,
                                              tags text[],
                                              date date,
                                              usd_rate numeric,
                                              amount_usd numeric,
                                              created_at timestamptz default now()
                      );
                    alter table expenses enable row level security;
                    create policy "public access" on expenses
  for all using (true) with check (true);

                    create table custom_tags (
                                               id text primary key,
                                               label text not null,
                                               color text default '#C8C8FF',
                                               created_at timestamptz default now()
                    );
                    alter table custom_tags enable row level security;
                    create policy "public access" on custom_tags
  for all using (true) with check (true);`}
                  </div>
                </div>

                <Field label="Project URL">
                  <input placeholder="https://xxxx.supabase.co" value={draft.url} onChange={e=>setDraft(d=>({...d,url:e.target.value}))} style={S.inp}/>
                </Field>
                <Field label="Anon Key">
                  <input type="password" placeholder="eyJhbGciOiJIUzI1NiIs..." value={draft.key} onChange={e=>setDraft(d=>({...d,key:e.target.value}))} style={S.inp}/>
                </Field>

                <div style={{display:"flex",gap:10,marginTop:4}}>
                  <button onClick={testConn} style={{...S.saveBtn,background:"#141414",border:"1px solid #2a2a2a",color:"#4ECDC4",flex:1,marginTop:0}}>Перевірити</button>
                  <button onClick={saveCfg}  style={{...S.saveBtn,flex:1,marginTop:0}}>Зберегти</button>
                </div>

                {cfg.url&&(
                    <div style={{marginTop:14,padding:"10px 14px",borderRadius:8,background:"#141414",border:"1px solid #1e1e1e",display:"flex",alignItems:"center",gap:8}}>
                      <div style={{width:7,height:7,borderRadius:"50%",background:dotColor,flexShrink:0}}/>
                      <span style={{fontSize:12,color:"#888"}}>{dotLabel}</span>
                      {syncSt==="ok"&&<button onClick={syncDown} style={{marginLeft:"auto",fontSize:11,color:"#4ECDC4",cursor:"pointer"}}>↻ Синх</button>}
                    </div>
                )}
                {cfg.url&&(
                    <button onClick={()=>{setCfg({url:"",key:""});setDraft({url:"",key:""});localStorage.removeItem(LS_SB);setSyncSt("idle");showToast("Від'єднано");}}
                            style={{marginTop:12,fontSize:12,color:"#FF6B6B",opacity:.5,cursor:"pointer",padding:4,display:"block"}}>
                      Від'єднати Supabase
                    </button>
                )}
              </div>
          )}
        </div>

        {/* Toast */}
        {toast&&(
            <div style={{...S.toast,...(toast.type==="err"?{background:"#FF6B6B",boxShadow:"0 4px 20px rgba(255,107,107,.3)"}:{})}}>
              {toast.msg}
            </div>
        )}
      </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const css = `
@import url('https://fonts.googleapis.com/css2?family=Syne:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
::-webkit-scrollbar{width:4px}::-webkit-scrollbar-thumb{background:#222;border-radius:4px}
input,select{outline:none}button{cursor:pointer;border:none;background:none}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes slideIn{from{transform:translateY(40px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes toastIn{from{transform:translateX(110%)}to{transform:translateX(0)}}
@keyframes spin{to{transform:rotate(360deg)}}
.erow:hover{background:#1a1a1a!important}
.act:hover{opacity:.4!important}
`;

const S = {
  root:{minHeight:"100vh",background:"#0d0d0d",color:"#f0f0f0",fontFamily:"'Syne',sans-serif",display:"flex",flexDirection:"column"},
  header:{padding:"18px 22px 14px",borderBottom:"1px solid #181818",display:"flex",alignItems:"center",justifyContent:"space-between"},
  mark:{width:34,height:34,background:"#E8FF3D",color:"#0d0d0d",borderRadius:8,display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:17},
  logoTxt:{fontSize:16,fontWeight:800,letterSpacing:4,color:"#E8FF3D"},
  bigAmt:{fontSize:20,fontWeight:700,fontFamily:"'JetBrains Mono',monospace",color:"#E8FF3D"},
  nav:{display:"flex",padding:"0 18px",borderBottom:"1px solid #181818",gap:2},
  nb:{padding:"13px 16px",fontSize:12,fontFamily:"'Syne',sans-serif",fontWeight:600,letterSpacing:1,color:"#444",borderBottom:"2px solid transparent",transition:"all .15s",cursor:"pointer"},
  nba:{color:"#E8FF3D",borderBottomColor:"#E8FF3D"},
  errBar:{background:"#180a0a",borderBottom:"1px solid #3a1010",padding:"8px 22px",fontSize:11,color:"#FF6B6B"},
  content:{flex:1,padding:"22px",maxWidth:720,width:"100%",alignSelf:"center",paddingBottom:60},
  row:{display:"flex",justifyContent:"space-between",alignItems:"flex-start",padding:"13px 15px",borderRadius:10,marginBottom:8,background:"#141414",transition:"background .15s",gap:12},
  inp:{width:"100%",background:"#141414",border:"1px solid #252525",borderRadius:8,padding:"10px 13px",color:"#f0f0f0",fontSize:14,fontFamily:"'Syne',sans-serif"},
  sel:{background:"#141414",border:"1px solid #252525",borderRadius:8,padding:"9px 10px",color:"#888",fontSize:12,fontFamily:"'Syne',sans-serif",cursor:"pointer"},
  csvBtn:{background:"#141414",border:"1px solid #252525",borderRadius:8,padding:"9px 13px",color:"#E8FF3D",fontSize:12,fontWeight:700,letterSpacing:1,fontFamily:"'Syne',sans-serif",transition:"opacity .15s"},
  addTagBtn:{background:"#1e1e1e",color:"#E8FF3D",border:"1px solid #333",borderRadius:8,padding:"0 14px",fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:12,cursor:"pointer",whiteSpace:"nowrap",height:40,transition:"opacity .15s"},
  saveBtn:{width:"100%",padding:"13px",background:"#E8FF3D",color:"#0d0d0d",borderRadius:10,fontSize:13,fontWeight:800,fontFamily:"'Syne',sans-serif",letterSpacing:1.5,cursor:"pointer",marginTop:6,display:"block",transition:"opacity .2s"},
  iconAction:{fontSize:15,padding:"3px 5px",cursor:"pointer",background:"none",border:"none",fontFamily:"inherit",fontWeight:700,transition:"opacity .15s"},
  empty:{textAlign:"center",color:"#333",fontSize:14,padding:"50px 0"},
  toast:{position:"fixed",bottom:22,right:22,background:"#E8FF3D",color:"#0d0d0d",padding:"10px 18px",borderRadius:8,fontWeight:700,fontSize:12,fontFamily:"'Syne',sans-serif",animation:"toastIn .25s ease",zIndex:999,boxShadow:"0 4px 20px rgba(232,255,61,.3)"},
};
