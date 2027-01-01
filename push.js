(function(){
  const APP_ID = "f183925c-302d-4e94-84a5-a40299931217";
  window.OneSignalDeferred = window.OneSignalDeferred || [];

  let os = null;
  let ready = false;
  let pendingEnable = false;

  // Auto-detect base path where index.html is served.
  // Root deployment -> "/", subpath -> "/kestia-team-live/", etc.
  const BASE = new URL('./', location.href).pathname;
  const WORKER_PATH = BASE + 'OneSignalSDKWorker.js';

  function setBtn(on, title){
    const b = document.getElementById('push-enable-btn');
    if (!b) return;
    b.textContent = on ? '🔔' : '🔕';
    b.title = title || (on ? 'Push notifications ON' : 'Enable Push notifications');
  }

  function tokenOf(OneSignal){
    const ps = OneSignal && OneSignal.User && OneSignal.User.PushSubscription;
    return (ps && (ps.token || ps.id)) || null;
  }

  function waitForToken(OneSignal, ms){
    return new Promise((resolve)=>{
      const existing = tokenOf(OneSignal);
      if (existing) return resolve(existing);
      let done = false;
      const finish = (val) => { if(!done){ done = true; clearTimeout(timer); resolve(val); } };
      const timer = setTimeout(()=>finish(tokenOf(OneSignal)), ms);
      try{
        OneSignal.User.PushSubscription.addEventListener('change', (e)=>{
          const tok = (e && e.current && (e.current.token || e.current.id)) || null;
          if(tok) finish(tok);
        });
      }catch(e){}
    });
  }

  async function doEnable(){
    if(!os || !ready){
      pendingEnable = true;
      if (typeof setSyncWarn === 'function') setSyncWarn('⏳ OneSignal starting...');
      return;
    }
    try{
      setBtn(false, 'Requesting permission...');
      const granted = await os.Notifications.requestPermission();
      if(granted !== true){
        alert('Notifications are blocked. Allow notifications for this site in your browser settings, then try again.');
        setBtn(false);
        return;
      }

      await os.User.PushSubscription.optIn();
      if (typeof setSyncWarn === 'function') setSyncWarn('⏳ Creating push token...');

      const token = await waitForToken(os, 15000);
      if(!token){
        alert(
          'Browser allowed notifications, but did not return a push token.\n\n' +
          'Most common causes:\n' +
          '• manifest.json is missing  "gcm_sender_id": "103953800507"  (Chrome/Edge)\n' +
          '• OneSignalSDKWorker.js is not at  ' + WORKER_PATH + '\n' +
          '• You are in an iOS Safari tab — push requires "Add to Home Screen" (iOS 16.4+)\n' +
          '• Ad blocker / privacy extension blocking FCM\n\n' +
          'Debug: open DevTools Console, run  OneSignal.Debug.setLogLevel("trace"),  then tap 🔕 again.'
        );
        setBtn(false);
        return;
      }

      setBtn(true);
      if (typeof setSyncWarn === 'function') setSyncWarn('🔔 Push notifications active on this device');
    }catch(err){
      console.error('Push error:', err);
      alert('Push error: ' + (err && err.message ? err.message : err));
      setBtn(false);
    }
  }

  window.enablePush = doEnable;

  // Quick diagnostic — run in console: await checkPushState()
  window.checkPushState = async function(){
    if(!os) return { ready:false, reason:'OneSignal not loaded yet' };
    const ps = os.User && os.User.PushSubscription;
    return {
      ready: ready,
      base: BASE,
      workerPath: WORKER_PATH,
      scope: BASE,
      permission: os.Notifications ? os.Notifications.permission : null,
      optedIn: ps ? ps.optedIn : null,
      token: ps ? (ps.token || null) : null,
      subscriptionId: ps ? (ps.id || null) : null
    };
  };

  /* PWA Install */
  window.deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e)=>{
    e.preventDefault();
    window.deferredInstallPrompt = e;
  });
  window.openInstallModal = async function(){
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if(standalone){ alert('Kestia is already installed!'); return; }
    if(window.deferredInstallPrompt){
      window.deferredInstallPrompt.prompt();
      const choice = await window.deferredInstallPrompt.userChoice.catch(()=>null);
      if(choice && choice.outcome === 'accepted'){ window.deferredInstallPrompt = null; return; }
    }
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const steps = isIOS
      ? '<b>iPhone / iPad (Safari):</b><br>1. Tap Share ⎋<br>2. Tap <b>Add to Home Screen</b><br>3. Tap <b>Add</b><br><br><span style="color:#6b7280;font-size:12px">Open Kestia from the Home Screen icon for push notifications (iOS 16.4+).</span>'
      : '<b>Android (Chrome / Edge):</b><br>1. Tap menu ⋮<br>2. Tap <b>Install app</b> or <b>Add to Home screen</b><br>3. Confirm <b>Install</b>.';
    if (typeof showModal === 'function') showModal('📲 Install Kestia App', '<div class="card">' + steps + '</div><button class="btn btn-teal" style="width:100%;padding:11px" onclick="closeModal()">Got it</button>');
  };

  window.OneSignalDeferred.push(async function(OneSignal){
    try{
      os = OneSignal;

      if (new URLSearchParams(location.search).get('debugpush') === '1') {
        try { OneSignal.Debug.setLogLevel('trace'); } catch(e){}
      }

      await OneSignal.init({
        appId: APP_ID,
        notifyButton: { enable: false },
        serviceWorkerPath: WORKER_PATH,
        serviceWorkerParam: { scope: BASE },
        welcomeNotification: { disable: true }
      });
      ready = true;
      console.log('OneSignal ready · scope=' + BASE);

      if (pendingEnable) { pendingEnable = false; doEnable(); return; }

      if (OneSignal.Notifications && OneSignal.Notifications.permission === true) {
        try {
          await OneSignal.User.PushSubscription.optIn();
          const token = await waitForToken(OneSignal, 8000);
          if (token) {
            setBtn(true);
            if (typeof setSyncWarn === 'function') setSyncWarn('🔔 Push notifications active on this device');
          }
        } catch(e){ console.warn('Existing sub optIn failed:', e); }
      } else {
        setBtn(false);
      }
    }catch(err){
      console.error('OneSignal init failed:', err);
      if (typeof setSyncWarn === 'function') setSyncWarn('⚠️ Push SDK failed to load');
    }
  });
})();
