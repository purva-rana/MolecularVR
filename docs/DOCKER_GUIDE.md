# MolecularVR — Docker Guide

This document covers everything in sequence: concepts first, then the actual commands.
Read the concepts sections — they are short and they will save you hours of confusion.

---

## What Docker is actually doing here

Your project has two things that need to run: the Express/Python server, and the Vite client. On your dev machine you just run them with `npm run dev`. On any other machine (a VR headset's browser, a teammate's device, a cloud server) that doesn't work because Node, Python, MDAnalysis, and the right versions of everything are not guaranteed to be installed.

Docker packages each piece of your app — along with its runtime, dependencies, and config — into a self-contained image. An image is an immutable snapshot. A container is a running instance of that image. The distinction matters: you build images once and run containers many times from them.

For this project, you end up with two images:

**server image** — Node.js 20 + Python 3 + MDAnalysis + your compiled TypeScript, all in one. It has to be one image because your Node process spawns Python as a subprocess at runtime. You cannot split them across two containers.

**client image** — Nginx serving the statically built Vite bundle. Nginx also handles HTTPS and proxies `/api` requests to the server container.

They are wired together by `docker-compose.yml`, which lets them talk to each other by service name (`http://server:3001`) on a private Docker network, rather than needing to know IP addresses.

---

## The HTTPS / SSL certificate situation

This is the entire reason the deployment is more involved than `npm run build`.

WebXR — the browser API your VR renderer uses — only works in a "secure context." `http://localhost` counts as secure because it never leaves your machine. `http://192.168.x.x` does not, even on your own Wi-Fi. When your VR headset opens a URL over your local network, it's connecting to an IP address over HTTP unless you explicitly serve HTTPS.

**What a certificate actually is**: TLS (the S in HTTPS) requires the server to prove its identity. It does this with a certificate — a file that says "I am who I say I am, and here is my public key, signed by a trusted authority." Browsers ship with a list of trusted Certificate Authorities (CAs) like Let's Encrypt, DigiCert, etc. If a certificate is signed by one of them, the browser trusts it silently. If it's self-signed (you signed it yourself), the browser shows a warning.

**Why not just get a real cert**: Let's Encrypt works by proving you control a public domain. Your local `192.168.x.x` IP is not a public domain, so there is nothing to prove and no CA will sign it. Self-signed is the only option for local development.

**Subject Alternative Names (SANs)**: Modern browsers (since around 2017) do not trust a cert based on the `CN` (Common Name) field alone. They require the hostname or IP to appear in the cert's `subjectAltName` extension. This is why the cert generation includes `-addext "subjectAltName=IP:..."` — without it, Chrome and Quest's browser will reject the cert regardless of whether you've accepted the warning.

**The actual cert files**: Running `generate-certs.sh` produces two files in `certs/`:

- `cert.pem` — the public certificate. You can share this freely. You install it on your headset as a trusted CA.
- `key.pem` — the private key. Never commit this to git, never share it. It's in `.dockerignore` and should be in `.gitignore` as well. Anyone with this file can impersonate your server.

The cert is valid for 365 days. It is bound to your current LAN IP (e.g. `192.168.1.42`). If your IP changes (different network, router assigns a new lease), you run the script again and rebuild the client image.

---

## Single-stage vs multi-stage builds

A Dockerfile is a sequence of instructions. Each `FROM` line starts a new build stage. By default there is one stage.

**Single-stage** (server): Everything happens in one image layer — install system tools, install npm packages, compile TypeScript, install Python packages, run. The final image contains all of it: gcc, the TypeScript compiler, Python headers, everything. For the server this is the right call because:

- You need Python 3 at runtime (Node spawns it as a subprocess, so it must be present when the container is actually running).
- `better-sqlite3` is a native addon. It compiles a `.so` file during `npm ci`. You need that `.so` at runtime. You could copy just the `.so` in a multi-stage setup, but the complexity is not worth the ~50 MB you'd save on image size.

**Multi-stage** (client): The client has a builder stage and a runtime stage.

