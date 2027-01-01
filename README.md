# Meal Planner

A small web app for the home. It has two parts:

- **Timetable** (the first view): a chart with the 7 days across and breakfast, lunch and dinner down. Each meal can have up to 20 dishes. Tap a meal to add, rename or remove dishes.
- **Shopping list:** ingredients that you add by hand. Tick an ingredient when you buy it. The list has no connection to the timetable.

To swap, press "Swap dishes" and tap two dishes. They change places. To move one dish, tap it and then "Move here" in another meal. You can change the week between the two taps.

The layout is made for a phone first. On a phone, the chart scrolls to the side and starts at today.

The app needs only Node.js. It has no dependencies. An open page reads the data again every 10 seconds.

## Run

    node server.js

Open `http://localhost:8094`. `PORT` changes the port and `DATA_DIR` changes the data folder.

The app has no login. All devices on the home network can read and change the plan. Do not make it public without a login in front of it.

## Service

    cp systemd/meal-planner.service ~/.config/systemd/user/
    systemctl --user daemon-reload
    systemctl --user enable --now meal-planner.service

## Data and tests

All data is in `data/planner.json`. Git ignores this folder. To run the tests: `node --test`.
