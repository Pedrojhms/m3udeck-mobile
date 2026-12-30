// Regenera android/ via prebuild e reaplica a proteção de RAM do gradle.properties
// (android/ é gitignored; sem este script um prebuild --clean perde os limites).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/?([A-Za-z]:)/, "$1");
execFileSync("npx", ["expo", "prebuild", "--platform", "android", "--no-install"], { cwd: root, stdio: "inherit" });
const gp = join(root, "android/gradle.properties");
let txt = readFileSync(gp, "utf8");
const lines = [
  "org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m",
  "org.gradle.workers.max=2",
];
for (const l of lines) if (!txt.includes(l)) txt += "\n" + l;
writeFileSync(gp, txt, "utf8");
console.log("[prepare-android] android/ regenerado + gradle.properties protegido");
