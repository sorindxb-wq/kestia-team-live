(function(){
  // Public VAPID key (safe in frontend — private key stays strictly in Supabase Edge Function Secrets)
  const VAPID_PUBLIC_KEY = "BOMDPn86R7welJtc4acnZ9KlsOsT_Qa-Z0Y3jKjEGU35BH6SNmtUR4esgNuo9KcLHurAlZDq19NRvhj5nGN5HiU";
  const PUSH_ENDPOINT = (typeof SB_URL === "string" ? SB_URL : "https://htnihntwdkknbaokzoir.supabase.co") + "/functions/v1/push-subscribe";
  const API_KEY = (typeof SB_KEY === "string" ? SB_KEY : "sb_publishable_AwKQTQtAZoDhyuNWq_foDQ_EXeNC5BS");
  const TOKEN_KEY = "kestia_push_device_token";

  const BASE = new URL('./', location.href).pathname;
  const SW_URL = BASE + 'sw.js';

  let swReg = null;
  let activeSub = null;
  let pushBusy = false;

  function setBtn(on, title){
    const b = document.getElementById('push-enable-btn');
    if (!b) return;
    b.textContent = on ? '🔔' : '🔕';
    b.title = title || (on ? 'Push notifications ON (tap to manage)' : 'Enable Push notifications');
  }

  function getStoredToken(){
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch(e){ return ''; }
  }
  function setStoredToken(tok){
    try {
      if (tok) localStorage.setItem(TOKEN_KEY, tok);
      else localStorage.removeItem(TOKEN_KEY);
    } catch(e){}
  }

  function urlBase64ToUint8Array(base64String){
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const output = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
    return output;
  }

  function uint8Equal(a, b){
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  async function callPushApi(payload){
    const res = await fetch(PUSH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': API_KEY
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data && data.error) ? data.error : ('HTTP ' + res.status);
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function cleanupLegacyOneSignalWorkers(){
    if (!('serviceWorker' in navigator)) return;
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) {
        const scriptUrl = (r.active && r.active.scriptURL) || (r.waiting && r.waiting.scriptURL) || (r.installing && r.installing.scriptURL) || '';
        if (/onesignal/i.test(scriptUrl)) {
          await r.unregister().catch(() => {});
        }
      }
    } catch(e){}
  }

  async function ensureServiceWorker(){
    if (!('serviceWorker' in navigator)) return null;
    if (swReg && (swReg.active || swReg.waiting || swReg.installing)) {
      return swReg;
    }
    await cleanupLegacyOneSignalWorkers();
    swReg = await navigator.serviceWorker.register(SW_URL, {
      scope: BASE,
      updateViaCache: 'none'
    });
    const readyReg = await navigator.serviceWorker.ready;
    swReg = readyReg || swReg;
    return swReg;
  }

  function currentEmployeeId(){
    try {
      if (typeof getEmp === 'function' && typeof state === 'object' && state && state.actingUserId) {
        const emp = getEmp(state.actingUserId);
        if (emp && emp.id) return String(emp.id);
      }
      return (typeof state === 'object' && state && state.actingUserId) ? String(state.actingUserId) : null;
    } catch(e){ return null; }
  }

  async function registerSubOnServer(sub){
    const json = sub.toJSON();
    const res = await callPushApi({
      action: 'register',
      subscription: {
        endpoint: json.endpoint,
        keys: json.keys
      },
      employee_id: currentEmployeeId(),
      device_token: getStoredToken() || undefined,
      user_agent: navigator.userAgent || ''
    });
    if (res && res.device_token) setStoredToken(res.device_token);
    return res;
  }

  async function subscribeDevice(){
    const reg = await ensureServiceWorker();
    if (!reg || !reg.pushManager) {
      throw new Error('Push messaging is not supported in this browser.');
    }

    const expectedKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    let sub = await reg.pushManager.getSubscription();

    // If an old subscription exists (e.g. from OneSignal or a different key), replace it cleanly
    if (sub) {
      const existingKeyBuf = sub.options && sub.options.applicationServerKey;
      const existingKey = existingKeyBuf ? new Uint8Array(existingKeyBuf) : null;
      if (!existingKey || !uint8Equal(existingKey, expectedKey)) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey
      });
    }

    await registerSubOnServer(sub);
    activeSub = sub;
    setBtn(true);
    return sub;
  }

  async function disablePushOnDevice(){
    if (pushBusy) return;
    pushBusy = true;
    try {
      const reg = await ensureServiceWorker();
      const sub = activeSub || (reg && reg.pushManager ? await reg.pushManager.getSubscription() : null);
      const token = getStoredToken();
      if (sub) {
        const json = sub.toJSON();
        await callPushApi({
          action: 'unsubscribe',
          endpoint: json.endpoint,
          keys: json.keys,
          device_token: token || undefined
        }).catch(() => {});
      }
      if (sub) await sub.unsubscribe().catch(() => {});
      activeSub = null;
      setStoredToken('');
      setBtn(false);
      if (typeof closeModal === 'function') closeModal();
      if (typeof setSyncWarn === 'function') setSyncWarn('🔕 Push notifications turned off on this device');
    } catch(err) {
      alert('Could not disable push: ' + (err && err.message ? err.message : err));
    } finally {
      pushBusy = false;
    }
  }

  async function sendTestPush(){
    const statusEl = document.getElementById('push-test-status');
    if (statusEl) statusEl.textContent = '⏳ Sending test notification...';
    try {
      const reg = await ensureServiceWorker();
      let sub = activeSub || (reg && reg.pushManager ? await reg.pushManager.getSubscription() : null);
      if (!sub) sub = await subscribeDevice();
      const json = sub.toJSON();
      await callPushApi({
        action: 'test',
        endpoint: json.endpoint,
        keys: json.keys,
        device_token: getStoredToken() || undefined
      });
      if (statusEl) statusEl.textContent = '✅ Test notification sent! Check your phone notification shade.';
    } catch(err) {
      if (err && err.status === 410) {
        activeSub = null;
        setBtn(false);
        if (statusEl) statusEl.textContent = '⚠️ Subscription expired. Tap 🔕 to enable again.';
      } else {
        if (statusEl) statusEl.textContent = '⚠️ ' + (err && err.message ? err.message : err);
      }
    }
  }

  function openPushManageModal(){
    const empName = (typeof getEmp === 'function' && currentEmployeeId()) ? getEmp(currentEmployeeId()).name : 'Team Member';
    const safeName = (typeof esc === 'function') ? esc(empName) : empName;
    const html =
      '<div class="card" style="background:#ecfdf5;border-color:#bbf7d0">' +
        '<div style="font-weight:800;font-size:14px;color:#166534">🔔 Notifications Active</div>' +
        '<div class="muted" style="margin-top:4px;color:#166534">This device receives alerts for new tasks, issues, announcements, and team chat.<br>Linked profile: <b>' + safeName + '</b></div>' +
      '</div>' +
      '<div id="push-test-status" class="muted" style="margin-bottom:10px;min-height:16px"></div>' +
      '<button type="button" class="btn btn-teal" style="width:100%;padding:11px;margin-bottom:8px" onclick="sendTestPush()">🔔 Send Test Notification</button>' +
      '<button type="button" class="btn btn-gray" style="width:100%;padding:10px" onclick="disablePush()">🔕 Turn Off on This Device</button>';
    if (typeof showModal === 'function') {
      showModal('🔔 Push Notifications', html);
    } else {
      sendTestPush();
    }
  }

  async function doEnable(){
    if (pushBusy) return;

    const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    if (!supported) {
      const ua = navigator.userAgent || '';
      const isIOS = /iPhone|iPad|iPod/i.test(ua);
      alert(isIOS
        ? 'On iPhone/iPad, tap Share → "Add to Home Screen" and open Kestia from the Home Screen icon to enable push notifications.'
        : 'This browser does not support Web Push notifications. Please open Kestia in Android Chrome or Samsung Internet.');
      return;
    }

    // If already enabled, open management / test modal
    if (activeSub && Notification.permission === 'granted') {
      openPushManageModal();
      return;
    }

    pushBusy = true;
    try {
      setBtn(false, 'Enabling notifications...');
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        alert(
          'Notifications are blocked for this site.\n\n' +
          'To allow them:\n' +
          '• Chrome: tap the lock/tune icon next to the address bar → Permissions → Notifications → Allow\n' +
          '• Samsung Internet: Menu ☰ → Settings → Sites and downloads → Notifications → Allow for sorindxb-wq.github.io'
        );
        setBtn(false);
        return;
      }

      if (typeof setSyncWarn === 'function') setSyncWarn('⏳ Activating push notifications...');
      await subscribeDevice();
      if (typeof setSyncWarn === 'function') setSyncWarn('🔔 Push notifications active on this device');
      openPushManageModal();
    } catch(err) {
      console.error('Push enable error:', err);
      alert('Could not enable push notifications: ' + (err && err.message ? err.message : err));
      setBtn(false);
    } finally {
      pushBusy = false;
    }
  }

  window.enablePush = doEnable;
  window.disablePush = disablePushOnDevice;
  window.sendTestPush = sendTestPush;

  window.syncPushEmployee = async function(empId){
    try {
      if (!activeSub) return;
      const json = activeSub.toJSON();
      await callPushApi({
        action: 'update_employee',
        endpoint: json.endpoint,
        keys: json.keys,
        device_token: getStoredToken() || undefined,
        employee_id: empId || currentEmployeeId()
      });
    } catch(e){ console.warn('syncPushEmployee failed:', e); }
  };

  // Quick diagnostic helper — run in DevTools console: await checkPushState()
  window.checkPushState = async function(){
    const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    if (!supported) return { supported: false };
    const reg = await navigator.serviceWorker.getRegistration(BASE).catch(() => null);
    const sub = (reg && reg.pushManager) ? await reg.pushManager.getSubscription().catch(() => null) : null;
    return {
      supported: true,
      base: BASE,
      swUrl: SW_URL,
      swActive: !!(reg && reg.active),
      swScript: reg && reg.active ? reg.active.scriptURL : null,
      permission: Notification.permission,
      subscribed: !!sub,
      endpointHost: sub ? new URL(sub.endpoint).host : null,
      hasDeviceToken: !!getStoredToken()
    };
  };

  /* PWA Install */
  window.deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.deferredInstallPrompt = e;
  });
  window.openInstallModal = async function(){
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (standalone) { alert('Kestia is already installed!'); return; }
    if (window.deferredInstallPrompt) {
      window.deferredInstallPrompt.prompt();
      const choice = await window.deferredInstallPrompt.userChoice.catch(() => null);
      if (choice && choice.outcome === 'accepted') { window.deferredInstallPrompt = null; return; }
    }
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const steps = isIOS
      ? '<b>iPhone / iPad (Safari):</b><br>1. Tap Share ⎋<br>2. Tap <b>Add to Home Screen</b><br>3. Tap <b>Add</b><br><br><span style="color:#6b7280;font-size:12px">Open Kestia from the Home Screen icon for push notifications (iOS 16.4+).</span>'
      : '<b>Android (Chrome / Samsung Internet):</b><br>1. Tap menu ⋮ or ☰<br>2. Tap <b>Install app</b> or <b>Add page to → Home screen</b><br>3. Confirm <b>Install</b>.';
    if (typeof showModal === 'function') showModal('📲 Install Kestia App', '<div class="card">' + steps + '</div><button class="btn btn-teal" style="width:100%;padding:11px" onclick="closeModal()">Got it</button>');
  };

  /* Boot: clean up legacy OneSignal workers, register sw.js, and restore existing push state */
  async function initPush(){
    if (!('serviceWorker' in navigator)) return;

    const hadController = !!navigator.serviceWorker.controller;
    let swReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || swReloaded) return;
      try {
        const last = Number(sessionStorage.getItem('kestia_sw_reload_ts') || '0');
        if (Date.now() - last < 15000) return;
        sessionStorage.setItem('kestia_sw_reload_ts', String(Date.now()));
      } catch(_) {}
      swReloaded = true;
      window.location.reload();
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event && event.data;
      if (!msg || !msg.type) return;
      if (msg.type === 'KESTIA_SUBSCRIPTION_CHANGED') {
        subscribeDevice().catch((e) => console.warn('Resubscribe sync failed:', e));
      } else if (msg.type === 'KESTIA_OPEN_URL' && typeof msg.url === 'string') {
        try {
          const u = new URL(msg.url);
          const p = u.searchParams;
          if (typeof state === 'object' && state) {
            if (p.get('task')) { state.activeTab = 'tasks'; state.tasksFilter = 'all'; state.highlightId = p.get('task'); if (typeof render === 'function') render(); }
            else if (p.get('issue')) { state.activeTab = 'issues'; state.highlightId = p.get('issue'); if (typeof render === 'function') render(); }
            else if (p.get('shopping')) { state.activeTab = 'shopping'; if (typeof applyShoppingDeepLink === 'function') applyShoppingDeepLink(p.get('shopping')); if (typeof render === 'function') render(); }
            else if (p.get('chat')) { state.activeChat = p.get('chat'); if (typeof openChat === 'function') openChat(); }
            if (typeof syncCloud === 'function') syncCloud();
          }
        } catch(e){}
      }
    });

    try {
      const reg = await ensureServiceWorker();
      if (!reg) return;

      // Installed PWAs stay open without a reload button — check for SW updates on boot & resume
      const checkUpdate = () => {
        try {
          if (reg.waiting) reg.waiting.postMessage({ type: 'KESTIA_SKIP_WAITING' });
          reg.update().catch(() => {});
        } catch(_) {}
      };
      checkUpdate();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkUpdate();
      });
      window.addEventListener('pageshow', (ev) => {
        if (ev && ev.persisted) checkUpdate();
      });

      if (!reg.pushManager) return;

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const sub = await reg.pushManager.getSubscription();
        const expectedKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
        const existingKeyBuf = sub && sub.options && sub.options.applicationServerKey;
        const keyMatches = existingKeyBuf && uint8Equal(new Uint8Array(existingKeyBuf), expectedKey);

        if (sub && keyMatches) {
          activeSub = sub;
          setBtn(true);
          // Silently refresh registration on server so last_seen_at & employee stay in sync
          registerSubOnServer(sub).catch((e) => console.warn('Push refresh sync failed:', e));
        } else {
          setBtn(false);
        }
      } else {
        setBtn(false);
      }
    } catch(err) {
      console.warn('Push init error:', err);
      setBtn(false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPush);
  } else {
    initPush();
  }
})();
