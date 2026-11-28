import type { Api } from "../shared/types";

declare global {
  interface Window {
    api: Api;
  }
}

export const api = window.api;

export const fmt = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
