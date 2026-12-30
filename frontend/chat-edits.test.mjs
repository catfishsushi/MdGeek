import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProposal } from './src/chat-edits.ts';

const reply = (...pairs) => JSON.stringify({
  summary: 'Update note',
  edits: pairs.map(([find, replace]) => ({ find, replace })),
});

test('questions stay plain text', () => {
  assert.equal(parseProposal('note', 'Here is the answer.'), undefined);
});

test('uses original positions and preserves unrelated text and trailing newline', () => {
  const source = 'A\n\n**keep**\nB\n';
  const answer = reply(['B', '$1'], ['A', 'B']);
  const proposal = parseProposal(source, '```json\n' + answer + '\n```');
  assert.equal(proposal.next, 'B\n\n**keep**\n$1\n');
  assert.equal(proposal.source, source);
});

test('supports empty pages and deletions', () => {
  assert.equal(parseProposal('', reply(['', '# Title'])).next, '# Title');
  assert.equal(parseProposal('old text', reply(['old ', ''])).next, 'text');
});

test('rejects ambiguous, missing, overlapping or malformed edits as a group', () => {
  for (const answer of [
    reply(['a', 'x']), reply(['', 'x']), reply(['abc', 'x'], ['missing', 'y']),
    reply(['abc', 'x'], ['bc', 'y']), reply(['abc', 1]), '{"edits":[',
  ]) assert.throws(() => parseProposal('abca', answer));
});
