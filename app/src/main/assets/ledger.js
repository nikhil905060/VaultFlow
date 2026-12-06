(function initLedger() {
  var VF = window.VF || {};
  window.VF = VF;

  var COMMON_EXPENSE_WORDS = new Set([
    'chai', 'tea', 'coffee', 'food', 'lunch', 'dinner', 'breakfast', 'snacks', 'snack',
    'milk', 'doodh', 'sabzi', 'veggies', 'grocery', 'groceries', 'ration', 'petrol',
    'diesel', 'fuel', 'bus', 'auto', 'cab', 'taxi', 'train', 'metro', 'ticket', 'fare',
    'rent', 'room', 'bill', 'electricity', 'bijli', 'wifi', 'broadband', 'recharge',
    'gym', 'protein', 'whey', 'creatine', 'eggs', 'egg', 'paneer', 'chicken', 'curd',
    'dahi', 'fruit', 'fruits', 'banana', 'apple', 'juice', 'shake', 'water', 'bottle',
    'medicine', 'meds', 'medical', 'doctor', 'pharmacy', 'hospital', 'barber', 'haircut',
    'salon', 'clothes', 'shirt', 'pant', 'jeans', 'shoes', 'loafers', 'sneakers',
    'shopping', 'tailor', 'stitching', 'laundry', 'movie', 'book', 'books', 'notebook',
    'pen', 'print', 'xerox', 'photocopy', 'fee', 'fees', 'form', 'exam', 'library',
    'repair', 'bike', 'service', 'oil', 'tyre', 'puncture', 'parking', 'toll', 'soap',
    'shampoo', 'paste', 'brush', 'detergent', 'roti', 'paratha', 'dal', 'rice', 'atta',
    'flour', 'sugar', 'gud', 'salt', 'samosa', 'momos', 'pizza', 'burger', 'maggi',
    'chowmein', 'biryani', 'thali', 'icecream', 'sweets', 'mithai', 'cake', 'hotel',
    'cafe', 'canteen', 'mess', 'zomato', 'swiggy', 'blinkit', 'amazon', 'flipkart',
    'myntra', 'ajio', 'gift', 'donation', 'misc', 'other', 'expense', 'spend', 'spent',
    'paid', 'buy', 'bought', 'purchase', 'salary', 'stipend', 'income', 'refund',
    'cashback', 'bonus', 'interest', 'pocket', 'money', 'home', 'market', 'shop'
  ]);

  var CATEGORY_RULES = [
    { cat: 'Food', rx: /\b(chai|tea|coffee|food|lunch|dinner|breakfast|snack|snacks|milk|doodh|sabzi|grocery|groceries|ration|eggs|egg|paneer|chicken|curd|dahi|fruit|fruits|banana|juice|shake|water|bottle|roti|paratha|dal|rice|atta|flour|samosa|momos|pizza|burger|maggi|biryani|thali|icecream|sweets|mithai|cake|hotel|cafe|canteen|mess|zomato|swiggy|blinkit|gud|sugar)\b/i },
    { cat: 'Travel', rx: /\b(petrol|diesel|fuel|bus|roadways|auto|cab|uber|ola|rapido|taxi|train|metro|ticket|fare|bike|service|tyre|puncture|parking|toll|travel|trip)\b/i },
    { cat: 'Bills', rx: /\b(recharge|jio|airtel|vi|bsnl|wifi|broadband|electricity|bijli|bill|rent|room|gas|cylinder|emi|subscription|apple music)\b/i },
    { cat: 'Health', rx: /\b(gym|protein|whey|creatine|medicine|meds|medical|doctor|pharmacy|hospital|barber|haircut|salon|fitness)\b/i },
    { cat: 'Shopping', rx: /\b(clothes|shirt|pant|jeans|shoes|loafers|sneakers|shopping|tailor|stitching|amazon|flipkart|myntra|ajio|watch|earphone|iem|cable|mobile|phone|charger|cover|soap|shampoo|laundry)\b/i },
    { cat: 'Study', rx: /\b(book|books|notebook|pen|print|xerox|photocopy|fee|fees|form|exam|library|course|ignou|iti|study|class)\b/i },
    { cat: 'Income', rx: /\b(salary|stipend|income|refund|cashback|bonus|interest|freelance|commission|received|deposit)\b/i }
  ];

  function titleCase(str) {
    return String(str || '').trim().replace(/\s+/g, ' ').replace(/\b\w/g, function (c) {
      return c.toUpperCase();
    });
  }

  function detectCategory(text, type, fullLoan) {
    if (type === 'CREDIT') {
      for (var i = 0; i < CATEGORY_RULES.length; i++) {
        if (CATEGORY_RULES[i].rx.test(text)) return CATEGORY_RULES[i].cat;
      }
      return 'Income';
    }
    if (type === 'SETTLE_IN' || type === 'SETTLE_OUT') return 'Settlement';
    if (fullLoan) return 'Udhar';
    for (var j = 0; j < CATEGORY_RULES.length; j++) {
      if (CATEGORY_RULES[j].rx.test(text)) return CATEGORY_RULES[j].cat;
    }
    return 'General';
  }

  function findAccountMatch(hint) {
    var s = VF.state;
    if (!hint) return s.upiAccounts[0].name;
    var h = String(hint).trim().toLowerCase();
    if (h === 'cash' || h === 'wallet') return 'Cash';
    for (var i = 0; i < s.upiAccounts.length; i++) {
      if (s.upiAccounts[i].name.toLowerCase() === h) return s.upiAccounts[i].name;
    }
    for (var j = 0; j < s.upiAccounts.length; j++) {
      var nm = s.upiAccounts[j].name.toLowerCase();
      if (nm.indexOf(h) !== -1 || h.indexOf(nm) !== -1) return s.upiAccounts[j].name;
    }
    return s.upiAccounts[0].name;
  }

  function adjustAccountBalance(accountName, delta) {
    var s = VF.state;
    var d = VF.round2(delta);
    if (d === 0) return;
    if (String(accountName).toLowerCase() === 'cash') {
      s.cashBalance = VF.round2(s.cashBalance + d);
      return;
    }
    for (var i = 0; i < s.upiAccounts.length; i++) {
      if (s.upiAccounts[i].name.toLowerCase() === String(accountName).toLowerCase()) {
        s.upiAccounts[i].balance = VF.round2(s.upiAccounts[i].balance + d);
        return;
      }
    }
    if (s.upiAccounts.length > 0) {
      s.upiAccounts[0].balance = VF.round2(s.upiAccounts[0].balance + d);
    }
  }

  function findCanonicalFriend(name) {
    var clean = titleCase(name);
    if (!clean) return '';
    var keys = Object.keys(VF.state.friends || {});
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === clean.toLowerCase()) return keys[i];
    }
    return clean;
  }

  function adjustFriendBalance(name, delta) {
    var key = findCanonicalFriend(name);
    if (!key) return;
    var cur = VF.round2(VF.state.friends[key] || 0);
    var next = VF.round2(cur + delta);
    if (Math.abs(next) < 0.01) {
      delete VF.state.friends[key];
    } else {
      VF.state.friends[key] = next;
    }
  }

  function applyTransactionImpact(tx, dir) {
    var d = dir >= 0 ? 1 : -1;
    if (tx.type === 'DEBIT') {
      adjustAccountBalance(tx.accountName, -d * tx.amount);
      if (Array.isArray(tx.splitFriends) && tx.splitFriends.length > 0 && tx.perFriendShare > 0) {
        tx.splitFriends.forEach(function (f) {
          adjustFriendBalance(f, d * tx.perFriendShare);
        });
      }
    } else if (tx.type === 'CREDIT') {
      adjustAccountBalance(tx.accountName, d * tx.amount);
    } else if (tx.type === 'FRIEND_PAID') {
      var share = tx.myShare > 0 ? tx.myShare : tx.amount;
      if (tx.payer) {
        adjustFriendBalance(tx.payer, -d * share);
      }
    } else if (tx.type === 'SETTLE_IN') {
      adjustAccountBalance(tx.accountName, d * tx.amount);
      if (tx.settleFriend) {
        adjustFriendBalance(tx.settleFriend, -d * tx.amount);
      }
    } else if (tx.type === 'SETTLE_OUT') {
      adjustAccountBalance(tx.accountName, -d * tx.amount);
      if (tx.settleFriend) {
        adjustFriendBalance(tx.settleFriend, d * tx.amount);
      }
    }
  }

  function sortTransactions() {
    VF.state.transactions.sort(function (a, b) {
      if (b.tsMs !== a.tsMs) return b.tsMs - a.tsMs;
      return b.id - a.id;
    });
  }

  function addTransaction(txInput) {
    var tsMs = Number(txInput.tsMs) || Date.now();
    var tx = {
      id: VF.state.nextId++,
      ts: VF.formatTs(tsMs),
      tsMs: tsMs,
      type: txInput.type || 'DEBIT',
      amount: VF.round2(Math.abs(txInput.amount || 0)),
      myShare: VF.round2(txInput.myShare != null ? txInput.myShare : txInput.amount),
      perFriendShare: VF.round2(txInput.perFriendShare || 0),
      splitFriends: Array.isArray(txInput.splitFriends) ? txInput.splitFriends.map(findCanonicalFriend).filter(Boolean) : [],
      fullLoan: Boolean(txInput.fullLoan),
      accountName: String(txInput.accountName || VF.state.upiAccounts[0].name),
      category: String(txInput.category || 'General'),
      note: String(txInput.note || '').trim(),
      payer: txInput.payer ? findCanonicalFriend(txInput.payer) : '',
      settleFriend: txInput.settleFriend ? findCanonicalFriend(txInput.settleFriend) : '',
      autoDetected: Boolean(txInput.autoDetected)
    };

    applyTransactionImpact(tx, +1);
    VF.state.transactions.push(tx);
    sortTransactions();
    VF.storage.save(true);
    return tx;
  }

  function updateTransaction(id, patch) {
    var idx = VF.state.transactions.findIndex(function (t) { return t.id === id; });
    if (idx === -1) return null;
    var oldTx = VF.state.transactions[idx];
    applyTransactionImpact(oldTx, -1);

    var tsMs = Number(patch.tsMs) || oldTx.tsMs;
    var newTx = {
      id: oldTx.id,
      ts: VF.formatTs(tsMs),
      tsMs: tsMs,
      type: patch.type || oldTx.type,
      amount: VF.round2(Math.abs(patch.amount)),
      myShare: VF.round2(patch.myShare),
      perFriendShare: VF.round2(patch.perFriendShare),
      splitFriends: Array.isArray(patch.splitFriends) ? patch.splitFriends.map(findCanonicalFriend).filter(Boolean) : [],
      fullLoan: Boolean(patch.fullLoan),
      accountName: String(patch.accountName || VF.state.upiAccounts[0].name),
      category: String(patch.category || 'General').trim() || 'General',
      note: String(patch.note || '').trim(),
      payer: patch.payer ? findCanonicalFriend(patch.payer) : '',
      settleFriend: patch.settleFriend ? findCanonicalFriend(patch.settleFriend) : '',
      autoDetected: Boolean(oldTx.autoDetected)
    };

    applyTransactionImpact(newTx, +1);
    VF.state.transactions[idx] = newTx;
    sortTransactions();
    VF.storage.save(true);
    return newTx;
  }

  function deleteTransaction(id) {
    var idx = VF.state.transactions.findIndex(function (t) { return t.id === id; });
    if (idx === -1) return null;
    var oldTx = VF.state.transactions[idx];
    applyTransactionImpact(oldTx, -1);
    VF.state.transactions.splice(idx, 1);
    VF.storage.save(true);
    return oldTx;
  }

  /* ---------- Account Extraction from Natural Text ---------- */
  function extractAccountFromTokens(tokens) {
    var s = VF.state;
    var accNames = s.upiAccounts.map(function (a) { return a.name; });
    var matchedAcc = null;
    var remaining = [];

    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      var low = tok.toLowerCase();
      if (!matchedAcc) {
        if (low === 'cash' || low === 'wallet') {
          matchedAcc = 'Cash';
          continue;
        }
        if (low === 'upi') {
          matchedAcc = s.upiAccounts[0].name;
          continue;
        }
        var found = null;
        for (var j = 0; j < accNames.length; j++) {
          if (accNames[j].toLowerCase() === low) {
            found = accNames[j];
            break;
          }
        }
        if (found) {
          matchedAcc = found;
          continue;
        }
      }
      remaining.push(tok);
    }

    return {
      accountName: matchedAcc || s.upiAccounts[0].name,
      tokens: remaining
    };
  }

  function isKnownFriend(word) {
    var low = String(word || '').toLowerCase();
    var keys = Object.keys(VF.state.friends || {});
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === low) return true;
    }
    return false;
  }

  /* ---------- Command & Natural Language Engine ---------- */
  function getTotals() {
    var s = VF.state;
    var upiSum = s.upiAccounts.reduce(function (acc, a) { return acc + VF.round2(a.balance); }, 0);
    var cash = VF.round2(s.cashBalance);
    var total = VF.round2(upiSum + cash);
    var receivable = 0;
    var payable = 0;
    Object.keys(s.friends || {}).forEach(function (k) {
      var v = VF.round2(s.friends[k]);
      if (v > 0) receivable = VF.round2(receivable + v);
      else if (v < 0) payable = VF.round2(payable + Math.abs(v));
    });
    return { upiSum: upiSum, cash: cash, total: total, receivable: receivable, payable: payable };
  }

  function settleFriendCmd(rawArgs, customTsMs) {
    var parts = rawArgs.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) {
      return { card: { title: 'Settle Usage', body: 'Use: settle <friend> [amount] [account]\nExample: settle manish  or  settle rahul 200 cash' } };
    }

    var accInfo = extractAccountFromTokens(parts);
    var toks = accInfo.tokens;
    var customAmt = null;
    var nameTokens = [];
    for (var i = 0; i < toks.length; i++) {
      var n = parseFloat(toks[i].replace(/,/g, ''));
      if (!isNaN(n) && n > 0 && customAmt === null) {
        customAmt = VF.round2(n);
      } else {
        nameTokens.push(toks[i]);
      }
    }

    var targetRaw = nameTokens.join(' ').trim();
    var friendKey = Object.keys(VF.state.friends).find(function (k) {
      return k.toLowerCase() === targetRaw.toLowerCase() || k.toLowerCase().indexOf(targetRaw.toLowerCase()) !== -1;
    });

    if (!friendKey) {
      return { error: 'No pending dues found for "' + targetRaw + '"' };
    }

    var bal = VF.round2(VF.state.friends[friendKey]);
    if (Math.abs(bal) < 0.01) {
      return { error: friendKey + ' is already settled.' };
    }

    var amt = customAmt !== null ? Math.min(customAmt, Math.abs(bal)) : Math.abs(bal);
    var txType = bal > 0 ? 'SETTLE_IN' : 'SETTLE_OUT';
    var tx = addTransaction({
      tsMs: customTsMs || Date.now(),
      type: txType,
      amount: amt,
      myShare: 0,
      perFriendShare: 0,
      splitFriends: [],
      fullLoan: false,
      accountName: accInfo.accountName,
      category: 'Settlement',
      note: (txType === 'SETTLE_IN' ? 'Settled from ' : 'Settled to ') + friendKey,
      settleFriend: friendKey
    });

    return { toast: (txType === 'SETTLE_IN' ? 'Received ' : 'Paid ') + VF.fmt(amt) + ' (' + friendKey + ')', tx: tx };
  }

  function restoreFromJsonText(jsonStr) {
    try {
      var parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object') {
        return { error: 'Invalid JSON structure' };
      }
      var normalized = VF.normalizeState(parsed);
      normalized.setupComplete = true;
      VF.state = normalized;
      VF.storage.save(true);
      return {
        toast: 'Restored ' + normalized.transactions.length + ' entries & ' + normalized.upiAccounts.length + ' UPI accounts'
      };
    } catch (e) {
      return { error: 'Invalid JSON: ' + e.message };
    }
  }

  function executeInput(rawInput, customTsMs) {
    var raw = String(rawInput || '').trim();
    if (!raw) return null;

    var lower = raw.toLowerCase();

    // 1. Direct Commands
    if (lower === 'lock') {
      if (VF.lock) VF.lock.lock();
      return { silent: true };
    }

    if (lower === 'setup') {
      if (VF.ui) VF.ui.openSetupModal(false);
      return { silent: true };
    }

    if (lower === 'stats' || lower === 'report') {
      if (VF.ui) VF.ui.openStatsModal();
      return { silent: true };
    }

    if (lower === 'bal' || lower === 'balance') {
      var t = getTotals();
      var lines = [
        'Total Net Balance: ' + VF.fmtMasked(t.total),
        '----------------------------'
      ];
      VF.state.upiAccounts.forEach(function (a) {
        lines.push(a.name + ' (UPI): ' + VF.fmtMasked(a.balance));
      });
      lines.push('Cash Wallet: ' + VF.fmtMasked(t.cash));
      if (t.receivable > 0 || t.payable > 0) {
        lines.push('----------------------------');
        if (t.receivable > 0) lines.push('To Receive (Lena): ' + VF.fmtMasked(t.receivable));
        if (t.payable > 0) lines.push('To Pay (Dena): ' + VF.fmtMasked(t.payable));
      }
      return { card: { title: 'Balance Summary', body: lines.join('\n') } };
    }

    if (lower === 'dues' || lower === 'udhar') {
      var keys = Object.keys(VF.state.friends || {});
      if (keys.length === 0) {
        return { card: { title: 'Dues & Udhar', body: 'All settled. Zero pending dues.' } };
      }
      var dLines = keys.map(function (k) {
        var v = VF.round2(VF.state.friends[k]);
        return v > 0
          ? k + ' owes you ' + VF.fmtMasked(v) + ' (Lena)'
          : 'You owe ' + k + ' ' + VF.fmtMasked(Math.abs(v)) + ' (Dena)';
      });
      return { card: { title: 'Dues & Udhar (' + keys.length + ')', body: dLines.join('\n') } };
    }

    if (lower === 'undo') {
      if (VF.state.transactions.length === 0) return { error: 'Nothing to undo' };
      var latest = VF.state.transactions.reduce(function (best, cur) {
        return cur.id > best.id ? cur : best;
      }, VF.state.transactions[0]);
      deleteTransaction(latest.id);
      return { toast: 'Undone #' + latest.id + ' (' + VF.fmt(latest.amount) + ')' };
    }

    if (lower === 'backup') {
      var jsonStr = VF.storage.exportJson();
      var res = VF.storage.triggerDailyFileBackup(true);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(jsonStr).catch(function () {});
      }
      var msg = (res && res.indexOf('OK:') === 0)
        ? 'Saved to ' + res.slice(3) + ' (and copied to clipboard)'
        : 'Backup JSON copied to clipboard (' + VF.state.transactions.length + ' entries)';
      return { card: { title: 'Backup Created', body: msg } };
    }

    if (/^pin\s+\d{4}$/i.test(raw)) {
      var newPin = raw.split(/\s+/)[1];
      VF.lock.setPin(newPin);
      return { toast: 'Lock PIN updated successfully' };
    }

    if (/^settle\b/i.test(raw)) {
      return settleFriendCmd(raw.replace(/^settle\b/i, ''), customTsMs);
    }

    if (/^(rm|del|delete)\s+#?\d+$/i.test(raw)) {
      var delId = parseInt(raw.replace(/\D/g, ''), 10);
      var removed = deleteTransaction(delId);
      if (!removed) return { error: 'Entry #' + delId + ' not found' };
      return { toast: 'Deleted #' + delId + ' (' + VF.fmt(removed.amount) + ')' };
    }

    if (/^edit(\s+#?\d+)?$/i.test(raw)) {
      var mId = raw.match(/\d+/);
      var targetTx = mId
        ? VF.state.transactions.find(function (tx) { return tx.id === parseInt(mId[0], 10); })
        : VF.state.transactions[0];
      if (!targetTx) return { error: 'Transaction not found to edit' };
      if (VF.ui) VF.ui.openEditModal(targetTx.id);
      return { silent: true };
    }

    if (/^find\s+/i.test(raw)) {
      var q = raw.replace(/^find\s+/i, '').trim().toLowerCase();
      var hits = VF.state.transactions.filter(function (tx) {
        var hay = [
          '#' + tx.id, tx.note, tx.category, tx.accountName,
          tx.payer, tx.settleFriend, (tx.splitFriends || []).join(' '), String(tx.amount)
        ].join(' ').toLowerCase();
        return hay.indexOf(q) !== -1;
      });
      if (hits.length === 0) {
        return { card: { title: 'Search: "' + q + '"', body: 'No matching entries found.' } };
      }
      var sum = hits.reduce(function (a, b) { return a + b.amount; }, 0);
      var rows = hits.slice(0, 12).map(function (tx) {
        return '#' + tx.id + ' | ' + VF.fmtMasked(tx.amount) + ' | ' + (tx.note || tx.category) + ' (' + tx.accountName + ')';
      });
      if (hits.length > 12) rows.push('...and ' + (hits.length - 12) + ' more');
      rows.push('Total matched: ' + VF.fmtMasked(sum));
      return { card: { title: 'Search "' + q + '" (' + hits.length + ')', body: rows.join('\n') } };
    }

    if (/^restore\s+/i.test(raw)) {
      var jsonPart = raw.replace(/^restore\s+/i, '').trim();
      return restoreFromJsonText(jsonPart);
    }

    // 2. Natural Transaction Parsing
    var tsMs = customTsMs || Date.now();

    // 2A. Credit: "+5000 salary" or "credit 5000 salary"
    var creditMatch = raw.match(/^(?:\+|credit\s+|cr\s+|received\s+|rec\s+)₹?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)(.*)$/i);
    if (creditMatch) {
      var cAmt = VF.round2(parseFloat(creditMatch[1].replace(/,/g, '')));
      if (cAmt <= 0) return { error: 'Enter a valid amount' };
      var cToks = creditMatch[2].trim().split(/\s+/).filter(Boolean);
      var cAcc = extractAccountFromTokens(cToks);
      var cNote = cAcc.tokens.join(' ').trim() || 'Income';
      var cTx = addTransaction({
        tsMs: tsMs,
        type: 'CREDIT',
        amount: cAmt,
        myShare: 0,
        perFriendShare: 0,
        accountName: cAcc.accountName,
        category: detectCategory(cNote, 'CREDIT', false),
        note: cNote
      });
      return { toast: 'Added +' + VF.fmt(cAmt) + ' to ' + cAcc.accountName, tx: cTx };
    }

    // 2B. Friend Paid: "100 paid by aman" or "100 food paid by aman"
    var fpMatch = raw.match(/^₹?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(.*?)\s*\bpaid\s+by\s+([a-zA-Z][a-zA-Z0-9 _-]{1,24})$/i);
    if (fpMatch) {
      var fpAmt = VF.round2(parseFloat(fpMatch[1].replace(/,/g, '')));
      var fpMid = fpMatch[2].trim();
      var payer = findCanonicalFriend(fpMatch[3].trim());
      if (fpAmt <= 0 || !payer) return { error: 'Invalid friend paid entry' };
      var fpNote = fpMid ? (fpMid + ' (paid by ' + payer + ')') : ('Paid by ' + payer);
      var fpTx = addTransaction({
        tsMs: tsMs,
        type: 'FRIEND_PAID',
        amount: fpAmt,
        myShare: fpAmt,
        perFriendShare: 0,
        accountName: 'Friend',
        category: detectCategory(fpMid || 'General', 'FRIEND_PAID', false),
        note: fpNote,
        payer: payer
      });
      return { toast: payer + ' paid ' + VF.fmt(fpAmt) + ' (Added to Dena)', tx: fpTx };
    }

    // 2C. Standard leading amount: Debit / Split / Full Udhar
    var amtMatch = raw.match(/^₹?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(.*)$/);
    if (!amtMatch) {
      return { error: 'Unrecognized input. Try "50 chai upi", "+5000 salary", or "bal".' };
    }

    var amt = VF.round2(parseFloat(amtMatch[1].replace(/,/g, '')));
    if (!isFinite(amt) || amt <= 0) return { error: 'Amount must be greater than 0' };

    var restText = amtMatch[2].trim();

    // Check Equal Split: "200 food with rahul" / "300 dinner with rahul, aman" / "200 food split rahul"
    var splitMatch = restText.match(/^(.*?)\s*\b(?:with|split(?:\s+with)?)\s+(.+)$/i);
    if (splitMatch) {
      var beforeWith = splitMatch[1].trim();
      var afterWith = splitMatch[2].trim();

      var accFromBefore = extractAccountFromTokens(beforeWith.split(/\s+/).filter(Boolean));
      var accFromAfter = extractAccountFromTokens(afterWith.split(/\s+/).filter(Boolean));
      var splitAcc = (beforeWith.toLowerCase().match(/\b(cash|upi)\b/) || accFromBefore.tokens.length < beforeWith.split(/\s+/).filter(Boolean).length)
        ? accFromBefore.accountName
        : accFromAfter.accountName;

      var friendRawStr = accFromAfter.tokens.join(' ');
      var friendList = friendRawStr
        .split(/[,&]|\band\b/i)
        .map(function (x) { return findCanonicalFriend(x.trim()); })
        .filter(Boolean);

      if (friendList.length > 0) {
        var divisor = friendList.length + 1;
        var each = VF.round2(amt / divisor);
        var myShare = VF.round2(amt - each * friendList.length);
        var splitNote = (accFromBefore.tokens.join(' ').trim() || 'Split') + ' (with ' + friendList.join(', ') + ')';
        var sTx = addTransaction({
          tsMs: tsMs,
          type: 'DEBIT',
          amount: amt,
          myShare: myShare,
          perFriendShare: each,
          splitFriends: friendList,
          fullLoan: false,
          accountName: splitAcc,
          category: detectCategory(accFromBefore.tokens.join(' '), 'DEBIT', false),
          note: splitNote
        });
        return { toast: 'Split ' + VF.fmt(amt) + ' (' + VF.fmt(each) + '/person)', tx: sTx };
      }
    }

    // Extract account token from rest
    var accRes = extractAccountFromTokens(restText.split(/\s+/).filter(Boolean));
    var toks = accRes.tokens;

    // Check Full Udhar:
    // Pattern 1: explicit "udhar/loan/lent <name>" or "<name> udhar/loan"
    var udharFriend = null;
    var udharNoteToks = [];
    var udharIdx = toks.findIndex(function (w) { return /^(udhar|loan|lent|lend)$/i.test(w); });

    if (udharIdx !== -1) {
      var withoutKw = toks.filter(function (_, idx) { return idx !== udharIdx; });
      if (withoutKw.length > 0) {
        udharFriend = findCanonicalFriend(withoutKw[0]);
        udharNoteToks = withoutKw;
      }
    } else if (toks.length >= 1 && isKnownFriend(toks[0])) {
      // Pattern 2: first token is an already-known friend
      udharFriend = findCanonicalFriend(toks[0]);
      udharNoteToks = toks;
    } else if (toks.length >= 2) {
      // Pattern 3: "353 manish recharge" -> first word is likely a person's name (not an expense word)
      var first = toks[0];
      if (/^[a-zA-Z]{2,18}$/.test(first) && !COMMON_EXPENSE_WORDS.has(first.toLowerCase())) {
        udharFriend = findCanonicalFriend(first);
        udharNoteToks = toks;
      }
    }

    if (udharFriend) {
      var uNote = udharNoteToks.join(' ').trim() || ('Udhar to ' + udharFriend);
      var uTx = addTransaction({
        tsMs: tsMs,
        type: 'DEBIT',
        amount: amt,
        myShare: 0,
        perFriendShare: amt,
        splitFriends: [udharFriend],
        fullLoan: true,
        accountName: accRes.accountName,
        category: 'Udhar',
        note: uNote
      });
      return { toast: 'Udhar ' + VF.fmt(amt) + ' to ' + udharFriend, tx: uTx };
    }

    // 2D. Normal Debit Expense ("50 chai upi")
    var dNote = toks.join(' ').trim() || 'Expense';
    var dTx = addTransaction({
      tsMs: tsMs,
      type: 'DEBIT',
      amount: amt,
      myShare: amt,
      perFriendShare: 0,
      splitFriends: [],
      fullLoan: false,
      accountName: accRes.accountName,
      category: detectCategory(dNote, 'DEBIT', false),
      note: dNote
    });
    return { toast: 'Spent ' + VF.fmt(amt) + ' via ' + accRes.accountName, tx: dTx };
  }

  /* ---------- Auto-Detected Notification Queue Ingestion ---------- */
  function ingestAutoTransactions(jsonString) {
    var list = [];
    try {
      list = JSON.parse(jsonString || '[]');
    } catch (_) {
      return 0;
    }
    if (!Array.isArray(list) || list.length === 0) return 0;

    var addedCount = 0;
    list.forEach(function (item) {
      if (!item || !item.amount || Number(item.amount) <= 0) return;
      var type = item.type === 'CREDIT' ? 'CREDIT' : 'DEBIT';
      var amt = VF.round2(item.amount);
      var merchant = String(item.merchant || (type === 'CREDIT' ? 'Auto Credit' : 'Auto UPI')).trim();
      var accName = findAccountMatch(item.accountHint || 'UPI');
      var tsMs = Number(item.tsMs) || Date.now();

      // Secondary JS-side 90s dedup safety check
      var isDup = VF.state.transactions.some(function (existing) {
        return existing.autoDetected &&
          existing.type === type &&
          Math.abs(existing.amount - amt) < 0.01 &&
          Math.abs(existing.tsMs - tsMs) < 90000;
      });
      if (isDup && !item.simulated) return;

      addTransaction({
        tsMs: tsMs,
        type: type,
        amount: amt,
        myShare: type === 'DEBIT' ? amt : 0,
        perFriendShare: 0,
        splitFriends: [],
        fullLoan: false,
        accountName: accName,
        category: detectCategory(merchant, type, false),
        note: merchant,
        autoDetected: true
      });
      addedCount++;
    });

    return addedCount;
  }

  function getMonthlySummary(refDate) {
    var d = refDate || new Date();
    var m = d.getMonth();
    var y = d.getFullYear();
    var monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    var spent = 0;
    var income = 0;
    var count = 0;
    var byCat = {};

    VF.state.transactions.forEach(function (tx) {
      var td = new Date(tx.tsMs);
      if (td.getMonth() !== m || td.getFullYear() !== y) return;
      if (tx.type === 'CREDIT') {
        income = VF.round2(income + tx.amount);
      } else if (tx.type === 'DEBIT' || tx.type === 'FRIEND_PAID') {
        var myExp = VF.round2(tx.myShare);
        if (myExp > 0) {
          spent = VF.round2(spent + myExp);
          count++;
          var c = tx.category || 'General';
          byCat[c] = VF.round2((byCat[c] || 0) + myExp);
        }
      }
    });

    var cats = Object.keys(byCat).map(function (k) {
      return { name: k, amount: byCat[k], pct: spent > 0 ? (byCat[k] / spent) * 100 : 0 };
    }).sort(function (a, b) { return b.amount - a.amount; });

    return {
      monthLabel: monthNames[m],
      year: y,
      spent: spent,
      income: income,
      count: count,
      categories: cats
    };
  }

  VF.ledger = {
    execute: executeInput,
    addTransaction: addTransaction,
    updateTransaction: updateTransaction,
    deleteTransaction: deleteTransaction,
    restoreFromJsonText: restoreFromJsonText,
    ingestAutoTransactions: ingestAutoTransactions,
    settleFriend: settleFriendCmd,
    getTotals: getTotals,
    getMonthlySummary: getMonthlySummary,
    findAccountMatch: findAccountMatch
  };
})();
// END LEDGER.JS
