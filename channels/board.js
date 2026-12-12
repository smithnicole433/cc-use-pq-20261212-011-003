import { get, el, call, btn, render, status } from "./common.js";
const loaders = {
  history: () => import("./history.js"),
  calculator: () => import("./calculator.js"),
  review: () => import("./review.js"),
  manage: () => import("./manage.js"),
  withdraw: () => import("./withdraw.js"),
};
const query = new URLSearchParams(location.search);
if (["counter", "wall", "mobile"].includes(query.get("screen")))
  get("screen").value = query.get("screen");
let epoch = 0,
  offset = 0;
function current() {
  return {
    screen: get("screen").value,
    date: get("date").value,
    term: get("term").value,
  };
}
async function listing({ input, root }) {
  let { result, version } = await call({ ...input, offset, action: "browse" });
  let { items, count } = result;
  let page = el("div", undefined, "grid " + input.screen);
  let summary = el("div", undefined, "line");
  summary.append(el("b", "第 " + version + " 版 · " + count + " 档"));
  function turn(delta) {
    offset += delta;
    return open("list");
  }
  if (offset) summary.append(btn("上页", () => turn(-10)));
  if (offset + items.length < count) summary.append(btn("下页", () => turn(10)));
  for (let row of items) {
    let card = render(row);
    card.append(btn("试算 " + row.id, () => open("calculator", row)));
    card.append(btn("核对 " + row.id, () => open("review", row)));
    page.append(card);
  }
  root.append(summary, page);
  if (!count) root.append(el("p", "当日没有相符公告"));
}
async function open(tab, row) {
  let seq = ++epoch;
  let valid = () => epoch === seq;
  let input = current();
  let root = el("div");
  root.dataset.panel = tab;
  get("body").replaceChildren();
  status("读取中");
  for (let b of document.querySelectorAll("nav button"))
    b.setAttribute("aria-pressed", b.dataset.tab === tab);
  try {
    let args = { root, input, row, open, valid };
    if (tab === "list") await listing(args);
    else await (await loaders[tab]()).show(args);
    if (valid()) {
      status("");
      get("body").replaceChildren(root);
    }
  } catch (error) {
    if (valid()) status(error.message);
  }
}
function reset() {
  offset = 0;
  open("list");
}
for (let id of ["screen", "date"]) get(id).onchange = reset;
get("term").oninput = reset;
get("refresh").onclick = reset;
for (let b of document.querySelectorAll("nav button"))
  b.onclick = () => {
    if (b.dataset.tab === "list") offset = 0;
    open(b.dataset.tab);
  };
reset();
