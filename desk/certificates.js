import {
  expect,
  size,
  money,
  display,
  decimal,
  round,
  day,
  shift,
} from "../pricing/decimal.js";
import { terms } from "../pricing/estimate.js";
import { key, text, screens } from "../bulletin/calendar.js";

// 提前支取牌价产品与定期产品的对应关系，牌价仍走公告日历。
const EARLY_PRODUCT = { A: "EA", B: "EB" };
export function earlyProduct(product) {
  return expect(EARLY_PRODUCT[product], "该产品暂无提前支取牌价");
}
const fen = (v) => decimal(v, 2);
const signed = (v) =>
  typeof v === "string" && v.startsWith("-") ? -decimal(v.slice(1), 2) : fen(v);
const seg = (principal, annual, basis, days) =>
  round(principal * annual * BigInt(days), BigInt(basis) * 100000000n);

// 事件里的批次归一为内部大整数形态。
function hydrateBatch(b) {
  return {
    id: key(b.id),
    start: b.start,
    principal: fen(b.principal),
    held: fen(b.held ?? b.principal),
    guardDays: size(b.guardDays, 0, 3660),
    guardPool: BigInt(b.guardPool),
    earliest: size(b.earliest, 0, 3660),
    maxUses: size(b.maxUses, 1, 50),
  };
}
function normalizeBatches(raw) {
  expect(Array.isArray(raw) && raw.length > 0 && raw.length <= 50, "转入笔数错误");
  const ids = new Set();
  return raw.map((b) => {
    const id = key(b.id);
    expect(!ids.has(id), "转入编号重复");
    ids.add(id);
    day(b.start);
    const principal = money(b.amount);
    const guardDays = size(b.guardDays, 0, 3660);
    return {
      id,
      start: b.start,
      principal,
      held: principal,
      guardDays,
      guardPool: principal * BigInt(guardDays),
      earliest: size(b.earliest, 0, 3660),
      maxUses: size(b.maxUses, 1, 50),
    };
  });
}
const serializeBatch = (b) => ({
  id: b.id,
  start: b.start,
  principal: display(b.principal),
  held: display(b.held),
  guardDays: b.guardDays,
  guardPool: b.guardPool.toString(),
  earliest: b.earliest,
  maxUses: b.maxUses,
});

export class Certificates {
  constructor(calendar, events = []) {
    this.calendar = calendar;
    this.book = new Map();
    for (const event of events) this.restore(event);
  }
  restore(event) {
    key(event.cert);
    expect(!this.book.has(event.cert), "存单号重复");
    const state = this.replay(event.log);
    this.book.set(event.cert, {
      id: event.cert,
      label: text(event.label),
      log: event.log,
      state,
    });
  }
  // 纯回放：由不可变事件重建派生状态，重开存档后逐笔可查。
  replay(log) {
    expect(Array.isArray(log) && log.length, "存单事件为空");
    expect(log[0].type === "open", "存单缺少开立事件");
    const open = log[0];
    const state = {
      spec: structuredClone(open.spec),
      batches: open.batches.map(hydrateBatch),
      requests: [],
      interest: [],
    };
    for (const e of log.slice(1)) {
      if (e.type === "capitalize") this.applyCapitalize(state, e);
      else if (e.type === "reserve") this.applyReserve(state, e, false);
      else if (e.type === "pay") this.applyPay(state, e);
      else if (e.type === "void") this.applyVoid(state, e);
      else throw Error("未知存单事件");
    }
    this.assertInvariants(state);
    return state;
  }
  assertInvariants(state) {
    let held = 0n;
    for (const b of state.batches) {
      expect(b.held >= 0n && b.held <= b.principal, "批次本金账不平");
      expect(b.guardPool >= 0n, "保息池不能为负");
      held += b.held;
    }
    let reserved = 0n;
    for (const r of state.requests)
      if (r.status === "retained")
        for (const l of r.lines) reserved += l.principal;
    expect(held >= reserved, "保留份额超过剩余本金");
    let live = 0n;
    for (const it of state.interest) if (it.status === "held")
      for (const s of it.shares) live += fen(s.amount);
    expect(live === this.heldInterest(state), "在持周期利息账不平");
  }
  heldInterest(state) {
    let sum = 0n;
    for (const it of state.interest)
      if (it.status === "held") for (const s of it.shares) sum += fen(s.amount);
    return sum;
  }

