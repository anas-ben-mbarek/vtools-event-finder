import { parse, parseFragment } from 'parse5';

const origin = 'https://events.vtools.ieee.org';
const pageSize = 30;
const zone = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Tunis', year: 'numeric', month: 'numeric', day: 'numeric', era: 'short',
});
const listPath = '/RST/events/api/public/v8/events/list';
const dayMilliseconds = 86_400_000;

export function readFilters(params) {
  const get = key => params.get(key)?.trim() ?? '';
  const date = get('date');
  const ou = get('ou').toUpperCase();
  const q = get('q');
  const page = Number(get('page') || '1');
  if (!date && !ou && !q) return { error: 'Enter at least one filter to search for events.' };
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 4) === '0000' ||
    !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
    return { error: 'Enter a valid event date.' };
  }
  if (ou && !/^[A-Z0-9]{2,24}$/.test(ou)) return { error: 'Use only letters and numbers in the OU code.' };
  if (q.length > 160) return { error: 'Keep the search term to 160 characters or fewer.' };
  if (!Number.isSafeInteger(page) || page < 1) return { error: 'Enter a valid page number.' };
  return { date, ou, q, page };
}

function startOfTunisDate(utcMidnight) {
  const utc = new Date(utcMidnight);
  const target = utc.getUTCFullYear() * 10_000 + (utc.getUTCMonth() + 1) * 100 + utc.getUTCDate();
  let lower = utcMidnight - dayMilliseconds;
  let upper = utcMidnight + dayMilliseconds;
  // Find the first instant on the calendar date, even if a clock change skipped midnight.
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    const parts = Object.fromEntries(zone.formatToParts(middle).map(({ type, value }) => [type, value]));
    const local = parts.era === 'BC' ? 0 : Number(parts.year) * 10_000 + Number(parts.month) * 100 + Number(parts.day);
    if (local < target) lower = middle + 1;
    else upper = middle;
  }
  return lower;
}

function upstreamUrl({ date, ou, q, page }) {
  const useSearch = Boolean(ou || q);
  const url = new URL(useSearch ? '/events/search/advanced' : listPath, origin);
  const params = url.searchParams;
  params.set('page', page);
  if (useSearch) {
    params.set('sub', 'true');
    params.set('store_values', 'true');
    params.set('per_page', pageSize);
    params.set('order', date ? 'start_time' : 'start_time desc');
    if (ou) params.set('meeting[ou_spoid]', ou);
    if (q) params.set('search', q);
  } else {
    params.set('limit', pageSize);
    params.set('sort', 'start-time');
  }
  if (date) {
    const start = new Date(startOfTunisDate(Date.parse(date))).toISOString();
    if (useSearch) params.set('meeting_after', start);
    else params.set('span', `${start}~`);
  }
  return url;
}

function urlFor(id) {
  return `${origin}/m/${id}`;
}

const eventHosts = event => [event['primary-host'], ...(event.cohosts ?? [])].filter(Boolean);

function fromApi(body, page) {
  const totalPages = body.meta?.paging?.total_pages;
  if (!Array.isArray(body.data) || !Number.isInteger(totalPages) || totalPages < 0) {
    throw new Error('Unexpected vTools API response');
  }
  const events = body.data.map(({ id, attributes: event }) => {
    if (!/^\d+$/.test(id) || !event) throw new Error('Unexpected event record');
    const hosts = eventHosts(event).map(host => host.spoid).filter(Boolean);
    return {
      id: String(id), title: event.title?.trim() || 'Untitled event', start: event['start-time'] ?? '',
      hosts: [...new Set(hosts)], location: event.city || (event.virtual || event['location-type'] === 'virtual' ? 'Online' : ''),
      url: urlFor(id),
    };
  });
  return { events, page, totalPages };
}

function* descendants(node) {
  for (const child of node.childNodes ?? []) {
    yield child;
    yield* descendants(child);
  }
}

const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const content = node => [...descendants(node)].filter(child => child.nodeName === '#text')
  .map(child => child.value).join('').replace(/\s+/g, ' ').trim();

