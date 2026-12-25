// What every part of the page needs: the snapshot, the list, and what a person can do. `Board` fills it.
import { createContext, use } from 'react';
import type { App, AppId, BoardConfig, EnvId, Gap, Release, Run, RunItem, Snapshot, Unread, Version } from '../contract.ts';
import type { PlanItem } from '../model.ts';

export type Page = 'dashboard' | 'deployments';
export type Environment = BoardConfig['environments'][number];
/** The question before a rollback or another sync. `from` is what Git asked for when the person looked. */
export interface Question { app: App; env: EnvId; from: Version; to: Version; /** Opens on the choice of the version. */ pick: boolean; /** The board when it was asked. */ seen: Snapshot }

export interface BoardView {
  snapshot: Snapshot;
  config: BoardConfig;
  /** The environment that all of this is about, and that every button here changes: the chosen one. Of a run or a question it is its own (`at`). */
  goal: Environment;
  /** What a person can choose from. With one there is no choice, and the page does not say where a release goes. */
  goals: Environment[];
  /** The same board for another environment, whatever is chosen. */
  at(env: EnvId): BoardView;
  /** " on Stage" for a sentence, and nothing when there is no choice. null: nobody knows the environment. */
  named(env: EnvId | null, word?: 'on' | 'to' | 'for'): string;
  /** An address in the page, such as "/deployments". It keeps the choice. */
  link(path: string): string;
  pickGoal(env: EnvId): void;
  /** Each environment has a list of its own. */
  list: Map<AppId, Version>;
  /** The list as it would go out now. */
  plan: PlanItem<Release>[];
  /** Starts only the release workflow of an app. Missing: the source cannot. */
  makeRelease: ((app: App, version: Version) => void) | undefined;
  setList(change: (list: Map<AppId, Version>) => Map<AppId, Version>): void;
  /** Adds a version to the list; null takes the app out. */
  choose(app: App, version: Version | null): void;
  ask(app: App, version: Version, pick?: boolean): void;
  unblock(app: App, version: Version): void;
  /** The app in a run that has not ended, waiting or running. From the click on, so the run may not have a number yet. */
  current(app: App): { run: Run; item: RunItem } | null;
  /** The app in a run that goes on, but nobody knows on which environment. Until it ends the app is busy on all of them. */
  unplaced(app: App): Run | null;
  /** The sign-in has ended, so nothing here moves any more. */
  over: boolean;
  /** Whether nothing of this app may be put into the list or sent from it: it is in a run, was just sent, or is held. */
  busy(app: App): boolean;
  /** Whether a start of this app got no answer. It is not sent again before a read or the person settles it. */
  held(app: App): boolean;
  /** Whether the dialog may open. A held app may, because the dialog asks for a confirmation. */
  mayAsk(app: App): boolean;
  /** Whether a rollback of this app may start now. */
  mayGoBack(app: App): boolean;
  label(app: AppId, version: Version): string;
  /** What is missing of the releases between the environment and this version. */
  unreadTo(app: App, version: Version): Unread | undefined;
  /** Reads what so many of the newest releases of an app bring. */
  open(app: AppId, rows: number): void;
  again(): void;
  /** Why the version there cannot be read. */
  gap(app: App, env: EnvId): Gap | undefined;
}

/** The choice stands in the address, so a link keeps it and Back undoes it. Without one it is the last environment. */
export const address = (path: string, env: EnvId | null) => `#${path}${env === null ? '' : `?to=${encodeURIComponent(env)}`}`;

export const BoardContext = createContext<BoardView | null>(null);
export const useBoard = (): BoardView => use(BoardContext)!;