  earlyRate(state, date) {
    const product = earlyProduct(state.spec.product);
    const rows = this.calendar
      .list({ screen: state.spec.screen, date, version: this.calendar.version })
      .filter((r) => r.product === product);
    expect(rows.length === 1, "支取日没有唯一的提前支取牌价");
    const price = terms(rows[0].price);
    expect(price.method === "simple" && price.cycle === 0, "提前牌价须为单利");
    return { rate: decimal(price.annual, 6), basis: price.basis, notice: rows[0].id };
  }
  originalRate(state) {
    const price = terms(state.spec.price);
    return { rate: decimal(price.annual, 6), basis: price.basis };
  }

  // 某日期前已发生但尚未入账的周期转入（按 capDate、批次排序）。
  dueCapitalizations(state, date) {
    const spec = terms(state.spec.price);
    if (spec.method !== "compound") return [];
    const tick = day(date);
    const due = [];
    for (const batch of state.batches) {
      let cursor = day(batch.start) + spec.cycle;
      while (cursor < tick) {
        const capDate = shift(batch.start, cursor - day(batch.start));
        if (
          !state.interest.some(
            (it) => it.kind === "cycle" && it.batch === batch.id && it.capDate === capDate,
          )
        )
          due.push({ batch: batch.id, capDate });
        cursor += spec.cycle;
      }
    }
    return due.sort(
      (a, b) => day(a.capDate) - day(b.capDate) || a.batch.localeCompare(b.batch),
    );
  }
  // 计算并落地一次周期转入：金额与摊回份额在发生时固定，回放直接复用。
  buildCapitalize(state, batchId, capDate, idPrefix) {
    const spec = terms(state.spec.price);
    const balance = state.batches
      .filter((b) => day(b.start) < day(capDate))
      .reduce((s, b) => s + b.held, 0n);
    const amount = seg(
      balance,
      this.originalRate(state).rate,
      this.originalRate(state).basis,
      spec.cycle,
    );
    const parts = state.batches
      .filter((b) => day(b.start) < day(capDate))
      .map((b) => ({ id: b.id, held: b.held }))
      .sort((a, z) =>
        z.held > a.held ? -1 : z.held < a.held ? 1 : a.id.localeCompare(z.id),
      );
    let allocated = 0n;
    const shares = parts.map((p, i) => {
      let share;
      if (i === parts.length - 1) share = amount - allocated;
      else {
        share = balance > 0n ? (amount * p.held) / balance : 0n;
        allocated += share;
      }
      return { batch: p.id, amount: display(share) };
    });
    const seq = state.interest.filter((it) => it.kind === "cycle").length;
    return {
      type: "capitalize",
      id: idPrefix + "-C" + seq,
      kind: "cycle",
      batch: batchId,
      capDate,
      amount: display(amount),
      shares,
    };
  }
  applyCapitalize(state, event) {
    expect(
      !state.interest.some((it) => it.id === event.id),
      "周期转入事件重复",
    );
    state.interest.push({
      id: event.id,
      kind: "cycle",
      batch: event.batch,
      capDate: event.capDate,
      amount: event.amount,
      shares: structuredClone(event.shares),
      status: "held",
    });
  }

  provisionalFor(state, batchId, date) {
    let sum = 0n;
    for (const it of state.interest)
      if (it.kind === "cycle" && day(it.capDate) <= day(date))
        for (const s of it.shares) if (s.batch === batchId) sum += fen(s.amount);
    return sum;
  }
  settledFor(state, batchId) {
    let sum = 0n;
    for (const r of state.requests)
      if (r.status === "paid")
        for (const p of r.paid)
          for (const l of p.lines)
            for (const c of l.claw) if (c.batch === batchId) sum += fen(c.amount);
    return sum;
  }

