package main

import (
        "encoding/json"
        "log"
        "net/http"
        "os"
        "strings"
        "sync"
        "sync/atomic"
        "time"

        "github.com/gorilla/websocket"
)

// pingIntervalMs holds the WS server→client ping interval in milliseconds.
// Managed atomically so admin updates take effect on the next new connection
// without restarting the process. Default: 5 000 ms (5 s).
var pingIntervalMs atomic.Int64

func init() { pingIntervalMs.Store(5_000) }

func getPingInterval() time.Duration { return time.Duration(pingIntervalMs.Load()) * time.Millisecond }
func getPongTimeout() time.Duration  { return getPingInterval() * 3 }

var upgrader = websocket.Upgrader{
        CheckOrigin: func(r *http.Request) bool {
                // In production restrict WS to the configured origin host. In dev
                // (or when ALLOWED_ORIGIN is unset) allow same-host upgrades only.
                allowed := os.Getenv("ALLOWED_ORIGIN")
                origin := r.Header.Get("Origin")
                if origin == "" {
                        // Native clients (mobile/Flutter) often send no Origin header.
                        return true
                }
                if allowed != "" {
                        return origin == allowed
                }
                // Dev fallback: allow Replit dev domain + localhost.
                if dev := os.Getenv("REPLIT_DEV_DOMAIN"); dev != "" {
                        if origin == "https://"+dev || origin == "http://"+dev {
                                return true
                        }
                }
                return strings.HasPrefix(origin, "http://localhost") ||
                        strings.HasPrefix(origin, "http://127.0.0.1")
        },
}

// Server is the long-lived process state shared by HTTP handlers + WS hub.
type Server struct {
        engine *Engine

        wsMu  sync.RWMutex
        wsSub map[*wsClient]struct{}
}

type wsClient struct {
        conn     *websocket.Conn
        sendMu   sync.Mutex
        channels map[string]struct{}
        chMu     sync.Mutex
}

func (c *wsClient) hasChannel(ch string) bool {
        c.chMu.Lock()
        defer c.chMu.Unlock()
        _, ok := c.channels[ch]
        return ok
}

func (c *wsClient) addChannel(ch string) {
        c.chMu.Lock()
        defer c.chMu.Unlock()
        c.channels[ch] = struct{}{}
}

func (c *wsClient) removeChannel(ch string) {
        c.chMu.Lock()
        defer c.chMu.Unlock()
        delete(c.channels, ch)
}

func newServer() *Server {
        return &Server{
                engine: NewEngine(),
                wsSub:  make(map[*wsClient]struct{}),
        }
}

// broadcast pushes a JSON frame to every WS subscriber of `channel`.
func (s *Server) broadcast(channel string, data any) {
        frame, err := json.Marshal(map[string]any{
                "channel": channel,
                "ts":      time.Now().UnixMilli(),
                "data":    data,
        })
        if err != nil {
                return
        }
        s.wsMu.RLock()
        clients := make([]*wsClient, 0, len(s.wsSub))
        for c := range s.wsSub {
                if c.hasChannel(channel) {
                        clients = append(clients, c)
                }
        }
        s.wsMu.RUnlock()
        for _, c := range clients {
                c.sendMu.Lock()
                _ = c.conn.WriteMessage(websocket.TextMessage, frame)
                c.sendMu.Unlock()
        }
}

func (s *Server) registerClient(c *wsClient) {
        s.wsMu.Lock()
        defer s.wsMu.Unlock()
        s.wsSub[c] = struct{}{}
}

func (s *Server) removeClient(c *wsClient) {
        s.wsMu.Lock()
        defer s.wsMu.Unlock()
        delete(s.wsSub, c)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        _ = json.NewEncoder(w).Encode(map[string]any{
                "status":  "ok",
                "service": "cryptox-go",
                "ts":      time.Now().UnixMilli(),
                "books":   len(s.engine.books),
        })
}


