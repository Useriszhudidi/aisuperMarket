"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useHydrated } from "./hydration";
import { Icon } from "./icon";

function keepDialogFocus(event: KeyboardEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget;
  if (event.key !== "Tab" || !(event.target instanceof HTMLElement) || event.target.closest("dialog") !== dialog) return;

  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
    "a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex]",
  )).filter((control) => control.tabIndex >= 0 && control.getClientRects().length &&
    (!(control instanceof HTMLInputElement) || control.type !== "radio" || control.checked));
  const first = controls.at(0);
  const last = controls.at(-1);
  const next = event.shiftKey && event.target === first ? last : !event.shiftKey && event.target === last ? first : undefined;
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

export function MarketDialog({ title, children, trigger, triggerClass = "button button-secondary", drawer = false }: {
  title: string; children: ReactNode; trigger: ReactNode; triggerClass?: string; drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const hydrated = useHydrated();

  return <>
    <button type="button" className={triggerClass} aria-haspopup="dialog" aria-expanded={open} disabled={!hydrated} onClick={() => {
      ref.current?.showModal();
      setOpen(true);
    }}>{trigger}</button>
    <dialog ref={ref} className={`market-dialog${drawer ? " dialog-drawer" : ""}`} aria-labelledby={titleId}
      onClose={(event) => { if (event.target === event.currentTarget) setOpen(false); }} onKeyDown={keepDialogFocus} onClick={(event) => {
        if (event.target === event.currentTarget) ref.current?.close();
      }}>
      <div className="dialog-inner">
        <header className="dialog-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" aria-label="关闭" onClick={() => ref.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  </>;
}
