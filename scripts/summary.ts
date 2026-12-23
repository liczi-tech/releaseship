// One line per app, to compare the board with GitHub: curl -s http://127.0.0.1:8791/api/board | node scripts/summary.ts
import { text } from 'node:stream/consumers';
import type { Problem, Snapshot } from '../src/contract.ts';
import { versionLabel } from '../src/model.ts';

const board: Snapshot & { error?: Problem } = JSON.parse(await text(process.stdin));
if (board.error) {
  console.error(board.error.text);
  process.exit(1);
}
const wide = Math.max(...board.config.apps.map((a) => a.id.length));
for (const app of board.config.apps) {
  const places = board.config.environments.filter((e) => e.id in app.versions).map(({ id }) => {
    const place = board.apps[app.id]?.[id];
    const version = place?.wanted ?? place?.version;
    if (!place || !version) return `${id} ?`;
    return `${id} ${versionLabel(board, app.id, version)} ${place.wanted ? 'failed' : place.health === 'unknown' ? 'no result' : place.health}`;
  });
  const gaps = [...new Set(board.gaps.filter((g) => g.app === app.id).map((g) => g.text))];
  console.log([app.id.padEnd(wide), ...places, ...(gaps.length ? [`| ${gaps.join(' ')}`] : [])].join('  '));
}
for (const gap of board.gaps.filter((g) => g.app === null)) console.log(`| ${gap.text}`);
