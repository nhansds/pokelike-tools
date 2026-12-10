// Runs every test file in this folder: node tests/run-all.js
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");
let failed = 0;
for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith(".test.js")).sort()) {
  console.log(`\n=== ${f}`);
  try { process.stdout.write(execFileSync(process.execPath, [path.join(__dirname, f)], { encoding: "utf8" })); }
  catch (e) { process.stdout.write((e.stdout || "") + (e.stderr || "")); failed++; }
}
console.log(failed ? `\n${failed} test file(s) failed` : "\nall test files passed");
process.exitCode = failed ? 1 : 0;
