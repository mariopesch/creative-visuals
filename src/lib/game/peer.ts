"use client";

/**
 * A direct WebRTC data channel between a phone and the game host, so controller input stays in the
 * local network even when the app (and the relay) run on a server on the internet. The relay only
 * carries the few setup messages ("signalling": offer, answer, ICE candidates).
 *
 * The phone makes the offer, the host answers. Without ICE servers only local candidates are used,
 * which is all a phone in the same Wi-Fi needs. If the direct link fails (client isolation in
 * school Wi-Fi, browsers hiding local addresses), everything keeps going through the relay.
 * `NEXT_PUBLIC_GAME_STUN` (comma-separated stun: URLs) adds STUN servers for networks that need them.
 */

/** A signalling message, carried by the relay as `{ type: "rtc", ... }`. */
export interface RtcSignal {
  type: "rtc";
  sdp?: { type: "offer" | "answer"; sdp: string };
  ice?: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } | null;
}

export type PeerState = "connecting" | "open" | "closed";

const MAX_MESSAGE = 16 * 1024;

function iceServers(): RTCIceServer[] {
  const s = process.env.NEXT_PUBLIC_GAME_STUN ?? "";
  const urls = s
    .split(",")
    .map((u) => u.trim())
    .filter((u) => /^stuns?:/.test(u));
  return urls.length ? [{ urls }] : [];
}

export function webrtcAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.RTCPeerConnection === "function";
}

export class Peer {
  state: PeerState = "connecting";
  private pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  private pending: RTCIceCandidateInit[] = [];
  private haveRemote = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private role: "offer" | "answer",
    /** send a signalling message to the other side (through the relay) */
    private signal: (msg: RtcSignal) => void,
    private onMessage: (msg: unknown) => void,
    private onState: (s: PeerState) => void,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: iceServers() });
    this.pc.onicecandidate = (e) => {
      if (e.candidate) this.signal({ type: "rtc", ice: e.candidate.toJSON() as RtcSignal["ice"] });
    };
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === "failed" || s === "closed") this.close();
    };
    if (role === "offer") {
      // unordered but reliable: nothing gets lost, and the receiver keeps only the newest input anyway
      this.attach(this.pc.createDataChannel("game", { ordered: false }));
      void this.makeOffer();
    } else {
      this.pc.ondatachannel = (e) => this.attach(e.channel);
    }
    // no direct link after a while: give up (the relay keeps working)
    this.timer = setTimeout(() => {
      if (this.state === "connecting") this.close();
    }, 10_000);
  }

  private attach(dc: RTCDataChannel) {
    this.dc = dc;
    dc.onopen = () => this.setState("open");
    dc.onclose = () => this.close();
    dc.onmessage = (e) => {
      if (typeof e.data !== "string" || e.data.length > MAX_MESSAGE) return;
      try {
        this.onMessage(JSON.parse(e.data));
      } catch {
        /* ignore broken messages */
      }
    };
  }

  private async makeOffer() {
    try {
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.signal({ type: "rtc", sdp: { type: "offer", sdp: offer.sdp ?? "" } });
    } catch {
      this.close();
    }
  }

  /** A signalling message from the other side. */
  async handle(msg: RtcSignal) {
    if (this.state === "closed") return;
    try {
      if (msg.sdp && typeof msg.sdp.sdp === "string") {
        const want = this.role === "offer" ? "answer" : "offer";
        if (msg.sdp.type !== want || msg.sdp.sdp.length > MAX_MESSAGE) return;
        await this.pc.setRemoteDescription({ type: msg.sdp.type, sdp: msg.sdp.sdp });
        this.haveRemote = true;
        // candidates can arrive before the description (the relay does not keep their order)
        for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
        if (this.role === "answer") {
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          this.signal({ type: "rtc", sdp: { type: "answer", sdp: answer.sdp ?? "" } });
        }
      } else if (msg.ice && typeof msg.ice.candidate === "string" && msg.ice.candidate.length < 1024) {
        const c: RTCIceCandidateInit = { candidate: msg.ice.candidate, sdpMid: msg.ice.sdpMid ?? null, sdpMLineIndex: msg.ice.sdpMLineIndex ?? null };
        if (this.haveRemote) await this.pc.addIceCandidate(c).catch(() => {});
        else if (this.pending.length < 50) this.pending.push(c);
      }
    } catch {
      this.close();
    }
  }

  /** Send over the direct link. False if it is not open (then use the relay). */
  send(msg: unknown): boolean {
    if (this.state !== "open" || this.dc?.readyState !== "open") return false;
    try {
      this.dc.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  close() {
    if (this.state === "closed") return;
    if (this.timer) clearTimeout(this.timer);
    this.setState("closed");
    try {
      this.dc?.close();
      this.pc.close();
    } catch {
      /* ignore */
    }
  }

  private setState(s: PeerState) {
    if (this.state === s) return;
    this.state = s;
    this.onState(s);
  }
}
