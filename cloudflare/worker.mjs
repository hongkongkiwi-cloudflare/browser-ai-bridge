import { DurableObject } from "cloudflare:workers";
import { route } from "./gateway.mjs";
import { Relay } from "./relay.mjs";

export class BrowserBridge extends DurableObject {
  relay = new Relay(this.ctx);
  fetch(request) {
    return this.relay.fetch(request);
  }
  alarm() {
    return this.relay.inbox.drain(!!this.relay.socket());
  }
  webSocketMessage(socket, message) {
    this.relay.reply(socket, message);
  }
  webSocketClose(socket) {
    if (socket.readyState === 2) socket.close(1000, "Disconnected");
    this.relay.disconnect(socket);
  }
  webSocketError(socket) {
    this.relay.disconnect(socket);
  }
}

export default {
  fetch(request, env, ctx) {
    return route(
      request,
      env,
      (clean) => env.BROWSER_BRIDGE.getByName("personal").fetch(clean),
      ctx.access,
    );
  },
};