The builder stage is `node:20-slim`. It installs all npm dependencies, runs `vite build`, and produces a `dist/` folder of static HTML/JS/CSS files.

The runtime stage is `nginx:alpine` — a tiny (~20 MB) web server image. It copies only the contents of `dist/` from the builder stage. The final client image has no Node.js, no TypeScript compiler, no source code, and no `node_modules`. It's just Nginx and your compiled frontend.

Why does this matter: the client image ends up around 30 MB instead of ~500 MB. It's also a smaller attack surface. The multi-stage pattern is standard for any compiled frontend.

---

## The shell script — where it came from, whether it's optional, security

`generate-certs.sh` is a script I wrote. It wraps a single `openssl` command that would otherwise require you to remember several flags and know the correct SAN syntax. `openssl` itself is a standard cryptography tool installed on macOS and any Linux system. The script does nothing other than detect your LAN IP and call `openssl req -x509`.

**Is it optional**: It is optional as a script. The `openssl` call it wraps is not optional — you need the cert files to exist before running the containers, because nginx will fail to start without `cert.pem` and `key.pem` at the mounted path. You could run the openssl command manually if you prefer. The script just makes it repeatable and correct.

**Security considerations**:

The script itself is safe. It reads your local IP from system networking commands and never makes any network calls. However, the setup it creates has two things worth knowing:

`CORS_ORIGIN=*` in `docker-compose.yml` means the server accepts requests from any origin. This is fine while the server is on your local network and not exposed to the internet. If you ever put the server on a public IP, change this to your specific frontend domain.

`key.pem` is your private key. The `certs/` directory is listed in `.dockerignore` (so it does not get baked into the image, which would be a serious leak). You should also add `certs/` to your `.gitignore` right now:

```
echo "certs/" >> .gitignore
```

The self-signed cert itself poses no risk beyond "users see a browser warning." It cannot be used to compromise your actual security because it is only trusted on devices where you have explicitly installed it as a CA.

---

## Where to run Docker commands from

Always from the **project root** — the directory that contains `docker-compose.yml`. That is `MolecularVR/` in this case.

The build context in `docker-compose.yml` is set to `.` (project root) for both services. This means Docker sends the entire project directory to the Docker daemon as the build context, and Dockerfiles reference files with paths like `server/Dockerfile` and `client/package*.json`. If you run `docker-compose` from inside `server/` or `client/`, those paths break.

---

## Is `docker init` useful here?

`docker init` is a Docker CLI wizard that auto-generates a `Dockerfile` and `docker-compose.yml` by asking you a few questions (language, version, port, etc.). For a simple Node-only or Python-only project it saves time. For this project it would give you a generic starting point and miss everything that matters: the MDAnalysis Python sidecar running inside the Node container, the nginx HTTPS setup, the named volume for SQLite, the SAN cert requirement for WebXR. You would spend more time undoing its generic output than it saves. Skip it.

---

## How and where the database is stored

Without Docker, SQLite writes `molecular_vr.db` to `server/dist/` (relative to the compiled `__dirname`). This would be inside the container's writable layer, which is destroyed when the container is removed.

To persist data across container restarts and rebuilds, we added two environment variables to `database.ts` and `uploadMiddleware.ts`:

```
DB_PATH=/data/molecular_vr.db
UPLOAD_DIR=/data/uploads
```

These are set in `docker-compose.yml`. The server container maps a **named Docker volume** called `molecular_data` to `/data` inside the container. A named volume is a directory that Docker manages on your host machine. Its actual path is:

```
/var/lib/docker/volumes/molecularvr_molecular_data/_data/
```

(On macOS/Windows with Docker Desktop, it lives inside the Docker Desktop VM, not directly on your filesystem. You can still access it via `docker volume inspect` and tools, but you cannot just `cd` to it in Finder.)

To inspect what's in the volume:

```bash
docker run --rm -v molecularvr_molecular_data:/data alpine ls /data
```

To back up the database:

```bash
docker run --rm \
  -v molecularvr_molecular_data:/data \
  -v $(pwd):/backup \
  alpine cp /data/molecular_vr.db /backup/molecular_vr_backup.db
```

