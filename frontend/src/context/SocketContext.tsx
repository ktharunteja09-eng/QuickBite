import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { SOCKET_URL } from "../config";
import { useAuth } from "./AuthContext";

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ socket: null, connected: false });

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { accessToken, user } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!accessToken || !user) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setSocket(null);
      setConnected(false);
      return;
    }

    // Reuse existing connection and rotate auth token in-place via `auth:refresh`.
    if (socketRef.current) {
      socketRef.current.auth = { token: accessToken };
      if (socketRef.current.connected) {
        socketRef.current.emit("auth:refresh", { token: accessToken });
      } else {
        socketRef.current.connect();
      }
      return;
    }

    const instance = io(SOCKET_URL || undefined, {
      path: "/socket.io",
      auth: { token: accessToken },
      transports: ["websocket", "polling"],
      autoConnect: true,
    });

    instance.on("connect", () => setConnected(true));
    instance.on("disconnect", () => setConnected(false));

    socketRef.current = instance;
    setSocket(instance);
  }, [accessToken, user]);

  useEffect(() => {
    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, []);

  const value = useMemo(() => ({ socket, connected }), [socket, connected]);
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  return useContext(SocketContext);
}

export function useSocketRoom(
  joinEvent: "join_order" | "join_restaurant" | "join_riders_pool",
  leaveEvent: "leave_order" | "leave_restaurant" | "leave_riders_pool",
  payload: Record<string, string> | null,
  enabled: boolean,
): void {
  const { socket, connected } = useSocket();
  const payloadKey = payload ? JSON.stringify(payload) : "";

  useEffect(() => {
    if (!socket || !connected || !enabled) return;
    const body = payloadKey ? JSON.parse(payloadKey) : {};
    socket.emit(joinEvent, body);
    return () => {
      socket.emit(leaveEvent, body);
    };
  }, [socket, connected, enabled, joinEvent, leaveEvent, payloadKey]);
}