  applyReserve(state, event, validate) {
    expect(!state.requests.some((r) => r.id === event.id), "预约号重复");
    const req = {
      id: key(event.id),
      type: event.kind === "collect" ? "collect" : "withdraw",
      wanted: event.wanted,
      payDate: event.payDate,
      status: "retained",
      lines: event.lines.map((l) => ({
        batch: key(l.batch),
        principal: fen(l.principal),
        guardDays: size(l.guardDays, 0, 3660),
      })),
      paid: [],
    };
    if (validate) this.checkLines(state, req);
    state.requests.push(req);
  }
  checkLines(state, req) {
    expect(req.lines.length, "拆分不能为空");
    const seen = new Set();
    for (const line of req.lines) {
      const batch = state.batches.find((b) => b.id === line.batch);
      expect(batch, "拆分引用了不存在的批次");
      expect(!seen.has(line.batch), "同一批次在一次拆分中重复");
      seen.add(line.batch);
      expect(line.principal > 0n, "拆出本金须大于零");
      expect(
        day(req.payDate) >= day(batch.start) + batch.earliest,
        "早于该笔最早可领日",
      );
      expect(line.guardDays <= batch.guardDays, "超过该笔可保息天数");
      const reservedGuard = this.reservedGuard(state, batch.id);
      expect(
        line.principal * BigInt(line.guardDays) <= batch.guardPool - reservedGuard,
        "保息天数不足",
      );
      const reservedPrincipal = this.reservedPrincipal(state, batch.id);
      expect(
        line.principal <= batch.held - reservedPrincipal,
        "保留份额超过该笔剩余本金",
      );
      const floor = money(state.spec.floor);
      expect(
        batch.held - reservedPrincipal - line.principal >= floor,
        "留在单里的本金低于剩余起存额",
      );
      if (req.type === "withdraw")
        expect(
          this.usedCount(state, batch.id) +
            this.retainedUses(state, batch.id) +
            1 <=
            batch.maxUses,
          "约定支取次数不足",
        );
    }
  }
  reservedPrincipal(state, batchId) {
    let sum = 0n;
    for (const r of state.requests)
      if (r.status === "retained")
        for (const l of r.lines) if (l.batch === batchId) sum += l.principal;
    return sum;
  }
  reservedGuard(state, batchId) {
    let sum = 0n;
    for (const r of state.requests)
      if (r.status === "retained")
        for (const l of r.lines)
          if (l.batch === batchId) sum += l.principal * BigInt(l.guardDays);
    return sum;
  }
  usedCount(state, batchId) {
    let n = 0;
    for (const r of state.requests)
      if (r.status === "paid" && r.type === "withdraw")
        for (const p of r.paid)
          for (const l of p.lines) if (l.batch === batchId) n++;
    return n;
  }
  retainedUses(state, batchId) {
    let n = 0;
    for (const r of state.requests)
      if (r.status === "retained" && r.type === "withdraw")
        for (const l of r.lines) if (l.batch === batchId) n++;
    return n;
  }

  // 一条支取线在支取日的利息：保息段按原定期利率，超出天数按提前牌价单利。
  lineInterest(state, line, payDate) {
    const batch = state.batches.find((b) => b.id === line.batch);
    const days = size(day(payDate) - day(batch.start), 1, 3660);
    const guarded = Math.min(line.guardDays, days);
    const early = days - guarded;
    const orig = this.originalRate(state);
    const board = this.earlyRate(state, payDate);
    const kept = seg(line.principal, orig.rate, orig.basis, guarded);
    const cut = seg(line.principal, board.rate, board.basis, early);
    return { days, guarded, early, kept, cut, interest: kept + cut, boardNotice: board.notice };
  }

