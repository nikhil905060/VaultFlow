/* ============================================================================
   1. INDEPENDENT INSTANT APP LOCK (Hardware Fingerprint + 4-Digit PIN)
   Runs first & independently so UI bugs can never freeze the lock screen.
   ============================================================================ */
(function initIndependentLock() {
  var PIN_KEY = 'vf_pin_v1';
  var CUSTOM_FLAG = 'vf_pin_custom_v1';
  var BIO_KEY = 'vf_bio_enabled_v1';
  var DEFAULT_PIN = '0000';

  var entered = '';
  var locked = true;
  var suppressUntil = 0;
  var lastBioPromptMs = 0;
  var unlockTimer = null;

  function getSavedPin() {
    try {
      var p = localStorage.getItem(PIN_KEY);
      if (p && /^\d{4}$/.test(p)) return p;
    } catch (_) {}
    return DEFAULT_PIN;
  }

  function hasCustomPin() {
    try { return localStorage.getItem(CUSTOM_FLAG) === '1'; } catch (_) { return false; }
  }

  function isBioEnabled() {
    try {
      var v = localStorage.getItem(BIO_KEY);
      return v === null ? true : v === '1';
    } catch (_) {
      return true;
    }
  }

  function canUseBioHardware() {
    try {
      return !!(window.AndroidNative && typeof window.AndroidNative.canUseBiometric === 'function' && window.AndroidNative.canUseBiometric());
    } catch (_) {
      return false;
    }
  }

  function renderDots() {
    var dots = document.querySelectorAll('#pinDots .pin-dot');
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.remove('filled', 'current');
      if (i < entered.length) {
        dots[i].classList.add('filled');
      } else if (i === entered.length) {
        dots[i].classList.add('current');
      }
    }
  }

  function setPinError(msg) {
    var el = document.getElementById('pinError');
    if (el) el.textContent = msg || '';
  }

  function shakeDots() {
    var wrap = document.getElementById('pinDots');
    if (!wrap) return;
    wrap.classList.remove('shake');
    void wrap.offsetWidth;
    wrap.classList.add('shake');
    setTimeout(function () {
      wrap.classList.remove('shake');
    }, 420);
  }

  function updateBioButtonState() {
    var btn = document.getElementById('bioUnlockBtn');
    if (!btn) return;
    var ready = isBioEnabled() && canUseBioHardware();
    btn.classList.toggle('disabled', !ready);
  }

  function unlockSuccess() {
    locked = false;
    entered = '';
    setPinError('');
    renderDots();

    var screen = document.getElementById('lockScreen');
    if (screen && !screen.classList.contains('hidden')) {
      screen.classList.remove('lock-entering');
      screen.classList.add('unlocking');
      clearTimeout(unlockTimer);
      unlockTimer = setTimeout(function () {
        if (!locked) {
          screen.classList.add('hidden');
          screen.classList.remove('unlocking');
        }
      }, 290);
    }

    if (window.VF && window.VF.ui && window.VF.ui.playLaunchAnim) {
      window.VF.ui.playLaunchAnim();
    }
  }

  function triggerBiometric(isManualTap) {
    if (!locked) return;
    if (!isBioEnabled()) {
      if (isManualTap) setPinError('Fingerprint unlock is turned off in Settings');
      return;
    }
    if (!canUseBioHardware()) {
      if (isManualTap) setPinError('Fingerprint sensor unavailable on this device');
      return;
    }
    var now = Date.now();
    if (!isManualTap && (now - lastBioPromptMs) < 1400) return;
    lastBioPromptMs = now;

    try {
      if (window.AndroidNative && window.AndroidNative.authenticateBiometric) {
        suppressUntil = Date.now() + 8000;
        window.AndroidNative.authenticateBiometric();
      }
    } catch (_) {}
  }

  function lockNow(autoPromptBio) {
    clearTimeout(unlockTimer);
    locked = true;
    entered = '';
    setPinError('');
    renderDots();
    updateBioButtonState();

    var screen = document.getElementById('lockScreen');
    if (screen) {
      screen.classList.remove('unlocking', 'hidden', 'lock-entering');
      void screen.offsetWidth;
      screen.classList.add('lock-entering');
    }

    if (autoPromptBio && isBioEnabled() && canUseBioHardware()) {
      setTimeout(function () {
        triggerBiometric(false);
      }, 240);
    }
  }

  function showPinHelp() {
    if (!hasCustomPin()) {
      setPinError('Default PIN is 0000 (change anytime in Settings)');
    } else if (isBioEnabled() && canUseBioHardware()) {
      setPinError('Tap Fingerprint icon to unlock, then set a new PIN in Settings');
    } else {
      setPinError('Enter your 4-digit PIN (or command "pin 1234" once unlocked)');
    }
  }

  function handleKey(k, btnEl) {
    if (!locked) return;

    if (btnEl) {
      btnEl.classList.add('pressed');
      setTimeout(function () { btnEl.classList.remove('pressed'); }, 140);
    }

    try {
      if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(10);
    } catch (_) {}

    if (k === 'bio') {
      triggerBiometric(true);
      return;
    }
    if (k === 'del') {
      entered = entered.slice(0, -1);
      setPinError('');
      renderDots();
      return;
    }
    if (/^\d$/.test(k) && entered.length < 4) {
      entered += k;
      setPinError('');
      renderDots();
      if (entered.length === 4) {
        if (entered === getSavedPin()) {
          try { if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(16); } catch (_) {}
          setTimeout(unlockSuccess, 110);
        } else {
          try { if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(32); } catch (_) {}
          setPinError('Incorrect PIN');
          shakeDots();
          entered = '';
          setTimeout(renderDots, 200);
        }
      }
    }
  }

  window.onBiometricResult = function (ok, msg) {
    if (ok) {
      try { if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(16); } catch (_) {}
      unlockSuccess();
    } else if (msg && !/cancel|pin|negative|user/i.test(String(msg))) {
      setPinError(String(msg));
    }
  };

  function bindLockDom() {
    var pad = document.getElementById('pinPad');
    if (pad) {
      pad.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-k]');
        if (!btn) return;
        handleKey(btn.getAttribute('data-k'), btn);
      });
    }

    var helpBtn = document.getElementById('lockHelpBtn');
    if (helpBtn) helpBtn.addEventListener('click', showPinHelp);

    var hintBtn = document.getElementById('pinHintBtn');
    if (hintBtn) hintBtn.addEventListener('click', showPinHelp);

    lockNow(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindLockDom);
  } else {
    bindLockDom();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (Date.now() < suppressUntil) return;
      lockNow(false);
    } else if (locked) {
      updateBioButtonState();
      if (isBioEnabled() && canUseBioHardware()) {
        setTimeout(function () { triggerBiometric(false); }, 240);
      }
    }
  });

  window.addEventListener('pagehide', function () {
    if (Date.now() < suppressUntil) return;
    lockNow(false);
  });

  window.VF = window.VF || {};
  window.VF.lock = {
    lock: function () { lockNow(false); },
    unlock: unlockSuccess,
    isLocked: function () { return locked; },
    canUseBio: canUseBioHardware,
    isBioEnabled: isBioEnabled,
    setBioEnabled: function (val) {
      localStorage.setItem(BIO_KEY, val ? '1' : '0');
      updateBioButtonState();
    },
    setPin: function (newPin) {
      if (!/^\d{4}$/.test(String(newPin))) return false;
      localStorage.setItem(PIN_KEY, String(newPin));
      localStorage.setItem(CUSTOM_FLAG, '1');
      return true;
    },
    onResume: function () {
      updateBioButtonState();
      if (locked && isBioEnabled() && canUseBioHardware()) {
        setTimeout(function () { triggerBiometric(false); }, 240);
      }
    },
    suppressBriefly: function (ms) {
      suppressUntil = Date.now() + (ms || 15000);
    }
  };
})();

