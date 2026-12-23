// Stands in for the source that reads GitHub through the local server (docs/tasks/03-read-github.md).
import { Refused, type Problem, type Source } from '../contract.ts';

const problem: Problem = { code: 'not-built', text: 'Not built yet' };

export function createLiveSource(): Source {
  return {
    getSnapshot: () => null,
    getProblem: () => problem,
    subscribe: () => () => {},
    refresh: () => {},
    release: () => Promise.reject(new Refused(problem)),
  };
}
