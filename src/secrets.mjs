const secrets = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|mariadb|redis(?:s)?):\/\/[^\s"'<>]+/gi,
  /\b(?:sk-ant-api03-|sk-proj-|sk-)[A-Za-z0-9_-]{12,}/g,
  /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{12,}/g,
  /\b(?:AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35})(?![A-Za-z0-9_-])/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  /\b\d{6}-[1-4]\d{6}\b/g,
];

const NAMED_SECRET = /\b(bearer|token|key|secret|password|api[-_]?key)(["'\s:=]+)[^\s"',]{6,}/gi;
const EXTRA_AI_SECRETS = [
  /\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g,
  /\b(sk|pk|rk|ghp|gho|ghs|xox[abpr]|AIza|ya29)[-_.][\w-]{8,}/gi,
  /\b[A-Za-z0-9+/_-]{32,}={0,2}/g,
];

export function redactSecrets(text, placeholder = '[REDACTED]') {
  return secrets.reduce((value, pattern) => value.replace(pattern, placeholder), String(text));
}

export function redact(text, placeholder = '[가림]') {
  let out = String(text ?? '').replace(NAMED_SECRET, (match, name, sep) => name + sep + placeholder);
  out = redactSecrets(out, placeholder);
  for (const pattern of EXTRA_AI_SECRETS) out = out.replace(pattern, placeholder);
  return out;
}

export function isSensitiveRepoPath(relativePath) {
  return String(relativePath).split(/[\\/]/).some(part => /^\.env|(?:\.(?:pem|key|p12|pfx)$)|secret|credential/i.test(part));
}
