const secrets = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|mariadb|redis(?:s)?):\/\/[^\s"'<>]+/gi,
  /\b(?:sk-ant-api03-|sk-proj-|sk-)[A-Za-z0-9_-]{12,}/g,
  /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{12,}/g,
  /\b(?:AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35})(?![A-Za-z0-9_-])/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  /\b\d{6}-[1-4]\d{6}\b/g,
];

export function redactSecrets(text) {
  return secrets.reduce((value, pattern) => value.replace(pattern, '[REDACTED]'), String(text));
}

export function isSensitiveRepoPath(relativePath) {
  return String(relativePath).split(/[\\/]/).some(part => /^\.env|(?:\.(?:pem|key|p12|pfx)$)|secret|credential/i.test(part));
}
