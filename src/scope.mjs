import { BlockList, isIP } from 'node:net';

function blockList(family, ranges) {
  const list = new BlockList();
  for (const cidr of ranges.split(' ')) {
    const [base, prefix] = cidr.split('/');
    list.addSubnet(base, Number(prefix), family);
  }
  return list;
}

const denied4 = blockList('ipv4', '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4');
const denied6 = blockList('ipv6', '2001::/23 2001:db8::/32 3fff::/20');
const global6 = blockList('ipv6', '2000::/3');
const embeddings = [
  ['::ffff:0:0/96', 12],
  ['64:ff9b::/96', 12],
  ['2002::/16', 2],
].map(([cidr, offset]) => [blockList('ipv6', cidr), offset]);

export const unbracket = hostname => hostname.replace(/^\[|\]$/g, '');
const previewHosts = new Set(['localhost', '127.0.0.1', '::1']);

function ipv6Bytes(address) {
  // WHATWG canonicalization converts a dotted suffix to hexadecimal groups.
  const [head, tail] = unbracket(new URL('http://[' + address + ']').hostname).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.flatMap(group => {
    const value = parseInt(group, 16);
    return [value >> 8, value & 255];
  });
}

export function isBlockedIp(ip) {
  if (typeof ip !== 'string') return true;
  const address = unbracket(ip);
  const family = isIP(address);
  if (family === 4) return denied4.check(address, 'ipv4');
  if (family !== 6 || address.includes('%')) return true;
  for (const [range, offset] of embeddings) {
    if (range.check(address, 'ipv6')) {
      return denied4.check(ipv6Bytes(address).slice(offset, offset + 4).join('.'), 'ipv4');
    }
  }
  // The allowlist also excludes loopback, local-use NAT64, ULA, link-local, multicast and discard.
  return !global6.check(address, 'ipv6') || denied6.check(address, 'ipv6');
}

export function isLoopbackIp(ip) {
  if (typeof ip !== 'string') return false;
  const address = unbracket(ip);
  const family = isIP(address);
  return (family === 4 && address.startsWith('127.')) ||
    (family === 6 && !address.includes('%') && new URL('http://[' + address + ']').hostname === '[::1]');
}

function reject(message, code = 'scope_rejected') {
  return Object.assign(new Error(message), { code });
}

const localhost = host => host.replace(/\.$/, '').split('.').at(-1) === 'localhost';
const port = url => url.port || (url.protocol === 'https:' ? '443' : '80');
// www. and m. (the mobile site a phone visitor is sent to) are the same site as the bare host.
const bare = host => host.replace(/^(?:www|m)\./, '');
const scopes = new WeakMap();

export function createScope(targetClass, { startUrl, targetUrl = startUrl, maxPages = 200, concurrency } = {}) {
  if (!['production', 'preview', 'competitor'].includes(targetClass)) throw reject('invalid target class');
  const competitor = targetClass === 'competitor';
  const positive = (value, fallback) => Number.isInteger(value) && value > 0 ? value : fallback;
  const scope = Object.freeze({
    targetClass,
    maxPages: Math.min(positive(maxPages, 200), competitor ? 15 : 200),
    concurrency: Math.min(positive(concurrency, targetClass === 'preview' ? 6 : 4), competitor ? 2 : 6),
  });
  scopes.set(scope, null);
  if (targetUrl === undefined && targetClass !== 'preview') throw reject('initial target URL required');
  if (targetUrl !== undefined) scopes.set(scope, assertAllowedUrl(targetUrl, scope));
  return scope;
}

export function assertAllowedUrl(input, scope) {
  if (!scopes.has(scope)) throw reject('invalid scope');
  let url;
  try { url = new URL(input); } catch { throw reject('invalid URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw reject('URL scheme or userinfo outside scope');
  }
  const host = unbracket(url.hostname);
  if (scope.targetClass === 'preview') {
    const authority = typeof input === 'string' && /^https?:\/\/(\[[^\]]+\]|[^:/?#\\]+)(?::\d+)?(?:[/?#]|$)/i.exec(input);
    const literal = typeof input !== 'string' || (authority && previewHosts.has(unbracket(authority[1].toLowerCase())));
    if (!literal || !previewHosts.has(host)) throw reject('preview requires a loopback hostname');
  } else {
    if (localhost(host) || (isIP(host) && isBlockedIp(host))) throw reject('non-public URL outside scope');
    const target = scopes.get(scope);
    if (target) {
      const sameHost = host === unbracket(target.hostname) ||
        (!isIP(host) && !isIP(unbracket(target.hostname)) && bare(host) === bare(target.hostname));
      const sameOrigin = url.protocol === target.protocol && port(url) === port(target);
      const upgrade = scope.targetClass === 'production' && target.protocol === 'http:' && url.protocol === 'https:' &&
        ((!url.port && !target.port) || port(url) === port(target));
      // HTTPS seeds may still discover HTTP links on the default origin; redirect downgrades are checked separately.
      const defaultTwin = scope.targetClass === 'production' && !url.port && !target.port;
      if (!sameHost || !(sameOrigin || upgrade || defaultTwin)) throw reject('URL outside target origin');
    }
  }
  url.hash = '';
  return url;
}

export function assertResolvedAddresses(input, addresses, scope, { transportKind = 'direct' } = {}) {
  const url = assertAllowedUrl(input, scope);
  const preview = scope.targetClass === 'preview';
  if (preview && transportKind === 'proxy') throw reject('preview requires direct transport');
  if (!Array.isArray(addresses) || addresses.length === 0) throw reject('resolved addresses required');
  for (const entry of addresses) {
    const address = typeof entry === 'string' ? entry : entry?.address;
    if (preview ? !isLoopbackIp(address) : isBlockedIp(address)) throw reject('resolved address outside scope');
    const family = isIP(address);
    if (!family || (entry?.family !== undefined && entry.family !== family)) throw reject('invalid resolved address');
  }
  return url;
}

export function assertRedirect(fromUrl, toUrl, scope, addresses, options) {
  const from = assertAllowedUrl(fromUrl, scope);
  let target = null;
  try { target = new URL(String(toUrl).trim(), from).href; } catch {}
  try { return checkRedirect(from, toUrl, scope, addresses, options); } catch (error) {
    // Name the refused destination so an operator can choose to audit it as its own target.
    if (target && error.code) error.redirect_to = target;
    throw error;
  }
}

function checkRedirect(from, toUrl, scope, addresses, options) {
  const location = String(toUrl).trim();
  let destination;
  try { destination = new URL(location, from); } catch { throw reject('invalid redirect URL'); }
  if (scope.targetClass === 'preview' && !previewHosts.has(unbracket(destination.hostname))) {
    throw reject('redirect leaves preview plane', 'cross_plane_redirect');
  }
  if (scope.targetClass !== 'preview' && (localhost(unbracket(destination.hostname)) ||
    (isIP(unbracket(destination.hostname)) && isBlockedIp(destination.hostname)))) {
    throw reject('redirect leaves public plane', 'cross_plane_redirect');
  }
  if (from.protocol === 'https:' && destination.protocol === 'http:' && scope.targetClass !== 'preview') {
    throw reject('HTTPS redirect downgrade outside scope');
  }
  if (/[\t\r\n\\]/.test(location)) throw reject('invalid redirect URL');
  if (/^[a-z][a-z0-9+.-]*:/i.test(location)) assertAllowedUrl(location, scope);
  if (location.startsWith('//')) assertAllowedUrl(from.protocol + location, scope);
  return addresses === undefined ? assertAllowedUrl(destination, scope) :
    assertResolvedAddresses(destination, addresses, scope, options);
}
