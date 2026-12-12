import { el, btn, field, call, status, exportJSON, dropdown } from "./common.js";

const STATUS = { retained: "保留中", paid: "已结清", void: "已撤回" };
const statusText = (s) => STATUS[s] || s;
function box(title) {
  const card = el("article");
  card.append(el("h3", title));
  return card;
}
// 开立模拟存单：约定部分提前支取次数、本金单位、剩余起存额与各笔转入。
function openForm(root, reload) {
  const card = box("开立模拟存单");
  const id = field(card, "存单号（大写字母开头）", "CD" + Date.now().toString().slice(-6));
  const label = field(card, "备注", "柜面模拟存单");
  const product = dropdown(card, "定期产品", [["A", "A 小额定期（单利）"], ["B", "B 周期储蓄（复利）"]]);
  const screen = dropdown(card, "办理渠道", [["counter", "柜台"], ["mobile", "手机页"], ["wall", "大厅屏"]]);
  const start = field(card, "起息日", "2027-03-21", "date");
  const end = field(card, "到期日", "2027-12-21", "date");
  const amount = field(card, "存单本金合计（元）", "20000.00");
  const unit = field(card, "每次可用本金单位（元）", "1000.00");
  const floor = field(card, "剩余起存额（元）", "5000.00");
  const count = field(card, "约定部分提前支取次数", "3", "number");
  const batches = field(
    card,
    "各笔转入 JSON（id/start/amount/guardDays/earliest/maxUses）",
    JSON.stringify(
      [
        { id: "P1", start: "2027-03-21", amount: "12000.00", guardDays: 30, earliest: 0, maxUses: 3 },
        { id: "P2", start: "2027-04-20", amount: "8000.00", guardDays: 15, earliest: 7, maxUses: 2 },
      ],
      null,
      1,
    ),
    "textarea",
  );
  card.append(
    btn("开立存单", async () => {
      const { result } = await call(
        {
          action: "openCert",
          id: id.value,
          label: label.value,
          product: product.value,
          screen: screen.value,
          start: start.value,
          end: end.value,
          amount: amount.value,
          unit: unit.value,
          floor: floor.value,
          partialCount: Number(count.value),
          batches: JSON.parse(batches.value),
        },
        true,
      );
      status("已开立 " + result.id);
      reload(result.id);
    }),
  );
  root.append(card);
}

function planCard(view, root, reload) {
  const card = box("试算拆分 · " + view.id);
  const payDate = field(card, "支取日", view.spec.start < "2027-05-01" ? "2027-05-01" : view.spec.start, "date");
  const target = field(card, "想拿到的净额（元）", "5000.00");
  const output = el("div");
  async function run() {
    output.replaceChildren();
    const { result } = await call({ action: "plan", id: view.id, payDate: payDate.value, target: target.value });
    const head = el("p", result.exact ? "可精确凑齐 " + result.target + " 元" : "凑不齐整额，给出相邻可领金额");
    output.append(head);
    if (result.neighbors) {
      const n = result.neighbors;
      output.append(
        el(
          "p",
          "相邻可领：低档 " +
            (n.below ? n.below.net : "无") +
            " 元 / 高档 " +
            (n.above ? n.above.net : "无") +
            " 元 · " +
            n.limits.join("；"),
        ),
      );
    }
    result.options.forEach((opt, i) => output.append(optionCard(view, opt, i, payDate.value, reload)));
  }
  card.append(btn("试几种拆法", run), output);
  root.append(card);
}
function optionCard(view, opt, i, payDate, reload) {
  const c = el("article");
  c.append(el("b", "拆法 " + (i + 1) + " · 实领净额 " + opt.net + " 元"));
  c.append(el("small", "动本金 " + opt.principal + " 元 · 少损失利息 " + opt.loss + " 元"));
  for (const l of opt.lines) {
    c.append(
      el(
        "p",
        l.batch +
          " 取 " +
          l.principal +
          " 元：保息 " +
          l.guardDays +
          " 天利息 " +
          l.kept +
          "，提前牌 " +
          l.cut +
          (l.clawTarget !== "0.00" ? "，周期利息收回 " + l.clawTarget : "") +
          "（牌价 " +
          l.boardNotice +
          "）",
      ),
    );
  }
  const reqId = field(c, "预约号", view.id + "-Q" + Date.now().toString().slice(-4));
  c.append(
    btn("留住本次份额", async () => {
      const { result } = await call(
        {
          action: "reserve",
          id: view.id,
          requestId: reqId.value,
          kind: "withdraw",
          wanted: opt.net,
          payDate,
          lines: opt.lines.map((l) => ({ batch: l.batch, principal: l.principal, guardDays: l.guardDays })),
        },
        true,
      );
      status("已保留 " + reqId.value);
      reload(view.id);
    }),
  );
  return c;
}

