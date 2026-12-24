// What lies between two versions, told from the part of a history that was read. No network here and no guess: what that
// part cannot prove is null or not `sure`, and then somebody has to ask GitHub.

export type Oid = string;
export interface CodeCommit { oid: Oid; title: string; by: string; at: string }
export interface Range {
  /** Whether the newer version is built on the older one. */
  ahead: boolean;
  /** Nothing is missing in `commits`. */
  whole: boolean;
  /** Whole, and without a merge commit: one chain from the newer version down to the older one. */
  straight: boolean;
  /** Newest first. Of more than 100 the oldest 100, as GitHub's comparison gives them. */
  commits: CodeCommit[];
}
/** `title` is the first line. GitHub's own `headline` is cut after 72 characters. */
export interface CodeNode extends CodeCommit { headline: string; parents: Oid[] }
/** Only commits whose parents are all known by name. A parent that is not a key itself was not read. */
export type Graph = Map<Oid, CodeNode>;

/** The most commits a comparison shows. */
export const MOST = 100;

/**
 * What the newer commit adds to the older one, in the order of `git log older..newer`. Null when a parent was not read.
 *
 * No commit is missing: each one that belongs here is reached from the newer version through others that belong here,
 * and the walk gives up at the first parent that was neither read nor known to be before the older version.
 * There can be one too many when `sure` is false: a merged commit that the older version already has through a commit
 * that was not read. Then `size` is too big, and GitHub's count of both histories shows it.
 */
export function between(graph: Graph, older: Oid, newer: Oid): (Range & { size: number; sure: boolean }) | null {
  if (!graph.has(older) || !graph.has(newer)) return null;
  const behind = new Set([older]);
  let unread = false;
  for (const oid of behind) { // a Set also visits what is added on the way
    const node = graph.get(oid);
    unread ||= !node;
    for (const parent of node?.parents ?? []) behind.add(parent);
  }
  const found: CodeNode[] = [];
  const seen = new Set<Oid>();
  const todo = [graph.get(newer)!];
  let ahead = false;
  for (let next; (next = todo.shift());) {
    found.push(next);
    for (const oid of next.parents) {
      ahead ||= oid === older;
      if (behind.has(oid) || seen.has(oid)) continue;
      const parent = graph.get(oid);
      if (!parent) return null;
      seen.add(oid);
      const place = todo.findIndex((c) => c.at < parent.at); // behind those of the same time
      todo.splice(place < 0 ? todo.length : place, 0, parent);
    }
  }
  const chain = found.every((c) => c.parents.length < 2);
  const whole = found.length <= MOST;
  // On a chain every commit is built on the older one, so the older one cannot have it.
  return { ahead, whole, straight: ahead && whole && chain, commits: found.slice(-MOST), size: found.length, sure: !ahead || chain || !unread };
}
