import { createHash, timingSafeEqual } from 'node:crypto';
const digest = (value) => createHash('sha256').update(value).digest();
const loopback = (host) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host);
export function publicOrigin(env = process.env) {
  const configured = env.BOARD_FACTORY_PUBLIC_ORIGIN;
  if (!configured) return null;
  let url;
  try {
    url = new URL(configured);
  } catch {
    throw Error('Configure a valid Lab public origin.');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    (url.protocol !== 'https:' && !loopback(url.hostname)) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error(
      'Configure only the Lab origin, with HTTPS for a shared host and no credentials or path.',
    );
  return url.origin;
}
export function validateWebAccess(env = process.env) {
  const origin = publicOrigin(env);
  const user = env.BOARD_FACTORY_LAB_LOGIN_USER;
  const password = env.BOARD_FACTORY_LAB_LOGIN_PASSWORD;
  const enabled = !!(user || password);
  if (enabled && (!user || user.includes(':') || !password || password.length < 20))
    throw Error('Shared Lab login requires a username and a password of at least 20 characters.');
  const external =
    !loopback(env.BOARD_FACTORY_BIND || '127.0.0.1') ||
    !!(origin && !loopback(new URL(origin).hostname));
  if (external && (!enabled || !env.BOARD_FACTORY_LAB_TOKEN || !origin?.startsWith('https://')))
    throw Error(
      'External binding requires HTTPS public origin, shared web login and a private Lab API token.',
    );
  return enabled;
}
export function webAuthorized(header, env = process.env) {
  if (!validateWebAccess(env)) return true;
  if (!header?.startsWith('Basic ') || header.length > 4096) return false;
  const input = header.slice(6);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input)) return false;
  const supplied = Buffer.from(input, 'base64').toString('utf8');
  return timingSafeEqual(
    digest(supplied),
    digest(env.BOARD_FACTORY_LAB_LOGIN_USER + ':' + env.BOARD_FACTORY_LAB_LOGIN_PASSWORD),
  );
}
