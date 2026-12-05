import type { ReactNode } from "react";

export function AdminShell({ title, children }: { title: string; children: ReactNode }) {
  return <>
    <header className="page-heading"><h1>{title}</h1></header>
    {children}
  </>;
}