  // 周期利息收回/补记：按批次摊比核算，FIFO 冲在持利息，净差进入实付。
  settleClaw(state, batchId, paidPrincipal, payDate) {
    const batch = state.batches.find((b) => b.id === batchId);
    const provisional = this.provisionalFor(state, batchId, payDate);
    const settled = this.settledFor(state, batchId);
    const remainPrincipal = batch.held - paidPrincipal;
    const remainShare =
      batch.principal > 0n ? (provisional * remainPrincipal) / batch.principal : 0n;
    const target = provisional - remainShare - settled;
    const claw = [];
    let remaining = target;
    const holders = state.interest
      .filter((it) => it.status === "held" && it.kind === "cycle")
      .sort((a, b) => day(a.capDate) - day(b.capDate) || a.id.localeCompare(b.id));
    for (const it of holders) {
      if (remaining <= 0n) break;
      const share = it.shares.find((s) => s.batch === batchId);
      if (!share) continue;
      const take = fen(share.amount) < remaining ? fen(share.amount) : remaining;
      if (take > 0n) {
        claw.push({
          interest: it.id,
          capDate: it.capDate,
          batch: batchId,
          amount: display(take),
        });
        remaining -= take;
      }
    }
    return {
      provisional: display(provisional),
      target: display(target),
      claw,
      short: display(remaining > 0n ? remaining : 0n),
    };
  }
  applyPay(state, event) {
    const req = state.requests.find((r) => r.id === event.request);
    expect(req && req.status === "retained", "保留单不存在或已处理");
    const date = event.payDate;
    expect(day(date) >= day(req.payDate), "不能早于约定领取日付款");
    const settled = new Set(
      req.paid.flatMap((p) => p.lines.map((l) => l.batch)),
    );
    // 可选本次实付的批次；缺省付清全部未付线，支持同一预约分次确认。
    const wanted = event.batches
      ? event.batches.map((b) => key(b))
      : req.lines.map((l) => l.batch);
    const pick = new Set(wanted);
    for (const b of pick) {
      expect(
        req.lines.some((l) => l.batch === b),
        "本次实付批次不在预约拆分中",
      );
      expect(!settled.has(b), "该批次已实付，不能重复确认");
    }
    const due = req.lines.filter((l) => pick.has(l.batch));
    expect(due.length, "本次没有待付的拆分线");
    const newCaps = [];
    for (const c of this.dueCapitalizations(state, date)) {
      const ev = this.buildCapitalize(state, c.batch, c.capDate, event.paymentId);
      this.applyCapitalize(state, ev);
      newCaps.push(ev);
    }
    const payment = {
      id: key(event.paymentId),
      payDate: date,
      lines: [],
      net: "0.00",
    };
    let net = 0n;
    for (const line of due) {
      const batch = state.batches.find((b) => b.id === line.batch);
      const calc = this.lineInterest(state, line, date);
      let claw = { claw: [], short: "0.00", provisional: "0.00", target: "0.00" };
      if (terms(state.spec.price).method === "compound")
        claw = this.settleClaw(state, batch.id, line.principal, date);
      const adjustment = -signed(claw.target);
      const lineNet = line.principal + calc.interest + adjustment;
      payment.lines.push({
        batch: batch.id,
        principal: display(line.principal),
        guarded: calc.guarded,
        early: calc.early,
        kept: display(calc.kept),
        cut: display(calc.cut),
        interest: display(calc.interest),
        boardNotice: calc.boardNotice,
        provisional: claw.provisional,
        clawTarget: claw.target,
        claw: claw.claw,
        short: claw.short,
        net: display(lineNet),
      });
      net += lineNet;
      batch.held -= line.principal;
      batch.guardPool -= line.principal * BigInt(line.guardDays);
      for (const c of claw.claw) {
        const it = state.interest.find((x) => x.id === c.interest);
        const share = it.shares.find((s) => s.batch === batch.id);
        share.amount = display(fen(share.amount) - fen(c.amount));
        if (it.shares.every((s) => fen(s.amount) === 0n)) it.status = "settled";
      }
    }
    payment.net = display(net);
    req.paid.push(payment);
    const done = new Set(req.paid.flatMap((p) => p.lines.map((l) => l.batch)));
    if (req.lines.every((l) => done.has(l.batch))) req.status = "paid";
    return newCaps;
  }
  applyVoid(state, event) {
    const req = state.requests.find((r) => r.id === event.request);
    expect(req && req.status === "retained", "只能撤回仍保留的请求");
    const settled = new Set(
      req.paid.flatMap((p) => p.lines.map((l) => l.batch)),
    );
    const remaining = req.lines.filter((l) => !settled.has(l.batch));
    expect(remaining.length, "该预约已全部实付，没有可撤回的部分");
    // 整笔未支付的撤回不占支取次数；部分支付后撤剩余线，已付那次仍占一次。
    req.lines = req.lines.filter((l) => settled.has(l.batch));
    req.status = req.paid.length ? "paid" : "void";
    req.voided = remaining.map((l) => l.batch);
  }

  open(input) {
    const id = key(input.id);
    expect(!this.book.has(id), "存单号已用");
    const product = key(input.product);
    earlyProduct(product);
    const row = this.calendar.select({
      screen: input.screen,
      date: input.start,
      start: input.start,
      end: input.end,
      amount: input.amount,
      product,
    });
    expect(row.category === "deposit", "只有存款可开模拟存单");
    const batches = normalizeBatches(input.batches);
    const total = batches.reduce((s, b) => s + b.principal, 0n);
    expect(total === money(input.amount), "各笔转入本金之和须等于存单本金");
    for (const b of batches)
      expect(day(b.start) >= day(input.start), "转入日不能早于起息日");
    expect(day(input.end) > day(input.start), "到期日须晚于起息日");
    expect(screens.includes(input.screen), "渠道不合法");
    const screen = input.screen;
    const spec = {
      product,
      screen,
      start: input.start,
      end: input.end,
      amount: display(total),
      partialCount: size(input.partialCount, 1, 50),
      unit: display(money(input.unit)),
      floor: display(money(input.floor)),
      notice: row.id,
      price: terms(row.price),
    };
    const openEvent = { type: "open", spec, batches: batches.map(serializeBatch) };
    const state = this.replay([openEvent]);
    const cert = { id, label: text(input.label), log: [openEvent], state };
    this.book.set(id, cert);
    return this.view(id);
  }

