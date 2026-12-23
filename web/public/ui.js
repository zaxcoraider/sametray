// Small helpers shared by every screen.
export const $ = (id) => document.getElementById(id);
export const usd = (n) => '$' + n.toFixed(2);
export const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
};
export const call = async (path, body) => {
  const r = await fetch(
    path,
    body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  );
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
};
export const toCents = (text) => (/^\d+(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : NaN);
