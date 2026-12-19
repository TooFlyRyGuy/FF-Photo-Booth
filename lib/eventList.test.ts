import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectiveIsActive, mergeSavedEventIntoList } from './eventList.ts';

const NOW = new Date('2026-11-28T12:00:00Z');
type E = { id: string; name: string; isActive: boolean; startDatetime?: string | null; endDatetime?: string | null; prompts?: unknown[]; userName?: string };

test('effectiveIsActive follows the start/end window', () => {
  assert.equal(effectiveIsActive({ isActive: true }, NOW), true);
  assert.equal(effectiveIsActive({ isActive: true, endDatetime: '2026-11-01T00:00:00Z' }, NOW), false);
  assert.equal(effectiveIsActive({ isActive: true, startDatetime: '2026-12-01T00:00:00Z' }, NOW), false);
  assert.equal(effectiveIsActive({ isActive: false }, NOW), false);
});

test('a saved event replaces its list entry and keeps list-only fields', () => {
  const list: E[] = [
    { id: 'a', name: 'A', isActive: true, userName: 'Fun', prompts: [] },
    { id: 'b', name: 'B', isActive: true, userName: 'Laelia', prompts: [] },
  ];
  const next = mergeSavedEventIntoList(list, { id: 'b', name: 'B renamed', isActive: true, prompts: [1, 2, 3] }, {}, NOW);
  assert.equal(next.length, 2);
  assert.equal(next[1].name, 'B renamed');
  assert.equal(next[1].userName, 'Laelia');
  assert.deepEqual(next[1].prompts, []);
  assert.equal(next[0], list[0]);
  assert.equal(list[1].name, 'B');
});

test('a new event goes first with extras filled in', () => {
  const list: E[] = [{ id: 'a', name: 'A', isActive: true, prompts: [] }];
  const next = mergeSavedEventIntoList(list, { id: 'n', name: 'New', isActive: true, prompts: [1] }, { userName: 'Fun' }, NOW);
  assert.deepEqual(next.map((e) => e.id), ['n', 'a']);
  assert.equal(next[0].userName, 'Fun');
  assert.deepEqual(next[0].prompts, []);
});

test('the saved event is shown inactive when outside its window', () => {
  const next = mergeSavedEventIntoList<E>([], { id: 'n', name: 'Later', isActive: true, startDatetime: '2027-01-01T00:00:00Z' }, {}, NOW);
  assert.equal(next[0].isActive, false);
});

import { sortEventsByDate } from './eventList.ts';

test('sortEventsByDate orders by event date, newest or oldest first, then name', () => {
  const list = [
    { id: 'b', name: 'Beta', date: '2026-12-10' },
    { id: 'a', name: 'Alpha', date: '2026-12-10' },
    { id: 'c', name: 'Gamma', date: '2027-01-05' },
    { id: 'd', name: 'Delta', date: '2026-11-01' },
  ];
  assert.deepEqual(sortEventsByDate(list, 'newest').map((e) => e.id), ['c', 'a', 'b', 'd']);
  assert.deepEqual(sortEventsByDate(list, 'oldest').map((e) => e.id), ['d', 'a', 'b', 'c']);
  assert.equal(list[0].id, 'b');
});

test('sortEventsByDate puts events without a date last', () => {
  const list = [
    { id: 'x', name: 'No date', date: '' },
    { id: 'y', name: 'Dated', date: '2026-12-01' },
  ];
  assert.deepEqual(sortEventsByDate(list, 'newest').map((e) => e.id), ['y', 'x']);
  assert.deepEqual(sortEventsByDate(list, 'oldest').map((e) => e.id), ['y', 'x']);
});

test('admin edit header shows the event name, and the active events list is sorted and grouped by date', () => {
  const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');
  assert.match(admin, /activeTab === 'create_event' \? 'Create New Event' : \(editingEvent\.name\?\.trim\(\) \|\| 'Edit Event'\)/);
  assert.match(admin, /sortEventsByDate<Event>\(/);
  assert.match(admin, /event\.date !== activeEvents\[index - 1\]\?\.date/);
  // The inactive section still starts collapsed and toggles open.
  assert.match(admin, /const \[showInactiveEvents, setShowInactiveEvents\] = useState\(false\)/);
  assert.match(admin, /\{showInactiveEvents && \(/);
});
