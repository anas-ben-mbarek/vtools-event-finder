const form = document.querySelector('#search-form');
const status = document.querySelector('#status');
const statusTitle = document.querySelector('#status-title');
const statusDetail = document.querySelector('#status-detail');
const list = document.querySelector('#events');
const template = document.querySelector('#event-template');
const pagination = document.querySelector('#pagination');
const previous = document.querySelector('#previous');
const next = document.querySelector('#next');
const pageLabel = document.querySelector('#page-label');
const dialog = document.querySelector('#event-details');
const detailTitle = document.querySelector('#detail-title');
const detailStatus = document.querySelector('#detail-status');
const detailContent = document.querySelector('#detail-content');
const detailRetry = document.querySelector('#detail-retry');
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Tunis',
});
const initialMessage = 'Enter at least one filter to get started.';
let activeRequest;
let activeFilters;
let currentPage = 1;
let lastPage = 1;
let detailRequest;
let selectedEvent;

function showStatus(state, title, detail = '') {
  status.dataset.state = state;
  statusTitle.textContent = title;
  statusDetail.textContent = detail;
  statusDetail.hidden = !detail;
}

function renderEvent(event) {
  const item = template.content.cloneNode(true);
  const button = item.querySelector('button');
  button.textContent = event.title;
  button.addEventListener('click', () => openEvent(event));
  const time = item.querySelector('time');
  if (event.start && Number.isFinite(Date.parse(event.start))) {
    time.dateTime = event.start;
    time.textContent = dateFormat.format(new Date(event.start));
  }
  item.querySelector('.event-meta').textContent = [event.hosts.join(', '), event.location].filter(Boolean).join(' · ');
  return item;
}

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function formattedDate(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : '';
}

function renderDetails(event) {
  detailTitle.textContent = event.title;
  detailStatus.textContent = event.cancelled ? 'This event was cancelled.' : '';
  const metadata = element('dl', '', 'detail-meta');
  const fields = [
    ['Starts', formattedDate(event.start)],
    ['Ends', formattedDate(event.end)],
    ['Location', event.location],
    ['Hosts', event.hosts.join(' · ')],
  ];
  for (const [label, value] of fields) {
    if (value) metadata.append(element('dt', label), element('dd', value));
  }
  detailContent.replaceChildren(metadata);
  const sections = [
    ['Description', [event.description]],
    ['Agenda', [event.agenda]],
    ['Speakers', event.speakers.map(speaker => [speaker.name, speaker.organization, speaker.topic].filter(Boolean).join(' · '))],
  ];
  for (const [heading, paragraphs] of sections) {
    const lines = paragraphs.filter(Boolean);
    if (!lines.length) continue;
    const section = element('section', '', 'detail-section');
    section.append(element('h3', heading), ...lines.map(line => element('p', line)));
    detailContent.append(section);
  }
  detailContent.hidden = false;
}

async function openEvent(event) {
  selectedEvent = event;
  detailRequest?.abort();
  const request = new AbortController();
  detailRequest = request;
  detailTitle.textContent = event.title;
  detailStatus.textContent = 'Loading event details…';
  detailContent.hidden = true;
  detailRetry.hidden = true;
  if (!dialog.open) dialog.showModal();
  detailTitle.focus();
  try {
    const response = await fetch(`/api/events/${encodeURIComponent(event.id)}`, { signal: request.signal });
    const body = await response.json();
    if (request.signal.aborted || !dialog.open) return;
    if (!response.ok) throw new Error(body.error);
    renderDetails(body);
  } catch (error) {
    if (request.signal.aborted || !dialog.open) return;
    detailStatus.textContent = responseError(error);
    detailRetry.hidden = false;
  }
}

dialog.addEventListener('close', () => {
  if (!dialog.open) detailRequest?.abort();
});
detailRetry.addEventListener('click', () => openEvent(selectedEvent));

function showResults({ events, page, totalPages }) {
  currentPage = page;
  lastPage = totalPages;
  list.replaceChildren(...events.map(renderEvent));
  pagination.hidden = totalPages < 2;
  previous.disabled = page <= 1;
  next.disabled = page >= totalPages;
  pageLabel.textContent = `Page ${page} of ${totalPages}`;
  if (!events.length) {
    showStatus('empty', 'No events found.', 'Try a different date, OU code, or search term.');
    return;
  }
  showStatus('results', `${events.length} ${events.length === 1 ? 'event' : 'events'}${totalPages > 1 ? ' on this page' : ''}`);
}

async function search(page) {
  const params = new URLSearchParams(activeFilters);
  params.set('page', page);
  activeRequest?.abort();
  const request = new AbortController();
  activeRequest = request;
  previous.disabled = true;
  next.disabled = true;
  showStatus('loading', 'Searching IEEE vTools…', 'Broad keyword searches can take a moment.');
  try {
    const response = await fetch(`/api/events?${params}`, { signal: request.signal });
    const body = await response.json();
    if (request.signal.aborted) return;
    if (!response.ok) throw new Error(body.error);
    showResults(body);
  } catch (error) {
    if (request.signal.aborted) return;
    showStatus('error', responseError(error));
    previous.disabled = currentPage <= 1;
    next.disabled = currentPage >= lastPage;
  }
}

function responseError(error) {
  return error instanceof TypeError || error instanceof SyntaxError
    ? 'Could not reach the search server. Check that it is running and try again.'
    : error.message;
}

function resetResults() {
  activeRequest?.abort();
  list.replaceChildren();
  pagination.hidden = true;
  currentPage = 1;
  lastPage = 1;
}

form.addEventListener('submit', event => {
  event.preventDefault();
  resetResults();
  activeFilters = [...new FormData(form)].map(([key, value]) => [key, value.trim()]).filter(([, value]) => value);
  if (!activeFilters.length) {
    showStatus('error', 'Enter at least one filter to search for events.');
    return;
  }
  search(1);
});

form.addEventListener('reset', () => {
  resetResults();
  showStatus('empty', initialMessage);
});

previous.addEventListener('click', () => search(currentPage - 1));
next.addEventListener('click', () => search(currentPage + 1));