The volume persists until you explicitly delete it with `docker volume rm molecularvr_molecular_data`. Running `docker-compose down` does not delete it. Running `docker-compose down --volumes` does.

---

## Step-by-step: first run

### Prerequisites

- Docker Desktop installed and running (includes both `docker` and `docker compose`)
- `openssl` available in your terminal (standard on macOS and Linux)
- All changes from the previous session merged into your working copy

Check that Docker is running:

```bash
docker --version
docker compose version
```

### Step 1: Add certs to .gitignore

```bash
echo "certs/" >> .gitignore
```

Do this first, before generating anything.

### Step 2: Generate the self-signed certificate

From the project root:

```bash
chmod +x generate-certs.sh
./generate-certs.sh
```

The script detects your LAN IP, prints it so you can confirm it looks right, and writes `certs/cert.pem` and `certs/key.pem`. If the auto-detected IP is wrong, the script prompts you to enter it manually.

If you are on Windows without WSL, run the equivalent openssl command directly in Git Bash, substituting your IP:

```bash
mkdir certs
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout certs/key.pem -out certs/cert.pem \
  -subj "/CN=MolecularVR" \
  -addext "subjectAltName=IP:192.168.YOUR.IP,IP:127.0.0.1,DNS:localhost"
```

### Step 3: Build and start the containers

```bash
docker compose up --build
```

`--build` forces Docker to build both images before starting. On the first run this takes several minutes — it is downloading base images, compiling TypeScript, and installing MDAnalysis (numpy + scipy alone are slow). Subsequent builds use the Docker layer cache and are much faster unless you change `package.json` or `requirements.txt`.

You will see interleaved logs from both containers. The server health check runs every 10 seconds; the client container waits for it before nginx starts. When you see nginx's startup log, both are up.

To run in the background (detached), add `-d`:

```bash
docker compose up --build -d
docker compose logs -f   # then tail logs separately
```

### Step 4: Verify locally

Open `https://localhost` in your browser. You will see a security warning because the cert is self-signed. Click through it (in Chrome: "Advanced" then "Proceed to localhost"). The app should load.

Open `https://localhost/health` — you should get `{"ok":true}`. This confirms nginx is proxying to the server.

### Step 5: Trust the cert on your VR headset (Meta Quest)

The VR headset browser will not let you "proceed anyway" for WebXR contexts — it needs the cert to actually be trusted.

Transfer the cert to the headset:

```bash
# With ADB (USB or wireless ADB)
adb push certs/cert.pem /sdcard/Download/molecularvr.pem
```

On the headset: Settings → About → Install certificates → CA certificate. Navigate to Downloads and select `molecularvr.pem`.

Then open `https://192.168.YOUR.IP` on the headset browser. No warning, WebXR works.

If you do not have ADB set up, you can host the cert temporarily from your machine and download it on the headset:

```bash
# From project root, serve just the certs directory
python3 -m http.server 8080 --directory certs
```

Then navigate to `http://192.168.YOUR.IP:8080/cert.pem` on the headset browser and it will prompt you to install it.

### Step 6: Stop the containers

```bash
docker compose down
```

This stops and removes the containers. The `molecular_data` volume (your database) is preserved.

---

## When you change code: the rebuild workflow

Docker layer caching is the key concept here. A Dockerfile is a sequence of steps, and Docker caches the result of each step. When you rebuild, Docker replays only the steps where something has changed, plus everything after it.

The layer order in the Dockerfiles was written deliberately for this. The COPY and install steps are ordered from "changes rarely" to "changes often":

```
COPY package*.json   →  RUN npm ci        (slow, cached unless package.json changes)
COPY source files    →  RUN npm run build  (fast, always reruns when source changes)
```

**If you change TypeScript source only** (most common): `npm ci` is cached, only the compile step reruns. A rebuild takes about 15 seconds for the server.

**If you change `package.json`** (added a dependency): The `npm ci` layer is invalidated and everything after it reruns. This takes a few minutes.

