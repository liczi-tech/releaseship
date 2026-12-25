// The setup guide: every section that the page leads to is there, under the anchor that GitHub makes of its heading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { guideTo, HEADINGS, PROJECT } from '../src/ui/guide.ts';

/** As GitHub does it: small letters, no punctuation, and "-" for a space. */
const anchorOf = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replaceAll(' ', '-');

test('every button "Open setup guide" leads to a heading that exists, and each to another one', async () => {
  const text = await readFile(new URL('../docs/setup.md', import.meta.url), 'utf8');
  const anchors = [...text.replace(/^```[^]*?^```/gm, '').matchAll(/^#{2,6} (.+)$/gm)].map(([, heading]) => anchorOf(heading!));
  assert.equal(new Set(anchors).size, anchors.length, 'two equal headings would get other anchors');
  const cases = Object.keys(HEADINGS) as (keyof typeof HEADINGS)[];
  assert.ok(cases.length > 10);
  for (const name of cases) {
    const [page, anchor] = guideTo(name).split('#');
    assert.equal(page, `${PROJECT}/blob/main/docs/setup.md`);
    assert.ok(anchors.includes(anchor!), `${name}: there is no heading for #${anchor}`);
  }
  assert.equal(new Set(cases.map(guideTo)).size, cases.length);
});

test('the links of the setup guide to other documents and their headings are alive', async () => {
  const read = (path: string) => readFile(new URL(`../docs/${path}`, import.meta.url), 'utf8');
  const own = await read('setup.md');
  for (const [, link] of own.matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
    const [path, anchor] = link!.split('#');
    const text = path ? await read(path) : own;
    if (anchor) assert.ok([...text.matchAll(/^#{1,6} (.+)$/gm)].some(([, h]) => anchorOf(h!) === anchor), link);
  }
});
