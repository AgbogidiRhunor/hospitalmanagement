/* ── Theme ── */
const ThemeKey = 'rhudesi_theme';
function applyTheme(t){
  document.documentElement.setAttribute('data-theme', t);
  const btn = document.getElementById('themeBtn');
  if(btn) btn.textContent = t === 'light' ? '🌙' : '☀️';
  localStorage.setItem(ThemeKey, t);
  document.body.style.background = t === 'light' ? '#f4f4f5' : '';
  if(t === 'light'){
    document.documentElement.style.setProperty('--bg','#f4f4f5');
    document.documentElement.style.setProperty('--bg-surface','#ffffff');
    document.documentElement.style.setProperty('--bg-elevated','#f0f0f3');
    document.documentElement.style.setProperty('--bg-hover','#e8e8ec');
    document.documentElement.style.setProperty('--bg-active','#dfdfe4');
    document.documentElement.style.setProperty('--border','rgba(0,0,0,0.08)');
    document.documentElement.style.setProperty('--border-strong','rgba(0,0,0,0.14)');
    document.documentElement.style.setProperty('--text','#111113');
    document.documentElement.style.setProperty('--text-2','#52525b');
    document.documentElement.style.setProperty('--text-muted','#a1a1aa');
    document.documentElement.style.setProperty('--shadow','0 2px 12px rgba(0,0,0,0.08)');
    document.documentElement.style.setProperty('--shadow-lg','0 8px 32px rgba(0,0,0,0.12)');
  } else {
    document.documentElement.style.setProperty('--bg','#111113');
    document.documentElement.style.setProperty('--bg-surface','#18181b');
    document.documentElement.style.setProperty('--bg-elevated','#212126');
    document.documentElement.style.setProperty('--bg-hover','#27272d');
    document.documentElement.style.setProperty('--bg-active','#2e2e36');
    document.documentElement.style.setProperty('--border','rgba(255,255,255,0.07)');
    document.documentElement.style.setProperty('--border-strong','rgba(255,255,255,0.13)');
    document.documentElement.style.setProperty('--text','#eeede6');
    document.documentElement.style.setProperty('--text-2','#a3a29c');
    document.documentElement.style.setProperty('--text-muted','#585753');
    document.documentElement.style.setProperty('--shadow','0 2px 12px rgba(0,0,0,0.45)');
    document.documentElement.style.setProperty('--shadow-lg','0 8px 32px rgba(0,0,0,0.55)');
  }
}
function toggleTheme(){
  applyTheme(document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark');
}
(function(){
  const saved = localStorage.getItem(ThemeKey);
  const preferred = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(saved || preferred);
})();

/* ── Sidebar ── */
function toggleSidebar(){ const sb=document.getElementById('sidebar'),ov=document.getElementById('sbOverlay'),o=sb.classList.toggle('open');ov.classList.toggle('open',o); }
function closeSidebar(){ document.getElementById('sidebar').classList.remove('open');document.getElementById('sbOverlay').classList.remove('open'); }

/* ── Core API ── */
const R = {
  csrf(){ return document.cookie.split(';').map(c=>c.trim()).find(c=>c.startsWith('csrftoken='))?.split('=')[1]||''; },
  async post(url, data={}, json=false){
    try{
      if(json){ const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-CSRFToken':R.csrf()},body:JSON.stringify(data)}); return await r.json(); }
      const fd=new FormData(); Object.entries(data).forEach(([k,v])=>{ if(Array.isArray(v))v.forEach(x=>fd.append(k,x)); else fd.append(k,String(v)); }); fd.append('csrfmiddlewaretoken',R.csrf());
      const r=await fetch(url,{method:'POST',body:fd}); return await r.json();
    }catch(e){ return {error:'Network error'}; }
  },
  modal(id,open=true){ const el=document.getElementById(id); if(el)el.classList.toggle('open',open); },
  toast(msg,type='info'){
    const ct=document.getElementById('toast-container');
    const t=document.createElement('div');
    const icons={ok:'✓',err:'✕',warn:'⚠',info:'ℹ'};
    t.className=`toast toast-${type==='info'?'':type}`.trim();

    const icon=document.createElement('div');
    icon.className='toast-icon';
    icon.textContent=icons[type]||'·';

    const span=document.createElement('span');
    span.textContent=msg;

    t.append(icon,span);
    ct.appendChild(t);
    requestAnimationFrame(()=>requestAnimationFrame(()=>t.classList.add('show')));
    setTimeout(()=>{ t.classList.remove('show'); setTimeout(()=>t.remove(),220); },3200);
  }
};
const C = { csrf:()=>R.csrf(), post:(u,d)=>R.post(u,d), modal:(id,open)=>R.modal(id,open), toggle:(id)=>{ const el=document.getElementById(id); if(el)el.classList.toggle('hidden'); }, toast:(msg,type)=>{ const m={ok:'ok',err:'err',warn:'warn'}; R.toast(msg,m[type]||'info'); } };

/* ── Tabs ── */
document.querySelectorAll('.tab[data-group]').forEach(tab=>{
  tab.addEventListener('click',()=>{
    const g=tab.dataset.group,t=tab.dataset.tab;
    document.querySelectorAll(`.tab[data-group="${g}"]`).forEach(x=>x.classList.remove('active'));
    document.querySelectorAll(`[data-panel="${g}"]`).forEach(x=>x.classList.remove('active'));
    tab.classList.add('active');
    const p=document.getElementById(t); if(p)p.classList.add('active');
  });
});

/* ── Escape closes modals ── */
document.addEventListener('keydown',e=>{ if(e.key==='Escape') document.querySelectorAll('.overlay.open').forEach(o=>o.classList.remove('open')); });
document.querySelectorAll('.overlay').forEach(o=>o.addEventListener('click',e=>{ if(e.target===o)o.classList.remove('open'); }));

/* ── Drug search ── */
function mkDrugSearch(inputId, dropId, onSelect) {
  const inp = document.getElementById(inputId), drop = document.getElementById(dropId);
  if (!inp || !drop) return;
  let tm;
  let controller;

  const doSearch = async () => {
    const q = inp.value.trim();

    controller?.abort();
    controller = new AbortController();

    try {
      const r = await fetch(
        `/records/api/drug-search/?q=${encodeURIComponent(q)}`,
        { signal: controller.signal },
      );
      const data = await r.json();

      drop.innerHTML = '';
      if (!data.results?.length) { drop.classList.remove('open'); return; }

      data.results.forEach(d => {
        const item = document.createElement('div');
        item.className = 'sd-item';

        const name = document.createElement('div');
        name.className = 'sd-name';
        name.textContent = d.name;
        if (d.strength) {
          const strength = document.createElement('span');
          strength.className = 'text-muted';
          strength.textContent = ` (${d.strength})`;
          name.appendChild(strength);
        }

        const sub = document.createElement('div');
        sub.className = 'sd-sub';
        sub.textContent = `₦${Number(d.price).toLocaleString()} · ${d.form || ''}${d.is_injection ? ' · 💉' : ''}`;

        item.append(name, sub);
        item.onclick = () => {
          onSelect(d);
          inp.value = '';
          drop.classList.remove('open');
        };
        drop.appendChild(item);
      });
      drop.classList.add('open');
    } catch (e) { /* aborted or network error — swallow, same as before */ }
  };

  inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(doSearch, 80); });
  inp.addEventListener('focus', doSearch);
  inp.addEventListener('click', () => { if (!inp.value.trim()) doSearch(); });
  document.addEventListener('click', e => {
    if (!inp.contains(e.target) && !drop.contains(e.target)) drop.classList.remove('open');
  });
  return { open: doSearch };
}

