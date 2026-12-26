import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
if (!process.env.BRIDGE_CONFIG || !process.argv.includes("--confirm"))
  throw Error("Set BRIDGE_CONFIG and supply --confirm");
const home = path.dirname(path.resolve(process.env.BRIDGE_CONFIG));
const app = fileURLToPath(new URL("../", import.meta.url));
if (fs.existsSync(path.join(home, "bridge.sock")))
  throw Error("Stop the daemon and verify its socket is gone first");
for (const [dir, re] of [
  [path.join(home, "tasks"), /^[\w-]+\.(json(\.tmp)?|media)$/],
  [path.join(app, "logs"), /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_[\da-f]{8}\.log$/],
  [path.join(app, "snapshots"), /^copilot-helper-snapshot-.*\.html$/],
]) {
  if (!fs.existsSync(dir) || fs.lstatSync(dir).isSymbolicLink()) continue;
  for (const file of fs.readdirSync(dir))
    if (re.test(file)) fs.rmSync(path.join(dir, file));
}
fs.rmSync(path.join(home, "conversations.json"), { force: true });
