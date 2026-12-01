"use client";

import { createContext, useContext } from "react";

/**
 * Set only by the standalone embed page: gets a new submission token. The
 * lead form asks for one each time it submits, so a visitor who takes longer
 * than the token's lifetime isn't blocked. Null everywhere else.
 */
export type GetEmbedToken = () => Promise<string>;

const EmbedTokenContext = createContext<GetEmbedToken | null>(null);

export const EmbedTokenProvider = EmbedTokenContext.Provider;

export function useEmbedToken(): GetEmbedToken | null {
  return useContext(EmbedTokenContext);
}

function originOf(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const { protocol, origin } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** Is this page in an iframe, and which website is around it? */
export function embedParent(win: Window = window): { framed: boolean; parentOrigin?: string } {
  if (win.parent === win) return { framed: false };

  // Chrome, Edge and Safari report the parent directly.
  const ancestors = (win.location as Location & { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins;
  const reported = originOf(ancestors?.[0]);
  if (reported) return { framed: true, parentOrigin: reported };

  // Readable only when the parent is on this same host.
  try {
    const same = originOf(win.parent.location.origin);
    if (same) return { framed: true, parentOrigin: same };
  } catch {
    /* another website */
  }

  // Elsewhere (Firefox): the embed code's referrerpolicy="origin" sends it.
  const referrer = originOf(win.document.referrer);
  return referrer ? { framed: true, parentOrigin: referrer } : { framed: true };
}
