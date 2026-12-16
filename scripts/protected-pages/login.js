/* global requestWorker */
const form = document.querySelector('form');
const username = document.querySelector('#username');
const password = document.querySelector('#password');
const submit = form.querySelector('button');
const feedback = document.querySelector('#feedback');
const repair = document.querySelector('#repair');
const base = document.body.dataset.base;
let worker;
async function prepare() {
  if (
    !navigator.serviceWorker ||
    !isSecureContext ||
    !globalThis.crypto?.subtle ||
    !globalThis.DecompressionStream
  )
    throw Error('Open this HTTPS preview in a current browser with secure storage support.');
  const workerUrl = new URL(base + 'gate-worker.js', location.href);
  workerUrl.searchParams.set('protocol', '3');
  if (document.body.dataset.release) workerUrl.searchParams.set('v', document.body.dataset.release);
  const registration = await navigator.serviceWorker.register(workerUrl.href, {
    scope: base,
    updateViaCache: 'none',
  });
  worker = registration.installing || registration.waiting || registration.active;
  if (!worker) throw Error('The preview is updating. Reload to sign in.');
  if (worker.state !== 'activated')
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(Error('The preview update timed out. Reset sign-in and try again.'));
      }, 10000);
      function cleanup() {
        clearTimeout(timer);
        worker.removeEventListener('statechange', changed);
      }
      function changed() {
        if (worker.state === 'activated') {
          cleanup();
          resolve();
        } else if (worker.state === 'redundant') {
          cleanup();
          reject(Error('The preview changed. Reset sign-in and try again.'));
        }
      }
      worker.addEventListener('statechange', changed);
      changed();
    });
  await requestWorker(worker, { type: 'protected-pages:status' }, 6000);
  feedback.textContent = '';
  submit.disabled = false;
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!worker || submit.disabled) return;
  submit.disabled = true;
  feedback.textContent = 'Unlocking your design studio…';
  try {
    const pending = requestWorker(
      worker,
      { type: 'protected-pages:unlock', username: username.value.trim(), password: password.value },
      20000,
    );
    password.value = '';
    const result = await pending;
    if (!result?.ticket) throw Error('Check your username and password.');
    const target = new URL(location.href);
    if (!target.pathname.startsWith(base)) target.pathname = base;
    target.searchParams.set('__bf_ticket', result.ticket);
    location.replace(target);
  } catch (reason) {
    feedback.textContent = reason.message;
    repair.hidden = false;
    password.focus();
    submit.disabled = false;
  } finally {
    password.value = '';
  }
});
repair.addEventListener('click', async () => {
  repair.disabled = true;
  submit.disabled = true;
  try {
    const scope = new URL(base, location.href).href;
    const registration = await navigator.serviceWorker.getRegistration(scope);
    if (registration?.scope === scope) await registration.unregister();
    location.replace(base);
  } catch {
    feedback.textContent = 'Close this preview tab and open it again to reset sign-in.';
    repair.disabled = false;
  }
});
prepare().catch((reason) => {
  feedback.textContent = reason.message || 'The preview could not initialize.';
  repair.hidden = false;
});
