import test from 'node:test';
import assert from 'node:assert/strict';
import {focusedSourceExcerpt} from '../../lib/devstudio/paris-source-discovery.mjs';

const limit = 16000;
const length = 40000;
const marker = '\n…[source excerpt omitted]…\n';
const symbol = 'REPAIR_ERROR';
function sourceAt(position) {
  return 'x'.repeat(position) + symbol + 'y'.repeat(length - position - symbol.length);
}

test('diagnostic spanning the actual head cut remains visible', () => {
  for (const position of [limit / 2 - marker.length - 3, limit / 2 - 1]) {
    const excerpt = focusedSourceExcerpt(sourceAt(position), symbol, limit);
    assert.ok(excerpt.includes(symbol), `missing anchor at ${position}`);
    assert.ok(excerpt.length <= limit);
  }
});

test('middle window does not duplicate the trailing source', () => {
  const content = sourceAt(length - limit / 2 - 1).slice(0, -1000) + 'UNIQUE_TAIL' + 'z'.repeat(989);
  const excerpt = focusedSourceExcerpt(content, symbol, limit);
  assert.ok(excerpt.includes(symbol));
  assert.equal(excerpt.split('UNIQUE_TAIL').length - 1, 1);
  assert.ok(excerpt.length <= limit);
});

test('ordinary head and tail anchors retain the compact fallback', () => {
  for (const position of [20, length - 100]) {
    const excerpt = focusedSourceExcerpt(sourceAt(position), symbol, limit);
    assert.ok(excerpt.includes(symbol));
    assert.equal(excerpt.split(marker).length, 2);
  }
});
