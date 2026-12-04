import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidPlayerTag, normalizePlayerTag } from '../src/tag.js';
import { InvalidTagError } from '../src/errors.js';

test('normalizes valid tags (adds #, uppercases, trims)', () => {
  assert.equal(normalizePlayerTag('2PP'), '#2PP');
  assert.equal(normalizePlayerTag('#2pp'), '#2PP');
  assert.equal(normalizePlayerTag('  y9q2grjc  '), '#Y9Q2GRJC');
  assert.equal(normalizePlayerTag('#0289PYLQGRJCUV'), '#0289PYLQGRJCUV');
});

test('converts mistyped letter O into digit 0', () => {
  assert.equal(normalizePlayerTag('#O2PP'), '#02PP');
  assert.equal(normalizePlayerTag('oq9'), '#0Q9');
});

test('rejects invalid tags with InvalidTagError', () => {
  const invalidInputs = [
    '',
    '   ',
    '#',
    '#2P', // fewer than 3 characters
    '#1PP', // 1 is not in 0289PYLQGRJCUV
    '#ABC', // A, B, C are invalid
    '##2PP',
    '#2 PP',
    '#2PP!',
    '#0289PYLQGRJCUV0289', // longer than 15 chars
    null,
    undefined,
    12345,
    {},
  ];

  for (const input of invalidInputs) {
    assert.throws(() => normalizePlayerTag(input), InvalidTagError, `expected rejection for ${String(input)}`);
    assert.equal(isValidPlayerTag(input), false);
  }
});

test('isValidPlayerTag returns true for valid inputs', () => {
  assert.equal(isValidPlayerTag('2PP'), true);
  assert.equal(isValidPlayerTag('#O2PP'), true);
});
