const form = document.querySelector('form');
const username = document.querySelector('#username');
const password = document.querySelector('#password');
const submit = form.querySelector('button');
const feedback = document.querySelector('#feedback');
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
  const registration = await navigator.serviceWorker.register(base + 'gate-worker.js', {
    scope: base,
    updateViaCache: 'none',
  });
  await navigator.serviceWorker.ready;
  worker = registration.active;
  if (!worker) throw Error('The preview is updating. Reload to sign in.');
  submit.disabled = false;
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!worker || submit.disabled) return;
  submit.disabled = true;
  feedback.textContent = '';
  const channel = new MessageChannel();
  let timeout;
  try {
    const result = await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error('Sign-in timed out. Please try again.')), 20000);
      channel.port1.onmessage = ({ data }) => resolve(data);
      worker.postMessage(
        { type: 'protected-pages:unlock', username: username.value, password: password.value },
        [channel.port2],
      );
      password.value = '';
    });
    if (!result?.ticket) throw Error(result?.error || 'Check your username and password.');
    const target = new URL(location.href);
    if (!target.pathname.startsWith(base)) target.pathname = base;
    target.searchParams.set('__bf_ticket', result.ticket);
    location.replace(target);
  } catch (reason) {
    feedback.textContent = reason.message;
    password.focus();
    submit.disabled = false;
  } finally {
    password.value = '';
    clearTimeout(timeout);
    channel.port1.close();
  }
});
prepare().catch((reason) => {
  feedback.textContent = reason.message || 'The preview could not initialize.';
});
