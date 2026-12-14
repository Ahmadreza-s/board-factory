const form = document.querySelector('form');
const username = document.querySelector('#username');
const password = document.querySelector('#password');
const submit = form.querySelector('button');
const feedback = document.querySelector('#feedback');
const base = document.body.dataset.base;
let worker;

async function prepare() {
  if (!navigator.serviceWorker || !globalThis.isSecureContext)
    throw Error('Open the secure HTTPS preview in a browser with service worker support.');
  await navigator.serviceWorker.register(base + 'gate-worker.js', { scope: base });
  worker = (await navigator.serviceWorker.ready).active;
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
      timeout = setTimeout(() => reject(Error('Unlock timed out. Try again.')), 12000);
      channel.port1.onmessage = ({ data }) => resolve(data);
      worker.postMessage({ username: username.value, password: password.value }, [channel.port2]);
    });
    if (!result?.ticket) throw Error(result?.error || 'Check your username and password.');
    const target = new URL(location.href);
    if (!target.pathname.startsWith(base)) target.pathname = base;
    target.searchParams.set('__bf_ticket', result.ticket);
    location.replace(target);
  } catch (reason) {
    feedback.textContent = reason.message;
    password.value = '';
    password.focus();
    submit.disabled = false;
  } finally {
    clearTimeout(timeout);
    channel.port1.close();
  }
});

prepare().catch((reason) => {
  feedback.textContent = reason.message || 'The preview could not initialize.';
});
