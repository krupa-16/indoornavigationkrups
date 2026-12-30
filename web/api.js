export async function api(path, body, method, signal) {
  const form = body instanceof FormData;
  const res = await fetch("/api/" + path, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: {
      "X-Indnav": "1",
      ...(form ? {} : { "Content-Type": "application/json" }),
    },
    body: form ? body : JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(
      Array.isArray(data?.detail)
        ? data.detail.map((v) => v.msg).join(" · ")
        : data?.detail || "Request failed. Please retry.",
    );
  return data;
}
export const query = (o) => new URLSearchParams(o).toString();
export const label = (n) => n.name + " · " + n.floor;
export function upload(file) {
  let f = new FormData();
  f.append("file", file);
  return f;
}
