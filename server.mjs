import { createSocket } from "node:dgram";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { isFrame } from "./src/signal.js";

const publicFiles = new Map([
  ["/adaptive-gate.js", ["adaptive-gate.js", "text/javascript"]],
  ["/demo.html", ["demo.html", "text/html"]],
  ["/demo-app.js", ["demo-app.js", "text/javascript"]],
  ["/demo-control.js", ["demo-control.js", "text/javascript"]],
  ["/model.html", ["model.html", "text/html"]],
  ["/model-app.js", ["model-app.js", "text/javascript"]],
  ["/personal-model.js", ["personal-model.js", "text/javascript"]],
  ["/cnn.js", ["cnn.js", "text/javascript"]],
  ["/vendor/tf.min.js", ["vendor/tf.min.js", "text/javascript"]],
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/signal.js", ["signal.js", "text/javascript"]],
  ["/control.js", ["control.js", "text/javascript"]],
  ["/capture.js", ["capture.js", "text/javascript"]],
]);

export function startServer({ port = 5213, signalPort = 5214 } = {}) {
  const host = "127.0.0.1";
  const clients = new Set();
  const udp = createSocket("udp4");
  const http = createServer(async (request, response) => {
    if (request.headers.host !== host + ":" + http.address().port) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return;
    }
    if (request.url === "/signal") {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(": ready\n\n");
      clients.add(response);
      response.on("close", () => clients.delete(response));
      return;
    }
    const asset = publicFiles.get(request.url);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    try {
      const [file, type] = asset;
      const content = await readFile(new URL("./dist/" + file, import.meta.url));
      response.writeHead(200, { "Content-Type": type + "; charset=utf-8" }).end(content);
    } catch {
      response.writeHead(503).end("Dashboard files are missing. Follow the build steps in README.md.");
    }
  });

  udp.on("message", datagram => {
    if (datagram.length > 2048) return;
    let packet;
    try {
      packet = JSON.parse(datagram.toString());
    } catch {
      return;
    }
    if (!isFrame(packet?.samples)) return;
    const event = "data: " + JSON.stringify(packet.samples) + "\n\n";
    for (const client of clients) {
      if (client.writableNeedDrain) client.destroy();
      else client.write(event);
    }
  });
  http.on("close", () => udp.close());
  udp.bind(signalPort, host);
  http.listen(port, host);
  return { http, udp };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { http, udp } = startServer({
    port: Number(process.env.SILENT_CONTROL_PORT || 5213),
    signalPort: Number(process.env.SILENT_CONTROL_SIGNAL_PORT || 5214),
  });
  http.on("listening", () => console.log("Open http://127.0.0.1:" + http.address().port));
  for (const socket of [http, udp]) {
    socket.on("error", error => {
      console.error("Silent Control could not start:", error.message);
      process.exitCode = 1;
      process.exit();
    });
  }
}
