// @optbrew-chrome
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { verifyJourneys } from '../src/conversion/journey.mjs';
import { withLoopbackChrome } from './helpers/loopback-chrome.mjs';

const frame = content => '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main>' +
  content + '</main></html>';
const stage = (id, content) => '<section id="' + id + '">' + content + '</section>';
const form = (intent, action) => '<form action="' + action + '"><label>Service<select id="intent">' +
  (intent ? '<option selected>visit</option>' : '<option selected>general</option>') + '</select></label>' +
  '<label>Name <input id="blank-name" autocomplete="off"></label><button id="advance">Confirm fixture</button></form>';
const confirmation = '<h1 id="confirmed">Fixture confirmed</h1>';
const routes = {
  '/service-a': stage('entry', '<a id="advance" href="/service-a/form?intent=visit">Discuss a visit</a>'),
  '/service-a/form': url => stage('form', form(url.searchParams.get('intent') === 'visit', '/service-a/end')),
  '/service-a/end': confirmation,
  '/service-b': stage('entry', '<button id="advance">Discuss a visit</button>') +
    '<script>document.querySelector("#advance").onclick=()=>{document.querySelector("main").innerHTML=' +
    JSON.stringify(stage('form', form(true, '/service-b/end'))) + '}</script>',
  '/service-b/end': confirmation,
  '/shop-a': stage('entry', '<a id="advance" href="/shop-a/product">Read about the fixture product</a>'),
  '/shop-a/product': stage('product', '<a id="advance" href="/shop-a/cart">Add to fixture cart</a>'),
  '/shop-a/cart': stage('cart', '<span id="cart-count">1</span><a id="advance" href="/shop-a/checkout">Continue to checkout</a>'),
  '/shop-a/checkout': stage('checkout', '<form action="/shop-a/end"><button id="advance">Confirm fixture only</button></form>'),
  '/shop-a/end': confirmation,
  '/shop-b': stage('entry', '<button id="advance">Open fixture product</button>') +
    '<script>const stages=' + JSON.stringify([
      stage('product', '<button id="advance">Add sample item</button>'),
      stage('cart', '<span id="cart-count">1</span><button id="advance">Checkout</button>'),
      stage('checkout', '<button id="advance">Confirm fixture only</button>'),
      confirmation,
    ]) + ';document.querySelector("main").onclick=e=>{if(e.target.id==="advance")e.currentTarget.innerHTML=stages.shift()}</script>',
};

test('two independent service and two shop implementations pass synthetic browser journeys', { timeout: 50_000 }, async () => {
  const calls = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const handler = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : null;
    calls.push(request.method);
    if (request.method !== 'GET' || !handler) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(frame(typeof handler === 'function' ? handler(url) : handler));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const environment = { origin, kind: 'synthetic' };
  try {
    await withLoopbackChrome(origin, async chrome => {
      const trace = {};
      const event = (step, ok) => ({ step, status: ok ? 'confirmed' : 'blocked', origin });
      const click = async () => {
        await chrome.inspect('document.querySelector("#advance").click()');
      };
      for (const width of [320, 390]) {
        await chrome.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: true });
        for (const name of ['service-a', 'service-b']) {
          const observations = [];
          await chrome.open('/' + name, '#entry');
          observations.push(event('entry', await chrome.inspect('document.documentElement.scrollWidth <= innerWidth')));
          await chrome.key('Tab', 'Tab', 9);
          observations.push(event('action_keyboard', await chrome.inspect('document.activeElement.id === "advance"')));
          await chrome.key('Enter', 'Enter', 13);
          await chrome.waitFor('Boolean(document.querySelector("#form"))');
          observations.push(event('intent_preserved',
            await chrome.inspect('document.querySelector("#intent").value === "visit" && !document.querySelector("#blank-name").value')));
          await click();
          await chrome.waitFor('Boolean(document.querySelector("#confirmed"))');
          observations.push(event('fixture_confirmation', true));
          assert.equal(verifyJourneys({ environment, profile: 'service', traces: { service: observations } }).status, 'verified', name);
          trace.service = observations;
        }
        for (const name of ['shop-a', 'shop-b']) {
          const observations = [];
          await chrome.open('/' + name, '#entry');
          observations.push(event('entry', await chrome.inspect('document.documentElement.scrollWidth <= innerWidth')));
          await click();
          await chrome.waitFor('Boolean(document.querySelector("#product"))');
          observations.push(event('product_opened', true));
          await click();
          await chrome.waitFor('Boolean(document.querySelector("#cart"))');
          observations.push(event('cart_present', await chrome.inspect('document.querySelector("#cart-count").textContent === "1"')));
          await click();
          await chrome.waitFor('Boolean(document.querySelector("#checkout"))');
          await chrome.inspect('document.querySelector("#advance").focus()');
          observations.push(event('checkout_accessible', await chrome.inspect('document.activeElement.id === "advance"')));
          await chrome.key('Enter', 'Enter', 13);
          await chrome.waitFor('Boolean(document.querySelector("#confirmed"))');
          observations.push(event('fixture_confirmation', true));
          assert.equal(verifyJourneys({ environment, profile: 'shop', traces: { shop: observations } }).status, 'verified', name);
          trace.shop = observations;
        }
      }
      assert.deepEqual(chrome.blocked, []);
      assert.equal(verifyJourneys({ environment, profile: 'hybrid', traces: trace }).status, 'verified');
    });
    assert.ok(calls.length >= 12);
    assert.ok(calls.every(method => method === 'GET'));
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
});
