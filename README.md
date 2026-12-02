# Agro Friend — Smart Farming Companion

Agro Friend is a full-stack web application built around real provider data and farmer-entered records. It deliberately contains **no pre-filled sample farms, dummy market prices, fake AI responses or fabricated crop listings**.

## What works in the project

- **Live forecast lookup:** Open-Meteo geocoding and forecast endpoints are used for a location selected by the user. Current model conditions, hourly forecast, seven-day outlook and attribution are shown. Forecast-model output is not represented as a sensor reading at the farm.
- **Weather-based field prompts:** transparent rule-based guidance is calculated from the retrieved forecast (rain probability/amount, wind, temperature and humidity). It is general planning guidance, not a validated crop-specific advisory bulletin.
- **Official district warnings:** the server queries the IMD district-warning endpoint and displays records returned for the selected district. If IMD is unavailable or no district match is returned, the UI says so and links to IMD.
- **Persistent accounts:** farmer and buyer accounts are stored in SQLite. Passwords are derived with Node.js `scrypt`; sessions use HTTP-only cookies.
- **Farm records, tasks and expenses:** saved in the local SQLite database and scoped to the signed-in account.
- **Marketplace:** registered farmers can publish real crop listings; registered buyers can submit enquiries. Records are stored in the same database. There is no payment gateway, delivery service or identity-verification provider in this release.
- **Official scheme links:** the page links to government portals and does not claim that eligibility checks or applications have been completed.

## Integrations that require your own provider access

Agro Friend intentionally shows an unavailable/configuration state instead of substituting generated data when a provider is not connected.

### 1. Weather

- Provider: [Open-Meteo](https://open-meteo.com/)
- No key is needed for the free hosted API, but its free hosted service is for non-commercial use and requires attribution. Check the provider's current terms and arrange a suitable plan before commercial use.
- Geolocation requires the user to grant browser location permission. Manual village/town search is also available.

### 2. India Meteorological Department warnings

- The app queries `https://api.imd.gov.in/api/v1/districtwarning` from the server.
- The UI displays only district records returned by the provider. No match is not interpreted as “no risk”. Always check [IMD Mausam](https://mausam.imd.gov.in/) for official alerts.

### 3. AGMARKNET / data.gov.in market prices

- Create an account at [data.gov.in](https://data.gov.in/user/register) and generate your API key.
- Open the [AGMARKNET API resource page](https://data.gov.in/apis/9ef84268-d588-465a-a308-a864a43d0070) and request/enable API access for the resource.
- Put the key in `DATA_GOV_API_KEY` in `.env`.
- The default resource ID is `9ef84268-d588-465a-a308-a864a43d0070`; change `MARKET_RESOURCE_ID` if the government portal provides a different resource identifier.
- The official dataset is daily-granularity market data. Do not interpret it as a second-by-second price feed. The API resource page may state that API access does not exist until access is requested/approved. A key alone does not guarantee that the resource API is enabled.

### 4. Gemini AI chat and crop image triage

- Create an API key in [Google AI Studio](https://aistudio.google.com/app/apikey).
- Set `GEMINI_API_KEY` in `.env`.
- Set `GEMINI_MODEL` to a model ID currently enabled for your key/account if the default is unavailable.
- Restart the Node server after changing `.env`.
- Usage, rate limits and billing are governed by Google. Crop Doctor returns a preliminary visual assessment only; it cannot confirm a disease or prescribe chemical treatment.

## Run on Windows

1. Install **Node.js 22.13 or newer** from [nodejs.org](https://nodejs.org/).
2. Extract the project ZIP to a normal folder (not inside the ZIP preview).
3. Optional: copy `.env.example` to `.env` and add provider credentials you have obtained yourself.
4. Double-click **Start Agro Friend.bat**.
5. Open [http://127.0.0.1:3000](http://127.0.0.1:3000) if the browser does not open automatically.
6. Keep the server command window open while using the website. Press `Ctrl+C` in that window to stop the server.

## Run from terminal

```bash
node --version
node server.js
```

No `npm install` is required. Node's built-in SQLite module is used.

## Data and account notes

- SQLite database: `data/agrofriend.sqlite` (created automatically at first start).
- Back up this file to back up accounts, farms, tasks, expenses, listings and enquiries.
- The first user to register is not automatically an administrator. No admin role is included in this release.
- This local build is for development / classroom evaluation. Before public deployment, use HTTPS, set `NODE_ENV=production`, use a proper managed database and backups, add email/phone verification, rate limiting at the edge, monitoring, privacy/terms pages and a reviewed security configuration.
- To share marketplace listings across the internet, deploy the Node server and persistent database to a public host. A copy running only on your PC is not publicly accessible to other farmers.

## No demo data policy

The database is created empty. A farmer or buyer account must be registered before account-based features are used. Market prices and AI functionality remain unavailable until their providers are configured and return a successful response. The website does not create substitute records or automated canned answers.


## Put the project on GitHub and run it in Codespaces

This repository includes a `.devcontainer` setup that forwards port `3000` automatically.

1. Create an empty repository on GitHub, for example `agro-friend` (do not add a README or license yet).
2. Extract this project ZIP. Open a terminal **inside the `Agro_Friend` folder** (the folder containing `package.json` and `server.js`).
3. Run the following commands, replacing `YOUR_USERNAME` with your GitHub username:

```bash
git init
git add .
git commit -m "Initial Agro Friend project"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/agro-friend.git
git push -u origin main
```

4. Open the repository on GitHub. Select **Code → Codespaces → Create codespace on main**.
5. In the Codespaces terminal, run:

```bash
npm start
```

6. Open the forwarded **Agro Friend** port (port `3000`) when Codespaces offers it. If it does not open automatically, open the **Ports** tab and click the forwarded port.

No `npm install` is needed because this app uses Node.js built-in modules only. Codespaces is a development environment: the app is available while the Codespace is running, not as a permanently hosted production website. GitHub documents port forwarding for Codespaces here: https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace

## Deploy as a public website from GitHub

GitHub stores the source code. To run this full-stack Node.js server at a public URL, connect the repository to a Node.js web-service host such as Render. **Do not use GitHub Pages for this project**: GitHub Pages serves static files and does not run this Node.js backend.

For Render, create a **Web Service** connected to your GitHub repository and use:

- Runtime: `Node`
- Build command: `npm install --omit=dev`
- Start command: `npm start`
- Environment variable: `NODE_ENV=production`
- Environment variable: `HOST=0.0.0.0`
- Environment variable: `DATA_DIR=/var/data`
- Health check path: `/api/health`

The server listens on Render's `PORT` environment variable and binds to `0.0.0.0`.

**Persistent data warning:** Agro Friend currently uses SQLite. Attach a persistent disk to the Render service with mount path `/var/data`, so account, farm, listing, task and expense records survive deploys and restarts. Render Free web services do not support persistent disks and their local files can be lost on restart/redeploy; use a paid service with a persistent disk for this SQLite deployment, or migrate the app to a managed database before choosing an ephemeral/free host. See https://render.com/docs/disks and https://render.com/docs/free.

Add provider credentials as server-side environment variables in the host dashboard, never commit `.env` or API keys to GitHub:

- `GEMINI_API_KEY` and optionally `GEMINI_MODEL` for real Gemini-powered assistant and image triage.
- `DATA_GOV_API_KEY` and `MARKET_RESOURCE_ID` for AGMARKNET/data.gov.in, after API access to that resource is approved/enabled.

The app's GitHub Actions workflow checks JavaScript syntax and starts the server to test `/api/health` on each push and pull request.
