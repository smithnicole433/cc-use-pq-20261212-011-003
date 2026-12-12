import { el, btn, field, render, call, status } from "./common.js";
function after(date, days) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function detail(quote) {
  const { bill, shown, version } = quote;
  let box = el("article");
  let heading = el(
    "h2",
    "第 " + version + " 版 · " + shown.id + " / " + shown.screen,
  );
  box.append(heading);
  box.append(el("p", bill.start + " 至 " + bill.end + " · " + bill.days + " 天"));
  box.append(el("p", "本金 " + bill.amount + " 元"));
  box.append(el("strong", "利息 " + bill.interest + " 元"));
  box.append(el("p", "本息 " + bill.total + " 元"));
  box.append(el("p", bill.terms.rounding));
  const segments = el("details");
  segments.append(el("summary", "查看 " + bill.periods.length + " 个计息段"));
  for (let p of bill.periods) {
    let item = el(
      "p",
      p.start +
        " → " +
        p.end +
        "　" +
        p.days +
        " 天" +
        (p.partial ? " · 尾段" : ""),
    );
    item.append(
      el("br"),
      el("small", p.opening + " ＋ " + p.interest + " ＝ " + p.closing),
    );
    segments.append(item);
  }
  const original = el("details");
  original.append(
    el("summary", "当时挂牌文字"),
    el("pre", shown.lines.join("\n")),
  );
  box.append(segments, original);
  return box;
}
export function show({ input, row, root, valid }) {
  if (!row) throw Error("请先在利率牌选择产品");
  let controls = el("div", undefined, "line");
  const amount = field(controls, "试算本金（元）", "10000.00");
  const end = field(controls, "到期日", after(input.date, 90), "date");
  let output = el("section");
  let index = 0;
  function invalidate() {
    index++;
    output.replaceChildren();
  }
  controls.oninput = invalidate;
  const quote = btn("计算到期金额", async () => {
    invalidate();
    let expected = index;
    let query = {
      screen: input.screen,
      product: row.product,
      date: input.date,
      start: input.date,
      end: end.value,
      amount: amount.value,
    };
    const { result } = await call({ action: "quote", query });
    if (!valid() || expected !== index) return;
    status("");
    let main = detail(result);
    if (result.shown.id !== row.id)
      main.prepend(el("b", "按金额与期限匹配到另一档 " + result.shown.id));
    const id = field(main, "自定回单号", "R" + Date.now());
    const label = field(main, "备注", "柜面模拟");
    main.append(
      btn("留存回单", async () => {
        let { result: saved } = await call(
          {
            action: "keep",
            id: id.value,
            label: label.value,
            query,
            version: result.version,
            shownId: result.shown.id,
          },
          true,
        );
        if (valid() && expected === index) status("已留存 " + saved.id);
      }),
    );
    output.replaceChildren(main);
  });
  controls.append(quote);
  root.append(render(row), controls, output);
}
