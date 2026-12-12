import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync } from "node:zlib";
import { createHash } from "node:crypto";
const files = [
  "board.html",
  "type.css",
  "board.js",
  "common.js",
  "calculator.js",
  "history.js",
  "review.js",
  "manage.js",
  "withdraw.js",
];
mkdirSync("dist", { recursive: true });
const manifest = {};
for (let path of files) {
  const input = readFileSync("channels/" + path);
  let deps = [];
  if (path.endsWith(".js")) {
    for (let [, name] of input.toString().matchAll(/["']\.\/([a-z]+\.js)["']/g)) {
      if (!files.includes(name)) throw Error("缺前端依赖 " + name);
      deps.push(name);
    }
  }
  let body = brotliCompressSync(input);
  let hash = createHash("sha256").update(body).digest("hex");
  writeFileSync("dist/" + hash, body);
  manifest["/" + path] = { deps, size: body.length, source: input.length, hash };
}
writeFileSync("dist/board.json", JSON.stringify(manifest));
console.table(manifest);
