import test from "node:test";
import assert from "node:assert/strict";
import { Branch, directory } from "./office.js";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const target = {
  screen: "mobile",
  date: "2027-03-21",
  start: "2027-03-21",
  end: "2027-06-20",
  amount: "10000",
  product: "A",
};
function keep(id = "M1", query = target, shownId = "A2") {
  return { id, action: "keep", label: "试算留底", query, shownId, version: 1 };
}
const retract = {
  action: "edit",
  entry: {
    op: "withdraw",
    operator: "李",
    reason: "展示结束",
    id: "A2",
    prior: 1,
  },
};
function memory() {
  let state = null;
  return {
    load: () => structuredClone(state),
    store: (s) => {
      state = structuredClone(s);
    },
  };
}
test("按编号、名称和产品查询不会改变结果次序", () => {
  const app = new Branch(memory());
  const first = app.browse(target);
  assert.equal(first.items.length, 10);
  assert.equal(first.count, 124);
  const second = app.browse({ ...target, offset: 10, limit: 2 });
  assert.equal(second.items.length, 2);
  assert.equal(second.count, 124);
  assert.equal(second.offset, 10);
  assert.equal(second.items[0].id, "N007");
  const page = app.browse({ ...target, limit: 12 });
  assert.deepEqual(page.items, [...first.items, ...second.items]);
  assert.equal(app.browse({ ...target, term: " 小额 " }).count, 2);
  assert.equal(app.browse({ ...target, term: "s120" }).items[0].id, "N120");
  assert.equal(app.browse({ ...target, term: "a2" }).count, 1);
  assert.equal(app.browse({ ...target, term: "未开" }).count, 0);
  assert.throws(() => app.browse({ ...target, limit: 51 }));
  assert.throws(() => app.browse({ ...target, offset: -1 }));
});
test("只接受当时实际公告对应的回单，原样重送只留一份", () => {
  const store = memory(),
    app = new Branch(store);
  assert.throws(() => app.execute(keep("M1", target, "A1")), /公告与报价/);
  assert.equal(store.load(), null);
  const result = app.execute(keep());
  assert.equal(result.estimated.bill.interest, "38.64");
  assert.equal(result.estimated.shown.screen, "mobile");
  assert.equal(result.estimated.shown.lines[2], "年利率 1.550000%");
  assert.deepEqual(app.execute(keep()), result);
  assert.deepEqual(app.query({ action: "read", id: "M1" }), result);
  assert.throws(() => app.execute({ ...keep(), label: "更改" }), /已被/);
  assert.throws(
    () => app.execute(keep("M1", { ...target, amount: "3000" })),
    /已被/,
  );
  assert.equal(app.query({ action: "saved" }).length, 1);
  result.estimated.bill.amount = "9";
  assert.equal(app.journal.read("M1").estimated.bill.amount, "10000.00");
  assert.equal(app.version, 1);
});
test("公告撤回与另一端未交回单相遇，已保存的版本可回放", () => {
  const store = memory();
  let app = new Branch(store);
  const existing = app.execute(keep());
  const original = app.query({ action: "quote", query: target });
  const proof = {
    action: "proof",
    screen: target.screen,
    id: "A2",
    date: target.date,
    lines: original.shown.lines,
  };
  assert(app.query(proof).ok);
  assert.throws(() => app.query({ ...proof, date: "2027-03-20" }), /未挂牌/);
  app.execute(retract);
  assert.equal(app.version, 2);
  assert.throws(() => app.query(proof), /已撤回/);
  assert(app.query({ ...proof, version: 1 }).ok);
  assert.throws(() => app.execute(keep("M2")), /挂牌已变更/);
  assert.throws(() => app.query({ action: "quote", query: target }), /没有匹配/);
  assert.deepEqual(app.execute(keep()), existing);
  assert.throws(() => app.execute(retract), /更新/);
  app = new Branch(store);
  assert.equal(app.version, 2);
  assert.deepEqual(app.journal.read("M1").estimated, original);
  assert.deepEqual(
    app.query({ action: "events", product: "A" }).map((r) => r.closed?.version),
    [undefined, 2, undefined],
  );
  assert.equal(app.query({ action: "saved" }).length, 1);
  assert.equal(app.query({ action: "matrix", ...target })[0].cards[0].id, "A3");
});
test("历史回单比较计入尾段并保留各自挂牌原文", () => {
  const app = new Branch(memory());
  app.execute(keep());
  app.execute(keep("M2", { ...target, product: "B", screen: "wall" }, "B1"));
  app.execute(keep("M3", { ...target, product: "C" }, "C1"));
  app.execute(keep("M4", { ...target, end: "2027-06-21" }));
  app.execute(retract);
  const view = app.query({ action: "compare", id: "M1", other: "M2" });
  assert.equal(view.left.estimated.shown.screen, "mobile");
  assert.equal(view.right.estimated.shown.screen, "wall");
  assert.equal(view.left.estimated.bill.interest, "38.64");
  assert.equal(view.right.estimated.bill.periods.at(-1).days, 1);
  assert.equal(view.summary.rightPeriods, 4);
  assert.equal(view.summary.higher, "right");
  assert.throws(() => app.journal.compare("M1", "M3"), /跨存贷/);
  assert.throws(() => app.journal.compare("M1", "M4"), /期限不同/);
  assert.throws(() => app.journal.read("M5"), /找不到/);
});
test("写入失败不改变活动公告和历史回单", () => {
  const store = memory();
  const app = new Branch(store);
  const saved = app.execute(keep());
  const persist = store.store;
  store.store = () => {
    throw Error("空间不足");
  };
  assert.throws(() => app.execute(keep("M2")), /空间不足/);
  assert.throws(() => app.execute(retract), /空间不足/);
  assert.equal(app.version, 1);
  assert.equal(app.journal.list().length, 1);
  assert.deepEqual(app.journal.read("M1"), saved);
  assert.equal(new Branch(store).version, 1);
  store.store = persist;
  app.execute(retract);
  assert.equal(new Branch(store).version, 2);
});
test("存档回放拒绝截断、重复回单及金额不一致", () => {
  const store = memory();
  new Branch(store).execute(keep());
  const original = store.load();
  assert.throws(() => new Branch({ load: () => ({ receipts: [] }) }), /不完整/);
  const repeated = structuredClone(original);
  repeated.receipts.push(original.receipts[0]);
  assert.throws(() => new Branch({ load: () => repeated }), /回单号重复/);
  const changed = structuredClone(original);
  changed.receipts[0].estimated.bill.total = "0.00";
  assert.throws(() => new Branch({ load: () => changed }), /不符/);
  const later = structuredClone(original);
  later.receipts[0].version = 2;
  assert.throws(() => new Branch({ load: () => later }));
  assert.equal(new Branch(store).journal.list().length, 1);
});
test("重启读取上一次完整写入，未替换的临时文件不参与回放", (t) => {
  const path = mkdtempSync(join(tmpdir(), "rate-"));
  t.after(() => rmSync(path, { recursive: true }));
  const app = new Branch(directory(path));
  const one = app.execute(keep());
  writeFileSync(join(path, "office.json.new"), "{");
  const restart = new Branch(directory(path));
  assert.deepEqual(restart.journal.read("M1"), one);
  restart.execute(retract);
  assert.equal(new Branch(directory(path)).version, 2);
  writeFileSync(join(path, "office.json"), "{");
  assert.throws(() => new Branch(directory(path)), SyntaxError);
});
test("局部换牌后柜台和手机端分别出具新旧文案", () => {
  const store = memory();
  const app = new Branch(store);
  const original = app.execute(keep());
  const current = app.cal.find("A2");
  const phone = {
    ...current,
    id: "PHONE",
    targets: ["mobile"],
    price: { ...current.price, annual: "1.65" },
  };
  const other = { ...current, id: "LOCAL", targets: ["counter", "wall"] };
  app.execute({
    action: "edit",
    entry: {
      prior: 1,
      op: "issue",
      operator: "陈",
      retire: ["A2"],
      rows: [phone, other],
    },
  });
  const one = app.execute({ ...keep("R2", target, "PHONE"), version: 2 });
  const two = app.execute({
    ...keep("R3", { ...target, screen: "counter" }, "LOCAL"),
    version: 2,
  });
  assert.equal(one.estimated.shown.lines[2], "年利率 1.650000%");
  assert.equal(two.estimated.shown.lines[1], "年利率 1.550000%");
  const replay = new Branch(store);
  assert.deepEqual(replay.journal.read("M1"), original);
  assert.equal(replay.journal.compare("R2", "R3").summary.higher, "left");
  assert.equal(replay.journal.compare("R3", "M1").summary.delta, "0.00");
  assert.equal(replay.journal.list().length, 3);
  assert.equal(
    replay.query({ action: "matrix", ...target })[1].cards[0].id,
    "PHONE",
  );
  assert.equal(
    replay.query({ action: "matrix", ...target, version: 1 })[1].cards[0].id,
    "A2",
  );
});
