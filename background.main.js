// background.js

// Assigned to self for loader access
self.checkWeIntegrate = checkWeIntegrate;
self.submitReturnViaTab = submitReturnViaTab;

// ── We-Integrate ──────────────────────────────────────────────────────────────

async function checkWeIntegrate(rego) {
  const resp = await fetch('https://we-integrate.co.nz/node/batch/search', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      batchSearch: {
        hasFiles: false, type: "custom", columnsNg: [], limitColumns: [],
        search: rego.toLowerCase(), exactMatch: false, fullTextSearch: true,
        lastViews: [], damageStatuses: [], utcDateMode: false, utcOffset: 0, isPanelMode: false
      },
      accountCode: "SIMBACARHIRE"
    })
  });
  if (resp.status === 401 || resp.status === 403) throw new Error('Not logged into We-Integrate. Please log in first.');
  if (!resp.ok) throw new Error('We-Integrate search failed: ' + resp.status);
  return parseWeIntegrateResult(await resp.json(), rego);
}

function getMeta(metadata, name) {
  if (!Array.isArray(metadata)) return '';
  const e = metadata.find(m => m.name === name);
  return e ? (e.value || '').toString().trim() : '';
}

function parseWeIntegrateResult(data, rego) {
  const today = new Date();
  const pad = n => String(n).padStart(2, '0');
  const todayStr = today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate());
  let batches = Array.isArray(data) ? data : [];
  if (!batches.length && data && typeof data === 'object') {
    for (const k of Object.keys(data)) { if (Array.isArray(data[k])) { batches = data[k]; break; } }
  }
  if (!batches.length) return { found: false, reason: 'No batches found' };
  const regoUpper = rego.toUpperCase();
  const pool = batches.filter(b => getMeta(b.metadata, 'car_registration').toUpperCase() === regoUpper);
  if (!pool.length) return { found: false, reason: 'No matching rego in We-Integrate' };
  const latest = pool[0];
  const batchType = getMeta(latest.metadata, 'batch_type');
  const kms = getMeta(latest.metadata, 'kilometers');
  const notes = getMeta(latest.metadata, 'notes');
  console.log('[Simba] metadata:', JSON.stringify(latest.metadata));
  const dateAdded = (latest.dateAdded || '').toString().substring(0, 10);
  const fuelKeywords = /refuel|re-fuel|refuelling|refueling|needs fuel|fuel required|fuel not full|low fuel|no fuel|needs refuel/i;
  const needsRefuel = notes ? fuelKeywords.test(notes) : false;
  console.log('[Simba Return] notes:', notes, 'needsRefuel:', needsRefuel);
  if (!batchType) return { found: false, reason: 'Could not read batch type' };
  if (batchType.toLowerCase() !== 'check in') return { found: false, reason: 'Latest batch is "' + batchType + '", not Check In' };
  if (dateAdded !== todayStr) return { found: false, reason: 'Check In found but date is ' + dateAdded + ', not today' };
  if (!kms || kms === '0') return { found: true, checkInToday: true, noKms: true, reason: 'No KMs input for this batch', kms: null, needsRefuel };
  return { found: true, checkInToday: true, noKms: false, kms, needsRefuel, notes };
}

// ── Hidden tab submit ─────────────────────────────────────────────────────────

