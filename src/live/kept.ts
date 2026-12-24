// The list of boards in the browser's storage, so that it is there at once the next time (decision 35). It is a list of links:
// nothing is decided from it. What may be in it is `Kept` and nothing else.
import type { Account, FoundRepo, RecentBoard } from '../contract.ts';
import { isObject, isRepo } from '../model.ts';
import { isBranchName, oneLine } from './board-file.ts';
import { MOST_REPOS } from './boards.ts';

const KEY = 'boards';
const OLDEST = 7 * 24 * 3_600_000;
const LONGEST = 1_000_000;
const MOST_RECENT = 10;

interface Kept {
  person: number;
  /** When this person signed in. */
  at: number;
  list: { at: number; accounts: Account[] } | null;
  /** Newest first. */
  recent: (RecentBoard & { at: number })[];
}

const isLine = (v: unknown): v is string => typeof v === 'string' && oneLine(v) === v;
const isName = (v: unknown): v is string => isRepo(v) && isLine(v);

/** Like text from a stranger: null when anything is wrong, or when all of it is too old. Only what is known here is taken over, and nothing that is too old. */
function checked(raw: string, now: number): Kept | null {
  if (raw.length > LONGEST) return null;
  let found: unknown;
  try { found = JSON.parse(raw); } catch { return null; }
  const isTime = (v: unknown): v is number => typeof v === 'number' && v <= now; // one from the future would never end
  const isYoung = (at: number) => at > now - OLDEST;
  if (!isObject(found) || !Number.isSafeInteger(found.person) || !isTime(found.at) || !Array.isArray(found.recent) || found.recent.length > MOST_RECENT) return null;
  const { person, at, list } = found;
  const recent: Kept['recent'] = [];
  for (const r of found.recent) {
    if (!isObject(r) || !isName(r.repo) || (r.branch !== null && !isBranchName(r.branch)) || !isLine(r.title) || !isTime(r.at)) return null;
    recent.push({ repo: r.repo, branch: r.branch, title: r.title, at: r.at });
  }
  const accounts: Account[] = [];
  if (list !== null) {
    if (!isObject(list) || !isTime(list.at) || !Array.isArray(list.accounts) || list.accounts.length > MOST_REPOS) return null;
    let left = MOST_REPOS;
    for (const a of list.accounts) {
      if (!isObject(a) || !isLine(a.name) || !['whole', 'part'].includes(a.state) || !Array.isArray(a.repos) || (left -= a.repos.length) < 0) return null;
      const repos: FoundRepo[] = [];
      for (const r of a.repos) {
        if (!isObject(r) || !isName(r.repo) || !['board', 'mistakes', 'none', 'unknown'].includes(r.file) || (r.file === 'board' ? !isLine(r.title) : r.title !== undefined)) return null;
        repos.push(r.file === 'board' ? { repo: r.repo, file: r.file, title: r.title } : { repo: r.repo, file: r.file });
      }
      accounts.push({ name: a.name, state: a.state, repos });
    }
  }
  const kept: Kept = { person, at, list: list && isYoung(list.at) ? { at: list.at, accounts } : null, recent: recent.filter((r) => isYoung(r.at)) };
  return kept.list || kept.recent.length || isYoung(at) ? kept : null;
}

/**
 * Only a sign-in begins an entry, and everything else writes only into the entry of its own person. So an answer that is
 * late, also in another tab, does not bring back what a sign-out deleted. A storage that is off or full means no entry.
 */
export function createKept({ storage, now }: { storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>; now: () => number }) {
  const clear = () => { try { storage.removeItem(KEY); } catch { /* then nothing is in it */ } };
  const write = (kept: Kept) => { try { storage.setItem(KEY, JSON.stringify(kept)); } catch { clear(); } };
  function read(): Kept | null {
    let raw: string | null = null;
    try { raw = storage.getItem(KEY); } catch { /* the storage is off */ }
    if (raw === null) return null;
    const kept = checked(raw, now());
    if (!kept) clear();
    else if (JSON.stringify(kept) !== raw) write(kept); // what is too old leaves the disk too
    return kept;
  }
  const of = (person: number) => { const kept = read(); return kept?.person === person ? kept : null; };
  read(); // also when nobody is signed in

  return {
    /** Null: there is none for this person. */
    of,
    /** Somebody signed in. What another person left is gone. */
    begin: (person: number) => write({ ...of(person) ?? { person, list: null, recent: [] }, at: now() }),
    found(person: number, at: number, accounts: Account[]) {
      const kept = of(person);
      if (kept) write({ ...kept, list: { at, accounts: accounts.map((a) => (a.state === 'paused' ? { ...a, state: 'part' } : a)) } }); // why it named none is not kept
    },
    /** Only after its file was read and is valid. */
    opened(person: number, { repo, branch, title }: RecentBoard) {
      const kept = of(person);
      const others = kept?.recent.filter((r) => r.repo.toLowerCase() !== repo.toLowerCase() || r.branch !== branch) ?? [];
      if (kept) write({ ...kept, recent: [{ repo, branch, title: oneLine(title), at: now() }, ...others].slice(0, MOST_RECENT) });
    },
    clear,
    /** Another tab changed the storage. If it deleted the entry or began one for another person, what this tab wrote in the same moment goes too. */
    heard({ key, newValue }: Pick<StorageEvent, 'key' | 'newValue'>) {
      if (key === KEY && (newValue === null ? undefined : checked(newValue, now())?.person) !== read()?.person) clear();
    },
  };
}
export type KeptBoards = ReturnType<typeof createKept>;
