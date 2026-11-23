import { shortestPath } from '@modu/nav-core';
import type { PathFinder } from './candidates.sql.ts';

export { shortestPath };

export const memoryFinder: PathFinder = async (edges, from, to) => shortestPath(edges, from, to);
