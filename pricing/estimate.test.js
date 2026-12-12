import test from "node:test";
import assert from "node:assert/strict";
import { money, rate, decimal, display, round, shift, day } from "./decimal.js";
import { calculate, difference, terms, disclosure } from "./estimate.js";
const plain = { basis: 360, method: "simple", annual: "3.6", cycle: 0 };
const compound = { ...plain, method: "compound", cycle: 30 };
const origin = "2028-02-01";
function price(t, days, amount = "10000") {
  return calculate(t, amount, origin, shift(origin, days));
}
test("金额和百分数不接受会改变精度的写法", () => {
  assert.equal(money("10000000000"), 1000000000000n);
  assert.equal(money("0.01"), 1n);
  assert.equal(rate("0.000001"), 1n);
  assert.equal(rate("100"), 100000000n);
  assert.throws(() => money("10000000000.01"), /一百亿/);
  assert.throws(() => money("0"), /大于零/);
  assert.throws(() => rate("100.000001"), /年利率/);
  for (const malformed of [
    "1.000",
    "1.",
    "-1",
    "NaN",
    "00",
    " 1",
    "1,000",
    "3e2",
    "+4",
    1,
    null,
    undefined,
  ])
    assert.throws(() => money(malformed));
});
test("按分取舍的正负对称，半分取远离零的一侧", () => {
  assert.equal(round(49n, 100n), 0n);
  assert.equal(round(50n, 100n), 1n);
  assert.equal(round(-50n, 100n), -1n);
  assert.equal(round(149n, 100n), 1n);
  assert.equal(round(-151n, 100n), -2n);
  assert.throws(() => round(7n, 0n));
  assert.equal(display(-7n), "-0.07");
  assert.equal(display(300n, 0), "300");
  assert.equal(decimal("0.007", 4), 70n);
  assert.equal(price(plain, 1, "50").interest, "0.01");
  assert.equal(price(plain, 1, "49.99").interest, "0.00");
});
test("计入闰日且不受当地夏令时切换影响", () => {
  assert.equal(day("2028-03-01") - day("2028-02-28"), 2);
  assert.equal(shift("2028-03-01", -1), "2028-02-29");
  assert.equal(shift("2027-03-01", -1), "2027-02-28");
  assert.equal(shift("2027-12-31", 1), "2028-01-01");
  assert.equal(shift("2000-02-28", 1), "2000-02-29");
  assert.throws(() => day("2027-02-29"), /不存在/);
  assert.throws(() => day("2028-13-01"), /不存在/);
  assert.throws(() => shift("2099-12-31", 1));
  assert.throws(() => price(plain, 0));
  assert.throws(() => price(plain, -1));
});
test("日率近似值不能反推存入本金", () => {
  assert.equal(disclosure(plain).dailyPercent, "0.010000000000");
  const t = { ...plain, annual: "1.55", basis: 365 };
  assert.equal(disclosure(t).dailyPercent, "0.004246575342");
  assert.equal(price(t, 365, "10000000000").interest, "155000000.00");
  assert.equal(price(t, 91).interest, "38.64");
  assert.equal(price({ ...t, annual: "0" }, 365).total, "10000.00");
  assert.equal(terms(t).annual, "1.550000");
  assert.throws(() => terms({ ...plain, basis: 366 }));
  assert.throws(() => terms({ ...plain, cycle: 30 }));
  assert.throws(() => terms({ ...compound, cycle: 0 }));
  assert.throws(() => terms({ ...compound, cycle: 1.1 }));
  assert.throws(() => terms({ ...compound, method: "weekly" }));
});
test("单利全期取一次分，复利转入按每期取分", () => {
  const annual = price(plain, 366);
  assert.equal(annual.periods.length, 1);
  assert.equal(annual.total, "10366.00");
  assert.equal(annual.periods[0].partial, false);
  assert.equal(annual.periods[0].final, true);
  const early = price(compound, 29);
  assert.equal(early.periods[0].partial, true);
  assert.equal(early.interest, "29.00");
  const exact = price(compound, 60);
  assert.equal(exact.periods.length, 2);
  assert.equal(exact.periods[1].opening, "10030.00");
  assert.equal(exact.periods[1].interest, "30.09");
  assert.equal(exact.periods[1].partial, false);
  assert.equal(exact.periods[1].final, true);
  assert.equal(exact.periods[0].final, false);
  assert.equal(exact.total, "10060.09");
  const extra = price(compound, 61);
  assert.deepEqual(extra.periods.slice(0, 1), exact.periods.slice(0, 1));
  assert.deepEqual(extra.periods.at(-1), {
    start: "2028-04-01",
    end: "2028-04-02",
    days: 1,
    opening: "10060.09",
    interest: "1.01",
    closing: "10061.10",
    partial: true,
    final: true,
  });
  assert.equal(extra.interest, "61.10");
  const daily = { ...compound, cycle: 1 };
  assert.equal(price(daily, 3, "50").interest, "0.03");
  assert.equal(price(plain, 3, "50").interest, "0.02");
});
test("长周期分段的衔接和舍入结果可逐笔复核", () => {
  const value = price(compound, 3660, "199999.99");
  assert.equal(value.periods.length, 122);
  let current = origin,
    opening = "199999.99",
    sum = 0n;
  for (const item of value.periods) {
    assert.equal(current, item.start);
    assert.equal(item.opening, opening);
    assert.equal(shift(current, item.days), item.end);
    assert.equal(money(item.closing), money(opening) + money(item.interest));
    current = item.end;
    opening = item.closing;
    sum += money(item.interest);
  }
  assert.equal(sum, money(value.interest));
  assert.equal(value.total, opening);
  assert.equal(current, value.end);
});
test("利差保留方向，只允许同额同期", () => {
  const a = price(plain, 60),
    b = price(compound, 60);
  assert.deepEqual(difference(a, b), {
    delta: "0.09",
    higher: "right",
    leftPeriods: 1,
    rightPeriods: 2,
  });
  assert.equal(difference(b, a).delta, "-0.09");
  assert.equal(difference(b, a).higher, "left");
  assert.equal(difference(a, a).higher, "equal");
  assert.throws(() => difference(a, price(plain, 61)));
  assert.throws(() => difference(a, price(plain, 60, "9999.99")));
  assert.throws(() => difference(a, { ...b, start: "2028-02-02" }));
  const upper = price(plain, 60, "10000000000");
  assert.equal(difference(upper, upper).delta, "0.00");
});
