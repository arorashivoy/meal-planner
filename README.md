# Meal Planner

A small web app for the home. It has two parts:

- **Timetable** (the first view): a chart with the 7 days down and breakfast, lunch and dinner across. Each meal can have up to 20 dishes. Tap a meal to add, rename or remove dishes.
- **Shopping list:** ingredients that you add by hand. Tick an ingredient when you buy it. The list has no connection to the timetable.

To swap, press "Swap dishes" and tap two dishes. They change places. To move one dish, tap it and then "Move here" in another meal. You can change the week between the two taps.

The app has a light and a dark theme. It follows the setting of the device. The layout is made for a phone first. On a phone, the three meals fit across the screen, and the page scrolls down to today.

The app needs only Node.js. It has no dependencies. An open page asks for new data every 30 seconds, and a hidden page does not ask.
The server keeps the files of `public` in memory. After a change there, restart the server.

## Run

    node server.js

Open `http://localhost:8094`. `PORT` changes the port and `DATA_DIR` changes the data folder.

The app has no login. All devices on the home network can read and change the plan.

To open the app from outside the home, put it behind a Cloudflare Tunnel and a Cloudflare Access application. The server checks the Access token again. Set these variables:

| Variable | Value |
| --- | --- |
| `PUBLIC_HOST` | the public name, for example `meals.example.com` |
| `CF_ACCESS_TEAM` | the team domain, for example `team.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | the AUD tag of the Access application |

If a variable is not set or is wrong, the public name gives 403. Put the values in a drop-in file (`systemctl --user edit meal-planner`), not in this repository.

## Service

    cp systemd/meal-planner.service ~/.config/systemd/user/
    systemctl --user daemon-reload
    systemctl --user enable --now meal-planner.service

## Data and tests

All data is in `data/planner.json`. Git ignores this folder. To run the tests: `node --test`.
