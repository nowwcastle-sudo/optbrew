// What a site owner types to fix the most common findings, and which ones are not a page edit at all.
// An example is shown only when it can be pasted as it is (the owner fills the quoted words); everything
// else keeps the check's own advice.

const HOST = new Set(['https-secure', 'redirect-chain-clean', 'http-status-ok']);

const EXAMPLES = {
  'mobile-viewport': '<meta name="viewport" content="width=device-width, initial-scale=1">',
  'meta-description-valid': '<meta name="description" content="가게 이름과 지역, 무엇을 하는 곳인지 한두 문장">',
  'title-present-unique': '<title>페이지 내용 | 가게 이름</title>',
  'index-meta-noindex': '<meta name="robots" content="noindex"> 줄을 지웁니다',
  'html-lang-declared': '<html lang="ko">',
  'images-alt-present': '<img src="..." alt="사진이 보여 주는 것">',
  'robots-has-sitemap': 'robots.txt 끝에 Sitemap: https://내사이트주소/sitemap.xml',
  'canonical-consistent': '<link rel="canonical" href="https://내사이트주소/이 페이지 주소">',
  'naver-og-complete': '<meta property="og:title" content="..."> og:description · og:url · og:image 도 같은 형식',
};

const EXAMPLES_EN = {
  'meta-description-valid': '<meta name="description" content="Business name, area and what you do in one or two sentences">',
  'title-present-unique': '<title>Page topic | Business name</title>',
  'index-meta-noindex': 'delete the <meta name="robots" content="noindex"> line',
  'html-lang-declared': '<html lang="en">',
  'images-alt-present': '<img src="..." alt="what the picture shows">',
  'robots-has-sitemap': 'add Sitemap: https://your-site/sitemap.xml at the end of robots.txt',
  'canonical-consistent': '<link rel="canonical" href="https://your-site/this-page">',
  'naver-og-complete': '<meta property="og:title" content="..."> and the same for og:description, og:url, og:image',
};

export function fixExample(checkId, lang = 'en') {
  return (lang === 'ko' ? EXAMPLES[checkId] : EXAMPLES_EN[checkId] ?? EXAMPLES[checkId]) ?? null;
}

// Fixed in the hosting or server settings, not by editing a page.
export const isHostSetting = checkId => HOST.has(checkId);

export function hostNote(lang) {
  return lang === 'ko' ? '페이지 파일이 아니라 호스팅·서버 설정에서 고칩니다. 호스팅 업체나 제작자에게 이 항목을 그대로 전하세요.'
    : 'Fixed in the hosting or server settings, not in a page file. Pass this item to your host or web developer.';
}
