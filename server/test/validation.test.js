import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventSchema, messageSchema, safeCsvCell } from '../lib/validation.js';
import { createSlug } from '../lib/slug.js';

test('event and message input validators trim and enforce limits', () => {
  const event = eventSchema.parse({ title: '  Wedding  ', coupleNames: '  A & B ', description: ' Welcome ' });
  assert.equal(event.title, 'Wedding');
  assert.equal(event.coupleNames, 'A & B');
  assert.equal(messageSchema.safeParse({ name: '   ', message: 'Hi' }).success, false);
  assert.equal(messageSchema.safeParse({ name: 'Guest', relationship: 'Stranger', message: 'Hi' }).success, false);
  assert.equal(messageSchema.parse({ name: ' Guest ', message: ' Wish ' }).name, 'Guest');
});

test('event slug is URL safe and distinct; CSV guards spreadsheet formulas', () => {
  const first = createSlug('Rādhā & Krishna');
  const second = createSlug('Rādhā & Krishna');
  assert.match(first, /^radha-krishna-[a-f0-9]{10}$/);
  assert.notEqual(first, second);
  assert.equal(safeCsvCell('=2+2'), `"'=2+2"`);
  assert.equal(safeCsvCell('She said "yes"'), `"She said ""yes"""`);
});
