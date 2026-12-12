export const get = (id) => document.getElementById(id);
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export function status(message) {
  get("note").textContent = message;
}
export function btn(name, fn) {
  let b = el("button", name);
  b.type = "button";
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn();
    } catch (error) {
      if (b.isConnected) status(error.message);
    } finally {
      b.disabled = Boolean(b.closest("[inert]"));
    }
  };
  return b;
}
export function field(parent, label, value, type = "text") {
  const wrapper = el("label", label);
  let node = type === "textarea" ? el("textarea") : el("input");
  if (type !== "textarea") node.type = type;
  node.value = value;
  wrapper.append(node);
  parent.append(wrapper);
  return node;
}
export function dropdown(parent, label, rows) {
  let wrap = el("label", label);
  let select = el("select");
  for (let [id, name] of rows) select.add(new Option(name, id));
  wrap.append(select);
  parent.append(wrap);
  return select;
}
export async function call(input, write = false) {
  const response = await fetch(write ? "/commit" : "/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}
export function render(row) {
  const item = el("article");
  item.dataset.id = row.id;
  item.append(el("small", row.product + " / " + row.id));
  row.lines.forEach((line, i) => {
    item.append(
      el(i === 0 ? "h3" : line.startsWith("年利率") ? "strong" : "p", line),
    );
  });
  return item;
}
export function exportJSON(name, value) {
  let link = el("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  link.download = name + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
