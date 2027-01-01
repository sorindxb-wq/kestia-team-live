(function(){
  const APP_ID = "f183925c-302d-4e94-84a5-a40299931217";
  window.OneSignalDeferred = window.OneSignalDeferred || [];

  let os = null;
  let ready = false;
  let pendingTap = false;

  function setBtn(on, title){
    const b = document.getElementById('push-enable-btn');
    if (!b) return;
    b.textContent = on ? '🔔' : '🔕';
    b.title = title || (on ? 'Push notifications ON' : 'Enable Push notifications');
  }

  function waitForToken(OneSignal, ms){
    return new Promise((resolve)=>{
      if (OneSignal.User?.PushSubscription?.token) return resolve(OneSignal.User.PushSubscription.token);
      let done = false;
      const timer = setTimeout(()=>{
        if(!done){ done = true; resolve(OneSignal.User?.PushSubscription?.token || null); }
      }, ms);
      try{
        OneSignal.User.PushSubscription.addEventListener('change', (e)=>{
          const tok = e?.current?.token;
          if(!done && tok){ done = true; clearTimeout(timer); resolve(tok); }
        });
      }catch(e){}
    });
  }

  window.enablePush = async function(){
    if(!os || !ready){
      pendingTap = true;
      alert('OneSignal is starting... please wait 2–3 seconds and tap 🔕 again.');
      return;
    }
    try{
      await os.Notifications.requestPermission();
      if(os.Notifications.permission !== true){
        alert('Notifications are blocked. Allow notifications for this site/browser in phone settings.');
        return;
      }

      await os.User.PushSubscription.optIn();
      if (typeof setSyncWarn === 'function') setSyncWarn('⏳ Creating push token...');

      const token = await waitForToken(os, 12000);
      if(!token){
        alert('Browser allowed notifications, but did not return a push token.\n\nTry:\n1. Open Kestia from the Home Screen icon\n2. Or use Edge / Firefox / Samsung Internet\n3. Ensure battery saver is not blocking the browser');
        return;
      }

      setBtn(true);
      if (typeof setSyncWarn === 'function') setSyncWarn('🔔 Push notifications active on this device');
    }catch(err){
      alert('Push error: ' + (err?.message || err));
    }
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
      if(choice?.outcome === 'accepted'){ window.deferredInstallPrompt = null; return; }
    }
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const steps = isIOS
      ? '<b>iPhone / iPad (Safari):</b><br>1. Tap Share ⎋<br>2. Tap <b>Add to Home Screen</b><br>3. Tap <b>Add</b><br><br><span style="color:#6b7280;font-size:12px">Open Kestia from the Home Screen icon for push notifications (iOS 16.4+).</span>'
      : '<b>Android (Chrome / Edge):</b><br>1. Tap menu ⋮<br>2. Tap <b>Install app</b> or <b>Add to Home screen</b><br>3. Confirm <b>Install</b>.';
    if (typeof showModal === 'function') showModal('📲 Install Kestia App', `<div class="card">${steps}</div><button class="btn btn-teal" style="width:100%;padding:11px" onclick="closeModal()">Got it</button>`);
  };

  window.OneSignalDeferred.push(async function(OneSignal){
    try{
      os = OneSignal;
      await OneSignal.init({
        appId: APP_ID,
        notifyButton: { enable: false },
        serviceWorkerPath: 'OneSignalSDKWorker.js',
        serviceWorkerParam: { scope: '/kestia-team-live/' },
        welcomeNotification: { disable: true }
      });
      ready = true;
      console.log('OneSignal ready');

      if (OneSignal.Notifications?.permission === true) {
        try {
          await OneSignal.User.PushSubscription.optIn();
          const token = await waitForToken(OneSignal, 8000);
          if (token) {
            setBtn(true);
            if (typeof setSyncWarn === 'function') setSyncWarn('🔔 Push notifications active on this device');
          }
        } catch(e){}
      } else {
        setBtn(false);
      }
    }catch(err){
      console.error('OneSignal init failed:', err);
      if (typeof setSyncWarn === 'function') setSyncWarn('⚠️ Push SDK failed to load');
    }
  });
})();
