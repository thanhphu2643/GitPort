import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1437, strictPort: true },
  // The CSP allows no data: addresses, so small fonts must stay files.
  build: { target: "safari15", assetsInlineLimit: 0 },
})
