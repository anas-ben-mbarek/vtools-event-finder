import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { getEvent, readFilters, searchEvents } from './events.mjs';

const assets = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['public/styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/export.mjs': ['public/export.mjs', 'text/javascript; charset=utf-8'],
  '/bootstrap.css': ['node_modules/bootstrap/dist/css/bootstrap.min.css', 'text/css; charset=utf-8'],
};

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function serveEventData(response, load, isDetail) {
  const client = new AbortController();
  response.once('close', () => client.abort());
  try {
    const data = await load(client.signal);
    if (client.signal.aborted) return;
    if (!data) return json(response, 404, { error: 'This event could not be found in IEEE vTools.' });
    return json(response, 200, data);
  } catch (error) {
    if (client.signal.aborted) return;
    console.error('vTools request failed:', error.message);
    if (error.name === 'TimeoutError') {
      const message = isDetail ? 'Try opening the event again.' : 'Try adding a date or using a narrower term.';
      return json(response, 504, { error: `IEEE vTools took too long to respond. ${message}` });
    }
    const message = isDetail ? 'IEEE vTools could not load this event. Try again.' : 'IEEE vTools could not return results. Try searching again.';
    return json(response, 502, { error: message });
  }
}

export function createApp(fetchUpstream = fetch) {
  return createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return json(response, 405, { error: 'This endpoint only accepts GET requests.' });
    }
    const url = URL.parse(request.url, 'http://localhost');
    if (!url) return json(response, 400, { error: 'Invalid request URL.' });
    if (url.pathname === '/api/events') {
      const filters = readFilters(url.searchParams);
      if (filters.error) return json(response, 400, { error: filters.error });
      return serveEventData(response, signal => searchEvents(filters, fetchUpstream, signal), false);
    }
    if (url.pathname.startsWith('/api/events/')) {
      const id = url.pathname.slice('/api/events/'.length);
      if (!/^[1-9]\d{0,14}$/.test(id)) return json(response, 400, { error: 'Invalid event ID.' });
      return serveEventData(response, signal => getEvent(id, fetchUpstream, signal), true);
    }
    const asset = Object.hasOwn(assets, url.pathname) ? assets[url.pathname] : null;
    if (!asset) return json(response, 404, { error: 'Page not found.' });
    try {
      const [file, type] = asset;
      const body = await readFile(new URL(file, import.meta.url));
      response.writeHead(200, { 'Content-Type': type });
      response.end(body);
    } catch (error) {
      console.error('Could not serve file:', error.message);
      json(response, 500, { error: 'Could not load the requested file.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, '127.0.0.1', () => console.log(`vTools Event Finder is running at http://127.0.0.1:${port}`));
}
