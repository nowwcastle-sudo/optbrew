// Which site builder made the site, and where in that builder's admin screen an owner changes what a finding names.
// Only menu paths confirmed in the builder's own help pages are written out; everything else points to that help page.

import { metaTags } from './html.mjs';

// A sign read from the page's generator meta tag through the shared HTML reader.
const generator = name => ({ test: html => (metaTags(html).generator ?? []).some(value => name.test(value)) });

const PLATFORMS = {
  imweb: {
    name: { ko: '아임웹', en: 'imweb' },
    doc: 'https://imweb.me/faq/2471',
    signs: [/(?:vendor-)?cdn\.imweb\.me\//i],
    host: /\.imweb\.me$/i,
    steps: {
      meta: {
        ko: '관리자 > SEO(검색엔진최적화) > 기본 설정(사이트주소/admin/config/seo)에서 메타 설명·검색 허용을 고칩니다. 페이지 제목은 디자인 모드 > 메뉴 설정에서 바꿉니다.',
        en: 'Admin > SEO > Basic settings (yoursite/admin/config/seo) holds the meta description and search access. Page titles are in Design mode > Menu settings.',
      },
      crawl: {
        ko: '관리자 > SEO(검색엔진최적화)에서 검색엔진·AI 검색 허용과 llms.txt를 켭니다. robots.txt와 사이트맵은 아임웹이 만듭니다. 바꿀 수 없는 항목은 아임웹 고객센터에 요청하세요.',
        en: 'Admin > SEO turns search-engine and AI access and llms.txt on. imweb generates robots.txt and the sitemap; ask imweb support for what you cannot change.',
      },
    },
  },
  cafe24: {
    name: { ko: '카페24', en: 'Cafe24' },
    doc: 'https://docs.channel.io/cafe24pro/ko/articles/SEO-%EC%87%BC%ED%95%91%EB%AA%B0-SEO-%EA%B8%B0%EC%B4%88-%EA%B0%80%EC%9D%B4%EB%93%9C--5f50534d',
    signs: [/echosting\.cafe24\.com/i, /\/ec-base\//],
    host: /\.cafe24(?:shop)?\.com$/i,
    steps: {
      meta: {
        ko: '카페24 관리자 > 쇼핑몰 설정 > 기본 설정 > 검색엔진 최적화(SEO)에서 제목·메타 설명을 고칩니다.',
        en: 'Cafe24 admin > Store settings > Basic settings > Search engine optimization (SEO) holds titles and meta descriptions.',
      },
      crawl: {
        ko: '카페24 관리자 > 쇼핑몰 설정 > 기본 설정 > 검색엔진 최적화(SEO)에서 AI 크롤링 접근과 검색엔진 연결을 설정합니다. robots.txt·사이트맵을 직접 바꿀 수 없으면 카페24 고객센터에 요청하세요.',
        en: 'Cafe24 admin > Store settings > Basic settings > SEO sets AI crawler access and search-engine connections. Ask Cafe24 support if robots.txt or the sitemap cannot be edited there.',
      },
    },
  },
  godomall: {
    name: { ko: '고도몰', en: 'Godomall' },
    doc: 'https://marketing-help.nhn-commerce.com/marketing-guide/seo-1',
    signs: [/godomall-storage\.cdn-nhncommerce\.com/i, /\/\/[a-z0-9.-]*godomall\.com\//i],
    steps: {
      meta: {
        ko: '고도몰 관리자의 SEO 설정에서 제목·메타 설명을 고칩니다.',
        en: 'Godomall admin SEO settings hold titles and meta descriptions.',
      },
      crawl: {
        ko: '고도몰 관리자의 SEO 설정에서 robots.txt 허용 에이전트를 고칩니다. 사이트맵(sitemap.xml)은 FTP로 쇼핑몰 메인 폴더에 올립니다.',
        en: 'Godomall admin SEO settings edit the robots.txt allowed agents. Upload sitemap.xml to the store root by FTP.',
      },
    },
  },
  shopby: {
    name: { ko: '샵바이', en: 'shopby' },
    doc: 'https://nhn-commerce.gitbook.io/shopby_enterprise_manual/user-guide',
    signs: [/\/shopby(?:-shop-sdk)?(?:\.min)?\.js/i, /\/\/[a-z0-9.-]*shopby\.co\.kr\//i],
    host: /\.shopby\.co\.kr$/i,
    steps: {
      meta: {
        ko: '샵바이 쇼핑몰 관리자 > 서비스관리 > 외부 서비스 설정 > 검색엔진 최적화(SEO) 설정에서 제목·설명·공유 이미지를 고칩니다. 화면 틀(스킨)에 직접 넣은 값은 스킨 편집이나 제작사에 요청해 고칩니다.',
        en: 'shopby admin > Service management > External service settings > Search engine optimization (SEO) holds titles, descriptions and the share image. Values written into the skin are changed in the skin or by its developer.',
      },
      crawl: {
        ko: '샵바이 쇼핑몰 관리자 > 서비스관리 > 외부 서비스 설정 > 검색엔진 최적화(SEO) 설정에서 robots.txt와 사이트맵을 확인합니다. 바꿀 수 없는 항목은 NHN커머스 고객센터에 요청하세요.',
        en: 'Check robots.txt and the sitemap in shopby admin > Service management > External service settings > SEO. Ask NHN Commerce support for what you cannot change.',
      },
    },
  },
  makeshop: {
    name: { ko: '메이크샵', en: 'MakeShop' },
    doc: 'https://help.makeshop.co.kr/guide/undefined-1/undefined-13',
    signs: [/\/\/[a-z0-9-]+\.makeshop\.co\.kr\/(?:shopimages|board)\//i],
    host: /\.makeshop\.co\.kr$/i,
    steps: {
      meta: {
        ko: '메이크샵 관리자 > 설정 > 기본 설정 > 검색엔진 최적화의 「주요 페이지 SEO/오픈그래프 설정」에서 제목·설명·공유 이미지를 고칩니다. 상품별 값은 상품 등록/수정 화면 아래 「상품별 SEO 메타 태그 설정」에 있습니다.',
        en: 'MakeShop admin > Settings > Basic settings > Search engine optimization, "Main page SEO/Open Graph", holds titles, descriptions and share images. Per-product values are under "Product SEO meta tags" on the product edit screen.',
      },
      crawl: {
        ko: '메이크샵 관리자 > 설정 > 기본 설정 > 검색엔진 최적화의 「검색 엔진 관련 설정」에서 검색 노출 허용 범위와 사이트맵을 정합니다. 바꿀 수 없는 항목은 메이크샵 고객센터에 요청하세요.',
        en: 'MakeShop admin > Settings > Basic settings > Search engine optimization, "Search engine settings", sets what search engines may read and the sitemap. Ask MakeShop support for what you cannot change.',
      },
      images: {
        ko: '상품 등록/수정 화면 아래 「상품별 SEO 메타 태그 설정」의 「상품이미지 ALT」에 대체 텍스트를 넣습니다.',
        en: 'Fill "Product image ALT" under "Product SEO meta tags" on the product edit screen.',
      },
    },
  },
  sixshop: {
    name: { ko: '식스샵', en: 'Sixshop' },
    doc: 'https://help.pro.sixshop.com/seo/content-seo-settings',
    signs: [/\/\/cdn\.sixshop\.io\//i, /\/\/contents\.sixshop\.com\//i],
    host: /\.sixshop\.(?:com|site)$/i,
    steps: {
      meta: {
        ko: '식스샵 프로 > 디자인 편집 > 페이지 설정 > SEO에서 페이지마다 검색 결과 노출·제목·설명·대표 이미지를 고칩니다.',
        en: 'Sixshop Pro > Edit design > Page settings > SEO sets search visibility, title, description and share image for each page.',
      },
    },
  },
  wix: {
    name: { ko: 'Wix', en: 'Wix' },
    doc: 'https://support.wix.com/ko/article/%EC%82%AC%EC%9D%B4%ED%8A%B8%EC%9D%98-%EA%B8%B0%EB%B3%B8-seo-%EC%84%A4%EC%A0%95-%EC%9D%B4%ED%95%B4%ED%95%98%EA%B8%B0-2519342',
    signs: [/static\.wixstatic\.com/i, generator(/Wix\.com/i)],
    steps: {
      meta: {
        ko: 'Wix 편집기에서 해당 페이지의 SEO 설정(페이지 제목·설명·색인 허용)을 고칩니다. 사이트 전체 기본값은 대시보드 > 마케팅 & SEO > SEO에 있습니다.',
        en: 'In the Wix editor, open the page\'s SEO settings (title, description, indexing). Site-wide defaults are in Dashboard > Marketing & SEO > SEO.',
      },
      crawl: {
        ko: 'robots.txt는 대시보드 > 마케팅 & SEO > SEO의 robots.txt 편집기에서 고칩니다. 사이트맵은 Wix가 자동으로 만들고 lastmod도 Wix가 정합니다.',
        en: 'Edit robots.txt in Dashboard > Marketing & SEO > SEO. Wix builds the sitemap and sets lastmod itself.',
      },
      head: {
        ko: '구조화 데이터는 페이지 SEO 설정의 고급 항목에서, 그 밖의 head 코드는 설정 > 사용자 지정 코드에서 넣습니다.',
        en: 'Add structured data in the page SEO settings (Advanced); other head code goes in Settings > Custom code.',
      },
      images: { ko: '편집기에서 이미지를 눌러 설정 > 대체 텍스트를 넣습니다.', en: 'In the editor, click the image > Settings > Alt text.' },
    },
  },
  wordpress: {
    name: { ko: 'WordPress', en: 'WordPress' },
    doc: 'https://wordpress.org/documentation/article/search-engine-optimization/',
    signs: [/\/wp-content\//i, /\/wp-includes\//i, generator(/WordPress/i)],
    steps: {
      meta: {
        ko: '제목·설명·noindex는 쓰고 있는 SEO 플러그인(Yoast SEO, Rank Math 등)의 글·페이지 편집 화면에서 고칩니다. 사이트 전체가 빠졌다면 설정 > 읽기의 「검색 엔진이 사이트를 색인하지 않도록 합니다」를 끕니다.',
        en: 'Titles, descriptions and noindex live in your SEO plugin (Yoast SEO, Rank Math, ...) on each post or page. If the whole site is hidden, untick Settings > Reading > "Discourage search engines".',
      },
      crawl: {
        ko: '사이트맵과 robots.txt는 SEO 플러그인 설정에서 고칩니다. 플러그인이 없으면 WordPress 기본 사이트맵(/wp-sitemap.xml)이 쓰입니다.',
        en: 'Sitemaps and robots.txt are set in the SEO plugin. Without one, WordPress serves its core sitemap at /wp-sitemap.xml.',
      },
      head: {
        ko: '구조화 데이터·viewport·lang은 테마(header.php 또는 블록 테마 템플릿)나 SEO 플러그인에서 고칩니다.',
        en: 'Structured data, viewport and lang come from the theme (header.php or block templates) or the SEO plugin.',
      },
      images: { ko: '미디어 > 라이브러리에서 이미지를 열어 대체 텍스트를 넣습니다.', en: 'Media > Library > open the image > Alternative text.' },
      https: {
        ko: '호스팅에서 SSL을 켠 뒤 설정 > 일반의 WordPress 주소와 사이트 주소를 https로 바꿉니다.',
        en: 'Turn SSL on at the host, then set both addresses in Settings > General to https.',
      },
    },
  },
  shopify: {
    name: { ko: 'Shopify', en: 'Shopify' },
    doc: 'https://help.shopify.com/manual/promoting-marketing/seo',
    signs: [/cdn\.shopify\.com/i, /Shopify\.theme/],
    host: /\.myshopify\.com$/i,
    steps: {
      meta: {
        ko: '홈 제목·설명은 온라인 스토어 > 환경설정에서, 상품·페이지는 각 편집 화면의 「검색 엔진 목록」에서 고칩니다.',
        en: 'Home title and description: Online Store > Preferences. Products and pages: the "Search engine listing" on each edit screen.',
      },
      crawl: {
        ko: '사이트맵은 Shopify가 자동으로 만듭니다. robots.txt는 테마 코드 편집에서 robots.txt.liquid를 추가해 고칩니다.',
        en: 'Shopify builds the sitemap. Edit robots.txt by adding robots.txt.liquid in the theme code editor.',
      },
      head: {
        ko: '구조화 데이터·viewport·lang은 온라인 스토어 > 테마 > 코드 편집의 theme.liquid에서 고칩니다.',
        en: 'Structured data, viewport and lang are in theme.liquid (Online Store > Themes > Edit code).',
      },
      images: { ko: '상품이나 파일의 이미지를 열어 대체 텍스트를 넣습니다.', en: 'Open the product or file image and add alt text.' },
    },
  },
};

const CATEGORY = {
  'title-present-unique': 'meta', 'meta-description-valid': 'meta', 'naver-og-complete': 'meta', 'canonical-consistent': 'meta',
  'index-meta-noindex': 'meta', 'ai-snippet-allowed': 'meta',
  'robots-allow-google': 'crawl', 'robots-allow-naver': 'crawl', 'robots-allow-ai-search': 'crawl', 'robots-has-sitemap': 'crawl',
  'sitemap-lastmod': 'crawl',
  'jsonld-valid-truth': 'head', 'naver-channels-marked': 'head', 'content-dates-present': 'head', 'html-lang-declared': 'head', 'mobile-viewport': 'head',
  'hreflang-valid': 'head', 'lcp-image-eager': 'head',
  // A picture that does not load is fixed in the file or its address, not in the alt text these steps cover: no step.
  'images-alt-present': 'images', 'https-secure': 'https',
};

export function detectPlatform(pages = []) {
  const sample = pages.filter(page => typeof page.html === 'string').slice(0, 5);
  for (const [id, platform] of Object.entries(PLATFORMS)) {
    const hit = sample.some(page => {
      let host = '';
      try { host = new URL(page.final_url ?? page.url).hostname; } catch {}
      return (platform.host?.test(host)) || platform.signs.some(sign => sign.test(page.html));
    });
    if (hit) return { id, name_ko: platform.name.ko, name_en: platform.name.en, doc: platform.doc };
  }
  return null;
}

// The admin-screen step for one finding, or a pointer to the builder's help page when no confirmed step exists.
export function platformSteps(platform, checkId, lang = 'ko') {
  const entry = platform && PLATFORMS[platform.id];
  const category = CATEGORY[checkId];
  if (!entry || !category) return null;
  const step = entry.steps[category]?.[lang === 'ko' ? 'ko' : 'en'];
  if (step) return step;
  return lang === 'ko'
    ? entry.name.ko + ' 관리자 화면에서 바꿀 수 있는지 도움말(' + entry.doc + ')에서 확인하고, 바꿀 수 없으면 ' + entry.name.ko + ' 고객센터에 요청하세요.'
    : 'Check the ' + entry.name.en + ' help (' + entry.doc + ') for whether the admin screen can change this; if not, ask ' + entry.name.en + ' support.';
}