// WebSocket: clients subscribe via {type:"subscribe",channel:"futures.orderbook:1"}
// and we push frames whenever broadcast(channel,...) is called.
// Server-side ping/pong keeps dead TCP connections from lingering — the server
// sends a WS Ping every 30s and drops the connection if no Pong arrives within 65s.
func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
        c, err := upgrader.Upgrade(w, r, nil)
        if err != nil {
                log.Println("upgrade:", err)
                return
        }
        cli := &wsClient{conn: c, channels: map[string]struct{}{}}
        s.registerClient(cli)
        defer func() {
                s.removeClient(cli)
                c.Close()
        }()

        // Reset the read deadline every time a pong arrives.
        // Both intervals are read from the atomic at connection time so an admin
        // update takes effect immediately for every new connection.
        _ = c.SetReadDeadline(time.Now().Add(getPongTimeout()))
        c.SetPongHandler(func(string) error {
                return c.SetReadDeadline(time.Now().Add(getPongTimeout()))
        })

        // Periodic server-initiated pings to detect dead connections early.
        go func() {
                ticker := time.NewTicker(getPingInterval())
                defer ticker.Stop()
                for range ticker.C {
                        cli.sendMu.Lock()
                        err := c.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second))
                        cli.sendMu.Unlock()
                        if err != nil {
                                return // connection gone; read loop will clean up
                        }
                }
        }()

        for {
                _, msg, err := c.ReadMessage()
                if err != nil {
                        return
                }
                var m map[string]any
                if json.Unmarshal(msg, &m) != nil {
                        continue
                }
                t, _ := m["type"].(string)
                ch, _ := m["channel"].(string)
                if t == "subscribe" && ch != "" {
                        cli.addChannel(ch)
                }
                if t == "unsubscribe" && ch != "" {
                        cli.removeChannel(ch)
                }
                if t == "ping" {
                        cli.sendMu.Lock()
                        _ = c.WriteMessage(websocket.TextMessage, []byte(`{"type":"pong"}`))
                        cli.sendMu.Unlock()
                }
        }
}

// internalAuth rejects /internal/* RPC calls that don't carry the correct
// shared secret (X-Internal-Secret header). When INTERNAL_SECRET env var is
// empty (development) the middleware is a no-op so dev still works without config.
func internalAuth(next http.HandlerFunc) http.HandlerFunc {
        secret := os.Getenv("INTERNAL_SECRET")
        return func(w http.ResponseWriter, r *http.Request) {
                if secret != "" && r.Header.Get("X-Internal-Secret") != secret {
                        w.Header().Set("Content-Type", "application/json")
                        w.WriteHeader(http.StatusUnauthorized)
                        _, _ = w.Write([]byte(`{"error":"unauthorized","code":401}`))
                        return
                }
                next(w, r)
        }
}

func main() {
        port := os.Getenv("PORT")
        if port == "" {
                port = "8090"
        }
        prefix := os.Getenv("BASE_PATH")
        if prefix == "" {
                prefix = "/go-service/"
        }
        prefix = strings.TrimRight(prefix, "/")

        // Warn loudly if INTERNAL_SECRET is not set — in production all /internal
        // RPCs would be unauthenticated and reachable by any process on the host.
        if os.Getenv("INTERNAL_SECRET") == "" {
                log.Println("WARNING: INTERNAL_SECRET env var is not set — /internal/* RPCs are unauthenticated. Set INTERNAL_SECRET in production!")
        }

        srv := newServer()
        mux := http.NewServeMux()

        // Periodic maintenance: purge orderbooks for inactive/deleted pairs to
        // prevent unbounded memory growth. Runs every 30 minutes.
        go func() {
                ticker := time.NewTicker(30 * time.Minute)
                defer ticker.Stop()
                for range ticker.C {
                        n := srv.engine.PurgeEmptyBooks()
                        if n > 0 {
                                log.Printf("cryptox-go: purged %d empty orderbooks (active books: %d)", n, srv.engine.BookCount())
                        }
                }
        }()

        // Public health + WS (also under the artifact prefix for dev preview).
        mux.HandleFunc("/healthz", srv.handleHealth)
        mux.HandleFunc("/ws", srv.handleWS)
        mux.HandleFunc(prefix+"/healthz", srv.handleHealth)
        mux.HandleFunc(prefix+"/ws", srv.handleWS)
        mux.HandleFunc(prefix+"/", srv.handleHealth)

        // Internal RPC for the Node api-server (loopback only in production).
        // Protected by a shared secret when INTERNAL_SECRET env var is set.
        mux.HandleFunc("/internal/futures/place", internalAuth(srv.handlePlace))
        mux.HandleFunc("/internal/futures/cancel", internalAuth(srv.handleCancel))
        mux.HandleFunc("/internal/futures/seed", internalAuth(srv.handleSeed))
        mux.HandleFunc("/internal/futures/snapshot", internalAuth(srv.handleSnapshot))
        mux.HandleFunc("/internal/futures/config", internalAuth(srv.handleConfig))

        // Binds to 0.0.0.0 so Replit's port detection sees the service and the
        // shared proxy can route the /go-service/ preview. The proxy only exposes
        // the /go-service/ path prefix externally; /internal/* is additionally
        // protected by the internalAuth shared-secret middleware above.
        bind := os.Getenv("BIND_ADDR")
        if bind == "" {
                bind = "0.0.0.0"
        }
        addr := bind + ":" + port
        log.Printf("cryptox-go listening on %s (futures matching engine ready)", addr)
        if err := http.ListenAndServe(addr, mux); err != nil {
                log.Fatal(err)
        }
}
