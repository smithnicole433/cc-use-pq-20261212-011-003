import { Calendar } from "../bulletin/calendar.js";
import { card, verify, matrix } from "../bulletin/signage.js";
import { Receipts, quote } from "./receipts.js";
import { Certificates } from "./certificates.js";
import { fixture } from "../bulletin/samples.js";
import { expect, size } from "../pricing/decimal.js";
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
export function directory(path) {
  mkdirSync(path, { recursive: true });
  const file = join(path, "office.json");
  return {
    load() {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    store(state) {
      writeFileSync(file + ".new", JSON.stringify(state), { flush: true });
      renameSync(file + ".new", file);
    },
  };
}
export class Branch {
  constructor(storage) {
    this.storage = storage;
    let initial = storage.load() ?? { notices: [fixture()], receipts: [], certs: [] };
    this.attach(initial);
  }
  attach(state) {
    expect(
      Array.isArray(state.notices) &&
        Array.isArray(state.receipts) &&
        Array.isArray(state.certs ?? []),
      "存档不完整",
    );
    const cal = new Calendar(state.notices);
    const journal = new Receipts(cal, state.receipts);
    const vault = new Certificates(cal, state.certs ?? []);
    this.cal = cal;
    this.journal = journal;
    this.vault = vault;
  }
  get version() {
    return this.cal.version;
  }
  browse(input) {
    const screen = input.screen;
    let active = this.cal.list(input);
    const term = (input.term || "").trim().toUpperCase();
    if (term)
      active = active.filter((r) =>
        [r.id, r.title, r.product].some((v) => v.toUpperCase().includes(term)),
      );
    let offset = size(input.offset ?? 0, 0, 1000000);
    let limit = size(input.limit ?? 10, 1, 50);
    return {
      count: active.length,
      offset,
      items: active.slice(offset, offset + limit).map((row) => card(row, screen)),
    };
  }
  query(input) {
    switch (input.action) {
      case "browse":
        return this.browse(input);
      case "version":
        return this.version;
      case "detail":
        return this.cal.find(input.id, input.version);
      case "matrix":
        return matrix(this.cal, input);
      case "proof": {
        let row = this.cal.find(input.id, input.version);
        expect(!row.closed, "已撤回");
        expect(
          this.cal.list(input).some((r) => r.id === row.id),
          "该渠道当日未挂牌",
        );
        return verify(row, input.screen, input.lines);
      }
      case "quote":
        return quote(this.cal, input.query);
      case "read":
        return this.journal.read(input.id);
      case "saved":
        return this.journal.list();
      case "compare":
        return this.journal.compare(input.id, input.other);
      case "events":
        return this.cal.all().filter((r) => r.product === input.product);
      case "certs":
        return this.vault.list();
      case "cert":
        return this.vault.view(input.id);
      case "plan":
        return this.vault.plan(input);
      default:
        throw Error("不支持的查询");
    }
  }
  execute(input) {
    const cal = new Calendar(this.cal.history);
    const journal = new Receipts(cal, [...this.journal.notes.values()]);
    const vault = new Certificates(cal, this.vault.events());
    let result;
    if (input.action === "keep") result = journal.keep(input);
    else if (input.action === "edit") result = cal.post(input.entry);
    else if (input.action === "openCert") result = vault.open(input);
    else if (input.action === "reserve") result = vault.reserve(input);
    else if (input.action === "pay") result = vault.pay(input);
    else if (input.action === "void") result = vault.void(input);
    else throw Error("不支持的办理");
    const state = {
      notices: cal.history,
      receipts: [...journal.notes.values()],
      certs: vault.events(),
    };
    this.storage.store(structuredClone(state));
    this.cal = cal;
    this.journal = journal;
    this.vault = vault;
    return result;
  }
}