/* ── Lab test search ── */
function mkTestSearch(inputId, dropId, onSelect) {
  const inp = document.getElementById(inputId), drop = document.getElementById(dropId);
  if (!inp || !drop) return;
  let tm;
  let controller;

  const doSearch = async () => {
    const q = inp.value.trim();

    controller?.abort();
    controller = new AbortController();

    try {
      const r = await fetch(
        `/records/api/lab-test-search/?q=${encodeURIComponent(q)}`,
        { signal: controller.signal },
      );
      const data = await r.json();

      drop.innerHTML = '';
      if (!data.results?.length) { drop.classList.remove('open'); return; }

      data.results.forEach(t => {
        const item = document.createElement('div');
        item.className = 'sd-item';

        const name = document.createElement('div');
        name.className = 'sd-name';
        name.textContent = t.name;

        const sub = document.createElement('div');
        sub.className = 'sd-sub';
        sub.textContent = `${t.category || '—'} · ₦${Number(t.price).toLocaleString()}`;

        item.append(name, sub);
        item.onclick = () => {
          onSelect(t);
          inp.value = '';
          drop.classList.remove('open');
        };
        drop.appendChild(item);
      });
      drop.classList.add('open');
    } catch (e) { /* aborted or network error — swallow, same as before */ }
  };

  inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(doSearch, 80); });
  inp.addEventListener('focus', doSearch);
  inp.addEventListener('click', () => { if (!inp.value.trim()) doSearch(); });
  document.addEventListener('click', e => {
    if (!inp.contains(e.target) && !drop.contains(e.target)) drop.classList.remove('open');
  });
  return { open: doSearch };
}

