import assert from 'node:assert/strict';
import { test } from 'node:test';

import { splitIntoChunks } from '../utils/chunks.ts';

test('chunks rebuild the original string and respect the size', () => {
  const value = 'x'.repeat(1000) + '{"a":1}';
  const chunks = splitIntoChunks(value, 256);
  assert.equal(chunks.join(''), value);
  assert.ok(chunks.every((c) => c.length <= 256));
  assert.equal(chunks.length, Math.ceil(value.length / 256));
});

test('a surrogate pair is never split across chunks', () => {
  const value = 'ab😀cd😀';
  const chunks = splitIntoChunks(value, 3);
  assert.equal(chunks.join(''), value);
  for (const chunk of chunks) {
    const last = chunk.charCodeAt(chunk.length - 1);
    assert.ok(!(last >= 0xd800 && last <= 0xdbff), `chunk ends mid-character: ${chunk}`);
  }
});

test('empty string is one empty chunk', () => {
  assert.deepEqual(splitIntoChunks('', 10), ['']);
});
