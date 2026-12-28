// Only these operations may cross the relay. Never forward arbitrary local paths.
export const limits = {
  gemini: 150000,
  meta_ai: 8000,
  muse: 100000,
  chatgpt: 150000,
  deepseek: 150000,
  grok: 150000,
  copilot: 9500,
  kimi: 100000,
  qwen: 100000,
  zai: 100000,
  mistral: 100000,
  perplexity: 100000,
  duck: 15000,
  longcat: 30000,
};
export const providers = Object.keys(limits);
export const modes = ["auto", "fast", "thinking", "pro"];
export const maxBytes = 8 * 1024 * 1024;
export const types = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
];
const valid = (id) => providers.includes(id);
const list = (ids) =>
  Array.isArray(ids) &&
  ids.length <= providers.length &&
  ids.every(valid) &&
  new Set(ids).size === ids.length;
export function normalize(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const {
    op = "ask",
    provider,
    providers: targets,
    prompt,
    mode,
    images,
    sessionId,
    fallback,
  } = input;
  const data = { op };
  if (op === "auth")
    return list(targets) && targets.length ? { op, providers: targets } : null;
  if (op === "list" || op === "health") return data;
  if (sessionId !== undefined) {
    if (typeof sessionId !== "string" || !/^[-\w]{1,100}$/.test(sessionId))
      return null;
    data.sessionId = sessionId;
  }
  if (op === "close") return sessionId ? data : null;
  if (mode !== undefined) {
    if (!modes.includes(mode)) return null;
    data.mode = mode;
  }
  if (op === "create")
    return valid(provider) ? { op, provider, ...(mode && { mode }) } : null;
  if (op === "parallel") {
    if (!list(targets) || !targets.length || provider || sessionId || fallback)
      return null;
    data.providers = targets;
  } else if (op === "ask") {
    if (sessionId) {
      if (
        provider !== undefined ||
        targets !== undefined ||
        fallback !== undefined
      )
        return null;
    } else if (targets) {
      if (!list(targets) || !targets.length || fallback || provider)
        return null;
      data.providers = targets;
    } else {
      if (
        !valid(provider) ||
        !list(fallback ?? []) ||
        fallback?.includes(provider)
      )
        return null;
      data.provider = provider;
      if (fallback !== undefined) data.fallback = fallback;
    }
  } else return null;
  const max = Math.min(
    150000,
    ...(targets ?? [provider, ...(fallback ?? [])])
      .filter(valid)
      .map((id) => limits[id]),
  );
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > max)
    return null;
  data.prompt = prompt;
  if (images !== undefined) {
    if (!Array.isArray(images) || images.length !== 1) return null;
    let raw = images[0];
    let mimeType = raw?.mimeType ?? "image/png";
    let encoded = typeof raw === "string" ? raw : raw?.data;
    if (typeof encoded !== "string" || encoded.length > maxBytes) return null;
    if (encoded.startsWith("data:")) {
      const pos = encoded.indexOf(";base64,");
      if (pos < 5) return null;
      mimeType = encoded.slice(5, pos);
      encoded = encoded.slice(pos + 8);
    }
    if (
      !types.includes(mimeType) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ||
      encoded.length % 4
    )
      return null;
    data.images = [{ mimeType, data: encoded }];
  }
  return data;
}

export function localRequest(input) {
  const command = normalize(input);
  if (!command) throw Error("Invalid relay command");
  const { op, ...body } = command;
  switch (op) {
    case "auth":
      return ["auth?providers=" + body.providers.join(","), "GET"];
    case "health":
      return ["ping", "GET"];
    case "list":
      return ["sessions", "GET"];
    case "close":
      return ["sessions/" + body.sessionId, "DELETE"];
    case "create":
      return ["sessions", "POST", body];
    case "parallel":
      return ["ask-all", "POST", body];
    default:
      return [
        "ask",
        "POST",
        {
          ...body,
          ...(!body.sessionId &&
            !body.providers &&
            !body.fallback && { fallback: [] }),
        },
      ];
  }
}
