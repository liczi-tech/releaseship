// The live source without a browser: a tab with the real sign-in, a page that is visible, and Harbor Shop as GitHub.
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { BoardConfig, ReleaseRequest } from '../src/contract.ts';
import { boardFrom } from '../src/live/board-file.ts';
import { createLiveSource } from '../src/live/source.ts';
import type { FakeGitHub, FakeRepo } from './fake-github.ts';
import { harborShop, INFRA } from './fixtures/harbor-shop.ts';
import { world } from './tab.ts';

export const FILE = '.github/releaseship.json';
export const HOUR = 3_600_000;
export const settled = async () => { for (let i = 0; i < 400; i++) await new Promise((done) => setImmediate(done)); };

/** A shop with its file. Each call of what it returns is one more tab in front of the same GitHub. Nobody is signed in yet. */
export function tabs<S extends { github: FakeGitHub; infra: FakeRepo; config: BoardConfig }>(t: TestContext, shop: S) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { document: doc });
  t.after(() => { delete (globalThis as { document?: unknown }).document; });
  shop.infra.commit({ files: { [FILE]: JSON.stringify(shop.config) } });
  const { github, clock, tab, shared } = world(shop.github);
  return (address = `/?board=${INFRA}`) => {
    const here = tab(address);
    const w = {
      ...shop, clock, shared, tab: here, drawn: 0,
      /** How often the file of the board was read. */
      reads: () => github.seen.filter((x) => x.endsWith('BoardFile')).length,
      source: undefined as unknown as ReturnType<typeof createLiveSource>,
      /** A page load. Somebody looks at it at once. */
      load: async () => {
        const trouble = await here.open();
        w.source = createLiveSource({ login: here.signIn, trouble, board: boardFrom(here.location.search), kept: here.kept, fetch: here.fetch, now: () => clock.now });
        const close = w.source.subscribe(() => { w.drawn++; });
        await settled();
        return close;
      },
      signedIn: async (login = 'mona') => { assert.equal(await here.arrive(login), null); return w.load(); },
      show: (visible: boolean) => { doc.hidden = !visible; doc.dispatchEvent(new Event('visibilitychange')); return settled(); },
      pass: async (ms: number) => { clock.now += ms; t.mock.timers.tick(ms); await settled(); },
      /** Approves what is on the screen. */
      release: (request: ReleaseRequest) => w.source.release(request, w.source.getSnapshot()!),
    };
    return w;
  };
}
export const page = (t: TestContext, address?: string) => tabs(t, harborShop())(address);