/* ── Patient search ── */
function mkPatientSearch(inputId, dropId, onSelect) {
  const inp = document.getElementById(inputId);
  const drop = document.getElementById(dropId);
  if (!inp || !drop) return;

  let tm;
  let controller;

  inp.addEventListener('input', () => {
    clearTimeout(tm);
    tm = setTimeout(async () => {
      const q = inp.value.trim();
      if (!q) { drop.classList.remove('open'); return; }

      controller?.abort();
      controller = new AbortController();

      try {
        const r = await fetch(
          `/api/search-patient/?q=${encodeURIComponent(q)}`,
          { signal: controller.signal },
        );
        const data = await r.json();

        drop.innerHTML = '';
        if (!data.results?.length) { drop.classList.remove('open'); return; }

        data.results.forEach(p => {
          const item = document.createElement('div');
          item.className = 'sd-item';

          const name = document.createElement('div');
          name.className = 'sd-name';
          name.textContent = p.name;

          const sub = document.createElement('div');
          sub.className = 'sd-sub';
          sub.textContent = '@' + p.username;

          item.append(name, sub);
          item.onclick = () => {
            onSelect(p);
            inp.value = p.name;
            drop.classList.remove('open');
          };
          drop.appendChild(item);
        });

        drop.classList.add('open');
      } catch (e) { /* aborted or network error — swallow, same as before */ }
    }, 120);
  });

  document.addEventListener('click', e => {
    if (!inp.contains(e.target) && !drop.contains(e.target)) {
      drop.classList.remove('open');
    }
  });
}