  // 试算拆分：围绕目标净额给可办拆法；凑不齐时给相邻可领金额与限制原因。
  plan(input) {
    const state = this.stateOf(input.id);
    const date = input.payDate;
    day(date);
    const target = money(input.target);
    const unit = money(state.spec.unit);
    const priced = this.enumerate(state, date, unit).map((lines) =>
      this.pricePlan(state, lines, date),
    );
    const exact = priced.filter((p) => fen(p.net) === target);
    let neighbors = null;
    let ranked;
    if (exact.length) {
      ranked = exact;
    } else {
      const pick = this.nearest(priced, target);
      ranked = pick ? [pick] : [];
      neighbors = pick
        ? {
            below: pick.below ? this.present(pick.below) : null,
            above: pick.above ? this.present(pick.above) : null,
            limits: pick.limits,
          }
        : { below: null, above: null, limits: ["当前没有任何可办拆分"] };
    }
    ranked = ranked
      .sort((a, b) =>
        fen(a.loss) < fen(b.loss)
          ? -1
          : fen(a.loss) > fen(b.loss)
            ? 1
            : fen(b.net) < fen(a.net)
              ? -1
              : fen(b.net) > fen(a.net)
                ? 1
                : 0,
      )
      .slice(0, 4);
    return {
      id: input.id,
      payDate: date,
      target: display(target),
      exact: exact.length > 0,
      options: ranked.map((p) => this.present(p)),
      neighbors,
    };
  }
  enumerate(state, date, unit) {
    const avail = state.batches
      .map((b) => {
        const reservedP = this.reservedPrincipal(state, b.id);
        const maxUnits = Math.max(0, Number((b.held - reservedP) / unit));
        return { batch: b, maxUnits };
      })
      .filter((x) => x.maxUnits > 0);
    const floor = money(state.spec.floor);
    const results = [];
    const walk = (idx, lines) => {
      if (idx === avail.length) {
        if (lines.length) results.push(lines);
        return;
      }
      const { batch, maxUnits } = avail[idx];
      walk(idx + 1, lines);
      if (day(date) < day(batch.start) + batch.earliest) return;
      if (
        this.usedCount(state, batch.id) + this.retainedUses(state, batch.id) + 1 >
        batch.maxUses
      )
        return;
      const reservedP = this.reservedPrincipal(state, batch.id);
      const availablePool = batch.guardPool - this.reservedGuard(state, batch.id);
      for (let u = 1; u <= maxUnits; u++) {
        const amount = unit * BigInt(u);
        if (batch.held - reservedP - amount < floor) break;
        // 该拆出本金可享的最大保息天数 = 剩余保息池 / 本金，并受批次上限约束。
        const guard = Math.min(
          batch.guardDays,
          Number(availablePool / amount),
        );
        walk(idx + 1, [
          ...lines,
          { batch: batch.id, principal: amount, guardDays: guard },
        ]);
      }
    };
    walk(0, []);
    return results;
  }
  pricePlan(state, lines, date) {
    let net = 0n,
      principal = 0n,
      loss = 0n;
    const detail = lines.map((line) => {
      const calc = this.lineInterest(state, line, date);
      const batch = state.batches.find((b) => b.id === line.batch);
      const full = seg(
        line.principal,
        this.originalRate(state).rate,
        this.originalRate(state).basis,
        calc.days,
      );
      let clawTarget = 0n;
      if (terms(state.spec.price).method === "compound")
        clawTarget = signed(this.settleClaw(state, batch.id, line.principal, date).target);
      const lineNet = line.principal + calc.interest - clawTarget;
      net += lineNet;
      principal += line.principal;
      loss += full - calc.interest;
      return {
        ...line,
        days: calc.days,
        kept: display(calc.kept),
        cut: display(calc.cut),
        interest: display(calc.interest),
        full: display(full),
        clawTarget: display(clawTarget),
        lineNet: display(lineNet),
        boardNotice: calc.boardNotice,
      };
    });
    return {
      lines: detail,
      net: display(net),
      principal: display(principal),
      loss: display(loss),
    };
  }
  nearest(priced, target) {
    const sorted = [...priced].sort((a, b) =>
      fen(a.net) < fen(b.net) ? -1 : fen(a.net) > fen(b.net) ? 1 : 0,
    );
    let below = null,
      above = null;
    for (const p of sorted) {
      if (fen(p.net) <= target) below = p;
      if (fen(p.net) > target && !above) above = p;
    }
    const pick = (() => {
      if (below && above)
        return target - fen(below.net) <= fen(above.net) - target ? below : above;
      return below || above;
    })();
    if (!pick) return null;
    const limits = [];
    if (!below)
      limits.push("受剩余起存额、本金单位或最早可领日限制，没有更低的可领金额");
    if (!above) limits.push("已达可支取本金上限，凑不出更高的相邻金额");
    if (below && above) limits.push("本金按单位取整，目标净额落在相邻两档之间");
    return { ...pick, below, above, limits };
  }
  present(plan) {
    return {
      net: plan.net,
      principal: plan.principal,
      loss: plan.loss,
      lines: plan.lines.map((l) => ({
        batch: l.batch,
        principal: display(l.principal),
        guardDays: l.guardDays,
        days: l.days,
        kept: l.kept,
        cut: l.cut,
        interest: l.interest,
        clawTarget: l.clawTarget,
        lineNet: l.lineNet,
        boardNotice: l.boardNotice,
      })),
    };
  }

