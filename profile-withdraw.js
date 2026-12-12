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
const see = (p, label) => p.getByText(label, { exact: false }).first().waitFor();
const fill = (p, label, value) => p.getByLabel(label).fill(value);

// 以有尾段的周期储蓄 B（30 天转入）为例，覆盖转息前/后同额支取。
const openCert = {
  action: "openCert",
  id: "TAIL1",
  label: "尾段周期单",
  product: "B",
  screen: "counter",
  start: "2027-03-21",
  end: "2027-12-21",
  amount: "30000.00",
  unit: "1000.00",
  floor: "5000.00",
  partialCount: 4,
  batches: [
    { id: "P1", start: "2027-03-21", amount: "20000.00", guardDays: 40, earliest: 0, maxUses: 4 },
    { id: "P2", start: "2027-04-20", amount: "10000.00", guardDays: 20, earliest: 0, maxUses: 4 },
  ],
};
const storage = {
  archive: null,
  load() {
    return this.archive ? structuredClone(this.archive) : null;
  },
  store(s) {
    this.archive = structuredClone(s);
  },
};
const server = branchServer(new Branch(storage));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port;
const post = async (path, body) => {
  const r = await fetch(new URL(path, url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data.result;
};

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 3 });
  const transferred = [];
  page.on("response", (response) => {
    const info = response.headers();
    transferred.push({
      name: new URL(response.url()).pathname,
      bytes: Number(info["content-length"]),
      kind: new URL(response.url()).pathname.endsWith(".js") ? "script" : "other",
    });
  });

  // 服务端先把模拟存单开好，柜台页首次进入“部分支取”。
  await post("/commit", openCert);
  await page.goto(url + "/?screen=counter");
  await see(page, "试算 A3");
  await click(page, "部分支取");
  await see(page, "开立模拟存单");
  await see(page, "尾段周期单");
  assert.equal(await page.getByRole("option", { name: /TAIL1/ }).count(), 1);

  // 首次进入部分支取只应新拉一个脚本，且按服务端 Brotli 实体不超过 10 KiB。
  const newScript = transferred.filter((e) => e.name === "/withdraw.js");
  assert.equal(newScript.length, 1);
  assert(newScript[0].bytes <= 10240, "新增脚本超过 10 KiB");
  console.log(JSON.stringify({ stage: "首次进入部分支取", withdrawBytes: newScript[0].bytes }));

  // 刚转息前（2027-04-19，首个 30 天周期 2027-04-20 之前）领相同净额。
  const before = await post("/lookup", { action: "plan", id: "TAIL1", payDate: "2027-04-19", target: "4000.00" });
  // 转息后（2027-04-21）领相同净额，应多出一笔周期转入并触发利息收回。
  const after = await post("/lookup", { action: "plan", id: "TAIL1", payDate: "2027-04-21", target: "4000.00" });
  assert.ok(before.options.length && after.options.length);
  console.log(JSON.stringify({ stage: "转息前后同额试算", before: before.options[0].net, after: after.options[0].net }));

  // 锁住一笔两次都能兑现的拆分：两条线分别落在两个批次，各自分次实付。
  // 显式选 P1（已过 2027-04-20 转息，会触发周期利息收回）+ P2，便于两次分别确认。
  const splitLines = [
    { batch: "P1", principal: "3000.00", guardDays: 31 },
    { batch: "P2", principal: "2000.00", guardDays: 1 },
  ];
  await post("/commit", {
    action: "reserve",
    id: "TAIL1",
    requestId: "TWICE1",
    kind: "withdraw",
    wanted: "5000.00",
    payDate: "2027-04-21",
    lines: splitLines,
  });
  const batches = splitLines.map((l) => l.batch);
  assert.ok(batches.length >= 1);
  // 第一次实付。
  const pay1 = await post("/commit", {
    action: "pay", id: "TAIL1", requestId: "TWICE1", paymentId: "PAYA",
    payDate: "2027-04-21", batches: [batches[0]],
  });
  const req1 = pay1.requests.find((r) => r.id === "TWICE1");
  assert.equal(req1.status, batches.length > 1 ? "retained" : "paid");
  // 若有第二条线，第二次实付后整笔结清；否则直接验证已结清。
  if (batches.length > 1) {
    const pay2 = await post("/commit", {
      action: "pay", id: "TAIL1", requestId: "TWICE1", paymentId: "PAYB",
      payDate: "2027-04-22", batches: [batches[1]],
    });
    assert.equal(pay2.requests.find((r) => r.id === "TWICE1").status, "paid");
  }
  console.log(JSON.stringify({ stage: "两次都兑现的拆分锁定并分次实付", batches }));

  // 重开存档：查得出每次用了哪些本金、扣回过哪段利息，以及剩余次数。
  const reopened = new Branch(storage);
  const view = reopened.query({ action: "cert", id: "TAIL1" });
  const done = view.requests.find((r) => r.id === "TWICE1");
  assert.equal(done.status, "paid");
  const usedBatches = done.paid.flatMap((p) => p.lines.map((l) => l.batch));
  assert.deepEqual(usedBatches.sort(), [...batches].sort());
  const hasCycle = view.interest.some((it) => it.capDate === "2027-04-20");
  assert.ok(hasCycle, "转息后应留存 2027-04-20 的周期转入账");
  const clawed = done.paid.some((p) => p.lines.some((l) => l.claw.length > 0));
  assert.ok(clawed, "应记录扣回的周期利息段");
  console.log(
    JSON.stringify({
      stage: "重开回读",
      usedBatches,
      usesLeft: view.batches.map((b) => b.id + "=" + b.usesLeft),
      held: view.batches.map((b) => b.id + ":" + b.held),
      cycleLedger: view.interest.length,
    }),
  );

  // 页面回读仍能看到台账与实付明细，且没有前端报错。
  await page.reload();
  await click(page, "部分支取");
  await see(page, "实付 PAYA");
  await see(page, "周期利息账");
  assert.equal(await page.getByRole("option", { name: /TAIL1/ }).count(), 1);
  assert.deepEqual(errors, []);

  // 预算核对：日常回单回读脚本仍只走原有文件，新增部分不影响其预算。
  const scripts = transferred.filter((e) => e.kind === "script").map((e) => e.name);
  console.log(JSON.stringify({ stage: "脚本预算", scripts: [...new Set(scripts)] }));
  await context.close();
} finally {
  server.close();
  await browser.close();
}
