export async function collectEventDetails(current, loadPage, loadEvent, report = () => {}) {
  const matches = new Map();
  let totalPages = current.totalPages;
  for (let page = 1; page <= totalPages; page += 1) {
    const result = page === current.page ? current : await loadPage(page);
    totalPages = Math.max(totalPages, result.totalPages);
    for (const event of result.events) matches.set(event.id, event);
    report(`Collecting matches · page ${page} of ${totalPages}`);
  }

  const summaries = [...matches.values()];
  const events = [];
  const batchSize = 4;
  for (let offset = 0; offset < summaries.length; offset += batchSize) {
    report(`Loading event details · ${events.length} of ${summaries.length}`);
    const batch = summaries.slice(offset, offset + batchSize);
    const details = await Promise.all(batch.map(async ({ id, url }) => ({ ...await loadEvent(id), url })));
    events.push(...details);
  }
  return events;
}
