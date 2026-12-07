(function initUI() {
  var VF = window.VF || {};
  window.VF = VF;

  var activeFilter = 'all'; // 'all' | 'today' | 'month' | 'date'
  var pickedDateKey = '';
  var activeCardIndex = 0;
  var commandCards = [];
  var voiceActive = false;
  var justAddedTxId = null;
  var modalCloseTimers = {};
  var launchAnimTimer = null;

  // Leather Card Holder Overlay State
  var walletOverlayOpen = false;
  var walletOverlayClosing = false;
  var walletOverlayMode = 'fan'; // 'fan' | 'focus'
  var walletOverlayTimer = null;

  var CAT_COLORS = ['#10B981', '#06B6D4', '#3B82F6', '#8B5CF6', '#F97316', '#EC4899', '#F59E0B', '#64748B'];

  function $(id) { return document.getElementById(id); }

  function svgTuckDown() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';
  }

  function svgCardsStack() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2.5"></rect><path d="M6 4h12"></path></svg>';
  }

  /* ---------- Smooth Bottom-Sheet Open / Close Helpers ---------- */
  function openModal(id) {
    var el = $(id);
    if (!el) return;
    if (modalCloseTimers[id]) {
      clearTimeout(modalCloseTimers[id]);
      modalCloseTimers[id] = null;
    }
    var sheet = el.querySelector('.modal-sheet');
    if (sheet) {
      sheet.classList.remove('dragging');
      sheet.style.transform = '';
    }
    el.classList.remove('hidden');
    void el.offsetWidth;
    el.classList.add('open');
  }

  function closeModal(id) {
    var el = $(id);
    if (!el || el.classList.contains('hidden')) return;
    var sheet = el.querySelector('.modal-sheet');
    if (sheet) {
      sheet.classList.remove('dragging');
      sheet.style.transform = '';
    }
    el.classList.remove('open');
    clearTimeout(modalCloseTimers[id]);
    modalCloseTimers[id] = setTimeout(function () {
      if (!el.classList.contains('open')) {
        el.classList.add('hidden');
      }
      modalCloseTimers[id] = null;
    }, 340);
  }

  function isModalOpen(id) {
    var el = $(id);
    return !!(el && !el.classList.contains('hidden') && el.classList.contains('open'));
  }

  function bindSheetSwipeToClose(modalId) {
    var backdrop = $(modalId);
    if (!backdrop) return;
    var sheet = backdrop.querySelector('.modal-sheet');
    var head = backdrop.querySelector('.modal-head');
    if (!sheet || !head) return;

    var startY = 0;
    var curDy = 0;
    var dragging = false;

    head.addEventListener('touchstart', function (e) {
      if (!e.touches || !e.touches[0]) return;
      if (e.target.closest('button')) return;
      if (modalId === 'setupModal' && !VF.state.setupComplete) return;
      startY = e.touches[0].clientY;
      curDy = 0;
      dragging = true;
      sheet.classList.add('dragging');
    }, { passive: true });

    head.addEventListener('touchmove', function (e) {
      if (!dragging || !e.touches || !e.touches[0]) return;
      var dy = e.touches[0].clientY - startY;
      if (dy > 0) {
        curDy = dy;
        sheet.style.transform = 'translate3d(0,' + dy + 'px,0)';
      } else {
        curDy = 0;
        sheet.style.transform = 'translate3d(0,0,0)';
      }
    }, { passive: true });

    head.addEventListener('touchend', function () {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove('dragging');
      if (curDy > 72) {
        closeModal(modalId);
      } else {
        sheet.style.transform = '';
      }
      curDy = 0;
    }, { passive: true });
  }

  /* ---------- Staggered App Launch Choreography ---------- */
  function playLaunchAnim() {
    // Always land with cards tucked inside the leather holder after unlock
    forceHideWalletOverlay();

    var shell = $('appShell');
    if (!shell) return;
    clearTimeout(launchAnimTimer);
    shell.classList.remove('app-entering');
    void shell.offsetWidth;
    shell.classList.add('app-entering');
    renderFeed(true);
    launchAnimTimer = setTimeout(function () {
      shell.classList.remove('app-entering');
    }, 760);
  }

  /* ---------- Header Controls ---------- */
  function renderHeaderControls() {
    var maskBtn = $('maskBtn');
    if (maskBtn) {
      maskBtn.innerHTML = VF.prefs.mask ? VF.svg('eyeOff') : VF.svg('eye');
    }
    var themeBtn = $('themeBtn');
    if (themeBtn) {
      themeBtn.innerHTML = VF.prefs.theme === 'dark' ? VF.svg('sun') : VF.svg('moon');
    }
  }

  /* ---------- Wallet Card Descriptors (Strictly View-Only) ---------- */
  function buildCardDescriptors() {
    var s = VF.state;
    var totals = VF.ledger.getTotals();
    var cards = [];

    var dueVal = 'Settled';
    if (totals.receivable > 0 && totals.payable > 0) {
      dueVal = '+' + VF.fmtMasked(totals.receivable) + ' / -' + VF.fmtMasked(totals.payable);
    } else if (totals.receivable > 0) {
      dueVal = 'In ' + VF.fmtMasked(totals.receivable);
    } else if (totals.payable > 0) {
      dueVal = 'Out ' + VF.fmtMasked(totals.payable);
    }

    cards.push({
      engravedName: 'Total Balance',
      badgeText: 'Net Worth',
      tag: 'All Wallets Combined',
      name: 'Total Balance',
      balance: totals.total,
      maskedId: '•••• •••• ••••  NET',
      toneClass: 'vcard-0',
      meta1Lbl: 'Accounts',
      meta1Val: (s.upiAccounts.length + 1) + ' Active',
      meta2Lbl: 'Dues',
      meta2Val: dueVal
    });

    var upiTones = ['vcard-1', 'vcard-2', 'vcard-3', 'vcard-0'];
    s.upiAccounts.forEach(function (acc, idx) {
      var shortCode = String(acc.name || 'UPI').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'UPI';
      cards.push({
        engravedName: acc.name,
        badgeText: idx === 0 ? 'Default UPI' : 'UPI / Bank',
        tag: idx === 0 ? 'Primary UPI Account' : 'UPI / Bank Account',
        name: acc.name,
        balance: acc.balance,
        maskedId: '•••• •••• ••••  ' + shortCode,
        toneClass: upiTones[idx % upiTones.length],
        meta1Lbl: 'Account',
        meta1Val: acc.name,
        meta2Lbl: 'Role',
        meta2Val: idx === 0 ? 'Default' : 'Linked'
      });
    });

    cards.push({
      engravedName: 'Cash Wallet',
      badgeText: 'Physical',
      tag: 'Physical Cash in Hand',
      name: 'Cash in Hand',
      balance: s.cashBalance,
      maskedId: '•••• •••• ••••  CASH',
      toneClass: 'vcard-cash',
      meta1Lbl: 'Wallet',
      meta1Val: 'Offline Cash',
      meta2Lbl: 'Mode',
      meta2Val: 'Physical'
    });

    return cards;
  }

  /* ---------- Stitched Leather Passbook Card Holder ---------- */
  function renderCards() {
    var track = $('cardTrack');
    var countEl = $('pouchCount');
    if (!track) return;

    var cards = buildCardDescriptors();
    if (countEl) countEl.textContent = String(cards.length);
    if (activeCardIndex >= cards.length) activeCardIndex = 0;

    // Render up to 3 vibrant peeking card rims tucked inside the leather slot
    var peekCount = Math.min(3, cards.length);
    var peeksHtml = [];
    for (var i = 0; i < peekCount; i++) {
      var topPx = i * 8;
      peeksHtml.push(
        '<div class="pouch-peek-card ' + cards[i].toneClass + '" style="top:' + topPx + 'px;z-index:' + (i + 1) + ';"></div>'
      );
    }

    track.innerHTML =
      '<button type="button" id="leatherHolderBtn" class="leather-holder" aria-label="Open wallet card holder">' +
        '<div class="leather-back"></div>' +
        '<div class="pouch-peek-stack">' + peeksHtml.join('') + '</div>' +
        '<div class="leather-pocket">' +
          '<span class="leather-brand">VaultFlow</span>' +
          '<span class="leather-tap-cue">Tap to pull cards</span>' +
        '</div>' +
      '</button>';

    if (walletOverlayOpen && !walletOverlayClosing) {
      renderWalletOverlayContent();
    }
  }

  /* ---------- Focused Blurred Wallet Overlay (Pop-Out & Tuck-In) ---------- */
  function renderWalletOverlayContent() {
    var stage = $('walletOverlayStage');
    if (!stage) return;

    var cards = buildCardDescriptors();
    if (activeCardIndex >= cards.length) activeCardIndex = 0;

    if (walletOverlayMode === 'fan') {
      var fanItems = cards.map(function (c, i) {
        return (
          '<div class="wo-fan-card ' + c.toneClass + '" data-select-card="' + i + '" style="animation-delay:' + (i * 40) + 'ms;z-index:' + (i + 1) + ';">' +
            '<div class="wo-fan-row">' +
              '<span class="vcard-engraved">' + VF.esc(c.engravedName) + '</span>' +
              '<span class="vcard-role-pill">' + VF.esc(c.badgeText) + '</span>' +
            '</div>' +
            '<div class="wo-fan-tap-hint">Tap to inspect balance</div>' +
          '</div>'
        );
      }).join('');

      stage.innerHTML =
        '<div class="wo-top-bar">' +
          '<div>' +
            '<div class="wo-heading">Select Account</div>' +
            '<div class="wo-sub">' + cards.length + ' cards in holder · Tap one to view</div>' +
          '</div>' +
          '<button type="button" class="wo-hide-pill" data-wo-hide="1">' + svgTuckDown() + '<span>Hide</span></button>' +
        '</div>' +
        '<div class="wo-fan-scroll">' +
          '<div class="wo-fan-stack">' + fanItems + '</div>' +
        '</div>' +
        '<button type="button" class="wo-pocket-dock" data-wo-hide="1">' + svgTuckDown() + '<span>Tuck Into Holder</span></button>';
      return;
    }

    // Mode B: Focused Popped-Out Card View with Dedicated Hide Button
    var cur = cards[activeCardIndex];
    var switcherPills = cards.map(function (c, i) {
      return '<button type="button" class="wo-switch-pill' + (i === activeCardIndex ? ' active' : '') + '" data-switch-card="' + i + '">' + VF.esc(c.engravedName) + '</button>';
    }).join('');

    stage.innerHTML =
      '<div class="wo-top-bar">' +
        '<div>' +
          '<div class="wo-heading">' + VF.esc(cur.name) + '</div>' +
          '<div class="wo-sub">' + VF.esc(cur.tag) + '</div>' +
        '</div>' +
        '<button type="button" class="wo-hide-pill" data-wo-fan="1">' + svgCardsStack() + '<span>All Cards</span></button>' +
      '</div>' +
      '<div class="wo-focus-card ' + cur.toneClass + '">' +
        '<div class="wc-top">' +
          '<span class="vcard-engraved">' + VF.esc(cur.engravedName) + '</span>' +
          '<button type="button" class="wo-card-hide-btn" data-wo-hide="1" aria-label="Hide card into holder">' +
            svgTuckDown() + '<span>Hide</span>' +
          '</button>' +
        '</div>' +
        '<div class="wc-mid">' +
          '<div class="wc-sub-label">Available Balance</div>' +
          '<div class="wc-balance">' + VF.esc(VF.fmtMasked(cur.balance)) + '</div>' +
          '<div class="wc-masked-num">' + VF.esc(cur.maskedId) + '</div>' +
        '</div>' +
        '<div class="wc-foot">' +
          '<div class="wc-meta-cols">' +
            '<div><div class="wc-meta-lbl">' + VF.esc(cur.meta1Lbl) + '</div><div class="wc-meta-val">' + VF.esc(cur.meta1Val) + '</div></div>' +
            '<div><div class="wc-meta-lbl">' + VF.esc(cur.meta2Lbl) + '</div><div class="wc-meta-val">' + VF.esc(cur.meta2Val) + '</div></div>' +
          '</div>' +
          '<div class="wc-emblem" aria-hidden="true">' +
            '<span class="wc-circle wc-c1"></span>' +
            '<span class="wc-circle wc-c2"></span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="wo-switcher-row">' + switcherPills + '</div>' +
      '<button type="button" class="wo-pocket-dock" data-wo-hide="1">' + svgTuckDown() + '<span>Tuck Into Holder</span></button>';
  }

  function openWalletOverlay() {
    var overlay = $('walletOverlay');
    if (!overlay) return;
    clearTimeout(walletOverlayTimer);
    walletOverlayOpen = true;
    walletOverlayClosing = false;
    walletOverlayMode = 'fan';

    VF.native.vibrate(10);
    renderWalletOverlayContent();
    overlay.classList.remove('hidden');
    void overlay.offsetWidth;
    overlay.classList.add('open');
  }

  function closeWalletOverlay() {
    var overlay = $('walletOverlay');
    if (!overlay || !walletOverlayOpen || walletOverlayClosing) return;
    walletOverlayClosing = true;
    VF.native.vibrate(8);

    // Animate popped-out card(s) sliding smoothly back down into the leather pocket
    var animTargets = overlay.querySelectorAll('.wo-focus-card, .wo-fan-card');
    for (var i = 0; i < animTargets.length; i++) {
      animTargets[i].classList.add('tucking-out');
    }

    clearTimeout(walletOverlayTimer);
    setTimeout(function () {
      overlay.classList.remove('open');
    }, 65);

    walletOverlayTimer = setTimeout(function () {
      overlay.classList.add('hidden');
      walletOverlayOpen = false;
      walletOverlayClosing = false;
      var holder = $('leatherHolderBtn');
      if (holder) {
        holder.classList.remove('pouch-receive');
        void holder.offsetWidth;
        holder.classList.add('pouch-receive');
        setTimeout(function () {
          var h = $('leatherHolderBtn');
          if (h) h.classList.remove('pouch-receive');
        }, 380);
      }
    }, 290);
  }

  function forceHideWalletOverlay() {
    var overlay = $('walletOverlay');
    clearTimeout(walletOverlayTimer);
    walletOverlayOpen = false;
    walletOverlayClosing = false;
    if (overlay) {
      overlay.classList.remove('open');
      overlay.classList.add('hidden');
    }
  }

  /* ---------- Tick-Track Monthly Spending Bar ---------- */
  function renderMonthlyBar() {
    var card = $('spendBarCard');
    if (!card) return;

    var sum = VF.ledger.getMonthlySummary();
    var totals = VF.ledger.getTotals();
    var refBase = sum.income > 0 ? sum.income : Math.max(totals.total + sum.spent, sum.spent, 1);
    var pct = sum.spent > 0 ? Math.min(100, Math.round((sum.spent / refBase) * 100)) : 0;
    var fillWidth = sum.spent > 0 ? Math.max(6, pct) : 0;

    var refLabel = sum.income > 0 ? ('/' + VF.fmtMasked(sum.income)) : '';
    var leftFoot = sum.income > 0
      ? (pct + '% of ' + sum.monthLabel + ' income · ' + sum.count + (sum.count === 1 ? ' entry' : ' entries'))
      : (sum.count + (sum.count === 1 ? ' expense in ' : ' expenses in ') + sum.monthLabel);

    card.innerHTML =
      '<div class="spend-bar-head">' +
        '<span class="spend-label">Spent this month</span>' +
        '<span class="spend-ratio">' + VF.esc(VF.fmtMasked(sum.spent)) +
          (refLabel ? '<span class="spend-ratio-muted">' + VF.esc(refLabel) + '</span>' : '') +
        '</span>' +
      '</div>' +
      '<div class="spend-track">' +
        (fillWidth > 0 ? '<div class="spend-fill" style="width:' + fillWidth + '%;"></div>' : '') +
      '</div>' +
      '<div class="spend-foot">' +
        '<span>' + VF.esc(leftFoot) + '</span>' +
        '<span>' + (sum.income > 0 ? '100%' : 'Stats') + '</span>' +
      '</div>';
  }

  /* ---------- Clean Flat Scrollable Transaction List ---------- */
  function getFilteredTransactions() {
    var all = VF.state.transactions || [];
    if (activeFilter === 'all') return all;

    var now = new Date();
    var todayStr = VF.todayKey(now.getTime());
    var curMonth = now.getMonth();
    var curYear = now.getFullYear();

    return all.filter(function (tx) {
      if (activeFilter === 'today') return VF.todayKey(tx.tsMs) === todayStr;
      if (activeFilter === 'month') {
        var d = new Date(tx.tsMs);
        return d.getMonth() === curMonth && d.getFullYear() === curYear;
      }
      if (activeFilter === 'date' && pickedDateKey) {
        return VF.todayKey(tx.tsMs) === pickedDateKey;
      }
      return true;
    });
  }

  function formatDayDivider(tsMs) {
    var key = VF.todayKey(tsMs);
    var today = VF.todayKey(Date.now());
    var yest = VF.todayKey(Date.now() - 86400000);
    if (key === today) return 'Today';
    if (key === yest) return 'Yesterday';
    var d = new Date(tsMs);
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function formatShortTime(tsMs) {
    var d = new Date(tsMs);
    var h = d.getHours();
    var ap = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12 || 12;
    return h12 + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + ap;
  }

  function renderFeed(staggerRows) {
    var feed = $('feedList');
    if (!feed) return;
    var html = [];

    commandCards.forEach(function (c, idx) {
      html.push(
        '<div class="cmd-card">' +
          '<div class="cmd-card-head">' +
            '<span class="cmd-card-title">' + VF.esc(c.title) + '</span>' +
            '<button type="button" class="cmd-card-close" data-close-card="' + idx + '">&times;</button>' +
          '</div>' +
          '<div class="cmd-card-body">' + VF.esc(c.body) + '</div>' +
        '</div>'
      );
    });

    var list = getFilteredTransactions();
    if (list.length === 0 && commandCards.length === 0) {
      html.push(
        '<div class="empty-state">' +
          'No transactions for this view.<br/>' +
          'Try <strong>50 chai upi</strong>, <strong>+5000 salary</strong>, <strong>353 manish recharge</strong>, or <strong>200 food with rahul</strong>.' +
        '</div>'
      );
      feed.innerHTML = html.join('');
      justAddedTxId = null;
      return;
    }

    if (list.length > 0) {
      html.push(
        '<div class="feed-section-head">' +
          '<span class="feed-section-title">Transaction History</span>' +
          '<span class="feed-section-meta">' + list.length + (list.length === 1 ? ' item' : ' items') + '</span>' +
        '</div>'
      );

      var rows = [];
      var lastDayKey = '';
      var rowAnimIdx = 0;

      list.forEach(function (tx) {
        var dayKey = VF.todayKey(tx.tsMs);
        if (dayKey !== lastDayKey) {
          lastDayKey = dayKey;
          rows.push('<div class="date-divider">' + VF.esc(formatDayDivider(tx.tsMs)) + '</div>');
        }

        var isCredit = tx.type === 'CREDIT' || tx.type === 'SETTLE_IN';
        var isNeutral = tx.type === 'FRIEND_PAID';
        var iconClass = isCredit ? 'is-credit' : (isNeutral ? 'is-neutral' : 'is-debit');
        var iconSvg = isCredit ? VF.svg('arrowDownLeft') :
                      (tx.type === 'SETTLE_OUT' ? VF.svg('repeat') :
                      (tx.type === 'FRIEND_PAID' || (tx.splitFriends && tx.splitFriends.length > 0) ? VF.svg('users') : VF.svg('arrowUpRight')));

        var amtClass = isCredit ? 'credit' : (isNeutral ? 'neutral' : 'debit');
        var sign = isCredit ? '+' : (isNeutral ? '' : '-');

        var badges = [];
        if (tx.autoDetected) badges.push('<span class="tx-badge">Auto</span>');
        if (tx.fullLoan) badges.push('<span class="tx-badge">Udhar</span>');
        else if (tx.splitFriends && tx.splitFriends.length > 0) badges.push('<span class="tx-badge">Split</span>');
        else if (tx.type === 'FRIEND_PAID') badges.push('<span class="tx-badge">Dena</span>');
        else if (tx.type === 'SETTLE_IN' || tx.type === 'SETTLE_OUT') badges.push('<span class="tx-badge">Settle</span>');

        var title = tx.note || tx.category || tx.type;
        var subTime = formatShortTime(tx.tsMs) + ' · #' + tx.id;
        var rightSub = tx.category + ' · ' + tx.accountName;

        var extraClass = '';
        var delayStyle = '';
        if (justAddedTxId && tx.id === justAddedTxId) {
          extraClass = ' tx-just-added';
        } else if (staggerRows && rowAnimIdx < 12) {
          extraClass = ' anim-in';
          delayStyle = ' style="animation-delay:' + (rowAnimIdx * 28) + 'ms;"';
        }
        rowAnimIdx++;

        rows.push(
          '<div class="tx-row' + extraClass + '" data-tx-id="' + tx.id + '"' + delayStyle + '>' +
            '<div class="tx-icon ' + iconClass + '">' + iconSvg + '</div>' +
            '<div class="tx-main">' +
              '<div class="tx-title">' + VF.esc(title) + '</div>' +
              '<div class="tx-sub">' + badges.join('') + '<span>' + VF.esc(subTime) + '</span></div>' +
            '</div>' +
            '<div class="tx-right">' +
              '<div class="tx-amt ' + amtClass + '">' + sign + VF.esc(VF.fmtMasked(tx.amount)) + '</div>' +
              '<div class="tx-acc">' + VF.esc(rightSub) + '</div>' +
            '</div>' +
          '</div>'
        );
      });

      html.push('<div class="tx-sheet">' + rows.join('') + '</div>');
    }

    feed.innerHTML = html.join('');
    justAddedTxId = null;
  }

  function renderAll(staggerRows) {
    renderHeaderControls();
    renderCards();
    renderMonthlyBar();
    renderFeed(!!staggerRows);
  }

  /* ---------- Wallet Setup Modal ---------- */
  function addSetupAccountRow(name, balance) {
    var list = $('setupAccountsList');
    if (!list) return;
    var row = document.createElement('div');
    row.className = 'setup-acc-row';
    row.innerHTML =
      '<input type="text" class="text-field setup-acc-name" placeholder="Account (e.g. SBI)" value="' + VF.esc(name || '') + '" />' +
      '<input type="number" step="0.01" class="text-field setup-acc-bal" placeholder="0" value="' + (balance != null ? balance : 0) + '" />' +
      '<button type="button" class="rm-row-btn" aria-label="Remove account">&times;</button>';
    row.querySelector('.rm-row-btn').addEventListener('click', function () {
      if (list.children.length > 1) row.remove();
      else VF.toast('At least one UPI account is required', true);
    });
    list.appendChild(row);
  }

  function openSetupModal(isFirstLaunch) {
    var list = $('setupAccountsList');
    if (!list) return;
    list.innerHTML = '';

    var accs = (VF.state.upiAccounts && VF.state.upiAccounts.length > 0)
      ? VF.state.upiAccounts
      : [{ id: 'upi_1', name: 'UPI', balance: 0 }];
    accs.forEach(function (a) { addSetupAccountRow(a.name, a.balance); });

    $('setupCashInput').value = VF.state.cashBalance || 0;
    $('setupPinInput').value = '';
    $('setupCancelBtn').classList.toggle('hidden', !!isFirstLaunch);
    openModal('setupModal');
  }

  function saveSetupModal() {
    var rows = document.querySelectorAll('#setupAccountsList .setup-acc-row');
    var newAccs = [];
    for (var i = 0; i < rows.length; i++) {
      var nm = rows[i].querySelector('.setup-acc-name').value.trim();
      var bal = parseFloat(rows[i].querySelector('.setup-acc-bal').value);
      if (!nm) continue;
      newAccs.push({
        id: 'upi_' + (i + 1),
        name: nm,
        balance: isFinite(bal) ? VF.round2(bal) : 0
      });
    }
    if (newAccs.length === 0) {
      VF.toast('Add at least one account name', true);
      return;
    }

    var cashVal = parseFloat($('setupCashInput').value);
    VF.state.upiAccounts = newAccs;
    VF.state.cashBalance = isFinite(cashVal) ? VF.round2(cashVal) : 0;
    VF.state.setupComplete = true;

    var pinVal = $('setupPinInput').value.trim();
    if (pinVal) {
      if (/^\d{4}$/.test(pinVal)) VF.lock.setPin(pinVal);
      else {
        VF.toast('PIN must be exactly 4 digits', true);
        return;
      }
    }

    VF.storage.save(true);
    closeModal('setupModal');
    renderAll(true);
    VF.toast('Wallets saved');
  }

  /* ---------- Add New Account Modal ---------- */
  function openAddAccountModal() {
    $('newAccName').value = '';
    $('newAccBal').value = '0';
    openModal('addAccModal');
    setTimeout(function () { $('newAccName').focus(); }, 280);
  }

  function saveAddAccount() {
    var name = $('newAccName').value.trim();
    var bal = parseFloat($('newAccBal').value);
    if (!name) {
      VF.toast('Enter account name', true);
      return;
    }
    if (name.toLowerCase() === 'cash') {
      VF.toast('Cash wallet already exists', true);
      return;
    }
    var exists = VF.state.upiAccounts.some(function (a) { return a.name.toLowerCase() === name.toLowerCase(); });
    if (exists) {
      VF.toast('Account "' + name + '" already exists', true);
      return;
    }
    VF.state.upiAccounts.push({
      id: 'upi_' + Date.now(),
      name: name,
      balance: isFinite(bal) ? VF.round2(bal) : 0
    });
    VF.state.setupComplete = true;
    VF.storage.save(true);
    closeModal('addAccModal');
    renderAll(false);
    VF.toast('Added ' + name);
  }

  /* ---------- Edit Transaction Modal ---------- */
  function syncEditFriendVisibility() {
    var t = $('editType').value;
    var needsFriend = (t === 'UDHAR' || t === 'SPLIT' || t === 'FRIEND_PAID' || t === 'SETTLE_IN' || t === 'SETTLE_OUT');
    $('editFriendGroup').classList.toggle('hidden', !needsFriend);
  }

  function openEditModal(txId) {
    var tx = VF.state.transactions.find(function (x) { return x.id === txId; });
    if (!tx) return;

    $('editTxId').value = String(tx.id);
    $('editTxIdLabel').textContent = '#' + tx.id;

    var uiType = tx.type;
    if (tx.type === 'DEBIT' && tx.fullLoan) uiType = 'UDHAR';
    else if (tx.type === 'DEBIT' && tx.splitFriends && tx.splitFriends.length > 0) uiType = 'SPLIT';

    $('editType').value = uiType;
    $('editAmount').value = String(tx.amount);
    $('editCategory').value = tx.category || 'General';
    $('editNote').value = tx.note || '';
    $('editDateTime').value = VF.toDateTimeLocal(tx.tsMs);

    var accSelect = $('editAccount');
    var accOptions = VF.state.upiAccounts.map(function (a) { return a.name; });
    accOptions.push('Cash');
    if (tx.accountName && accOptions.indexOf(tx.accountName) === -1) {
      accOptions.push(tx.accountName);
    }
    accSelect.innerHTML = accOptions.map(function (n) {
      return '<option value="' + VF.esc(n) + '">' + VF.esc(n) + '</option>';
    }).join('');
    accSelect.value = tx.accountName || accOptions[0];

    var friendVal = '';
    if (tx.type === 'FRIEND_PAID') friendVal = tx.payer || '';
    else if (tx.type === 'SETTLE_IN' || tx.type === 'SETTLE_OUT') friendVal = tx.settleFriend || '';
    else if (tx.splitFriends && tx.splitFriends.length > 0) friendVal = tx.splitFriends.join(', ');
    $('editFriend').value = friendVal;

    syncEditFriendVisibility();
    VF.native.vibrate(8);
    openModal('editModal');
  }

  function saveEditModal() {
    var id = parseInt($('editTxId').value, 10);
    var uiType = $('editType').value;
    var amt = VF.round2(parseFloat($('editAmount').value));
    if (!isFinite(amt) || amt <= 0) {
      VF.toast('Enter a valid amount', true);
      return;
    }

    var dtStr = $('editDateTime').value;
    var parsedMs = dtStr ? new Date(dtStr).getTime() : Date.now();
    if (!isFinite(parsedMs)) parsedMs = Date.now();

    var friendsList = $('editFriend').value
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    var patch = {
      tsMs: parsedMs,
      amount: amt,
      accountName: $('editAccount').value || VF.state.upiAccounts[0].name,
      category: $('editCategory').value.trim() || 'General',
      note: $('editNote').value.trim(),
      type: 'DEBIT',
      myShare: amt,
      perFriendShare: 0,
      splitFriends: [],
      fullLoan: false,
      payer: '',
      settleFriend: ''
    };

    if (uiType === 'CREDIT') {
      patch.type = 'CREDIT';
      patch.myShare = 0;
    } else if (uiType === 'UDHAR') {
      if (friendsList.length === 0) { VF.toast('Enter friend name for Udhar', true); return; }
      patch.type = 'DEBIT';
      patch.fullLoan = true;
      patch.myShare = 0;
      patch.splitFriends = [friendsList[0]];
      patch.perFriendShare = amt;
    } else if (uiType === 'SPLIT') {
      if (friendsList.length === 0) { VF.toast('Enter friend name(s) for Split', true); return; }
      patch.type = 'DEBIT';
      patch.fullLoan = false;
      patch.splitFriends = friendsList;
      var each = VF.round2(amt / (friendsList.length + 1));
      patch.perFriendShare = each;
      patch.myShare = VF.round2(amt - each * friendsList.length);
    } else if (uiType === 'FRIEND_PAID') {
      if (friendsList.length === 0) { VF.toast('Enter payer friend name', true); return; }
      patch.type = 'FRIEND_PAID';
      patch.payer = friendsList[0];
      patch.myShare = amt;
      patch.accountName = 'Friend';
    } else if (uiType === 'SETTLE_IN' || uiType === 'SETTLE_OUT') {
      if (friendsList.length === 0) { VF.toast('Enter friend name for Settlement', true); return; }
      patch.type = uiType;
      patch.settleFriend = friendsList[0];
      patch.myShare = 0;
    }

    VF.ledger.updateTransaction(id, patch);
    justAddedTxId = id;
    closeModal('editModal');
    renderAll(false);
    VF.toast('Updated #' + id);
  }

  function deleteEditModal() {
    var id = parseInt($('editTxId').value, 10);
    VF.ledger.deleteTransaction(id);
    closeModal('editModal');
    renderAll(false);
    VF.toast('Deleted #' + id);
  }

  /* ---------- Stats & Dues Modal ---------- */
  function openStatsModal(focusDuesOnly) {
    var sum = VF.ledger.getMonthlySummary();
    var body = $('statsBody');
    var title = $('statsTitle');
    if (!body || !title) return;

    title.textContent = focusDuesOnly ? 'Friends & Dues' : (sum.monthLabel + ' ' + sum.year + ' Insights');
    var parts = [];

    if (!focusDuesOnly) {
      parts.push(
        '<div class="stat-kpi-row">' +
          '<div class="stat-kpi"><div class="stat-kpi-label">Month Spent</div><div class="stat-kpi-val" style="color:var(--col-debit);">' + VF.esc(VF.fmtMasked(sum.spent)) + '</div></div>' +
          '<div class="stat-kpi"><div class="stat-kpi-label">Month Income</div><div class="stat-kpi-val" style="color:var(--col-credit);">' + VF.esc(VF.fmtMasked(sum.income)) + '</div></div>' +
        '</div>'
      );

      parts.push('<div class="set-section"><div class="set-head"><span>Category Breakdown</span><span>' + sum.count + ' entries</span></div>');
      if (sum.categories.length === 0) {
        parts.push('<p class="field-hint">No expenses recorded in ' + VF.esc(sum.monthLabel) + ' yet.</p>');
      } else {
        sum.categories.forEach(function (c, idx) {
          var col = CAT_COLORS[idx % CAT_COLORS.length];
          parts.push(
            '<div class="cat-row">' +
              '<div class="cat-row-top"><span>' + VF.esc(c.name) + '</span><span>' + VF.esc(VF.fmtMasked(c.amount)) + ' (' + c.pct.toFixed(0) + '%)</span></div>' +
              '<div class="cat-bar-bg"><div class="cat-bar-fill" style="width:' + Math.max(c.pct, 3).toFixed(1) + '%;background:' + col + ';"></div></div>' +
            '</div>'
          );
        });
      }
      parts.push('</div>');
    }

    var friendKeys = Object.keys(VF.state.friends || {});
    parts.push('<div class="set-section"><div class="set-head"><span>Pending Dues &amp; Udhar</span><span>' + friendKeys.length + '</span></div>');
    if (friendKeys.length === 0) {
      parts.push('<p class="field-hint">All settled. No pending udhar or split balances.</p>');
    } else {
      friendKeys.forEach(function (name) {
        var val = VF.round2(VF.state.friends[name]);
        var isLena = val > 0;
        parts.push(
          '<div class="due-row">' +
            '<div>' +
              '<div style="font-weight:600;">' + VF.esc(name) + '</div>' +
              '<div style="font-size:12px;color:' + (isLena ? 'var(--col-credit)' : 'var(--col-debit)') + ';">' +
                (isLena ? 'Owes you ' : 'You owe ') + VF.esc(VF.fmtMasked(Math.abs(val))) +
              '</div>' +
            '</div>' +
            '<button type="button" class="btn-pill btn-sm btn-primary" data-quick-settle="' + VF.esc(name) + '">Settle</button>' +
          '</div>'
        );
      });
    }
    parts.push('</div>');

    body.innerHTML = parts.join('');
    openModal('statsModal');
  }

  /* ---------- Settings & Appearance Modal ---------- */
  function refreshNotifBadge() {
    var badge = $('notifStatusBadge');
    if (!badge) return;
    var enabled = VF.native.isNotifEnabled();
    badge.textContent = enabled ? 'Active' : 'Not Enabled';
    badge.className = 'status-pill ' + (enabled ? 'ok' : 'warn');
  }

  function refreshBioSettings() {
    var badge = $('bioStatusBadge');
    var toggle = $('bioToggle');
    var hwReady = VF.lock.canUseBio();
    var enabled = VF.lock.isBioEnabled();

    if (badge) {
      if (!hwReady) {
        badge.textContent = 'Unavailable';
        badge.className = 'status-pill warn';
      } else if (enabled) {
        badge.textContent = 'Active';
        badge.className = 'status-pill ok';
      } else {
        badge.textContent = 'PIN Only';
        badge.className = 'status-pill';
      }
    }
    if (toggle) {
      toggle.checked = enabled;
      toggle.disabled = !hwReady;
    }
  }

  function openSettingsModal() {
    refreshNotifBadge();
    refreshBioSettings();
    $('pinNewInput').value = '';
    $('appThemeSelect').value = VF.prefs.theme;
    $('appFontSelect').value = VF.prefs.font;
    $('colInput').value = VF.prefs.colInput;
    $('colOutput').value = VF.prefs.colOutput;
    $('colCredit').value = VF.prefs.colCredit;
    $('colDebit').value = VF.prefs.colDebit;
    openModal('settingsModal');
  }

  /* ---------- Submit Input Dock ---------- */
  function submitCommandInput() {
    var input = $('cmdInput');
    if (!input) return;
    var text = input.value.trim();
    if (!text) return;

    var tsOverride = null;
    if (!$('pastDateBar').classList.contains('hidden') && $('pastDateInput').value) {
      var parsed = new Date($('pastDateInput').value).getTime();
      if (isFinite(parsed)) tsOverride = parsed;
    }

    var res = VF.ledger.execute(text, tsOverride);
    if (!res) return;

    if (res.error) {
      VF.toast(res.error, true);
      return;
    }

    input.value = '';
    VF.native.vibrate(10);

    if (tsOverride) {
      $('pastDateBar').classList.add('hidden');
      $('calToggleBtn').classList.remove('active');
      $('pastDateInput').value = '';
    }

    if (res.tx && res.tx.id) {
      justAddedTxId = res.tx.id;
    }

    if (res.card) {
      commandCards.unshift(res.card);
      if (commandCards.length > 3) commandCards.pop();
    }
    if (res.toast) {
      VF.toast(res.toast);
    }

    renderAll(false);
    var feed = $('feedList');
    if (feed) feed.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- Native Voice & Auto-Tx Callbacks ---------- */
  window.onVoiceState = function (state) {
    voiceActive = (state === 'listening');
    var btn = $('micBtn');
    if (btn) btn.classList.toggle('listening', voiceActive);
  };

  window.onVoicePartial = function (text) {
    var input = $('cmdInput');
    if (input && text) input.value = text;
  };

  window.onVoiceResult = function (text) {
    var input = $('cmdInput');
    if (input && text) {
      input.value = text;
      input.focus();
      VF.toast('Voice captured — verify & send');
    }
  };

  window.onVoiceError = function (msg) {
    voiceActive = false;
    var btn = $('micBtn');
    if (btn) btn.classList.remove('listening');
    VF.toast(msg || 'Voice input failed', true);
  };

  window.onAutoTransactions = function (jsonString) {
    if (!VF.state) return;
    var count = VF.ledger.ingestAutoTransactions(jsonString);
    if (count > 0) {
      if (VF.state.transactions.length > 0) {
        justAddedTxId = VF.state.transactions[0].id;
      }
      renderAll(false);
      VF.toast('Auto-detected ' + count + (count === 1 ? ' transaction' : ' transactions'));
    }
  };

  window.onNativeResume = function () {
    refreshNotifBadge();
    refreshBioSettings();
    if (VF.lock && VF.lock.onResume) VF.lock.onResume();
    var pending = VF.native.drainAutoQueue();
    if (pending && pending !== '[]') {
      window.onAutoTransactions(pending);
    }
  };

  window.handleAndroidBack = function () {
    var modals = ['editModal', 'addAccModal', 'statsModal', 'settingsModal', 'setupModal'];
    for (var i = 0; i < modals.length; i++) {
      if (isModalOpen(modals[i])) {
        if (modals[i] === 'setupModal' && !VF.state.setupComplete) return true;
        closeModal(modals[i]);
        return true;
      }
    }
    if (walletOverlayOpen) {
      closeWalletOverlay();
      return true;
    }
    return false;
  };

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    // Header Eye strictly masks numbers; never tucks or alters card holder state
    $('maskBtn').addEventListener('click', function () {
      VF.appear.set({ mask: !VF.prefs.mask });
      renderAll(false);
      var shell = $('appShell');
      if (shell) {
        shell.classList.remove('mask-pulse');
        void shell.offsetWidth;
        shell.classList.add('mask-pulse');
        setTimeout(function () { shell.classList.remove('mask-pulse'); }, 280);
      }
    });

    $('themeBtn').addEventListener('click', function () {
      var btn = $('themeBtn');
      VF.appear.set({ theme: VF.prefs.theme === 'dark' ? 'light' : 'dark' });
      renderHeaderControls();
      if (btn) {
        btn.classList.remove('spin-pop');
        void btn.offsetWidth;
        btn.classList.add('spin-pop');
      }
    });

    $('lockNowBtn').addEventListener('click', function () {
      forceHideWalletOverlay();
      VF.lock.lock();
    });

    $('settingsBtn').addEventListener('click', openSettingsModal);

    // Top-right + button next to the Passbook count badge
    $('pouchAddBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      openAddAccountModal();
    });

    // Tapping the stitched leather pouch pops out cards into blurred overlay
    $('cardTrack').addEventListener('click', function (e) {
      if (e.target.closest('#leatherHolderBtn')) {
        openWalletOverlay();
      }
    });

    // Wallet Overlay Interactions (Select Account, Switch Card, Back to Fan, Dedicated Hide)
    var walletOverlay = $('walletOverlay');
    walletOverlay.addEventListener('click', function (e) {
      if (e.target === walletOverlay) {
        closeWalletOverlay();
        return;
      }
      if (e.target.closest('[data-wo-hide]')) {
        closeWalletOverlay();
        return;
      }
      if (e.target.closest('[data-wo-fan]')) {
        VF.native.vibrate(8);
        walletOverlayMode = 'fan';
        renderWalletOverlayContent();
        return;
      }
      var selectCard = e.target.closest('[data-select-card]');
      if (selectCard) {
        activeCardIndex = parseInt(selectCard.getAttribute('data-select-card'), 10) || 0;
        walletOverlayMode = 'focus';
        VF.native.vibrate(10);
        renderWalletOverlayContent();
        return;
      }
      var switchPill = e.target.closest('[data-switch-card]');
      if (switchPill) {
        var idx = parseInt(switchPill.getAttribute('data-switch-card'), 10) || 0;
        if (idx !== activeCardIndex) {
          activeCardIndex = idx;
          VF.native.vibrate(8);
          renderWalletOverlayContent();
        }
      }
    });

    $('spendBarCard').addEventListener('click', function () {
      openStatsModal(false);
    });

    $('filterRow').addEventListener('click', function (e) {
      var btn = e.target.closest('.filter-pill');
      if (!btn || btn.id === 'duesQuickBtn') return;
      var f = btn.getAttribute('data-filter');
      if (!f || f === 'date') return;
      activeFilter = f;
      document.querySelectorAll('#filterRow .filter-pill[data-filter]').forEach(function (el) {
        el.classList.toggle('active', el.getAttribute('data-filter') === f);
      });
      $('pickDateLabel').textContent = 'Pick Date';
      renderFeed(true);
    });

    $('pickDateInput').addEventListener('change', function (e) {
      var val = e.target.value;
      if (!val) return;
      pickedDateKey = val;
      activeFilter = 'date';
      document.querySelectorAll('#filterRow .filter-pill[data-filter]').forEach(function (el) {
        el.classList.toggle('active', el.getAttribute('data-filter') === 'date');
      });
      $('pickDateLabel').textContent = val;
      renderFeed(true);
    });

    $('duesQuickBtn').addEventListener('click', function () {
      openStatsModal(true);
    });

    $('feedList').addEventListener('click', function (e) {
      var closeCard = e.target.closest('[data-close-card]');
      if (closeCard) {
        var idx = parseInt(closeCard.getAttribute('data-close-card'), 10);
        commandCards.splice(idx, 1);
        renderFeed(false);
        return;
      }
      var row = e.target.closest('.tx-row');
      if (row) {
        var txId = parseInt(row.getAttribute('data-tx-id'), 10);
        openEditModal(txId);
      }
    });

    $('sendBtn').addEventListener('click', submitCommandInput);
    $('cmdInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCommandInput();
      }
    });

    $('calToggleBtn').addEventListener('click', function () {
      var bar = $('pastDateBar');
      var opening = bar.classList.contains('hidden');
      bar.classList.toggle('hidden', !opening);
      $('calToggleBtn').classList.toggle('active', opening);
      if (opening && !$('pastDateInput').value) {
        $('pastDateInput').value = VF.toDateTimeLocal(Date.now());
      }
    });

    $('clearPastDateBtn').addEventListener('click', function () {
      $('pastDateBar').classList.add('hidden');
      $('calToggleBtn').classList.remove('active');
      $('pastDateInput').value = '';
    });

    $('micBtn').addEventListener('click', function () {
      if (!VF.native.isAvailable()) {
        VF.toast('Voice input works inside the Android app', true);
        return;
      }
      if (voiceActive) VF.native.stopVoice();
      else VF.native.startVoice();
    });

    // Setup Modal
    $('setupAddAccBtn').addEventListener('click', function () { addSetupAccountRow('', 0); });
    $('setupSaveBtn').addEventListener('click', saveSetupModal);
    $('setupCancelBtn').addEventListener('click', function () { closeModal('setupModal'); });
    $('setupImportBtn').addEventListener('click', function () {
      VF.lock.suppressBriefly(45000);
      $('importFileInput').click();
    });

    // Add Account Modal
    $('addAccSaveBtn').addEventListener('click', saveAddAccount);
    $('addAccCancelBtn').addEventListener('click', function () { closeModal('addAccModal'); });

    // Edit Modal
    $('editType').addEventListener('change', syncEditFriendVisibility);
    $('editSaveBtn').addEventListener('click', saveEditModal);
    $('editDeleteBtn').addEventListener('click', deleteEditModal);
    $('editCancelBtn').addEventListener('click', function () { closeModal('editModal'); });

    // Stats Modal
    $('statsCloseBtn').addEventListener('click', function () { closeModal('statsModal'); });
    $('statsBody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-quick-settle]');
      if (!btn) return;
      var friendName = btn.getAttribute('data-quick-settle');
      var res = VF.ledger.settleFriend(friendName, Date.now());
      if (res && res.error) VF.toast(res.error, true);
      else if (res && res.toast) {
        VF.toast(res.toast);
        renderAll(false);
        openStatsModal($('statsTitle').textContent === 'Friends & Dues');
      }
    });

    // Settings Modal
    $('settingsCloseBtn').addEventListener('click', function () { closeModal('settingsModal'); });

    $('openNotifBtn').addEventListener('click', function () {
      VF.lock.suppressBriefly(30000);
      VF.native.openNotifSettings();
    });

    $('openAppInfoBtn').addEventListener('click', function () {
      VF.lock.suppressBriefly(30000);
      VF.native.openAppInfo();
    });

    $('simAutoBtn').addEventListener('click', function () {
      var ok = VF.native.simulateAutoTx('DEBIT', 45, 'Test Chai Stall', VF.state.upiAccounts[0].name);
      if (!ok) {
        var fake = JSON.stringify([{
          tsMs: Date.now(), type: 'DEBIT', amount: 45,
          merchant: 'Test Chai Stall', accountHint: VF.state.upiAccounts[0].name, simulated: true
        }]);
        window.onAutoTransactions(fake);
      }
    });

    $('backupNowBtn').addEventListener('click', function () {
      var res = VF.storage.triggerDailyFileBackup(true);
      if (res && res.indexOf('OK:') === 0) VF.toast('Saved: ' + res.slice(3));
      else VF.toast(res || 'Backup works on Android device', true);
    });

    $('importFileBtn').addEventListener('click', function () {
      VF.lock.suppressBriefly(45000);
      $('importFileInput').click();
    });

    $('importFileInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var res = VF.ledger.restoreFromJsonText(String(reader.result || ''));
        if (res.error) {
          VF.toast(res.error, true);
        } else {
          closeModal('setupModal');
          closeModal('settingsModal');
          renderAll(true);
          VF.toast(res.toast);
        }
      };
      reader.readAsText(file);
    });

    $('copyJsonBtn').addEventListener('click', function () {
      var text = VF.storage.exportJson();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          VF.toast('Backup JSON copied');
        }).catch(function () {
          VF.toast('Clipboard copy blocked', true);
        });
      } else {
        VF.toast('Clipboard unavailable', true);
      }
    });

    // Security & PIN Controls
    $('bioToggle').addEventListener('change', function (e) {
      VF.lock.setBioEnabled(e.target.checked);
      refreshBioSettings();
      VF.toast(e.target.checked ? 'Fingerprint unlock enabled' : 'Fingerprint unlock disabled');
    });

    $('savePinBtn').addEventListener('click', function () {
      var pin = $('pinNewInput').value.trim();
      if (VF.lock.setPin(pin)) {
        $('pinNewInput').value = '';
        VF.toast('4-digit PIN saved');
      } else {
        VF.toast('Enter exactly 4 digits', true);
      }
    });

    // Appearance Controls
    $('appThemeSelect').addEventListener('change', function (e) {
      VF.appear.set({ theme: e.target.value });
      renderHeaderControls();
    });
    $('appFontSelect').addEventListener('change', function (e) {
      VF.appear.set({ font: e.target.value });
    });
    $('colInput').addEventListener('input', function (e) {
      VF.appear.set({ colInput: e.target.value });
    });
    $('colOutput').addEventListener('input', function (e) {
      VF.appear.set({ colOutput: e.target.value });
    });
    $('colCredit').addEventListener('input', function (e) {
      VF.appear.set({ colCredit: e.target.value });
    });
    $('colDebit').addEventListener('input', function (e) {
      VF.appear.set({ colDebit: e.target.value });
    });
    $('resetAppearBtn').addEventListener('click', function () {
      VF.appear.reset();
      openSettingsModal();
      renderHeaderControls();
      VF.toast('Appearance reset');
    });
    $('rerunSetupBtn').addEventListener('click', function () {
      closeModal('settingsModal');
      setTimeout(function () { openSetupModal(false); }, 220);
    });

    // Backdrop tap & swipe-down-to-close on all sheets
    ['addAccModal', 'editModal', 'statsModal', 'settingsModal'].forEach(function (id) {
      $(id).addEventListener('click', function (e) {
        if (e.target === $(id)) closeModal(id);
      });
      bindSheetSwipeToClose(id);
    });
    bindSheetSwipeToClose('setupModal');
  }

  VF.ui = {
    renderAll: renderAll,
    playLaunchAnim: playLaunchAnim,
    openSetupModal: openSetupModal,
    openEditModal: openEditModal,
    openStatsModal: openStatsModal
  };

  /* ---------- App Boot ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    VF.storage.loadAsync().then(function () {
      renderAll(false);
      var pending = VF.native.drainAutoQueue();
      if (pending && pending !== '[]') {
        window.onAutoTransactions(pending);
      }
      if (!VF.state.setupComplete) {
        openSetupModal(true);
      }
    });
  });
})();
// END UI.JS
