/* ============================================================================
   1. INDEPENDENT INSTANT APP LOCK (5-Angle 3D Wireframe Face ID + 4-Digit PIN)
   Runs first & independently so UI bugs can never freeze the lock screen.
   ============================================================================ */
(function initIndependentLock() {
  var PIN_KEY = 'vf_pin_v1';
  var CUSTOM_FLAG = 'vf_pin_custom_v1';
  var FACE_KEY = 'vf_face_enabled_v1';
  var DEFAULT_PIN = '0000';
  var RING_CIRCUMFERENCE = 641;

  var entered = '';
  var locked = true;
  var enrollMode = false;
  var enrollType = 'full'; // 'full' | 'add_look'
  var currentEnrollStep = 0;
  var suppressUntil = 0;
  var faceVisualState = 'idle'; // 'idle' | 'scanning' | 'enrolling' | 'matched' | 'failed'
  var animRaf = 0;
  var animRunning = false;

  /* ---------- 3D Wireframe Face Mesh Renderer (Pure Black + Cyan/Violet) ---------- */
  var meshNodes = [
    // Forehead & Crown
    [0, -0.94, 0.22], [-0.26, -0.90, 0.16], [0.26, -0.90, 0.16],
    [-0.50, -0.76, 0.04], [0.50, -0.76, 0.04],
    [0, -0.74, 0.42], [-0.30, -0.68, 0.34], [0.30, -0.68, 0.34],
    [-0.58, -0.52, 0.14], [0.58, -0.52, 0.14],
    // Brow Ridge
    [0, -0.46, 0.56], [-0.24, -0.44, 0.52], [0.24, -0.44, 0.52],
    [-0.48, -0.38, 0.36], [0.48, -0.38, 0.36],
    [-0.66, -0.24, 0.06], [0.66, -0.24, 0.06],
    // Eye Sockets
    [-0.32, -0.26, 0.44], [-0.16, -0.24, 0.46], [-0.46, -0.22, 0.34],
    [0.32, -0.26, 0.44], [0.16, -0.24, 0.46], [0.46, -0.22, 0.34],
    [-0.30, -0.14, 0.46], [0.30, -0.14, 0.46],
    // Nose Bridge, Tip & Wings
    [0, -0.24, 0.62], [0, -0.02, 0.78], [0, 0.12, 0.86],
    [-0.14, 0.12, 0.68], [0.14, 0.12, 0.68],
    [0, 0.22, 0.72],
    // Cheekbones & Ears
    [-0.48, 0.02, 0.42], [0.48, 0.02, 0.42],
    [-0.68, 0.04, 0.08], [0.68, 0.04, 0.08],
    [-0.78, -0.04, -0.12], [0.78, -0.04, -0.12],
    [-0.74, 0.18, -0.10], [0.74, 0.18, -0.10],
    // Upper/Lower Lip & Mouth
    [0, 0.36, 0.70], [-0.22, 0.40, 0.58], [0.22, 0.40, 0.58],
    [0, 0.46, 0.68], [0, 0.56, 0.64],
    // Jawline & Chin
    [-0.56, 0.34, 0.24], [0.56, 0.34, 0.24],
    [-0.42, 0.62, 0.34], [0.42, 0.62, 0.34],
    [-0.22, 0.80, 0.46], [0.22, 0.80, 0.46],
    [0, 0.90, 0.52]
  ];

  var meshEdges = [];
  (function buildFaceTopology() {
    var n = meshNodes.length;
    for (var i = 0; i < n; i++) {
      var dists = [];
      for (var j = 0; j < n; j++) {
        if (i === j) continue;
        var dx = meshNodes[i][0] - meshNodes[j][0];
        var dy = meshNodes[i][1] - meshNodes[j][1];
        var dz = meshNodes[i][2] - meshNodes[j][2];
        var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 0.43) dists.push([j, d]);
      }
      dists.sort(function (a, b) { return a[1] - b[1]; });
      var limit = Math.min(dists.length, 4);
      for (var k = 0; k < limit; k++) {
        var a = Math.min(i, dists[k][0]);
        var b = Math.max(i, dists[k][0]);
        var key = a + '_' + b;
        if (!meshEdges[key]) {
          meshEdges[key] = true;
          meshEdges.push([a, b]);
        }
      }
    }
  })();

  var smoothRotY = 0;
  var smoothRotX = 0;

  function startMeshLoop() {
    if (animRunning) return;
    var canvas = document.getElementById('faceMeshCanvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    animRunning = true;
    var startT = performance.now();

    function frame(now) {
      if (!animRunning) return;
      var t = (now - startT) * 0.001;
      var w = canvas.width;
      var h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      var cx = w * 0.5;
      var cy = h * 0.51;
      var scale = Math.min(w, h) * 0.42;

      var speed = (faceVisualState === 'scanning' || faceVisualState === 'enrolling') ? 1.55 : 0.75;
      var targetY = Math.sin(t * speed) * 0.34;
      var targetX = Math.sin(t * 0.6) * 0.06;

      // Visually guide head direction during 5-angle 3D enrollment
      if (enrollMode && enrollType === 'full' && faceVisualState === 'enrolling') {
        if (currentEnrollStep === 0) { targetY = Math.sin(t * 1.4) * 0.08; targetX = 0; }
        else if (currentEnrollStep === 1) { targetY = -0.44 + Math.sin(t * 2.2) * 0.06; targetX = 0; }
        else if (currentEnrollStep === 2) { targetY = 0.44 + Math.sin(t * 2.2) * 0.06; targetX = 0; }
        else if (currentEnrollStep === 3) { targetY = 0; targetX = -0.32 + Math.sin(t * 2.2) * 0.05; }
        else if (currentEnrollStep === 4) { targetY = 0; targetX = 0.32 + Math.sin(t * 2.2) * 0.05; }
      }

      smoothRotY += (targetY - smoothRotY) * 0.12;
      smoothRotX += (targetX - smoothRotX) * 0.12;

      var cosY = Math.cos(smoothRotY), sinY = Math.sin(smoothRotY);
      var cosX = Math.cos(smoothRotX), sinX = Math.sin(smoothRotX);
      var scanY = -1.05 + ((t * (speed * 0.85)) % 2.1);

      var proj = new Array(meshNodes.length);
      for (var i = 0; i < meshNodes.length; i++) {
        var p = meshNodes[i];
        var x1 = p[0] * cosY + p[2] * sinY;
        var z1 = -p[0] * sinY + p[2] * cosY;
        var y2 = p[1] * cosX - z1 * sinX;
        var z2 = p[1] * sinX + z1 * cosX;

        var persp = 2.55 / (2.55 - z2 * 0.72);
        proj[i] = {
          x: cx + x1 * scale * persp,
          y: cy + y2 * scale * persp,
          z: z2,
          ny: p[1],
          persp: persp
        };
      }

      var cPrimary = [34, 211, 238];   // Cyan
      var cSecondary = [139, 92, 246]; // Violet
      if (faceVisualState === 'matched') {
        cPrimary = [52, 211, 153];
        cSecondary = [16, 185, 129];
      } else if (faceVisualState === 'failed') {
        cPrimary = [248, 113, 113];
        cSecondary = [239, 68, 68];
      }

      var isActiveScan = (faceVisualState === 'scanning' || faceVisualState === 'enrolling');

      ctx.lineWidth = 1.15;
      for (var e = 0; e < meshEdges.length; e++) {
        var pa = proj[meshEdges[e][0]];
        var pb = proj[meshEdges[e][1]];
        var avgZ = (pa.z + pb.z) * 0.5;
        var depthAlpha = Math.max(0.14, Math.min(0.88, (avgZ + 0.7) * 0.62));
        var midNy = (pa.ny + pb.ny) * 0.5;
        var scanBoost = isActiveScan ? Math.max(0, 1 - Math.abs(midNy - scanY) * 3.8) * 0.55 : 0;

        var mix = (e % 3 === 0) ? 0.65 : 0.15;
        var r = Math.round(cPrimary[0] * (1 - mix) + cSecondary[0] * mix);
        var g = Math.round(cPrimary[1] * (1 - mix) + cSecondary[1] * mix);
        var b = Math.round(cPrimary[2] * (1 - mix) + cSecondary[2] * mix);

        ctx.strokeStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + Math.min(1, depthAlpha + scanBoost).toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }

      for (var v = 0; v < proj.length; v++) {
        var pt = proj[v];
        var vAlpha = Math.max(0.25, Math.min(1, (pt.z + 0.75) * 0.75));
        var vScan = isActiveScan ? Math.max(0, 1 - Math.abs(pt.ny - scanY) * 4.2) : 0;
        var rad = (1.5 + vScan * 1.9) * pt.persp;

        ctx.fillStyle = vScan > 0.3
          ? 'rgba(255,255,255,' + Math.min(1, 0.75 + vScan * 0.25).toFixed(3) + ')'
          : 'rgba(' + cPrimary[0] + ',' + cPrimary[1] + ',' + cPrimary[2] + ',' + vAlpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      if (isActiveScan) {
        var lineY = cy + scanY * scale * 0.92;
        var grad = ctx.createLinearGradient(cx - scale * 0.85, lineY, cx + scale * 0.85, lineY);
        grad.addColorStop(0, 'rgba(34,211,238,0)');
        grad.addColorStop(0.5, 'rgba(56,189,248,0.75)');
        grad.addColorStop(1, 'rgba(168,85,247,0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - scale * 0.85, lineY);
        ctx.lineTo(cx + scale * 0.85, lineY);
        ctx.stroke();
      }

      animRaf = requestAnimationFrame(frame);
    }

    animRaf = requestAnimationFrame(frame);
  }

  function stopMeshLoop() {
    animRunning = false;
    if (animRaf) cancelAnimationFrame(animRaf);
    animRaf = 0;
  }

  /* ---------- PIN & Face Auth Helpers ---------- */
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

  function isFaceEnabled() {
    try {
      var v = localStorage.getItem(FACE_KEY);
      return v === null ? true : v === '1';
    } catch (_) {
      return true;
    }
  }

  function isFaceEnrolled() {
    try {
      return !!(window.AndroidNative && typeof window.AndroidNative.isFaceEnrolled === 'function' && window.AndroidNative.isFaceEnrolled());
    } catch (_) {
      return false;
    }
  }

  function getFaceStats() {
    try {
      if (window.AndroidNative && typeof window.AndroidNative.getFaceStats === 'function') {
        return JSON.parse(window.AndroidNative.getFaceStats());
      }
    } catch (_) {}
    return { enrolled: isFaceEnrolled(), baseCount: 0, learnedCount: 0 };
  }

  function stopNativeFace() {
    try {
      if (window.AndroidNative && window.AndroidNative.stopFaceAuth) {
        window.AndroidNative.stopFaceAuth();
      }
    } catch (_) {}
    setLowLightUi(false);
  }

  function setLowLightUi(isDark) {
    var screen = document.getElementById('lockScreen');
    if (screen) screen.classList.toggle('low-light-boost', !!isDark);
  }

  function updateEnrollRing(step, total) {
    currentEnrollStep = step;
    var prog = document.getElementById('enrollRingProg');
    if (prog && total > 0) {
      var ratio = Math.max(0, Math.min(1, step / total));
      prog.style.strokeDashoffset = String(Math.round(RING_CIRCUMFERENCE * (1 - ratio)));
    }
    var pills = document.querySelectorAll('#enrollStepsBar .e-step');
    for (var i = 0; i < pills.length; i++) {
      pills[i].classList.remove('active', 'done');
      if (i < step) pills[i].classList.add('done');
      else if (i === step && step < total) pills[i].classList.add('active');
    }
  }

  function renderDots() {
    var dots = document.querySelectorAll('#pinDots .pin-dot');
    for (var i = 0; i < dots.length; i++) {
      if (i < entered.length) dots[i].classList.add('filled');
      else dots[i].classList.remove('filled');
    }
  }

  function setPinError(msg) {
    var el = document.getElementById('pinError');
    if (el) el.textContent = msg || '';
  }

  function setFaceUi(state, hintText) {
    faceVisualState = state || 'idle';
    var stage = document.getElementById('faceMeshTrigger');
    var pill = document.getElementById('faceStatusPill');
    var hint = document.getElementById('lockHint');

    if (stage) {
      stage.classList.remove('state-scanning', 'state-enrolling', 'state-matched', 'state-failed');
      if (state === 'scanning') stage.classList.add('state-scanning');
      else if (state === 'enrolling') stage.classList.add('state-enrolling');
      else if (state === 'matched') stage.classList.add('state-matched');
      else if (state === 'failed') stage.classList.add('state-failed');
    }

    if (pill) {
      pill.classList.remove('ok', 'err');
      if (state === 'scanning') pill.textContent = 'SCANNING FACE';
      else if (state === 'enrolling') pill.textContent = enrollType === 'full' ? '3D FACE SCAN' : 'LEARNING LOOK';
      else if (state === 'matched') { pill.textContent = 'VERIFIED'; pill.classList.add('ok'); }
      else if (state === 'failed') { pill.textContent = 'TAP TO RETRY'; pill.classList.add('err'); }
      else if (state === 'unenrolled') pill.textContent = 'PIN ONLY';
      else pill.textContent = isFaceEnrolled() ? '3D FACE READY' : '3D FACE ID';
    }

    if (hint && typeof hintText === 'string' && hintText.length > 0) {
      hint.textContent = hintText;
    }
  }

  function updateDefaultHint() {
    var title = document.getElementById('lockTitle');
    var hint = document.getElementById('lockHint');
    if (title) {
      if (enrollMode) title.textContent = enrollType === 'full' ? '3D Face ID Setup' : 'Add Current Look';
      else title.textContent = 'VaultFlow Locked';
    }
    if (!hint) return;
    if (enrollMode) {
      hint.textContent = enrollType === 'full'
        ? 'Step 1/5: Look straight at camera'
        : 'Look at camera to learn this lighting or look';
    } else if (isFaceEnrolled() && isFaceEnabled()) {
      hint.textContent = 'Look at camera or enter 4-digit PIN';
    } else {
      hint.textContent = hasCustomPin() ? 'Enter 4-digit PIN' : 'Default PIN: 0000 (change in Settings)';
    }
  }

  function unlockSuccess() {
    stopNativeFace();
    locked = false;
    enrollMode = false;
    entered = '';
    setPinError('');
    renderDots();
    stopMeshLoop();
    var screen = document.getElementById('lockScreen');
    if (screen) {
      screen.classList.remove('enroll-mode', 'low-light-boost');
      screen.classList.add('hidden');
    }
    var cancelWrap = document.getElementById('enrollCancelWrap');
    if (cancelWrap) cancelWrap.classList.add('hidden');
    var stepsBar = document.getElementById('enrollStepsBar');
    if (stepsBar) stepsBar.classList.add('hidden');
  }

  function triggerFaceScan() {
    if (!locked || enrollMode) return;
    if (!isFaceEnrolled()) {
      setFaceUi('unenrolled', 'Set up 3D Face ID in Settings → Security');
      return;
    }
    try {
      if (window.AndroidNative && window.AndroidNative.startFaceAuth) {
        suppressUntil = Date.now() + 14000;
        setFaceUi('scanning', 'Scanning face...');
        window.AndroidNative.startFaceAuth();
      }
    } catch (_) {}
  }

  function lockNow(autoStartFace) {
    enrollMode = false;
    locked = true;
    entered = '';
    setPinError('');
    renderDots();
    setLowLightUi(false);

    var screen = document.getElementById('lockScreen');
    var cancelWrap = document.getElementById('enrollCancelWrap');
    var stepsBar = document.getElementById('enrollStepsBar');
    if (screen) {
      screen.classList.remove('enroll-mode');
      screen.classList.remove('hidden');
    }
    if (cancelWrap) cancelWrap.classList.add('hidden');
    if (stepsBar) stepsBar.classList.add('hidden');

    var faceBtn = document.getElementById('faceScanBtn');
    if (faceBtn) {
      faceBtn.style.opacity = isFaceEnrolled() ? '1' : '0.42';
    }

    setFaceUi('idle', '');
    updateDefaultHint();
    startMeshLoop();

    if (autoStartFace && isFaceEnabled() && isFaceEnrolled()) {
      setTimeout(triggerFaceScan, 180);
    }
  }

  function openEnrollOverlay(mode) {
    if (!window.AndroidNative) {
      if (window.VF && window.VF.toast) window.VF.toast('Face setup works inside the Android app', true);
      return;
    }
    enrollMode = true;
    enrollType = mode === 'add_look' ? 'add_look' : 'full';
    currentEnrollStep = 0;
    suppressUntil = Date.now() + 45000;

    var screen = document.getElementById('lockScreen');
    var cancelWrap = document.getElementById('enrollCancelWrap');
    var stepsBar = document.getElementById('enrollStepsBar');
    if (screen) {
      screen.classList.add('enroll-mode');
      screen.classList.remove('hidden');
    }
    if (cancelWrap) cancelWrap.classList.remove('hidden');
    if (stepsBar) stepsBar.classList.toggle('hidden', enrollType !== 'full');

    updateEnrollRing(0, enrollType === 'full' ? 5 : 1);
    updateDefaultHint();
    setFaceUi('enrolling', enrollType === 'full' ? 'Step 1/5: Look straight ahead' : 'Hold steady to save current look...');
    startMeshLoop();

    try {
      if (enrollType === 'add_look' && window.AndroidNative.startAddFaceLook) {
        window.AndroidNative.startAddFaceLook();
      } else if (window.AndroidNative.startFaceEnroll) {
        window.AndroidNative.startFaceEnroll();
      }
    } catch (_) {}
  }

  function finishEnrollOverlay() {
    stopNativeFace();
    enrollMode = false;
    var stepsBar = document.getElementById('enrollStepsBar');
    if (stepsBar) stepsBar.classList.add('hidden');
    if (!locked) {
      stopMeshLoop();
      var screen = document.getElementById('lockScreen');
      var cancelWrap = document.getElementById('enrollCancelWrap');
      if (screen) {
        screen.classList.remove('enroll-mode', 'low-light-boost');
        screen.classList.add('hidden');
      }
      if (cancelWrap) cancelWrap.classList.add('hidden');
    } else {
      lockNow(false);
    }
  }

  function handleKey(k) {
    if (!locked || enrollMode) return;
    try {
      if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(10);
    } catch (_) {}

    if (k === 'face') {
      triggerFaceScan();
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
          // Teach adaptive face memory safely if user just unlocked via PIN in a new lighting/look
          var learned = false;
          try {
            if (window.AndroidNative && window.AndroidNative.onPinUnlocked) {
              learned = !!window.AndroidNative.onPinUnlocked();
            }
          } catch (_) {}
          setFaceUi('matched', learned ? 'PIN Verified · Face Adapted' : 'PIN Verified');
          setTimeout(function () {
            unlockSuccess();
            if (learned && window.VF && window.VF.toast) {
              window.VF.toast('Face ID learned this lighting/look');
            }
          }, 240);
        } else {
          setPinError('Incorrect PIN');
          setFaceUi('failed', 'Incorrect PIN — try again');
          entered = '';
          setTimeout(renderDots, 180);
        }
      }
    }
  }

  /* ---------- Native Face Callbacks ---------- */
  window.onFaceLowLight = function (isDark) {
    setLowLightUi(isDark);
  };

  window.onFaceEnrollProgress = function (step, total, guide) {
    updateEnrollRing(step, total);
    try { if (step > 0 && window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(14); } catch (_) {}
    if (guide) {
      var hint = document.getElementById('lockHint');
      if (hint) hint.textContent = guide;
    }
  };

  window.onFaceState = function (state, msg) {
    if (state === 'matched') {
      setFaceUi('matched', msg || 'Face Verified');
      try { if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(18); } catch (_) {}
      if (!enrollMode && locked) {
        setTimeout(unlockSuccess, 340);
      }
      return;
    }
    if (state === 'failed') {
      setFaceUi('failed', msg || 'Face not matched');
      try { if (window.AndroidNative && window.AndroidNative.vibrate) window.AndroidNative.vibrate(32); } catch (_) {}
      return;
    }
    setFaceUi(state, msg);
  };

  window.onFaceEnrollComplete = function (success, msg) {
    if (success) {
      localStorage.setItem(FACE_KEY, '1');
      setFaceUi('matched', msg || '3D Face ID Saved');
      setTimeout(function () {
        finishEnrollOverlay();
        if (window.VF && window.VF.ui && window.VF.ui.refreshFaceSettings) {
          window.VF.ui.refreshFaceSettings();
        }
        if (window.VF && window.VF.toast) {
          window.VF.toast(msg || '3D Face ID saved');
        }
      }, 720);
    } else {
      setFaceUi('failed', msg || 'Setup failed');
      setTimeout(function () {
        finishEnrollOverlay();
        if (window.VF && window.VF.toast) {
          window.VF.toast(msg || 'Face setup cancelled', true);
        }
      }, 900);
    }
  };

  function bindLockDom() {
    var pad = document.getElementById('pinPad');
    if (pad) {
      pad.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-k]');
        if (!btn) return;
        handleKey(btn.getAttribute('data-k'));
      });
    }

    var meshTrigger = document.getElementById('faceMeshTrigger');
    if (meshTrigger) {
      meshTrigger.addEventListener('click', function () {
        if (!enrollMode && locked) triggerFaceScan();
      });
    }

    var cancelBtn = document.getElementById('enrollCancelBtn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        finishEnrollOverlay();
      });
    }

    lockNow(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindLockDom);
  } else {
    bindLockDom();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopNativeFace();
      if (enrollMode || Date.now() < suppressUntil) return;
      lockNow(false);
    } else if (locked && !enrollMode) {
      startMeshLoop();
      if (isFaceEnabled() && isFaceEnrolled()) {
        setTimeout(triggerFaceScan, 200);
      }
    }
  });

  window.addEventListener('pagehide', function () {
    stopNativeFace();
    if (enrollMode || Date.now() < suppressUntil) return;
    lockNow(false);
  });

  window.VF = window.VF || {};
  window.VF.lock = {
    lock: function () { lockNow(false); },
    unlock: unlockSuccess,
    isLocked: function () { return locked; },
    isEnrolling: function () { return enrollMode; },
    cancelEnroll: finishEnrollOverlay,
    startEnroll: function () { openEnrollOverlay('full'); },
    startAddLook: function () { openEnrollOverlay('add_look'); },
    triggerFaceScan: triggerFaceScan,
    isFaceEnrolled: isFaceEnrolled,
    getStats: getFaceStats,
    clearFace: function () {
      try { if (window.AndroidNative && window.AndroidNative.clearFaceData) window.AndroidNative.clearFaceData(); } catch (_) {}
    },
    setPin: function (newPin) {
      if (!/^\d{4}$/.test(String(newPin))) return false;
      localStorage.setItem(PIN_KEY, String(newPin));
      localStorage.setItem(CUSTOM_FLAG, '1');
      updateDefaultHint();
      return true;
    },
    isFaceEnabled: isFaceEnabled,
    setFaceEnabled: function (val) {
      localStorage.setItem(FACE_KEY, val ? '1' : '0');
    },
    onResume: function () {
      if (locked && !enrollMode && isFaceEnabled() && isFaceEnrolled()) {
        setTimeout(triggerFaceScan, 220);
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
  VF.toast = function (msg, isErr) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = String(msg);
    el.className = 'toast' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 2600);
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
