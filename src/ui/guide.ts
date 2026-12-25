// Where the project is, and which section of docs/setup.md belongs to what is missing.
import type { Guide } from '../contract.ts';

/** ReleaseShip itself, and never the repository of the open board. */
export const PROJECT = 'https://github.com/liczi-tech/releaseship';

/** The headings in docs/setup.md, letter by letter. test/guide.test.ts looks whether they are there. */
export const HEADINGS: Record<Guide, string> = {
  app: 'Install the App', repositories: 'Choose the repositories', paused: 'The App is paused', permission: 'The App lacks a permission',
  sso: 'Single sign-on', access: 'GitHub does not show a repository',
  file: 'Write the board file', board: 'There is no board here', mistakes: 'Correct the board file',
  version: 'A version cannot be read', changes: 'Changes and migrations', result: 'No result from Argo CD', blocked: 'Blocked versions',
  workflow: 'The workflow is not found', start: 'You may not start the workflow', inputs: 'The workflow does not take the start',
};
export const guideTo = (guide: Guide) => `${PROJECT}/blob/main/docs/setup.md#${HEADINGS[guide].toLowerCase().replaceAll(' ', '-')}`;
