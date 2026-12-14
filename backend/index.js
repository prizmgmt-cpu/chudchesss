import { DurableObject } from "cloudflare:workers";
import { Chess } from "chess.js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (url.pathname === "/api/create" && request.method === "POST") {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let code = "";
      for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
      const id = env.CHESS_ROOM.idFromName(code);
      const stub = env.CHESS_ROOM.get(id);
      const init = await stub.fetch("https://room/init", { method: "POST" });
      if (!init.ok) return Response.json({ error: "Could not create room." }, { status: 500, headers: cors });
      return Response.json({ code }, { headers: cors });
    }
    if (url.pathname.startsWith("/ws/")) {
      const code = url.pathname.split("/")[2]?.toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) return new Response("Invalid room code", { status: 400 });
      const id = env.CHESS_ROOM.idFromName(code);
      return env.CHESS_ROOM.get(id).fetch(new Request("https://room/connect" + url.search, { headers: request.headers }));
    }
    return new Response("Not found", { status: 404 });
  }
};

export class ChessRoom extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/init" && request.method === "POST") {
      const exists = await this.ctx.storage.get("created");
      if (!exists) await this.ctx.storage.put({ created: true, fen: new Chess().fen(), history: [], players: {} });
      return new Response("OK");
    }
    if (url.pathname === "/connect") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
      const data = await this.ctx.storage.get(["created", "fen", "history", "players"]);
      if (!data.created) return new Response("Room not found", { status: 404 });
      const token = url.searchParams.get("token");
      if (!token) return new Response("Missing player token", { status: 400 });
      const players = data.players || {};
      let role = Object.keys(players).find(k => players[k] === token);
      if (!role) {
        role = !players.white ? "white" : !players.black ? "black" : null;
        if (!role) return new Response("This room already has two players", { status: 409 });
        players[role] = token;
        await this.ctx.storage.put({ players });
      }
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      // Use the Durable Object Hibernation API; do not also call server.accept().
      this.ctx.acceptWebSocket(server, [role, token]);
      server.send(JSON.stringify({ type: "joined", role, fen: data.fen, history: data.history || [] }));
      for (const socket of this.ctx.getWebSockets()) if (socket !== server) socket.send(JSON.stringify({ type: "opponent", connected: true }));
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("Not found", { status: 404 });
  }
  async webSocketMessage(ws, message) {
    let msg; try { msg = JSON.parse(message); } catch { return; }
    const role = this.ctx.getTags(ws)[0];
    const data = await this.ctx.storage.get(["fen", "history"]);
    if (msg.type === "move") {
      if (!msg.move || typeof msg.move.from !== "string" || typeof msg.move.to !== "string") return;
      const game = new Chess(data.fen);
      if (role !== (game.turn() === "w" ? "white" : "black")) return;
      try {
        const move = game.move(msg.move);
        const history = [...(data.history || []), `${game.history().length}. ${move.san}`];
        await this.ctx.storage.put({ fen: game.fen(), history });
        const result = game.isCheckmate() ? "Checkmate!" : game.isDraw() ? "Game drawn." : "";
        this.broadcast({ type: "state", fen: game.fen(), history, result });
      } catch { /* illegal move: ignore */ }
    } else if (msg.type === "draw") {
      this.broadcast({ type: "opponent", connected: true });
    }
  }
  async webSocketClose() {
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(JSON.stringify({ type: "opponent", connected: false })); } catch {}
    }
  }
  async webSocketError() { await this.webSocketClose(); }
  broadcast(data) {
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(JSON.stringify(data)); } catch {}
    }
  }
}
