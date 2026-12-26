// Keep the upstream local-only server and CDP on loopback.
import { createServer } from "node:http";
import { Readable } from "node:stream";

createServer(async (req, res) => {
  const ping = req.method === "GET" && req.url === "/api/ping";
  const ask = req.method === "POST" && req.url === "/api/ask";
  if (!ping && !ask) return res.writeHead(404).end();
  try {
    const response = await fetch("http://127.0.0.1:3333" + req.url, {
      method: req.method,
      headers: { "content-type": "application/json" },
      ...(ask && { body: req, duplex: "half" }),
      redirect: "error",
    });
    res.writeHead(response.status, { "content-type": "application/json" });
    Readable.fromWeb(response.body).pipe(res);
  } catch {
    res.writeHead(503).end("Bridge starting. Retry shortly.");
  }
}).listen(8080, "0.0.0.0");
