import { Branch, directory } from "./desk/office.js";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { brotliCompressSync } from "node:zlib";
function json(res, status, data) {
  let body = brotliCompressSync(JSON.stringify(data));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Encoding": "br",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(body);
}
async function request(req) {
  let chunks = [],
    length = 0;
  for await (let b of req) {
    length += b.length;
    if (length > 524288) throw Error("资料过长");
    chunks.push(b);
  }
  let value = JSON.parse(Buffer.concat(chunks));
  if (!value || typeof value !== "object" || !value.action)
    throw Error("请求格式错误");
  return value;
}
export function branchServer(app) {
  const manifest = JSON.parse(readFileSync("dist/board.json"));
  return createServer(async (req, res) => {
    const url = req.url.split("?")[0];
    if (req.method === "GET") {
      let path = url === "/" ? "/board.html" : url;
      if (!Object.hasOwn(manifest, path))
        return json(res, 404, { error: "没有此页面" });
      let asset = manifest[path];
      let type = path.endsWith("js")
        ? "text/javascript"
        : path.endsWith("css")
          ? "text/css"
          : "text/html";
      res.writeHead(200, {
        "Content-Type": type + "; charset=utf-8",
        "Content-Encoding": "br",
        "Content-Length": asset.size,
        "Cache-Control": "no-cache",
      });
      res.end(readFileSync("dist/" + asset.hash));
      return;
    }
    if (req.method !== "POST" || !["/lookup", "/commit"].includes(url))
      return json(res, 405, { error: "请通过站内业务页操作" });
    try {
      let input = await request(req);
      let result = url === "/commit" ? app.execute(input) : app.query(input);
      json(res, 200, { result, version: app.version });
    } catch (error) {
      json(res, 409, { error: error.message, version: app.version });
    }
  });
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let app = new Branch(directory(process.env.BRANCH_DIR || ".data"));
  let port = Number(process.env.PORT || 8136);
  branchServer(app).listen(port, "127.0.0.1", () =>
    console.log("模拟利率牌 http://127.0.0.1:" + port),
  );
}
