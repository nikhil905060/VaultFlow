(function initUI() {
  var VF = window.VF || {};
  window.VF = VF;

  var activeFilter = 'all'; // 'all' | 'today' | 'month' | 'date'
  var pickedDateKey = '';
  var activeCardIndex = 0;
  var commandCards = [];
  var voiceActive = false;

  var CAT_COLORS = ['#10B981', '#06B6D4', '#3B82F6', '#8B5CF6', '#F97316', '#EC4899', '#F59E0B', '#64748B'];

  function $(id) { return document.getElementById(id); }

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

  /* ---------- Reference-Proportioned Stacked Wallet Cards ---------- */
  /* Strictly view-only: switching cards NEVER filters feed or changes default payment account */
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
      tag: 'Net Worth · All Wallets',
      name: 'Total Balance',
      balance: totals.total,
      maskedId: '•••• •••• ••••  NET',
      toneClass: 'card-tone-0',
      meta1Lbl: 'Accounts',
      meta1Val: (s.upiAccounts.length + 1) + ' Active',
      meta2Lbl: 'Dues',
      meta2Val: dueVal
    });

    s.upiAccounts.forEach(function (acc, idx) {
      var toneIdx = (idx % 3) + 1;
      var shortCode = String(acc.name || 'UPI').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'UPI';
      cards.push({
        tag: idx === 0 ? 'Primary UPI Account' : 'UPI / Bank Account',
        name: acc.name,
        balance: acc.balance,
        maskedId: '•••• •••• ••••  ' + shortCode,
        toneClass: 'card-tone-' + toneIdx,
        meta1Lbl: 'Account',
        meta1Val: acc.name,
        meta2Lbl: 'Role',
        meta2Val: idx === 0 ? 'Default' : 'Linked'
      });
    });

    cards.push({
      tag: 'Physical Cash Wallet',
      name: 'Cash in Hand',
      balance: s.cashBalance,
      maskedId: '•••• •••• ••••  CASH',
      toneClass: 'card-tone-cash',
      meta1Lbl: 'Wallet',
      meta1Val: 'Offline Cash',
      meta2Lbl: 'Mode',
      meta2Val: 'Physical'
    });

    return cards;
  }

  function renderCards() {
    var track = $('cardTrack');
    var dots = $('cardDots');
    if (!track || !dots) return;

    var cards = buildCardDescriptors();
    var len = cards.length;
    if (activeCardIndex >= len) activeCardIndex = 0;

    var cur = cards[activeCardIndex];
    var next1 = len > 1 ? cards[(activeCardIndex + 1) % len] : null;
    var next2 = len > 2 ? cards[(activeCardIndex + 2) % len] : null;

    var html = [];

    if (next2) {
      html.push('<div class="stack-card stack-peek-2 ' + next2.toneClass + '" data-cycle-card="1"></div>');
    }
    if (next1) {
      html.push('<div class="stack-card stack-peek-1 ' + next1.toneClass + '" data-cycle-card="1"></div>');
    }

    html.push(
      '<div class="stack-card stack-front ' + cur.toneClass + '">' +
        '<div class="wc-top">' +
          '<span class="wc-tag">' + VF.esc(cur.tag) + '</span>' +
          '<button type="button" class="wc-add-btn" data-add-acc="1" aria-label="Add new account">' + VF.svg('plus') + '</button>' +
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
      '</div>'
    );

    track.innerHTML = html.join('');

    dots.innerHTML = cards.map(function (_, i) {
      return '<span class="c-dot' + (i === activeCardIndex ? ' active' : '') + '" data-dot-idx="' + i + '"></span>';
    }).join('');
  }

  function cycleCard(step) {
    var total = buildCardDescriptors().length;
    if (total <= 1) return;
    activeCardIndex = (activeCardIndex + step + total) % total;
    VF.native.vibrate(8);
    renderCards();
  }

  /* ---------- Tick-Track Monthly Spending Bar (Live Gradient) ---------- */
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

  function renderFeed() {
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

        rows.push(
          '<div class="tx-row" data-tx-id="' + tx.id + '">' +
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
  }

  function renderAll() {
    renderHeaderControls();
    renderCards();
    renderMonthlyBar();
    renderFeed();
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
    var modal = $('setupModal');
    var list = $('setupAccountsList');
    if (!modal || !list) return;
    list.innerHTML = '';

    var accs = (VF.state.upiAccounts && VF.state.upiAccounts.length > 0)
      ? VF.state.upiAccounts
      : [{ id: 'upi_1', name: 'UPI', balance: 0 }];
    accs.forEach(function (a) { addSetupAccountRow(a.name, a.balance); });

    $('setupCashInput').value = VF.state.cashBalance || 0;
    $('setupPinInput').value = '';
    $('setupCancelBtn').classList.toggle('hidden', !!isFirstLaunch);
    modal.classList.remove('hidden');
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
    $('setupModal').classList.add('hidden');
    renderAll();
    VF.toast('Wallets saved');
  }

  /* ---------- Add New Account Modal ---------- */
  function openAddAccountModal() {
    $('newAccName').value = '';
    $('newAccBal').value = '0';
    $('addAccModal').classList.remove('hidden');
    setTimeout(function () { $('newAccName').focus(); }, 60);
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
    $('addAccModal').classList.add('hidden');
    renderAll();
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
    $('editModal').classList.remove('hidden');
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
    $('editModal').classList.add('hidden');
    renderAll();
    VF.toast('Updated #' + id);
  }

  function deleteEditModal() {
    var id = parseInt($('editTxId').value, 10);
    VF.ledger.deleteTransaction(id);
    $('editModal').classList.add('hidden');
    renderAll();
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
    $('statsModal').classList.remove('hidden');
  }

  /* ---------- Settings & Appearance Modal ---------- */
  function refreshNotifBadge() {
    var badge = $('notifStatusBadge');
    if (!badge) return;
    var enabled = VF.native.isNotifEnabled();
    badge.textContent = enabled ? 'Active' : 'Not Enabled';
    badge.className = 'status-pill ' + (enabled ? 'ok' : 'warn');
  }

  function refreshFaceSettings() {
    var stats = VF.lock.getStats();
    var enrolled = !!stats.enrolled;
    var badge = $('faceStatusBadge');
    var meta = $('faceLearnedMeta');
    var enrollBtn = $('enrollFaceBtn');
    var addLookBtn = $('addFaceLookBtn');
    var clearBtn = $('clearFaceBtn');

    if (badge) {
      badge.textContent = enrolled ? 'Active' : 'Not Set Up';
      badge.className = 'status-pill ' + (enrolled ? 'ok' : 'warn');
    }
    if (meta) {
      meta.textContent = enrolled
        ? ('Base: ' + (stats.baseCount || 5) + ' angles · Learned: ' + (stats.learnedCount || 0) + '/14 looks. Adapts automatically to beard, tan & lighting.')
        : '5-angle offline Face ID adapts automatically to beard, lighting, and skin tone changes. 4-digit PIN works anytime.';
    }
    if (enrollBtn) {
      enrollBtn.textContent = enrolled ? 'Redo 3D Setup' : '3D Face Setup';
    }
    if (addLookBtn) {
      addLookBtn.classList.toggle('hidden', !enrolled);
    }
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !enrolled);
    }
    var toggle = $('faceToggle');
    if (toggle) toggle.checked = VF.lock.isFaceEnabled();
  }

  function openSettingsModal() {
    refreshNotifBadge();
    refreshFaceSettings();
    $('pinNewInput').value = '';
    $('appThemeSelect').value = VF.prefs.theme;
    $('appFontSelect').value = VF.prefs.font;
    $('colInput').value = VF.prefs.colInput;
    $('colOutput').value = VF.prefs.colOutput;
    $('colCredit').value = VF.prefs.colCredit;
    $('colDebit').value = VF.prefs.colDebit;
    $('settingsModal').classList.remove('hidden');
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

    if (res.card) {
      commandCards.unshift(res.card);
      if (commandCards.length > 3) commandCards.pop();
    }
    if (res.toast) {
      VF.toast(res.toast);
    }

    renderAll();
    var feed = $('feedList');
    if (feed) feed.scrollTop = 0;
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
      renderAll();
      VF.toast('Auto-detected ' + count + (count === 1 ? ' transaction' : ' transactions'));
    }
  };

  window.onNativeResume = function () {
    refreshNotifBadge();
    refreshFaceSettings();
    if (VF.lock && VF.lock.onResume) VF.lock.onResume();
    var pending = VF.native.drainAutoQueue();
    if (pending && pending !== '[]') {
      window.onAutoTransactions(pending);
    }
  };

  window.handleAndroidBack = function () {
    if (VF.lock && VF.lock.isEnrolling && VF.lock.isEnrolling()) {
      VF.lock.cancelEnroll();
      return true;
    }
    var modals = ['editModal', 'addAccModal', 'statsModal', 'settingsModal', 'setupModal'];
    for (var i = 0; i < modals.length; i++) {
      var el = $(modals[i]);
      if (el && !el.classList.contains('hidden')) {
        if (modals[i] === 'setupModal' && !VF.state.setupComplete) return true;
        el.classList.add('hidden');
        return true;
      }
    }
    return false;
  };

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    $('maskBtn').addEventListener('click', function () {
      VF.appear.set({ mask: !VF.prefs.mask });
      renderAll();
    });

    $('themeBtn').addEventListener('click', function () {
      VF.appear.set({ theme: VF.prefs.theme === 'dark' ? 'light' : 'dark' });
      renderHeaderControls();
    });

    $('lockNowBtn').addEventListener('click', function () {
      VF.lock.lock();
    });

    $('settingsBtn').addEventListener('click', openSettingsModal);

    // Stacked Card Deck: swipe left/right or tap to cycle
    var track = $('cardTrack');
    var touchStartX = 0;
    var touchStartY = 0;

    track.addEventListener('touchstart', function (e) {
      if (!e.touches || !e.touches[0]) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    track.addEventListener('touchend', function (e) {
      if (!e.changedTouches || !e.changedTouches[0]) return;
      var dx = e.changedTouches[0].clientX - touchStartX;
      var dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 34 && Math.abs(dx) > Math.abs(dy)) {
        cycleCard(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    track.addEventListener('click', function (e) {
      var addBtn = e.target.closest('[data-add-acc]');
      if (addBtn) {
        e.stopPropagation();
        openAddAccountModal();
        return;
      }
      if (e.target.closest('[data-cycle-card]') || e.target.closest('.stack-front')) {
        cycleCard(1);
      }
    });

    $('cardDots').addEventListener('click', function (e) {
      var dot = e.target.closest('[data-dot-idx]');
      if (!dot) return;
      activeCardIndex = parseInt(dot.getAttribute('data-dot-idx'), 10) || 0;
      VF.native.vibrate(6);
      renderCards();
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
      renderFeed();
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
      renderFeed();
    });

    $('duesQuickBtn').addEventListener('click', function () {
      openStatsModal(true);
    });

    $('feedList').addEventListener('click', function (e) {
      var closeCard = e.target.closest('[data-close-card]');
      if (closeCard) {
        var idx = parseInt(closeCard.getAttribute('data-close-card'), 10);
        commandCards.splice(idx, 1);
        renderFeed();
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

    $('setupAddAccBtn').addEventListener('click', function () { addSetupAccountRow('', 0); });
    $('setupSaveBtn').addEventListener('click', saveSetupModal);
    $('setupCancelBtn').addEventListener('click', function () { $('setupModal').classList.add('hidden'); });
    $('setupImportBtn').addEventListener('click', function () {
      VF.lock.suppressBriefly(45000);
      $('importFileInput').click();
    });

    $('addAccSaveBtn').addEventListener('click', saveAddAccount);
    $('addAccCancelBtn').addEventListener('click', function () { $('addAccModal').classList.add('hidden'); });

    $('editType').addEventListener('change', syncEditFriendVisibility);
    $('editSaveBtn').addEventListener('click', saveEditModal);
    $('editDeleteBtn').addEventListener('click', deleteEditModal);
    $('editCancelBtn').addEventListener('click', function () { $('editModal').classList.add('hidden'); });

    $('statsCloseBtn').addEventListener('click', function () { $('statsModal').classList.add('hidden'); });
    $('statsBody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-quick-settle]');
      if (!btn) return;
      var friendName = btn.getAttribute('data-quick-settle');
      var res = VF.ledger.settleFriend(friendName, Date.now());
      if (res && res.error) VF.toast(res.error, true);
      else if (res && res.toast) {
        VF.toast(res.toast);
        renderAll();
        openStatsModal($('statsTitle').textContent === 'Friends & Dues');
      }
    });

    $('settingsCloseBtn').addEventListener('click', function () { $('settingsModal').classList.add('hidden'); });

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
          $('setupModal').classList.add('hidden');
          $('settingsModal').classList.add('hidden');
          renderAll();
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

    // 3D Face Recognition & Adaptive Look Controls
    $('enrollFaceBtn').addEventListener('click', function () {
      VF.lock.startEnroll();
    });

    $('addFaceLookBtn').addEventListener('click', function () {
      VF.lock.startAddLook();
    });

    $('clearFaceBtn').addEventListener('click', function () {
      VF.lock.clearFace();
      refreshFaceSettings();
      VF.toast('Face data removed');
    });

    $('faceToggle').addEventListener('change', function (e) {
      VF.lock.setFaceEnabled(e.target.checked);
      VF.toast(e.target.checked ? 'Auto Face Scan enabled' : 'Auto Face Scan disabled');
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
      $('settingsModal').classList.add('hidden');
      openSetupModal(false);
    });

    ['addAccModal', 'editModal', 'statsModal', 'settingsModal'].forEach(function (id) {
      $(id).addEventListener('click', function (e) {
        if (e.target === $(id)) $(id).classList.add('hidden');
      });
    });
  }

  VF.ui = {
    renderAll: renderAll,
    openSetupModal: openSetupModal,
    openEditModal: openEditModal,
    openStatsModal: openStatsModal,
    refreshFaceSettings: refreshFaceSettings
  };

  /* ---------- App Boot ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    VF.storage.loadAsync().then(function () {
      renderAll();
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
