import assert from 'node:assert/strict';
import test from 'node:test';
import type { KnowledgeTargetDto } from '@/types/research-space';
import { knowledgeHref } from './knowledge-link';

function target(clickable: boolean, href: string | null): KnowledgeTargetDto {
  return {
    type: 'technology', key: 'systems', label: 'Systems', definition: '', clickable,
    target: href ? { kind: 'route', href } : null,
    reason: clickable ? null : 'unbound',
  };
}

test('links to a clickable internal KnowledgeRef route', () => {
  assert.equal(knowledgeHref(target(true, '/research/directions/systems')), '/research/directions/systems');
});

test('renders unbound KnowledgeRefs as non-clickable text', () => {
  assert.equal(knowledgeHref(target(false, null)), null);
});

test('rejects protocol-relative KnowledgeRef targets', () => {
  assert.equal(knowledgeHref(target(true, '//outside.example/path')), null);
});

test('rejects external schemes even if marked clickable', () => {
  assert.equal(knowledgeHref(target(true, 'https://outside.example/path')), null);
});
