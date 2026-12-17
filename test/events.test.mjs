import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server.mjs';

async function request(t, query, upstream, route = '/api/events') {
  const calls = [];
  const server = createApp(async (url, options) => {
    calls.push(url);
    return upstream(url, options);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}?${query}`);
  return { status: response.status, body: await response.json(), calls };
}

test('blank filters never reach IEEE', async t => {
  const result = await request(t, 'q=%20&ou=%20');
  assert.equal(result.status, 400);
  assert.match(result.body.error, /enter at least one/i);
  assert.equal(result.calls.length, 0);
});

test('invalid date, OU and page are rejected before fetching', async t => {
  for (const query of ['date=2026-02-30', 'ou=STB%2F64309', 'q=ai&page=0']) {
    const result = await request(t, query);
    assert.equal(result.status, 400);
    assert.equal(result.calls.length, 0);
  }
});

test('date-only search uses a Tunis midnight lower bound and returns pagination', async t => {
  const result = await request(t, 'date=2026-09-30&page=2', async () => Response.json({
    data: [{
      id: '580988',
      attributes: {
        title: 'The Agentic Edge',
        'start-time': '2026-09-30T18:00:00Z',
        'primary-host': { spoid: 'SBC99999' },
        cohosts: [{ spoid: 'SBC99105A' }],
        'location-type': 'virtual',
        'contact-email': 'example@example.com',
      },
    }],
    meta: { paging: { page: 2, total_pages: 3 } },
  }));
  const url = result.calls[0];
  assert.equal(url.pathname, '/RST/events/api/public/v8/events/list');
  assert.equal(url.searchParams.get('span'), '2026-09-29T23:00:00.000Z~');
  assert.equal(url.searchParams.get('page'), '2');
  assert.equal(url.searchParams.get('sort'), 'start-time');
  assert.equal(result.body.totalPages, 3);
  assert.deepEqual(result.body.events[0], {
    id: '580988', title: 'The Agentic Edge', start: '2026-09-30T18:00:00Z',
    hosts: ['SBC99999', 'SBC99105A'], location: 'Online',
    url: 'https://events.vtools.ieee.org/m/580988',
  });
});

test('OU and keyword search pass normalized filters and extract only the results table', async t => {
  const result = await request(t, 'ou=%20sbc99999&q=Agentic%20Edge&date=2026-09-30', async () => new Response(`
    <a href="/m/123">Navigation</a>
    <div>Displaying events 1 - 1 of 1 in total</div>
    <table id="list"><tbody><tr>
      <td><a href="/m/580988">The Agentic Edge &amp; AI</a></td>
      <td>30 Sep 2026 06:00 PM UTC</td><td>SBC99999, SBC99105A</td>
      <td>Sfax, Tunisia</td><td>Yes</td><td><a href="/m/580988">View</a></td>
    </tr></tbody></table>`));
  const url = result.calls[0];
  assert.equal(result.status, 200);
  assert.equal(url.pathname, '/events/search/advanced');
  assert.equal(url.searchParams.get('meeting[ou_spoid]'), 'SBC99999');
  assert.equal(url.searchParams.get('search'), 'Agentic Edge');
  assert.equal(url.searchParams.get('meeting_after'), '2026-09-29T23:00:00.000Z');
  assert.equal(url.searchParams.has('meeting_before'), false);
  assert.equal(url.searchParams.get('order'), 'start_time');
  assert.equal(result.body.events[0].title, 'The Agentic Edge & AI');
  assert.deepEqual(result.body.events[0].hosts, ['SBC99999', 'SBC99105A']);
  assert.equal(result.body.events.length, 1);
});

test('recognized empty search and upstream failures have different responses', async t => {
  const empty = await request(t, 'q=unknown', async () => new Response('<div class="alert alert-warning" role="alert">No records found.</div>'));
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.events, []);
  for (const upstream of [
    () => new Response('unavailable', { status: 503 }),
    () => new Response('<form>Unexpected page</form>'),
    () => { throw new DOMException('Timeout', 'TimeoutError'); },
  ]) {
    const failed = await request(t, 'q=anything', upstream);
    assert.ok([502, 504].includes(failed.status));
    assert.match(failed.body.error, /IEEE/);
  }
});

test('keyword-only search preserves native pagination even without dates or OU', async t => {
  const result = await request(t, 'q=Edge&page=2', async () => new Response(`
    <div>Displaying events <b>31</b> - <b>59</b> of <b>59</b> in total</div>
    <table id="list"><tr>
      <td><a href="/m/5678">Embedded Edge</a></td>
      <td>19 Jan 2025 11:00 PM UTC</td><td></td><td></td><td>Yes</td>
    </tr></table>`));
  assert.equal(result.body.totalPages, 2);
  assert.equal(result.body.page, 2);
  assert.equal(result.body.events[0].location, 'Online');
  assert.equal(result.calls[0].searchParams.has('meeting_after'), false);
});

test('OU-only search can advance via IEEE next-page links', async t => {
  const result = await request(t, 'ou=stb64309', async () => new Response(`
    <table id="list"><tr><td><a href="/m/604309">Support</a></td><td></td><td>STB64309</td>
      <td>Napoli</td><td>No</td></tr></table><a rel="next nofollow" href="?page=2">Next</a>`));
  assert.equal(result.body.totalPages, 2);
  assert.equal(result.calls[0].searchParams.has('search'), false);
});

test('a Tunis date that starts at 01:00 during a clock change gets the correct UTC lower bound', async t => {
  const result = await request(t, 'date=2005-05-01', async () => Response.json({
    data: [], meta: { paging: { total_pages: 0 } },
  }));
  assert.equal(result.calls[0].searchParams.get('span'), '2005-04-30T23:00:00.000Z~');
});

test('event details are requested by ID and return readable descriptions and host information', async t => {
  const result = await request(t, '', async () => Response.json({
    data: [{
      id: '580988',
      attributes: {
        title: 'The Agentic Edge',
        description: '<p>AI &amp; devices</p><script>ignore this</script><p>Second paragraph.</p>',
        agenda: '<p>Demo</p>',
        'start-time': '2026-09-30T18:00:00Z',
        'end-time': '2026-09-30T19:00:00Z',
        'primary-host': { name: 'FSS Computer Society', spoid: 'SBC99999' },
        cohosts: [{ spoid: 'SBC99105A' }],
        'location-type': 'virtual',
      },
    }],
  }), '/api/events/580988');
  assert.equal(result.status, 200);
  assert.equal(result.calls[0].searchParams.get('id'), '580988');
  assert.equal(result.body.description, 'AI & devices\n\nSecond paragraph.');
  assert.equal(result.body.agenda, 'Demo');
  assert.deepEqual(result.body.hosts, ['FSS Computer Society (SBC99999)', 'SBC99105A']);
  assert.equal(result.body.location, 'Online');
});

test('missing events and malformed IDs return local errors', async t => {
  const missing = await request(t, '', async () => Response.json({ data: [] }), '/api/events/999999999');
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /event/i);
  const invalid = await request(t, '', null, '/api/events/not-an-id');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.calls.length, 0);
});

test('serves the Bootstrap app and rejects unknown routes and methods', async t => {
  const server = createApp();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [path, contentType] of [['/', 'text/html'], ['/bootstrap.css', 'text/css'], ['/app.js', 'text/javascript']]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(contentType));
    await response.text();
  }
  assert.equal((await fetch(base + '/package.json')).status, 404);
  assert.equal((await fetch(base + '/api/events', { method: 'POST' })).status, 405);
});
