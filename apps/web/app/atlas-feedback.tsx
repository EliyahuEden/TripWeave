import type { ReactNode } from "react";

export function AtlasLoading({ children }: { children: ReactNode }) {
  return <div className="atlas-loading" role="status"><span>{children}</span>
    <div className="skeleton-lines" aria-hidden="true"><i /><i /><i /></div></div>;
}