function fromSearch(html, page) {
  const document = parse(html);
  const nodes = [...descendants(document)];
  const table = nodes.find(node => node.tagName === 'table' && attr(node, 'id') === 'list');
  if (!table) {
    const empty = nodes.some(node => attr(node, 'role') === 'alert' && /^No records found\.?$/i.test(content(node)));
    if (empty) return { events: [], page, totalPages: 0 };
    throw new Error('Unexpected vTools search results page');
  }
  const rows = [...descendants(table)].filter(node => node.tagName === 'tr' && node.childNodes.some(cell => cell.tagName === 'td'));
  const events = rows.map(row => {
    const cells = row.childNodes.filter(cell => cell.tagName === 'td');
    const link = [...descendants(cells[0])].find(node => /^\/m\/\d+$/.test(attr(node, 'href') ?? ''));
    if (!link || cells.length < 5) throw new Error('Unexpected vTools search result');
    const id = attr(link, 'href').split('/').at(-1);
    const title = content(link);
    const date = Date.parse(content(cells[1]));
    return {
      id, title, start: Number.isFinite(date) ? new Date(date).toISOString() : '',
      hosts: content(cells[2]).split(/,\s*/).filter(Boolean),
      location: content(cells[3]) || (content(cells[4]) === 'Yes' ? 'Online' : ''),
      url: urlFor(id),
    };
  });
  const count = content(document).match(/Displaying\s+events\s+\d[\d,]*\s*[-–]\s*\d[\d,]*\s+of\s+([\d,]+)\s+in\s+total/i);
  const hasNext = nodes.some(node => node.tagName === 'a' && attr(node, 'rel')?.split(/\s+/).includes('next'));
  const totalPages = count ? Math.ceil(Number(count[1].replaceAll(',', '')) / pageSize) : page + Number(hasNext);
  return { events, page, totalPages };
}

async function getUpstream(url, fetchUpstream, clientSignal) {
  const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(70_000)]);
  const response = await fetchUpstream(url, { signal, redirect: 'error' });
  if (!response.ok) throw new Error(`vTools responded with HTTP ${response.status}`);
  return response;
}

export async function searchEvents(filters, fetchUpstream, clientSignal) {
  const url = upstreamUrl(filters);
  const response = await getUpstream(url, fetchUpstream, clientSignal);
  if (url.pathname === listPath) return fromApi(await response.json(), filters.page);
  return fromSearch(await response.text(), filters.page);
}

const hiddenTags = new Set(['script', 'style', 'template', 'iframe', 'noscript']);
const blockTags = new Set(['p', 'div', 'section', 'blockquote', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function readableText(node) {
  if (node.nodeName === '#text') return node.value.replace(/\s+/g, ' ');
  if (hiddenTags.has(node.tagName)) return '';
  if (node.tagName === 'br') return '\n';
  const text = (node.childNodes ?? []).map(readableText).join('');
  if (node.tagName === 'li') return `\n• ${text}\n`;
  return blockTags.has(node.tagName) ? `\n\n${text}\n\n` : text;
}

function plainText(html) {
  if (typeof html !== 'string' || !html.trim()) return '';
  return readableText(parseFragment(html)).replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function eventLocation(event) {
  const address = [event.building, event['room-number'], event.address1, event.address2, event.city, event['postal-code']]
    .map(value => value?.trim()).filter(Boolean);
  if (event['location-type'] === 'hybrid') return ['Online and in person', ...address].join(' · ');
  if (event['location-type'] === 'virtual' || (!address.length && event.virtual)) return 'Online';
  return address.join(', ');
}

export async function getEvent(id, fetchUpstream, clientSignal) {
  const url = new URL(listPath, origin);
  url.search = new URLSearchParams({ id, published: 'true', include: 'speakers' });
  const response = await getUpstream(url, fetchUpstream, clientSignal);
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error('Unexpected vTools event details response');
  if (!data.length) return null;
  const event = data.find(record => String(record.id) === id)?.attributes;
  if (!event) throw new Error('Unexpected vTools event record');
  return {
    id,
    title: event.title?.trim() || 'Untitled event',
    start: event['start-time'] ?? '',
    end: event['end-time'] ?? '',
    hosts: eventHosts(event).map(({ name, spoid }) => name && spoid ? `${name} (${spoid})` : name || spoid).filter(Boolean),
    location: eventLocation(event),
    cancelled: event.cancelled === true,
    description: plainText(event.description),
    agenda: plainText(event.agenda),
    speakers: (event.speakers ?? []).map(speaker => ({
      name: [speaker.first_name, speaker.last_name].filter(Boolean).join(' ') || speaker.display_name || '',
      organization: speaker.organization || '',
      topic: plainText(speaker.topic),
    })).filter(speaker => speaker.name),
  };
}
