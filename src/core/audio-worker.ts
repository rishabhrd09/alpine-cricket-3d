// Renders sounds away from the main thread. Takes a list of orders and sends each one back as soon as it is done.
import { render } from './audio-recipes.ts';
import type { Delivery, Order } from './audio-recipes.ts';

const scope = globalThis as unknown as {
  onmessage: ((e: MessageEvent<Order[]>) => void) | null;
  postMessage(message: Delivery, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  for (const order of e.data) {
    const channels = render(order.name, order.take, order.rate);
    scope.postMessage({ ...order, channels }, channels.map((c) => c.buffer));
  }
};
