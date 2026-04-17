import test from 'node:test';
import assert from 'node:assert/strict';
import { matchQuoteToTranscript } from '../transcript-match.ts';

const segments = [
  { id: 1, start: 0, end: 5, text: 'Alice said we should ship on Friday.' },
  { id: 2, start: 5, end: 10, text: 'Bob agreed and volunteered to write the spec.' },
  { id: 3, start: 10, end: 15, text: 'We are concerned about vendor readiness.' },
];

test('exact quote inside window', () => {
  const r = matchQuoteToTranscript(
    'Alice said we should ship on Friday',
    segments,
    2.5,
  );
  assert.equal(r.confidence, 'exact');
  assert.equal(r.segmentId, 1);
});

test('fuzzy quote with light paraphrase', () => {
  const r = matchQuoteToTranscript(
    'Bob volunteered to write spec',
    segments,
  );
  assert.ok(['fuzzy', 'approximate'].includes(r.confidence));
  assert.equal(r.segmentId, 2);
});

test('no match for unrelated quote', () => {
  const r = matchQuoteToTranscript(
    'This is a completely unrelated sentence about databases',
    segments,
  );
  assert.equal(r.confidence, 'none');
});

test('empty inputs', () => {
  assert.equal(matchQuoteToTranscript('', segments).confidence, 'none');
  assert.equal(matchQuoteToTranscript('anything', []).confidence, 'none');
});

test('timestamp hint outside data range falls back to full search', () => {
  const r = matchQuoteToTranscript(
    'vendor readiness',
    segments,
    999,
  );
  assert.ok(['fuzzy', 'approximate'].includes(r.confidence));
  assert.equal(r.segmentId, 3);
});
