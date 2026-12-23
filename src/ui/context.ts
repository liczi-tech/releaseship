// What every part of the page needs: the snapshot, the list, and what a person can do. `Board` fills it.
import { createContext, use } from 'react';
import type { App, AppId, BoardConfig, EnvId, Run, RunItem, Snapshot, Version } from '../contract.ts';
import type { PlanItem } from '../model.ts';
import type { Release } from '../contract.ts';

export type Page = 'dashboard' | 'deployments';
export type Environment = BoardConfig['environments'][number];
/** The question before a rollback or another sync. `from` is what Git asked for when the person looked. */
export interface Question { app: App; from: Version; to: Version; /** Opens on the choice of the version. */ pick: boolean }

export interface BoardView {
  snapshot: Snapshot;
  config: BoardConfig;
  /** Production. */
  last: Environment;
  list: Map<AppId, Version>;
  /** The list as it would go out now. */
  plan: PlanItem<Release>[];
  setList(change: (list: Map<AppId, Version>) => Map<AppId, Version>): void;
  /** Adds a version to the list; null takes the app out. */
  choose(app: App, version: Version | null): void;
  ask(app: App, version: Version, pick?: boolean): void;
  unblock(app: App, version: Version): void;
  /** The app in a run that has not ended, waiting or running. */
  current(app: App): { run: Run; item: RunItem } | null;
  busy(app: App): boolean;
  /** Whether a rollback of this app may start now. */
  mayGoBack(app: App): boolean;
  label(app: AppId, version: Version): string;
  gap(app: App, env: EnvId): string | undefined;
}

export const BoardContext = createContext<BoardView | null>(null);
export const useBoard = (): BoardView => use(BoardContext)!;
