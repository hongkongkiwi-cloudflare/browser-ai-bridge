import { handleContainer } from "./container.mjs";
import { DurableObject } from "cloudflare:workers";
import { route } from "./gateway.mjs";

export class BrowserBridge extends DurableObject {
  fetch(request) {
    return handleContainer(this.ctx, request);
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
