# Deploy the full TX Events application on a VPS

Run the commands in this guide from the **project root**, where `compose.yaml` lives.
This deploys the **Next.js admin frontend, Express backend, and PostgreSQL database together**, with direct access on
ports **3000** and **4000**. You manage domains and HTTPS yourself; Compose starts no additional web server.
The existing `backend/docker-compose.yml` is only for a local development database; do not use it for this deployment.

## Requirements

- A Linux VPS with Docker Engine and the Docker Compose plugin installed.
- Your VPS's public IPv4 address. A domain is optional for direct access.
- Ports **3000/TCP and 4000/TCP** available and allowed through the VPS/provider firewall for direct access.
  If you choose different published ports in `.env`, allow those instead. Keep your SSH port accessible.
- Enough free memory for a Next.js production build; 2 GB RAM plus swap is a practical starting point for a small installation.

The frontend and backend publish their own ports. PostgreSQL remains private on Docker's network.
Docker serves HTTP in this configuration. Set up HTTPS manually before using real accounts or connecting a production
mobile app. Your existing services on ports 80/443 can keep those ports.

## 1. Configure the deployment

Upload or clone the complete repository onto the VPS, then:

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Set these values for your server:

```dotenv
BIND_ADDRESS=0.0.0.0
FRONTEND_PORT=3000
BACKEND_PORT=4000
APP_BASE_URL=http://YOUR_VPS_IP:4000
CORS_ORIGINS=http://YOUR_VPS_IP:3000
TRUST_PROXY_HOPS=0
POSTGRES_PASSWORD=<a-generated-secret>
JWT_ACCESS_SECRET=<a-different-generated-secret>
SCAN_BUNDLE_SECRET=<a-different-generated-secret>
PAYMENT_PROVIDER=mock
PAYMENT_WEBHOOK_SECRET=
```

Run `openssl rand -hex 48` **three separate times** and paste a different result into `POSTGRES_PASSWORD`,
`JWT_ACCESS_SECRET`, and `SCAN_BUNDLE_SECRET`.
With `PAYMENT_PROVIDER=mock`, you can leave `PAYMENT_WEBHOOK_SECRET` empty: the backend generates a private temporary
key on every startup. Set a fixed generated webhook secret if you want to sign mock callbacks from Postman.
Real payment providers require an explicitly configured strong webhook secret.
Replace `YOUR_VPS_IP` with your real server IP. `APP_BASE_URL` must be the full public **backend** URL, with no trailing
slash; uploaded-image and email links use it. `CORS_ORIGINS` must include the **frontend** origin, including its port.
Keep `TRUST_PROXY_HOPS=0` for direct access so callers cannot select their own IP through forwarded headers.
The root `.env` is ignored by Git. It configures Compose; your existing `backend/.env` and frontend environment files
are excluded from the Docker builds and are not used by this stack.

The optional settings in `.env.example` control allowed browser origins, support email, social login, AI, uploads, and jobs.
Set `MAIL_FROM` and `SUPPORT_EMAIL` to addresses belonging to your organization.
Changing a `POSTGRES_*` variable after the database volume has been initialized does **not** update existing database
users, passwords, or databases; coordinate those changes with PostgreSQL itself.

## 2. Build and start everything

```bash
docker compose config --quiet
docker compose up -d --build --remove-orphans
docker compose ps -a
docker compose logs --tail=100 migrate backend frontend
```

Startup order is: healthy PostgreSQL → successful schema migrations → healthy backend → healthy frontend.
The `migrate` container should finish with **exit code 0**; that is expected. The three long-running services should be running.
Application containers run as the unprivileged `node` user and restart automatically with Docker.
`--remove-orphans` also removes the old proxy container if you previously started the earlier deployment configuration.

Open these URLs (replace `YOUR_VPS_IP`):

| Purpose | URL |
| --- | --- |
| Admin frontend | `http://YOUR_VPS_IP:3000/login` |
| API information | `http://YOUR_VPS_IP:4000/v1` |
| Database readiness | `http://YOUR_VPS_IP:4000/health/ready` |
| Flutter API base URL | `http://YOUR_VPS_IP:4000/v1` |

```bash
curl --fail http://YOUR_VPS_IP:4000/health/ready
curl --fail http://YOUR_VPS_IP:4000/v1
curl --fail http://YOUR_VPS_IP:4000/v1/events
```

An empty new installation has no demo events or default login accounts.
Uploaded images are served at `http://YOUR_VPS_IP:4000/uploads/...`.
The frontend calls `/v1/...` on its own origin; Next.js forwards those requests to `backend:4000` inside Docker.

To use other host ports, change `FRONTEND_PORT` and `BACKEND_PORT` and update the port numbers in `CORS_ORIGINS` and
`APP_BASE_URL`. Container ports stay 3000 and 4000, and the internal `BACKEND_URL=http://backend:4000` stays the same.

## 3. Create your first administrator

```bash
docker compose exec backend npm run admin:create
```

