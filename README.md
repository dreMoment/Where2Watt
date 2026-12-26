# Where2Watt

![Where2Watt map with the Zugerberg climb selected, showing distance, gradient, elevation profile and estimated time](docs/screenshot.png)

A map of road segments that are good for cycling intervals: long, safe, and without traffic lights or awkward junctions.

Live at **[where2watt.cc](https://where2watt.cc)**.

Find a flat stretch or a climb near you, check its distance, gradient and elevation profile, then plan your ride in Komoot, RideWithGPS or whatever you use. Where2Watt only helps you find the segments. It doesn't build routes.

## Features

- Full-screen map of curated segments, filterable by terrain (flat or hilly)
- Segment cards with distance, gradient, elevation profile and estimated times
- Sign in with Strava to submit segments by URL, rate them, and see community ratings
- Admin dashboard to review, approve and merge submissions

## Links and agents

The home page reads its filter and map position from the URL, so anyone (or an
AI assistant) can share a ready-made search:

`https://where2watt.cc/?power=280&minutes=8&rider=70&bike=8&lat=47.37&lng=8.54&zoom=11`

The parameters are documented in [`frontend/public/llms.txt`](frontend/public/llms.txt).
The map's segment data comes from Strava, and the
[Strava API policy](https://www.strava.com/legal/api_policy) (sections 5.3 and
5.16) forbids offering it to agents through an API or MCP server.

## Stack

| Part | Tech |
| --- | --- |
| Frontend | Next.js, React, Tailwind, MapLibre (`frontend/`) |
| Backend | FastAPI, Motor (MongoDB) (`backend/`) |
| Data | MongoDB, Strava API, [swisstopo](https://www.swisstopo.admin.ch/) elevation |
| Hosting | Vercel (frontend), Google Cloud Run (backend) |

## Running locally

You need Docker with Compose, Node.js 20.9 or newer, npm, and (for login) a
[Strava API app](https://www.strava.com/settings/api).

### First-time setup

```bash
make setup
```

The command installs the frontend dependencies and creates local environment
files from the committed examples (without overwriting existing files).

Start the backend and database:

```bash
make backend
```

In another terminal, start the frontend:

```bash
make frontend
```

Open http://localhost:3000. The API health endpoint is available at
http://localhost:8080/health.

Stop the backend and database with:

```bash
make down
```

The Makefile automatically uses passwordless `sudo` when the current account
cannot access the Docker socket directly. If neither works, add your account to
the Docker group and sign in again, or pass an appropriate command with the
`DOCKER` override.

The frontend calls the API on its own origin (`/api/...`) and Next.js forwards
those requests to the backend, so the backend needs no CORS settings. In
development the target defaults to `http://localhost:8080`; set
`API_PROXY_TARGET` in `frontend/.env.local` (and in the Vercel project for
deployments) to point somewhere else.

### Strava authentication

The app and health endpoint work without real Strava credentials, but login and
segment imports require a Strava API application. Update these values in
`backend/.env`:

- `STRAVA_CLIENT_ID`
- `STRAVA_CLIENT_SECRET`
- `STRAVA_REFRESH_TOKEN` (needed for app-level Strava requests)
- `ADMIN_STRAVA_IDS` (your numeric Strava athlete ID)

Set the same client ID as `NEXT_PUBLIC_STRAVA_CLIENT_ID` in
`frontend/.env.local`. Configure `http://localhost:3000/auth/callback` as the
local OAuth callback in the Strava application.

Restart both development servers after changing environment variables.

## Tests

```bash
make test
```

Backend integration tests use a disposable MongoDB container. To run only the
frontend checks, use `make test-frontend`; for the backend, use
`make test-backend`.

## License

[MIT](LICENSE)
