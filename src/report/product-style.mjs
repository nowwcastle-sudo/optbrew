import { reportThemeCss } from './report-theme.mjs';

// Product surfaces share the audit report's canonical tokens; only layout differs.
export const productStyleCss = reportThemeCss + String.raw`
*,*::before,*::after{box-sizing:border-box}
html{scroll-padding-top:1rem}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 var(--font-sans);word-break:keep-all;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
a{color:var(--primary);text-underline-offset:.23em;font-weight:650}
:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
header,main,footer{width:min(100% - clamp(2rem,10vw,8rem),76rem);margin-inline:auto}
header{border-bottom:1px solid var(--rule-strong);display:flex;justify-content:space-between;align-items:center;gap:.8rem 1.4rem;flex-wrap:wrap;padding-block:1.1rem}
header>a{font:700 1.3rem/1.2 var(--font-sans);letter-spacing:-.04em;color:var(--fg);text-decoration:none}
nav{display:flex;gap:.25rem 1rem;flex-wrap:wrap}
nav a{min-height:2.75rem;display:inline-flex;align-items:center}
nav a[aria-current="page"]{color:var(--fg);text-decoration-thickness:2px}
main{padding-block:clamp(1.5rem,5vw,4rem)}
h1,h2{font-family:var(--font-display);font-weight:500;line-height:1.2;letter-spacing:-.025em;text-wrap:balance;font-synthesis:none}
h1{font-size:clamp(2.15rem,5vw,4.2rem);line-height:1.08;letter-spacing:-.04em;margin:.7rem 0 1rem}
h2{font-size:clamp(1.4rem,2.5vw,1.9rem);margin:1.5rem 0 .55rem}
p{max-width:70ch}
.badge{color:var(--warn);background:var(--warn-bg);padding:.25rem .6rem;display:inline-block;border-radius:2px;font-size:.83rem;font-weight:800}
.lead{font-size:clamp(1rem,2vw,1.22rem);color:var(--muted);max-width:62ch}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:.85rem;margin:1.7rem 0}
.card{min-width:0;background:var(--surface);border:1px solid var(--rule);border-top:3px solid var(--primary);border-radius:2px;padding:1.15rem}
.card h2{font-size:1.35rem;margin:0}
.card p{color:var(--muted);margin:.6rem 0}
.action{display:inline-flex;align-items:center;min-height:2.75rem;border:1px solid var(--primary);border-radius:2px;background:var(--primary);color:var(--primary-fg);padding:.65rem 1rem;text-decoration:none;font-weight:700;margin:.4rem .55rem .4rem 0}
.secondary{background:var(--surface);color:var(--primary)}
.note{border-left:3px solid var(--primary);padding:.65rem 1rem;background:var(--accent-soft)}
.language{padding-top:2rem;margin-top:2rem;border-top:1px solid var(--rule)}
footer{border-top:1px solid var(--rule);padding:1.5rem 0;color:var(--muted);font-size:.92rem}
.skip{position:absolute;top:.5rem;left:.5rem;transform:translateY(-180%);padding:.65rem 1rem;background:var(--primary);color:var(--primary-fg);z-index:10}
.skip:focus{transform:none}
@media(max-width:600px){nav{gap:.15rem .7rem}.card{padding:.9rem}.action{margin-right:.25rem}}
@media print{body{background:var(--surface);font-size:10pt}header,footer{width:auto}main{width:auto;padding:0}nav,.action,.skip{display:none}.card{break-inside:avoid}h1,h2{break-after:avoid}}
`;
