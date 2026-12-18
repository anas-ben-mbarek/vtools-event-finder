import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectEventDetails } from '../public/export.mjs';

test('export uses the current page and loads details once for each result across all pages', async () => {
  const requested = [];
  const row = id => ({ id, url: `https://events.vtools.ieee.org/m/${id}` });
  const result = await collectEventDetails(
    { page: 2, totalPages: 3, events: [row('2'), row('3')] },
    async page => {
      requested.push(page);
      return { page, totalPages: 3, events: page === 1 ? [row('1'), row('2')] : [row('4')] };
    },
    async id => ({ id, description: `Details for ${id}` }),
  );
  assert.deepEqual(requested, [1, 3]);
  assert.deepEqual(result.map(event => [event.id, event.description, event.url]), ['1', '2', '3', '4']
    .map(id => [id, `Details for ${id}`, row(id).url]));
});

test('export checks later pagination metadata and fails if details are unavailable', async () => {
  const pages = [];
  await assert.rejects(() => collectEventDetails(
    { page: 1, totalPages: 2, events: [{ id: '1' }] },
    async page => {
      pages.push(page);
      return { page, totalPages: 3, events: [{ id: String(page) }] };
    },
    async id => {
      if (id === '3') throw new Error('Missing details');
      return { id };
    },
  ), /Missing details/);
  assert.deepEqual(pages, [2, 3]);
});
