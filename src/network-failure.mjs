// Why the start page could not be fetched, in words a first-time user can act on. A name that does not resolve is
// either a typo or no internet at all; one lookup of two well-known names tells the two apart (no page is fetched).
import { lookup } from 'node:dns/promises';

const PROBES = ['www.google.com', 'www.naver.com'];

export async function internetReachable({ resolve = name => lookup(name), timeoutMs = 3000 } = {}) {
  const attempt = name => Promise.race([resolve(name).then(() => true, () => false),
    new Promise(done => setTimeout(done, timeoutMs, false).unref?.())]);
  return (await Promise.all(PROBES.map(attempt))).some(Boolean);
}

export async function networkFailureText(reason, url, ko, { reachable = internetReachable } = {}) {
  let host = url;
  try { host = new URL(url).host; } catch {}
  const offline = ko ? '인터넷에 연결되어 있지 않은 것 같습니다. 인터넷 연결을 확인한 뒤 다시 하세요. 회사·기관 망이라면 프록시 설정(HTTPS_PROXY)이 필요할 수 있습니다. 보고서를 생성하지 않았습니다.'
    : 'This computer does not seem to be online. Check the internet connection and run again; on an office network a proxy (HTTPS_PROXY) may be needed. No report was generated.';
  if (reason === 'ENETUNREACH' || reason === 'EHOSTUNREACH') return offline + ' (' + reason + ')';
  if (reason === 'ENOTFOUND' || reason === 'EAI_AGAIN') {
    if (!(await reachable())) return offline + ' (' + reason + ')';
    return (ko ? '주소 ' + host + '을(를) 찾지 못했습니다. 철자와 끝부분(.com, .co.kr, .kr)을 확인하세요. 브라우저 주소창에서 열리는 주소를 그대로 복사해 넣으면 됩니다. 보고서를 생성하지 않았습니다.'
      : 'The address ' + host + ' was not found. Check the spelling and the ending (.com, .co.kr). Copying the address from the browser bar works best. No report was generated.') + ' (' + reason + ')';
  }
  if (reason === 'ECONNREFUSED') return (ko ? host + ' 서버가 접속을 받지 않았습니다. 사이트가 지금 열리는지 브라우저로 확인하고, 주소의 포트 번호가 맞는지 보세요. 보고서를 생성하지 않았습니다.'
    : host + ' refused the connection. Check in a browser that the site is up and that the port in the address is right. No report was generated.') + ' (' + reason + ')';
  if (reason === 'ETIMEDOUT' || reason === 'timeout' || reason === 'ECONNRESET') return (ko ? host + '이(가) 제시간에 답하지 않았습니다. 잠시 뒤 다시 하거나 --timeout 으로 기다리는 시간을 늘리세요. 보고서를 생성하지 않았습니다.'
    : host + ' did not answer in time. Try again later, or allow longer with --timeout. No report was generated.') + ' (' + reason + ')';
  return null;
}
