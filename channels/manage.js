import { el, field, btn, call, status, exportJSON } from "./common.js";
export async function show({ root, valid }) {
  const { version } = await call({ action: "version" });
  const user = field(root, "经办人", "公告员");
  const controls = el("div", undefined, "line");
  let product = field(controls, "产品代号", "A");
  const notices = el("div");
  const data = field(root, "新公告 JSON 数组", "[]", "textarea");
  const retire = field(root, "同时替换的公告编号（逗号分隔）", "");
  const message = el("div");
  const lookup = async () => {
    const wanted = product.value;
    let { result } = await call({ action: "events", product: wanted });
    if (product.value !== wanted) return;
    notices.replaceChildren();
    for (let row of result) {
      let card = el("article");
      let stamp = row.closed ? "已撤 · " + row.closed.why : "在册";
      card.append(el("b", row.id + " / " + stamp));
      card.append(
        el(
          "p",
          row.from + " 至 " + row.to + " 前 / 年 " + row.price.annual + "%",
        ),
      );
      card.append(
        el(
          "small",
          row.targets.join("、") +
            " · " +
            row.operator +
            " 第 " +
            row.opened +
            " 版",
        ),
      );
      card.append(
        btn("取作草稿 " + row.id, () => {
          const { opened, operator, closed, ...draft } = row;
          draft.id += "X";
          data.value = JSON.stringify([draft], null, 2);
          retire.value = closed ? "" : row.id;
        }),
      );
      if (!row.closed) {
        let why = field(card, "撤下 " + row.id + " 原因", "");
        card.append(
          btn("撤下 " + row.id, () =>
            send({ op: "withdraw", id: row.id, reason: why.value }),
          ),
        );
      }
      notices.append(card);
    }
    notices.append(btn("下载公告沿革", () => exportJSON(wanted, result)));
  };
  const send = async (details) => {
    let entry = { ...details, prior: version, operator: user.value };
    let { result } = await call({ action: "edit", entry }, true);
    if (valid()) {
      status("已登记第 " + result.version + " 版");
      message.replaceChildren(el("b", "继续办理请重新打开公告管理"));
      root.inert = true;
    }
  };
  root.prepend(el("h2", "以第 " + version + " 版为准"));
  controls.append(btn("查沿革", lookup));
  root.append(
    btn("确认发行", async () => {
      let rows = JSON.parse(data.value);
      let ids = retire.value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await send({ op: "issue", rows, retire: ids });
    }),
    message,
    controls,
    notices,
  );
  await lookup();
}
