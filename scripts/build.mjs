// Builds dist/esm (ES modules) and dist/cjs (CommonJS, .cjs) from src with tsc alone: no bundler, no runtime deps.
import { execFileSync } from "node:child_process";
import { readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

rmSync("dist", { recursive: true, force: true });
const tsc = (args) => execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", ...args], { stdio: "inherit" });
const common = ["src/index.ts", "--target", "ES2022", "--lib", "ES2022,DOM", "--strict", "--declaration", "--skipLibCheck"];
tsc([...common, "--module", "ESNext", "--moduleResolution", "Bundler", "--outDir", "dist/esm"]);
tsc([...common, "--module", "CommonJS", "--moduleResolution", "Node10", "--outDir", "dist/cjs"]);
for (const f of readdirSync("dist/cjs")) {
  const p = join("dist/cjs", f);
  if (f.endsWith(".d.ts")) renameSync(p, p.replace(/\.d\.ts$/, ".d.cts"));
  else if (f.endsWith(".js")) renameSync(p, p.replace(/\.js$/, ".cjs"));
}
console.log("built dist/esm and dist/cjs");
