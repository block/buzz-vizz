// A small "what Nostr is this" card for each vignette.
import type { ReactNode } from "react";
import { React } from "./react";

export type NostrKind = { kind: number | string; name: string; note?: string };

export function NostrCard({
  title,
  kinds,
  tag,
  live,
  children,
}: {
  title: string;
  kinds: NostrKind[];
  tag?: string | string[];
  live?: ReactNode;
  children?: ReactNode;
}) {
  const lines = Array.isArray(tag) ? tag : [tag ?? title];
  return (
    <>
      {live ?? (
        <div className="art-nostr-tag" aria-hidden>
          {lines.map((l) => (
            <div key={l}>
              <span className="art-nostr-n">nostr</span> {l}
            </div>
          ))}
        </div>
      )}
      <details className="art-nostr" open>
        <summary>
          <span className="art-nostr-n">Nostr</span> {title}
        </summary>
        <ul>
          {kinds.map((k) => (
            <li key={String(k.kind)}>
              <code>{k.kind}</code> {k.name}
              {k.note && <span className="muted"> · {k.note}</span>}
            </li>
          ))}
        </ul>
        {children && <div className="art-nostr-body">{children}</div>}
      </details>
    </>
  );
}
