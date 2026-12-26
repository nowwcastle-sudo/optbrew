// What a site owner types to fix the most common findings, and which ones are not a page edit at all.
// An example is shown only when it can be pasted as it is (the owner fills the quoted words); everything
// else keeps the check's own advice.

const HOST = new Set(['https-secure', 'redirect-chain-clean', 'http-status-ok']);

const EXAMPLES = {
  'mobile-viewport': '<meta name="viewport" content="width=device-width, initial-scale=1">',
  'meta-description-valid': '<meta name="description" content="가게 이름과 지역, 무엇을 하는 곳인지 한두 문장">',
  'title-present-unique': '<title>페이지 내용 | 가게 이름</title>',
  'index-meta-noindex': '<meta name="robots" content="noindex"> 줄을 지웁니다',
  'html-lang-declared': '<html lang="ko"> (이 쪽 글이 다른 언어면 그 언어 코드: en·ja·zh-CN 등)',
  'naver-channels-marked': '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"가게 이름","url":"{origin}/","sameAs":["아래 채널 주소들"]}</script>',
  'images-alt-present': '<img src="..." alt="사진이 보여 주는 것">',
  'robots-has-sitemap': 'robots.txt 끝에 Sitemap: {origin}/sitemap.xml',
  'canonical-consistent': '<link rel="canonical" href="{page}">',
  'robots-allow-google': 'robots.txt에서 이 페이지를 막는 줄(예: Disallow: {path})을 지웁니다',
  'robots-allow-naver': 'robots.txt에서 이 페이지를 막는 줄(예: Disallow: {path})을 지웁니다',
  'robots-allow-ai-search': 'robots.txt에서 이 페이지를 막는 줄(예: Disallow: {path})을 지웁니다. AI 검색에서 빼려던 것이면 그대로 둡니다',
  'naver-og-complete': '<meta property="og:title" content="페이지 제목"> <meta property="og:description" content="한두 문장 설명"> <meta property="og:url" content="{page}"> <meta property="og:image" content="{origin}/대표사진.jpg">',
};

const EXAMPLES_EN = {
  'meta-description-valid': '<meta name="description" content="Business name, area and what you do in one or two sentences">',
  'title-present-unique': '<title>Page topic | Business name</title>',
  'index-meta-noindex': 'delete the <meta name="robots" content="noindex"> line',
  'html-lang-declared': '<html lang="en"> (or the code of the language this page is written in: ko, ja, zh-CN…)',
  'images-alt-present': '<img src="..." alt="what the picture shows">',
  'robots-has-sitemap': 'add Sitemap: {origin}/sitemap.xml at the end of robots.txt',
  'canonical-consistent': '<link rel="canonical" href="{page}">',
  'robots-allow-google': 'delete the robots.txt line that blocks this page (e.g. Disallow: {path})',
  'robots-allow-naver': 'delete the robots.txt line that blocks this page (e.g. Disallow: {path})',
  'robots-allow-ai-search': 'delete the robots.txt line that blocks this page (e.g. Disallow: {path}), unless you meant to keep it out of AI search',
  'naver-og-complete': '<meta property="og:title" content="Page title"> <meta property="og:description" content="One or two sentences"> <meta property="og:url" content="{page}"> <meta property="og:image" content="{origin}/main-photo.jpg">',
};

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|static-preview\.invalid)$/;

// {origin} and {page} become the checked site's own public address, in the scheme the page was read with: a canonical
// that names https on a site whose https does not answer would send search engines to a dead address. A local preview
// has no public address yet, so the owner fills in the placeholder. The query stays: on a board (board.php?bo_table=gallery)
// it names the page, and an example without it would point every board page at one address.
// Ad tracking, sort order and search words change how a page is reached or listed, not which page it is.
const VIEW_PARAMS = /^(?:utm_\w+|fbclid|gclid|msclkid|sst|sod|sop|sfl|stx|sca|spt|sort\w*|\w*_sort|order_?by)$/i;
// One tag per Open Graph key, so a page missing only og:type is not told to add the four it already has.
const OG_TAGS = {
  ko: { 'og:title': '<meta property="og:title" content="페이지 제목">', 'og:description': '<meta property="og:description" content="한두 문장 설명">',
    'og:url': '<meta property="og:url" content="{page}">', 'og:image': '<meta property="og:image" content="{origin}/대표사진.jpg">',
    'og:type': '<meta property="og:type" content="website">', viewport: '<meta name="viewport" content="width=device-width, initial-scale=1">' },
  en: { 'og:title': '<meta property="og:title" content="Page title">', 'og:description': '<meta property="og:description" content="One or two sentences">',
    'og:url': '<meta property="og:url" content="{page}">', 'og:image': '<meta property="og:image" content="{origin}/main-photo.jpg">',
    'og:type': '<meta property="og:type" content="website">', viewport: '<meta name="viewport" content="width=device-width, initial-scale=1">' },
};

