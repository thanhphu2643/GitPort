import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "@fontsource-variable/inter"
import "@fontsource-variable/jetbrains-mono"
import { MotionConfig, preloadFeatures } from "motion/react"
import type { ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { useSettings } from "./settings"
import "./style.css"
import { isMac } from "./util"

const client = new QueryClient({
  // Errors are shown, not retried: a lost connection is handled by the backend.
  defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 120_000 } },
})

document.documentElement.classList.toggle("mac", isMac)
// Motion loads its animation code on demand; fetch it now so the first transition is not skipped.
void preloadFeatures()
/** Animations follow the system unless the settings say otherwise. */
function Motion({ children }: { children: ReactNode }) {
  const { motion } = useSettings()
  return <MotionConfig reducedMotion={motion === "off" ? "always" : motion === "on" ? "never" : "user"}>{children}</MotionConfig>
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <Motion>
      <App />
    </Motion>
  </QueryClientProvider>,
)