function requestCard(view, req, root, reload) {
  const c = box("预约 " + req.id + " · " + statusText(req.status));
  c.append(el("p", "约定领取日 " + req.payDate + " · 想拿 " + req.wanted + " 元"));
  for (const l of req.lines)
    c.append(el("small", l.batch + " 本金 " + l.principal + " 元 / 保息 " + l.guardDays + " 天"));
  for (const p of req.paid) {
    const det = el("details");
    det.append(el("summary", "实付 " + p.id + " · " + p.payDate + " · 净额 " + p.net + " 元"));
    for (const l of p.lines) {
      det.append(
        el(
          "p",
          l.batch +
            " 本金 " +
            l.principal +
            "，保息 " +
            l.kept +
            " + 提前 " +
            l.cut +
            (l.clawTarget !== "0.00" ? "，收回周期利息 " + l.clawTarget : "") +
            "，实付 " +
            l.net,
        ),
      );
      for (const claw of l.claw)
        det.append(el("small", "↳ 扣回 " + claw.capDate + " 转入利息 " + claw.amount + " 元（" + claw.interest + "）"));
    }
    c.append(det);
  }
  if (req.status === "retained") {
    const payId = field(c, "实付号", req.id + "-PAY");
    const date = field(c, "实付日期", req.payDate, "date");
    const settled = new Set(req.paid.flatMap((p) => p.lines.map((l) => l.batch)));
    const unpaid = req.lines.filter((l) => !settled.has(l.batch));
    const picks = unpaid.map((l) => [l.batch, l.batch + "（" + l.principal + " 元）"]);
    if (picks.length) {
      const sel = dropdown(c, "本次确认的本金批次", picks);
      c.append(
        btn("分次确认实付", async () => {
          await call(
            { action: "pay", id: view.id, requestId: req.id, paymentId: payId.value, payDate: date.value, batches: [sel.value] },
            true,
          );
          status("已实付 " + payId.value);
          reload(view.id);
        }),
      );
    }
    c.append(
      btn(unpaid.length ? "撤掉未付部分并继续领" : "整笔撤回（不占次数）", async () => {
        await call({ action: "void", id: view.id, requestId: req.id }, true);
        status("已撤回未付部分");
        reload(view.id);
      }),
    );
  }
  if (req.voided) c.append(el("small", "已撤回批次：" + req.voided.join("、") + "（整笔未付撤回不占次数）"));
  root.append(c);
}

function detail(view, root, reload) {
  const head = box(view.id + " · " + view.label);
  head.append(el("p", view.spec.product + " / " + view.spec.screen + " · " + view.spec.start + " 至 " + view.spec.end));
  head.append(el("p", "本金单位 " + view.spec.unit + " 元 · 剩余起存额 " + view.spec.floor + " 元 · 约定次数 " + view.spec.partialCount));
  for (const b of view.batches)
    head.append(
      el(
        "small",
        b.id +
          " 转入 " +
          b.start +
          "：本金 " +
          b.principal +
          "，在持 " +
          b.held +
          "，可保息 " +
          b.guardDays +
          " 天，最早 " +
          b.earliest +
          " 天后可领，剩余次数 " +
          b.usesLeft +
          "/" +
          b.maxUses,
      ),
    );
  head.append(btn("下载存单台账", () => exportJSON(view.id, view)));
  root.append(head);
  planCard(view, root, reload);
  if (view.interest.length) {
    const leg = box("周期利息账");
    for (const it of view.interest)
      leg.append(el("small", it.capDate + " 转入 " + it.amount + " 元 · " + (it.status === "held" ? "在持" : "已结清")));
    root.append(leg);
  }
  for (const req of view.requests) requestCard(view, req, root, reload);
}

export async function show({ root }) {
  const { result: list } = await call({ action: "certs" });
  const wrap = el("section");
  root.append(wrap);
  const reload = async (selectId) => {
    wrap.replaceChildren();
    const { result: fresh } = await call({ action: "certs" });
    if (!fresh.length) wrap.append(el("p", "还没有模拟存单"));
    const choices = fresh.map((c) => [c.id, c.id + " · 在持 " + c.held + " 元 / " + c.requests + " 笔预约"]);
    if (choices.length) {
      const sel = dropdown(wrap, "选择存单", choices);
      if (selectId) sel.value = selectId;
      const load = async () => {
        const { result: view } = await call({ action: "cert", id: sel.value });
        const area = el("div");
        wrap.append(area);
        detail(view, area, reload);
      };
      wrap.append(btn("打开存单", load));
      await load();
    }
    openForm(wrap, reload);
  };
  await reload(list[0]?.id);
}