// A site with no sitemap at all must make the file before robots.txt can name it.
const NO_SITEMAP = {
  ko: 'sitemap.xml 파일을 만들어 {origin}/sitemap.xml에 올린 뒤 robots.txt 끝에 Sitemap: {origin}/sitemap.xml',
  en: 'make a sitemap.xml, publish it at {origin}/sitemap.xml, then add Sitemap: {origin}/sitemap.xml at the end of robots.txt',
};

// The <html lang> example names the language the example page is written in, when its text shows one.
const LANG_EXAMPLE = {
  ko: code => '<html lang="' + code + '"> (이 쪽 글의 언어 코드입니다. 한국어 ko·영어 en·일본어 ja·중국어 zh-CN 등)',
  en: code => '<html lang="' + code + '"> (the code of the language this page is written in: en, ko, ja, zh-CN…)',
};

// A site whose every page is one HTML file that scripts fill (a single-page app) has one place to paste into: a line
// naming one address there names it on every page, so every page would point at that one page. The owner is told to
// have each page carry its own address instead.
const SHARED_SHELL = {
  ko: '이 사이트는 모든 쪽이 HTML 한 장을 함께 씁니다. 주소가 든 줄을 그 HTML에 붙이면 모든 쪽이 한 주소를 가리킵니다. 쪽마다 자기 주소가 들어가도록 제작 도구의 쪽별 설정이나 쪽을 그리는 스크립트에서 넣으세요 (이 쪽의 주소: {page})',
  en: 'Every page of this site shares one HTML file. A line with an address pasted there names that address on every page. Have each page carry its own address, in the builder\'s per-page settings or the script that draws the page (this page: {page})',
};
const ADDRESS_TAGS = { 'canonical-consistent': true, 'naver-og-complete': 'og:url' };

// The robots.txt line the check found. When only the page's stylesheets or scripts are blocked, the line to change
// blocks those files (Disallow: /skin/), and the page itself has no line to delete.
const ROBOTS_RULE = {
  ko: { page: rules => 'robots.txt에서 이 페이지를 막는 줄(' + rules + ')을 지웁니다',
    resources: rules => 'robots.txt에서 이 페이지의 스타일·스크립트 파일을 막는 줄(' + rules + ')을 지우거나, 그 파일들만 Allow 줄로 엽니다' },
  en: { page: rules => 'delete the robots.txt line that blocks this page (' + rules + ')',
    resources: rules => 'delete the robots.txt line that blocks this page\'s stylesheets and scripts (' + rules + '), or open just those files with an Allow line' },
};

// The noindex a finding row saw, for the example: the meta tag's name and content, or the header.
export const noindexTagOf = row => row?.evidence?.source === 'header' ? { header: true } :
  row?.evidence?.meta_name ? { name: row.evidence.meta_name, content: row.evidence.meta_content ?? 'noindex' } : null;

