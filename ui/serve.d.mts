// Type declarations for serve.mjs so TypeScript tests can import it.
import type { Server } from 'node:http';

export type ResolvedRequest =
  | { readonly status: 200; readonly file: string; readonly base: string; readonly type: string }
  | { readonly status: 302; readonly location: string }
  | { readonly status: 400 | 403 | 404 };

export function resolveRequestPath(rawUrl: string, root?: string): ResolvedRequest;
export function createInspectorServer(options?: { readonly root?: string }): Server;
