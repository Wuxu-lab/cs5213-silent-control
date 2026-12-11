import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import test from "node:test";
import { startServer } from "../server.mjs";

test("the browser receives one sample channel", { timeout: 4000 }, async () => {
  const { http, udp } = startServer({ port: 0, signalPort: 0 });
  const sender = createSocket("udp4");
  const abort = new AbortController();
  try {
    await Promise.all([once(http, "listening"), once(udp, "listening")]);
    const address = "http://127.0.0.1:" + http.address().port;
    const response = await fetch(address + "/signal", { signal: abort.signal });
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    assert.match(decoder.decode((await reader.read()).value), /ready/);

    const channels = Array.from({ length: 25 }, (_, index) => index / 100);
    for (const packet of [
      {"samples": [[1, 2], [3, 4]]},
      {"samples": channels},
    ]) {
      await new Promise((resolve, reject) =>
        sender.send(JSON.stringify(packet), udp.address().port, "127.0.0.1",
          error => error ? reject(error) : resolve()),
      );
    }
    const text = decoder.decode((await reader.read()).value);
    assert.deepEqual(JSON.parse(text.replace(/^data: /, "")), channels);
  } finally {
    abort.abort();
    sender.close();
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
  }
});
