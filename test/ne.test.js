// A Nepali entry whose English no longer appears in the app would silently stop working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { words, months } from '../docs/ne.js';

test('every Nepali entry matches wording in the app', () => {
  const app = ['docs/app.js', 'docs/backend.js', 'supabase/setup.sql', 'supabase/alerts.sql', 'supabase/replies.sql'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  // Form titles are put together from "New" or "Edit" and the name of the form.
  const stale = Object.keys(words).filter((en) => !app.includes(en) && !app.includes(`'${en.replace(/^(New|Edit) /, '')}'`));
  assert.deepEqual(stale, []);
  assert.equal(months.length, 12);
});
