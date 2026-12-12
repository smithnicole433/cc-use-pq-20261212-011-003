import test from "node:test";
import assert from "node:assert/strict";
import { Certificates } from "./certificates.js";
import { Calendar } from "../bulletin/calendar.js";
import { fixture } from "../bulletin/samples.js";

function vault() {
  return new Certificates(new Calendar([fixture()]));
}
const simpleOpen = {
  id: "D1",
  label: "模拟定期",
  product: "A",
  screen: "counter",
  start: "2027-03-21",
  end: "2027-12-21",
  amount: "20000.00",
  unit: "1000.00",
  floor: "5000.00",
  partialCount: 3,
  batches: [
    { id: "P1", start: "2027-03-21", amount: "12000.00", guardDays: 30, earliest: 0, maxUses: 3 },
    { id: "P2", start: "2027-04-20", amount: "8000.00", guardDays: 15, earliest: 7, maxUses: 2 },
  ],
};
const cycleOpen = {
  ...simpleOpen,
  id: "B1",
  product: "B",
  batches: [
    { id: "P1", start: "2027-03-21", amount: "12000.00", guardDays: 40, earliest: 0, maxUses: 3 },
    { id: "P2", start: "2027-04-20", amount: "8000.00", guardDays: 20, earliest: 0, maxUses: 2 },
  ],
};

test("开单校验转入本金之和、编号与剩余起存额", () => {
  const v = vault();
  assert.throws(() => v.open({ ...simpleOpen, batches: [{ ...simpleOpen.batches[0], amount: "1" }] }), /之和/);
  assert.throws(() => v.open({ ...simpleOpen, id: "lower" }), /编号/);
  v.open(simpleOpen);
  assert.throws(() => v.open(simpleOpen), /已用/);
  const view = v.view("D1");
  assert.equal(view.spec.notice, "A2");
  assert.equal(view.batches[0].held, "12000.00");
  assert.equal(view.batches[0].guardPool, "36000000");
});

test("保息段用原利率、超出天用提前牌价，且均为单利取分", () => {
  const v = vault();
  v.open({
    ...simpleOpen,
    id: "RATE1",
    amount: "10000.00",
    floor: "1000.00",
    batches: [
      { id: "P1", start: "2027-03-21", amount: "10000.00", guardDays: 30, earliest: 0, maxUses: 3 },
    ],
  });
  // P1 起息 2027-03-21，支取 2027-05-01 共 41 天，保息 30 天、提前 11 天。
  const plan = v.plan({ id: "RATE1", payDate: "2027-05-01", target: "1000.00" });
  const line = plan.options[0].lines[0];
  assert.equal(line.batch, "P1");
  assert.equal(line.principal, "1000.00");
  assert.equal(line.days, 41);
  assert.equal(line.guardDays, 30);
  // 1000 元：保息 1.55%*30/365（A2 档）、提前 0.30%*11/365
  const kept = Math.round(((1000 * 0.0155 * 30) / 365) * 100) / 100;
  const cut = Math.round(((1000 * 0.003 * 11) / 365) * 100) / 100;
  assert.equal(line.kept, kept.toFixed(2));
  assert.equal(line.cut, cut.toFixed(2));
  assert.equal(line.boardNotice, "EA1");
});

test("目标净额落在单位之间时给出相邻可领金额和限制原因", () => {
  const v = vault();
  v.open(simpleOpen);
  const plan = v.plan({ id: "D1", payDate: "2027-05-01", target: "5000.00" });
  assert.equal(plan.exact, false);
  assert.ok(plan.neighbors);
  assert.match(plan.neighbors.limits.join(""), /单位取整/);
  const below = Number(plan.neighbors.below.net);
  const above = Number(plan.neighbors.above.net);
  assert.ok(below < 5000 && above > 5000);
});

test("保息天数、本金、起存额、最早可领日和次数共同约束拆分", () => {
  const v = vault();
  v.open(simpleOpen);
  const base = { id: "D1", kind: "withdraw", wanted: "2000", payDate: "2027-05-01" };
  assert.throws(
    () => v.reserve({ ...base, requestId: "R1", lines: [{ batch: "P1", principal: "2000.00", guardDays: 31 }] }),
    /可保息/,
  );
  assert.throws(
    () => v.reserve({ ...base, requestId: "R2", payDate: "2027-04-21", lines: [{ batch: "P2", principal: "1000.00", guardDays: 0 }] }),
    /最早可领/,
  );
  // 留下本金不足剩余起存额：P2 持 8000，取 4000 后余 4000 < 5000。
  assert.throws(
    () => v.reserve({ ...base, requestId: "R3", lines: [{ batch: "P2", principal: "4000.00", guardDays: 0 }] }),
    /剩余起存额/,
  );
  v.reserve({ ...base, requestId: "R4", lines: [{ batch: "P1", principal: "2000.00", guardDays: 30 }] });
  // 保留中的份额占一次，maxUses=3，再来 3 笔必被挡。
  v.reserve({ ...base, requestId: "R5", lines: [{ batch: "P1", principal: "1000.00", guardDays: 0 }] });
  v.reserve({ ...base, requestId: "R6", lines: [{ batch: "P1", principal: "1000.00", guardDays: 0 }] });
  assert.throws(
    () => v.reserve({ ...base, requestId: "R7", lines: [{ batch: "P1", principal: "1000.00", guardDays: 0 }] }),
    /次数/,
  );
});