// The noindex the page carries, as written: a robots, googlebot or yeti meta tag, or the X-Robots-Tag header.
function noindexExample(tag, lang) {
  const ko = lang === 'ko';
  if (tag.header) return ko ? '서버가 보내는 X-Robots-Tag: noindex 머리글을 지웁니다(호스팅·서버 설정)' : 'remove the X-Robots-Tag: noindex header the server sends (hosting or server settings)';
  const line = '<meta name="' + tag.name + '" content="' + String(tag.content).replace(/"/g, '&quot;') + '">';
  return ko ? line + ' 줄을 지웁니다' : 'delete the ' + line + ' line';
}

export function fixExample(checkId, lang = 'en', { page, missing, noSitemap, language, sharedShell, robotsRules, robotsResourcesOnly, noindexTag, canonicalElsewhere } = {}) {
  // The canonical names another address the owner may have chosen on purpose: show both ways, not only "point it here".
  // A shared shell keeps its own per-page guidance: one literal address in shared HTML would point every route home.
  if (checkId === 'canonical-consistent' && canonicalElsewhere && !sharedShell) return fillAddress(lang === 'ko'
    ? '그 주소가 대표면: 이 주소 → 그 주소 301 이동 · 이 주소가 대표면: <link rel="canonical" href="{page}">'
    : 'if that address is the main one: 301 this address to it · if this one is: <link rel="canonical" href="{page}">', page, lang);
  if (checkId === 'index-meta-noindex' && noindexTag && (noindexTag.header || noindexTag.name)) return noindexExample(noindexTag, lang);
  if (checkId === 'html-lang-declared' && language) return LANG_EXAMPLE[lang === 'ko' ? 'ko' : 'en'](language === 'zh' ? 'zh-CN' : language);
  if (/^robots-allow-/.test(checkId) && robotsRules?.length) {
    const text = ROBOTS_RULE[lang === 'ko' ? 'ko' : 'en'][robotsResourcesOnly ? 'resources' : 'page'](robotsRules.map(rule => 'Disallow: ' + rule).join(', '));
    return checkId === 'robots-allow-ai-search' ? text + (lang === 'ko' ? '. AI 검색에서 빼려던 것이면 그대로 둡니다' : ', unless you meant to keep it out of AI search') : text;
  }
  const shell = sharedShell && ADDRESS_TAGS[checkId] ? SHARED_SHELL[lang === 'ko' ? 'ko' : 'en'] : null;
  if (shell && checkId === 'canonical-consistent') return fillAddress(shell, page, lang);
  if (shell) {
    const own = OG_TAGS[lang === 'ko' ? 'ko' : 'en'];
    const keys = (missing?.length ? missing : ['og:title', 'og:description', 'og:url', 'og:image']).filter(key => own[key]);
    const rest = keys.filter(key => key !== 'og:url').map(key => own[key]).join(' ');
    return fillAddress((rest ? rest + ' · ' : '') + (keys.includes('og:url') ? 'og:url — ' + shell : ''), page, lang).replace(/ · $/, '');
  }
  const tags = checkId === 'naver-og-complete' && missing?.length ? OG_TAGS[lang === 'ko' ? 'ko' : 'en'] : null;
  const text = tags && missing.every(key => tags[key]) ? missing.map(key => tags[key]).join(' ')
    : checkId === 'robots-has-sitemap' && noSitemap ? NO_SITEMAP[lang === 'ko' ? 'ko' : 'en']
    : (lang === 'ko' ? EXAMPLES[checkId] : EXAMPLES_EN[checkId] ?? EXAMPLES[checkId]) ?? null;
  if (!text) return null;
  return fillAddress(text, page, lang);
}

function fillAddress(text, page, lang) {
  let url = null;
  try { url = page ? new URL(page) : null; } catch {}
  const local = !url || !/^https?:$/.test(url.protocol) || LOCAL.test(url.hostname);
  const origin = local ? (lang === 'ko' ? 'https://내사이트주소' : 'https://your-site') : url.protocol + '//' + url.host;
  if (url) for (const key of [...url.searchParams.keys()]) if (VIEW_PARAMS.test(key)) url.searchParams.delete(key);
  const pageUrl = local ? origin + (lang === 'ko' ? '/이 페이지 주소' : '/this-page') : origin + url.pathname + url.search;
  return text.replaceAll('{origin}', origin).replaceAll('{page}', pageUrl).replaceAll('{path}', url?.pathname ?? '/');
}

// The file to edit when it is not the page itself.
export function fixFile(checkId) {
  return /^robots-/.test(checkId) ? 'robots.txt' : null;
}

// Fixed in the hosting or server settings, not by editing a page.
// A fix record can name another place (fix_place 'sitemap': removed pages only the sitemap still lists).
export const isHostSetting = (checkId, fix) => HOST.has(checkId) && !fix?.fix_place;

// A missing page (404, 410) that the site's own links or moves lead to is fixed at the link, not at the host.
export function linkNote(lang) {
  return lang === 'ko' ? '호스팅 설정이 아니라 이 주소로 가는 링크(또는 이 주소로 넘기는 곳)에서 고칩니다. 링크를 맞는 주소로 바꾸거나, 지운 페이지라면 링크를 빼세요. 있어야 할 페이지라면 그 페이지를 다시 올리세요.'
    : 'Fixed at the link that leads here (or the page that moves visitors here), not in the hosting settings. Point the link at the right address, or remove it if the page was deleted; if the page should exist, publish it again.';
}
// Where a check's fix is made, when it is not a page file: the host's settings, or the link to a missing page.
export const placeNote = (checkId, fix, lang) => isHostSetting(checkId, fix) ? hostNote(lang) :
  fix?.fix_place === 'link' ? linkNote(lang) : null;

export function hostNote(lang) {
  return lang === 'ko' ? '페이지 파일이 아니라 호스팅·서버 설정에서 고칩니다. 호스팅 업체나 제작자에게 이 항목을 그대로 전하세요.'
    : 'Fixed in the hosting or server settings, not in a page file. Pass this item to your host or web developer.';
}
