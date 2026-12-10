import { attach, keepAliveComment } from "@/lib/game/hub";
import { isClientId, isRoomCode } from "@/lib/game/protocol";
import { CORS } from "../cors";

// Game relay: every host and phone listens here (Server-Sent Events).
// Only in the server build: the static export leaves `*.server.ts` out (see next.config.ts).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request) {
  const url = new URL(request.url);
  const room = url.searchParams.get("room");
  const role = url.searchParams.get("role");
  const id = url.searchParams.get("id");
  if (!isRoomCode(room) || !isClientId(id) || (role !== "host" && role !== "pad")) {
    return new Response("bad request", { status: 400, headers: CORS });
  }

  const encoder = new TextEncoder();
  let detach: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    detach?.();
    detach = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (data: string) => {
        try {
          controller.enqueue(encoder.encode(data));
        } catch {
          stop();
        }
      };
      detach = attach(room, role, id, send);
      if (!detach) {
        controller.enqueue(encoder.encode(`event: refused\ndata: {}\n\n`));
        controller.close();
        return;
      }
      // the first bytes open the stream in every browser; the comment keeps proxies from closing it
      send(`retry: 1000\n\n`);
      timer = setInterval(() => send(keepAliveComment()), 15000);
      request.signal.addEventListener("abort", () => {
        stop();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      ...CORS,
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform: the server's gzip would otherwise buffer the stream
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