async function submitReturnViaTab(updateUrl, kms, needsRefuel) {
  if (!updateUrl || !updateUrl.startsWith('https://bookings.rentalcarmanager.com/')) {
    throw new Error('Invalid booking URL: ' + updateUrl);
  }
  return new Promise((resolve, reject) => {
    let tabId = null;
    let done = false;
    function cleanup() {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      if (tabId !== null) { chrome.tabs.remove(tabId, () => { chrome.runtime.lastError; }); tabId = null; }
    }
    function onUpdated(tid, info) {
      if (tid !== tabId || info.status !== 'complete') return;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      let attempts = 0;
      const poll = () => {
        attempts++;
        chrome.scripting.executeScript({
          target: { tabId },
          func: () => { const el = document.querySelector('#hidResNo'); return el ? el.value : ''; }
        }, (results) => {
          if (chrome.runtime.lastError) { cleanup(); reject(new Error('Poll error')); return; }
          const resNo = results && results[0] ? results[0].result : '';
          if (resNo && resNo !== '0') {
            chrome.scripting.executeScript({
              target: { tabId },
              func: fillAndSubmit,
              args: [kms, needsRefuel]
            }, (submitResults) => {
              setTimeout(() => {
                done = true;
                cleanup();
                if (chrome.runtime.lastError) { reject(new Error('Injection failed')); return; }
                const r = submitResults && submitResults[0] ? submitResults[0].result : null;
                Promise.resolve(r).then(res => {
                  if (res && res.success) resolve(res);
                  else reject(new Error(res ? res.error : 'Unknown error'));
                }).catch(e => reject(new Error(String(e))));
              }, needsRefuel ? 9000 : 3000);
            });
          } else if (attempts >= 30) {
            done = true; cleanup();
            reject(new Error('RCM page did not load booking data in time'));
          } else {
            setTimeout(poll, 500);
          }
        });
      };
      setTimeout(poll, 1500);
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.create({ url: updateUrl, active: false }, (tab) => {
      if (chrome.runtime.lastError) { reject(new Error('Tab create failed')); return; }
      tabId = tab.id;
    });
    setTimeout(() => { if (!done) { cleanup(); reject(new Error('Timed out')); } }, 40000);
  });
}

// Runs inside the booking tab
async function fillAndSubmit(kmsValue, needsRefuel) {
  try {
    const delay = ms => new Promise(res => setTimeout(res, ms));

    function setSelect(id, value) {
      const el = document.querySelector(id);
      if (!el) return;
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function setInput(id, value) {
      const el = document.querySelector(id);
      if (!el) return;
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // Time calculations
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const rawMins = now.getMinutes();
    const roundedMins = Math.round(rawMins / 5) * 5;
    const finalHour = roundedMins === 60 ? now.getHours() + 1 : now.getHours();
    const finalMins = roundedMins === 60 ? 0 : roundedMins;
    const todayDate = pad(now.getDate()) + '/' + pad(now.getMonth() + 1) + '/' + now.getFullYear();
    const roundedTime = pad(finalHour) + ':' + pad(finalMins);

    // ── STEP 1: Booking Fees tab first (if refuel needed) ──
    if (needsRefuel) {
      const feesTab = document.querySelector('#lbtab3, a[href="#tab3"]');
      if (feesTab) feesTab.click();
      await delay(1500);

      // Tick Re-Fuel fees in #tblExtras
      const rows = document.querySelectorAll('#tblExtras tr[id^="extraid"]');
      rows.forEach(row => {
        const title = (row.getAttribute('title') || '').trim();
        const isAdmin = /re.?fuel\s+admin/i.test(title);
        const isFee = /re.?fuel\s+fee/i.test(title) && !isAdmin;
        if (isAdmin || isFee) {
          const chk = row.querySelector('input[type="checkbox"]');
          if (chk) { chk.checked = true; chk.value = 'true'; }
          if (isAdmin) {
            const amt = row.querySelector('input[name^="txtExtTot"]');
            if (amt) { amt.value = '35.00'; }
          }
          console.log('[Simba] Fee ticked:', title);
        }
      });
      if (typeof displTotal === 'function') displTotal();
      await delay(500);
    }

    // ── STEP 2: Booking Details tab ──
    const tab2 = document.querySelector('#lbtab2, a[href="#tab2"]');
    if (tab2) tab2.click();
    await delay(800);

    // Set Type = Returned
    const typeSelect = document.querySelector('#cmbType');
    if (typeSelect) {
      const returnedOption = Array.from(typeSelect.options).find(o => o.text.trim() === 'Returned');
      if (returnedOption) {
        typeSelect.value = returnedOption.value;
        typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // Set Fuel In = Full
    setSelect('#cmbFuelIn', 'Full');

    // Set Kms In
    setInput('#txtKmsIn', kmsValue);

    await delay(800);

    // Set Actual Dropoff date/time via combodate
    const actDateHidden = document.querySelector('#ActualDropOffDate');
    if (actDateHidden) {
      const dateParent = actDateHidden.closest('.col2_2') || actDateHidden.parentElement;
      const dateSelects = dateParent ? dateParent.querySelectorAll('select') : [];
      dateSelects.forEach(sel => {
        const opts = Array.from(sel.options).map(o => parseInt(o.value)).filter(v => !isNaN(v));
        const max = Math.max(...opts), min = Math.min(...opts);
        if (max <= 31 && min >= 1 && opts.length <= 31) sel.value = now.getDate();
        else if (max <= 12 && min >= 1 && opts.length <= 12) sel.value = now.getMonth() + 1;
        else if (min >= 2020) sel.value = now.getFullYear();
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
      actDateHidden.value = todayDate;
    }

    const actTimeHidden = document.querySelector('#ActualDropOffTime');
    if (actTimeHidden) {
      const timeParent = actTimeHidden.closest('.col2_2') || actTimeHidden.parentElement;
      const hourSel = timeParent ? timeParent.querySelector('select.hour') : null;
      const minSel = timeParent ? timeParent.querySelector('select.minute') : null;
      if (hourSel) { hourSel.value = finalHour; hourSel.dispatchEvent(new Event('change', { bubbles: true })); }
      if (minSel) { minSel.value = finalMins; minSel.dispatchEvent(new Event('change', { bubbles: true })); }
      actTimeHidden.value = roundedTime;
    }

    if (typeof jQuery !== 'undefined') {
      jQuery('#ActualDropOffDate').val(todayDate).trigger('change');
      jQuery('#ActualDropOffTime').val(roundedTime).trigger('change');
      jQuery('#rowActualDropoff .hour').val(finalHour).trigger('change');
      jQuery('#rowActualDropoff .minute').val(finalMins).trigger('change');
    }

    await delay(500);

    // ── STEP 3: Submit ──
    if (typeof jQuery !== 'undefined') {
      jQuery('.ui-dialog:visible .ui-button:contains("Ok")').click();
      jQuery('.ui-dialog:visible .ui-button:contains("OK")').click();
    }

    await delay(300);

    if (typeof submitForm === 'function') {
      submitForm();
    } else {
      const btn = document.querySelector('#btnUpdate');
      if (btn) btn.click();
    }

    return { success: true, response: 'Submitted' };

  } catch(e) {
    return { success: false, error: e.message };
  }
}
