import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { verifyAccessToken } from '../utils/jwt';

let io: Server | null = null;

export function initSocketIO(server: HttpServer): Server {
  io = new Server(server, {
    cors: {
      origin: env.CLIENT_URL,
      credentials: true,
    },
  });

  io.use((socket: Socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      (socket.handshake.headers.authorization?.startsWith('Bearer ')
        ? socket.handshake.headers.authorization.slice(7)
        : undefined);

    if (token) {
      try {
        const payload = verifyAccessToken(token);
        socket.data.userId = payload.sub;
        socket.data.role = payload.role;
      } catch {
        // Allow unauthenticated public listeners for match slot updates
      }
    }
    next();
  });

  io.on('connection', (socket: Socket) => {
    if (socket.data.userId) {
      socket.join(`user:${socket.data.userId}`);
    }

    socket.on('join_match', (matchId: string) => {
      if (typeof matchId === 'string' && matchId.length <= 40) {
        socket.join(`match:${matchId}`);
      }
    });

    socket.on('leave_match', (matchId: string) => {
      if (typeof matchId === 'string') {
        socket.leave(`match:${matchId}`);
      }
    });
  });

  return io;
}

export function getIO(): Server | null {
  return io;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  if (io) {
    io.to(`user:${userId}`).emit(event, payload);
  }
}

export function emitToMatch(matchId: string, event: string, payload: unknown): void {
  if (io) {
    // Never emit room credentials on public match channels
    io.to(`match:${matchId}`).emit(event, payload);
  }
}
