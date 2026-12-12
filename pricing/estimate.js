import {
  money,
  decimal,
  rate,
  display,
  round,
  day,
  shift,
  size,
  expect,
} from "./decimal.js";
export function terms(rule) {
  const { annual, basis, method, cycle } = rule;
  rate(annual);
  expect([360, 365].includes(basis), "不支持的计息年天数");
  expect(["simple", "compound"].includes(method), "选择单利或复利");
  if (method === "simple") expect(cycle === 0, "单利不支持周期转入");
  else size(cycle, 1, 365);
  return { annual: display(rate(annual), 6), basis, method, cycle };
}
export function disclosure(rule) {
  let t = terms(rule);
  let daily = round(rate(t.annual) * 1000000n, BigInt(t.basis));
  return {
    ...t,
    dailyPercent: display(daily, 12),
    label: t.method === "simple" ? "到期单利" : "每 " + t.cycle + " 天转入一次",
    rounding: "每次转入或到期时四舍五入到分",
  };
}
export function calculate(rule, amount, start, end) {
  const t = terms(rule);
  let days = size(day(end) - day(start), 1, 3660);
  const balance = money(amount);
  let accrued = 0n;
  const denominator = BigInt(t.basis) * 100000000n;
  const annual = rate(t.annual);
  let periods = [];
  let index = 0;
  while (index < days) {
    let length = Math.min(t.cycle || days, days - index);
    let principal = balance + accrued;
    let numerator = principal * annual * BigInt(length);
    let interest = round(numerator, denominator);
    let tail = index + length;
    periods.push({
      start: shift(start, index),
      end: shift(start, tail),
      days: length,
      opening: display(principal),
      interest: display(interest),
      closing: display(principal + interest),
      final: tail === days,
      partial: t.method === "compound" && length < t.cycle,
    });
    accrued += interest;
    index = tail;
  }
  expect(periods.at(-1).end === end, "计息区间不连续");
  return {
    start,
    end,
    days,
    amount: display(balance),
    interest: display(accrued),
    total: display(balance + accrued),
    terms: disclosure(t),
    periods,
  };
}
export function difference(left, right) {
  expect(
    left.amount === right.amount &&
      left.start === right.start &&
      left.end === right.end,
    "本金或期限不同，不能直接比较",
  );
  let delta = decimal(right.total, 2) - decimal(left.total, 2);
  return {
    delta: display(delta),
    higher: delta === 0n ? "equal" : delta < 0n ? "left" : "right",
    leftPeriods: left.periods.length,
    rightPeriods: right.periods.length,
  };
}
