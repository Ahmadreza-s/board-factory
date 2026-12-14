(() => {
  const url = new URL(location.href);
  let hidden = false;
  let previousVisibility = '';
  function hide() {
    if (hidden) return;
    previousVisibility = document.documentElement.style.visibility;
    document.documentElement.style.visibility = 'hidden';
    hidden = true;
  }
  if (url.searchParams.has('__bf_ticket')) {
    url.searchParams.delete('__bf_ticket');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  function lock() {
    hide();
    // A relative base comes from the installed worker, not the current deep route.
    navigator.serviceWorker.getRegistration().then((registration) => {
      location.replace(registration?.scope ?? url.pathname);
    });
  }
  async function check() {
    const worker = navigator.serviceWorker.controller;
    if (!worker) {
      lock();
      return;
    }
    const channel = new MessageChannel();
    let timeout;
    try {
      const result = await new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(Error('Session unavailable.')), 5000);
        channel.port1.onmessage = ({ data }) => resolve(data);
        worker.postMessage({ type: 'protected-pages:status' }, [channel.port2]);
      });
      if (!result?.unlocked) lock();
      else if (hidden) {
        document.documentElement.style.visibility = previousVisibility;
        hidden = false;
      }
    } catch {
      lock();
    } finally {
      clearTimeout(timeout);
      channel.port1.close();
    }
  }
  // A restored page must not display a previous decrypted session after sign-out.
  globalThis.addEventListener('pageshow', () => {
    void check();
  });
  // A BFCache snapshot contains hidden content until its next successful session check.
  globalThis.addEventListener('pagehide', hide);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    void check();
  });
  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    if (data?.type === 'protected-pages:locked') {
      lock();
    }
  });
})();
