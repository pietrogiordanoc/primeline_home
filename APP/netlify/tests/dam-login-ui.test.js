import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('one DAM sign-in form submits either email to the unified login', async () => {
  for (const email of ['admin@example.com', 'visitor@example.com']) {
    const element = (tag) => ({
      tag, nodeType: 1, children: [], attributes: {}, listeners: {}, style: {},
      classList: { remove() {} },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      focus() {}
    });
    const app = element('div');
    const requests = [];
    const context = {
      document: {
        body: element('body'), createElement: element,
        createTextNode: (text) => ({ nodeType: 3, textContent: text }),
        getElementById: () => app, addEventListener() {}
      },
      window: { addEventListener() {} },
      localStorage: { getItem: () => null, setItem() {} },
      fetch: async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push({ url, ...body });
        return { ok: body.action === 'login.request', status: body.action === 'login.request' ? 202 : 401,
          json: async () => body.action === 'login.request' ? {} : { error: 'Invalid code' } };
      }
    };
    const source = readFileSync(new URL('../../primelinedam/dam.js', import.meta.url), 'utf8')
      .replace(/\nstart\(\);\s*$/, '');
    runInNewContext(`${source}\nshowLogin();`, context);
    const nodes = (node) => [node, ...(node.children || []).flatMap(nodes)];
    let form = nodes(app).find((node) => node.tag === 'form');
    assert.equal(nodes(form).filter((node) => node.tag === 'button').length, 1);
    nodes(form).find((node) => node.attributes?.placeholder === 'Email address').value = email;
    await form.listeners.submit({ preventDefault() {} });
    form = nodes(app).find((node) => node.tag === 'form');
    nodes(form).find((node) => node.attributes?.inputmode === 'numeric').value = '123456';
    await form.listeners.submit({ preventDefault() {} });
    assert.deepEqual(requests, [
      { url: '/api/dam/access', action: 'login.request', email },
      { url: '/api/dam/access', action: 'login.verify', email, code: '123456' }
    ]);
  }
});
