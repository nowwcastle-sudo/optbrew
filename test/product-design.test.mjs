import test from 'node:test';
import assert from 'node:assert/strict';
import {reportThemeCss} from '../src/report/report-theme.mjs';
import {productStyleCss} from '../src/report/product-style.mjs';
test('product surfaces use exact report theme without overriding tokens',()=>{
 assert.ok(productStyleCss.startsWith(reportThemeCss));
 const layout=productStyleCss.slice(reportThemeCss.length);
 assert.doesNotMatch(layout,/--(?:primary|fg|bg|surface|font-sans|font-display|rule|ring|warn)\s*:/);
 for(const token of ['--font-sans','--font-display','--primary','--primary-fg','--rule','--surface','--ring','--warn','--warn-bg']) assert.ok(layout.includes('var('+token+')'),token);
 assert.match(layout,/:focus-visible/);
 assert.match(layout,/min-height:2\.75rem/);
 assert.match(layout,/@media\s*\(max-width:600px\)/);
});