  reserve(input) {
    const cert = this.certOf(input.id);
    const state = cert.state;
    const event = {
      type: "reserve",
      id: key(input.requestId),
      kind: input.kind === "collect" ? "collect" : "withdraw",
      wanted: display(money(input.wanted)),
      payDate: input.payDate,
      lines: input.lines,
    };
    this.applyReserve(state, event, true);
    cert.log.push(event);
    this.assertInvariants(state);
    return this.view(input.id);
  }
  pay(input) {
    const cert = this.certOf(input.id);
    const state = cert.state;
    const req = state.requests.find((r) => r.id === key(input.requestId));
    expect(req, "预约不存在");
    const paymentId = key(input.paymentId);
    expect(
      !cert.log.some((e) => e.type === "pay" && e.paymentId === paymentId),
      "实付号重复",
    );
    const event = {
      type: "pay",
      request: req.id,
      paymentId,
      payDate: input.payDate,
      ...(Array.isArray(input.batches) ? { batches: input.batches } : {}),
    };
    const newCaps = this.applyPay(state, event);
    cert.log.push(...newCaps, event);
    this.assertInvariants(state);
    return this.view(input.id);
  }
  void(input) {
    const cert = this.certOf(input.id);
    const event = { type: "void", request: key(input.requestId) };
    this.applyVoid(cert.state, event);
    cert.log.push(event);
    return this.view(input.id);
  }
  stateOf(id) {
    return this.certOf(id).state;
  }
  certOf(id) {
    return expect(this.book.get(key(id)), "找不到模拟存单");
  }
  view(id) {
    const state = this.stateOf(id);
    const cert = this.certOf(id);
    return {
      id: cert.id,
      label: cert.label,
      spec: state.spec,
      batches: state.batches.map((b) => ({
        id: b.id,
        start: b.start,
        principal: display(b.principal),
        held: display(b.held),
        guardDays: b.guardDays,
        guardPool: b.guardPool.toString(),
        earliest: b.earliest,
        maxUses: b.maxUses,
        usesLeft: b.maxUses - this.usedCount(state, b.id),
      })),
      requests: state.requests.map((r) => ({
        id: r.id,
        type: r.type,
        wanted: r.wanted,
        payDate: r.payDate,
        status: r.status,
        lines: r.lines.map((l) => ({ ...l, principal: display(l.principal) })),
        paid: structuredClone(r.paid),
        ...(r.voided ? { voided: r.voided } : {}),
      })),
      interest: structuredClone(state.interest),
    };
  }
  list() {
    return [...this.book.values()].map((c) => ({
      id: c.id,
      label: c.label,
      product: c.state.spec.product,
      start: c.state.spec.start,
      end: c.state.spec.end,
      principal: c.state.spec.amount,
      held: display(c.state.batches.reduce((s, b) => s + b.held, 0n)),
      requests: c.state.requests.length,
    }));
  }
  events() {
    return [...this.book.values()].map((c) => ({
      cert: c.id,
      label: c.label,
      log: structuredClone(c.log),
    }));
  }
}
