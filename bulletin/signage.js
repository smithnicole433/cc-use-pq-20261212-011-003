import { disclosure } from "../pricing/estimate.js";
import { expect } from "../pricing/decimal.js";
export const names = { wall: "大厅屏", mobile: "手机页", counter: "柜台" };
function category(row) {
  return row.category === "deposit" ? "存款" : "贷款";
}
export function card(row, screen) {
  expect(row.targets.includes(screen), "不在本渠道展示");
  const detail = disclosure(row.price);
  const range = row.min + " 至 " + row.max + " 元";
  const validity = row.from + " 起至 " + row.to + " 前";
  const duration = row.minDays + " 至 " + row.maxDays + " 天";
  const basis = "计息年 " + detail.basis + " 天";
  const annual = "年利率 " + detail.annual + "%";
  const caption = category(row) + " · " + row.title;
  let lines;
  if (screen === "wall")
    lines = [caption, annual, detail.label, basis, range, duration, validity];
  if (screen === "mobile")
    lines = [caption, range, annual, basis, detail.label, duration, validity];
  if (screen === "counter")
    lines = [
      caption,
      annual,
      "日利率约 " + detail.dailyPercent + "%",
      basis,
      detail.label,
      duration,
      range,
      validity,
      detail.rounding,
    ];
  return {
    id: row.id,
    product: row.product,
    screen,
    category: row.category,
    lines,
  };
}
export function verify(row, screen, received) {
  const expected = card(row, screen);
  expect(
    Array.isArray(received) && received.every((line) => typeof line === "string"),
    "须提供实际看到的逐行内容",
  );
  const differences = [];
  for (let i = 0; i < Math.max(received.length, expected.lines.length); i++) {
    if (received[i] !== expected.lines[i])
      differences.push({
        line: i + 1,
        wanted: expected.lines[i] ?? null,
        actual: received[i] ?? null,
      });
  }
  return { id: row.id, screen, ok: !differences.length, differences };
}
export function matrix(calendar, input) {
  return Object.keys(names).map((screen) => {
    let rows = calendar
      .list({ ...input, screen })
      .filter((r) => r.product === input.product);
    return {
      screen,
      label: names[screen],
      cards: rows.map((r) => card(r, screen)),
    };
  });
}
