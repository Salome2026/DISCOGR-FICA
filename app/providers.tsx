"use client";

import { SessionProvider } from "next-auth/react";
import TotpEnforcer from "./components/TotpEnforcer";
import ArAgentWidget from "./components/ArAgentWidget";
import AutoUpdate from "./components/AutoUpdate";

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <TotpEnforcer />
      <ArAgentWidget />
      <AutoUpdate />
      {children}
    </SessionProvider>
  );
}
