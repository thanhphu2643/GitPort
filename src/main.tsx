import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "@fontsource-variable/inter"
import "@fontsource-variable/jetbrains-mono"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import "./style.css"
import { isMac } from "./util"

const client = new QueryClient({
  // Errors are shown, not retried: a lost connection is handled by the backend.
  defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 120_000 } },
})

document.documentElement.classList.toggle("mac", isMac)
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
)
