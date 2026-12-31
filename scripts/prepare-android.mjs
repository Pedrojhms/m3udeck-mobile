// Regenera android/ via prebuild e reaplica as proteções que o prebuild perde:
// limites de RAM do gradle.properties e o patch do worklets (expo/expo#54332 —
// react-native-worklets >=0.15 exige WORKLETS_STABLE_API_TARGET no alvo
// expo-modules-worklets do expo-modules-core; ausente no 58.2.x do SDK 58).
// android/ e node_modules são gitignored; sem este script o build quebra.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/?([A-Za-z]:)/, "$1");
execFileSync("npx", ["expo", "prebuild", "--platform", "android", "--no-install"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
const gp = join(root, "android/gradle.properties");
let txt = readFileSync(gp, "utf8");
const lines = [
  "org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m",
  "org.gradle.workers.max=2",
  "android.cmakeVersion=3.31.6",
];
for (const l of lines) if (!txt.includes(l)) txt += "\n" + l;
writeFileSync(gp, txt, "utf8");

const cmake = join(root, "node_modules/expo-modules-core/android/cmake/worklets.cmake");
let cm = readFileSync(cmake, "utf8");
if (!cm.includes("WORKLETS_STABLE_API_TARGET")) {
  const anchor = "use_expo_pch(expo-modules-worklets)\n";
  if (!cm.includes(anchor)) throw new Error("[prepare-android] ancora do patch worklets nao encontrada em worklets.cmake");
  cm = cm.replace(
    anchor,
    anchor +
      "\n# expo/expo#54332: react-native-worklets >=0.15 exige WORKLETS_STABLE_API_TARGET.\n" +
      'target_compile_definitions(\n  expo-modules-worklets\n  PRIVATE\n  "WORKLETS_STABLE_API_TARGET=\\"0.14.0\\"")\n',
  );
  writeFileSync(cmake, cm, "utf8");
  console.log("[prepare-android] patch worklets.cmake aplicado (WORKLETS_STABLE_API_TARGET=0.14.0)");
}
console.log("[prepare-android] android/ regenerado + gradle.properties protegido");
