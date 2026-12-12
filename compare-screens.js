import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { Branch } from "./desk/office.js";
import { branchServer } from "./branch.js";
const { chromium } = createRequire(import.meta.url)(
  process.env.RATE_PLAYWRIGHT ||
    "/opt/ccusr/browser-runtime/node_modules/playwright",
);
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
const see = (p, label) => p.getByText(label, { exact: true }).first().waitFor();
const fill = (p, label, value) => p.getByLabel(label).fill(value);
async function screen(width, url) {
  const context = await browser.newContext({ viewport: { width, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  let errors = [];
  let entries = [];
  let steps = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("requestfailed", (req) => errors.push(req.url()));
  page.on("response", (response) => {
    const name = new URL(response.url()).pathname;
    const info = response.headers();
    entries.push({
      name,
      bytes: Number(info["content-length"]),
      encoding: info["content-encoding"],
      code: response.status(),
      time: Date.now(),
    });
  });
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 3 });
  await page.addInitScript(() => {
    window.profile = { long: [], shifts: [] };
    const tasks = new PerformanceObserver((list) => {
      for (const task of list.getEntries())
        profile.long.push({ at: task.startTime, duration: task.duration });
    });
    tasks.observe({ type: "longtask", buffered: true });
    const shifts = new PerformanceObserver((list) => {
      for (const movement of list.getEntries())
        profile.shifts.push({
          at: movement.startTime,
          value: movement.value,
          input: movement.hadRecentInput,
        });
    });
    shifts.observe({ type: "layout-shift", buffered: true });
  });
  let checkpoint = 0;
  let prior = 0;
  async function settle(stage, budget, files) {
    const data = await page.evaluate(
      (since) =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const resources = performance
                .getEntriesByType("resource")
                .filter((r) => r.responseEnd > since)
                .map((r) => [
                  new URL(r.name).pathname,
                  Math.round(r.startTime),
                  Math.round(r.responseEnd),
                  r.encodedBodySize,
                ]);
              resolve({
                at: performance.now(),
                resources,
                viewport: innerWidth,
                scroll: document.documentElement.scrollWidth,
                visible: document.querySelector("#body").innerText.slice(0, 80),
                notice: document.querySelector("#note").textContent,
                long: profile.long.filter((e) => e.at >= since),
                shifts: profile.shifts.filter((e) => e.at >= since),
              });
            }),
          ),
        ),
      prior,
    );
    prior = data.at;
    const network = entries.slice(checkpoint);
    checkpoint = entries.length;
    let scripts = network.filter((e) => e.name.endsWith(".js"));
    for (let item of scripts) {
      assert.equal(item.code, 200);
      assert.equal(item.encoding, "br");
      assert(item.bytes > 0);
    }
    let bytes = scripts.reduce((sum, x) => sum + x.bytes, 0);
    const report = { stage, bytes, budget, network, ...data };
    steps.push(report);
    console.log(JSON.stringify(report));
    assert.deepEqual(scripts.map((e) => e.name).sort(), files.sort());
    assert(bytes <= budget, stage + " 超出脚本预算");
    assert.deepEqual(errors, []);
  }
  await page.goto(url);
  await see(page, "试算 A2");
  await settle("当日手机牌", 3072, ["/board.js", "/common.js"]);
  return { page, settle, steps, context };
}
async function quote(p, code, amount, end) {
  await click(p, "试算 " + code);
  await fill(p, "试算本金", amount);
  await fill(p, "到期日", end);
  await click(p, "计算到期金额");
  await see(p, "留存回单");
}
async function keep(p, id) {
  await fill(p, "自定回单号", id);
  await click(p, "留存回单");
  await see(p, "已留存 " + id);
}
async function download(p, name) {
  const incoming = p.waitForEvent("download");
  await click(p, name);
  const file = await incoming;
  return JSON.parse(await readFile(await file.path(), "utf8"));
}
async function checkBoard(p, settle) {
  await p.locator("#date").fill("2027-03-20");
  await see(p, "试算 A1");
  await see(p, "计息年 360 天");
  assert.equal(await p.locator("[data-id=A2]").count(), 0);
  await p.locator("#date").fill("2027-03-21");
  await see(p, "试算 A3");
  await see(p, "年利率 1.550000%");
  await click(p, "下页");
  await see(p, "上页");
  await fill(p, "查名称", "S120");
  await see(p, "试算 N120");
  assert.equal(await p.locator("article").count(), 1);
  await fill(p, "查名称", "");
  for (let choice of ["wall", "mobile", "counter"])
    await p.selectOption("#screen", choice);
  await p.locator(".counter [data-id=A2]").waitFor();
  assert.match(await p.locator("[data-id=A2]").innerText(), /日利率约/);
  await settle("跨日、翻页和三端切换", 0, []);
}
async function pair(p, settle) {
  const end = "2027-06-20";
  await quote(p, "A2", "50000", end);
  await see(p, "按金额与期限匹配到另一档 A3");
  await see(p, "利息 211.92 元");
  await settle("大额重选", 2048, ["/calculator.js"]);
  await fill(p, "试算本金", "10000");
  assert.equal(await p.getByText("留存回单").count(), 0);
  await click(p, "计算到期金额");
  await see(p, "利息 38.64 元");
  await keep(p, "FIRST");
  await click(p, "利率牌");
  await quote(p, "B1", "10000", end);
  await p.getByText("查看 4 个计息段").click();
  assert.match(
    await p.locator("details[open]").innerText(),
    /2027-06-19 → 2027-06-20\s+1 天 · 尾段/,
  );
  await keep(p, "SECOND");
  await click(p, "回单簿");
  await click(p, "同额同期对照");
  const a = await download(p, "下载 FIRST");
  const b = await download(p, "下载 SECOND");
  assert.equal(a.estimated.shown.id, "A2");
  assert.equal(b.estimated.shown.id, "B1");
  assert.equal(b.estimated.bill.periods.length, 4);
  const diff = (Number(b.estimated.bill.interest) - 38.64).toFixed(2);
  await see(p, "第二份利息减第一份 " + diff + " 元");
  await settle("同期回读下载", 1536, ["/history.js"]);
  return a;
}
async function comparison(p, settle) {
  await click(p, "渠道校对");
  await p.getByText("核对 A2 · 手机页", { exact: true }).click();
  const audit = p.locator("details[open]");
  const actual = audit.locator("textarea");
  const wording = await actual.inputValue();
  assert.match(wording, /1.550000%/);
  await actual.fill(wording.replace("1.55", "1.75"));
  await click(audit, "逐行核对");
  await see(p, "有 1 处不一致");
  const error = await download(p, "保存核对结果");
  assert.equal(error.result.differences[0].line, 3);
  await actual.fill(wording);
  await click(audit, "逐行核对");
  await see(p, "逐行一致");
  await settle("三端文字核对", 1536, ["/review.js"]);
}
async function replacement(p, settle) {
  await click(p, "公告管理");
  await click(p, "取作草稿 A2");
  let field = p.locator("textarea");
  let draft = JSON.parse(await field.inputValue());
  draft[0].price.annual = "1.62";
  await field.fill(JSON.stringify(draft));
  await click(p, "确认发行");
  await see(p, "已登记第 2 版");
  await click(p, "利率牌");
  await see(p, "试算 A2X");
  await see(p, "年利率 1.620000%");
  await settle("另一终端替换小额档", 1536, ["/manage.js"]);
}
async function run(width) {
  let archive = null;
  const storage = {
    load: () => archive,
    store: (s) => {
      archive = s;
    },
  };
  const server = branchServer(new Branch(storage));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let url = "http://127.0.0.1:" + server.address().port;
  let client, operator;
  try {
    client = await screen(width, url);
    const { page: p, settle } = client;
    await checkBoard(p, settle);
    const saved = await pair(p, settle);
    await comparison(p, settle);
    await click(p, "利率牌");
    await quote(p, "A2", "10000", "2027-06-20");
    operator = await screen(1280, url);
    await replacement(operator.page, operator.settle);
    await fill(p, "自定回单号", "LATE");
    await click(p, "留存回单");
    await see(p, "挂牌已变更，请重新试算");
    await click(p, "回单簿");
    await click(p, "查看第一份");
    const old = await download(p, "下载 FIRST");
    assert.deepEqual(old, saved);
    const restored = new Branch(storage);
    assert.equal(restored.version, 2);
    assert.equal(restored.query({ action: "saved" }).length, 2);
    assert.deepEqual(restored.query({ action: "read", id: "FIRST" }), saved);
    await settle("拒绝旧报价并保留旧回单", 0, []);
    return {
      width,
      stages: client.steps.map((x) => [x.stage, x.bytes]),
      desk: operator.steps.at(-1).bytes,
    };
  } finally {
    await operator?.context.close();
    await client?.context.close();
    server.close();
  }
}
try {
  const results = [];
  for (const width of [390, 1280, 390]) results.push(await run(width));
  console.log(JSON.stringify({ results }));
} finally {
  await browser.close();
}
