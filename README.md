# vTools Event Finder

A small Bootstrap website for finding public IEEE vTools events.

## Run locally

Install Node.js 22 or newer. In this project folder, run:

```sh
npm install
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). On Windows, use `npm.cmd` if PowerShell blocks `npm.ps1`. You can set `PORT` to use a different port.

## Search

Fill any combination of **Starts on or after**, **OU code**, and **Search term**. The date includes events starting from midnight in Africa/Tunis on the selected day onward, with the earliest matches first. OU searches include events where the unit is a host or co-host. Leaving all three blank shows a prompt without calling IEEE.

Try **30 September 2026**, **SBC99999**, and **Agentic** together to find [The Agentic Edge, Session 5](https://events.vtools.ieee.org/m/580988). Use Previous and Next to move through result pages. Select an event title to load its details inside the site. Close the details panel to return to your results.

Choose **Download all events** to save a JSON file with the details of every match across the result pages.

## How it works

The browser calls the local Node server. For date-only searches, the server asks the public v8 Events List API for paginated results from the selected start date. For an OU code or term, it uses IEEE’s public Advanced Search and reads the event rows from that page. This preserves native OU and text matching across the full archive. The server retrieves details from the v8 API by event ID when you open a result. A broad keyword-only query can take up to 70 seconds before the app shows a timeout. [Events List API](https://events.vtools.ieee.org/api/doc/events) · [Advanced Search](https://events.vtools.ieee.org/events/search/advanced)

```sh
npm test
npm run test:coverage
```
