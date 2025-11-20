document.addEventListener('DOMContentLoaded', () => {
  /* ==================================================================
     1. GLOBAL VARIABLES
     ================================================================== */
  let CURRENT_CLIENT_ID = null; 
  // Define all arrays to avoid "undefined" errors
  let localConsignors = [], localConsignees = [], localLrs = [], localInvoices = [], localExpenses = [], localVehicles = [], localTrips = [];
  let currentlyEditingCgorId = null, currentlyEditingCgeeId = null;
  let editingFleetId = null, editingTripId = null;

  /* ==================================================================
     2. UTILITY FUNCTIONS
     ================================================================== */
  const qs = (sel, el = document) => el.querySelector(sel);
  const qsa = (sel, el = document) => [...el.querySelectorAll(sel)];
  const fmt = n => (isNaN(+n) ? 0 : +n).toFixed(2);
  const today = () => new Date().toISOString().slice(0, 10);
  const uid = (p = 'ID') => `${p}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  
  const fmtDate = (isoDate) => {
    if (!isoDate || isoDate.length < 10) return '';
    const [y, m, d] = isoDate.split('-');
    return `${d}-${m}-${y}`;
  };

  // Safe Toast Notification
  window.toast = function(msg, type = 'success') {
    const container = qs('#toast-container');
    if (!container) { alert(msg); return; } // Fallback if toast container missing
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = `<span>${type === 'success' ? '✅' : '❌'}</span><span>${msg}</span>`;
    container.appendChild(t);
    setTimeout(() => {
      t.style.animation = 'toast-out 0.5s forwards';
      t.addEventListener('animationend', () => t.remove());
    }, 3000);
  };

  window.copyText = (text) => {
    navigator.clipboard.writeText(text).then(() => toast(`Copied: ${text}`)).catch(() => toast('Copy failed', 'error'));
  };

  /* ==================================================================
     3. CORE APP LOGIC (Startup, Auth, Nav)
     ================================================================== */
  
  // Auto-detect Client ID from URL (Crash Prevention)
  const urlParams = new URLSearchParams(window.location.search);
  const urlClientId = urlParams.get('client') ? urlParams.get('client').trim() : null;
  if(urlClientId) window.APP_CLIENT_ID = urlClientId; // Force global set

  if(qs('#year')) qs('#year').textContent = new Date().getFullYear();

  // Login Handler
  if(qs('#login-form')) {
      qs('#login-form').addEventListener('submit', async e => {
        e.preventDefault();
        const btn = qs('#login-form button');
        btn.disabled = true; btn.textContent = 'Logging in...';
        try {
          await auth.signInWithEmailAndPassword(qs('#login-username').value.trim(), qs('#login-password').value.trim());
        } catch (error) {
          toast("Login failed: " + error.message, "error");
          btn.disabled = false; btn.textContent = 'Login';
        }
      });
  }
  
  if(qs('#btn-logout')) qs('#btn-logout').addEventListener('click', () => auth.signOut().then(() => location.reload()));

  // Navigation System
  const contentPages = {
    dashboard: qs('#page-dashboard'), lr: qs('#page-lr'), trips: qs('#page-trips'),
    invoice: qs('#page-invoice'), masters: qs('#page-masters'), reports: qs('#page-reports'),
    settings: qs('#page-settings'), expenses: qs('#page-expenses'), fleet: qs('#page-fleet'), drivers: qs('#page-drivers')
  };
  
  function setNav(name) {
    Object.entries(contentPages).forEach(([k, sec]) => {
        if(sec) sec.classList.toggle('hidden', k !== name);
    });
    qsa('.nav-btn').forEach(b => b.classList.remove('active'));
    qsa(`[data-nav="${name}"]`).forEach(b => b.classList.add('active'));
    
    if(name === 'trips') loadAllTrips();
  }
  window.setNav = setNav; // Expose for HTML buttons

  qsa('.nav-btn').forEach(btn => btn.addEventListener('click', () => {
    setNav(btn.getAttribute('data-nav'));
    if(qs('#mobile-drawer')) qs('#mobile-drawer').classList.add('hidden'); 
  }));
  
  if(qs('#btn-open-drawer')) qs('#btn-open-drawer').onclick = () => qs('#mobile-drawer').classList.remove('hidden');
  qsa('[data-close]').forEach(el => el.onclick = () => qs('#mobile-drawer').classList.add('hidden'));

  /* ---------- AUTH STATE OBSERVER ---------- */
/* REPLACE THE auth.onAuthStateChanged BLOCK WITH THIS DEBUG VERSION */
  auth.onAuthStateChanged(user => {
    if (user) {
      const urlClientId = window.APP_CLIENT_ID;
      
      // 1. Check URL ID
      if (!urlClientId) { 
          alert("DEBUG ERROR: The System cannot find a Client ID in the URL.");
          auth.signOut(); return; 
      }

      db.collection('users').doc(user.uid).get().then(doc => {
        // 2. Check User Profile
        if (!doc.exists) { 
            alert(`DEBUG ERROR: User Profile Missing!\n\nGo to Firestore 'users' collection.\nCreate document ID: ${user.uid}`);
            auth.signOut(); return; 
        }

        const dbData = doc.data();
        const dbClientId = dbData.clientId ? dbData.clientId.trim() : "UNDEFINED";

        // 3. Compare and Alert Mismatch
        if (dbClientId === urlClientId) {
          // SUCCESS!
          CURRENT_CLIENT_ID = window.CURRENT_CLIENT_ID = urlClientId;
          qs('#splash-screen').classList.add('hidden'); 
          qs('#login-screen').classList.add('hidden'); 
          qs('#app-shell').classList.remove('hidden');
          qs('#current-user').textContent = `User: ${user.email}`; 
          setNav('dashboard'); fillCompanySettings(); loadAllClientData();
        } else {
          // FAILURE - SHOW WHY
          alert(`LOGIN FAILED - MISMATCH FOUND!\n\nURL ID: '${urlClientId}'\nDatabase ID: '${dbClientId}'\n\n(Please make them match exactly in Firestore)`);
          auth.signOut();
        }
      }).catch(e => { alert("Auth Error: " + e.message); auth.signOut(); });
    } else {
        qs('#splash-screen').classList.add('hidden'); 
        qs('#login-screen').classList.remove('hidden'); 
        qs('#app-shell').classList.add('hidden');
        if (qs('#login-form button')) { qs('#login-form button').disabled = false; qs('#login-form button').textContent = 'Login'; }
    }
  });

  /* ==================================================================
     4. DATA LOADERS & HELPERS (Defined as functions to allow hoisting)
     ================================================================== */
  
  async function loadAllClientData() {
    if (!CURRENT_CLIENT_ID) return;
    console.log("Loading Data...");
    await Promise.all([loadMasters(), loadTxn(), loadExp(), loadFleet(), loadAllTrips()]);
    renderLRReport(); renderInvoiceReport(); buildInvoiceLRList(); refreshKPIs();
  }

  async function loadMasters() {
      try {
        const [cgor, cgee] = await Promise.all([db.collection("consignors").where("clientId", "==", CURRENT_CLIENT_ID).get(), db.collection("consignees").where("clientId", "==", CURRENT_CLIENT_ID).get()]);
        localConsignors = cgor.docs.map(d => ({ ...d.data(), docId: d.id })); 
        localConsignees = cgee.docs.map(d => ({ ...d.data(), docId: d.id }));
        renderMasterTable('cgor'); renderMasterTable('cgee');
      } catch (e) { console.error(e); }
  }

  async function loadTxn() {
      try {
        const [lrs, invs] = await Promise.all([db.collection("lrs").where("clientId", "==", CURRENT_CLIENT_ID).get(), db.collection("invoices").where("clientId", "==", CURRENT_CLIENT_ID).get()]);
        localLrs = lrs.docs.map(d => ({ ...d.data(), docId: d.id })).sort((a,b)=>b.number.localeCompare(a.number));
        localInvoices = invs.docs.map(d => ({ ...d.data(), docId: d.id })).sort((a,b)=>b.number.localeCompare(a.number));
      } catch (e) { console.error(e); }
  }

  async function loadExp() {
      try {
        const snap = await db.collection("expenses").where("clientId", "==", CURRENT_CLIENT_ID).orderBy("date", "desc").get();
        // FIXED: Changed 'doc' to 'd'
        localExpenses = snap.docs.map(d => ({ ...d.data(), docId: d.id })); 
        renderExpenseTable();
      } catch (e) { console.warn("Exp load error", e); }
  }

  async function loadFleet() {
      try {
        const snap = await db.collection("vehicles").where("clientId", "==", CURRENT_CLIENT_ID).get();
        // FIXED: Changed 'doc' to 'd'
        localVehicles = snap.docs.map(d => ({ ...d.data(), docId: d.id })); 
        renderFleetTable(); checkComplianceAlerts(); updateDriverList();
      } catch (e) { console.error("Fleet load error", e); }
  }

  async function loadAllTrips() {
      if (!CURRENT_CLIENT_ID) return;
      try {
          const snap = await db.collection("trips").where("clientId", "==", CURRENT_CLIENT_ID).orderBy("date", "desc").get();
          // FIXED: Changed 'doc' to 'd'
          localTrips = snap.docs.map(d => ({ ...d.data(), docId: d.id })); 
          renderTripTable(); renderTripReport();
      } catch (e) { console.warn("Trips Index Error (Check Console)", e); }
  }

  // --- RENDER FUNCTIONS ---

  function renderExpenseTable() {
      const tb = qs('#expense-rows'); if(!tb) return;
      let t = 0;
      tb.innerHTML = localExpenses.map(e => { t += (+e.amount||0); return `<tr><td class="td">${fmtDate(e.date)}</td><td class="td">${e.category}</td><td class="td">${e.note}</td><td class="td text-right">${fmt(e.amount)}</td><td class="td"><button class="text-red-500" onclick="db.collection('expenses').doc('${e.docId}').delete().then(loadAllExpenses)">x</button></td></tr>`; }).join('');
      if(qs('#exp-total')) qs('#exp-total').textContent = fmt(t);
  }

  function renderFleetTable() {
    const tbody = qs('#fleet-rows'); if (!tbody) return;
    const term = (qs('#fleet-search').value || '').toLowerCase();
    const filtered = localVehicles.filter(v => v.number.toLowerCase().includes(term));
    
    tbody.innerHTML = filtered.map(v => {
        let statusHtml = '<span class="text-green-600 text-xs font-bold">✓ OK</span>';
        const now = new Date();
        const check = (d, name) => { if(d && (new Date(d)-now)/864e5 < 15) return `<span class="text-red-600 font-bold text-xs mr-1 bg-red-50 border border-red-200 px-1 rounded">${name}</span>`; return ''; };
        let alerts = check(v.ins,'Ins') + check(v.fit,'Fit') + check(v.tax,'Tax');
        if(alerts) statusHtml = alerts;

        return `<tr class="hover:bg-slate-50"><td class="td font-bold text-blue-900">${v.number}</td><td class="td text-xs">${v.type||'-'}<br>${v.model||''}</td><td class="td text-xs">${v.driver||'-'}</td><td class="td">${statusHtml}</td><td class="td text-center"><button class="text-blue-600 text-xs border border-blue-200 px-2 rounded mr-1" onclick="editFleet('${v.docId}')">Edit</button><button class="text-red-600 text-xs border border-red-200 px-2 rounded" onclick="deleteFleet('${v.docId}')">Del</button></td></tr>`;
    }).join('');
    if(qs('#fleet-count')) qs('#fleet-count').textContent = filtered.length;
  }

  function checkComplianceAlerts() {
    let c = 0; const now = new Date();
    localVehicles.forEach(v => { [v.ins, v.fit, v.tax].forEach(d => { if(d && (new Date(d)-now)/864e5 <= 15) c++; }); });
    if(qs('#alert-count')) qs('#alert-count').textContent = c; 
    if(qs('#dashboard-alerts')) qs('#dashboard-alerts').classList.toggle('hidden', c === 0);
  }

  function updateDriverList() {
    const l = qs('#drv-list'); if(!l) return;
    const d = [...new Set(localVehicles.map(v => v.driver).filter(Boolean))];
    l.innerHTML = d.map(n => `<option value="${n}">`).join('');
  }

  function refreshKPIs() { 
      if(qs('#kpi-receipts')) qs('#kpi-receipts').textContent = localLrs.length; 
      if(qs('#kpi-invoices')) qs('#kpi-invoices').textContent = localInvoices.length; 
  }

  /* ==================================================================
     5. REPORTING LOGIC (Safe Functions)
     ================================================================== */
  
  function getFilteredData(type) {
    const search = qs(`#r-${type}-search`)?.value.toLowerCase() || '';
    const from = qs(`#r-${type}-from`)?.value;
    const to = qs(`#r-${type}-to`)?.value;
    let source = (type === 'lr') ? localLrs : (type === 'inv') ? localInvoices : (type === 'trip') ? localTrips : localExpenses;
    
    return source.filter(item => {
        const d = item.date;
        if (from && d < from) return false;
        if (to && d > to) return false;
        
        if (type === 'lr') return (item.number + item.consignor.name + item.consignee.name).toLowerCase().includes(search);
        if (type === 'inv') return (item.number + item.to).toLowerCase().includes(search);
        if (type === 'trip') return (item.vehicle + (item.up?.from||'') + (item.up?.to||'')).toLowerCase().includes(search);
        if (type === 'exp') return (item.category + item.note).toLowerCase().includes(search);
        return true;
    }).sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  const iconCopy = `<svg class="w-4 h-4 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg>`;

  function renderLRReport() {
      const tbody = qs('#r-lr-table'); if (!tbody) return;
      const data = getFilteredData('lr');
      tbody.innerHTML = `<thead><tr><th>Date</th><th>LR No</th><th>Consignor</th><th>Consignee</th><th class="text-right">Amt</th></tr></thead><tbody>
      ${data.map(x => `<tr>
          <td class="td">${fmtDate(x.date)}</td>
          <td class="td font-bold text-blue-600">${x.number} <button onclick="copyText('${x.number}')" class="text-gray-400 hover:text-blue-600" title="Copy">${iconCopy}</button></td>
          <td class="td text-xs">${x.consignor.name}</td>
          <td class="td text-xs">${x.consignee.name}</td>
          <td class="td text-right font-medium">${fmt(x.totals.amount)}</td>
      </tr>`).join('')}</tbody>`;
      if(qs('#r-lr-total')) qs('#r-lr-total').textContent = fmt(data.reduce((a, b) => a + (b.totals.amount || 0), 0));
  }

  function renderInvoiceReport() {
      const tbody = qs('#r-inv-table'); if (!tbody) return;
      const data = getFilteredData('inv');
      tbody.innerHTML = `<thead><tr><th>Date</th><th>Inv No</th><th>Bill To</th><th>Ref</th><th class="text-right">Total</th></tr></thead><tbody>
      ${data.map(x => `<tr>
          <td class="td">${fmtDate(x.date)}</td>
          <td class="td font-bold text-purple-600">${x.number} <button onclick="copyText('${x.number}')" class="text-gray-400 hover:text-purple-600" title="Copy">${iconCopy}</button></td>
          <td class="td text-xs">${x.to}</td>
          <td class="td text-xs">${x.lrNo}</td>
          <td class="td text-right font-medium">${fmt(x.total)}</td>
      </tr>`).join('')}</tbody>`;
      if(qs('#r-inv-total')) qs('#r-inv-total').textContent = fmt(data.reduce((a, b) => a + (b.total || 0), 0));
  }

  function renderTripReport() {
      const tbody = qs('#r-trip-table'); if (!tbody) return;
      const data = getFilteredData('trip');
      tbody.innerHTML = `<thead><tr><th>Date</th><th>Veh</th><th>Route</th><th class="text-right">Net</th></tr></thead><tbody>
      ${data.map(x => `<tr>
          <td class="td">${fmtDate(x.date)}</td>
          <td class="td font-bold">${x.vehicle}</td>
          <td class="td text-xs">${x.up.from} - ${x.up.to}</td>
          <td class="td text-right">${fmt(x.profit)}</td>
      </tr>`).join('')}</tbody>`;
      
      const t = data.reduce((a, b) => ({ i: a.i + b.totalIncome, e: a.e + b.totalExp, p: a.p + b.profit }), { i: 0, e: 0, p: 0 });
      if(qs('#r-trip-inc')) qs('#r-trip-inc').textContent = fmt(t.i);
      if(qs('#r-trip-exp')) qs('#r-trip-exp').textContent = fmt(t.e);
      if(qs('#r-trip-profit')) qs('#r-trip-profit').textContent = fmt(t.p);
  }

  function renderExpenseReport() {
      const tbody = qs('#r-exp-table'); if (!tbody) return;
      const data = getFilteredData('exp');
      tbody.innerHTML = `<thead><tr><th>Date</th><th>Cat</th><th>Note</th><th class="text-right">Amt</th></tr></thead><tbody>
      ${data.map(x => `<tr>
          <td class="td">${fmtDate(x.date)}</td>
          <td class="td text-xs font-bold">${x.category}</td>
          <td class="td text-xs">${x.note}</td>
          <td class="td text-right">${fmt(x.amount)}</td>
      </tr>`).join('')}</tbody>`;
      if(qs('#r-exp-total')) qs('#r-exp-total').textContent = fmt(data.reduce((a, b) => a + (b.amount || 0), 0));
  }
  
  // Attach Report Listeners safely
  ['lr', 'inv', 'trip', 'exp'].forEach(t => ['search', 'from', 'to'].forEach(f => { 
      const el = qs(`#r-${t}-${f}`); 
      if(el) {
          el.oninput = () => {
             if(t==='lr') renderLRReport();
             if(t==='inv') renderInvoiceReport();
             if(t==='trip') renderTripReport();
             if(t==='exp') renderExpenseReport();
          };
      }
  }));

  // Excel Export
  window.exportReportToExcel = (type) => {
      if (typeof XLSX === 'undefined') return toast("Excel Lib Missing", "error");
      const data = getFilteredData(type); 
      if(!data.length) return toast("No Data", "error");
      
      let exportData = [];
      if (type === 'lr') exportData = data.map(x => ({ Date: x.date, LR: x.number, Party: x.consignor.name, Amt: x.totals.amount }));
      else if (type === 'inv') exportData = data.map(x => ({ Date: x.date, Inv: x.number, To: x.to, Total: x.total }));
      else if (type === 'trips') exportData = data.map(x => ({ Date: x.date, Veh: x.vehicle, Route: `${x.up.from}-${x.up.to}`, Net: x.profit }));
      else exportData = data.map(x => ({ Date: x.date, Cat: x.category, Amt: x.amount }));

      const ws = XLSX.utils.json_to_sheet(exportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Report");
      XLSX.writeFile(wb, `${type}_Report.xlsx`);
  };

  /* ==================================================================
     6. CRUD & LOGIC (Masters, LR, etc.)
     ================================================================== */
  
  // --- MASTERS ---
  function renderMasterTable(k) {
    const data = k === 'cgor' ? localConsignors : localConsignees;
    const tbl = qs(`#m-${k}-table`);
    if(tbl) tbl.innerHTML = `<thead><tr><th>GST</th><th>Name</th><th>Addr</th><th>Action</th></tr></thead><tbody>${data.map(d => `<tr><td class="td">${d.gst||''}</td><td class="td">${d.name}</td><td class="td text-xs">${d.address||''}</td><td class="td"><button class="text-blue-600" onclick="editMaster('${k}','${d.docId}')">Edit</button><button class="text-red-600" onclick="delMaster('${k}','${d.docId}')">x</button></td></tr>`).join('')}</tbody>`;
  }
  window.editMaster = (k, id) => {
      const d = (k==='cgor'?localConsignors:localConsignees).find(x=>x.docId===id); if(!d) return;
      qs(`#m-${k}-gst`).value = d.gst; qs(`#m-${k}-name`).value = d.name; qs(`#m-${k}-address`).value = d.address;
      qs(`#m-${k}-pin`).value = d.pin||''; qs(`#m-${k}-station`).value = d.station||'';
      if(k==='cgor') currentlyEditingCgorId = id; else currentlyEditingCgeeId = id;
  };
  window.delMaster = async(k, id) => { if(confirm('Delete?')) { await db.collection(k==='cgor'?'consignors':'consignees').doc(id).delete(); loadMasters(); } };
  const saveM = async(k) => {
      const col = k==='cgor'?'consignors':'consignees';
      const id = k==='cgor'?currentlyEditingCgorId:currentlyEditingCgeeId;
      const d = { gst: qs(`#m-${k}-gst`).value, name: qs(`#m-${k}-name`).value, address: qs(`#m-${k}-address`).value, pin: qs(`#m-${k}-pin`).value, station: qs(`#m-${k}-station`).value, clientId: CURRENT_CLIENT_ID };
      if(id) await db.collection(col).doc(id).update(d); else await db.collection(col).add(d);
      loadMasters(); qs(`#m-${k}-clear`).click(); toast("Saved");
  };
  if(qs('#m-cgor-save')) qs('#m-cgor-save').onclick = () => saveM('cgor'); 
  if(qs('#m-cgee-save')) qs('#m-cgee-save').onclick = () => saveM('cgee');
  if(qs('#m-cgor-clear')) qs('#m-cgor-clear').onclick = () => { qsa('#page-masters input').forEach(i=>i.value=''); currentlyEditingCgorId=null; };

  // --- SETTINGS & DEFAULTS ---
/* ==========================================
     SETTINGS LOGIC (FIXED & ROBUST)
     ========================================== */
  async function fillCompanySettings() {
      if(!CURRENT_CLIENT_ID) return;
      try {
          const doc = await db.collection('company').doc(CURRENT_CLIENT_ID).get();
          if(doc.exists) {
              const c = doc.data();
              const s = (sel,v) => { if(qs(sel)) qs(sel).value = v||''; };
              
              // Fill Settings Page
              s('#cmp-name', c.name); s('#cmp-email', c.email); 
              s('#cmp-contact', c.contact); s('#cmp-pan', c.pan);
              s('#cmp-gst', c.gst); s('#cmp-bank', c.bank); 
              s('#cmp-ac', c.ac); s('#cmp-ifsc', c.ifsc); 
              s('#cmp-address', c.address);

              // Auto-fill LR Page Bank Details too
              s('#bank-name', c.bank); s('#bank-ac', c.ac); s('#bank-ifsc', c.ifsc);
          }
      } catch(e) { console.error("Settings Load Error:", e); }
  }

  const btnSaveSettings = qs('#cmp-save');
  if(btnSaveSettings) {
      btnSaveSettings.onclick = async () => {
          if(!CURRENT_CLIENT_ID) return toast("System Error: No Client ID", "error");

          const d = {
              name: qs('#cmp-name').value.trim(),
              email: qs('#cmp-email').value.trim(),
              contact: qs('#cmp-contact').value.trim(),
              pan: qs('#cmp-pan').value.trim(),
              gst: qs('#cmp-gst').value.trim(),
              bank: qs('#cmp-bank').value.trim(),
              ac: qs('#cmp-ac').value.trim(),
              ifsc: qs('#cmp-ifsc').value.trim(),
              address: qs('#cmp-address').value.trim()
          };

          if(!d.name) return toast("Company Name is required", "error");

          // UI Feedback
          const originalText = btnSaveSettings.textContent;
          btnSaveSettings.textContent = "Saving...";
          btnSaveSettings.disabled = true;

          try {
              await db.collection('company').doc(CURRENT_CLIENT_ID).set(d, { merge: true });
              toast("Profile Saved Successfully!", "success");
              fillCompanySettings(); // Refresh data across app
          } catch(e) {
              console.error(e);
              toast("Save Failed: " + e.message, "error");
          } finally {
              btnSaveSettings.textContent = originalText;
              btnSaveSettings.disabled = false;
          }
      };
  }

  if(qs('#cmp-clear')) qs('#cmp-clear').onclick = () => { 
      if(confirm("Clear all settings inputs?")) {
          qsa('#page-settings input, #page-settings textarea').forEach(i => i.value=''); 
      }
  };

  // --- LORRY RECEIPT ---
  function updateGoodsTotal() {
    let t = 0; qsa('#goods-rows tr').forEach(r => t += +r.dataset.a || 0);
    if(qs('#goods-total')) qs('#goods-total').textContent = fmt(t);
    const other = +qs('#lr-other-charges').value || 0; const adv = +qs('#lr-advance').value || 0;
    if(qs('#lr-to-pay')) qs('#lr-to-pay').textContent = fmt((t + other) - adv);
  }
  if(qs('#goods-add')) qs('#goods-add').onclick = () => {
    const d = qs('#goods-desc').value; if(!d) return toast("Desc required","error");
    const det = qs('#goods-details').value, w = qs('#goods-weight').value, r = qs('#goods-freight').value, a = qs('#goods-amount').value;
    qs('#goods-rows').insertAdjacentHTML('beforeend', `<tr data-det="${escape(det)}" data-w="${w}" data-r="${r}" data-a="${a}"><td class="td w-[40%] text-left"><b>${d}</b><br><span class="text-xs text-gray-500">${det}</span></td><td class="td w-[15%] text-right">${fmt(w)}</td><td class="td w-[15%] text-right">${fmt(r)}</td><td class="td w-[20%] text-right">${fmt(a)}</td><td class="td w-[10%] text-center"><button class="text-blue-600 font-bold text-xs mr-1" onclick="editGoodsRow(this)">Edit</button><button class="text-red-600 font-bold text-xs" onclick="this.closest('tr').remove(); updateGoodsTotal()">x</button></td></tr>`);
    updateGoodsTotal(); qsa('#goods-desc,#goods-details,#goods-weight,#goods-freight,#goods-amount').forEach(i=>i.value='');
  };
  window.editGoodsRow = (btn) => {
      const tr = btn.closest('tr');
      qs('#goods-desc').value = tr.children[0].querySelector('b').textContent; qs('#goods-details').value = unescape(tr.dataset.det||'');
      qs('#goods-weight').value = tr.dataset.w; qs('#goods-freight').value = tr.dataset.r; qs('#goods-amount').value = tr.dataset.a;
      tr.remove(); updateGoodsTotal();
  };
  if(qs('#lr-advance')) qs('#lr-advance').oninput = updateGoodsTotal; 
  if(qs('#lr-other-charges')) qs('#lr-other-charges').oninput = updateGoodsTotal;

  async function nextLRNumber() {
      const y = new Date().getFullYear().toString(); const ref = db.collection('counters').doc(CURRENT_CLIENT_ID);
      try {
        let res = null;
        await db.runTransaction(async (t) => {
          const doc = await t.get(ref); const seq = (doc.data()?.sequences?.[y] || 0) + 1;
          t.set(ref, { sequences: {[y]: seq} }, {merge:true});
          res = `LR-${y}-${String(seq).padStart(4, '0')}`;
        });
        return res;
      } catch (e) { return null; }
  }

  function getLRFromForm() {
      const rows = qsa('#goods-rows tr');
      const goods = rows.map(r => ({ desc: r.children[0].querySelector('b').textContent, details: unescape(r.dataset.det||''), weight: +r.dataset.w, freight: +r.dataset.r, amount: +r.dataset.a }));
      return {
          number: qs('#lr-number').value, date: qs('#lr-date').value, vehicle: qs('#lr-vehicle').value, driver: qs('#lr-driver').value,
          consignor: { name: qs('#cgor-name').value, gst: qs('#cgor-gst').value, address: qs('#cgor-address').value, pin: qs('#cgor-pin').value, station: qs('#cgor-station').value },
          consignee: { name: qs('#cgee-name').value, gst: qs('#cgee-gst').value, address: qs('#cgee-address').value, pin: qs('#cgee-pin').value, station: qs('#cgee-station').value },
          goods, totals: { amount: +qs('#goods-total').textContent, advance: +qs('#lr-advance').value, other: +qs('#lr-other-charges').value, otherDesc: qs('#lr-other-desc').value, toPay: +qs('#lr-to-pay').textContent },
          insurance: { company: qs('#ins-company').value, policy: qs('#ins-policy').value, amount: qs('#ins-amount').value, date: qs('#ins-date').value },
          bank: { name: qs('#bank-name').value, ac: qs('#bank-ac').value, ifsc: qs('#bank-ifsc').value },
          gstBy: qs('#lr-gst-by').value, terms: qs('#lr-terms').value, isTBB: qs('#goods-tbb').checked, hideDetails: qs('#lr-hide-details').checked, clientId: CURRENT_CLIENT_ID
      };
  }
  
  if(qs('#lr-save')) qs('#lr-save').onclick = async () => {
      let d = getLRFromForm();
      if(!d.consignor.name) return toast("Consignor Name Required","error");
      if(!d.number) { const n = await nextLRNumber(); if(!n) return; d.number = n; }
      const exist = localLrs.find(x => x.number === d.number);
      if(exist) await db.collection('lrs').doc(exist.docId).update(d); else await db.collection('lrs').add(d);
      toast(`LR ${d.number} Saved`); loadTxn(); qs('#lr-number').value = d.number; buildLRPrint(d);
  };
  
  if(qs('#lr-edit')) qs('#lr-edit').onclick = () => {
      const n = prompt("Enter LR No"); const d = localLrs.find(x => x.number === n); if(!d) return toast("Not Found", "error");
      qs('#lr-number').value = d.number; qs('#lr-date').value = d.date; qs('#lr-vehicle').value = d.vehicle; qs('#lr-driver').value = d.driver;
      qs('#cgor-name').value = d.consignor.name; qs('#cgor-gst').value = d.consignor.gst; qs('#cgor-address').value = d.consignor.address; qs('#cgor-station').value = d.consignor.station;
      qs('#cgee-name').value = d.consignee.name; qs('#cgee-gst').value = d.consignee.gst; qs('#cgee-address').value = d.consignee.address; qs('#cgee-station').value = d.consignee.station;
      qs('#goods-rows').innerHTML = ''; 
      d.goods.forEach(g => qs('#goods-rows').insertAdjacentHTML('beforeend', `<tr data-det="${escape(g.details)}" data-w="${g.weight}" data-r="${g.freight}" data-a="${g.amount}"><td class="td w-[40%] text-left"><b>${g.desc}</b><br><span class="text-xs text-gray-500">${g.details}</span></td><td class="td w-[15%] text-right">${fmt(g.weight)}</td><td class="td w-[15%] text-right">${fmt(g.freight)}</td><td class="td w-[20%] text-right">${fmt(g.amount)}</td><td class="td w-[10%] text-center"><button class="text-blue-600 font-bold text-xs mr-1" onclick="editGoodsRow(this)">Edit</button><button class="text-red-600 font-bold text-xs" onclick="this.closest('tr').remove(); updateGoodsTotal()">x</button></td></tr>`));
      qs('#lr-other-charges').value = d.totals.other||0; qs('#lr-other-desc').value = d.totals.otherDesc||''; qs('#lr-advance').value = d.totals.advance||0; updateGoodsTotal();
      qs('#ins-company').value = d.insurance.company||''; qs('#lr-terms').value = d.terms; qs('#goods-tbb').checked = d.isTBB; qs('#lr-hide-details').checked = d.hideDetails;
      buildLRPrint(d);
  };

  /* ---------- Invoice Logic ---------- */
  async function nextInvoiceNumber() {
      const y = new Date().getFullYear().toString(); const ref = db.collection('counters').doc(CURRENT_CLIENT_ID);
      try {
        let res = null;
        await db.runTransaction(async (t) => {
          const doc = await t.get(ref); const seqs = doc.data()?.sequences || {};
          const k = `inv_${y}`; const next = (seqs[k] || 0) + 1;
          seqs[k] = next; t.set(ref, { sequences: seqs }, { merge: true });
          res = `INV-${y}/${String(next).padStart(4, '0')}`;
        });
        return res;
      } catch (e) { return null; }
  }
  function buildInvoiceLRList(active) {
      const sel = qs('#inv-lr-link'); if(!sel) return;
      const used = new Set(localInvoices.map(i => i.lrNo));
      const avail = localLrs.filter(l => !used.has(l.number) || l.number === active);
      sel.innerHTML = '<option value="">Select LR</option>' + avail.map(l => `<option value="${l.number}" ${l.number===active?'selected':''}>${l.number}</option>`).join('');
      sel.onchange = () => { const l = localLrs.find(x => x.number === sel.value); if(l) { qs('#inv-from').value = l.consignor.name; qs('#inv-to').value = l.consignee.name; qs('#inv-amount').value = fmt(l.totals.amount); qs('#inv-total').value = fmt(l.totals.amount); } };
  }
  function getInvData() { return { number: qs('#inv-number').value, date: qs('#inv-date').value, due: qs('#inv-due').value, lrNo: qs('#inv-lr-link').value, from: qs('#inv-from').value, to: qs('#inv-to').value, amount: +qs('#inv-amount').value, gst: +qs('#inv-gst').value, total: +qs('#inv-total').value, clientId: CURRENT_CLIENT_ID }; }
  
  if(qs('#inv-save')) qs('#inv-save').onclick = async () => {
      const d = getInvData();
      if(!d.number || d.number === 'Auto') { const n = await nextInvoiceNumber(); if(!n) return; d.number = n; }
      const exist = localInvoices.find(i => i.number === d.number);
      if(exist) await db.collection('invoices').doc(exist.docId).update(d); else await db.collection('invoices').add(d);
      toast(`Invoice ${d.number} Saved`); await loadTxn(); qs('#inv-number').value = d.number; buildInvoiceLRList(d.lrNo); buildInvoicePrint(d);
  };
  if(qs('#inv-edit')) qs('#inv-edit').onclick = async () => {
      const n = prompt('Enter Invoice No'); const inv = localInvoices.find(i => i.number === n);
      if(!inv) return toast("Not Found", "error");
      qs('#inv-number').value = inv.number; qs('#inv-date').value = inv.date; qs('#inv-due').value = inv.due;
      buildInvoiceLRList(inv.lrNo); qs('#inv-lr-link').value = inv.lrNo;
      qs('#inv-from').value = inv.from; qs('#inv-to').value = inv.to; qs('#inv-amount').value = fmt(inv.amount); qs('#inv-total').value = fmt(inv.total);
      buildInvoicePrint(inv);
  };

  /* ---------- Trip Logic ---------- */
  window.calcTripTotals = () => {
      const v = (id) => parseFloat(qs(id)?.value) || 0;
      const upE = v('#up-ex-diesel') + v('#up-ex-toll') + v('#up-ex-police') + v('#up-ex-food') + v('#up-ex-load') + v('#up-ex-misc');
      const dnE = v('#dn-ex-diesel') + v('#dn-ex-toll') + v('#dn-ex-police') + v('#dn-ex-food') + v('#dn-ex-load') + v('#dn-ex-misc');
      qs('#disp-up-total').textContent = upE.toFixed(2); qs('#disp-dn-total').textContent = dnE.toFixed(2);
      const inc = v('#up-freight') + v('#dn-freight'); const exp = upE + dnE;
      qs('#summ-income').textContent = '₹'+inc.toFixed(2); qs('#summ-expense').textContent = '₹'+exp.toFixed(2); qs('#summ-profit').textContent = '₹'+(inc-exp).toFixed(2);
      return { totalIncome: inc, totalExp: exp, profit: inc-exp };
  };
  if(qs('#trip-save')) qs('#trip-save').onclick = async () => {
      const date = qs('#trip-date').value, vehicle = qs('#trip-vehicle').value;
      if(!date || !vehicle) return alert("Date/Vehicle Required");
      const v = (id) => parseFloat(qs(id).value) || 0; const s = (id) => qs(id).value;
      const d = {
          date, vehicle, driver: s('#trip-driver-name'),
          up: { from: s('#up-from'), to: s('#up-to'), freight: v('#up-freight'), exp: { diesel: v('#up-ex-diesel'), toll: v('#up-ex-toll'), police: v('#up-ex-police'), food: v('#up-ex-food'), load: v('#up-ex-load'), misc: v('#up-ex-misc') } },
          down: { from: s('#dn-from'), to: s('#dn-to'), freight: v('#dn-freight'), exp: { diesel: v('#dn-ex-diesel'), toll: v('#dn-ex-toll'), police: v('#dn-ex-police'), food: v('#dn-ex-food'), load: v('#dn-ex-load'), misc: v('#dn-ex-misc') } },
          ...calcTripTotals(), clientId: CURRENT_CLIENT_ID
      };
      if(editingTripId) await db.collection('trips').doc(editingTripId).update(d); else await db.collection('trips').add(d);
      loadAllTrips(); qsa('#page-trips input:not(#trip-date)').forEach(i=>i.value=''); editingTripId=null; qs('#trip-save').textContent="Save Trip";
  };
  function renderTripTable() { qs('#trip-rows').innerHTML = localTrips.map(t => `<tr><td class="td">${fmtDate(t.date)}</td><td class="td font-bold">${t.vehicle}</td><td class="td text-xs">${t.up.from} ➝ ${t.up.to}</td><td class="td text-right font-medium">${fmt(t.totalIncome)}</td><td class="td text-right text-red-600">${fmt(t.totalExp)}</td><td class="td text-right font-bold">${fmt(t.profit)}</td><td class="td text-center"><button class="text-blue-600 text-xs border px-1 mr-1" onclick="editTrip('${t.docId}')">Edit</button><button class="text-red-600 text-xs border px-1" onclick="deleteTrip('${t.docId}')">X</button></td></tr>`).join(''); }
  window.editTrip = (id) => { const t = localTrips.find(x => x.docId === id); if(!t) return; editingTripId = id; qs('#trip-date').value = t.date; qs('#trip-vehicle').value = t.vehicle; qs('#page-trips').scrollIntoView(); };
  window.deleteTrip = async(id) => { if(confirm('Delete?')) { await db.collection('trips').doc(id).delete(); loadAllTrips(); } };

  /* ---------- Fleet Logic (Cleaned) ---------- */
  window.editFleet = (id) => { const v = localVehicles.find(x => x.docId === id); if(!v) return; editingFleetId = id; const s=(sel,val)=>{if(qs(sel))qs(sel).value=val||''}; s('#fleet-no',v.number); s('#fleet-type',v.type); s('#fleet-model',v.model); s('#fleet-driver',v.driver); s('#fleet-phone',v.phone); s('#fleet-ins',v.ins); s('#fleet-fit',v.fit); s('#fleet-tax',v.tax); s('#fleet-puc',v.puc); s('#fleet-permit',v.permit); s('#fleet-np',v.np); qs('#btn-save-fleet').textContent="Update"; qs('#page-fleet').scrollIntoView(); };
  if(qs('#btn-save-fleet')) qs('#btn-save-fleet').onclick = async () => { const d = {number:qs('#fleet-no').value, type:qs('#fleet-type').value, model:qs('#fleet-model').value, driver:qs('#fleet-driver').value, phone:qs('#fleet-phone').value, ins:qs('#fleet-ins').value, fit:qs('#fleet-fit').value, tax:qs('#fleet-tax').value, puc:qs('#fleet-puc').value, permit:qs('#fleet-permit').value, np:qs('#fleet-np').value, clientId: CURRENT_CLIENT_ID}; if(editingFleetId) await db.collection('vehicles').doc(editingFleetId).update(d); else await db.collection('vehicles').add(d); loadAllVehicles(); qs('#page-fleet input').forEach(i=>i.value=''); editingFleetId=null; qs('#btn-save-fleet').textContent="Save"; };
  window.deleteFleet = async(id) => { if(confirm('Delete?')) { await db.collection('vehicles').doc(id).delete(); loadAllVehicles(); } };
  if(qs('#fleet-search')) qs('#fleet-search').oninput = renderFleetTable;

  /* ---------- Other (Expenses, Ledger) ---------- */
  if(qs('#btn-add-expense')) qs('#btn-add-expense').onclick = async () => { const d = { date: qs('#exp-date').value, category: qs('#exp-category').value, amount: +qs('#exp-amount').value, note: qs('#exp-note').value, clientId: CURRENT_CLIENT_ID }; await db.collection('expenses').add(d); loadExp(); qs('#page-expenses input').forEach(i=>i.value=''); };
  if(qs('#btn-load-ledger')) qs('#btn-load-ledger').onclick = async () => { const drv = qs('#drv-select-input').value; const snap = await db.collection('driver_ledger').where('clientId','==',CURRENT_CLIENT_ID).where('driver','==',drv).orderBy('date').get(); const tx = snap.docs.map(d=>d.data()); let bal = 0; qs('#drv-ledger-rows').innerHTML = tx.map(t => { const d = t.type==='Debit'?t.amount:0; const c = t.type==='Credit'?t.amount:0; bal = bal - d + c; return `<tr><td class="td">${t.date}</td><td class="td">${t.remark}</td><td class="td text-right text-red-600">${d||'-'}</td><td class="td text-right text-green-600">${c||'-'}</td><td></td></tr>`; }).join(''); qs('#drv-balance-display').textContent = `₹${Math.abs(bal)}`; };
  if(qs('#btn-save-tx')) qs('#btn-save-tx').onclick = async () => { await db.collection('driver_ledger').add({ driver: qs('#drv-select-input').value, date: qs('#drv-tx-date').value, type: qs('#drv-tx-type').value, amount: +qs('#drv-tx-amount').value, remark: qs('#drv-tx-remark').value, clientId: CURRENT_CLIENT_ID }); qs('#btn-load-ledger').click(); };

  /* ---------- Printing & Export ---------- */
    function generateVectorLR(lr, returnBlob = false) {
    if (typeof window.jspdf === 'undefined') return toast("Library loading...", "error");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setDrawColor(0); // Black Color
    doc.setLineWidth(0.8); // Thickness
    // Draw Rectangle: x=5, y=5, width=287, height=200 (A4 Landscape is 297x210)
    doc.roundedRect(5, 5, 287, 200, 3, 3);

    const MARGIN_X = 10;
    const COL_1_W = 140; const COL_2_W = 35; const COL_3_W = 45; const COL_4_W = 57;
    const BLUE_DARK = [30, 58, 138]; const BLUE_PRIMARY = [37, 99, 235]; const BLUE_LIGHT = [239, 246, 255];
    
    const drawBox = (x, y, w, h, title, contentLines) => {
      doc.setDrawColor(...BLUE_PRIMARY); doc.setLineWidth(0.3); doc.roundedRect(x, y, w, h, 2, 2);
      doc.setFillColor(255, 255, 255); doc.rect(x + 2, y - 2, doc.getTextWidth(title) + 4, 4, 'F');
      doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...BLUE_PRIMARY); doc.text(title, x + 4, y + 1);
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(0, 0, 0);
      let cy = y + 7;
      contentLines.forEach(line => { if(line) { doc.text(line.toString(), x + 4, cy); cy += 4.5; } });
    };
  
    const cName = qs('#cmp-name').value || "Transport Company";
    const cAddr = qs('#cmp-address').value || "";
    const cContact = `GSTIN/TRANSPORT ID: ${qs('#cmp-gst').value}  | Pan No.: ${qs('#cmp-pan').value} | Mobile: ${qs('#cmp-contact').value}`;
    
    doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.setTextColor(...BLUE_DARK); doc.text(cName, 148.5, 15, { align: "center" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(80, 80, 80);
    doc.text(cAddr.replace(/\n/g, ", "), 148.5, 21, { align: "center" });
    doc.text(cContact, 148.5, 26, { align: "center" });
    doc.setDrawColor(...BLUE_PRIMARY); doc.setLineWidth(0.5); doc.line(MARGIN_X, 30, 287, 30);
  
    doc.setFontSize(10); doc.setTextColor(0, 0, 0);
    const yInfo = 38;
    doc.setFont("helvetica", "bold"); doc.text("LR No:", 10, yInfo); doc.setFont("helvetica", "normal"); doc.text(lr.number || 'N/A', 25, yInfo);
    doc.setFont("helvetica", "bold"); doc.text("Date:", 80, yInfo); doc.setFont("helvetica", "normal"); doc.text(fmtDate(lr.date), 92, yInfo);
    doc.setFont("helvetica", "bold"); doc.text("Vehicle:", 150, yInfo); doc.setFont("helvetica", "normal"); doc.text(lr.vehicle, 168, yInfo);
    doc.setFont("helvetica", "bold"); doc.text("Driver:", 220, yInfo); doc.setFont("helvetica", "normal"); doc.text(lr.driver, 235, yInfo);
  
    const yRoute = yInfo + 6;
    doc.setFont("helvetica", "bold"); doc.text("From:", 10, yRoute); doc.setFont("helvetica", "normal"); doc.text(lr.consignor.station, 25, yRoute);
    doc.setFont("helvetica", "bold"); doc.text("To:", 150, yRoute); doc.setFont("helvetica", "normal"); doc.text(lr.consignee.station, 168, yRoute);
  
    const boxY = 52;
    const cgorAddr = doc.splitTextToSize(lr.consignor.address, 130); const cgeeAddr = doc.splitTextToSize(lr.consignee.address, 130);
    drawBox(10, boxY, 136, 35, "CONSIGNOR", [`Name: ${lr.consignor.name}`, `Address: ${cgorAddr[0] || ''}`, cgorAddr[1] ? `         ${cgorAddr[1]}` : null, `GST: ${lr.consignor.gst}`, `Pincode: ${lr.consignor.pin}`]);
    drawBox(151, boxY, 136, 35, "CONSIGNEE", [`Name: ${lr.consignee.name}`, `Address: ${cgeeAddr[0] || ''}`, cgeeAddr[1] ? `         ${cgeeAddr[1]}` : null, `GST: ${lr.consignee.gst}`, `Pincode: ${lr.consignee.pin}`]);
  
    const columns = [{ header: 'DESCRIPTION / NATURE OF GOODS', dataKey: 'desc' }, { header: 'WEIGHT', dataKey: 'wt' }, { header: 'FREIGHT', dataKey: 'fr' }, { header: 'AMOUNT', dataKey: 'amt' }];
    const tableRows = lr.goods.map(g => ({ desc: g.desc + (g.details ? `\n${g.details}` : ""), wt: lr.hideDetails ? "-" : fmt(g.weight), fr: lr.hideDetails || lr.isTBB ? "-" : fmt(g.freight), amt: lr.isTBB ? "To Be Billed" : fmt(g.amount) }));
  
    doc.autoTable({
      startY: 92, columns: columns, body: tableRows, theme: 'grid',
      styles: { fontSize: 9, cellPadding: 3, lineColor: BLUE_PRIMARY, lineWidth: 0.1, textColor: [0,0,0] },
      headStyles: { fillColor: BLUE_LIGHT, textColor: BLUE_DARK, fontStyle: 'bold', halign: 'left' },
      columnStyles: { desc: { cellWidth: COL_1_W }, wt: { cellWidth: COL_2_W, halign: 'right' }, fr: { cellWidth: COL_3_W, halign: 'right' }, amt: { cellWidth: COL_4_W, halign: 'right', fontStyle: 'bold' } },
      margin: { left: MARGIN_X, right: MARGIN_X }
    });
  
    let y = doc.lastAutoTable.finalY + 2;
    const drawRow = (lbl, val, bold=false) => {
        // NEW VALUES (Perfect Alignment)
        // 1. Label Box: Starts at 150 (Weight col), Width 80 (Weight 35 + Rate 45)
        doc.rect(150, y, 80, 6); 
        
        // 2. Value Box: Starts at 230 (Amount col), Width 57 (Amount col width)
        doc.rect(230, y, 57, 6); 

        doc.setFont("helvetica", bold?"bold":"normal");
        
        // 3. Text Alignment
        doc.text(lbl, 228, y+4, {align:'right'}); // Aligned to right of Label box
        doc.text(val.toString(), 285, y+4, {align:'right'}); // Aligned to right of Value box
        
        y += 6;
    };

    drawRow("Total Freight", fmt(lr.totals.amount));
    
    // NEW: Add Other Expenses to PDF
    if(lr.totals.other > 0) {
        drawRow(`Other (${lr.totals.otherDesc})`, fmt(lr.totals.other));
    }
    
    drawRow("Less Advance", fmt(lr.totals.advance));
    drawRow("GRAND TOTAL", fmt(lr.totals.toPay), true);
  
    // FIX: Use 'y' instead of 'finalY'
    const footerY = y + 5; 
    drawBox(10, footerY, 136, 25, "INSURANCE", [`Company: ${lr.insurance.company || '-'}`, `Policy No: ${lr.insurance.policy || '-'}`, `Amount: ${lr.insurance.amount || '-'}`, `Date: ${fmtDate(lr.insurance.date)}`]);
    drawBox(151, footerY, 136, 25, "BANK DETAILS", [`Bank: ${lr.bank.name}`, `A/C No: ${lr.bank.ac}`, `IFSC: ${lr.bank.ifsc}`, `GST Paid By: ${lr.gstBy}`]);
  
    const termsY = footerY + 30;
    doc.setDrawColor(...BLUE_PRIMARY); doc.roundedRect(10, termsY, 180, 20, 2, 2);
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...BLUE_PRIMARY); doc.text("TERMS & CONDITIONS", 12, termsY + 4);
    doc.setFont("helvetica", "normal"); doc.setTextColor(0); doc.setFontSize(7);
    const termsLines = doc.splitTextToSize(lr.terms, 175); doc.text(termsLines, 12, termsY + 8);
  
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.text(`For ${cName}`, 245, termsY + 5, { align: "center" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.text("Authorised Signature", 245, termsY + 18, { align: "center" });
  
    if (returnBlob) {
      return doc.output('blob'); 
    } else {
        doc.save(`LR_${lr.number || 'DRAFT'}.pdf`);
    }
  }
  /* REPLACE THE generateVectorInvoice FUNCTION IN app.js */
/* REPLACE generateVectorInvoice IN app.js */
function generateVectorInvoice(inv, returnBlob = false) {
  if (typeof window.jspdf === 'undefined') return toast("Library loading...", "error");
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  // 1. OUTER BORDER (Function to draw border on any page)
  const drawBorder = () => {
      doc.setDrawColor(0); 
      doc.setLineWidth(0.8);
      doc.roundedRect(5, 5, 287, 200, 3, 3);
  };
  drawBorder(); // Draw on Page 1

  // 2. DATA SETUP
  const linkedLR = localLrs.find(l => l.number === inv.lrNo);
  let billedToParty = { name: inv.to, address: '', gst: '' };
  let paymentMode = "Receiver";

  if (linkedLR) {
      paymentMode = linkedLR.gstBy || "Receiver";
      if (paymentMode === 'Sender') billedToParty = linkedLR.consignor;
      else billedToParty = linkedLR.consignee; 
  } else {
       billedToParty = { name: inv.to, address: 'Address not found', gst: '' };
  }

  const BLUE = [30, 58, 138]; 

  // 3. HEADER
  const cName = qs('#cmp-name').value || "Transport Company";
  const cAddr = qs('#cmp-address').value || "";
  const cContact = `GSTIN: ${qs('#cmp-gst').value} | Mobile: ${qs('#cmp-contact').value}`;

  doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.setTextColor(...BLUE); 
  doc.text(cName, 148.5, 15, { align: "center" });

  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(80);
  doc.text(cAddr, 148.5, 22, { align: "center" });
  doc.text(cContact, 148.5, 26, { align: "center" });
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.5); doc.line(10, 30, 287, 30);

  // 4. INVOICE META
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(...BLUE); 
  doc.text("TAX INVOICE", 148.5, 40, { align: "center" });
  doc.setFontSize(10); doc.setTextColor(0);

  doc.setFont("helvetica", "bold"); doc.text("Invoice No:", 15, 50); 
  doc.setFont("helvetica", "normal"); doc.text(inv.number, 40, 50);
  
  doc.setFont("helvetica", "bold"); doc.text("Date:", 15, 56); 
  doc.setFont("helvetica", "normal"); doc.text(fmtDate(inv.date), 40, 56);

  doc.setFont("helvetica", "bold"); doc.text("LR Ref:", 200, 50); 
  doc.setFont("helvetica", "normal"); doc.text(inv.lrNo, 225, 50);
  
  doc.setFont("helvetica", "bold"); doc.text("Payable By:", 200, 56); 
  doc.setFont("helvetica", "bold"); doc.text(`${paymentMode.toUpperCase()} (RCM)`, 225, 56);

  // 5. BILLED TO SECTION
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.3); 
  doc.roundedRect(15, 65, 267, 30, 2, 2);
  
  doc.setFillColor(255); doc.rect(18, 63, 60, 4, 'F');
  doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...BLUE); 
  doc.text("BILLED TO (RECIPIENT OF SERVICE)", 20, 66);
  
  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(0);
  doc.text(billedToParty.name || '', 18, 72);
  
  const addr = doc.splitTextToSize(billedToParty.address || '', 260);
  doc.text(addr, 18, 77);
  doc.text(`GSTIN: ${billedToParty.gst || 'Unregistered'}`, 18, 90);

  // 6. ITEMS TABLE (Moved startY up slightly to fit more)
  doc.autoTable({
      startY: 98, 
      head: [['Description', 'Amount']],
      body: [ 
          [`Freight Charges for LR Ref: ${inv.lrNo}`, fmt(inv.amount)], 
          ['GST / Tax (0% under RCM)', '0.00'], 
          ['', ''], 
          [{ content: 'TOTAL PAYABLE', styles: { fontStyle: 'bold', fontSize: 12 } }, { content: fmt(inv.total), styles: { fontStyle: 'bold', fontSize: 12 } }] 
      ],
      theme: 'grid', 
      styles: { fontSize: 10, cellPadding: 4, lineColor: BLUE },
      headStyles: { fillColor: [239, 246, 255], textColor: BLUE, fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 200 }, 1: { halign: 'right' } }, 
      margin: { left: 15, right: 15 }
  });

  // 7. FOOTER LOGIC (Fixed Page Break)
  let y = doc.lastAutoTable.finalY + 10;
  
  // Only break page if we are VERY close to the bottom (185mm)
  // Total Page Height = 210mm. Border ends at 205mm. Footer needs ~30mm.
  // So if y > 175, we move to next page.
  if (y > 175) { 
      doc.addPage(); 
      drawBorder(); // Draw border on new page
      y = 20; 
  } else if (y < 160) {
      // If there is lots of space, push footer down to look consistent
      y = 165; 
  }

  // Bank Box
  doc.roundedRect(15, y, 130, 30, 2, 2);
  doc.setFillColor(255); doc.rect(18, y - 2, 25, 4, 'F');
  doc.setFontSize(8); doc.setTextColor(...BLUE); doc.text("BANK DETAILS", 20, y + 1);
  
  doc.setTextColor(0); doc.setFontSize(9);
  doc.text(`Bank: ${qs('#cmp-bank').value}`, 18, y + 8);
  doc.text(`A/C: ${qs('#cmp-ac').value}`, 18, y + 14);
  doc.text(`IFSC: ${qs('#cmp-ifsc').value}`, 18, y + 20);

  // Signature
  doc.setFont("helvetica", "bold"); doc.text(`For ${cName}`, 240, y + 10, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.text("Authorised Signature", 240, y + 25, { align: "center" });

  if (returnBlob) {
      return doc.output('blob');
  } else {
      doc.save(`INV_${inv.number}.pdf`);
  }
}
  

  if(qs('#lr-print')) qs('#lr-print').onclick = () => { buildLRPrint(getLRFromForm()); setTimeout(()=>window.print(),500); };
  if(qs('#lr-export')) qs('#lr-export').onclick = () => generateVectorLR(getLRFromForm());
  if(qs('#lr-whatsapp')) qs('#lr-whatsapp').onclick = async () => {
       const d = getLRFromForm(); const blob = generateVectorLR(d, true);
       const f = new File([blob], `LR-${d.number}.pdf`, {type: 'application/pdf'});
       const txt = `*Lorry Receipt* 🚚\nLR No: *${d.number}*\nTotal: ₹${d.totals.toPay}`;
       if(navigator.share && navigator.canShare({files:[f]})) navigator.share({files:[f], title: 'LR', text: txt});
       else { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `LR-${d.number}.pdf`; document.body.appendChild(a); a.click(); window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank'); }
  };

  if(qs('#inv-print')) qs('#inv-print').onclick = () => { buildInvoicePrint(getInvData()); setTimeout(()=>window.print(),500); };
  if(qs('#inv-export')) qs('#inv-export').onclick = () => generateVectorInvoice(getInvData(), false);
  if(qs('#inv-whatsapp')) qs('#inv-whatsapp').onclick = async () => {
       const d = getInvData(); const blob = generateVectorInvoice(d, true);
       const f = new File([blob], `INV-${d.number}.pdf`, {type: 'application/pdf'});
       const txt = `*Invoice* 📄\nInv No: *${d.number}*\nTotal: ₹${d.total}`;
       if(navigator.share && navigator.canShare({files:[f]})) navigator.share({files:[f], title: 'Invoice', text: txt});
       else { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `INV-${d.number}.pdf`; document.body.appendChild(a); a.click(); window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank'); }
  };

function buildLRPrint(lr) { 
  const c = { 
    name: qs('#cmp-name').value || 'Transport Company', 
    address: qs('#cmp-address').value || '', 
    contact: `GSTIN: ${qs('#cmp-gst').value} | Pan No.: ${qs('#cmp-pan').value} | Mobile: ${qs('#cmp-contact').value}`
  };

  // Helper to format empty fields
  const val = (v) => v || '-';
  const numberDisplay = lr.number || 'DRAFT'; // Show 'DRAFT' if number is empty

  const html = `
  <div class="lr-sheet a4-landscape" style="font-family: Helvetica, sans-serif; color: #000;">
    <div class="lr-sheet a4-landscape" style="padding:10mm; font-family:sans-serif; border: 2px solid #000; height: 98vh; box-sizing: border-box;">
    <div class="text-center mb-2">
      <h1 class="lr-title" style="color: #1e3a8a; font-size: 24pt; font-weight: 800; margin:0;">${c.name}</h1>
      <div class="lr-sub" style="font-size: 10pt; color: #444;">${c.address}</div>
      <div class="lr-sub" style="font-size: 10pt; color: #444; font-weight: 500;">${c.contact}</div>
    </div>
    <div class="rule rule-blue" style="height: 2px; background: #2563eb; margin: 5px 0 15px;"></div>

    <div class="lr-row" style="display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 10pt;">
      <div style="flex:1"><b>LR No:</b> ${numberDisplay}</div>
      <div style="flex:1"><b>Date:</b> ${fmtDate(lr.date)}</div>
      <div style="flex:1"><b>Vehicle:</b> ${val(lr.vehicle)}</div>
      <div style="flex:1"><b>Driver:</b> ${val(lr.driver)}</div>
    </div>
    
    <div class="lr-row" style="display: flex; justify-content: space-between; margin-bottom: 15px; font-size: 10pt;">
      <div style="flex:1"><b>From:</b> ${val(lr.consignor.station)}</div>
      <div style="flex:1"><b>To:</b> ${val(lr.consignee.station)}</div>
    </div>

    <div class="lr-row" style="display: flex; gap: 15px; margin-bottom: 15px;">
      <div class="lr-box" style="flex: 1; border: 1px solid #2563eb; border-radius: 6px; padding: 15px 10px 10px; position: relative;">
        <span class="box-title" style="position: absolute; top: -10px; left: 10px; background: white; padding: 0 5px; font-size: 9pt; font-weight: bold; color: #2563eb;">CONSIGNOR</span>
        <div style="font-size: 10pt;">
          <b>${lr.consignor.name}</b><br>
          ${lr.consignor.address}<br>
          GST: ${val(lr.consignor.gst)} | Pin: ${val(lr.consignor.pin)}
        </div>
      </div>

      <div class="lr-box" style="flex: 1; border: 1px solid #2563eb; border-radius: 6px; padding: 15px 10px 10px; position: relative;">
        <span class="box-title" style="position: absolute; top: -10px; left: 10px; background: white; padding: 0 5px; font-size: 9pt; font-weight: bold; color: #2563eb;">CONSIGNEE</span>
        <div style="font-size: 10pt;">
          <b>${lr.consignee.name}</b><br>
          ${lr.consignee.address}<br>
          GST: ${val(lr.consignee.gst)} | Pin: ${val(lr.consignee.pin)}
        </div>
      </div>
    </div>

    <table class="grid-table" style="width: 100%; border-collapse: collapse; border: 1px solid #2563eb; font-size: 10pt; margin-bottom: 15px;">
      <thead>
        <tr style="background: #eff6ff; color: #1e3a8a;">
          <th style="border: 1px solid #2563eb; padding: 6px; text-align: left;">DESCRIPTION / NATURE OF GOODS</th>
          <th style="border: 1px solid #2563eb; padding: 6px; text-align: right; width: 80px;">WEIGHT</th>
          <th style="border: 1px solid #2563eb; padding: 6px; text-align: right; width: 100px;">FREIGHT</th>
          <th style="border: 1px solid #2563eb; padding: 6px; text-align: right; width: 120px;">AMOUNT</th>
        </tr>
      </thead>
      <tbody>
        ${lr.goods.map(g => `
          <tr>
            <td style="border: 1px solid #2563eb; padding: 6px;">
              <b>${g.desc}</b>
              ${g.details ? `<br><span style="font-size:9pt; color:#555;">${g.details}</span>` : ''}
            </td>
            <td style="border: 1px solid #2563eb; padding: 6px; text-align: right;">
              ${lr.hideDetails ? '-' : fmt(g.weight)}
            </td>
            <td style="border: 1px solid #2563eb; padding: 6px; text-align: right;">
              ${(lr.hideDetails || lr.isTBB) ? '-' : fmt(g.freight)}
            </td>
            <td style="border: 1px solid #2563eb; padding: 6px; text-align: right; font-weight: bold;">
              ${lr.isTBB ? 'To Be Billed' : fmt(g.amount)}
            </td>
          </tr>
        `).join('')}
        <tr><td style="border:1px solid #2563eb; height: 20px;"></td><td style="border:1px solid #2563eb;"></td><td style="border:1px solid #2563eb;"></td><td style="border:1px solid #2563eb;"></td></tr>
      </tbody>
      <tfoot>
        <tr>
            <td colspan="3" style="text-align:right; padding:5px; border:1px solid blue;">Total Freight</td>
            <td style="text-align:right; padding:5px; border:1px solid blue; font-weight:bold;">${lr.totals.amount}</td>
        </tr>
        
        ${lr.totals.other > 0 ? `
        <tr>
            <td colspan="3" style="text-align:right; padding:5px; border:1px solid blue;">
                Other Expenses (${lr.totals.otherDesc || 'Misc'})
            </td>
            <td style="text-align:right; padding:5px; border:1px solid blue;">${fmt(lr.totals.other)}</td>
        </tr>` : ''}
        <tr>
            <td colspan="3" style="text-align:right; padding:5px; border:1px solid blue;">Less: Advance</td>
            <td style="text-align:right; padding:5px; border:1px solid blue;">${lr.totals.advance}</td>
        </tr>
        <tr style="background:#f0f9ff;">
            <td colspan="3" style="text-align:right; padding:5px; border:1px solid blue; font-weight:bold; font-size:11pt;">GRAND TOTAL</td>
            <td style="text-align:right; padding:5px; border:1px solid blue; font-weight:bold; font-size:11pt;">${lr.totals.toPay}</td>
        </tr>
        </tfoot>

    </table>

    <div class="lr-row" style="display: flex; gap: 15px; margin-bottom: 20px;">
      <div class="lr-box" style="flex: 1; border: 1px solid #2563eb; border-radius: 6px; padding: 15px 10px 10px; position: relative;">
        <span class="box-title" style="position: absolute; top: -10px; left: 10px; background: white; padding: 0 5px; font-size: 9pt; font-weight: bold; color: #2563eb;">INSURANCE</span>
        <div style="font-size: 9pt; line-height: 1.4;">
          Co: ${val(lr.insurance.company)}<br>
          Policy: ${val(lr.insurance.policy)}<br>
          Amt: ${val(lr.insurance.amount)} | Date: ${fmtDate(lr.insurance.date)}
        </div>
      </div>

      <div class="lr-box" style="flex: 1; border: 1px solid #2563eb; border-radius: 6px; padding: 15px 10px 10px; position: relative;">
        <span class="box-title" style="position: absolute; top: -10px; left: 10px; background: white; padding: 0 5px; font-size: 9pt; font-weight: bold; color: #2563eb;">BANK DETAILS</span>
        <div style="font-size: 9pt; line-height: 1.4;">
          <b>${val(lr.bank.name)}</b><br>
          A/C: ${val(lr.bank.ac)}<br>
          IFSC: ${val(lr.bank.ifsc)}<br>
          GST Paid By: <b>${lr.gstBy}</b>
        </div>
      </div>
    </div>

    <div style="display: flex; justify-content: space-between; align-items: flex-end;">
      
      <div style="width: 65%; border: 1px solid #2563eb; border-radius: 6px; padding: 15px 10px 10px; position: relative;">
        <span class="box-title" style="position: absolute; top: -10px; left: 10px; background: white; padding: 0 5px; font-size: 9pt; font-weight: bold; color: #2563eb;">TERMS & CONDITIONS</span>
        <pre style="font-family: inherit; font-size: 7pt; white-space: pre-wrap; margin: 0;">${lr.terms}</pre>
      </div>

      <div style="text-align: center; width: 30%;">
        <div style="font-weight: bold; font-size: 10pt; margin-bottom: 30px;">For ${c.name}</div>
        <div style="border-top: 1px solid #2563eb; font-size: 9pt; padding-top: 5px;">Authorised Signature</div>
      </div>

    </div>

  </div>`;
  
  qs('#lr-print-area').innerHTML = html;
}

  function buildInvoicePrint(inv) {
    /* This function generates the HTML preview for Invoice (Matches new PDF look) */
    const linkedLR = localLrs.find(l => l.number === inv.lrNo);
    let billedToHTML = '';
    let paymentMode = "Receiver";
    
    if (linkedLR) {
        paymentMode = linkedLR.gstBy || "Receiver";
        const party = paymentMode === 'Sender' ? linkedLR.consignor : linkedLR.consignee;
        billedToHTML = `<div><b>${party.name}</b><br>${party.address}<br>GSTIN: ${party.gst}</div>`;
    } else {
        billedToHTML = `<div>${inv.to}</div>`;
    }

    const c = { name: qs('#cmp-name').value, address: qs('#cmp-address').value, contact: `GSTIN: ${qs('#cmp-gst').value} | Mobile: ${qs('#cmp-contact').value}` };
    const bank = { name: qs('#cmp-bank').value, ac: qs('#cmp-ac').value, ifsc: qs('#cmp-ifsc').value };

    const html = `
    <div class="lr-sheet a4-landscape" style="font-family: Helvetica, sans-serif; color: #333;">
      <div class="text-center mb-4"><h1 class="text-3xl font-bold text-blue-800 mb-1">${c.name}</h1><p class="text-sm text-gray-600">${c.address}</p><p class="text-sm text-gray-600 font-medium">${c.contact}</p><div class="w-full h-1 bg-blue-600 mt-3"></div></div>
      <h2 class="text-center text-xl font-bold text-blue-600 mb-6">TAX INVOICE</h2>
      <div class="flex justify-between text-sm mb-6"><div><p><b>Invoice No:</b> ${inv.number}</p><p><b>Date:</b> ${fmtDate(inv.date)}</p></div><div class="text-right"><p><b>LR Ref:</b> ${inv.lrNo}</p><p><b>(RCM) Payable By:</b> ${paymentMode} </p></div></div>
      <div class="border border-blue-600 rounded p-3 mb-6 relative"><span class="absolute -top-3 left-2 bg-white px-1 text-xs font-bold text-blue-600">BILLED TO ( ${paymentMode})</span>${billedToHTML}</div>
      <table class="w-full border-collapse border border-blue-600 mb-6 text-sm"><thead><tr class="bg-blue-50 text-blue-900"><th class="border border-blue-600 p-2 text-left">Description</th><th class="border border-blue-600 p-2 text-right w-32">Amount</th></tr></thead><tbody><tr><td class="border border-blue-600 p-2">Freight Charges for LR Ref: ${inv.lrNo}</td><td class="border border-blue-600 p-2 text-right">${fmt(inv.amount)}</td></tr><tr><td class="border border-blue-600 p-2">GST / Tax (0% under RCM)</td><td class="border border-blue-600 p-2 text-right">0.00</td></tr></tbody><tfoot><tr class="bg-gray-100 font-bold"><td class="border border-blue-600 p-2 text-right">TOTAL PAYABLE</td><td class="border border-blue-600 p-2 text-right">${fmt(inv.total)}</td></tr></tfoot></table>
      <div class="flex justify-between items-end mt-12"><div class="border border-blue-600 rounded p-3 relative w-1/2"><span class="absolute -top-3 left-2 bg-white px-1 text-xs font-bold text-blue-600">BANK DETAILS</span><p class="text-sm"><b>Bank:</b> ${bank.name}</p><p class="text-sm"><b>A/C:</b> ${bank.ac}</p><p class="text-sm"><b>IFSC:</b> ${bank.ifsc}</p></div><div class="text-center"><p class="font-bold text-sm mb-8">For ${c.name}</p><p class="text-xs border-t border-blue-600 pt-1">Authorised Signature</p></div></div>
      <div class="text-center text-xs text-gray-400 mt-8">* Tax payable by Recipient under Reverse Charge Mechanism (RCM).</div>
    </div>`;
    qs('#inv-print-area').innerHTML = html;
  }
  

  (function init() { if(qs('#lr-date')) qs('#lr-date').value = today(); if(qs('#inv-date')) qs('#inv-date').value = today(); })();
});