test("周期储蓄在付款时补转入，并按比例收回已领周期利息", () => {
  const v = vault();
  v.open(cycleOpen);
  const plan = v.plan({ id: "B1", payDate: "2027-05-05", target: "6000.00" });
  const opt = plan.options.find((o) => o.lines.some((l) => l.batch === "P1"));
  v.reserve({
    id: "B1",
    requestId: "Q1",
    kind: "withdraw",
    wanted: opt.net,
    payDate: "2027-05-05",
    lines: opt.lines.map((l) => ({ batch: l.batch, principal: l.principal, guardDays: l.guardDays })),
  });
  const view = v.pay({ id: "B1", requestId: "Q1", paymentId: "PAY1", payDate: "2027-05-05" });
  // 2027-04-20 已发生一次 30 天周期转入。
  assert.ok(view.interest.some((it) => it.capDate === "2027-04-20" && it.status === "held"));
  const paid = view.requests.find((r) => r.id === "Q1").paid[0];
  for (const line of paid.lines) {
    if (line.batch !== "P1") continue;
    // 取走一半本金，应收回该批次一半的周期利息，且不能再当作新本金。
    const provisional = Number(line.provisional);
    const expectedClaw = (provisional * Number(line.principal)) / 12000;
    assert.ok(Math.abs(Number(line.clawTarget) - expectedClaw) < 0.01);
    assert.ok(line.claw.length >= 1);
    assert.equal(
      Number(line.net),
      Number((Number(line.principal) + Number(line.interest) - Number(line.clawTarget)).toFixed(2)),
    );
  }
});

test("同一预约可分次确认实付，撤回未付部分且整笔未付不占次数", () => {
  const v = vault();
  v.open(simpleOpen);
  v.reserve({
    id: "D1", requestId: "Q1", kind: "withdraw", wanted: "4000", payDate: "2027-05-01",
    lines: [
      { batch: "P1", principal: "2000.00", guardDays: 30 },
      { batch: "P2", principal: "2000.00", guardDays: 15 },
    ],
  });
  let view = v.pay({ id: "D1", requestId: "Q1", paymentId: "PAY1", payDate: "2027-05-01", batches: ["P1"] });
  let req = view.requests.find((r) => r.id === "Q1");
  assert.equal(req.status, "retained");
  assert.deepEqual(req.paid[0].lines.map((l) => l.batch), ["P1"]);
  assert.throws(
    () => v.pay({ id: "D1", requestId: "Q1", paymentId: "PAY2", payDate: "2027-05-01", batches: ["P1"] }),
    /重复确认/,
  );
  view = v.void({ id: "D1", requestId: "Q1" });
  req = view.requests.find((r) => r.id === "Q1");
  assert.equal(req.status, "paid");
  assert.deepEqual(req.voided, ["P2"]);
  // 整笔未付的预约撤回不占次数。
  v.reserve({ id: "D1", requestId: "Q2", kind: "withdraw", wanted: "1000", payDate: "2027-06-01", lines: [{ batch: "P1", principal: "1000.00", guardDays: 0 }] });
  view = v.void({ id: "D1", requestId: "Q2" });
  assert.equal(view.requests.find((r) => r.id === "Q2").status, "void");
  const usesAfterVoid = view.batches.find((b) => b.id === "P1").usesLeft;
  assert.equal(usesAfterVoid, 2); // maxUses 3，仅 Q1 的 P1 占一次
});

test("事件日志重开后逐笔还原本金、保息池、次数与利息冲回", () => {
  const v = vault();
  v.open(cycleOpen);
  const plan = v.plan({ id: "B1", payDate: "2027-05-05", target: "3000.00" });
  const opt = plan.options[0];
  v.reserve({ id: "B1", requestId: "Q1", kind: "withdraw", wanted: opt.net, payDate: "2027-05-05", lines: opt.lines.map((l) => ({ batch: l.batch, principal: l.principal, guardDays: l.guardDays })) });
  const before = v.pay({ id: "B1", requestId: "Q1", paymentId: "PAY1", payDate: "2027-05-05" });
  const replayed = new Certificates(new Calendar([fixture()]), v.events());
  const after = replayed.view("B1");
  assert.deepEqual(after.batches, before.batches);
  assert.deepEqual(after.requests, before.requests);
  assert.deepEqual(after.interest, before.interest);
});

test("提前预约两笔都能在约定范围内兑现时给出可办拆分", () => {
  const v = vault();
  v.open(simpleOpen);
  // 下周两次预约，各自在次数与本金约束内，均能保留成功。
  const first = { id: "D1", kind: "withdraw", payDate: "2027-05-03" };
  v.reserve({ ...first, requestId: "W1", wanted: "2000", lines: [{ batch: "P1", principal: "2000.00", guardDays: 30 }] });
  v.reserve({ ...first, requestId: "W2", wanted: "2000", payDate: "2027-05-05", lines: [{ batch: "P2", principal: "2000.00", guardDays: 15 }] });
  const view = v.view("D1");
  assert.deepEqual(view.requests.map((r) => r.status), ["retained", "retained"]);
  // 两笔都在约定日或之后可实付。
  v.pay({ id: "D1", requestId: "W1", paymentId: "PA", payDate: "2027-05-03" });
  v.pay({ id: "D1", requestId: "W2", paymentId: "PB", payDate: "2027-05-06" });
  assert.ok(v.view("D1").requests.every((r) => r.status === "paid"));
});
