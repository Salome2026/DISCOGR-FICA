"use client";

import { SessionProvider } from "next-auth/react";
import TotpEnforcer from "./components/TotpEnforcer";
import ArAgentWidget from "./components/ArAgentWidget";
import AutoUpdate from "./components/AutoUpdate";
import VpoAiLauncher from "./components/VpoAiLauncher";

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <TotpEnforcer />
      <ArAgentWidget />
      <VpoAiLauncher />
      <AutoUpdate />
      {children}
    </SessionProvider>
  );
}
