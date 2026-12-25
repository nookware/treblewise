# Running it yourself

The app is static files plus a small relay that passes the pairing details
between phone and computer. The video goes straight from one to the other.

```bash
npm ci
SITE_URL=https://darts.example.org/ npm run build
selfhost/get-model.sh                       # the autoscorer's model
docker compose -f selfhost/compose.yml up -d   # http://localhost:8080
```

Browsers only give a page the camera over **HTTPS**, so put a reverse proxy with
a certificate in front of port 8080.

**Phone and computer cannot reach each other?** Some routers and VPNs keep
devices apart. Run a [coturn](https://github.com/coturn/coturn) with
`use-auth-secret`, and set `TURN_URL` (`turn:192.0.2.1:3478?transport=udp`) and
`TURN_SECRET`; the relay hands out credentials that expire.

After an update, accept **Reload** on every device, or close all its tabs.
