/** Roteador mínimo por hash (#/rota?param=1) — funciona no GitHub Pages em qualquer caminho. */
import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';

export interface Route {
  path: string;
  query: URLSearchParams;
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

const getHash = () => window.location.hash;

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const qi = raw.indexOf('?');
  const p = qi >= 0 ? raw.slice(0, qi) : raw;
  const q = qi >= 0 ? raw.slice(qi + 1) : '';
  const path = ('/' + p.replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
  return { path, query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getHash, () => '');
  return useMemo(() => parseHash(hash), [hash]);
}

export function navigate(to: string) {
  window.location.hash = to;
}

/** Atualiza a query da rota atual sem criar entrada no histórico. */
export function setQuery(params: Record<string, string | null>) {
  const r = parseHash(window.location.hash);
  for (const [k, v] of Object.entries(params)) {
    if (v === null) r.query.delete(k);
    else r.query.set(k, v);
  }
  const qs = r.query.toString();
  const url = `${window.location.pathname}${window.location.search}#${r.path}${qs ? `?${qs}` : ''}`;
  window.history.replaceState(null, '', url);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={`#${to}`} {...rest}>
      {children}
    </a>
  );
}
