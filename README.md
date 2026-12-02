# Agro Friend — GitHub Pages Edition

A static HTML, CSS and JavaScript agricultural companion website. It is designed to deploy directly to GitHub Pages. **No Node.js server, npm install, database setup, or API keys are required.**

## Run locally

- Open `index.html` in a modern browser. Weather/geolocation features work best when served over HTTPS or localhost because browsers restrict location access for local files.
- Recommended local preview: open this folder in VS Code and use the Live Server extension, or run Python's built-in server from this folder:

  ```bash
  python -m http.server 8000
  ```

  Then visit `http://localhost:8000`.

## Deploy to GitHub Pages

1. Create a GitHub repository, for example `Agro-Friend`.
2. Upload **all files and folders inside this folder** to the repository root. `index.html` must be at the root (not nested inside another folder).
3. Open the repository's **Settings → Pages**.
4. Under **Build and deployment**, select **Deploy from a branch**.
5. Select branch `main` and folder `/ (root)`, then click **Save**.
6. Wait for GitHub Pages to publish the site. Open the URL shown in Settings → Pages.

Official guide: https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site

## What works without keys

- Live location search and weather forecast from Open-Meteo (no API key for its free non-commercial service).
- Current model conditions, next-24-hour outlook, seven-day forecast and weather-triggered field-planning prompts.
- Farm records, tasks, expenses, crop-sale records, locally recorded price observations, crop health notes and local crop listings.
- Browser voice input/output where supported by the browser and permissions.
- Download/restore backup of locally stored records.
- Direct links to official IMD, AGMARKNET, e-NAM and government scheme portals.

Weather is model-based forecast data, not a measurement from a sensor installed on the farm. The app shows the provider timestamp and credits Open-Meteo. Open-Meteo's free service is for non-commercial use and its weather data is licensed under CC BY 4.0; review current terms before commercial use: https://open-meteo.com/en/terms

## Important static-hosting limits

GitHub Pages hosts static files only. It does not run a Node backend or provide a shared database.

- All farm details, tasks, expenses, sale records, saved crop notes, price observations, profiles and listings are kept in the visitor's browser using `localStorage`.
- A visitor on another phone/computer cannot see these records. Users can export a JSON backup and restore it on another device.
- Listings are local to the browser. They can be shared manually using the Share button or contacted through WhatsApp if the seller supplied a number. This is not a central public marketplace.
- The market prices page links to official AGMARKNET/e-NAM portals. This build does not invent prices or claim an unconfigured official data feed is live.
- Crop Health Log stores photos and symptom descriptions; it does not use an AI model to diagnose images.
- Farm Help Assistant uses transparent rule-based guidance, not generative AI.
- IMD warnings open the official portal; this version does not proxy district warning data.

## No-demo-data commitment

The application starts with empty records. It does not insert sample farms, sample prices, fabricated marketplace listings, fake AI diagnoses or invented weather. Real weather appears only after a successful response from the weather provider. If the provider is unavailable, the app reports the error.

## Files

- `index.html` — website structure
- `assets/css/styles.css` — styles and responsive layout
- `assets/js/app.js` — app logic and public weather calls
- `.nojekyll` — tells GitHub Pages not to run Jekyll processing
