import { expect, day, money, display, size } from "../pricing/decimal.js";
import { terms } from "../pricing/estimate.js";
export const screens = ["counter", "mobile", "wall"];
export function key(value) {
  expect(
    typeof value === "string" && /^[A-Z][A-Z0-9-]{0,29}$/.test(value),
    "编号格式错误",
  );
  return value;
}
export function text(value, max = 70) {
  expect(
    typeof value === "string" && value.trim() && value.length <= max,
    "文字为空或过长",
  );
  return value.trim();
}
function normalize(raw) {
  let {
    id,
    product,
    title,
    from,
    to,
    targets,
    min,
    max,
    minDays,
    maxDays,
    category,
  } = raw;
  expect(["deposit", "loan"].includes(category), "请选择业务类别");
  expect(day(from) < day(to), "挂牌区间须有结束日期");
  expect(
    Array.isArray(targets) &&
      targets.length &&
      targets.every((k) => screens.includes(k)),
    "渠道不合法",
  );
  expect(targets.length === new Set(targets).size, "重复渠道");
  const low = money(min),
    high = money(max);
  expect(low <= high, "金额区间倒置");
  size(minDays, 1, 3660);
  size(maxDays, minDays, 3660);
  return {
    id: key(id),
    product: key(product),
    title: text(title),
    category,
    from,
    to,
    targets: [...targets].sort(),
    min: display(low),
    max: display(high),
    minDays,
    maxDays,
    price: terms(raw.price),
  };
}
function intersects(a, b) {
  return (
    a.product === b.product &&
    a.from < b.to &&
    b.from < a.to &&
    a.targets.some((t) => b.targets.includes(t)) &&
    money(a.min) <= money(b.max) &&
    money(a.max) >= money(b.min) &&
    a.minDays <= b.maxDays &&
    b.minDays <= a.maxDays
  );
}
export function eligible(row, screen, date, amount, duration) {
  return (
    row.targets.includes(screen) &&
    row.from <= date &&
    date < row.to &&
    money(row.min) <= amount &&
    amount <= money(row.max) &&
    row.minDays <= duration &&
    duration <= row.maxDays
  );
}
export class Calendar {
  constructor(history = []) {
    this.history = [];
    this.book = new Map();
    for (let entry of history) this.post(entry);
  }
  get version() {
    return this.history.length;
  }
  all(version = this.version) {
    size(version, 0, this.version);
    const items = [...this.book.values()].filter(
      (item) => item.opened <= version,
    );
    return items.map((item) => {
      let row = structuredClone(item);
      if (row.closed && row.closed.version > version) row.closed = null;
      return row;
    });
  }
  active(version = this.version) {
    return this.all(version).filter((r) => !r.closed);
  }
  find(id, version = this.version) {
    return expect(
      this.all(version).find((r) => r.id === id),
      "未找到该公告",
    );
  }
  post(entry) {
    const { op, prior, operator } = entry;
    expect(prior === this.version, "公告另有更新，请重新读取");
    const who = text(operator, 40);
    const next = prior + 1;
    let changes = [];
    if (op === "issue") {
      expect(
        Array.isArray(entry.rows) &&
          entry.rows.length > 0 &&
          entry.rows.length <= 1000,
        "发布条数错误",
      );
      const existing = this.active();
      const batch = entry.rows.map(normalize);
      const retire = entry.retire ?? [];
      expect(
        Array.isArray(retire) && new Set(retire).size === retire.length,
        "待替换编号重复",
      );
      for (let id of retire) {
        const row = this.find(id);
        expect(!row.closed, "公告已撤");
      }
      const open = existing.filter((r) => !retire.includes(r.id));
      const codes = new Set();
      const products = new Map(
        [...this.book.values()].map((r) => [r.product, r.category]),
      );
      for (let row of batch) {
        expect(!codes.has(row.id) && !this.book.has(row.id), "公告编号已用");
        codes.add(row.id);
        expect(
          !products.has(row.product) ||
            products.get(row.product) === row.category,
          "产品类别不符",
        );
        products.set(row.product, row.category);
        const priorRow = open.find((r) => intersects(r, row));
        expect(!priorRow, "与已有公告冲突 " + priorRow?.id);
        open.push(row);
      }
      for (let id of retire)
        this.book.get(id).closed = { version: next, why: "换版", operator: who };
      for (let row of batch) {
        this.book.set(row.id, {
          ...row,
          opened: next,
          operator: who,
          closed: null,
        });
        changes.push(row.id);
      }
    } else if (op === "withdraw") {
      let row = this.find(entry.id);
      expect(!row.closed, "已撤回");
      const why = text(entry.reason);
      this.book.get(row.id).closed = { version: next, why, operator: who };
      changes.push(row.id);
    } else throw Error("未知公告动作");
    this.history.push(structuredClone(entry));
    return { version: next, changes };
  }
  list({ screen, date, category, version = this.version }) {
    day(date);
    expect(screens.includes(screen), "渠道不合法");
    return this.active(version)
      .filter(
        (r) =>
          r.targets.includes(screen) &&
          r.from <= date &&
          date < r.to &&
          (!category || category === r.category),
      )
      .sort(
        (a, b) =>
          a.product.localeCompare(b.product) ||
          a.minDays - b.minDays ||
          Number(money(a.min) - money(b.min)),
      );
  }
  select({ screen, date, amount, start, end, product, version = this.version }) {
    expect(day(date) === day(start), "以起息日当日的报价为准");
    let days = size(day(end) - day(start), 1, 3660);
    let value = money(amount);
    const rows = this.list({ screen, date, version }).filter(
      (r) => r.product === product && eligible(r, screen, date, value, days),
    );
    expect(rows.length === 1, "没有匹配该金额、渠道和天数的有效档");
    return rows[0];
  }
}
