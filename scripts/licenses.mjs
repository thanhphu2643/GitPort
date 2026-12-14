// Writes THIRD-PARTY-LICENSES.txt: the licences of everything that ends up in the packages.
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

const TARGETS = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu", "x86_64-pc-windows-gnu"]
const found = new Map()

function add(name, version, license, url, folder) {
  const texts = readdirSync(folder)
    .filter(f => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && !/\.(rs|js|ts|json)$/i.test(f))
    .sort()
    .flatMap(f => {
      try {
        return [readFileSync(join(folder, f), "utf8").trim()]
      } catch {
        return [] // a folder
      }
    })
  found.set(`${name} ${version}`, { license: license || "see the text below", url: url ?? "", texts })
}

for (const manifest of ["core/Cargo.toml", "src-tauri/Cargo.toml"]) {
  for (const target of TARGETS) {
    const args = ["metadata", "--format-version", "1", "--locked", "--manifest-path", manifest, "--filter-platform", target]
    const meta = JSON.parse(execFileSync("cargo", args, { maxBuffer: 1 << 28, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))
    const packages = new Map(meta.packages.map(p => [p.id, p]))
    const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]))
    const queue = [meta.resolve.root]
    const seen = new Set(queue)
    while (queue.length) {
      const id = queue.pop()
      const p = packages.get(id)
      if (p.source) add(p.name, p.version, p.license, p.repository ?? p.homepage, dirname(p.manifest_path))
      for (const dep of nodes.get(id).deps) {
        // Build and test tools are not part of the app.
        if (!seen.has(dep.pkg) && dep.dep_kinds.some(k => k.kind === null)) {
          seen.add(dep.pkg)
          queue.push(dep.pkg)
        }
      }
    }
  }
}

const walk = folder => {
  for (const name of Object.keys(JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).dependencies ?? {})) {
    // pnpm puts the dependencies of a package next to it.
    let at = folder
    while (!existsSync(join(at, "node_modules", name)) && dirname(at) !== at) at = dirname(at)
    const path = execFileSync("realpath", [join(at, "node_modules", name)], { encoding: "utf8" }).trim()
    const p = JSON.parse(readFileSync(join(path, "package.json"), "utf8"))
    if (found.has(`${p.name} ${p.version}`)) continue
    add(p.name, p.version, p.license, p.homepage, path)
    walk(path)
  }
}
walk(process.cwd())

// Packages with the same text share it.
const byText = new Map()
for (const [name, { license, url, texts }] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
  const text = texts.join("\n\n")
  byText.set(text, [...(byText.get(text) ?? []), `${name} (${license}) ${url}`])
}
const line = "=".repeat(80)
const parts = [...byText].map(([text, names]) =>
  `${line}\n${names.join("\n")}\n${line}\n\n${text || "The package contains no licence text; see its address above and https://spdx.org/licenses/"}\n`)
writeFileSync("THIRD-PARTY-LICENSES.txt", `GitPort contains these third-party packages. Their source code is available at the
addresses given here, and on https://crates.io and https://www.npmjs.com.
It also contains parts of the Rust standard library (MIT OR Apache-2.0,
https://github.com/rust-lang/rust), and of musl (MIT, https://musl.libc.org) in the
helper for Linux servers.

${parts.join("\n")}`)

const licences = new Map()
for (const { license } of found.values()) licences.set(license, (licences.get(license) ?? 0) + 1)
console.log(`${found.size} packages`, Object.fromEntries([...licences].sort((a, b) => b[1] - a[1])))
