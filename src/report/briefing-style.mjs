import { reportThemeCss } from './report-theme.mjs';
export const briefingCss = String.raw`
${reportThemeCss}
:root{--ink:var(--fg);--forest:var(--primary);--paper:var(--bg);--page:var(--surface);--line:var(--rule);--acid:var(--info-bg);--rust:var(--fail);--peach:var(--fail-bg);--amber:var(--warn)}
*{box-sizing:border-box}
html{scroll-padding-top:1rem}
body{margin:0;color:var(--ink);background:var(--paper);font:15px/1.65 var(--font-sans);font-variant-numeric:tabular-nums;word-break:keep-all;overflow-wrap:anywhere}
a{color:var(--primary);text-underline-offset:.23em;font-weight:700}
:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
.wrap{max-width:76rem;margin:auto;padding-inline:clamp(1rem,5vw,4rem)}
.mast{background:var(--surface);color:var(--fg);border-bottom:1px solid var(--rule-strong)}
.utility{display:flex;align-items:center;justify-content:space-between;gap:.8rem;flex-wrap:wrap;padding-block:1.1rem;border-bottom:1px solid var(--rule)}
.brand{display:flex;align-items:center;gap:.65rem;letter-spacing:-.04em;font-size:1.3rem;font-weight:700}
.mark{display:none}
.skip{position:absolute;z-index:2;top:.5rem;left:.5rem;transform:translateY(-180%);padding:.65rem 1rem;background:var(--primary);color:var(--primary-fg)}
.skip:focus{transform:none}
.tag{font-weight:800;display:inline-block;padding:.16rem .6rem;border-radius:2px;font-size:.83rem}
.sample{background:var(--warn-bg);color:var(--warn)}.private{background:var(--info-bg);color:var(--info)}
.hero{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(15rem,.6fr);align-items:end;gap:2.1rem;padding-block:clamp(1.8rem,5vw,4rem)}
.eyebrow,.step{font-size:.77rem;letter-spacing:.13em;font-weight:850;text-transform:uppercase}
.eyebrow{color:var(--muted);margin:0 0 .7rem}
h1{font:500 clamp(2.15rem,5vw,4.2rem)/1.08 var(--font-display);margin:0;letter-spacing:-.04em;font-synthesis:none}
.dek{font-size:clamp(1rem,2vw,1.22rem);margin:1rem 0 0;max-width:39ch;color:var(--muted)}
.scope{margin:0;padding:1.05rem 1.2rem;border:1px solid var(--rule);background:var(--surface-2);border-radius:2px;display:grid;gap:.6rem}
.scope dt{color:var(--muted);font-size:.82rem}.scope dd{margin:0;font-weight:750}
main{padding-block:1.25rem 3rem}
.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.7rem;padding:0;margin:0 0 1.75rem;list-style:none}
.metric{background:var(--page);border:1px solid var(--line);border-radius:2px;padding:1rem;display:grid;align-content:start;gap:.15rem}
.metric strong{display:block;font-size:clamp(1.75rem,4vw,2.8rem);line-height:1;letter-spacing:-.065em;font-variant-numeric:tabular-nums}
.metric span{font-weight:800}.metric small{font-size:.86rem;color:var(--muted)}
.metric--fix{border-top:3px solid var(--fail)}.metric--check{border-top:3px solid var(--warn)}.metric--scope{border-top:3px solid var(--info)}
.decision-grid{display:grid;grid-template-columns:minmax(0,1.48fr) minmax(0,.7fr);gap:1rem;align-items:start;margin-bottom:2rem}
.panel{min-width:0;background:var(--page);border:1px solid var(--line);border-radius:2px;padding:clamp(.9rem,2.5vw,1.45rem)}
.section-cap{margin:0;color:var(--muted);font-weight:850;font-size:.77rem;letter-spacing:.09em}
h2{font:500 clamp(1.4rem,2.5vw,1.9rem)/1.2 var(--font-display);letter-spacing:-.025em;margin:.2rem 0 .5rem;font-synthesis:none}
.panel p{margin:.4rem 0 .75rem}.sub{color:var(--muted);font-size:.94rem}
.priorities,.verify-list{padding:0;margin:.6rem 0 0;list-style:none}
.priorities li,.verify-list li{border-top:1px solid var(--line);padding:.72rem 0}
.priorities li{display:grid;grid-template-columns:2.45rem minmax(0,1fr);gap:.7rem}
.num{width:2.22rem;height:2.22rem;display:grid;place-items:center;background:var(--accent-soft);color:var(--primary);border-radius:2px;font-weight:850;font-variant-numeric:tabular-nums}
.priorities h3,.verify-list h3{font-size:1.04rem;line-height:1.4;margin:0}
.priorities p,.verify-list p{color:var(--muted);font-size:.92rem;margin:.22rem 0 0}
.priority{margin-top:.32rem;background:var(--peach);color:var(--rust)}
.priority.p0{background:var(--fail-bg);color:var(--fail)}.priority.p2{background:var(--info-bg);color:var(--info)}
.coverage-note{padding:.65rem .8rem;background:var(--warn-bg);color:var(--warn);border-left:3px solid var(--warn)}
.print-edition{display:none}.proof{border-top:1px solid var(--rule-strong);padding-top:1.35rem}
details{border:1px solid var(--line);background:var(--page);border-radius:2px;margin:.55rem 0;padding:.7rem .9rem;max-width:100%}
details[open]{border-left:3px solid var(--primary)}details.alert[open]{border-left-color:var(--fail)}
summary{cursor:pointer;min-height:2.75rem;align-content:center;font-weight:800}
summary .total{font-size:.82rem;color:var(--muted);font-weight:700;margin-left:.45rem}
details dl{margin:.55rem 0}.facts dt{font-size:.83rem;color:var(--muted);font-weight:750}.facts dd{margin:0 0 .4rem}
.proof-list{margin:0;padding-left:1.25rem}.proof-list li{border-top:1px solid var(--line);padding:.45rem 0}
details:target{outline:2px solid var(--ring);outline-offset:3px}
figure{margin:.5rem 0}.evidence-img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:2px}
figcaption,footer{color:var(--muted);font-size:.86rem}footer{border-top:1px solid var(--line);padding-block:1rem 1.8rem}
@media(max-width:700px){.hero,.decision-grid{grid-template-columns:1fr;gap:.75rem}.hero{padding-block:1.5rem}.mast .scope{display:flex;flex-wrap:wrap;gap:.9rem 1.2rem}.scope div{flex:1 0 7rem}.metrics{gap:.42rem}.metric{padding:.58rem}.metric small{display:none}.metric span{font-size:.84rem}.priorities h3{font-size:1rem}}
@media print{@page{margin:12mm;size:A4}html,body{background:white;font-size:10pt}.wrap{max-width:none;padding-inline:0}.mast{border-bottom:2pt solid var(--rule-strong);print-color-adjust:exact;-webkit-print-color-adjust:exact;padding-inline:4mm;border-radius:2mm}.utility{padding-block:2mm}.hero{padding-block:4mm;grid-template-columns:1.2fr .8fr;gap:4mm}.scope{padding:2mm}.brand{font-size:10.5pt}h1{font-size:27pt}.dek{font-size:10.5pt;margin-top:2mm}.metrics{margin-bottom:4mm}.metric{padding:2.8mm}.metric strong{font-size:20pt}.decision-grid{gap:3mm;grid-template-columns:1.27fr .73fr;margin-bottom:4mm}.panel{padding:3mm}.panel p{margin-bottom:1.5mm}.priorities li,.verify-list li{padding-block:2mm}.proof{padding-top:3mm}.proof.has-confirmed{break-before:page}.print-edition{display:block;font-size:9pt;color:var(--muted);margin:0 0 4mm;font-weight:750}details{padding:1.5mm 2.5mm;margin-block:2mm}details:not([open]){display:none}summary{min-height:0}.proof details dl{font-size:9pt;line-height:1.35;margin:1.4mm 0}.proof .facts,.proof-list dl{display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:2.5mm;row-gap:1mm;align-items:baseline}.proof details dd{margin:0}.proof-list li{padding:.9mm 0}.proof figure{margin:1mm 0}.proof figure img{max-height:28mm;object-fit:contain}.metric,.panel,figure,.proof-list li{break-inside:avoid}h2,h3,summary{break-after:avoid}.skip{display:none}footer{padding-block:2mm}}
`;
