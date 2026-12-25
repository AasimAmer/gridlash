import { peerRooms } from './config.js';
import { PeerRoom } from './peerRoom.js';
export class RoomClient extends EventTarget {
  constructor(url) {
    super();
    const host = location.hostname;
    this.url =
      url ||
      import.meta.env.VITE_MULTIPLAYER_URL ||
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${host}:2567`;
    this.peer = peerRooms && !url;
    this.room = null;
    this.id = null;
    this.connected = false;
    this.socket = null;
    this.lastWeapon = 'rifle';
    this.pending = null;
    this.rtt = null;
    this.jitter = 0;
    this.clockOffset = 0;
    this.stateSeq = 0;
    this.lastSnapSeq = 0;
    this.pingTimer = null;
  }
  get transport() {
    return this.socket?.transport || (this.peer ? 'p2p' : 'ws');
  }
  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
  startPing() {
    this.stopPing();
    const sendPing = () => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.send('ping', { t: performance.now(), rtt: Math.round(this.rtt || 0) });
      }
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 2000);
  }
  stopPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
  async connect(type, code, lan) {
    if (this.connected) return;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise((resolve, reject) => {
      const socket = this.peer
        ? new PeerRoom({ type, code, lan, onReply: (reply) => this.emit('reply', reply) })
        : new WebSocket(this.url);
      this.socket = socket;
      const timeout = setTimeout(
        () => {
          reject(
            new Error(
              this.peer
                ? 'Connection timed out. Check the host and network, or try Direct LAN.'
                : 'Room server timed out. Check that the multiplayer server is running.',
            ),
          );
          socket.close();
        },
        lan ? 180000 : this.peer ? 28000 : 6000,
      );
      socket.addEventListener('status', (event) => {
        if (this.socket === socket && event.detail) this.emit('status', event.detail);
      });
      socket.addEventListener('open', () => {
        clearTimeout(timeout);
        if (this.socket !== socket) {
          socket.close();
          reject(new Error('Connection cancelled.'));
          return;
        }
        this.connected = true;
        this.rtt = null;
        this.jitter = 0;
        this.lastSnapSeq = 0;
        this.stateSeq = 0;
        this.startPing();
        resolve();
      });
      socket.addEventListener('error', (event) => {
        clearTimeout(timeout);
        reject(
          new Error(event.detail || 'Could not reach the room server. Check your connection and try again.'),
        );
      });
      socket.addEventListener('close', () => {
        clearTimeout(timeout);
        reject(new Error('Room connection closed.'));
        if (this.socket !== socket) return;
        this.stopPing();
        const wasConnected = this.connected;
        this.connected = false;
        this.connecting = null;
        this.rtt = null;
        this.jitter = 0;
        if (this.pending) {
          this.pending.reject(new Error('Disconnected from the room server.'));
          clearTimeout(this.pending.timer);
          this.pending = null;
        }
        if (wasConnected && this.room) {
          const code = this.room.code;
          this.room = null;
          this.id = null;
          this.emit('disconnected', code);
        }
      });
      socket.addEventListener('message', (event) => {
        if (this.socket !== socket) return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        const { type, detail } = message;
        if (type === 'pong') {
          const now = performance.now();
          if (typeof detail?.t === 'number') {
            const sample = Math.max(0, Math.min(1000, now - detail.t));
            this.rtt = this.rtt == null ? sample : this.rtt * 0.78 + sample * 0.22;
            this.jitter = this.jitter * 0.8 + Math.abs(sample - this.rtt) * 0.2;
            if (typeof detail.serverTime === 'number') {
              this.clockOffset = detail.serverTime - (Date.now() - sample * 0.5);
            }
            this.emit('ping', { rtt: this.rtt, jitter: this.jitter });
          }
          return;
        }
        if (type === 'joined') {
          this.id = detail.id;
          this.room = detail.room;
          this.lastSnapSeq = 0;
          if (this.pending) {
            clearTimeout(this.pending.timer);
            this.pending.resolve(detail.room);
            this.pending = null;
          }
          this.startPing();
          this.emit('room', this.room);
          return;
        }
        if (type === 'started') {
          this.lastSnapSeq = 0;
          this.room = detail;
          this.startPing();
        }
        if (type === 'room') this.room = detail;
        if (type === 'roundStart' && detail?.room) {
          this.lastSnapSeq = 0;
          this.room = detail.room;
        }
        if (type === 'snapshot') {
          if (detail?.seq != null) {
            if (detail.seq <= this.lastSnapSeq) return;
            this.lastSnapSeq = detail.seq;
          }
          if (this.room) {
            this.room.players = detail.players;
            this.room.scores = detail.scores;
            if (detail.control) this.room.control = detail.control;
            if (detail.round != null) this.room.round = detail.round;
          }
        }
        if (type === 'ended') this.room = detail.room;
        if (type === 'error' && this.pending) {
          clearTimeout(this.pending.timer);
          this.pending.reject(new Error(detail));
          this.pending = null;
        }
        this.emit(type, detail);
      });
    });
    const attempt = this.connecting;
    try {
      await attempt;
    } finally {
      if (this.connecting === attempt) this.connecting = null;
    }
  }
  async enter(type, detail, lan) {
    await this.connect(type, detail.code, lan);
    if (!this.connected) throw Error('Connection cancelled.');
    if (this.pending) throw new Error('A room request is already in progress.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        this.disconnect();
        reject(new Error('No response from the room server. Please try again.'));
      }, 9000);
      this.pending = { resolve, reject, timer };
      this.send(type, detail);
    });
  }
  create(name = 'Operator', map = 'grid', teamSize = 4, lan = false, mode = 'elimination', ffa = false) {
    return this.enter(
      'create',
      { name, map, teamSize, mode, ffa: !!ffa, ...(ffa ? { maxPlayers: teamSize * 2 } : {}) },
      lan,
    );
  }
  join(code, name = 'Operator', lan = false) {
    return this.enter('join', { code, name }, lan);
  }
  send(type, detail = {}) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type, detail }));
  }
  start() {
    this.send('start');
  }
  changeMap(map) {
    this.send('map', { map });
  }
  changeMode(mode) {
    this.send('mode', { mode });
  }
  changeFfa(ffa) {
    this.send('ffa', { ffa: !!ffa });
  }
  changeSize(teamSize, ffa = false) {
    this.send('size', ffa ? { maxPlayers: teamSize * 2 } : { teamSize });
  }
  dash() {
    this.send('dash');
  }
  sendState(state) {
    this.lastWeapon = state.weapon || this.lastWeapon;
    this.send('state', { ...state, seq: ++this.stateSeq });
  }
  shoot(shot) {
    this.lastWeapon = shot.weapon || this.lastWeapon;
    this.send('shoot', shot);
  }
  reload(weapon = this.lastWeapon) {
    this.send('reload', { weapon });
  }
  leave() {
    this.send('leave');
    this.stopPing();
    this.room = null;
    this.id = null;
  }
  disconnect() {
    this.leave();
    this.socket?.close();
    this.socket = null;
    this.connected = false;
    this.connecting = null;
    this.rtt = null;
    this.jitter = 0;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(new Error('Connection cancelled.'));
      this.pending = null;
    }
  }
}
