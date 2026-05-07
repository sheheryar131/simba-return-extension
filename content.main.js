// content.js - Injected into RCM Daily Activity page
// Scans dropoff list, checks We-Integrate, injects "Mark as Returned" buttons

(function () {
  'use strict';

  // Avoid running multiple times
  if (window.__simbaReturnManagerLoaded) return;
  window.__simbaReturnManagerLoaded = true;

  const STYLE = `
    .simba-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      margin-left: 5px;
      font-size: 11px;
      font-weight: 500;
      border: 1px solid transparent;
      border-radius: 3px;
      cursor: pointer;
      transition: all 0.15s ease;
      white-space: nowrap;
      vertical-align: middle;
      font-family: inherit;
      line-height: 1.4;
    }
    .simba-btn-ready {
      background: #1565c0;
      color: #fff;
      border-color: #1565c0;
      display: block;
      width: 100%;
      text-align: center;
      margin-left: 0;
      margin-top: 4px;
      box-sizing: border-box;
    }
    .simba-btn-ready:hover {
      background: #0d47a1;
      border-color: #0d47a1;
    }
    .simba-btn-loading {
      background: #f5f5f5;
      color: #888;
      border-color: #ddd;
      cursor: not-allowed;
    }
    .simba-btn-success {
      background: #2e7d32;
      color: #fff;
      border-color: #2e7d32;
      cursor: default;
      display: block;
      width: 100%;
      text-align: center;
      margin-left: 0;
      margin-top: 4px;
      box-sizing: border-box;
    }
    .simba-btn-error {
      background: #fff3f3;
      color: #c62828;
      border-color: #ffcdd2;
      cursor: default;
      font-size: 10px;
      max-width: 200px;
      white-space: normal;
      line-height: 1.3;
      padding: 3px 6px;
    }
    .simba-btn-checking {
      background: #fffde7;
      color: #f57f17;
      border-color: #fff176;
      cursor: not-allowed;
    }
    .simba-spinner {
      display: inline-block;
      width: 10px;
      height: 10px;
      border: 2px solid rgba(255,255,255,0.3);
      border-top-color: #fff;
      border-radius: 50%;
      animation: simba-spin 0.7s linear infinite;
    }
    @keyframes simba-spin {
      to { transform: rotate(360deg); }
    }
    .simba-status-bar {
      position: fixed;
      bottom: 16px;
      right: 16px;
      background: #1a1a2e;
      color: #e0e0e0;
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 12px;
      font-family: monospace;
      z-index: 99999;
      box-shadow: 0 4px 20px rgba(0,0,0,0.4);
      max-width: 320px;
      border-left: 3px solid #4caf50;
      transition: opacity 0.3s;
    }
    .simba-status-bar.checking { border-left-color: #ff9800; }
    .simba-status-bar.done { border-left-color: #4caf50; }
    .simba-status-bar.hidden { opacity: 0; pointer-events: none; }
  `;

  injectStyles(STYLE);

  // Wait for the dropoff table to be present then process
  waitForDropoffList();

  function waitForDropoffList() {
    const observer = new MutationObserver(() => {
      if (findDropoffTable()) {
        observer.disconnect();
        setTimeout(processDropoffList, 800);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // Also try immediately
    if (findDropoffTable()) {
      setTimeout(processDropoffList, 800);
    }
  }

  function findDropoffTable() {
    // Look for "Dropoff list" heading
    const headers = document.querySelectorAll('h2, h3, h4, .table-title, caption');
    for (const h of headers) {
      if (h.textContent.toLowerCase().includes('dropoff list')) return h;
    }
    // Fallback: find table containing PHOTOS buttons
    const photosBtns = document.querySelectorAll('a.btn, button, a');
    for (const btn of photosBtns) {
      if (btn.textContent.trim().toUpperCase() === 'PHOTOS') return btn.closest('table');
    }
    return null;
  }

  async function processDropoffList() {
    const rows = getDropoffRows();
    if (!rows.length) {
      console.log('[Simba Return] No dropoff rows found.');
      return;
    }

    showStatusBar(`Checking ${rows.length} vehicle(s) against We-Integrate...`, 'checking');

    let checked = 0;
    let readyCount = 0;

    for (const row of rows) {
      const { rego, resNo, updateUrl, photosCell, tr } = row;
      if (!rego || !photosCell) continue;

      checked++;
      showStatusBar(`Checking ${checked}/${rows.length}: ${rego}`, 'checking');

      try {
        const result = await sendMessage({ type: 'CHECK_WE_INTEGRATE', rego });

        if (!result.success) {
          console.warn(`[Simba Return] ${rego}: ${result.error}`);
          continue;
        }

        const data = result.data;

        if (data.found && data.checkInToday) {
          readyCount++;
          if (data.noKms) {
            injectErrorButton(photosCell, rego, '⚠ No KMs in We-Integrate');
          } else {
            injectReturnButton(photosCell, rego, resNo, updateUrl, data.kms, data.needsRefuel === true, data.notes || "", tr);
          }
        }
        // If not found / not check in today → no button injected, row stays clean

      } catch (e) {
        console.error(`[Simba Return] Error checking ${rego}:`, e);
      }

      // Small delay to avoid hammering We-Integrate
      await sleep(600);
    }

    showStatusBar(
      `Done. ${readyCount} vehicle(s) ready to return.`,
      'done',
      4000
    );
  }

  function getDropoffRows() {
    const rows = [];

    // Find all table rows that contain a PHOTOS button/link
    const allRows = document.querySelectorAll('tr');

    for (const tr of allRows) {
      // Skip header rows
      if (tr.querySelector('th')) continue;

      // Find PHOTOS button/link in this row
      let photosCell = null;
      const cells = tr.querySelectorAll('td');
      for (const td of cells) {
        const links = td.querySelectorAll('a, button');
        for (const link of links) {
          if (link.textContent.trim().toUpperCase() === 'PHOTOS') {
            photosCell = td;
            break;
          }
        }
        if (photosCell) break;
      }

      if (!photosCell) continue;

      // Extract rego from Vehicle column
      const rego = extractRegoFromRow(tr);
      if (!rego) continue;

      // Extract reservation number from the Update label onclick
      let updateUrl = null;
      let resNo = null;
      const allEls = tr.querySelectorAll('[onclick]');
      for (const el of allEls) {
        const onclick = el.getAttribute('onclick') || '';
        const m = onclick.match(/reservations\/update\/booking\/(\d+)/i);
        if (m) { resNo = m[1]; break; }
      }
      if (resNo) {
        updateUrl = 'https://bookings.rentalcarmanager.com/reservations/update/booking/' + resNo + '/2';
      }

      if (rego && photosCell) {
        rows.push({ rego, resNo, updateUrl, photosCell, tr });
      }
    }

    return rows;
  }

  function extractRegoFromRow(tr) {
    const cells = tr.querySelectorAll('td');

    // Strategy: find the Vehicle cell — it contains a long VIN number (12+ digits)
    // Cell text looks like: "Compact SUV CX-3 DQ57FX SYD353 232208015320"
    // The rego is the token JUST BEFORE the location code (SYD/MEL/etc + digits)
    const locationPattern = /^(SYD|MEL|BNE|PER|ADL|CBR|HBA|DAR|CA|SR|CNS)\d+$/i;
    const vinPattern = /^\d{10,}$/;
    const regoPattern = /^[A-Z0-9]{4,7}$/i;
    const excludePattern = /^(CX|MG|GS|ZS|HS|CS|RX|SX|CRV|RAV|SUV|EV|MG3|MG5|GS8|HS|CS|ZS|CX3|CX5|CX7|CX9|UTE|VAN|BUS)$/i;

    for (const td of cells) {
      const text = td.textContent.trim();
      // Only look in cells that contain a VIN-like number (the Vehicle column)
      if (!vinPattern.test(text.split(/\s+/).find(t => vinPattern.test(t)) || '')) continue;

      const tokens = text.split(/\s+/);
      // Find token just before a location code (SYD271, MEL061 etc)
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i].toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (locationPattern.test(tokens[i])) {
          // The rego should be the token immediately before this location code
          if (i > 0) {
            const candidate = tokens[i - 1].toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (candidate.length >= 4 && candidate.length <= 7 &&
                /[A-Z]/.test(candidate) && /[0-9]/.test(candidate) &&
                !excludePattern.test(candidate)) {
              return candidate;
            }
          }
        }
      }

      // Fallback: find any token that looks like a rego in this cell
      for (const token of tokens) {
        const t = token.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (t.length >= 4 && t.length <= 7 &&
            /[A-Z]/.test(t) && /[0-9]/.test(t) &&
            !locationPattern.test(t) && !vinPattern.test(t) &&
            !excludePattern.test(t)) {
          return t;
        }
      }
    }

    // Fallback: PHOTOS link href
    const photosLink = tr.querySelector('a');
    if (photosLink) {
      const href = photosLink.href || '';
      const regoMatch = href.match(/rego=([A-Z0-9]{4,8})/i);
      if (regoMatch) return regoMatch[1].toUpperCase();
    }

    return null;
  }

  function injectReturnButton(photosCell, rego, resNo, updateUrl, kms, needsRefuel, notes, tr) {
    if (photosCell.querySelector('.simba-btn')) return;

    // Highlight the row immediately — before button is even clicked
    const rowEl = tr || photosCell.closest('tr');
    if (rowEl) {
      rowEl.style.backgroundColor = '#e8f5e9';
      // Also highlight the next row if it's a notes/sub-row
      const next = rowEl.nextElementSibling;
      if (next && !next.querySelector('button, input[type="button"]') && next.querySelector('td')) {
        next.style.backgroundColor = '#e8f5e9';
      }
    }

    const btn = document.createElement('button');
    btn.className = 'simba-btn simba-btn-ready';
    btn.innerHTML = 'Mark as Returned';

    btn.title = '';
    const defaultText = 'Mark as Returned';
    const hoverText = notes ? notes : 'No notes';
    btn.innerHTML = defaultText;

    btn.addEventListener('mouseenter', () => {
      btn.innerHTML = hoverText;
    });
    btn.addEventListener('mouseleave', () => {
      btn.innerHTML = defaultText;
    });

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await handleMarkAsReturned(btn, rego, resNo, updateUrl, kms, needsRefuel);
    });

    // Put button on its own line below PHOTOS
    const br = document.createElement('br');
    photosCell.appendChild(br);
    photosCell.appendChild(btn);
  }

  function injectErrorButton(photosCell, rego, message) {
    if (photosCell.querySelector('.simba-btn')) return;

    const btn = document.createElement('button');
    btn.className = 'simba-btn simba-btn-error';
    btn.textContent = message;
    btn.title = rego + ': ' + message;
    btn.disabled = true;

    photosCell.appendChild(btn);
  }

  async function handleMarkAsReturned(btn, rego, resNo, updateUrl, kms, needsRefuel) {
    setButtonState(btn, 'loading', '<span class="simba-spinner"></span> Submitting...');
    try {
      const submitResp = await sendMessage({ type: 'SUBMIT_RETURN', updateUrl, kms, needsRefuel: needsRefuel === true });
      if (!submitResp.success) throw new Error(submitResp.error || 'Submit failed');
      setButtonState(btn, 'success', '✓ Returned');
      btn.title = rego + ' marked as returned. KMs: ' + kms;
      // Deepen row highlight on success
      const successRow = btn.closest('tr');
      if (successRow) successRow.style.backgroundColor = '#c8e6c9';
    } catch (err) {
      console.error('[Simba Return] Error:', err);
      setButtonState(btn, 'error', '✗ ' + (err.message || 'Error'));
      btn.title = err.message;
      setTimeout(() => {
        setButtonState(btn, 'ready', '↺ Retry');
        btn.disabled = false;
      }, 3000);
    }
  }

  function extractBookingPayload(html, resNo, kmsFromWeIntegrate) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    // RCM booking page stores data in JS variables or hidden inputs
    // Extract from script tags
    const scripts = doc.querySelectorAll('script');
    let bookingData = null;

    for (const script of scripts) {
      const content = script.textContent;

      // Look for the booking data object
      if (content.includes('saveBooking') || content.includes('bktyp') || content.includes('resno')) {
        bookingData = content;
        break;
      }
    }

    // Build payload from what we know + scraped data
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const nowStr = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    // Extract key values from the page HTML
    const getValue = (pattern) => {
      const m = html.match(pattern);
      return m ? m[1] : '';
    };

    // Try to extract from hidden inputs or JS variables
    const carid = getValue(/['"']carid['"]:\s*['"]?(\d+)/i) || getValue(/name="carid"[^>]*value="(\d+)"/i) || '';
    const custid = getValue(/['"']custid['"]:\s*['"]?(\d+)/i) || getValue(/name="custid"[^>]*value="(\d+)"/i) || '';
    const catid = getValue(/['"']catid['"]:\s*['"]?(\d+)/i) || getValue(/name="catid"[^>]*value="(\d+)"/i) || '';
    const kmsout = getValue(/['"']kmsout['"]:\s*['"]?(\d+)/i) || getValue(/Kms Out[^>]*>([0-9]+)/i) || '';
    const insid = getValue(/['"']insid['"]:\s*['"]?(\d+)/i) || '';
    const kmsid = getValue(/['"']kmsid['"]:\s*['"]?(\d+)/i) || '4';
    const brand = getValue(/['"']brand['"]:\s*['"]?(\d+)/i) || '1';
    const ploc = getValue(/['"']ploc['"]:\s*['"]?(\d+)/i) || '9';
    const dloc = getValue(/['"']dloc['"]:\s*['"]?(\d+)/i) || '9';
    const pdate = getValue(/['"']pdate['"]:\s*['"]([^'"]+)/i) || '';
    const ddate = getValue(/['"']ddate['"]:\s*['"]([^'"]+)/i) || nowStr;
    const notes = getValue(/['"']notes['"]:\s*['"]([^'"]*)/i) || '';
    const rates = getValue(/['"']rates['"]:\s*(\[[^\]]+\])/i) || '[]';
    const exfee = getValue(/['"']exfee['"]:\s*(\[[^\]]*\])/i) || '[]';
    const exdrivers = getValue(/['"']exdrivers['"]:\s*(\[[^\]]*\])/i) || '[]';

    const payload = {
      resmode: 'update',
      restype: 'booking',
      resno: resNo,
      bktyp: '6',
      bnonrev: 'false',
      insheet: 'true',
      ratetype: '0',
      catid,
      custid,
      compid: '0',
      carid,
      brand,
      ploc,
      coll: '',
      pdate,
      dloc,
      drop: '',
      ddate,
      yage: '25',
      notrav: '1',
      trans: '0',
      aruse: '',
      arriv: '',
      depar: '',
      source: '',
      ccode: '',
      refer: '',
      refnm: '',
      agency: '',
      agent: '',
      agntem: '',
      refno: resNo,
      kmsout,
      kmsin: kmsFromWeIntegrate,
      kmscost: '0.00',
      flout: 'Full',
      flin: 'Full',
      flcost: '0.00',
      notes,
      discid: '',
      kmsid,
      insid,
      recalckmcost: 'true',
      currentlocation: '9',
      cancelreason: '0',
      exdrivers,
      afthrspickup: 'false',
      afthrsdropoff: 'false',
      actualpickup: '',
      actualdropoff: nowStr,
      dropoffinstruct: '4',
      agentcommission: '',
      agentcollect: '',
      closebooking: '0',
      operator: '0',
      quotestatid: '0',
      packid: '0',
      scanid: '0',
      rates,
      exfee,
      exdetail: '[]',
      accinsurance: '[]',
      paymenttypeid: '0',
      tntcode: 'AuSimbaCarHire759',
      custCompanyCreated: 'false',
      initCompID: '0'
    };

    return payload;
  }

  // ── UI Helpers ─────────────────────────────────────────────────────────────

  function setButtonState(btn, state, html) {
    btn.className = `simba-btn simba-btn-${state}`;
    btn.innerHTML = html;
    btn.disabled = (state === 'loading' || state === 'success');
  }

  let statusBarEl = null;
  let statusTimeout = null;

  function showStatusBar(message, type = 'checking', autoDismissMs = 0) {
    if (!statusBarEl) {
      statusBarEl = document.createElement('div');
      statusBarEl.className = 'simba-status-bar';
      document.body.appendChild(statusBarEl);
    }
    statusBarEl.textContent = `🚗 Simba Return: ${message}`;
    statusBarEl.className = `simba-status-bar ${type}`;
    statusBarEl.classList.remove('hidden');

    if (statusTimeout) clearTimeout(statusTimeout);
    if (autoDismissMs > 0) {
      statusTimeout = setTimeout(() => {
        statusBarEl.classList.add('hidden');
      }, autoDismissMs);
    }
  }

  function injectStyles(css) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
  }

  // ── Utilities ──────────────────────────────────────────────────────────────

  function sendMessage(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(response);
        }
      });
    });
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

})();
