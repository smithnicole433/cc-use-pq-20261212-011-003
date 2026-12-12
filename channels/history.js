import { el, dropdown, btn, call, exportJSON } from "./common.js";
import { detail } from "./calculator.js";
export async function show({ root }) {
  let { result } = await call({ action: "saved" });
  if (!result.length) {
    root.append(el("p", "还没有试算回单"));
    return;
  }
  const choices = result.map((r) => [
    r.id,
    r.id + " · " + r.label + " / " + r.notice,
  ]);
  const options = el("div", undefined, "line");
  const left = dropdown(options, "第一份", choices);
  const right = dropdown(options, "第二份", choices);
  if (choices.length > 1) right.selectedIndex = 1;
  const viewer = el("section");
  let seq = 0;
  options.onchange = () => {
    seq++;
    viewer.replaceChildren();
  };
  function box(receipt) {
    let item = detail(receipt.estimated);
    item.prepend(el("b", receipt.id + " · " + receipt.label));
    item.append(btn("下载 " + receipt.id, () => exportJSON(receipt.id, receipt)));
    return item;
  }
  options.append(
    btn("查看第一份", async () => {
      let captured = ++seq;
      let { result } = await call({ action: "read", id: left.value });
      if (seq === captured) viewer.replaceChildren(box(result));
    }),
  );
  options.append(
    btn("同额同期对照", async () => {
      let captured = ++seq;
      viewer.replaceChildren();
      let { result } = await call({
        action: "compare",
        id: left.value,
        other: right.value,
      });
      if (seq !== captured) return;
      const grid = el("div", undefined, "grid");
      grid.append(box(result.left), box(result.right));
      viewer.append(
        el("h2", "第二份利息减第一份 " + result.summary.delta + " 元"),
        grid,
      );
    }),
  );
  root.append(options, viewer);
  for (let r of result.slice().reverse()) {
    let line = el("article");
    line.append(el("b", r.id + " · " + r.label));
    line.append(
      el("p", r.notice + " / " + r.screen + " / 第 " + r.version + " 版"),
    );
    line.append(
      el(
        "small",
        r.start + " 至 " + r.end + "　本金 " + r.amount + "　利息 " + r.interest,
      ),
    );
    root.append(line);
  }
}
