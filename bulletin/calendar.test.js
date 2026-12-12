import test from "node:test";
import assert from "node:assert/strict";
import { Calendar, eligible } from "./calendar.js";
import { fixture } from "./samples.js";
import { matrix, card, verify } from "./signage.js";
const issue = (prior, rows, retire = []) => ({
  op: "issue",
  operator: "小周",
  rows,
  prior,
  retire,
});
const withdraw = (prior, id, reason = "换季") => ({
  op: "withdraw",
  operator: "小蔡",
  prior,
  id,
  reason,
});
const today = "2027-03-21";
const row = {
  ...fixture().rows[1],
  targets: ["mobile"],
  minDays: 10,
  maxDays: 30,
};
const query = {
  product: "A",
  date: today,
  start: today,
  end: "2027-04-01",
  screen: "mobile",
  amount: "2500",
};
test("按天起止且两端金额均计入", () => {
  const cal = new Calendar([fixture()]);
  assert.equal(cal.version, 1);
  assert.equal(cal.active().length, 125);
  assert.equal(cal.list(query).length, 124);
  assert.equal(cal.list({ ...query, date: "2027-03-20" }).length, 123);
  assert.equal(cal.select(query).id, "A2");
  assert.equal(
    cal.select({ ...query, date: "2027-03-20", start: "2027-03-20" }).id,
    "A1",
  );
  assert.equal(cal.select({ ...query, amount: "49999.99" }).id, "A2");
  assert.equal(cal.select({ ...query, amount: "50000.00" }).id, "A3");
  assert.equal(cal.select({ ...query, amount: "1000000" }).id, "A3");
  assert.throws(() => cal.select({ ...query, amount: "1000000.01" }), /没有匹配/);
  assert.throws(() => cal.select({ ...query, date: "2027-03-22" }), /起息日/);
  assert.equal(cal.list({ ...query, date: "2030-01-01" }).length, 0);
  assert.equal(cal.list({ ...query, category: "loan" }).length, 41);
});
test("只要一个维度不相交就可共用产品代号", () => {
  const second = { ...row, id: "X" };
  const alternatives = [
    { ...second, targets: ["wall"] },
    { ...second, from: "2030-01-01", to: "2030-02-01" },
    { ...second, min: "50000", max: "70000" },
    { ...second, minDays: 31, maxDays: 45 },
    { ...second, minDays: 1, maxDays: 9 },
    { ...second, product: "Z" },
  ];
  for (const next of alternatives) {
    const cal = new Calendar([issue(0, [row, next])]);
    assert.equal(cal.active().length, 2);
    assert.equal(cal.select(query).id, "A2");
  }
  assert(eligible(row, "mobile", today, 100n, 10));
  assert(eligible(row, "mobile", today, 4999999n, 30));
  assert(!eligible(row, "mobile", today, 99n, 10));
  assert(!eligible(row, "mobile", today, 100n, 31));
  assert(!eligible(row, "counter", today, 100n, 10));
});
test("只交于一天、一分或一个期限也要挡住歧义", () => {
  for (let overlap of [
    { minDays: 30, maxDays: 40 },
    { minDays: 1, maxDays: 10 },
    { min: "49999.99", max: "70000" },
    { from: "2029-12-31" },
    { targets: ["wall", "mobile"] },
  ]) {
    let other = { ...row, id: "C", ...overlap };
    assert.throws(() => new Calendar([issue(0, [row, other])]), /冲突 A2/);
    let cal = new Calendar([issue(0, [row])]);
    assert.throws(() => cal.post(issue(1, [other])), /冲突/);
    assert.equal(cal.version, 1);
    assert.equal(cal.active().length, 1);
  }
});
test("多档换版只在全部新档合规后生效", () => {
  let cal = new Calendar([fixture()]);
  let next = { ...row, id: "NX" };
  let conflict = { ...next, id: "NY", minDays: 25 };
  assert.throws(() => cal.post(issue(1, [next, conflict], ["A2", "A3"])), /冲突/);
  assert.equal(cal.find("A2").closed, null);
  assert.equal(cal.find("A3").closed, null);
  assert.throws(() => cal.find("NX"));
  assert.throws(() => cal.post(issue(1, [next], ["A2", "UNKNOWN"])));
  assert.throws(() => cal.post(issue(1, [next], ["A2", "A2"])));
  assert.throws(() => cal.post(issue(1, [row], ["A2"])), /已用/);
  assert.equal(cal.version, 1);
  let event = issue(1, [next], ["A2"]);
  assert.deepEqual(cal.post(event), { version: 2, changes: ["NX"] });
  event.rows[0].title = "外部改名";
  assert.equal(cal.select(query).id, "NX");
  assert.equal(cal.select({ ...query, version: 1 }).id, "A2");
  assert.equal(cal.find("A2", 1).closed, null);
  assert.equal(cal.find("A2").closed.why, "换版");
  assert.equal(cal.find("A3").closed, null);
  assert.throws(() => cal.find("NX", 1));
  assert.throws(() => cal.select({ ...query, screen: "wall" }));
  assert.throws(() => cal.post(withdraw(1, "NX")), /另有更新/);
  assert.deepEqual(new Calendar(cal.history).all(), cal.all());
});
test("撤回保留编号和产品类别，不得撤销两次", () => {
  let cal = new Calendar([issue(0, [row])]);
  assert.throws(() => cal.post(withdraw(1, "A2", "   ")));
  cal.post(withdraw(1, "A2"));
  assert.equal(cal.active().length, 0);
  assert.equal(cal.active(1).length, 1);
  assert.deepEqual(cal.find("A2").closed, {
    version: 2,
    operator: "小蔡",
    why: "换季",
  });
  assert.throws(() => cal.post(withdraw(2, "A2")), /已撤/);
  assert.throws(() => cal.post(issue(2, [row])), /已用/);
  assert.throws(
    () => cal.post(issue(2, [{ ...row, id: "K", category: "loan" }])),
    /类别/,
  );
  let returned = cal.find("A2");
  returned.closed.why = "误改";
  assert.equal(cal.find("A2").closed.why, "换季");
  assert.throws(() => cal.all(3));
});
test("拒绝错误公告，保留空版本", () => {
  const cal = new Calendar();
  for (let bad of [
    { targets: [] },
    { targets: ["mobile", "mobile"] },
    { targets: ["off"] },
    { id: "a" },
    { product: "" },
    { category: "other" },
    { from: row.to },
    { min: "50000" },
    { minDays: 0 },
    { minDays: 31 },
    { maxDays: 3661 },
    { title: " " },
    { price: { ...row.price, basis: 366 } },
  ]) {
    assert.throws(() => cal.post(issue(0, [{ ...row, ...bad }])));
  }
  assert.throws(() => cal.post(issue(0, [])));
  assert.throws(() => cal.post(issue(0, [row, row])));
  assert.equal(cal.version, 0);
  assert.equal(cal.active().length, 0);
});
test("渠道文案按真实行序检出漏行和多行", () => {
  const cal = new Calendar([fixture()]);
  let display = matrix(cal, query);
  const [wall, mobile, counter] = display.map((x) => x.cards[0]);
  assert.equal(wall.lines[1], "年利率 1.550000%");
  assert.equal(mobile.lines[2], wall.lines[1]);
  assert.match(counter.lines[2], /日利率约/);
  assert.equal(counter.lines.at(-1), "每次转入或到期时四舍五入到分");
  const source = cal.find("A2");
  assert(verify(source, "mobile", mobile.lines).ok);
  const mismatch = verify(source, "mobile", wall.lines);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.differences[0].line, 2);
  let missing = verify(source, "counter", counter.lines.slice(0, -1));
  assert.deepEqual(missing.differences, [
    { line: 9, wanted: counter.lines.at(-1), actual: null },
  ]);
  let extra = verify(source, "wall", [...wall.lines, "临时"]);
  assert.deepEqual(extra.differences, [
    { line: 8, wanted: null, actual: "临时" },
  ]);
  assert.throws(() => verify(source, "wall", [12]));
  assert.throws(() => card(row, "wall"));
});
test("局部挂牌的渠道对照不能借用别处价格", () => {
  const cal = new Calendar([issue(0, [row])]);
  const view = matrix(cal, query);
  assert.deepEqual(
    view.map((x) => x.cards.length),
    [0, 1, 0],
  );
  assert.equal(view[1].cards[0].screen, "mobile");
  cal.post(withdraw(1, "A2"));
  assert.deepEqual(matrix(cal, { ...query, version: 1 }), view);
  assert(matrix(cal, query).every((x) => !x.cards.length));
});