Enter an email, name, and password when prompted. The password and confirmation are hidden and are never passed as command
arguments. Use at least 10 characters with uppercase, lowercase, and a digit. Passwords must fit within bcrypt's 72-byte limit.
The command creates a platform administrator and refuses to overwrite or promote an existing account.
Sign in at `/login`, then use the platform screens to create your organizations.

Do **not** run the demo seed on production: it is intentionally blocked and contains development credentials.

## 4. Connect Flutter

For direct testing, give your Flutter developer `http://YOUR_VPS_IP:4000/v1` as the base URL, along with
[`backend/docs/MOBILE_APP.md`](backend/docs/MOBILE_APP.md),
[`backend/docs/API_REFERENCE.md`](backend/docs/API_REFERENCE.md), and the
[Postman collection](backend/docs/postman/TX-EVENTS.postman_collection.json).
Protected requests use `Authorization: Bearer <accessToken>`; the developer must also implement refresh-token rotation.
Flutter web needs its browser origin included in `CORS_ORIGINS` if served from another domain.
Once you have configured HTTPS yourself, give the developer the public HTTPS backend URL instead.

## Application services still requiring real providers

The containers deploy the current application; they do not supply external vendor integrations:

- Email currently uses the **log** transport. Implement a real email transport to deliver attendee OTPs, owner/staff
  invitations, password resets, and tickets. With `MAIL_TRANSPORT=log`, email contents appear in backend logs and real
  users do not receive them. Production disables returning development codes/tokens in API responses.
- Payments currently use the **mock** provider. Implement and configure a real payment adapter before accepting money.
  Setting another provider name alone does not implement that provider. A configured webhook secret is optional in mock
  mode, and signed webhook verification remains enabled. The automatic key changes when the backend restarts; a configured
  key stays stable. The development payment simulator remains disabled when `NODE_ENV=production`.
- Google/Apple sign-in needs the correct client IDs. AI calls need a supported provider URL, key, and model.

The initial platform administrator can log in without an email transport, but organizer invitation acceptance requires
email delivery. These provider limitations also apply to the Flutter app.

## Update an existing deployment

Back up the database and backend storage first. Then pull/upload the new code and run:

```bash
docker compose build --pull
docker compose stop frontend backend
docker compose run --rm migrate
docker compose up -d --remove-orphans
docker compose ps -a
```

Only continue to `up` after migrations succeed. This update procedure has a short maintenance window.
If a migration fails, inspect its logs and resolve it before restarting the application.
`BACKEND_URL` is resolved when Next.js builds. The frontend Docker build sets it to `http://backend:4000` and fixes
`NEXT_PUBLIC_DATA_SOURCE=api`; changing rewrites or browser environment values requires rebuilding the frontend image.
With the default direct setup, requests forwarded through Next.js share the frontend container's backend rate-limit bucket.
The native Flutter app calls the exposed backend directly and retains per-client rate limits. If you configure your own
public proxy, route `/v1`, `/uploads`, and health requests directly to the backend to preserve client IP handling for web users.

## Persistent data, backups, and useful commands

Named volumes retain PostgreSQL data and backend uploads/CSV exports across rebuilds.

```bash
# Follow logs
docker compose logs -f --tail=100 backend frontend

# Stop the stack while retaining its volumes
docker compose down

# Start it again
docker compose up -d

# Take a consistent PostgreSQL dump (on the Linux VPS)
mkdir -p backups
chmod 700 backups
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "backups/database-$(date +%Y%m%d-%H%M%S).dump"

# Archive uploads and exports. Pause backend writes while taking the archive.
docker compose stop backend
docker compose run --rm --no-deps --user root backend tar -C /app/storage -czf - . > "backups/storage-$(date +%Y%m%d-%H%M%S).tar.gz"
docker compose start backend
```

Copy backups off the VPS and test restoration. `docker compose down --volumes` deletes persistent data; avoid it on production.

## Your own domain and HTTPS setup

Configure your domain, certificates, and routing manually on the VPS. The application upstreams on the host are
`http://127.0.0.1:3000` for the frontend and `http://127.0.0.1:4000` for the backend.
Use your chosen published ports if you changed them. After your routing is ready, update `.env`, for example:

```dotenv
BIND_ADDRESS=127.0.0.1
APP_BASE_URL=https://api.yourdomain.com
CORS_ORIGINS=https://yourdomain.com
TRUST_PROXY_HOPS=1
```

Use a nonzero `TRUST_PROXY_HOPS` only when your trusted proxy is the only route to the backend and overwrites
client-supplied forwarded headers. The example assumes one proxy hop, with API requests routed directly to the backend.
The loopback binding is for a proxy running on the VPS host. A separately containerized proxy needs an appropriate shared
Docker network instead. No domain routing or certificate setup is performed by these project files.

After changing `.env`, apply it with:

```bash
docker compose up -d
```

## References

- [Next.js standalone output](https://nextjs.org/docs/15/app/api-reference/config/next-config-js/output)
- [Docker Compose startup dependencies](https://docs.docker.com/compose/how-tos/startup-order/)
- [Docker Compose networking and published ports](https://docs.docker.com/compose/how-tos/networking/)
- [Express proxy trust settings](https://expressjs.com/en/guide/behind-proxies/)

