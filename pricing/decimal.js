export function expect(condition, why) {
  if (!condition) throw new Error(why);
  return condition;
}
export function size(x, min, max) {
  expect(
    Number.isSafeInteger(x) && x >= min && x <= max,
    "数字应在 " + min + " 到 " + max + " 之间",
  );
  return x;
}
export function decimal(input, places) {
  size(places, 0, 12);
  expect(
    typeof input === "string" &&
      input.length > 0 &&
      input.length <= 20 &&
      /^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(input),
    "请填写不带分隔符的非负十进制数",
  );
  const [unit, fraction = ""] = input.split(".");
  expect(fraction.length <= places, "小数位过多");
  return BigInt(unit + fraction.padEnd(places, "0"));
}
export function display(value, places = 2) {
  size(places, 0, 12);
  expect(typeof value === "bigint", "请输入整数");
  if (value < 0n) return "-" + display(-value, places);
  let digits = value.toString().padStart(places + 1, "0");
  return places ? digits.slice(0, -places) + "." + digits.slice(-places) : digits;
}
export function money(value) {
  let n = decimal(value, 2);
  expect(n > 0n && n <= 1000000000000n, "金额须大于零且不超过一百亿元");
  return n;
}
export function rate(value) {
  let n = decimal(value, 6);
  expect(n <= 100000000n, "年利率超过演示范围");
  return n;
}
export function round(n, d) {
  expect(d > 0n, "分母须为正");
  if (n < 0n) return -round(-n, d);
  return (2n * n + d) / (2n * d);
}
export function day(date) {
  expect(
    typeof date === "string" && /^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(date),
    "日期应为 2000 至 2099 年的公历日",
  );
  let tick = Date.parse(date + "T00:00:00Z");
  expect(
    Number.isFinite(tick) && new Date(tick).toISOString().slice(0, 10) === date,
    "日期不存在",
  );
  return tick / 86400000;
}
export function shift(date, n) {
  size(n, -3660, 3660);
  let d = new Date((day(date) + n) * 86400000).toISOString().slice(0, 10);
  day(d);
  return d;
}