/* ── Doctor search ── */
function mkDoctorSearch(inputId, dropId, onSelect, getDtype, getSpec) {
  const inp  = document.getElementById(inputId);
  const drop = document.getElementById(dropId);
  if (!inp || !drop) return;

  let tm, seq = 0, controller = null;
  const close = () => drop.classList.remove('open');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const showError = msg => {
    drop.innerHTML = `<div class="sd-item sd-error">${esc(msg)}</div>`;
    drop.classList.add('open');
  };

  const doSearch = async () => {
    const q     = inp.value.trim();
    const dtype = typeof getDtype === 'function' ? getDtype() : (getDtype || '');
    const spec  = typeof getSpec  === 'function' ? getSpec()  : (getSpec  || '');

    const mySeq = ++seq;
    controller?.abort();
    controller = new AbortController();

    try {
      const url = `/api/search-doctors/?q=${encodeURIComponent(q)}`
                + `&type=${encodeURIComponent(dtype)}`
                + `&specialization=${encodeURIComponent(spec)}`;

      const r = await fetch(url, {
        signal: controller.signal,
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (mySeq !== seq) return;                        // stale response

      // @login_required redirects → 200 + HTML (not JSON). Detect & report.
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        showError('Session expired — please refresh the page');
        return;
      }
      if (!r.ok) {
        showError(`Search failed (HTTP ${r.status})`);
        return;
      }

      const data = await r.json();
      if (mySeq !== seq) return;

      const results = Array.isArray(data?.results) ? data.results : [];
      drop.innerHTML = '';
      if (!results.length) { close(); return; }

      const frag = document.createDocumentFragment();
      for (const d of results) {
        const item = document.createElement('div');
        item.className = 'sd-item';
        const dot = d.available
          ? '<span class="text-teal">●</span>'
          : '<span class="text-muted">○</span>';
        item.innerHTML =
          `<div class="sd-name">${dot} ${esc(d.name)}</div>` +
          `<div class="sd-sub">${esc(d.specialization || d.type || 'General')}` +
          `${d.room ? ' · ' + esc(d.room) : ''}</div>`;
        item.addEventListener('click', () => {
          if (typeof onSelect === 'function') onSelect(d);
          inp.value = d.name ?? '';
          close();
        });
        frag.appendChild(item);
      }
      drop.appendChild(frag);
      drop.classList.add('open');

    } catch (e) {
      if (e.name === 'AbortError') return;
      console.error('[mkDoctorSearch]', e);
      showError('Search failed');
    }
  };

  inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(doSearch, 120); });
  inp.addEventListener('focus', doSearch);

  const onDocClick = e => {
    if (!inp.contains(e.target) && !drop.contains(e.target)) close();
  };
  document.addEventListener('click', onDocClick);

  return {
    refresh: doSearch,
    destroy() { document.removeEventListener('click', onDocClick); controller?.abort(); }
  };
}

/* ── Bed loader ── */
async function loadBeds(wardElId, gridId, hiddenId, calcFn){
  const w = document.getElementById(wardElId)?.value;

  if(!w){
    document.getElementById(gridId).innerHTML =
      '<span class="text-xs text-muted">Select a ward first</span>';
    return;
  }

  try{
    const r = await fetch('/records/api/ward-occupancy/', {
      credentials: 'same-origin'
    });

    const data = await r.json();

    const wd = data[w];

    if(!wd){
      document.getElementById(gridId).innerHTML =
        '<span class="text-xs text-red">Ward data not found</span>';
      return;
    }

    const grid = document.getElementById(gridId);
    grid.innerHTML = '';

    for(let b=1; b<=wd.capacity; b++){
      const taken = wd.occupied.includes(b);
      const d = document.createElement('div');

      d.className = 'bed' + (taken ? ' bed-taken' : '');
      d.innerHTML = `<span>🛏</span><span>Bed ${b}</span>`;

      if(!taken){
        d.onclick = () => {
          grid.querySelectorAll('.bed').forEach(x =>
            x.classList.remove('bed-selected')
          );
          d.classList.add('bed-selected');
          document.getElementById(hiddenId).value = b;
          if(calcFn) calcFn();
        };
      }

      grid.appendChild(d);
    }

  }catch(e){
    console.error(e);
    R.toast('Could not load bed data','err');
  }
}

/* ── Availability toggle ── */
async function toggleField(field,cb){
  const r=await R.post('/api/toggle-availability/',{field});
  if(r.status==='ok'){ if(cb)cb.checked=r.value; }
  else{ R.toast('Could not update','err'); if(cb)cb.checked=!cb.checked; }
}
