import { expect } from "../pricing/decimal.js";
import { calculate, difference } from "../pricing/estimate.js";
import { card } from "../bulletin/signage.js";
import { key, text } from "../bulletin/calendar.js";
export function quote(calendar, input, version = calendar.version) {
  let { screen, date, start, end, amount, product } = input;
  const row = calendar.select({
    screen,
    date,
    start,
    end,
    amount,
    product,
    version,
  });
  const bill = calculate(row.price, amount, start, end);
  return { version, shown: card(row, screen), bill, category: row.category };
}
export class Receipts {
  constructor(calendar, events = []) {
    this.calendar = calendar;
    this.notes = new Map();
    for (let event of events) this.restore(event);
  }
  restore(event) {
    let { id, query, version, label } = event;
    key(id);
    expect(!this.notes.has(id), "回单号重复");
    const estimated = quote(this.calendar, query, version);
    expect(
      version === estimated.version &&
        JSON.stringify(event.estimated) === JSON.stringify(estimated),
      "回单与存档公告不符",
    );
    text(label);
    this.notes.set(id, structuredClone(event));
  }
  keep({ id, query, version, label, shownId }) {
    const input = {
      id: key(id),
      label: text(label),
      query: structuredClone(query),
      version,
    };
    let old = this.notes.get(id);
    if (old) {
      expect(
        old.estimated.shown.id === shownId &&
          old.version === version &&
          old.label === input.label &&
          JSON.stringify(old.query) === JSON.stringify(input.query),
        "回单号已被其他试算使用",
      );
      return structuredClone(old);
    }
    expect(version === this.calendar.version, "挂牌已变更，请重新试算");
    const estimated = quote(this.calendar, input.query);
    expect(estimated.shown.id === shownId, "所见公告与报价不一致");
    const saved = { ...input, estimated };
    this.restore(saved);
    return structuredClone(saved);
  }
  read(id) {
    return structuredClone(expect(this.notes.get(key(id)), "找不到回单"));
  }
  compare(id, other) {
    const left = this.read(id);
    const right = this.read(other);
    expect(
      left.estimated.category === right.estimated.category,
      "不能跨存贷比较",
    );
    let summary = difference(left.estimated.bill, right.estimated.bill);
    return { left, right, summary };
  }
  list() {
    return [...this.notes.values()].map(({ id, label, version, estimated }) => ({
      id,
      label,
      version,
      annual: estimated.bill.terms.annual,
      amount: estimated.bill.amount,
      start: estimated.bill.start,
      end: estimated.bill.end,
      interest: estimated.bill.interest,
      screen: estimated.shown.screen,
      notice: estimated.shown.id,
    }));
  }
}
