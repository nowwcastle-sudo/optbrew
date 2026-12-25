// MIT-licensed RFC 9309 robots.txt parser adapted from naver-searchadvisor (see THIRD_PARTY_NOTICES.md).
export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let hasRule = false;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'sitemap') {
      if (value) sitemaps.push(value);
    } else if (field === 'user-agent') {
      if (!value) continue;
      if (!current || hasRule) {
        current = { agents: [], rules: [] };
        groups.push(current);
        hasRule = false;
      }
      current.agents.push(value.toLowerCase());
    } else if ((field === 'allow' || field === 'disallow') && current) {
      hasRule = true;
      if (value) current.rules.push({ type: field, path: value });
    }
  }
  return { groups, sitemaps };
}

const agents = ['googlebot', 'yeti', 'oai-searchbot', 'perplexitybot', 'claude-searchbot', '*'];
const trainingAgents = ['gptbot', 'claudebot', 'google-extended', 'ccbot'];
const unreserved = /^[a-z\d._~-]$/i;

function normalize(value) {
  return value.replace(/%[\da-f]{2}|[^\x00-\x7f]/giu, token => {
    if (token[0] !== '%') return encodeURIComponent(token.toWellFormed());
    const char = String.fromCharCode(parseInt(token.slice(1), 16));
    return unreserved.test(char) ? char : token.toUpperCase();
  });
}

export function parseRobotsDoc(text = '') {
  const doc = parseRobots(String(text ?? '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'));
  for (const group of doc.groups) {
    group.rules = group.rules.filter(rule => rule.path.startsWith('/')).map(rule => {
      const anchored = rule.path.endsWith('$');
      const parts = (anchored ? rule.path.slice(0, -1) : rule.path).split(/\*+/).map(normalize);
      const length = parts.join('').replace(/%[\dA-F]{2}/g, '_').length;
      return { ...rule, anchored, parts, length };
    });
  }
  return doc;
}

function matches({ parts, anchored }, path) {
  if (!path.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || path === parts[0];
  let offset = parts[0].length;
  const end = anchored ? path.length - parts.at(-1).length : path.length;
  if (anchored && !path.endsWith(parts.at(-1))) return false;
  for (let i = 1; i < parts.length - Number(anchored); i++) {
    const occurrence = path.indexOf(parts[i], offset);
    if (occurrence < 0) return false;
    offset = occurrence + parts[i].length;
  }
  return offset <= end;
}

export function evalRobots(parsed, agent, pathnameAndSearch) {
  const path = normalize(String(pathnameAndSearch));
  if (path.split('?', 1)[0] === '/robots.txt') return { allowed: true, matched_rules: [] };
  const product = String(agent).toLowerCase().split(/[\s/]/, 1)[0];
  const specific = product === '*' ? [] : parsed.groups.filter(group => group.agents.includes(product));
  const groups = specific.length ? specific : parsed.groups.filter(group => group.agents.includes('*'));
  let best = -1;
  let matched_rules = [];
  for (const { rules } of groups) {
    for (const rule of rules) {
      if (rule.length < best || !matches(rule, path)) continue;
      if (rule.length > best) matched_rules = [];
      best = rule.length;
      matched_rules.push({ type: rule.type, path: rule.path });
    }
  }
  return { allowed: !matched_rules.length || matched_rules.some(rule => rule.type === 'allow'), matched_rules };
}

export function evaluateRobotsMatrix({ robotsText, url, resourceUrls = [], engines = ['google', 'naver', 'ai'] }) {
  const doc = typeof robotsText === 'string' || robotsText == null ? parseRobotsDoc(robotsText) : robotsText;
  const target = new URL(url);
  const resources = new Set();
  for (const value of resourceUrls) {
    try {
      const resource = new URL(value?.url ?? value, target);
      if (resource.origin === target.origin && (['script', 'stylesheet'].includes(value?.type) ||
        /\.(?:css|m?js)$/i.test(resource.pathname))) resources.add(resource.href);
    } catch {}
  }
  const rows = [...agents, ...trainingAgents].map(agent => {
    const training = trainingAgents.includes(agent);
    const engine = agent === 'googlebot' ? 'google' : agent === 'yeti' ? 'naver' : 'ai';
    const page = evalRobots(doc, agent, target.pathname + target.search);
    // The Disallow lines that block those files, so a fix names the real line (Disallow: /skin/), not the page's path.
    const blocked_rules = new Set();
    const blocked_resources = agent === 'yeti' ? [...resources].filter(value => {
      const resource = new URL(value);
      const verdict = evalRobots(doc, agent, resource.pathname + resource.search);
      if (!verdict.allowed) for (const rule of verdict.matched_rules) if (rule.type === 'disallow') blocked_rules.add(rule.path);
      return !verdict.allowed;
    }) : [];
    return [agent, { ...page, blocked_resources, blocked_resource_rules: [...blocked_rules], severity: training || agent === '*' ? 'info' : engine === 'ai' ? 'P1' : 'P0',
      applicable: !training && agent !== '*' && engines.includes(engine) }];
  });
  return Object.fromEntries(rows);
}