/* ============================================================================
   2. ON-SCREEN JS ERROR BANNER
   ============================================================================ */
(function initErrorBanner() {
  function showBanner(msg) {
    var b = document.getElementById('errBanner');
    var t = document.getElementById('errText');
    if (b && t) {
      t.textContent = 'JS Error: ' + String(msg).slice(0, 180);
      b.classList.remove('hidden');
    }
  }
  window.addEventListener('error', function (e) {
    showBanner((e && e.message) ? e.message + ' (L' + (e.lineno || 0) + ')' : 'Unknown error');
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason ? (e.reason.message || String(e.reason)) : 'Promise rejected';
    showBanner(r);
  });
  document.addEventListener('DOMContentLoaded', function () {
    var c = document.getElementById('errClose');
    if (c) c.addEventListener('click', function () {
      var b = document.getElementById('errBanner');
      if (b) b.classList.add('hidden');
    });
  });
})();

/* ============================================================================
   3. CORE NAMESPACE, SCHEMA NORMALIZER, DUAL-LAYER STORAGE & APPEARANCE
   ============================================================================ */
(function initCore() {
  var VF = window.VF || {};
  window.VF = VF;

  var STORAGE_PRIMARY = 'vf_ledger_primary_v1';
  var STORAGE_BACKUP = 'vf_ledger_backup_v1';
  var STORAGE_SNAP_PREFIX = 'vf_daily_snap_';
  var STORAGE_LAST_FILE_BACKUP = 'vf_last_file_backup_day';
  var STORAGE_PREFS = 'vf_prefs_v1';
  var IDB_NAME = 'VaultFlowDB';
  var IDB_STORE = 'kv';

  var DEFAULT_PREFS = {
    mask: false,
    theme: 'light',
    font: 'inter',
    colInput: '#111318',
    colOutput: '#10B981',
    colCredit: '#10B981',
    colDebit: '#EF4444'
  };

  VF.prefs = Object.assign({}, DEFAULT_PREFS);
  VF.state = null;

  /* ---------- Utilities ---------- */
  VF.esc = function (str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  VF.round2 = function (n) {
    var num = Number(n);
    if (!isFinite(num)) return 0;
    return Math.round(num * 100) / 100;
  };

  VF.todayKey = function (ms) {
    var d = ms ? new Date(ms) : new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  };

  VF.formatTs = function (ms) {
    var d = new Date(ms || Date.now());
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var h = d.getHours();
    var ampm = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12 || 12;
    var min = String(d.getMinutes()).padStart(2, '0');
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear() + ', ' + h12 + ':' + min + ' ' + ampm;
  };

  VF.toDateTimeLocal = function (ms) {
    var d = new Date(ms || Date.now());
    var pad = function (v) { return String(v).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  };

  VF.fmt = function (n) {
    var num = VF.round2(n);
    var sign = num < 0 ? '-' : '';
    var abs = Math.abs(num);
    var parts = abs.toFixed(abs % 1 === 0 ? 0 : 2).split('.');
    var intPart = parts[0];
    var last3 = intPart.slice(-3);
    var other = intPart.slice(0, -3);
    if (other !== '') {
      last3 = ',' + last3;
      other = other.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    }
    return sign + '₹' + other + last3 + (parts[1] ? '.' + parts[1] : '');
  };

  VF.fmtMasked = function (n) {
    if (VF.prefs && VF.prefs.mask) return '₹••••';
    return VF.fmt(n);
  };

  var toastTimer = null;
  var toastHideTimer = null;
  VF.toast = function (msg, isErr) {
    var el = document.getElementById('toast');
    if (!el) return;
    clearTimeout(toastTimer);
    clearTimeout(toastHideTimer);
    el.textContent = String(msg);
    el.className = 'toast' + (isErr ? ' err' : '');
    void el.offsetWidth;
    el.classList.add('show');
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
      toastHideTimer = setTimeout(function () {
        el.classList.add('hidden');
      }, 280);
    }, 2500);
  };

  /* ---------- Crisp Monochrome SVG Helper ---------- */
  VF.svg = function (name) {
    var icons = {
      eye: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
      eyeOff: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>',
      sun: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>',
      moon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>',
      plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
      arrowUpRight: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline></svg>',
      arrowDownLeft: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="17" y1="7" x2="7" y2="17"></line><polyline points="17 17 7 17 7 7"></polyline></svg>',
      users: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
      repeat: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>'
    };
    return icons[name] || '';
  };

  /* ---------- Safe Native Bridge Wrapper ---------- */
  VF.native = {
    isAvailable: function () { return typeof window.AndroidNative !== 'undefined'; },
    setStatusBar: function (isDark) {
      try { if (window.AndroidNative && window.AndroidNative.setStatusBarStyle) window.AndroidNative.setStatusBarStyle(!!isDark); } catch (_) {}
    },
    vibrate: function (ms) {
      try { if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(ms || 12); } catch (_) {}
    },
    saveBackupFile: function (jsonStr, fileName) {
      try {
        if (window.AndroidNative && window.AndroidNative.saveBackupToDownloads) {
          return window.AndroidNative.saveBackupToDownloads(jsonStr, fileName);
        }
      } catch (e) {
        return 'ERR:' + e.message;
      }
      return 'ERR:Native bridge unavailable';
    },
    isNotifEnabled: function () {
      try {
        return !!(window.AndroidNative && window.AndroidNative.isNotificationAccessEnabled && window.AndroidNative.isNotificationAccessEnabled());
      } catch (_) { return false; }
    },
    openNotifSettings: function () {
      try { if (window.AndroidNative) window.AndroidNative.openNotificationSettings(); } catch (_) {}
    },
    openAppInfo: function () {
      try { if (window.AndroidNative) window.AndroidNative.openAppInfoSettings(); } catch (_) {}
    },
    startVoice: function () {
      try { if (window.AndroidNative) window.AndroidNative.startVoiceInput(); } catch (_) {}
    },
    stopVoice: function () {
      try { if (window.AndroidNative) window.AndroidNative.stopVoiceInput(); } catch (_) {}
    },
    simulateAutoTx: function (type, amount, merchant, hint) {
      try {
        if (window.AndroidNative && window.AndroidNative.simulateAutoTransaction) {
          window.AndroidNative.simulateAutoTransaction(type, amount, merchant, hint);
          return true;
        }
      } catch (_) {}
      return false;
    },
    drainAutoQueue: function () {
      try {
        if (window.AndroidNative && window.AndroidNative.getPendingAutoTransactions) {
          return window.AndroidNative.getPendingAutoTransactions();
        }
      } catch (_) {}
      return '[]';
    }
  };

  /* ---------- Exact Cash Flow OS Compatible State Schema ---------- */
  VF.createEmptyState = function () {
    return {
      setupComplete: false,
      upiAccounts: [{ id: 'upi_1', name: 'UPI', balance: 0 }],
      cashBalance: 0,
      transactions: [],
      friends: {},
      nextId: 1
    };
  };

  VF.normalizeState = function (raw) {
    if (!raw || typeof raw !== 'object') return VF.createEmptyState();

    var src = (raw.state && typeof raw.state === 'object') ? raw.state :
              (raw.data && typeof raw.data === 'object' && Array.isArray(raw.data.transactions)) ? raw.data : raw;

    var upiAccounts = [];
    if (Array.isArray(src.upiAccounts)) {
      for (var i = 0; i < src.upiAccounts.length; i++) {
        var a = src.upiAccounts[i];
        if (!a || typeof a !== 'object') continue;
        var name = String(a.name || ('UPI ' + (i + 1))).trim();
        if (!name) continue;
        upiAccounts.push({
          id: String(a.id || ('upi_' + (i + 1))),
          name: name,
          balance: VF.round2(a.balance)
        });
      }
    }
    if (upiAccounts.length === 0) {
      upiAccounts.push({ id: 'upi_1', name: 'UPI', balance: 0 });
    }

    var validTypes = { DEBIT: 1, CREDIT: 1, FRIEND_PAID: 1, SETTLE_IN: 1, SETTLE_OUT: 1 };
    var transactions = [];
    var maxId = 0;

    if (Array.isArray(src.transactions)) {
      for (var j = 0; j < src.transactions.length; j++) {
        var t = src.transactions[j];
        if (!t || typeof t !== 'object') continue;
        var id = Number(t.id);
        if (!isFinite(id) || id <= 0) id = j + 1;
        if (id > maxId) maxId = id;

        var tsMs = Number(t.tsMs);
        if (!isFinite(tsMs) || tsMs <= 0) {
          var parsedTs = t.ts ? Date.parse(t.ts) : NaN;
          tsMs = isFinite(parsedTs) ? parsedTs : Date.now();
        }
        var type = validTypes[t.type] ? t.type : 'DEBIT';
        var amount = Math.abs(VF.round2(t.amount));
        var splitFriends = Array.isArray(t.splitFriends)
          ? t.splitFriends.map(function (f) { return String(f || '').trim(); }).filter(Boolean)
          : [];
        var fullLoan = Boolean(t.fullLoan);
        var myShare = isFinite(Number(t.myShare)) ? VF.round2(t.myShare) :
          (fullLoan ? 0 : (splitFriends.length > 0 ? VF.round2(amount / (splitFriends.length + 1)) : amount));
        var perFriendShare = isFinite(Number(t.perFriendShare)) ? VF.round2(t.perFriendShare) :
          (splitFriends.length > 0 ? (fullLoan ? VF.round2(amount / splitFriends.length) : VF.round2(amount / (splitFriends.length + 1))) : 0);

        transactions.push({
          id: id,
          ts: String(t.ts || VF.formatTs(tsMs)),
          tsMs: tsMs,
          type: type,
          amount: amount,
          myShare: myShare,
          perFriendShare: perFriendShare,
          splitFriends: splitFriends,
          fullLoan: fullLoan,
          accountName: String(t.accountName || upiAccounts[0].name),
          category: String(t.category || 'General'),
          note: String(t.note || ''),
          payer: String(t.payer || ''),
          settleFriend: String(t.settleFriend || ''),
          autoDetected: Boolean(t.autoDetected)
        });
      }
    }

    transactions.sort(function (a, b) {
      if (b.tsMs !== a.tsMs) return b.tsMs - a.tsMs;
      return b.id - a.id;
    });

    var friends = {};
    if (src.friends && typeof src.friends === 'object' && !Array.isArray(src.friends)) {
      Object.keys(src.friends).forEach(function (k) {
        var clean = String(k || '').trim();
        var val = VF.round2(src.friends[k]);
        if (clean && Math.abs(val) >= 0.01) friends[clean] = val;
      });
    }

    var nextId = Number(src.nextId);
    if (!isFinite(nextId) || nextId <= maxId) nextId = maxId + 1;

    var hasExistingData = transactions.length > 0 || upiAccounts.some(function (a) { return a.balance !== 0; }) || Number(src.cashBalance || 0) !== 0;

    return {
      setupComplete: typeof src.setupComplete === 'boolean' ? src.setupComplete : hasExistingData,
      upiAccounts: upiAccounts,
      cashBalance: VF.round2(src.cashBalance),
      transactions: transactions,
      friends: friends,
      nextId: nextId
    };
  };

  /* ---------- IndexedDB Mirror ---------- */
  function openIdb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('No IDB'));
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function (e) { reject(e.target.error); };
    });
  }

  function idbWrite(val) {
    openIdb().then(function (db) {
      var tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, 'state');
    }).catch(function () {});
  }

  function idbRead() {
    return openIdb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var req = tx.objectStore(IDB_STORE).get('state');
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    }).catch(function () { return null; });
  }

  /* ---------- Dual-Layer Load & Save ---------- */
  function tryParseJson(str) {
    if (!str) return null;
    try {
      var obj = JSON.parse(str);
      return (obj && typeof obj === 'object') ? obj : null;
    } catch (_) {
      return null;
    }
  }

  function pruneOldSnapshots() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(STORAGE_SNAP_PREFIX) === 0) keys.push(k);
      }
      keys.sort();
      while (keys.length > 7) {
        localStorage.removeItem(keys.shift());
      }
    } catch (_) {}
  }

  VF.storage = {
    loadAsync: function () {
      return new Promise(function (resolve) {
        var parsed = tryParseJson(localStorage.getItem(STORAGE_PRIMARY)) ||
                     tryParseJson(localStorage.getItem(STORAGE_BACKUP));

        if (!parsed) {
          var snapKeys = [];
          try {
            for (var i = 0; i < localStorage.length; i++) {
              var k = localStorage.key(i);
              if (k && k.indexOf(STORAGE_SNAP_PREFIX) === 0) snapKeys.push(k);
            }
            snapKeys.sort().reverse();
            for (var j = 0; j < snapKeys.length; j++) {
              parsed = tryParseJson(localStorage.getItem(snapKeys[j]));
              if (parsed) break;
            }
          } catch (_) {}
        }

        if (parsed) {
          VF.state = VF.normalizeState(parsed);
          resolve(VF.state);
          return;
        }

        idbRead().then(function (idbVal) {
          if (idbVal) {
            var recovered = typeof idbVal === 'string' ? tryParseJson(idbVal) : idbVal;
            VF.state = VF.normalizeState(recovered);
            VF.storage.save(false);
          } else {
            VF.state = VF.createEmptyState();
          }
          resolve(VF.state);
        });
      });
    },

    exportJson: function () {
      var clean = VF.normalizeState(VF.state);
      return JSON.stringify(clean, null, 2);
    },

    triggerDailyFileBackup: function (force) {
      if (!VF.native.isAvailable() || !VF.state || !VF.state.setupComplete) return null;
      var day = VF.todayKey();
      var lastDay = '';
      try { lastDay = localStorage.getItem(STORAGE_LAST_FILE_BACKUP) || ''; } catch (_) {}
      if (!force && lastDay === day) return null;

      var fname = 'VaultFlow_Backup_' + day + '.json';
      var res = VF.native.saveBackupFile(VF.storage.exportJson(), fname);
      if (res && res.indexOf('OK:') === 0) {
        try { localStorage.setItem(STORAGE_LAST_FILE_BACKUP, day); } catch (_) {}
      }
      return res;
    },

    save: function (allowDailyFile) {
      if (!VF.state) return;
      var payload = JSON.stringify(VF.state);
      try {
        localStorage.setItem(STORAGE_PRIMARY, payload);
        localStorage.setItem(STORAGE_BACKUP, payload);
        localStorage.setItem(STORAGE_SNAP_PREFIX + VF.todayKey(), payload);
        pruneOldSnapshots();
      } catch (_) {}
      idbWrite(payload);
      if (allowDailyFile !== false) {
        VF.storage.triggerDailyFileBackup(false);
      }
    }
  };

  /* ---------- Appearance & Preferences ---------- */
  VF.appear = {
    load: function () {
      try {
        var saved = tryParseJson(localStorage.getItem(STORAGE_PREFS));
        if (saved) VF.prefs = Object.assign({}, DEFAULT_PREFS, saved);
      } catch (_) {}
      VF.appear.apply();
    },
    save: function () {
      try { localStorage.setItem(STORAGE_PREFS, JSON.stringify(VF.prefs)); } catch (_) {}
    },
    apply: function () {
      var p = VF.prefs;
      var isDark = p.theme === 'dark';
      document.body.classList.toggle('dark', isDark);

      var fonts = {
        inter: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        system: 'system-ui, -apple-system, Roboto, sans-serif',
        mono: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, monospace',
        rounded: '"SF Pro Rounded", "Nunito", ui-rounded, system-ui, sans-serif'
      };
      var root = document.documentElement.style;
      root.setProperty('--app-font', fonts[p.font] || fonts.inter);
      root.setProperty('--col-input', p.colInput || DEFAULT_PREFS.colInput);
      root.setProperty('--col-output', p.colOutput || DEFAULT_PREFS.colOutput);
      root.setProperty('--col-credit', p.colCredit || DEFAULT_PREFS.colCredit);
      root.setProperty('--col-debit', p.colDebit || DEFAULT_PREFS.colDebit);

      VF.native.setStatusBar(isDark);
    },
    set: function (partial) {
      Object.assign(VF.prefs, partial);
      VF.appear.save();
      VF.appear.apply();
    },
    reset: function () {
      var keepMask = VF.prefs.mask;
      VF.prefs = Object.assign({}, DEFAULT_PREFS, { mask: keepMask });
      VF.appear.save();
      VF.appear.apply();
    }
  };

  VF.appear.load();
})();
// END CORE.JS