**If you change Python source** (`parse_trajectory.py`, `dssp_only.py`): The `cp parse_trajectory.py dssp_only.py dist/` step reruns (fast), and `pip install` is cached unless `requirements.txt` changed.

**If you change `requirements.txt`**: Full Python install reruns. MDAnalysis + scipy takes several minutes.

The command to rebuild and restart after any code change:

```bash
docker compose up --build
```

Docker is smart enough to only rebuild the image(s) whose source changed. If only the server changed, the client image is not rebuilt.

**There is no hot-reload inside the containers.** Changes to source files do not reflect until you rebuild. For active development, see the next section.

---

## Testing scenarios

### Scenario A: Server container only, local Vite dev client (recommended for development)

This is the best workflow for iterating on the client. You run the server in Docker (so Python/MDAnalysis is handled for you) and run the Vite dev server natively with hot module replacement.

Start only the server container:

```bash
docker compose up server
```

The server is now running at `http://localhost:3001`.

In a separate terminal, run the client dev server normally:

```bash
cd client
npm run dev
```

`vite.config.ts` already has a proxy rule: requests to `/api` are forwarded to `http://localhost:3001`. So the client talks to the dockerized server transparently, at `http://localhost:5173`.

Note that this runs over plain HTTP, so WebXR will not work in a headset. This is fine for desktop testing and UI iteration. To test WebXR, use Scenario B.

To stop the server container: `Ctrl+C` in the terminal running `docker compose up server`, or `docker compose stop server` from another terminal.

### Scenario B: Full stack, both containers (pre-deploy verification)

```bash
docker compose up --build
```

Access the app at `https://localhost` (desktop, after accepting the cert warning) or `https://192.168.YOUR.IP` (headset, after installing the cert as a CA).

This is the closest thing to a production environment while still local. Use this to verify that the nginx proxy, HTTPS, and WebXR all work before you deploy.

### Scenario C: Server container + Vercel client (direct)

Vercel hosts the static client build. The client in Vercel makes API calls to your server. For this to work, the server must be publicly reachable — not just on your LAN.

For local testing before deploying the server to a real host, you can use `ngrok` to create a public tunnel to your local server:

```bash
# Install ngrok (https://ngrok.com), then:
docker compose up server
ngrok http 3001
```

`ngrok` gives you a public HTTPS URL like `https://abc123.ngrok.io`. 

In Vercel, set the environment variable:

```
VITE_SERVER_URL=https://abc123.ngrok.io
```

Then trigger a redeploy on Vercel. The deployed client will make API calls to your local tunneled server. This lets you test the full flow (Vercel frontend, local server) before committing to a cloud deployment for the server.

Note that the ngrok URL changes every time you restart ngrok on the free plan, so you would need to update the Vercel env var each time.

### Scenario D: Server container + Vercel client (proper server deployment)

When you are ready to deploy the server to a real host (a VM, DigitalOcean droplet, Railway, Fly.io, etc.):

On the server host:
```bash
git clone <your-repo>
cd MolecularVR
docker compose up server -d
```

The server is now at `http://your-server-ip:3001`. Point a domain at it and set up a real TLS cert (Let's Encrypt works for public domains).

On Vercel:
```
VITE_SERVER_URL=https://your-server-domain.com
```

Set `CORS_ORIGIN=https://your-vercel-app.vercel.app` in the server's environment (in docker-compose.yml or the host's environment) instead of `*`.

---

## Quick reference

```bash
# First time
chmod +x generate-certs.sh && ./generate-certs.sh
docker compose up --build

# Start (already built)
docker compose up

# Start in background
docker compose up -d

# View logs
docker compose logs -f
docker compose logs -f server   # server only

# Stop (preserves database volume)
docker compose down

# Stop and DELETE database
docker compose down --volumes

# Rebuild after code change
docker compose up --build

# Rebuild only server (faster when client has not changed)
docker compose build server && docker compose up

# Open a shell inside the running server container (for debugging)
docker compose exec server bash

# Check what is in the database volume
docker run --rm -v molecularvr_molecular_data:/data alpine ls /data
```
