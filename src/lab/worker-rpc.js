/**
 * Reply directly to the requesting client and reject stale or unrelated replies.
 * @param {ServiceWorker} worker
 * @param {Record<string, unknown>} message
 * @param {number} timeoutMs
 * @returns {Promise<Record<string, unknown>>}
 */
export function requestWorker(worker, message, timeoutMs = 10000) {
  const container = navigator.serviceWorker;
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let timer;
    function cleanup() {
      clearTimeout(timer);
      container.removeEventListener('message', received);
    }
    function received(event) {
      if (event.source !== worker || !event.data || event.data.request_id !== requestId) return;
      cleanup();
      if (event.data.error) reject(new Error(String(event.data.error)));
      else resolve(event.data);
    }
    container.addEventListener('message', received);
    container.startMessages?.();
    timer = setTimeout(() => {
      cleanup();
      reject(new Error('The preview session did not respond. Reset sign-in and try again.'));
    }, timeoutMs);
    try {
      worker.postMessage({ ...message, request_id: requestId });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
