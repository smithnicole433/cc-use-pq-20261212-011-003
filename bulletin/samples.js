import { screens } from "./calendar.js";
export function fixture() {
  const rows = [];
  function entry(
    id,
    product,
    title,
    from,
    to,
    annual,
    basis,
    cycle,
    min,
    max,
    category = "deposit",
  ) {
    rows.push({
      id,
      product,
      title,
      from,
      to,
      targets: screens,
      min,
      max,
      category,
      minDays: 1,
      maxDays: 366,
      price: { annual, basis, cycle, method: cycle ? "compound" : "simple" },
    });
  }
  const start = "2026-01-01",
    change = "2027-03-21",
    end = "2030-01-01";
  entry("A1", "A", "小额定期", start, change, "1.50", 360, 0, "1", "1000000");
  entry("A2", "A", "小额定期", change, end, "1.55", 365, 0, "1", "49999.99");
  entry("A3", "A", "小额定期", change, end, "1.70", 365, 0, "50000", "1000000");
  entry("B1", "B", "周期储蓄", start, end, "1.60", 365, 30, "1", "1000000");
  entry("EA1", "EA", "A 提前支取牌价", start, end, "0.30", 365, 0, "1", "1000000");
  entry("EB1", "EB", "B 提前支取牌价", start, end, "0.35", 365, 0, "1", "1000000");
  entry(
    "C1",
    "C",
    "经营周转",
    start,
    end,
    "3.25",
    365,
    0,
    "100",
    "1000000",
    "loan",
  );
  for (let i = 1; i <= 120; i++) {
    const suffix = String(i).padStart(3, "0");
    entry(
      "N" + suffix,
      "S" + suffix,
      "分行示例 " + suffix,
      start,
      end,
      1 + (i % 4) + "." + suffix,
      365,
      i % 2 ? 0 : 90,
      "1000",
      "1000000",
      i % 3 ? "deposit" : "loan",
    );
  }
  return { prior: 0, op: "issue", operator: "示例营业部", rows };
}
