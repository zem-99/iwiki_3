import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { consumeOAuthRedirect, saveOAuthRedirect } from './oauth-redirect';

const browser = new Window();
Object.defineProperty(globalThis, 'sessionStorage', { value: browser.sessionStorage, configurable: true });
beforeEach(() => sessionStorage.clear());

test('a fresh login lands on the new home page', () => {
  assert.equal(consumeOAuthRedirect(), '/home');
});

test('login preserves a document deep link and consumes it only once', () => {
  saveOAuthRedirect('/space/course/page/notes?view=semester#chapter');
  assert.equal(consumeOAuthRedirect(), '/space/course/page/notes?view=semester#chapter');
  assert.equal(consumeOAuthRedirect(), '/home');
});

test('an explicit caller fallback remains available', () => {
  assert.equal(consumeOAuthRedirect('/my-docs'), '/my-docs');
});
