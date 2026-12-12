import { el, btn, field, render, call, exportJSON } from "./common.js";
export async function show({ input, row, root }) {
  let tools = el("div", undefined, "line");
  let code = field(tools, "产品编号", row?.product || "A");
  let view = el("section");
  let seq = 0;
  async function compare() {
    let expected = ++seq;
    view.replaceChildren();
    let { result, version } = await call({
      action: "matrix",
      product: code.value,
      date: input.date,
    });
    if (seq !== expected) return;
    const grid = el("div", undefined, "grid");
    for (let channel of result) {
      const column = el("section");
      column.append(el("h3", channel.label));
      if (!channel.cards.length) column.append(el("p", "未挂牌"));
      for (let card of channel.cards) {
        let item = render(card);
        let audit = el("details");
        audit.append(el("summary", "核对 " + card.id + " · " + channel.label));
        let actual = field(
          audit,
          "录入看到的文字",
          card.lines.join("\n"),
          "textarea",
        );
        let feedback = el("div");
        let count = 0;
        actual.oninput = () => {
          count++;
          feedback.replaceChildren();
        };
        audit.append(
          btn("逐行核对", async () => {
            let epoch = ++count;
            let lines = actual.value.split("\n");
            let { result } = await call({
              action: "proof",
              version,
              id: card.id,
              lines,
              screen: channel.screen,
              date: input.date,
            });
            if (epoch !== count || expected !== seq) return;
            feedback.replaceChildren(
              el(
                "b",
                result.ok
                  ? "逐行一致"
                  : "有 " + result.differences.length + " 处不一致",
              ),
            );
            for (let entry of result.differences) {
              feedback.append(
                el(
                  "p",
                  "第 " +
                    entry.line +
                    " 行 · 挂牌 " +
                    (entry.wanted ?? "无") +
                    " / 现场 " +
                    (entry.actual ?? "无"),
                ),
              );
            }
            feedback.append(
              btn("保存核对结果", () =>
                exportJSON("校对-" + card.id, {
                  version,
                  date: input.date,
                  lines,
                  result,
                }),
              ),
            );
          }),
          feedback,
        );
        item.append(audit);
        column.append(item);
      }
      grid.append(column);
    }
    view.append(el("h2", code.value + " / 参照第 " + version + " 版"), grid);
  }
  code.oninput = () => {
    seq++;
    view.replaceChildren();
  };
  tools.append(btn("对照三端", compare));
  root.append(tools, view);
  await compare();
}
