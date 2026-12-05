import { Suspense, type ReactNode } from "react";
import { Footer } from "@/components/market/footer";
import { IntentProvider } from "@/components/market/intent";
import { AccountLink, Header } from "@/components/market/header";
import { getPageViewer } from "@/lib/auth/viewer";

async function AccountIdentity() {
  return <AccountLink signedIn={Boolean(await getPageViewer())} />;
}

export default function StoreLayout({ children }: { children: ReactNode }) {
  return <>
    <Header accountLink={<Suspense fallback={<AccountLink />}><AccountIdentity /></Suspense>} />
    <IntentProvider><main id="main-content" tabIndex={-1}>{children}</main></IntentProvider>
    <Footer />
  </>;
}
