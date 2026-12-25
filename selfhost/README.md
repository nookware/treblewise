# Running it yourself

The app is static files, a small relay that passes the pairing details between
phone and computer, and, if you want accounts, an API. The video goes straight from one to the other.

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

## Accounts, with your own sign-in

Optional: matches on every device, friends, and matches online. Sign-in goes
through your own OpenID Connect provider (authentik, Keycloak, …). Give it a
confidential client with the redirect address `https://darts.example.org/auth/sso`
and the scopes `openid email`, then:

```bash
selfhost/api/build.sh
cat > selfhost/.env <<EOF
ORIGIN=https://darts.example.org
OIDC_ISSUER=https://auth.example.org/application/o/darts/
OIDC_CLIENT_ID=…
OIDC_CLIENT_SECRET=…
EOF
docker compose -f selfhost/compose.yml --profile accounts up -d
```

`OIDC_ISSUER` is the `issuer` of the provider's `.well-known/openid-configuration`,
to the letter. Who may sign in is up to the provider. It is
`apps/api` on Cloudflare's open-source runtime; nothing of it runs at
Cloudflare. Everything is kept in the `data` volume: back that up. Without it,
the app works as ever, and "Sign in" leads nowhere.

After an update, accept **Reload** on every device, or close all its tabs.
