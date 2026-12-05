"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "./hydration";
import { Icon } from "./icon";

const IntentContext = createContext({
  draft: "", autoMatch: false, setDraft: (_draft: string) => { void _draft; },
  setAutoMatch: (_autoMatch: boolean) => { void _autoMatch; },
});

export function IntentProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState("");
  const [autoMatch, setAutoMatch] = useState(false);
  return <IntentContext.Provider value={{ draft, setDraft, autoMatch, setAutoMatch }}>{children}</IntentContext.Provider>;
}

export function useIntentDraft() {
  return useContext(IntentContext);
}

export function HeroIntent() {
  const { draft, setDraft, setAutoMatch } = useIntentDraft();
  const router = useRouter();
  const hydrated = useHydrated();

  return <form className="hero-input" onSubmit={(event) => {
    event.preventDefault();
    setDraft(String(new FormData(event.currentTarget).get("intent") ?? "").trim());
    setAutoMatch(true);
    router.push("/request");
  }}>
    <label htmlFor="hero-intent" className="sr-only">描述你的使用需求</label>
    <Icon name="sparkle" size={21} />
    <input id="hero-intent" name="intent" required minLength={2} maxLength={240} defaultValue={draft} placeholder="例如：整理会议纪要、制作短视频" />
    <button className="button button-primary" type="submit" disabled={!hydrated}>帮我选<Icon name="arrow" size={17} /></button>
  </form>;
}
